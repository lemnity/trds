import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Ссылка выбора «обмен или возврат» из письма об отмене показа: открывается без входа (гость
 * покупал только по почте). Токен — код показа и id заказа (base64url) и HMAC-SHA256 от них на
 * серверном секрете с отдельной меткой: подделать ссылку на чужой заказ или другой показ нельзя.
 * ПД в токене нет. Без Payload — его строит и worker (письмо), и сайт (страница выбора).
 */

/** Секрет ссылок выбора: из PAYLOAD_SECRET с меткой 'turdus:cancellation-choice'. */
export const choiceSecretFrom = (payloadSecret: string) =>
  createHmac('sha256', payloadSecret).update('turdus:cancellation-choice').digest('hex')

export type ChoiceTarget = { performanceId: string; orderId: string }

const PERFORMANCE_ID = /^[a-z0-9-]{1,100}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** Тело (до ~190 символов) и подпись — 32 символа base64url. */
export const CHOICE_TOKEN_FORMAT = /^[A-Za-z0-9_-]{40,200}\.[A-Za-z0-9_-]{32}$/

const sign = (secret: string, body: string) =>
  createHmac('sha256', secret)
    .update(`cancellation-choice:${body}`)
    .digest('base64url')
    .slice(0, 32)

export const signChoiceToken = (secret: string, target: ChoiceTarget) => {
  if (!PERFORMANCE_ID.test(target.performanceId) || !UUID.test(target.orderId))
    throw new RangeError('invalid choice target')
  const body = Buffer.from(`${target.performanceId}|${target.orderId}`).toString('base64url')
  return `${body}.${sign(secret, body)}`
}

/** Проверить токен; null — чужой, испорченный или не наш формат (без подробностей наружу). */
export const verifyChoiceToken = (secret: string, token: string): ChoiceTarget | null => {
  if (typeof token !== 'string' || !CHOICE_TOKEN_FORMAT.test(token)) return null
  const [body, signature] = token.split('.') as [string, string]
  const expected = Buffer.from(sign(secret, body))
  const given = Buffer.from(signature)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const [performanceId, orderId, ...rest] = Buffer.from(body, 'base64url').toString().split('|')
  if (rest.length || !performanceId || !orderId) return null
  if (!PERFORMANCE_ID.test(performanceId) || !UUID.test(orderId)) return null
  return { performanceId, orderId }
}
