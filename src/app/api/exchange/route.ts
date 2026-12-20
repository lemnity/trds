import type { NextRequest } from 'next/server'
import { z } from 'zod'

import { apiError, withCorrelation } from '@/lib/correlation'
import { sharedRateLimiter } from '@/lib/rate-limit'
import {
  CHOICE_TOKEN_FORMAT,
  getCancellationExchange,
  type ExchangeError,
} from '@/modules/performance-cancellations'

import { clientIp, sameOrigin } from '../auth/http'
import { noStore, readBody } from '../checkout/http'

export const dynamic = 'force-dynamic'

// Страница выбора — несколько запросов на заказ; потолок с адреса — против перебора ссылок.
const readByIp = sharedRateLimiter({ name: 'exchange.read.ip', limit: 60, windowMs: 10 * 60_000 })
const writeByIp = sharedRateLimiter({ name: 'exchange.write.ip', limit: 20, windowMs: 10 * 60_000 })
const MAX_BODY_BYTES = 2 * 1024

const requestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('exchange'),
    token: z.string().regex(CHOICE_TOKEN_FORMAT),
    performanceId: z.string().regex(/^[a-z0-9-]{1,100}$/),
  }),
  z.object({ action: z.literal('refund'), token: z.string().regex(CHOICE_TOKEN_FORMAT) }),
])

const ERRORS: Record<ExchangeError | 'EXCHANGED', [number, string, string]> = {
  NOT_FOUND: [404, 'not_found', 'Ссылка недействительна. Проверьте письмо или напишите в театр.'],
  CLOSED: [
    409,
    'closed',
    'Срок выбора истёк — деньги вернутся автоматически, письмо с суммой придёт на почту.',
  ],
  REFUND_CHOSEN: [409, 'refund_chosen', 'Вы уже выбрали возврат — деньги возвращаются.'],
  IN_PROGRESS: [409, 'in_progress', 'Обмен уже оформляется — обновите страницу через минуту.'],
  NOT_AVAILABLE: [409, 'not_available', 'Этот показ больше недоступен — выберите другой.'],
  SOLD_OUT: [409, 'sold_out', 'На этот показ места закончились — выберите другой или возврат.'],
  SEATED: [
    409,
    'seated',
    'Билеты с местами по схеме зала на сайте не обмениваются — выберите возврат или позвоните в театр.',
  ],
  NOT_EXCHANGEABLE: [
    409,
    'not_exchangeable',
    'Этот показ выбрать нельзя — выберите другой показ или возврат денег.',
  ],
  ORDER_LOCKED: [
    409,
    'order_locked',
    'Обмен по этому заказу на сайте недоступен — напишите в поддержку театра. Вернуть деньги можно кнопкой «Вернуть деньги».',
  ],
  NOTHING_TO_EXCHANGE: [
    409,
    'nothing_to_exchange',
    'Действующих билетов на отменённый показ в заказе нет — обменивать нечего.',
  ],
  EXCHANGED: [409, 'exchanged', 'Билеты уже обменяны на другой показ.'],
}

/** Срок ссылки вышел — данных заказа не отдаём (см. `offer` в `exchange.ts`). */
const EXPIRED_MESSAGE =
  'Ссылка больше не действует: срок выбора истёк. Если вы не выбрали обмен, деньги возвращаются автоматически — письмо с суммой приходит на почту. Вопросы — в поддержку театра.'

/**
 * GET /api/exchange?token=… — страница выбора после отмены показа театром: отменённый показ, заказ,
 * сколько вернётся и на какие показы можно обменять. Доступ — только подписанная ссылка из письма
 * (без входа: гость покупал по почте). 200 — `ChoiceView`; 404 not_found (ссылка чужая/битая);
 * 410 expired — срок выбора вышел (данных заказа нет; итог обмена виден до нового показа).
 */
export const GET = withCorrelation('exchange.view', async (req: NextRequest, ctx) => {
  if (!(await readByIp.hit(clientIp(req))))
    return apiError(429, 'too_many', 'Слишком много запросов.', ctx.correlationId)
  const token = req.nextUrl.searchParams.get('token') ?? ''
  const [, , message] = ERRORS.NOT_FOUND
  if (!CHOICE_TOKEN_FORMAT.test(token))
    return apiError(404, 'not_found', message, ctx.correlationId)
  const view = await (await getCancellationExchange()).offer(token)
  if (!view) return apiError(404, 'not_found', message, ctx.correlationId)
  if (view === 'EXPIRED') return apiError(410, 'expired', EXPIRED_MESSAGE, ctx.correlationId)
  return noStore(view, 200, { 'Referrer-Policy': 'no-referrer' })
})

/**
 * POST /api/exchange — выбор зрителя: `{ action: 'exchange', token, performanceId }` — обменять
 * билеты на этот показ (без доплаты и без возврата разницы); `{ action: 'refund', token }` — вернуть
 * деньги (100 % и сервисный сбор, массовый возврат worker). Повтор — тот же итог (`duplicate`).
 * 200 `{ ok, duplicate, view }`; 409 `{ code, message, view? }`; 400/403/404/413/429.
 */
export const POST = withCorrelation('exchange.choose', async (req: NextRequest, ctx) => {
  const fail = (status: number, code: string, message: string) =>
    apiError(status, code, message, ctx.correlationId)
  if (!sameOrigin(req)) return fail(403, 'forbidden', 'Запрос не с сайта театра.')
  if (!(await writeByIp.hit(clientIp(req))))
    return fail(429, 'too_many', 'Слишком много попыток. Подождите несколько минут.')
  const text = await readBody(req, MAX_BODY_BYTES)
  if (text === null) return fail(413, 'too_large', 'Слишком большой запрос.')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return fail(400, 'invalid', 'Обновите страницу и попробуйте ещё раз.')
  }
  const parsed = requestSchema.safeParse(raw)
  if (!parsed.success) return fail(400, 'invalid', 'Обновите страницу и попробуйте ещё раз.')
  const service = await getCancellationExchange()
  const result =
    parsed.data.action === 'exchange'
      ? await service.exchange(parsed.data.token, parsed.data.performanceId)
      : await service.refund(parsed.data.token)
  if (!result.ok) {
    const [status, code, message] = ERRORS[result.error]
    ctx.log.info('exchange.rejected', { action: parsed.data.action, error: result.error })
    return noStore(
      { code, message, view: result.view ?? null, correlationId: ctx.correlationId },
      status,
    )
  }
  ctx.log.info('exchange.chosen', { action: parsed.data.action, duplicate: result.duplicate })
  return noStore({ ok: true, duplicate: result.duplicate, view: result.view })
})
