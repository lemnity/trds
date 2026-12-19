import { describe, expect, it } from 'vitest'

import { createLogger } from '../../src/lib/log'
import { createInventoryService } from '../../src/modules/inventory/inventory'
import { memoryCommerceStore } from '../../src/modules/inventory/memoryStore'
import { createPurchaseService } from '../../src/modules/orders/purchase'
import { createOrderService } from '../../src/modules/orders/service'
import { createFakeProvider, fakeBankState } from '../../src/modules/payments'
import { memoryClaimFileStorage } from '../../src/modules/refund-claims/files'
import { createClaimService } from '../../src/modules/refund-claims/service'
import { claimNotificationHandlers } from '../../src/modules/refund-claims/notifications'
import { memoryClaimStore } from '../../src/modules/refund-claims/store'
import type { EmailMessage } from '../../src/modules/email'
import { refundAmounts } from '../../src/modules/refunds/amounts'
import {
  assessClaim,
  endOfTheatreDay,
  LEGAL_MIN_TIERS,
} from '../../src/modules/refunds/claims-policy'
import {
  DEFAULT_REFUND_POLICY,
  parseRefundPolicy,
  REFUND_POLICY_KEY,
  refundPolicySchema,
} from '../../src/modules/refunds/policy'
import { createRefundService } from '../../src/modules/refunds/service'
import type { SalePerformance } from '../../src/modules/shows'
import { createWalletService, memoryWalletStore } from '../../src/modules/wallet/service'

const TZ = 'Asia/Yekaterinburg'
const DAY = 24 * 60 * 60_000
const STARTS = new Date('2026-12-20T14:00:00Z') // 19:00 по Екатеринбургу
const at = (daysBefore: number) => new Date(STARTS.getTime() - daysBefore * DAY)
const assess = (daysBefore: number, extra: Partial<Parameters<typeof assessClaim>[0]> = {}) =>
  assessClaim({
    startsAt: STARTS,
    now: at(daysBefore),
    reason: 'CHANGED_MIND',
    promo: false,
    tiers: LEGAL_MIN_TIERS,
    timeZone: TZ,
    ...extra,
  })

