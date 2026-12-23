import type { NextRequest } from 'next/server'
import { z } from 'zod'

import { apiError, withCorrelation } from '@/lib/correlation'
import { errorInfo } from '@/lib/log'
import { sharedRateLimiter } from '@/lib/rate-limit'
import { MAX_TICKETS_PER_ORDER, parseContact } from '@/modules/checkout'
import { PaymentConfigError, getPurchase, type CheckoutError } from '@/modules/orders'
import { cancelledPerformance, findPerformance } from '@/modules/shows'
import { loadShowsData } from '@/modules/site-data'

import { getAccounts } from '@/modules/accounts'

import { clientIp, consentMeta, sameOrigin } from '../auth/http'
import { noStore, readBody, sessionCustomerId, siteOrigin } from './http'

export const dynamic = 'force-dynamic'

// Оформление — несколько попыток на покупку; потолок с одного адреса не даёт занять зал бронями.
const byIp = sharedRateLimiter({ name: 'checkout.create.ip', limit: 20, windowMs: 10 * 60_000 })
const MAX_BODY_BYTES = 8 * 1024

const ID = /^[a-z0-9-]{1,100}$/
const requestSchema = z.object({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,100}$/),
  performanceId: z.string().regex(ID),
  selection: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('tickets'),
      quantities: z.record(
        z.string().regex(ID),
        z.number().int().min(0).max(MAX_TICKETS_PER_ORDER),
      ),
    }),
    z.object({
      kind: z.literal('seats'),
      seatIds: z.array(z.string().regex(ID)).min(1).max(MAX_TICKETS_PER_ORDER),
    }),
  ]),
  contact: z.unknown(),
  /** Желаемое списание бонусов; итог посчитает сервер (applyPayment по балансу из базы). */
  bonusKopecks: z.number().int().min(0).max(100_000_000_000).default(0),
  /** Желаемая оплата сертификатом; итог посчитает сервер (остаток сертификатов из базы). */
  certificateKopecks: z.number().int().min(0).max(100_000_000_000).default(0),
  /**
   * Сумма «К оплате», которую зритель видел. Нет поля (старая вкладка) — AMOUNT_CHANGED с новыми
   * цифрами, а не списание вслепую.
   */
  expectedCashKopecks: z.number().int().min(0).max(100_000_000_000).optional(),
})

const ERRORS: Record<CheckoutError, [number, string, string]> = {
  PAYMENT_UNAVAILABLE: [503, 'payment_unavailable', 'Оплата на сайте ещё не подключена.'],
  PRICES_NOT_APPROVED: [503, 'payment_unavailable', 'Продажа на этот показ ещё не открыта.'],
  INVALID_KEY: [400, 'invalid', 'Проверьте заказ и попробуйте ещё раз.'],
  INVALID_SELECTION: [400, 'invalid_selection', 'Выбор билетов устарел — выберите заново.'],
  UNAVAILABLE: [409, 'unavailable', 'Эти места уже заняты — выберите другие.'],
  IDEMPOTENCY_CONFLICT: [409, 'idempotency_conflict', 'Заказ изменился — отправьте ещё раз.'],
  ORDER_CLOSED: [409, 'order_closed', 'Бронь истекла — оформите заказ заново.'],
  BONUS_CHANGED: [409, 'bonus_changed', 'Бонусный баланс изменился — проверьте сумму.'],
  CERTIFICATE_CHANGED: [
    409,
    'certificate_changed',
    'Остаток сертификата изменился — проверьте сумму.',
  ],
  PAYMENT_FAILED: [502, 'payment_failed', 'Банк не принял платёж. Деньги не списаны.'],
  PAYMENT_RETRY: [
    503,
    'payment_retry',
    'Банк не ответил вовремя. Повторите — второго платежа не будет.',
  ],
  AMOUNT_CHANGED: [
    409,
    'amount_changed',
    'Сумма к оплате изменилась — проверьте её и нажмите «Оплатить» ещё раз.',
  ],
  FREE_ORDER_NOT_ALLOWED: [
    409,
    'free_order_not_allowed',
    'Билеты без оплаты на сайте не оформляются — обратитесь в театр.',
  ],
}

/**
 * POST /api/checkout — бронь и платёж (T-044, docs/architecture.md §9, §11).
 * Тело: `{ idempotencyKey, performanceId, selection, contact, bonusKopecks,
 * certificateKopecks, expectedCashKopecks }` — выбор, пожелания по бонусам и сертификату и сумма
 * «К оплате», которую видел зритель; цены, сбор, списание и сумму сервер считает сам по данным
 * показа и создаёт заказ, только если его сумма совпала с `expectedCashKopecks`.
 * 200 `{ ok, orderId, orderNumber, status, amountKopecks, holdUntil, redirectUrl, replay }` —
 * перейти на `redirectUrl` (страница банка или результата). Ошибки — `{ code, message,
 * correlationId }`: 400 invalid/invalid_contact/invalid_selection,
 * 403 forbidden, 404 performance_unavailable, 409 unavailable/idempotency_conflict/order_closed/
 * bonus_changed/certificate_changed/free_order_not_allowed, 409 amount_changed (+ `amounts`:
 * `{ ticketsKopecks, feeKopecks, certificateKopecks, bonusKopecks, cashKopecks }`), 413, 429,
 * 502 payment_failed, 503 payment_unavailable/payment_retry.
 */
