import type { NextRequest } from 'next/server'

import { apiError } from '@/lib/correlation'
import { sharedRateLimiter } from '@/lib/rate-limit'
import { getAccounts } from '@/modules/accounts'
import { parseCookieDecision } from '@/modules/consent'

import { clientIp, consentMeta, fail, guarded, sameOrigin } from '../../auth/http'

export const dynamic = 'force-dynamic'

// Решение принимают кнопкой: 30 за 10 минут с адреса хватает и на несколько вкладок.
const byIp = sharedRateLimiter({ name: 'consent.cookies.ip', limit: 30, windowMs: 10 * 60_000 })

const MAX_BODY_BYTES = 256

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * POST /api/consent/cookies — решение посетителя о файлах cookie в журнал (152-ФЗ ст. 9 ч. 3):
 * доказательство согласия на Яндекс Метрику и отказа от неё. Тело `{ version, analytics }`
 * (баннер шлёт через `sendBeacon`, поэтому тип содержимого любой). Пишутся версия текста, выбор,
 * время, IP и браузер — без почты. Ответы: 204; 400 — чужая версия или формат; 403; 413; 429.
 */
export const POST = guarded('consent.cookies', async (req: NextRequest, ctx) => {
  if (!sameOrigin(req)) return fail.forbidden(ctx)
  const tooLarge = () => apiError(413, 'too_large', 'Слишком большой запрос.', ctx.correlationId)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return tooLarge()
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return tooLarge()

  const decision = parseCookieDecision(parseJson(text))
  if (!decision) return fail.invalid(ctx)
  if (!(await byIp.hit(clientIp(req)))) return fail.tooMany(ctx, 600)

  await (await getAccounts()).cookieConsent(decision, consentMeta(req))
  ctx.log.info('consent.cookies', { analytics: decision.analytics })
  return new Response(null, { status: 204 })
})
