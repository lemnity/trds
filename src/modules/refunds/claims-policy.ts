/**
 * Правила возврата по заявке зрителя (ст. 52.1 Закона «Основы законодательства РФ о культуре»,
 * Постановление Правительства РФ № 1491 от 18.09.2020). Чистые функции: подсказка суммы для
 * зрителя до подачи и для сотрудника при решении. Решение по любой заявке принимает сотрудник
 * (очередь в админке) — система только считает, что положено по закону.
 *
 * Сроки — в календарных днях до дня спектакля по времени театра (ч. 11 ст. 52.1), не в часах:
 *  • за 10 дней и раньше — 100% номинала;
 *  • за 9–5 дней — не меньше 50% (театр может поднять в настройках);
 *  • за 4–3 дня — не меньше 30% (театр может поднять в настройках);
 *  • меньше 3 дней — только при болезни зрителя или смерти близкого родственника, с документом;
 *  • акционный билет не возвращается, кроме переноса/отмены/замены, болезни или смерти близкого
 *    (правило применяется к каждому билету: обычные билеты той же заявки — по шкале);
 *  • документ можно прислать в течение 14 дней после спектакля, но заявка — не позже дня спектакля.
 *
 * Номинал — цена билета без сервисного сбора; сбор возвращается только при отмене/переносе/замене.
 */

export const CLAIM_REASONS = [
  'CHANGED_MIND',
  'ILLNESS',
  'RELATIVE_DEATH',
  'EVENT_CHANGED',
  'OTHER',
] as const
export type ClaimReason = (typeof CLAIM_REASONS)[number]

export const CLAIM_REASON_LABELS: Record<ClaimReason, string> = {
  CHANGED_MIND: 'Не смогу пойти / передумал',
  ILLNESS: 'Болезнь',
  RELATIVE_DEATH: 'Смерть близкого родственника',
  EVENT_CHANGED: 'Спектакль перенесён, отменён или заменён',
  OTHER: 'Другая причина',
}

/** Причины, для которых нужен подтверждающий документ. */
export const DOCUMENT_REASONS: ReadonlySet<ClaimReason> = new Set(['ILLNESS', 'RELATIVE_DEATH'])

/** Проценты по срокам; 100% за 10+ дней задаёт закон, его не меняют. */
export type ClaimTiers = {
  /** От 5 до 10 дней: не меньше 50. */
  halfPercent: number
  /** От 3 до 5 дней: не меньше 30. */
  lowPercent: number
}

export const LEGAL_MIN_TIERS: ClaimTiers = { halfPercent: 50, lowPercent: 30 }

const DAY_MS = 24 * 60 * 60_000
export const DOCUMENT_DAYS_AFTER = 14

/** Почему по закону положено столько. */
export type ClaimBasis =
  | 'MORE_THAN_10_DAYS'
  | 'FROM_5_TO_10_DAYS'
  | 'FROM_3_TO_5_DAYS'
  | 'LESS_THAN_3_DAYS'
  | 'PROMO'
  | 'DOCUMENTED'
  | 'EVENT_CHANGED'

export const CLAIM_BASIS_TEXT: Record<ClaimBasis, string> = {
  MORE_THAN_10_DAYS: 'За 10 и более дней до дня спектакля — возвращается 100% стоимости билета.',
  FROM_5_TO_10_DAYS: 'За 5–9 дней до дня спектакля — возвращается часть стоимости билета.',
  FROM_3_TO_5_DAYS: 'За 3–4 дня до дня спектакля — возвращается часть стоимости билета.',
  LESS_THAN_3_DAYS:
    'Меньше 3 дней до спектакля — по закону деньги возвращаются только при болезни зрителя или смерти близкого родственника, с подтверждающим документом. Билет можно передать другому человеку.',
  PROMO:
    'Акционные билеты не возвращаются — кроме переноса, отмены или замены спектакля, болезни зрителя или смерти близкого родственника.',
  DOCUMENTED:
    'При болезни или смерти близкого возвращается 100% стоимости билета после проверки подтверждающего документа.',
  EVENT_CHANGED:
    'Спектакль перенесён, отменён или заменён — возвращается полная стоимость, включая сервисный сбор.',
}

export type ClaimAssessment = {
  /** Можно ли подать заявку сейчас (не позже дня спектакля). */
  canSubmit: boolean
  /** Сколько процентов номинала положено по закону и настройкам театра (0 — не положено). */
  percent: number
  basis: ClaimBasis
  /** Возвращать ли сервисный сбор (только перенос/отмена/замена). */
  includeFee: boolean
  documentRequired: boolean
  /** До какого момента можно прислать документ (конец 14-го дня после спектакля). */
  documentDeadline: Date | null
  /** Конец дня спектакля по времени театра — крайний срок подачи заявки. */
  submitDeadline: Date
}

/** Сдвиг часового пояса театра на дату (Asia/Yekaterinburg — без перехода на летнее время). */
const zoneOffsetMs = (at: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  )
  return asUtc - Math.floor(at.getTime() / 1000) * 1000
}