describe('правила возврата по заявке (ст. 52.1, ПП № 1491)', () => {
  it('за 10 дней и раньше — 100%; за 9–5 — 50%; за 4–3 — 30%; меньше 3 — 0', () => {
    expect(assess(11)).toMatchObject({ percent: 100, basis: 'MORE_THAN_10_DAYS' })
    expect(assess(10)).toMatchObject({ percent: 100, basis: 'MORE_THAN_10_DAYS' })
    expect(assess(9)).toMatchObject({ percent: 50, basis: 'FROM_5_TO_10_DAYS' })
    expect(assess(5)).toMatchObject({ percent: 50, basis: 'FROM_5_TO_10_DAYS' })
    expect(assess(4)).toMatchObject({ percent: 30, basis: 'FROM_3_TO_5_DAYS' })
    expect(assess(3)).toMatchObject({ percent: 30, basis: 'FROM_3_TO_5_DAYS' })
    expect(assess(2)).toMatchObject({ percent: 0, basis: 'LESS_THAN_3_DAYS' })
  })

  it('дни календарные по времени театра, а не часы до начала (ч. 11 ст. 52.1)', () => {
    // Спектакль 20.12 в 19:00 (Екб). 10.12 в 20:00 — до начала меньше 10 суток, но это
    // «за 10 дней до дня проведения» — 100%.
    const evening = new Date('2026-12-10T15:00:00Z') // 20:00 Екб
    expect(assess(0, { now: evening })).toMatchObject({ percent: 100 })
    // 11.12 в 00:30 Екб — уже за 9 дней.
    const night = new Date('2026-12-10T19:30:00Z')
    expect(assess(0, { now: night })).toMatchObject({ percent: 50 })
    // 17.12 в 23:59 Екб — за 3 дня (30%), 18.12 в 00:01 — за 2 дня (0).
    expect(assess(0, { now: new Date('2026-12-17T18:59:00Z') }).percent).toBe(30)
    expect(assess(0, { now: new Date('2026-12-17T19:01:00Z') }).percent).toBe(0)
  })

  it('театр может поднять проценты', () => {
    const tiers = { halfPercent: 70, lowPercent: 40 }
    expect(assess(7, { tiers }).percent).toBe(70)
    expect(assess(4, { tiers }).percent).toBe(40)
  })

  it('акционный билет — 0, кроме болезни, смерти близкого и переноса/отмены', () => {
    expect(assess(20, { promo: true })).toMatchObject({ percent: 0, basis: 'PROMO' })
    expect(assess(1, { promo: true, reason: 'ILLNESS' })).toMatchObject({
      percent: 100,
      basis: 'DOCUMENTED',
      documentRequired: true,
    })
    expect(assess(1, { promo: true, reason: 'EVENT_CHANGED' })).toMatchObject({
      percent: 100,
      includeFee: true,
    })
  })

  it('болезнь и смерть близкого — 100% с документом в течение 14 дней после спектакля', () => {
    const a = assess(0.1, { reason: 'RELATIVE_DEATH' })
    expect(a).toMatchObject({ percent: 100, documentRequired: true, canSubmit: true })
    const dayEnd = endOfTheatreDay(STARTS, TZ)
    expect(dayEnd.toISOString()).toBe('2026-12-20T18:59:59.999Z')
    expect(a.documentDeadline!.getTime()).toBe(dayEnd.getTime() + 14 * DAY)
  })

  it('заявку можно подать до конца дня спектакля, позже — нельзя', () => {
    expect(assess(-0.1, { reason: 'ILLNESS' }).canSubmit).toBe(true) // после начала, тот же день
    expect(assess(-0.3, { reason: 'ILLNESS' }).canSubmit).toBe(false) // следующий день
  })

  it('сбор возвращается только при переносе/отмене', () => {
    expect(assess(20).includeFee).toBe(false)
    expect(assess(20, { reason: 'EVENT_CHANGED' }).includeFee).toBe(true)
  })

  it('настройки не опускают проценты ниже минимума закона', () => {
    const base = { ...DEFAULT_REFUND_POLICY }
    expect(refundPolicySchema.safeParse({ ...base, halfPercent: 40 }).success).toBe(false)
    expect(refundPolicySchema.safeParse({ ...base, lowPercent: 20 }).success).toBe(false)
    expect(refundPolicySchema.safeParse({ ...base, halfPercent: 60, lowPercent: 35 }).success).toBe(
      true,
    )
    // Старые сохранённые настройки без процентов — минимумы закона.
    expect(parseRefundPolicy({ customerRefundsEnabled: false })).toMatchObject(LEGAL_MIN_TIERS)
  })

  it('часть номинала: деньги и бонусы в одной пропорции, копейки вниз, сбор целиком или нет', () => {
    const t = { id: 'a', cashKopecks: 100_001, bonusKopecks: 50_001, feeKopecks: 10_000 }
    expect(refundAmounts([t], { includeFee: false, percent: 50 })).toMatchObject({
      cashKopecks: 50_000,
      bonusKopecks: 25_000,
      feeKopecks: 0,
    })
    expect(refundAmounts([t], { includeFee: true, percent: 30 })).toMatchObject({
      cashKopecks: 30_000 + 10_000,
      feeKopecks: 10_000,
    })
    expect(() => refundAmounts([t], { includeFee: false, percent: 0 })).toThrow()
  })
})

// --- Заявка целиком: подача → документы → решение сотрудника → возврат через банк ---

let keySeq = 0
const key = () => `key-${String(++keySeq).padStart(16, '0')}`
const STAFF = { kind: 'staff' as const, staffId: '7', email: 'kassa@turdus.ru', role: 'admin' }
const PDF = Buffer.from('%PDF-1.7\n…')

