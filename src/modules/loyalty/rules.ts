import { plural } from '@/lib/plural'

/**
 * Правила бонусной программы (решение заказчика 25.10.2026, PRD §5.6). Все суммы — целые копейки.
 * Значения — настройки: в production их задаёт администратор, здесь — утверждённые по умолчанию.
 */
export type LoyaltySettings = {
  /** Начисление от денежной части стоимости билетов, в сотых долях процента (300 = 3%). */
  accrualBasisPoints: number
  /** Максимальная доля стоимости билетов, оплачиваемая бонусами (3000 = 30%). */
  maxSpendBasisPoints: number
  /** Срок жизни каждого начисления, дней. */
  bonusLifetimeDays: number
  /** «Приведи 3 друга»: сколько друзей с первой покупкой дают одну награду. */
  referralGroupSize: number
  /** Награда за каждую группу друзей. */
  referralRewardKopecks: number
}

export const LOYALTY_RULES: LoyaltySettings = {
  accrualBasisPoints: 300,
  maxSpendBasisPoints: 3000,
  bonusLifetimeDays: 365,
  referralGroupSize: 3,
  referralRewardKopecks: 100_000,
}

const RUBLE = 100
const DAY_MS = 86_400_000

const assertKopecks = (value: number, name: string) => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer of kopecks`)
  }
}

/** Доля в сотых процента, округлённая вниз до целого рубля. */
const shareInRubles = (kopecks: number, basisPoints: number) =>
  Math.floor((kopecks * basisPoints) / 10_000 / RUBLE) * RUBLE

/**
 * Подарочные сертификаты (пункт 13 юридического аудита; ГК ст. 487, ЗоЗПП): деньги за сертификат —
 * предоплата покупателя, а не бонусы. Поэтому у сертификата свой остаток (не бонусный баланс),
 * им можно оплатить до 100% стоимости билетов, он не сгорает по сроку бонусов и не обнуляется
 * при удалении кабинета. Остаток после покупки по умолчанию переходит на следующие покупки
 * билетов и наличными при покупке не выдаётся; но по письменному заявлению владельца
 * (ЗоЗПП ст. 32) неиспользованная сумма возвращается деньгами без удержаний — в том числе после
 * срока; после заявления сертификат блокируется (решение театра после юридической проверки).
 */
export type CertificateSettings = {
  /**
   * Срок использования после активации, дней, — если у сертификата нет своего срока
   * (`valid_until`). После срока остаток недоступен для оплаты (строки журнала не удаляются).
   */
  lifetimeDays: number
  /**
   * Сколько дней остаток можно потратить после возврата на сертификат (возврат билета или отмена
   * показа): срок продлевается до «сейчас + refundGraceDays», если он кончается раньше: остаток
   * по умолчанию остаётся на сертификате, поэтому возвращённое должно быть когда потратить.
   */
  refundGraceDays: number
}

export const CERTIFICATE_RULES: CertificateSettings = { lifetimeDays: 365, refundGraceDays: 90 }

/** Срок ответа на заявление о возврате остатка сертификата деньгами, дней (ЗоЗПП ст. 22). */
export const CERTIFICATE_CASH_REFUND_ANSWER_DAYS = 10

const daysFromEnv = (raw: string | undefined, fallback: number) => {
  const value = raw?.trim()
  const days = value && /^\d{1,4}$/.test(value) ? Number(value) : NaN
  return days >= 1 && days <= 3650 ? days : fallback
}

/**
 * Настройки сертификатов с учётом окружения: CERTIFICATE_LIFETIME_DAYS и
 * CERTIFICATE_REFUND_GRACE_DAYS (целые 1…3650).
 */
export const certificateSettings = (
  env: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env,
): CertificateSettings => ({
  lifetimeDays: daysFromEnv(env.CERTIFICATE_LIFETIME_DAYS, CERTIFICATE_RULES.lifetimeDays),
  refundGraceDays: daysFromEnv(
    env.CERTIFICATE_REFUND_GRACE_DAYS,
    CERTIFICATE_RULES.refundGraceDays,
  ),
})

/**
 * До какого момента сертификатом можно платить: собственный срок сертификата, если он задан,
 * иначе — `lifetimeDays` от активации.
 */
export const certificateUsableUntil = (
  certificate: { validUntil: Date | null; activatedAt: Date },
  settings = CERTIFICATE_RULES,
) =>
  certificate.validUntil ??
  new Date(certificate.activatedAt.getTime() + settings.lifetimeDays * DAY_MS)

/**
 * Сколько бонусов начислить за оплаченные деньгами билеты. Часть, оплаченная бонусами,
 * и сервисный сбор в базу не входят (допущение до ответа театра).
 *
 * Часть, оплаченная подарочным сертификатом, тоже не входит: `cashForTicketsKopecks` — только
 * то, что зритель платит картой/СБП за билеты в этом заказе. Юридически сертификат — деньги, и
 * начислять на него бонусы допустимо, но так было и до выделения сертификатов из бонусов
 * (тогда они просто считались бонусами), а начисление при покупке самого сертификата —
 * отдельный вопрос театру (см. `applyPayment`).
 */
export const accrualFor = (cashForTicketsKopecks: number, settings = LOYALTY_RULES) => {
  assertKopecks(cashForTicketsKopecks, 'cashForTicketsKopecks')
  return shareInRubles(cashForTicketsKopecks, settings.accrualBasisPoints)
}

/** Сколько бонусов можно списать в заказе: не больше баланса и 30% стоимости билетов, целыми рублями. */
export const maxBonusSpend = (
  ticketsKopecks: number,
  balanceKopecks: number,
  settings = LOYALTY_RULES,
) => {
  assertKopecks(ticketsKopecks, 'ticketsKopecks')
  assertKopecks(balanceKopecks, 'balanceKopecks')
  const cap = shareInRubles(ticketsKopecks, settings.maxSpendBasisPoints)
  return Math.min(cap, Math.floor(balanceKopecks / RUBLE) * RUBLE)
}

export type BonusApplication = {
  /** Списано бонусов. */
  spentKopecks: number
  /** Сколько можно было списать максимум. */
  maxKopecks: number
  /** К оплате деньгами: билеты − бонусы + сервисный сбор. */
  cashKopecks: number
  /** Начислится после подтверждённой оплаты. */
  accrualKopecks: number
}

/**
 * Применение бонусов к заказу. Клиент присылает только желаемую сумму; она обрезается
 * до допустимой и до целых рублей — сервер никогда не доверяет присланной сумме.
 */
export const applyBonus = (
  input: {
    ticketsKopecks: number
    feeKopecks: number
    balanceKopecks: number
    requestedKopecks: number
  },
  settings = LOYALTY_RULES,
): BonusApplication => {
  assertKopecks(input.feeKopecks, 'feeKopecks')
  const maxKopecks = maxBonusSpend(input.ticketsKopecks, input.balanceKopecks, settings)
  const requested =
    Number.isSafeInteger(input.requestedKopecks) && input.requestedKopecks > 0
      ? Math.floor(input.requestedKopecks / RUBLE) * RUBLE
      : 0
  const spentKopecks = Math.min(requested, maxKopecks)
  const cashForTickets = input.ticketsKopecks - spentKopecks
  return {
    spentKopecks,
    maxKopecks,
    cashKopecks: cashForTickets + input.feeKopecks,
    accrualKopecks: accrualFor(cashForTickets, settings),
  }
}

/** Сколько можно оплатить сертификатом: до 100% стоимости билетов, не больше остатка. */
export const maxCertificateSpend = (ticketsKopecks: number, balanceKopecks: number) => {
  assertKopecks(ticketsKopecks, 'ticketsKopecks')
  assertKopecks(balanceKopecks, 'balanceKopecks')
  return Math.min(ticketsKopecks, balanceKopecks)
}

export type PaymentApplication = {
  certificate: {
    /** Оплачено сертификатом (копейки — это деньги, не округляются до рублей). */
    spentKopecks: number
    maxKopecks: number
  }
  /** Списание бонусов — по правилу 30% от стоимости билетов, но не больше неоплаченной части. */
  bonus: { spentKopecks: number; maxKopecks: number }
  /** К оплате деньгами: билеты − сертификат − бонусы + сервисный сбор. */
  cashKopecks: number
  /** Начислится после подтверждённой оплаты (от денежной части билетов, см. `accrualFor`). */
  accrualKopecks: number
}

const requestedKopecks = (value: number) => (Number.isSafeInteger(value) && value > 0 ? value : 0)

/**
 * Оплата заказа: сначала сертификат (до 100% стоимости билетов), потом бонусы (до 30% стоимости
 * билетов — лимит считается от полной стоимости, как раньше, но не больше того, что осталось
 * после сертификата), остальное — деньгами. Сервисный сбор — только деньгами: сбор — отдельная
 * позиция чека банка (T-002), а оплата его сертификатом потребовала бы делить сбор при
 * частичных возвратах; решение театра (см. отчёт по пункту 13 аудита).
 *
 * Клиент присылает только желаемые суммы; сервер обрезает их по правилам и балансам.
 */
export const applyPayment = (
  input: {
    ticketsKopecks: number
    feeKopecks: number
    certificateBalanceKopecks: number
    requestedCertificateKopecks: number
    bonusBalanceKopecks: number
    requestedBonusKopecks: number
  },
  settings = LOYALTY_RULES,
): PaymentApplication => {
  assertKopecks(input.feeKopecks, 'feeKopecks')
  const certMax = maxCertificateSpend(input.ticketsKopecks, input.certificateBalanceKopecks)
  const certSpent = Math.min(requestedKopecks(input.requestedCertificateKopecks), certMax)
  const left = input.ticketsKopecks - certSpent
  const bonusMax = Math.min(
    maxBonusSpend(input.ticketsKopecks, input.bonusBalanceKopecks, settings),
    Math.floor(left / RUBLE) * RUBLE,
  )
  const bonusRequested = Math.floor(requestedKopecks(input.requestedBonusKopecks) / RUBLE) * RUBLE
  const bonusSpent = Math.min(bonusRequested, bonusMax)
  const cashForTickets = left - bonusSpent
  return {
    certificate: { spentKopecks: certSpent, maxKopecks: certMax },
    bonus: { spentKopecks: bonusSpent, maxKopecks: bonusMax },
    cashKopecks: cashForTickets + input.feeKopecks,
    accrualKopecks: accrualFor(cashForTickets, settings),
  }
}

/**
 * Остаток одного активированного сертификата. `blocked` — подано заявление на возврат остатка
 * деньгами: платить им нельзя, пока заявление не отменят.
 */
export type CertificateBalance = {
  id: string
  remainingKopecks: number
  usableUntil: Date
  blocked?: boolean
}

const isUsable = (c: CertificateBalance, now: Date) => !c.blocked && c.usableUntil > now

/**
 * Сколько сертификатами можно заплатить сейчас: остатки сертификатов, срок которых не прошёл
 * и по которым нет заявления на возврат.
 */
export const usableCertificateBalance = (certificates: readonly CertificateBalance[], now: Date) =>
  certificates.reduce((sum, c) => (isUsable(c, now) ? sum + c.remainingKopecks : sum), 0)

/**
 * С каких сертификатов списать сумму: сначала с тех, чей срок кончится раньше. Просроченные
 * и заблокированные заявлением на возврат не используются: их остаток для оплаты недоступен. `null` — не хватает остатка.
 */
export const planCertificateSpend = (
  certificates: readonly CertificateBalance[],
  amountKopecks: number,
  now: Date,
): { certificateId: string; kopecks: number }[] | null => {
  assertKopecks(amountKopecks, 'amountKopecks')
  const live = certificates
    .filter((c) => isUsable(c, now) && c.remainingKopecks > 0)
    .sort((a, b) => a.usableUntil.getTime() - b.usableUntil.getTime() || a.id.localeCompare(b.id))
  const plan: { certificateId: string; kopecks: number }[] = []
  let left = amountKopecks
  for (const c of live) {
    if (left === 0) break
    const take = Math.min(left, c.remainingKopecks)
    plan.push({ certificateId: c.id, kopecks: take })
    left -= take
  }
  return left === 0 ? plan : null
}

/** Дата сгорания начисления, сделанного в момент `at`. */
export const bonusExpiresAt = (at: Date, settings = LOYALTY_RULES) =>
  new Date(at.getTime() + settings.bonusLifetimeDays * DAY_MS)

export type ReferralProgress = {
  /** Засчитано друзей в текущем круге (0…groupSize−1). */
  inRound: number
  /** Сколько друзей осталось до награды. */
  remaining: number
  /** Сколько наград уже положено за всё время. */
  rewards: number
  groupSize: number
}

/** Прогресс «Приведи 3 друга» по числу друзей с первой подтверждённой покупкой. */
export const referralProgress = (
  qualifiedFriends: number,
  settings = LOYALTY_RULES,
): ReferralProgress => {
  const friends =
    Number.isSafeInteger(qualifiedFriends) && qualifiedFriends > 0 ? qualifiedFriends : 0
  const groupSize = settings.referralGroupSize
  const inRound = friends % groupSize
  return {
    inRound,
    remaining: groupSize - inRound,
    rewards: Math.floor(friends / groupSize),
    groupSize,
  }
}

/** «Осталось ещё 2 друга» / «Остался 1 друг» — подпись индикатора. */
export const referralRemainingText = (remaining: number) =>
  `${plural(remaining, 'Остался', 'Осталось', 'Осталось')} ещё ${remaining} ${plural(remaining, 'друг', 'друга', 'друзей')}`

/** Остаток одного начисления в ledger. */
export type BonusLot = { id: string; remainingKopecks: number; expiresAt: Date }

/** Доступный баланс: сумма несгоревших остатков. */
export const availableBalance = (lots: readonly BonusLot[], now: Date) =>
  lots.reduce((sum, lot) => (lot.expiresAt > now ? sum + lot.remainingKopecks : sum), 0)

/**
 * Из каких начислений списать сумму: сначала те, что сгорят раньше. `null` — не хватает баланса.
 */
export const planSpend = (
  lots: readonly BonusLot[],
  amountKopecks: number,
  now: Date,
): { lotId: string; kopecks: number }[] | null => {
  assertKopecks(amountKopecks, 'amountKopecks')
  const live = lots
    .filter((lot) => lot.expiresAt > now && lot.remainingKopecks > 0)
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id.localeCompare(b.id))
  const plan: { lotId: string; kopecks: number }[] = []
  let left = amountKopecks
  for (const lot of live) {
    if (left === 0) break
    const take = Math.min(left, lot.remainingKopecks)
    plan.push({ lotId: lot.id, kopecks: take })
    left -= take
  }
  return left === 0 ? plan : null
}

/** Сколько и когда сгорит в ближайшие `days` дней (для строки «N бонусов сгорят DD.MM»). */
export const expiringSoon = (lots: readonly BonusLot[], now: Date, days = 30) => {
  const until = new Date(now.getTime() + days * DAY_MS)
  const soon = lots.filter(
    (l) => l.expiresAt > now && l.expiresAt <= until && l.remainingKopecks > 0,
  )
  if (soon.length === 0) return null
  return {
    amountKopecks: soon.reduce((sum, l) => sum + l.remainingKopecks, 0),
    earliest: new Date(Math.min(...soon.map((l) => l.expiresAt.getTime()))),
  }
}