/** Последний миг календарного дня `at` по времени театра. */
export const endOfTheatreDay = (at: Date, timeZone: string) => {
  const offset = zoneOffsetMs(at, timeZone)
  const local = new Date(at.getTime() + offset)
  const end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - 1
  return new Date(end - offset)
}

/** Номер календарного дня `at` по времени театра (дни от эпохи). */
const theatreDayNumber = (at: Date, timeZone: string) =>
  Math.floor((at.getTime() + zoneOffsetMs(at, timeZone)) / DAY_MS)

/**
 * За сколько календарных дней до дня спектакля подана заявка — так считает ч. 11 ст. 52.1:
 * «не позднее чем за 10 дней до дня проведения». Спектакль 20.12 → 10.12 в любое время — 10.
 */
export const daysBeforeShowDay = (startsAt: Date, now: Date, timeZone: string) =>
  theatreDayNumber(startsAt, timeZone) - theatreDayNumber(now, timeZone)

/**
 * Что положено за билет. `startsAt` — начало спектакля; `promo` — билет акционный. Заявку из
 * нескольких билетов считает `assessClaimTickets` — по каждому билету отдельно.
 */
export function assessClaim({
  startsAt,
  now,
  reason,
  promo,
  tiers,
  timeZone,
}: {
  startsAt: Date
  now: Date
  reason: ClaimReason
  promo: boolean
  tiers: ClaimTiers
  timeZone: string
}): ClaimAssessment {
  const submitDeadline = endOfTheatreDay(startsAt, timeZone)
  const canSubmit = now.getTime() <= submitDeadline.getTime()
  const base = { canSubmit, submitDeadline, includeFee: false, documentRequired: false }

  if (reason === 'EVENT_CHANGED')
    return {
      ...base,
      percent: 100,
      basis: 'EVENT_CHANGED',
      includeFee: true,
      documentDeadline: null,
    }

  if (DOCUMENT_REASONS.has(reason))
    return {
      ...base,
      percent: 100,
      basis: 'DOCUMENTED',
      documentRequired: true,
      documentDeadline: new Date(submitDeadline.getTime() + DOCUMENT_DAYS_AFTER * DAY_MS),
    }

  if (promo) return { ...base, percent: 0, basis: 'PROMO', documentDeadline: null }

  const left = daysBeforeShowDay(startsAt, now, timeZone)
  if (left >= 10)
    return { ...base, percent: 100, basis: 'MORE_THAN_10_DAYS', documentDeadline: null }
  if (left >= 5)
    return {
      ...base,
      percent: tiers.halfPercent,
      basis: 'FROM_5_TO_10_DAYS',
      documentDeadline: null,
    }
  if (left >= 3)
    return { ...base, percent: tiers.lowPercent, basis: 'FROM_3_TO_5_DAYS', documentDeadline: null }
  return { ...base, percent: 0, basis: 'LESS_THAN_3_DAYS', documentDeadline: null }
}

/**
 * Что положено по каждому билету заявки: правило акции действует на билет, а не на всю заявку.
 * Акционный — 0% (кроме переноса/отмены/замены, болезни, смерти близкого), остальные — по шкале.
 * `assessment` — по заявке в целом: по обычным билетам, а если все акционные — «акция».
 * `percents[i]` — процент для билета `promo[i]`.
 */
export function assessClaimTickets({
  promo,
  ...input
}: Omit<Parameters<typeof assessClaim>[0], 'promo'> & { promo: readonly boolean[] }): {
  assessment: ClaimAssessment
  percents: number[]
} {
  const regular = assessClaim({ ...input, promo: false })
  const promoted = assessClaim({ ...input, promo: true })
  return {
    assessment: promo.length > 0 && promo.every(Boolean) ? promoted : regular,
    percents: promo.map((p) => (p ? promoted.percent : regular.percent)),
  }
}

/**
 * Срок ответа на заявку — 10 дней (ЗоЗПП ст. 22; ч. 11 ст. 52.1 Закона о культуре — тоже 10 дней
 * на возврат). Считается от дня подачи заявки — это день предъявления требования; документы лишь
 * подтверждают его и срок не сдвигают. Течение начинается со следующего дня (ГК ст. 191),
 * последний день — до конца дня по времени театра.
 */
export const REVIEW_DAYS = 10

export type ClaimReviewTerm = {
  dueAt: Date
  /** Сколько календарных дней осталось (0 — последний день, меньше нуля — просрочено). */
  daysLeft: number
  overdue: boolean
  /** «осталось N дн.», «последний день», «просрочено на N дн.» */
  label: string
}

export function claimReviewTerm({
  submittedAt,
  now,
  timeZone,
}: {
  submittedAt: Date
  now: Date
  timeZone: string
}): ClaimReviewTerm {
  const dueAt = endOfTheatreDay(new Date(submittedAt.getTime() + REVIEW_DAYS * DAY_MS), timeZone)
  const daysLeft = theatreDayNumber(dueAt, timeZone) - theatreDayNumber(now, timeZone)
  const overdue = now.getTime() > dueAt.getTime()
  const label = overdue
    ? `просрочено на ${-daysLeft} дн.`
    : daysLeft === 0
      ? 'последний день'
      : `осталось ${daysLeft} дн.`
  return { dueAt, daysLeft, overdue, label }
}