const setup = ({
  daysBefore = 7,
  promo = false,
  promoTypes = [] as string[],
  performance = (() => null) as Parameters<typeof createClaimService>[0]['performance'],
} = {}) => {
  // Хранилище файлов, которое можно «сломать» на удалении (порядок журнала и удаления).
  const fileStorage = memoryClaimFileStorage()
  const storage = {
    failRemove: false,
    files: {
      ...fileStorage,
      remove: async (key: string) => {
        if (storage.failRemove) throw new Error('disk error')
        return fileStorage.remove(key)
      },
    },
  }
  let clock = at(daysBefore)
  const now = () => clock
  const log = createLogger({ level: 'error', write: () => {} })
  const store = memoryCommerceStore()
  const orders = createOrderService({ store, ticketSecret: 'test-ticket-secret' })
  const wallet = createWalletService({
    store: memoryWalletStore(),
    secret: 'test-wallet-secret-0123',
  })
  const bankState = fakeBankState()
  const fake = createFakeProvider({ secret: 'fake-bank-secret', state: bankState, now })
  const call = { sleep: async () => {}, timeoutMs: 1_000 }
  const purchase = createPurchaseService({
    orders,
    inventory: createInventoryService({ store }),
    stock: store,
    wallet,
    provider: fake.provider,
    statusSecret: 'status-secret',
    log,
    now,
    call,
    allowPlaceholderPrices: true,
  })
  const refunds = createRefundService({ store, provider: fake.provider, wallet, log, now, call })
  const ready = store.transaction((tx) =>
    tx.upsertSetting({
      key: REFUND_POLICY_KEY,
      value: DEFAULT_REFUND_POLICY,
      updatedBy: 'test',
      updatedAt: clock,
    }),
  )
  const claimStore = memoryClaimStore()
  const events: { kind: string; claimId: string }[] = []
  const claims = createClaimService({
    claims: claimStore,
    commerce: store,
    files: storage.files,
    policy: refunds.policy,
    staffRefund: (input) => refunds.requestStaffRefund(input),
    isPromo: (_, ticketTypeId) => promo || promoTypes.includes(ticketTypeId),
    performance,
    timeZone: TZ,
    log,
    now,
    notify: async (kind, claimId) => {
      events.push({ kind, claimId })
    },
  })

  const buy = async (customerId = 'alice', quantities: Record<string, number> = { std: 2 }) => {
    await ready
    const placed = await purchase.checkout({
      clientKey: key(),
      performance: {
        id: 'perf-1',
        startsAt: STARTS.toISOString(),
        show: { slug: 'besy', title: 'Бесы' },
        venue: { id: 'loft', title: 'Лофт', address: 'ул. Ленина, 1', kind: 'loft' },
        ticketTypes: [
          { id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity: 10 },
          { id: 'act', title: 'Акция', priceKopecks: 100_000, capacity: 10 },
        ],
        seating: null,
        serviceFeeKopecks: 20_000,
      } as unknown as SalePerformance,
      selection: { kind: 'tickets', quantities },
      email: 'buyer@example.com',
      customerId,
      requestedBonusKopecks: 0,
      method: 'card',
      siteOrigin: 'https://turdus.test',
    })
    if (!placed.ok) throw new Error(`checkout failed: ${placed.error}`)
    const payment = [...bankState.payments.values()].find((p) => p.orderId === placed.orderId)!
    fake.bank.decide(payment.id, 'succeeded')
    const n = fake.bank.notification(payment.id)!
    await purchase.handleNotification('fake', {
      headers: new Headers(n.headers),
      rawBody: n.rawBody,
    })
    return store
      .dump()
      .tickets.filter((t) => t.orderId === placed.orderId)
      .sort((a, b) => (a.number < b.number ? -1 : 1))
  }

  return {
    claims,
    claimStore,
    storage,
    events,
    store,
    buy,
    bankRefunds: () => [...bankState.refunds.values()],
    tick: (ms: number) => (clock = new Date(clock.getTime() + ms)),
  }
}