export const POST = withCorrelation('checkout.create', async (req: NextRequest, ctx) => {
  const fail = (status: number, code: string, message: string, headers?: Record<string, string>) =>
    apiError(status, code, message, ctx.correlationId, headers)
  if (!sameOrigin(req)) return fail(403, 'forbidden', 'Запрос не с сайта театра.')
  if (!(await byIp.hit(clientIp(req))))
    return fail(429, 'too_many', 'Слишком много попыток. Подождите несколько минут.', {
      'Retry-After': '600',
    })
  const text = await readBody(req, MAX_BODY_BYTES)
  if (text === null) return fail(413, 'too_large', 'Слишком большой запрос.')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return fail(400, 'invalid', 'Проверьте заказ и попробуйте ещё раз.')
  }
  const parsed = requestSchema.safeParse(raw)
  if (!parsed.success) return fail(400, 'invalid', 'Проверьте заказ и попробуйте ещё раз.')
  const contact = parseContact(parsed.data.contact)
  if (!contact.ok)
    return Response.json(
      {
        code: 'invalid_contact',
        message: 'Проверьте данные покупателя.',
        fields: contact.errors,
        correlationId: ctx.correlationId,
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  const method = contact.contact.payment

  const shows = await loadShowsData()
  // Отменённый показ — понятный отказ, а не «продажа закрыта»: деньги за купленные билеты вернутся.
  if (cancelledPerformance(shows, parsed.data.performanceId))
    return fail(
      409,
      'performance_cancelled',
      'Показ отменён театром, билеты на него не продаются. Выберите другую дату.',
    )
  const performance = findPerformance(shows, parsed.data.performanceId, new Date())
  if (!performance) return fail(404, 'performance_unavailable', 'Продажа на этот показ закрыта.')

  let purchase
  try {
    purchase = await getPurchase()
  } catch (error) {
    // Неверная настройка провайдера — честно «оплата недоступна», подробности только в лог.
    ctx.log.error(
      error instanceof PaymentConfigError ? 'payment.config_invalid' : 'payment.unavailable',
      { error: errorInfo(error) },
    )
    return fail(503, 'payment_unavailable', 'Оплата на сайте временно недоступна.')
  }
  if (!purchase.available)
    return fail(503, 'payment_unavailable', 'Оплата на сайте ещё не подключена.')

  const result = await purchase.checkout({
    clientKey: parsed.data.idempotencyKey,
    performance,
    selection: parsed.data.selection,
    email: contact.contact.email,
    customerId: await sessionCustomerId(req),
    requestedBonusKopecks: parsed.data.bonusKopecks,
    requestedCertificateKopecks: parsed.data.certificateKopecks,
    // Всегда передаём: null — клиент суммы не прислал, сервер ответит AMOUNT_CHANGED.
    expectedCashKopecks: parsed.data.expectedCashKopecks ?? null,
    method,
    siteOrigin: siteOrigin(req),
    correlationId: ctx.correlationId,
  })
  if (!result.ok) {
    const [status, code, message] = ERRORS[result.error]
    if (result.error !== 'UNAVAILABLE') ctx.log.info('checkout.rejected', { error: result.error })
    // Новая сумма — чтобы форма показала, что изменилось, до повторного «Оплатить».
    if (result.error === 'AMOUNT_CHANGED' && result.amounts)
      return Response.json(
        { code, message, amounts: result.amounts, correlationId: ctx.correlationId },
        { status, headers: { 'Cache-Control': 'no-store' } },
      )
    return fail(
      status,
      code,
      message,
      result.error === 'PAYMENT_RETRY' ? { 'Retry-After': '5' } : {},
    )
  }
  ctx.log.info('checkout.created', { orderId: result.orderId, replay: result.replay })
  // Согласие на обработку ПД при покупке — в журнал (152-ФЗ ст. 9 ч. 3). Заказ уже создан:
  // сбой журнала не отменяет покупку, только пишется в лог.
  if (!result.replay)
    await (
      await getAccounts()
    )
      .consent(contact.contact.email, 'checkout', 'personal-data', consentMeta(req))
      .catch((error: unknown) =>
        ctx.log.warn('checkout.consent_log_failed', { error: errorInfo(error) }),
      )
  return noStore({
    ok: true,
    orderId: result.orderId,
    orderNumber: result.orderNumber,
    status: result.status,
    amountKopecks: result.amountKopecks,
    holdUntil: result.holdUntil?.toISOString() ?? null,
    redirectUrl: result.redirectUrl,
    replay: result.replay,
  })
})
