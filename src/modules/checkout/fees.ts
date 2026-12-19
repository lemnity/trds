import { formatRub } from '@/lib/money'

/**
 * Сервисный сбор за билет (ЗоЗПП ст. 10, ст. 16 ч. 3.1): сумма задаётся театром в CMS
 * («Настройки сайта» → «Сервисный сбор за билет, ₽»), запасной вариант — переменная окружения
 * SERVICE_FEE_PER_TICKET_RUB; нигде не задано — сбора нет (0). Есть ли сбор, театр ещё не
 * подтвердил, поэтому по умолчанию 0: при 0 строк про сбор на сайте нет вообще.
 *
 * Сбор входит в полную цену с первого шага (афиша, страница спектакля, оформление), сервер
 * считает его сам по настройке и фиксирует в заказе (`commerce_orders.fee_kopecks`, позиции,
 * билеты) — смена настройки уже оформленные заказы не меняет. В чеке сбор — отдельная позиция
 * (T-002).
 */

/** Потолок сбора за билет — защита от опечатки в CMS/окружении (100 000 ₽ вместо 100 ₽). */
export const MAX_SERVICE_FEE_RUB = 10_000

/**
 * Рубли из настройки → копейки за билет. Пусто, не число, отрицательное или больше потолка —
 * null («не задано»): тогда действует следующий источник.
 */
export const serviceFeeKopecksFromRub = (rub: unknown): number | null => {
  const value = typeof rub === 'string' && rub.trim() !== '' ? Number(rub.replace(',', '.')) : rub
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value < 0 || value > MAX_SERVICE_FEE_RUB) return null
  return Math.round(value * 100)
}

/** Сбор за билет из окружения сервера (SERVICE_FEE_PER_TICKET_RUB); не задан — 0. */
export const serviceFeeFromEnv = (env: Record<string, string | undefined> = process.env) =>
  serviceFeeKopecksFromRub(env.SERVICE_FEE_PER_TICKET_RUB) ?? 0

/**
 * Итоговый сбор за билет: настройка CMS, если театр её заполнил (в том числе 0 — «сбора нет»),
 * иначе окружение, иначе 0.
 */
export const resolveServiceFee = (
  cmsRub: unknown,
  env: Record<string, string | undefined> = process.env,
): number => serviceFeeKopecksFromRub(cmsRub) ?? serviceFeeFromEnv(env)

/** Сбор за заказ: сбор за билет × число билетов (целые копейки). */
export const serviceFee = (perTicketKopecks: number, ticketCount: number) =>
  perTicketKopecks * ticketCount

/** «+ сервисный сбор 200 ₽ за билет» — подпись к цене; сбора нет — null. */
export const serviceFeeNote = (perTicketKopecks: number) =>
  perTicketKopecks > 0 ? `+ сервисный сбор ${formatRub(perTicketKopecks)} за билет` : null