describe('заявка на возврат', () => {
  it('за 7 дней: заявка с 50%, билеты действуют до решения; повтор по тем же билетам — нельзя', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const q = await s.claims.quote('alice', [t1!.number], 'CHANGED_MIND')
    expect(q.ok && q.value).toMatchObject({
      assessment: { percent: 50, basis: 'FROM_5_TO_10_DAYS' },
      amounts: { cashKopecks: 75_000, feeKopecks: 0 },
    })
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
      comment: 'Уезжаю',
    })
    expect(r.ok && r.value).toMatchObject({ status: 'SUBMITTED', legalPercent: 50 })
    expect(s.store.dump().tickets.find((t) => t.id === t1!.id)!.status).toBe('ISSUED')
    const again = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'OTHER',
    })
    expect(again).toMatchObject({ ok: false, error: 'ALREADY_CLAIMED' })
  })

  it('чужие билеты не видны; после дня спектакля заявку не подать', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    expect(
      await s.claims.submit({ customerId: 'bob', ticketNumbers: [t1!.number], reason: 'OTHER' }),
    ).toMatchObject({ ok: false, error: 'NOT_FOUND' })
    s.tick(8 * DAY)
    expect(
      await s.claims.submit({
        customerId: 'alice',
        ticketNumbers: [t1!.number],
        reason: 'ILLNESS',
      }),
    ).toMatchObject({ ok: false, error: 'TOO_LATE' })
  })

  it('одобрение с процентом создаёт возврат через банк; двойное одобрение — один возврат', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
    })
    if (!r.ok) throw new Error(r.error)
    const approved = await s.claims.approve({
      staff: STAFF,
      claimId: r.value.id,
      percent: 50,
      includeFee: false,
    })
    expect(approved.ok && approved.value).toMatchObject({
      status: 'APPROVED',
      decidedPercent: 50,
      decidedBy: 'kassa@turdus.ru',
    })
    expect(s.bankRefunds()).toHaveLength(1)
    expect(s.bankRefunds()[0]).toMatchObject({ amountKopecks: 75_000 })
    const twice = await s.claims.approve({
      staff: STAFF,
      claimId: r.value.id,
      percent: 50,
      includeFee: false,
    })
    expect(twice).toMatchObject({ ok: false, error: 'CLOSED' })
    expect(s.bankRefunds()).toHaveLength(1)
  })

  it('без документа: нельзя одобрить меньше закона и отказать, когда возврат положен', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
    })
    if (!r.ok) throw new Error(r.error)
    expect(
      await s.claims.approve({ staff: STAFF, claimId: r.value.id, percent: 30, includeFee: false }),
    ).toMatchObject({ ok: false, error: 'BELOW_LEGAL' })
    expect(
      await s.claims.reject({ staff: STAFF, claimId: r.value.id, comment: 'Не хотим возвращать' }),
    ).toMatchObject({ ok: false, error: 'REFUND_DUE' })
    expect(s.bankRefunds()).toHaveLength(0)
  })

  it('болезнь: решение за сотрудником — можно отказать, если документ не подтверждает', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'ILLNESS',
    })
    if (!r.ok) throw new Error(r.error)
    const rejected = await s.claims.reject({
      staff: STAFF,
      claimId: r.value.id,
      comment: 'Документ не приложен в срок.',
    })
    expect(rejected.ok && rejected.value.status).toBe('REJECTED')
  })

  it('отказ — только с объяснением; после отказа билет снова можно заявить', async () => {
    const s = setup({ daysBefore: 2 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
    })
    if (!r.ok) throw new Error(r.error)
    expect(r.value.legalPercent).toBe(0)
    expect(await s.claims.reject({ staff: STAFF, claimId: r.value.id, comment: '' })).toMatchObject(
      { ok: false, error: 'DECISION_COMMENT' },
    )
    const rejected = await s.claims.reject({
      staff: STAFF,
      claimId: r.value.id,
      comment: 'Меньше трёх дней: по закону возврат не положен. Билет можно передать.',
    })
    expect(rejected.ok && rejected.value.status).toBe('REJECTED')
    expect(s.bankRefunds()).toHaveLength(0)
    const next = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'ILLNESS',
    })
    expect(next.ok && next.value).toMatchObject({ legalPercent: 100, documentRequired: true })
  })

  it('документы: только PDF/фото, только свои, до 14 дней после спектакля', async () => {
    const s = setup({ daysBefore: 1 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'ILLNESS',
    })
    if (!r.ok) throw new Error(r.error)
    const id = r.value.id
    expect(
      await s.claims.addFile({
        customerId: 'alice',
        claimId: id,
        name: 'x.exe',
        bytes: Buffer.from('MZ…'),
        healthConsent: true,
      }),
    ).toMatchObject({ ok: false, error: 'FILE_TYPE' })
    expect(
      await s.claims.addFile({
        customerId: 'bob',
        claimId: id,
        name: 'a.pdf',
        bytes: PDF,
        healthConsent: true,
      }),
    ).toMatchObject({ ok: false, error: 'NOT_FOUND' })
    const added = await s.claims.addFile({
      customerId: 'alice',
      claimId: id,
      name: '../../больничный.pdf',
      bytes: PDF,
      healthConsent: true,
    })
    expect(added.ok && added.value).toMatchObject({
      mimeType: 'application/pdf',
      originalName: '.._.._больничный.pdf',
    })
    const file = await s.claims.fileForStaff(added.ok ? added.value.id : '')
    expect(file?.bytes.equals(PDF)).toBe(true)
    s.tick(16 * DAY)
    expect(
      await s.claims.addFile({
        customerId: 'alice',
        claimId: id,
        name: 'b.pdf',
        bytes: PDF,
        healthConsent: true,
      }),
    ).toMatchObject({ ok: false, error: 'DOCUMENT_DEADLINE' })
  })

  it('документ о здоровье — только с отдельным согласием (152-ФЗ ст. 10)', async () => {
    const s = setup({ daysBefore: 1 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'ILLNESS',
    })
    if (!r.ok) throw new Error(r.error)
    expect(
      await s.claims.addFile({
        customerId: 'alice',
        claimId: r.value.id,
        name: 'a.pdf',
        bytes: PDF,
        healthConsent: false,
      }),
    ).toMatchObject({ ok: false, error: 'HEALTH_CONSENT' })
  })

  it('документы удаляются через 90 дней после решения; заявка и решение остаются', async () => {
    const s = setup({ daysBefore: 1 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'ILLNESS',
    })
    if (!r.ok) throw new Error(r.error)
    const added = await s.claims.addFile({
      customerId: 'alice',
      claimId: r.value.id,
      name: 'a.pdf',
      bytes: PDF,
      healthConsent: true,
    })
    if (!added.ok) throw new Error(added.error)
    // Открытую заявку не трогаем, сколько бы ни прошло.
    s.tick(200 * DAY)
    expect(await s.claims.purgeDocuments()).toBe(0)
    await s.claims.reject({ staff: STAFF, claimId: r.value.id, comment: 'Документ не подходит.' })
    s.tick(89 * DAY)
    expect(await s.claims.purgeDocuments()).toBe(0)
    s.tick(2 * DAY)
    expect(await s.claims.purgeDocuments()).toBe(1)
    expect(await s.claims.fileForStaff(added.value.id)).toBeNull()
    expect(await s.claimStore.files(r.value.id)).toEqual([])
    expect((await s.claimStore.claim(r.value.id))!.status).toBe('REJECTED')
    expect(await s.claims.purgeDocuments()).toBe(0)
  })

  it('акционный билет: по закону 0%, но заявку подать можно — решает сотрудник', async () => {
    const s = setup({ daysBefore: 20, promo: true })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
    })
    expect(r.ok && r.value).toMatchObject({ legalPercent: 0, basis: 'PROMO' })
  })

  it('зритель может отозвать свою заявку', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'OTHER',
    })
    if (!r.ok) throw new Error(r.error)
    const c = await s.claims.cancel('alice', r.value.id)
    expect(c.ok && c.value.status).toBe('CANCELLED')
    expect(await s.claims.cancel('alice', r.value.id)).toMatchObject({ ok: false, error: 'CLOSED' })
  })
})

