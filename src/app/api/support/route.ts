import type { NextRequest } from 'next/server'

import { apiError } from '@/lib/correlation'
import { sharedRateLimiter } from '@/lib/rate-limit'
import { getEmailProvider } from '@/modules/email'
import {
  SUPPORT_EMAIL,
  parseSupport,
  supportCcFrom,
  supportMailBody,
  supportSubject,
} from '@/modules/support'

import { clientIp, fail, guarded, json, sameOrigin } from '../auth/http'

export const dynamic = 'force-dynamic'

// Пишут руками: 5 обращений за 10 минут с адреса хватает, спам упрётся.
const byIp = sharedRateLimiter({ name: 'support.ip', limit: 5, windowMs: 10 * 60_000 })

/** Текст до 6000 символов (кириллица — до 2 байт) + остальные поля. */
const MAX_BODY_BYTES = 32 * 1024

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * POST /api/support — обращение в техподдержку: письмо в почту театра (SUPPORT_EMAIL из окружения,
 * иначе адрес из модуля support), любая тема. Тело: `{ topic, message, email?, page? }`.
 * Ответы: 201 `{ ok }`; ошибки `{ code, message, correlationId }`: 400 `invalid` (+ `fields`);
 * 403; 413; 429; 503 — почта не настроена или недоступна (форма предложит письмо).
 */
export const POST = guarded('support.create', async (req: NextRequest, ctx) => {
  if (!sameOrigin(req)) return fail.forbidden(ctx)
  const tooLarge = () => apiError(413, 'too_large', 'Слишком большой запрос.', ctx.correlationId)
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return tooLarge()
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return tooLarge()
  const body = parseJson(text)
  if (!body || typeof body !== 'object') return fail.invalid(ctx)

  const result = parseSupport(body)
  if (!result.ok) return fail.invalid(ctx, { fields: result.errors })
  if (!(await byIp.hit(clientIp(req)))) return fail.tooMany(ctx, 600)

  const to = process.env.SUPPORT_EMAIL?.trim() || SUPPORT_EMAIL
  await getEmailProvider().send({
    to,
    cc: supportCcFrom(process.env.SUPPORT_EMAIL_CC).filter((a) => a !== to),
    subject: supportSubject(result.value),
    text: supportMailBody(result.value),
  })
  ctx.log.info('support.sent', { topic: result.value.topic })
  return json({ ok: true }, 201)
})