describe('письма по заявкам', () => {
  const mailer = () => {
    const sent: EmailMessage[] = []
    return { sent, provider: { send: async (m: EmailMessage) => void sent.push(m) } }
  }
  const outboxItem = (kind: string, claimId: string) => ({
    id: 'evt',
    kind,
    dedupeKey: `${kind}:${claimId}`,
    aggregateId: claimId,
    payload: { claimId },
    attempts: 0,
    createdAt: new Date(),
  })

  it('подача и решения ставят события; одобрение — письмо с суммой из возврата', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
    })
    if (!r.ok) throw new Error(r.error)
    await s.claims.approve({ staff: STAFF, claimId: r.value.id, percent: 60, includeFee: false })
    expect(s.events).toEqual([
      { kind: 'refund_claim.submitted', claimId: r.value.id },
      { kind: 'refund_claim.decided', claimId: r.value.id },
    ])
    const m = mailer()
    const handlers = claimNotificationHandlers({
      claims: s.claimStore,
      commerce: s.store,
      provider: m.provider,
      siteUrl: 'https://turdus.test',
      theatreEmail: null,
    })
    expect(Object.keys(handlers)).toEqual(['refund_claim.decided'])
    await handlers['refund_claim.decided']!(outboxItem('refund_claim.decided', r.value.id))
    expect(m.sent).toHaveLength(1)
    expect(m.sent[0]).toMatchObject({
      to: 'buyer@example.com',
      subject: expect.stringContaining('одобрена'),
      idempotencyKey: `refund_claim.decided:${r.value.id}`,
    })
    // 60% от 1 500 ₽ — сумма из созданного возврата, а не «по закону» (50%).
    expect(m.sent[0]!.text).toContain('На карту: 900')
    expect(m.sent[0]!.text).toContain('60%')
  })

  it('отказ — письмо с объяснением театра; театру о новой заявке — только с его почтой', async () => {
    const s = setup({ daysBefore: 2 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'CHANGED_MIND',
    })
    if (!r.ok) throw new Error(r.error)
    await s.claims.reject({
      staff: STAFF,
      claimId: r.value.id,
      comment: 'Меньше трёх дней до спектакля.',
    })
    const m = mailer()
    const handlers = claimNotificationHandlers({
      claims: s.claimStore,
      commerce: s.store,
      provider: m.provider,
      siteUrl: 'https://turdus.test',
      theatreEmail: 'kassa@turdus.ru',
    })
    await handlers['refund_claim.decided']!(outboxItem('refund_claim.decided', r.value.id))
    expect(m.sent[0]!.subject).toContain('Решение по заявке')
    expect(m.sent[0]!.text).toContain('Меньше трёх дней до спектакля.')
    expect(m.sent[0]!.text).not.toContain('На карту')

    await handlers['refund_claim.submitted']!(outboxItem('refund_claim.submitted', r.value.id))
    expect(m.sent[1]).toMatchObject({
      to: 'kassa@turdus.ru',
      subject: `Новая заявка на возврат ${r.value.number}`,
    })
    // Театру — без данных зрителя.
    expect(m.sent[1]!.text).not.toContain('buyer@example.com')
    expect(m.sent[1]!.text).toContain('https://turdus.test/admin/refunds')
  })
})

describe('заявка: акция по каждому билету, перенос показа, сроки, документы', () => {
  it('акционный билет в заявке — 0%, обычный — по шкале; возвращается только обычный', async () => {
    const s = setup({ daysBefore: 7, promoTypes: ['act'] })
    const tickets = await s.buy('alice', { std: 1, act: 1 })
    const std = tickets.find((t) => t.ticketTypeId === 'std')!
    const act = tickets.find((t) => t.ticketTypeId === 'act')!
    const numbers = [std.number, act.number]
    const q = await s.claims.quote('alice', numbers, 'CHANGED_MIND')
    expect(q.ok && q.value).toMatchObject({
      assessment: { percent: 50, basis: 'FROM_5_TO_10_DAYS' },
      amounts: { cashKopecks: 75_000 },
    })
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: numbers,
      reason: 'CHANGED_MIND',
    })
    if (!r.ok) throw new Error(r.error)
    expect(r.value).toMatchObject({ legalPercent: 50, basis: 'FROM_5_TO_10_DAYS' })
    const [staff] = (await s.claims.listForStaff()).open
    expect(staff!.legalAmounts.cashKopecks).toBe(75_000)
    expect(staff!.ticketAmounts.map((t) => t.legalPercent).sort()).toEqual([0, 50])
    expect(
      await s.claims.reject({ staff: STAFF, claimId: r.value.id, comment: 'Не хотим' }),
    ).toMatchObject({ ok: false, error: 'REFUND_DUE' })
    const approved = await s.claims.approve({
      staff: STAFF,
      claimId: r.value.id,
      percent: 50,
      includeFee: false,
    })
    expect(approved.ok).toBe(true)
    expect(s.bankRefunds()).toHaveLength(1)
    expect(s.bankRefunds()[0]).toMatchObject({ amountKopecks: 75_000 })
    const dump = s.store.dump().tickets
    expect(dump.find((t) => t.id === act.id)!.status).toBe('ISSUED')
    expect(dump.find((t) => t.id === std.id)!.status).not.toBe('ISSUED')
  })

  it('болезнь: акционный билет тоже 100%', async () => {
    const s = setup({ daysBefore: 7, promoTypes: ['act'] })
    const tickets = await s.buy('alice', { std: 1, act: 1 })
    const q = await s.claims.quote(
      'alice',
      tickets.map((t) => t.number),
      'ILLNESS',
    )
    expect(q.ok && q.value.amounts.cashKopecks).toBe(250_000)
  })

  it('перенос показа: сроки — от новой даты, отказ по причине «перенос» невозможен', async () => {
    const moved = new Date(STARTS.getTime() + 10 * DAY)
    const s = setup({
      daysBefore: 7,
      performance: () => ({ startsAt: moved, showTitle: 'Бесы', showSlug: 'besy' }),
    })
    const [t1, t2] = await s.buy()
    // До новой даты 17 дней — 100%, а не 50% от старой.
    const q = await s.claims.quote('alice', [t1!.number], 'CHANGED_MIND')
    expect(q.ok && q.value).toMatchObject({
      startsAt: moved,
      assessment: { percent: 100, basis: 'MORE_THAN_10_DAYS' },
    })
    // Исходный день прошёл, новый — нет: заявку подать можно.
    s.tick(8 * DAY)
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t2!.number],
      reason: 'EVENT_CHANGED',
    })
    if (!r.ok) throw new Error(r.error)
    expect(r.value.startsAt).toEqual(moved)
    const [staff] = (await s.claims.listForStaff()).open
    expect(staff!.eventChanged).toBe(true)
    expect(
      await s.claims.reject({ staff: STAFF, claimId: r.value.id, comment: 'Спектакль состоится' }),
    ).toMatchObject({ ok: false, error: 'REFUND_DUE' })
    expect(
      await s.claims.approve({ staff: STAFF, claimId: r.value.id, percent: 50, includeFee: true }),
    ).toMatchObject({ ok: false, error: 'BELOW_LEGAL' })
    const ok = await s.claims.approve({
      staff: STAFF,
      claimId: r.value.id,
      percent: 100,
      includeFee: true,
    })
    expect(ok.ok).toBe(true)
  })

  it('причина «перенос», но показ по данным не менялся — сотрудник может отказать', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'EVENT_CHANGED',
    })
    if (!r.ok) throw new Error(r.error)
    const [staff] = (await s.claims.listForStaff()).open
    expect(staff!.eventChanged).toBe(false)
    const rejected = await s.claims.reject({
      staff: STAFF,
      claimId: r.value.id,
      comment: 'Спектакль состоится в назначенное время.',
    })
    expect(rejected.ok).toBe(true)
  })

  it('срок рассмотрения — в карточке сотрудника', async () => {
    const s = setup({ daysBefore: 7 })
    const [t1] = await s.buy()
    await s.claims.submit({ customerId: 'alice', ticketNumbers: [t1!.number], reason: 'OTHER' })
    expect((await s.claims.listForStaff()).open[0]!.review).toMatchObject({
      daysLeft: 10,
      overdue: false,
    })
    s.tick(12 * DAY)
    expect((await s.claims.listForStaff()).open[0]!.review).toMatchObject({
      overdue: true,
      label: 'просрочено на 2 дн.',
    })
  })

  const withDocument = async (s: ReturnType<typeof setup>) => {
    const [t1] = await s.buy()
    const r = await s.claims.submit({
      customerId: 'alice',
      ticketNumbers: [t1!.number],
      reason: 'ILLNESS',
    })
    if (!r.ok) throw new Error(r.error)
    for (const name of ['a.pdf', 'b.pdf'])
      await s.claims.addFile({
        customerId: 'alice',
        claimId: r.value.id,
        name,
        bytes: PDF,
        healthConsent: true,
      })
    return r.value
  }

  it('автоудаление документов пишет в журнал по каждой заявке: номер, число файлов, причина', async () => {
    const s = setup({ daysBefore: 1 })
    const claim = await withDocument(s)
    await s.claims.reject({ staff: STAFF, claimId: claim.id, comment: 'Документ не подходит.' })
    s.tick(91 * DAY)
    expect(await s.claims.purgeDocuments()).toBe(2)
    expect(s.claimStore.audit).toHaveLength(1)
    expect(s.claimStore.audit[0]).toMatchObject({
      actor: 'system',
      action: 'refund_claim.documents_purged',
      entity: 'commerce_refund_claims',
      entityId: claim.id,
      result: 'ok',
    })
    expect(s.claimStore.audit[0]!.reason).toContain(claim.number)
    expect(s.claimStore.audit[0]!.reason).toContain('файлов: 2')
    expect(s.claimStore.audit[0]!.reason).toContain('срок хранения')
  })

  it('запись об уничтожении — до удаления: сбой диска не теряет её, остаток удалит следующий запуск', async () => {
    const s = setup({ daysBefore: 1 })
    const claim = await withDocument(s)
    await s.claims.reject({ staff: STAFF, claimId: claim.id, comment: 'Документ не подходит.' })
    s.tick(91 * DAY)
    s.storage.failRemove = true
    await expect(s.claims.purgeDocuments()).rejects.toThrow('disk error')
    expect(s.claimStore.audit).toHaveLength(1)
    expect(await s.claimStore.files(claim.id)).toHaveLength(2)
    s.storage.failRemove = false
    expect(await s.claims.purgeDocuments()).toBe(2)
    expect(await s.claimStore.files(claim.id)).toEqual([])
    expect(s.claimStore.audit).toHaveLength(2)
  })

  it('досрочное удаление документов сотрудником по отзыву согласия — с записью в журнал', async () => {
    const s = setup({ daysBefore: 1 })
    const claim = await withDocument(s)
    const r = await s.claims.purgeFilesOnConsentWithdrawal({ staff: STAFF, claimId: claim.id })
    expect(r).toMatchObject({ ok: true, value: { files: 2 } })
    expect(await s.claimStore.files(claim.id)).toEqual([])
    expect(s.claimStore.audit).toHaveLength(1)
    expect(s.claimStore.audit[0]).toMatchObject({
      actor: 'staff:7',
      action: 'refund_claim.documents_purged',
      entityId: claim.id,
    })
    expect(s.claimStore.audit[0]!.reason).toContain('отзыв согласия')
    // Заявка остаётся открытой — решение принимает сотрудник.
    expect((await s.claimStore.claim(claim.id))!.status).toBe('SUBMITTED')
    expect(
      await s.claims.purgeFilesOnConsentWithdrawal({ staff: STAFF, claimId: 'nope' }),
    ).toMatchObject({ ok: false, error: 'NOT_FOUND' })
  })
})
