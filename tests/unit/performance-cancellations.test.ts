import {
  beforeValidateTraverseFields,
  type Endpoint,
  type Field,
  type PayloadRequest,
} from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { performanceCancellationsJob } from '../../src/jobs/tasks/performance-cancellations'
import { createLogger } from '../../src/lib/log'
import {
  CANCELLATION_REFUND_TERM,
  performanceCancelledEmail,
  type EmailMessage,
} from '../../src/modules/email'
import {
  REFUND_TERM,
  TOKEN_STORAGE_KEY,
  hideChoiceToken,
  readChoiceToken,
} from '../../src/components/exchange/exchange-api'
import { accrualFor } from '../../src/modules/loyalty'
import {
  capacityFromPerformance,
  createInventoryService,
} from '../../src/modules/inventory/inventory'
import { memoryCommerceStore } from '../../src/modules/inventory/memoryStore'
import { createPurchaseService } from '../../src/modules/orders/purchase'
import { createOrderService } from '../../src/modules/orders/service'
import { createFakeProvider, fakeBankState } from '../../src/modules/payments'
import { createExchangeService } from '../../src/modules/performance-cancellations/exchange'
import { cancellationNotificationHandlers } from '../../src/modules/performance-cancellations/notifications'
import {
  CANCELLATION_EVENT_KIND,
  CHOICE_OFFER_EVENT_KIND,
  CHOICE_REMINDER_EVENT_KIND,
  EXCHANGING_STALE_MS,
  cancellationClientKey,
  createCancellationService,
  refundKey,
} from '../../src/modules/performance-cancellations/service'
import { memoryCancellationStore } from '../../src/modules/performance-cancellations/store'
import {
  choiceSecretFrom,
  signChoiceToken,
  verifyChoiceToken,
} from '../../src/modules/performance-cancellations/token'
import { DEFAULT_REFUND_POLICY, REFUND_POLICY_KEY } from '../../src/modules/refunds/policy'
import { createRefundService } from '../../src/modules/refunds/service'
import {
  cancelledPerformance,
  findPerformance,
  getShowPage,
  heroSlides,
  listUpcoming,
  type SalePerformance,
  type ShowsData,
} from '../../src/modules/shows'
import { performanceFromCms } from '../../src/modules/shows/cms'
import { performanceLookupFrom } from '../../src/modules/tickets/performances'
import { createWalletService, memoryWalletStore } from '../../src/modules/wallet/service'
import type { StaffRole, StaffUser } from '../../src/payload/access/roles'
import { Performances } from '../../src/payload/collections/Performances'
import type { CmsAuditEntry } from '../../src/payload/audit'
import { MFA_COOKIE, deriveMfaKeys, signMfaCookie } from '../../src/payload/auth/mfa'
import {
  performanceCancellationEndpoints,
  type PerformanceDoc,
} from '../../src/payload/endpoints/performance-cancellations'
import {
  CANCELLATION_CONTEXT,
  SCHEDULED,
  keepPerformanceCancellation,
  writePerformanceCancellation,
} from '../../src/payload/hooks/performanceCancellation'
import { grantBonuses } from './wallet-fixture'

// Пункт 14 юридического аудита: отмена показа театром → 100 % стоимости билета и сервисный сбор
// (ст. 52.1 Закона о культуре) каждому покупателю, в фоне, один раз, с письмом и прогрессом.
const NOW = new Date('2026-11-20T10:00:00Z')
const MIN = 60_000
const STARTS = '2026-11-23T19:00:00+05:00'
const PERF = 'besy-1123-1900'

const performance = (id = PERF): SalePerformance =>
  ({
    id,
    startsAt: STARTS,
    show: { slug: 'besy', title: 'Бесы' },
    venue: { id: 'loft', title: 'Лофт', address: 'ул. Ленина, 1', kind: 'loft' },
    ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity: 20 }],
    seating: null,
    serviceFeeKopecks: 20_000,
  }) as unknown as SalePerformance

let keySeq = 0
const key = () => `key-${String(++keySeq).padStart(16, '0')}`

const CHOICE_SECRET = choiceSecretFrom('test-payload-secret')
const NEXT = 'besy-1124-1900'
const CHEAP = 'besy-1125-1900'

/** Афиша для обмена: отменённый показ и два будущих того же спектакля (второй — дешевле). */
const exchangeShows = (capacity = 20): ShowsData => ({
  venues: [{ id: 'loft', title: 'Лофт', address: 'ул. Ленина, 1', kind: 'loft' }],
  shows: [
    {
      slug: 'besy',
      title: 'Бесы',
      genre: null,
      ageLimit: 16,
      durationMinutes: 120,
      lead: '',
      description: [],
      credits: [],
      eventType: 'spectacle',
      gallery: [],
      posterUrl: '/p.jpg',
      status: 'published',
    },
  ],
  performances: [
    {
      id: PERF,
      showSlug: 'besy',
      venueId: 'loft',
      startsAt: STARTS,
      ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity: 20 }],
      cancelled: { at: null, reason: 'Болезнь', note: null },
    },
    {
      id: NEXT,
      showSlug: 'besy',
      venueId: 'loft',
      startsAt: '2026-11-24T19:00:00+05:00',
      ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 180_000, capacity }],
    },
    {
      id: CHEAP,
      showSlug: 'besy',
      venueId: 'loft',
      startsAt: '2026-11-25T19:00:00+05:00',
      ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 100_000, capacity: 20 }],
    },
  ],
})

const setup = (opts: { capacity?: number } = {}) => {
  let clock = NOW
  const now = () => clock
  const lines: string[] = []
  const log = createLogger({ level: 'debug', write: (l) => lines.push(l) })
  const store = memoryCommerceStore()
  const orders = createOrderService({ store, ticketSecret: 'test-ticket-secret' })
  const walletStore = memoryWalletStore()
  const wallet = createWalletService({ store: walletStore, secret: 'test-wallet-secret-0123' })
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
  const cancellations = memoryCancellationStore(store)
  const service = createCancellationService({ store: cancellations, refunds, log, now })
  const inventory = createInventoryService({ store })
  const shows = exchangeShows(opts.capacity)
  const exchange = createExchangeService({
    store: cancellations,
    cancellations: service,
    commerce: store,
    orders,
    ensureInventory: async (p) => void (await inventory.syncCapacity(capacityFromPerformance(p))),
    shows: async () => shows,
    secret: CHOICE_SECRET,
    log,
    now,
  })
  const ready = store.transaction((tx) =>
    tx.upsertSetting({
      key: REFUND_POLICY_KEY,
      value: { ...DEFAULT_REFUND_POLICY, customerRefundsEnabled: true },
      updatedBy: 'test',
      updatedAt: clock,
    }),
  )

  const buyPaid = async (
    opts: {
      customerId?: string | null
      quantity?: number
      bonus?: number
      certificate?: number
      perf?: string
    } = {},
  ) => {
    const placed = await purchase.checkout({
      clientKey: key(),
      performance: performance(opts.perf),
      selection: { kind: 'tickets', quantities: { std: opts.quantity ?? 2 } },
      email: 'buyer@example.com',
      customerId: opts.customerId === undefined ? 'alice' : opts.customerId,
      requestedBonusKopecks: opts.bonus ?? 0,
      requestedCertificateKopecks: opts.certificate ?? 0,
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
    const tickets = store
      .dump()
      .tickets.filter((t) => t.orderId === placed.orderId)
      .sort((a, b) => (a.number < b.number ? -1 : 1))
    return { orderId: placed.orderId, orderNumber: placed.orderNumber, tickets }
  }

  const certificate = async (customerId: string, rubles: number) => {
    const [cert] = await wallet.issueCertificates(
      { amountKopecks: rubles * 100, count: 1, issuedBy: 'test' },
      clock,
    )
    expect((await wallet.activateCertificate(customerId, cert!.code, clock)).ok).toBe(true)
  }

  const cancel = (extra: { mode?: 'REFUND' | 'EXCHANGE'; choiceDays?: number } = {}) =>
    service.cancel({
      performanceId: PERF,
      showTitle: 'Бесы',
      startsAt: new Date(STARTS),
      venueTitle: 'Лофт',
      reason: 'Болезнь исполнителя главной роли',
      publicNote: 'Приносим извинения.',
      staff: { staffId: '42', role: 'admin' },
      ...extra,
    })

  return {
    store,
    wallet,
    walletStore,
    fake,
    bankState,
    refunds,
    cancellations,
    service,
    exchange,
    orders,
    shows,
    log,
    lines,
    ready,
    buyPaid,
    certificate,
    cancel,
    order: (id: string) => store.dump().orders.find((o) => o.id === id)!,
    ticket: (id: string) => store.dump().tickets.find((t) => t.id === id)!,
    bankRefunds: () => [...bankState.refunds.values()],
    outbox: (kind = CANCELLATION_EVENT_KIND) => store.dump().outbox.filter((o) => o.kind === kind),
    audit: (action: string) => store.dump().audit.filter((a) => a.action === action),
    tick: (ms: number) => (clock = new Date(clock.getTime() + ms)),
    now,
  }
}

describe('cancelled performance is off sale and marked on the site', () => {
  const data: ShowsData = {
    venues: [{ id: 'loft', title: 'Лофт', address: 'ул. Ленина, 1', kind: 'loft' }],
    shows: [
      {
        slug: 'besy',
        title: 'Бесы',
        genre: null,
        ageLimit: 16,
        durationMinutes: 120,
        lead: '',
        description: [],
        credits: [],
        eventType: 'spectacle',
        gallery: [],
        posterUrl: '/p.jpg',
        status: 'published',
      },
    ],
    performances: [
      {
        id: PERF,
        showSlug: 'besy',
        venueId: 'loft',
        startsAt: STARTS,
        ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity: 20 }],
        cancelled: { at: null, reason: 'Болезнь актёра', note: 'Деньги вернём' },
      },
      {
        id: 'besy-1124-1900',
        showSlug: 'besy',
        venueId: 'loft',
        startsAt: '2026-11-24T19:00:00+05:00',
        ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity: 20 }],
      },
    ],
  }

  it('checkout refuses it with a clear reason; other dates still sell', () => {
    expect(findPerformance(data, PERF, NOW)).toBeNull()
    expect(cancelledPerformance(data, PERF)).toMatchObject({ reason: 'Болезнь актёра' })
    expect(findPerformance(data, 'besy-1124-1900', NOW)).not.toBeNull()
    expect(cancelledPerformance(data, 'besy-1124-1900')).toBeNull()
  })

  it('afisha and the show page keep it with the reason; «soon» and slides do not', () => {
    expect(listUpcoming(data, NOW).map((p) => p.id)).toEqual(['besy-1124-1900'])
    const all = listUpcoming(data, NOW, { includeCancelled: true })
    expect(all.map((p) => p.id)).toEqual([PERF, 'besy-1124-1900'])
    expect(all[0]).toMatchObject({ salesOpen: false, availability: null })
    expect(all[0]!.cancelled).toMatchObject({ reason: 'Болезнь актёра', note: 'Деньги вернём' })
    expect(getShowPage(data, 'besy', NOW)!.performances.map((p) => p.id)).toEqual([
      PERF,
      'besy-1124-1900',
    ])
    // В слайдере только премьеры: помечаем спектакль премьерой — отменённый показ всё равно не берётся.
    const premiere = { ...data, shows: data.shows.map((s) => ({ ...s, premiere: true })) }
    expect(heroSlides(premiere, NOW).map((p) => p.id)).toEqual(['besy-1124-1900'])
  })

  it('the account sees the cancellation of the ticket performance', () => {
    expect(performanceLookupFrom(data)(PERF)?.cancelled).toEqual({
      reason: 'Болезнь актёра',
      note: 'Деньги вернём',
    })
  })

  it('CMS field «Показ отменён» maps to the site model', () => {
    const doc = {
      id: 1,
      code: PERF,
      show: { slug: 'besy' },
      venue: { code: 'loft' },
      startsAt: '2026-11-23T14:00:00.000Z',
      cancellation: {
        status: 'cancelled',
        cancelledAt: '2026-11-20T10:00:00.000Z',
        reason: ' Болезнь актёра ',
        publicNote: '',
      },
    }
    const p = performanceFromCms(doc as never, [])
    expect(p?.cancelled).toMatchObject({ reason: 'Болезнь актёра', note: null })
    expect(p?.cancelled?.at).toMatch(/^2026-11-20T15:00:00/)
    const scheduled = performanceFromCms(
      { ...doc, cancellation: { status: 'scheduled' } } as never,
      [],
    )
    expect(scheduled?.cancelled).toBeUndefined()
  })
})

describe('mass refund on cancellation', () => {
  it('preview counts paid orders, 100 % face value and the service fee', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 2 })
    await s.buyPaid({ quantity: 1, customerId: null })
    await s.buyPaid({ quantity: 3, perf: 'other-show' })
    const p = await s.service.preview(PERF)
    // 3 билета × (1500 ₽ + сбор 200 ₽).
    expect(p).toMatchObject({
      orders: 2,
      tickets: 3,
      cashKopecks: 3 * 170_000,
      feeKopecks: 3 * 20_000,
      bonusKopecks: 0,
      unrefundable: [],
    })
  })

  it('refunds every order in full with the fee, sends one email each, audit names the admin', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    const b = await s.buyPaid({ quantity: 1, customerId: null })
    const other = await s.buyPaid({ quantity: 1, perf: 'other-show' })

    const started = await s.cancel()
    expect(started).toMatchObject({ ok: true, duplicate: false })
    // Запрос админки денег не двигает: только очередь.
    expect(s.bankRefunds()).toHaveLength(0)
    expect((await s.service.view(PERF))!.totals).toMatchObject({ orders: 2, PENDING: 2 })
    expect(s.audit('performance.cancelled')).toEqual([
      expect.objectContaining({ actor: 'staff:42', entityId: PERF }),
    ])

    const stats = await s.service.run()
    expect(stats).toMatchObject({ refunded: 2, errors: 0, notified: 2 })
    expect(
      s
        .bankRefunds()
        .map((r) => r.amountKopecks)
        .sort(),
    ).toEqual([170_000, 340_000])
    for (const t of [...a.tickets, ...b.tickets]) expect(s.ticket(t.id).status).toBe('REFUNDED')
    expect(s.order(a.orderId).status).toBe('REFUNDED')
    expect(s.order(b.orderId).status).toBe('REFUNDED')
    // Чужой показ не тронут.
    expect(s.ticket(other.tickets[0]!.id).status).toBe('ISSUED')

    const view = (await s.service.view(PERF))!
    expect(view.status).toBe('DONE')
    expect(view.totals).toMatchObject({ orders: 2, DONE: 2, cashKopecks: 510_000 })
    expect(view.orders.every((o) => o.notified && o.feeKopecks > 0)).toBe(true)
    expect(s.outbox()).toHaveLength(2)
    expect(s.audit('performance.cancellation_done')).toHaveLength(1)
    // Обычное подтверждение банка — тоже по каждому возврату.
    expect(s.outbox('refund.succeeded')).toHaveLength(2)
  })

  it('is idempotent: a second run, a second worker and a repeated click refund nothing twice', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 2 })
    await s.buyPaid({ quantity: 1 })
    await s.cancel()
    await Promise.all([s.service.run(), s.service.run()])
    await s.service.run()
    s.tick(10 * MIN)
    await s.service.run()
    expect(s.bankRefunds()).toHaveLength(2)
    expect(s.store.dump().refunds).toHaveLength(2)
    expect(s.outbox()).toHaveLength(2)
    const again = await s.cancel()
    expect(again).toMatchObject({ ok: true, duplicate: true })
    expect(s.audit('performance.cancelled')).toHaveLength(1)
  })

  it('a crash after the bank call does not open a second refund: the same key is picked up', async () => {
    const s = setup()
    await s.ready
    const { orderId } = await s.buyPaid({ quantity: 2 })
    await s.cancel()
    // Банк вернул деньги, а запись строки упала.
    s.cancellations.failNextUpdates(1)
    const first = await s.service.run()
    expect(first.errors).toBe(1)
    expect(s.bankRefunds()).toHaveLength(1)
    const known = s.store
      .dump()
      .refunds.find(
        (r) => r.idempotencyKey === refundKey('42', cancellationClientKey(PERF, orderId, 0)),
      )
    expect(known).toBeDefined()
    await s.service.run()
    expect(s.bankRefunds()).toHaveLength(1)
    expect((await s.service.view(PERF))!.orders[0]).toMatchObject({
      status: 'DONE',
      refundId: known!.id,
      cashKopecks: 340_000,
      notified: true,
    })
  })

  it('one bank refusal does not stop the others; staff sees it and retries in a new round', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    await s.cancel()
    s.fake.bank.faults.refund = { kind: 'rejected' }
    await s.service.run()
    const view = (await s.service.view(PERF))!
    expect(view.totals).toMatchObject({ DONE: 2, ERROR: 1 })
    expect(view.status).toBe('RUNNING')
    const failed = view.orders.find((o) => o.status === 'ERROR')!
    expect(failed).toMatchObject({ lastError: 'REFUND_FAILED', notified: false })
    // Автоматически банк второй раз не дёргаем — ждём решения сотрудника.
    s.tick(2 * 60 * MIN)
    await s.service.run()
    expect(s.bankRefunds()).toHaveLength(2)

    expect(await s.service.retryErrors(PERF, { staffId: '42', role: 'admin' })).toBe(1)
    await s.service.run()
    const done = (await s.service.view(PERF))!
    expect(done.totals).toMatchObject({ DONE: 3, ERROR: 0 })
    expect(done.status).toBe('DONE')
    expect(s.bankRefunds()).toHaveLength(3)
    expect(s.outbox()).toHaveLength(3)
    expect(s.audit('performance.cancellation_retry')).toHaveLength(1)
  })

  it('a crashing order is retried with backoff while the rest complete', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    await s.cancel()
    const original = s.refunds.requestStaffRefund
    let calls = 0
    s.refunds.requestStaffRefund = async (input) => {
      if (calls++ === 0) throw new Error('ECONNRESET')
      return original(input)
    }
    await s.service.run()
    let view = (await s.service.view(PERF))!
    expect(view.totals).toMatchObject({ DONE: 1, ERROR: 1 })
    expect(view.orders.find((o) => o.status === 'ERROR')!.lastError).toBe('EXCEPTION:Error')
    // До паузы — не повторяем.
    await s.service.run()
    expect(s.bankRefunds()).toHaveLength(1)
    s.tick(5 * MIN)
    await s.service.run()
    view = (await s.service.view(PERF))!
    expect(view.totals).toMatchObject({ DONE: 2, ERROR: 0 })
  })

  it('spent bonuses and certificates come back to the balance like a normal full refund', async () => {
    const s = setup()
    await s.ready
    await s.certificate('alice', 1000)
    await grantBonuses(s.walletStore, 'alice', 90_000, s.now())
    const { orderId } = await s.buyPaid({ quantity: 2, bonus: 90_000, certificate: 300_000 })
    // Билеты 3000 ₽: сертификат 1000 ₽ (до 100 %), бонусы 900 ₽ (30 %), деньгами 1100 ₽ + сбор 400 ₽.
    expect(await s.wallet.certificateBalance('alice', s.now())).toBe(0)
    expect(await s.service.preview(PERF)).toMatchObject({
      bonusKopecks: 90_000,
      certificateKopecks: 100_000,
    })
    await s.cancel()
    await s.service.run()
    expect(s.bankRefunds()[0]!.amountKopecks).toBe(150_000)
    expect((await s.service.view(PERF))!.totals).toMatchObject({
      bonusKopecks: 90_000,
      certificateKopecks: 100_000,
    })
    // Бонусы 900 ₽ — обратно, начисление с денежной части — сторно; сертификат — снова 1000 ₽.
    expect(await s.wallet.balance('alice', s.now())).toBe(90_000)
    expect(await s.wallet.certificateBalance('alice', s.now())).toBe(100_000)
    expect(s.order(orderId).status).toBe('REFUNDED')
  })

  it('tickets returned earlier by the buyer are skipped, not refunded twice', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    const own = await s.refunds.requestCustomerRefund({
      customerId: 'alice',
      ticketNumbers: [a.tickets[0]!.number],
      clientKey: key(),
    })
    expect(own.ok).toBe(true)
    await s.cancel()
    await s.service.run()
    const view = (await s.service.view(PERF))!
    expect(view.totals).toMatchObject({ orders: 1, DONE: 1 })
    expect(s.bankRefunds()).toHaveLength(2)
  })

  it('a booking paid after the cancellation is refunded too (late payment window)', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 1 })
    await s.cancel()
    await s.service.run()
    expect((await s.service.view(PERF))!.status).toBe('DONE')
    // Бронь, сделанная до отмены, оплачена позже.
    await s.buyPaid({ quantity: 1 })
    s.tick(MIN)
    await s.service.run()
    const view = (await s.service.view(PERF))!
    expect(view.totals).toMatchObject({ orders: 2, DONE: 2 })
    expect(view.status).toBe('DONE')
    expect(s.bankRefunds()).toHaveLength(2)
  })

  it('validates the reason; worker job logs the run', async () => {
    const s = setup()
    await s.ready
    expect(
      await s.service.cancel({
        performanceId: PERF,
        showTitle: 'Бесы',
        startsAt: new Date(STARTS),
        venueTitle: null,
        reason: ' a ',
        publicNote: null,
        staff: { staffId: '42', role: 'admin' },
      }),
    ).toEqual({ ok: false, error: 'INVALID_REASON' })
    await s.buyPaid({ quantity: 1 })
    await s.cancel()
    const job = performanceCancellationsJob({ cancellations: async () => s.service, log: s.log })
    expect(job.name).toBe('performances.cancellation')
    await job.run()
    expect(s.lines.some((l) => l.includes('performances.cancellation_run'))).toBe(true)
  })
})

describe('cancellation email', () => {
  it('names the order, the full amount with the fee and when the money arrives', async () => {
    const s = setup()
    await s.ready
    const { orderNumber, tickets } = await s.buyPaid({ quantity: 2 })
    await s.cancel()
    await s.service.run()
    const sent: EmailMessage[] = []
    const handlers = cancellationNotificationHandlers({
      cancellations: s.cancellations,
      commerce: s.store,
      provider: { send: async (m) => void sent.push(m) },
      siteUrl: 'https://teatrturdus.ru',
      choiceSecret: CHOICE_SECRET,
    })
    const [event] = s.outbox()
    expect(event!.payload).toEqual({ performanceId: PERF, orderId: expect.any(String) })
    await handlers[CANCELLATION_EVENT_KIND]!({
      id: event!.id,
      kind: event!.kind,
      dedupeKey: event!.dedupeKey,
      aggregateId: event!.aggregateId,
      payload: event!.payload,
      attempts: 1,
      createdAt: event!.createdAt,
    })
    expect(sent).toHaveLength(1)
    const mail = sent[0]!
    expect(mail.to).toBe('buyer@example.com')
    expect(mail.idempotencyKey).toBe(event!.dedupeKey)
    expect(mail.subject).toContain('отменён')
    expect(mail.text).toContain(orderNumber)
    expect(mail.text).toContain(tickets[0]!.number)
    expect(mail.text).toMatch(/3\s400/)
    expect(mail.text).toMatch(/сервисный сбор: 400/)
    expect(mail.text).toContain('Болезнь исполнителя главной роли')
    expect(mail.text).toContain('10 рабочих дней')
    expect(mail.text).not.toMatch(/обмен/i)
    expect(mail.html).toContain('Показ отменён')
  })

  it('escapes theatre text in HTML', () => {
    const mail = performanceCancelledEmail({
      orderNumber: 'TRD-ABCDEFGH',
      ticketNumbers: ['TRD-ABCDEFGH-01'],
      showTitle: 'Бесы',
      when: '23 ноября 2026 г., пн, 19:00 GMT+5',
      venue: 'Лофт',
      reason: '<script>x</script>',
      publicNote: null,
      cashKopecks: 170_000,
      feeKopecks: 20_000,
      bonusKopecks: 0,
      certificateKopecks: 0,
      completed: true,
      accountUrl: 'https://teatrturdus.ru/account',
    })
    expect(mail.html).not.toContain('<script>')
    expect(mail.subject).toBe('Показ «Бесы» 23 ноября 2026 г. отменён — возвращаем деньги')
    expect(mail.text).toContain('включая сервисный сбор: деньги — на карту.')
  })

  it('no money to the card: no card line, no «returning money» promise, only the parts there are', () => {
    const input = {
      orderNumber: 'TRD-ABCDEFGH',
      ticketNumbers: ['TRD-ABCDEFGH-01'],
      showTitle: 'Бесы',
      when: '23 ноября 2026 г., пн, 19:00 GMT+5',
      venue: 'Лофт',
      reason: 'Болезнь',
      publicNote: null,
      cashKopecks: 0,
      feeKopecks: 0,
      bonusKopecks: 30_000,
      certificateKopecks: 120_000,
      completed: true,
      accountUrl: 'https://teatrturdus.ru/account',
    }
    const mail = performanceCancelledEmail(input)
    expect(mail.subject).toBe('Показ «Бесы» 23 ноября 2026 г. отменён — возвращаем оплату')
    expect(mail.text).not.toMatch(/На карту|на карту|рабочих дней|сервисный сбор/)
    expect(mail.text).toContain(
      'вернём стоимость билетов по заказу TRD-ABCDEFGH: оплата сертификатом — на сертификат, бонусы — на бонусный счёт.',
    )
    expect(mail.html).not.toContain('На карту')
    // Только сертификат — без упоминания бонусов.
    const certOnly = performanceCancelledEmail({ ...input, bonusKopecks: 0 })
    expect(certOnly.text).toContain(': оплата сертификатом — на сертификат.')
    expect(certOnly.text).not.toContain('бонусный счёт')
    // Деньги и бонусы — обе части.
    const mixed = performanceCancelledEmail({
      ...input,
      cashKopecks: 90_000,
      feeKopecks: 20_000,
      certificateKopecks: 0,
    })
    expect(mixed.subject).toContain('возвращаем деньги')
    expect(mixed.text).toContain(
      'включая сервисный сбор: деньги — на карту, бонусы — на бонусный счёт.',
    )
  })
})

describe('CMS: performance cancellation field', () => {
  it('a form save cannot undo the cancellation; the admin action can write it', () => {
    const originalDoc = { cancellation: { status: 'cancelled', reason: 'Болезнь' } }
    const data = { title: 'x', cancellation: { status: 'scheduled' } }
    const kept = keepPerformanceCancellation({
      data,
      originalDoc,
      req: { context: {} },
    } as never) as typeof data
    expect(kept.cancellation).toEqual(originalDoc.cancellation)
    const action = keepPerformanceCancellation({
      data,
      originalDoc,
      req: { context: { [CANCELLATION_CONTEXT]: true } },
    } as never) as typeof data
    expect(action.cancellation).toEqual({ status: 'scheduled' })
  })

  const cancelled = {
    status: 'cancelled',
    cancelledAt: NOW.toISOString(),
    reason: 'Болезнь',
    publicNote: 'Деньги вернутся',
  }

  it('a new performance (form, API, duplicate) is never born cancelled without the action', () => {
    const data = { title: 'Копия', cancellation: { ...cancelled } }
    const created = keepPerformanceCancellation({
      data,
      operation: 'create',
      originalDoc: undefined,
      req: { context: {} },
    } as never) as typeof data
    expect(created.cancellation).toEqual({ ...SCHEDULED })
    expect(created.title).toBe('Копия')
  })

  it('a save of a scheduled performance cannot cancel it past the refund queue', () => {
    const data = { cancellation: { ...cancelled } }
    const saved = keepPerformanceCancellation({
      data,
      operation: 'update',
      originalDoc: { cancellation: { status: 'scheduled' } },
      req: { context: {} },
    } as never) as typeof data
    expect(saved.cancellation).toEqual({ ...SCHEDULED })
    // Частичное обновление без группы — тоже «по плану».
    expect(
      keepPerformanceCancellation({
        data: { title: 'x' },
        operation: 'update',
        originalDoc: {},
        req: { context: {} },
      } as never),
    ).toEqual({ title: 'x', cancellation: { ...SCHEDULED } })
    // Действие отмены (флаг контекста) пишет как есть.
    const action = keepPerformanceCancellation({
      data,
      operation: 'update',
      originalDoc: { cancellation: { status: 'scheduled' } },
      req: { context: { [CANCELLATION_CONTEXT]: true } },
    } as never) as typeof data
    expect(action.cancellation).toEqual(cancelled)
  })

  it('field access: the form and the API cannot write the group, overrideAccess (the action) can', async () => {
    const group = Performances.fields.find(
      (f) => 'name' in f && f.name === 'cancellation',
    ) as Field & { access: Record<string, (args: unknown) => unknown> }
    expect(await group.access.create!({} as never)).toBe(false)
    expect(await group.access.update!({} as never)).toBe(false)
    const run = async (overrideAccess: boolean, operation: 'create' | 'update') => {
      const data: Record<string, unknown> = { cancellation: { ...cancelled } }
      await beforeValidateTraverseFields({
        id: operation === 'update' ? 1 : undefined,
        collection: null,
        context: {},
        data,
        doc: operation === 'update' ? { cancellation: { status: 'scheduled' } } : {},
        fields: [group],
        global: null,
        operation,
        overrideAccess,
        parentIndexPath: '',
        parentIsLocalized: false,
        parentPath: '',
        parentSchemaPath: '',
        req: { context: {}, user: null, locale: null } as never,
        siblingData: data,
        siblingDoc: operation === 'update' ? { cancellation: { status: 'scheduled' } } : {},
      } as never)
      return (data.cancellation as { status?: string } | undefined)?.status
    }
    expect(await run(false, 'update')).toBe('scheduled')
    expect(await run(false, 'create')).not.toBe('cancelled')
    expect(await run(true, 'update')).toBe('cancelled')
    expect(await run(true, 'create')).toBe('cancelled')
  })

  it('a pending draft does not unpublish the performance: published and draft saved in full', async () => {
    const updates: { draft: boolean; data: Record<string, unknown> }[] = []
    const docs = {
      published: { id: 1, code: PERF, _status: 'published', updatedAt: 'a', startsAt: STARTS },
      latest: { id: 1, code: PERF, _status: 'draft', updatedAt: 'b', startsAt: '2026-11-24' },
    }
    const payload = {
      findByID: async ({ draft }: { draft: boolean }) => (draft ? docs.latest : docs.published),
      update: async (args: { draft: boolean; data: Record<string, unknown> }) =>
        void updates.push({ draft: args.draft, data: args.data }),
    }
    const fields = {
      status: 'cancelled' as const,
      cancelledAt: NOW.toISOString(),
      reason: 'Болезнь',
      publicNote: null,
    }
    await writePerformanceCancellation(payload as never, 1, fields)
    expect(updates).toEqual([
      {
        draft: false,
        data: { code: PERF, startsAt: STARTS, cancellation: fields, _status: 'published' },
      },
      { draft: true, data: { code: PERF, startsAt: '2026-11-24', cancellation: fields } },
    ])
    updates.length = 0
    docs.latest = docs.published
    await writePerformanceCancellation(payload as never, 1, fields)
    expect(updates).toEqual([{ draft: false, data: { cancellation: fields } }])
  })
})

describe('admin endpoints', () => {
  const SECRET = 'cancel-endpoints-test-secret-0123456789ab'
  beforeAll(() => vi.stubEnv('PAYLOAD_SECRET', SECRET))
  afterAll(() => vi.unstubAllEnvs())

  let nextId = 300
  const staff = (role: StaffRole): StaffUser => {
    const id = nextId++
    return {
      id,
      email: `${role}${id}@example.com`,
      role,
      collection: 'admin-users',
      _sid: `s${id}`,
    }
  }
  const reqOf = (user: StaffUser, body: unknown = {}) => {
    const headers = new Headers({ host: 'cms.test', origin: 'https://cms.test' })
    headers.set(
      'cookie',
      `${MFA_COOKIE}=${signMfaCookie(
        { userId: String(user.id), sid: user._sid!, expiresAt: new Date(Date.now() + 3600_000) },
        deriveMfaKeys(SECRET).cookie,
      )}`,
    )
    return {
      user,
      headers,
      context: {},
      routeParams: { id: '7' },
      searchParams: new URLSearchParams(),
      json: async () => body,
    } as unknown as PayloadRequest
  }
  const call = async (endpoints: Endpoint[], method: string, path: string, req: PayloadRequest) => {
    const ep = endpoints.find((e) => e.method === method && e.path === path)!
    const res = await ep.handler(req)
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }

  const build = async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 2 })
    const doc: PerformanceDoc = {
      id: 7,
      code: PERF,
      title: 'Бесы · 23 ноября 19:00 · Лофт',
      startsAt: STARTS,
      showTitle: 'Бесы',
      venueTitle: 'Лофт',
      cancellation: null,
    }
    const audit: CmsAuditEntry[] = []
    const marked: unknown[] = []
    const endpoints = performanceCancellationEndpoints({
      cancellations: async () => s.service,
      performance: async () => doc,
      markCancelled: async (_req, _id, fields) => {
        marked.push(fields)
        doc.cancellation = fields
      },
      audit: async (_req, entry) => void audit.push(entry),
      now: () => NOW,
    })
    return { s, endpoints, audit, marked }
  }
  const CANCEL = '/cms/performances/:id/cancel'
  const STATUS = '/cms/performances/:id/cancellation'

  it('only the theatre admin cancels; the cashier sees progress, the editor nothing', async () => {
    const { s, endpoints, audit, marked } = await build()
    const body = { reason: 'Болезнь', expectedOrders: 1, expectedCashKopecks: 340_000 }
    for (const role of ['editor', 'cashier'] as const) {
      const r = await call(endpoints, 'post', CANCEL, reqOf(staff(role), body))
      expect(r.status).toBe(403)
    }
    expect(marked).toHaveLength(0)
    expect(audit.filter((a) => a.result === 'denied')).toHaveLength(2)
    expect((await call(endpoints, 'get', STATUS, reqOf(staff('editor')))).status).toBe(403)
    const seen = await call(endpoints, 'get', STATUS, reqOf(staff('cashier')))
    expect(seen.status).toBe(200)
    expect(seen.body).toMatchObject({
      canCancel: false,
      preview: { orders: 1, cashKopecks: 340_000 },
      progress: null,
    })
    expect(s.bankRefunds()).toHaveLength(0)
  })

  it('confirmation must match the current numbers; then the show is marked and queued', async () => {
    const { s, endpoints, audit, marked } = await build()
    const admin = staff('admin')
    const stale = await call(
      endpoints,
      'post',
      CANCEL,
      reqOf(admin, { reason: 'Болезнь', expectedOrders: 0, expectedCashKopecks: 0 }),
    )
    expect(stale).toMatchObject({ status: 409, body: { error: 'preview_changed' } })
    expect(marked).toHaveLength(0)

    const ok = await call(
      endpoints,
      'post',
      CANCEL,
      reqOf(admin, {
        reason: 'Болезнь',
        publicNote: 'Извините',
        expectedOrders: 1,
        expectedCashKopecks: 340_000,
      }),
    )
    expect(ok.status).toBe(200)
    expect(marked).toEqual([
      {
        status: 'cancelled',
        cancelledAt: NOW.toISOString(),
        reason: 'Болезнь',
        publicNote: 'Извините',
      },
    ])
    expect(ok.body.progress).toMatchObject({ status: 'RUNNING', totals: { orders: 1, PENDING: 1 } })
    // HTTP-запрос денег не двигает.
    expect(s.bankRefunds()).toHaveLength(0)
    expect(audit).toContainEqual(
      expect.objectContaining({ action: 'cms.performance.cancel', result: 'ok', entityId: '7' }),
    )
    expect(s.audit('performance.cancelled')[0]!.actor).toBe(`staff:${admin.id}`)

    const again = await call(
      endpoints,
      'post',
      CANCEL,
      reqOf(admin, { reason: 'Болезнь', expectedOrders: 1, expectedCashKopecks: 340_000 }),
    )
    expect(again.body).toMatchObject({ duplicate: true })
  })

  it('exchange mode: choice days 1–30, deadline in progress, «refund now» for the undecided', async () => {
    const { s, endpoints, audit } = await build()
    const admin = staff('admin')
    const body = { reason: 'Болезнь', expectedOrders: 1, expectedCashKopecks: 340_000 }
    for (const choiceDays of [0, 31, 2.5, '7'])
      expect(
        await call(
          endpoints,
          'post',
          CANCEL,
          reqOf(admin, { ...body, mode: 'exchange', choiceDays }),
        ),
      ).toMatchObject({ status: 400, body: { error: 'invalid_choice_days' } })
    expect(
      await call(endpoints, 'post', CANCEL, reqOf(admin, { ...body, mode: 'swap' })),
    ).toMatchObject({ status: 400 })
    const ok = await call(
      endpoints,
      'post',
      CANCEL,
      reqOf(admin, { ...body, mode: 'exchange', choiceDays: 7 }),
    )
    expect(ok.status).toBe(200)
    expect(ok.body.progress).toMatchObject({
      mode: 'EXCHANGE',
      choiceDeadline: new Date(NOW.getTime() + 7 * 24 * 60 * MIN).toISOString(),
      totals: { AWAITING_CHOICE: 1 },
    })
    const cashier = await call(
      endpoints,
      'post',
      '/cms/performances/:id/cancellation/refund-undecided',
      reqOf(staff('cashier')),
    )
    expect(cashier.status).toBe(403)
    const now = await call(
      endpoints,
      'post',
      '/cms/performances/:id/cancellation/refund-undecided',
      reqOf(admin),
    )
    expect(now).toMatchObject({
      status: 200,
      body: { refunded: 1, progress: { totals: { PENDING: 1 } } },
    })
    expect(audit).toContainEqual(
      expect.objectContaining({
        action: 'cms.performance.cancellation_refund_undecided',
        result: 'ok',
      }),
    )
    expect(s.bankRefunds()).toHaveLength(0)
  })

  it('rejects a missing reason', async () => {
    const { endpoints } = await build()
    const r = await call(endpoints, 'post', CANCEL, reqOf(staff('admin'), { reason: ' ' }))
    expect(r).toMatchObject({ status: 400, body: { error: 'reason_required' } })
  })
})

// Решение театра: при отмене предлагать обмен на другой показ того же спектакля. Обмен — только
// по выбору зрителя (ст. 52.1: возврат 100 % — его право; молчание — возврат).
describe('exchange offer on cancellation', () => {
  const DAY = 24 * 60 * MIN
  const tokenOf = (orderId: string, performanceId = PERF) =>
    signChoiceToken(CHOICE_SECRET, { performanceId, orderId })
  const liveOn = (s: ReturnType<typeof setup>, orderId: string, perf: string) =>
    s.store
      .dump()
      .tickets.filter(
        (t) => t.orderId === orderId && t.performanceId === perf && t.status === 'ISSUED',
      )
  const stock = async (s: ReturnType<typeof setup>, perf: string) =>
    (await s.store.inventory(perf)).find((r) => r.ticketTypeId === 'std')
  const viewFor = async (s: ReturnType<typeof setup>, token: string) => {
    const view = await s.exchange.offer(token)
    if (!view || view === 'EXPIRED') throw new Error(`no view: ${view}`)
    return view
  }

  it('orders wait for the choice: one offer email each, no money moves', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 2 })
    await s.buyPaid({ quantity: 1, customerId: null })
    expect(await s.cancel({ mode: 'EXCHANGE', choiceDays: 0 })).toEqual({
      ok: false,
      error: 'INVALID_CHOICE_DAYS',
    })
    const started = await s.cancel({ mode: 'EXCHANGE' })
    expect(started).toMatchObject({ ok: true, cancellation: { mode: 'EXCHANGE' } })
    if (!started.ok) throw new Error('cancel failed')
    // По умолчанию — 14 дней на выбор.
    expect(started.cancellation.choiceDeadline).toEqual(new Date(NOW.getTime() + 14 * DAY))
    expect((await s.service.view(PERF))!.totals).toMatchObject({ orders: 2, AWAITING_CHOICE: 2 })
    await s.service.run()
    await s.service.run()
    expect(s.outbox(CHOICE_OFFER_EVENT_KIND)).toHaveLength(2)
    expect(s.outbox(CANCELLATION_EVENT_KIND)).toHaveLength(0)
    expect(s.bankRefunds()).toHaveLength(0)
    const view = (await s.service.view(PERF))!
    expect(view).toMatchObject({ status: 'RUNNING', mode: 'EXCHANGE' })
    expect(view.orders.every((o) => o.offerSent && o.status === 'AWAITING_CHOICE')).toBe(true)
  })

  it('exchange: same tickets on another date, no extra charge, new tickets email, no refund', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    const b = await s.buyPaid({ quantity: 1, customerId: null })
    await s.cancel({ mode: 'EXCHANGE' })
    await s.service.run()

    const offer = await viewFor(s, tokenOf(a.orderId))
    expect(offer).toMatchObject({
      state: 'awaiting',
      orderNumber: a.orderNumber,
      tickets: [{ title: 'Стандарт', quantity: 2, paidKopecks: 150_000 }],
      refund: { cashKopecks: 340_000, feeKopecks: 40_000 },
      seated: false,
    })
    // Отменённый показ сам себе не вариант; дороже — без доплаты, дешевле — разница не возвращается.
    expect(offer.options.map((o) => [o.performanceId, o.price])).toEqual([
      [NEXT, 'higher'],
      [CHEAP, 'lower'],
    ])

    const done = await s.exchange.exchange(tokenOf(a.orderId), NEXT)
    expect(done).toMatchObject({
      ok: true,
      duplicate: false,
      view: { state: 'exchanged', exchangedTo: { performanceId: NEXT } },
    })
    // Старые билеты аннулированы, новые — на новый показ с теми же долями оплаты.
    for (const t of a.tickets) expect(s.ticket(t.id).status).toBe('EXCHANGED')
    const fresh = liveOn(s, a.orderId, NEXT)
    expect(fresh).toHaveLength(2)
    expect(fresh.map((t) => t.number)).toEqual([`${a.orderNumber}-03`, `${a.orderNumber}-04`])
    expect(fresh.every((t) => t.priceKopecks === 150_000 && t.feeKopecks === 20_000)).toBe(true)
    expect(s.order(a.orderId)).toMatchObject({ status: 'PAID', cashKopecks: 340_000 })
    expect(await stock(s, NEXT)).toMatchObject({ sold: 2, held: 0 })
    // Обычное письмо с билетами — отдельным событием, не дублем письма об оплате.
    const mails = s.outbox('order.paid').filter((o) => o.aggregateId === a.orderId)
    expect(mails.map((m) => m.dedupeKey).sort()).toEqual([
      `order.exchanged:${a.orderId}:${PERF}`,
      `order.paid:${a.orderId}`,
    ])
    expect(s.audit('order.exchanged')).toHaveLength(1)

    // Второй зритель молчит до срока — ему возврат; обменявшему — нет.
    s.tick(15 * DAY)
    await s.service.run()
    expect(s.bankRefunds().map((r) => r.amountKopecks)).toEqual([170_000])
    expect(s.order(b.orderId).status).toBe('REFUNDED')
    const view = (await s.service.view(PERF))!
    expect(view).toMatchObject({ status: 'DONE', totals: { EXCHANGED: 1, DONE: 1 } })
    expect(view.orders.find((o) => o.status === 'EXCHANGED')!.exchangedTo).toBe(NEXT)
    // Письмо об отмене с возвратом — только тому, кому вернули.
    expect(s.outbox(CANCELLATION_EVENT_KIND).map((o) => o.aggregateId)).toEqual([b.orderId])
  })

  it('exchanged tickets refunded later close the order as REFUNDED', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    await s.cancel({ mode: 'EXCHANGE' })
    expect((await s.exchange.exchange(tokenOf(a.orderId), CHEAP)).ok).toBe(true)
    const result = await s.refunds.requestStaffRefund({
      staff: { kind: 'staff', staffId: '42', role: 'admin' },
      orderNumber: a.orderNumber,
      ticketNumbers: liveOn(s, a.orderId, CHEAP).map((t) => t.number),
      reason: 'тест',
      includeFee: true,
      percent: 100,
      clientKey: key(),
    })
    expect(result.ok).toBe(true)
    // Деньги — по долям старых билетов (оплаченное), а не по цене нового показа.
    expect(s.bankRefunds()[0]!.amountKopecks).toBe(340_000)
    expect(s.order(a.orderId).status).toBe('REFUNDED')
  })

  it('refund choice goes to the regular mass refund; exchange is no longer possible', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    await s.cancel({ mode: 'EXCHANGE' })
    await s.service.run()
    const chosen = await s.exchange.refund(tokenOf(a.orderId))
    expect(chosen).toMatchObject({ ok: true, duplicate: false, view: { state: 'refund' } })
    expect(await s.exchange.refund(tokenOf(a.orderId))).toMatchObject({ ok: true, duplicate: true })
    expect(await s.exchange.exchange(tokenOf(a.orderId), NEXT)).toMatchObject({
      ok: false,
      error: 'REFUND_CHOSEN',
    })
    await s.service.run()
    expect(s.bankRefunds().map((r) => r.amountKopecks)).toEqual([340_000])
    expect(s.order(a.orderId).status).toBe('REFUNDED')
    expect(s.outbox(CANCELLATION_EVENT_KIND)).toHaveLength(1)
    expect((await s.service.view(PERF))!.status).toBe('DONE')
    expect(s.audit('performance.cancellation_choice')).toHaveLength(1)
  })

  it('deadline passed: everyone who did not choose is refunded automatically', async () => {
    const s = setup()
    await s.ready
    await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 2 })
    await s.cancel({ mode: 'EXCHANGE', choiceDays: 3 })
    await s.service.run()
    s.tick(3 * DAY - MIN)
    await s.service.run()
    expect(s.bankRefunds()).toHaveLength(0)
    s.tick(MIN)
    const stats = await s.service.run()
    expect(stats).toMatchObject({ expired: 2, refunded: 2 })
    expect((await s.service.view(PERF))!).toMatchObject({ status: 'DONE', totals: { DONE: 2 } })
    // После срока ссылка обмен не даёт — только сообщение о возврате.
    const orderId = s.store.dump().orders[0]!.id
    expect(await s.exchange.exchange(tokenOf(orderId), NEXT)).toMatchObject({
      ok: false,
      error: 'REFUND_CHOSEN',
    })
  })

  it('a double click or two tabs exchange once', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    await s.cancel({ mode: 'EXCHANGE' })
    const results = await Promise.all([
      s.exchange.exchange(tokenOf(a.orderId), NEXT),
      s.exchange.exchange(tokenOf(a.orderId), NEXT),
      s.exchange.exchange(tokenOf(a.orderId), CHEAP),
    ])
    expect(results.filter((r) => r.ok && !r.duplicate)).toHaveLength(1)
    const tickets = s.store.dump().tickets.filter((t) => t.orderId === a.orderId)
    expect(tickets.filter((t) => t.status === 'ISSUED')).toHaveLength(2)
    expect(tickets).toHaveLength(4)
    expect(s.audit('order.exchanged')).toHaveLength(1)
    const target = (await s.service.view(PERF))!.orders[0]!.exchangedTo!
    // Повтор того же выбора — тот же обмен.
    expect(await s.exchange.exchange(tokenOf(a.orderId), target)).toMatchObject({
      ok: true,
      duplicate: true,
    })
    expect(s.store.dump().tickets.filter((t) => t.orderId === a.orderId)).toHaveLength(4)
  })

  it('race for the last seats: one wins, the other gets SOLD_OUT and can still choose', async () => {
    const s = setup({ capacity: 2 })
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    const b = await s.buyPaid({ quantity: 2 })
    await s.cancel({ mode: 'EXCHANGE' })
    const [ra, rb] = await Promise.all([
      s.exchange.exchange(tokenOf(a.orderId), NEXT),
      s.exchange.exchange(tokenOf(b.orderId), NEXT),
    ])
    expect([ra, rb].filter((r) => r.ok)).toHaveLength(1)
    const lost = [ra, rb].find((r) => !r.ok)!
    expect(lost).toMatchObject({ ok: false, error: 'SOLD_OUT', view: { state: 'awaiting' } })
    // Вместимость не превышена; на проигравшем показе больше нет варианта NEXT.
    expect(await stock(s, NEXT)).toMatchObject({ capacity: 2, sold: 2 })
    expect(lost.view!.options.map((o) => o.performanceId)).toEqual([CHEAP])
    expect((await s.service.view(PERF))!.totals).toMatchObject({ EXCHANGED: 1, AWAITING_CHOICE: 1 })
  })

  it('a token of another order, another show or another secret is rejected', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    const other = await s.buyPaid({ quantity: 1, perf: 'other-show' })
    await s.cancel({ mode: 'EXCHANGE' })
    const good = tokenOf(a.orderId)
    expect(verifyChoiceToken(CHOICE_SECRET, good)).toEqual({
      performanceId: PERF,
      orderId: a.orderId,
    })
    // Подменили заказ в токене — подпись не сходится.
    const [, sig] = good.split('.')
    const forged = `${Buffer.from(`${PERF}|${other.orderId}`).toString('base64url')}.${sig}`
    expect(verifyChoiceToken(CHOICE_SECRET, forged)).toBeNull()
    expect(await s.exchange.offer(forged)).toBeNull()
    expect(await s.exchange.exchange(forged, NEXT)).toEqual({ ok: false, error: 'NOT_FOUND' })
    expect(await s.exchange.refund(forged)).toEqual({ ok: false, error: 'NOT_FOUND' })
    // Чужой секрет.
    const alien = signChoiceToken(choiceSecretFrom('other-secret'), {
      performanceId: PERF,
      orderId: a.orderId,
    })
    expect(await s.exchange.offer(alien)).toBeNull()
    // Настоящая подпись, но заказ не из этой отмены.
    expect(await s.exchange.offer(tokenOf(other.orderId))).toBeNull()
    expect(await s.exchange.offer('garbage')).toBeNull()
    expect(s.bankRefunds()).toHaveLength(0)
  })

  it('one reminder two days before the deadline, none after a choice', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    await s.service.run()
    s.tick(11 * DAY)
    await s.service.run()
    expect(s.outbox(CHOICE_REMINDER_EVENT_KIND)).toHaveLength(0)
    await s.exchange.refund(tokenOf(a.orderId))
    s.tick(DAY + MIN)
    await Promise.all([s.service.run(), s.service.run()])
    await s.service.run()
    s.tick(DAY)
    await s.service.run()
    const reminders = s.outbox(CHOICE_REMINDER_EVENT_KIND)
    expect(reminders).toHaveLength(1)
    expect(reminders[0]!.aggregateId).not.toBe(a.orderId)
    // Окно выбора 2 дня и короче — без напоминания (оно пришло бы вместе с первым письмом).
    const short = setup()
    await short.ready
    await short.buyPaid({ quantity: 1 })
    await short.cancel({ mode: 'EXCHANGE', choiceDays: 2 })
    await short.service.run()
    short.tick(DAY)
    await short.service.run()
    expect(short.outbox(CHOICE_REMINDER_EVENT_KIND)).toHaveLength(0)
  })

  it('admin «refund now to everyone who did not choose»', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    await s.exchange.exchange(tokenOf(a.orderId), NEXT)
    expect(await s.service.refundUndecided(PERF, { staffId: '42', role: 'admin' })).toBe(2)
    await s.service.run()
    expect(s.bankRefunds()).toHaveLength(2)
    expect((await s.service.view(PERF))!).toMatchObject({
      status: 'DONE',
      totals: { EXCHANGED: 1, DONE: 2, AWAITING_CHOICE: 0 },
    })
    expect(s.audit('performance.cancellation_refund_undecided')).toHaveLength(1)
  })

  it('an exchange stuck after a crash is resolved by the worker', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    const b = await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    // a: упали после обмена, до отметки строки; b: упали до обмена.
    for (const o of [a, b])
      await s.cancellations.updateOrderIf(
        PERF,
        o.orderId,
        'AWAITING_CHOICE',
        { status: 'EXCHANGING', exchangedTo: NEXT, choiceAt: s.now() },
        s.now(),
      )
    await createInventoryService({ store: s.store }).syncCapacity(
      capacityFromPerformance(s.shows.performances.find((p) => p.id === NEXT)!),
    )
    const swapped = await s.orders.exchangeTickets(
      {
        orderId: a.orderId,
        fromPerformanceId: PERF,
        to: {
          performanceId: NEXT,
          snapshot: {
            showTitle: 'Бесы',
            showSlug: 'besy',
            startsAt: new Date(STARTS),
            venue: null,
          },
          titles: {},
        },
        actor: 'test',
      },
      s.now(),
    )
    expect(swapped).toMatchObject({ ok: true, duplicate: false })
    await s.service.run()
    expect((await s.service.view(PERF))!.totals).toMatchObject({ EXCHANGING: 2 })
    s.tick(EXCHANGING_STALE_MS)
    await s.service.run()
    const rows = (await s.service.view(PERF))!.orders
    expect(rows.find((o) => o.orderNumber === a.orderNumber)!.status).toBe('EXCHANGED')
    expect(rows.find((o) => o.orderNumber === b.orderNumber)).toMatchObject({
      status: 'AWAITING_CHOICE',
      exchangedTo: null,
    })
  })

  it('offer and reminder emails: both actions by signed link, deadline, amounts; none after a choice', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 2 })
    await s.cancel({ mode: 'EXCHANGE' })
    await s.service.run()
    const sent: EmailMessage[] = []
    const handlers = cancellationNotificationHandlers({
      cancellations: s.cancellations,
      commerce: s.store,
      provider: { send: async (m) => void sent.push(m) },
      siteUrl: 'https://teatrturdus.ru/',
      choiceSecret: CHOICE_SECRET,
      now: s.now,
    })
    const deliver = async (kind: string, reminder = false) => {
      const event = {
        id: 'e1',
        kind,
        dedupeKey: `${kind}:${PERF}:${a.orderId}`,
        aggregateId: a.orderId,
        payload: { performanceId: PERF, orderId: a.orderId },
        attempts: 1,
        createdAt: s.now(),
      }
      await handlers[kind]!(event)
      return reminder
    }
    await deliver(CHOICE_OFFER_EVENT_KIND)
    const mail = sent[0]!
    const url = `https://teatrturdus.ru/exchange?token=${tokenOf(a.orderId)}`
    expect(mail.subject).toContain('обмен на другую дату или возврат')
    expect(mail.text).toContain(`Обменять на другой показ: ${url}`)
    expect(mail.text).toContain(`Вернуть деньги: ${url}&action=refund`)
    expect(mail.text).toContain('без доплаты')
    expect(mail.text).toContain('разница не возвращается')
    expect(mail.text).toContain('деньги вернутся автоматически')
    expect(mail.text).toMatch(/На карту: 3\s400/)
    expect(mail.text).toContain(CANCELLATION_REFUND_TERM)
    expect(mail.html).toContain('Вернуть деньги')
    await deliver(CHOICE_REMINDER_EVENT_KIND)
    expect(sent[1]!.subject).toContain('Напоминание')
    await s.exchange.refund(tokenOf(a.orderId))
    await deliver(CHOICE_REMINDER_EVENT_KIND)
    expect(sent).toHaveLength(2)
  })

  // Ревью M1: после срока выбора ссылка не раскрывает заказ (кроме итога обмена до нового показа).
  it('after the deadline the link shows no order data; an exchange result lives until the new show', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    const b = await s.buyPaid({ quantity: 1 })
    const c = await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE', choiceDays: 3 })
    expect((await s.exchange.exchange(tokenOf(a.orderId), NEXT)).ok).toBe(true)
    expect((await s.exchange.refund(tokenOf(b.orderId))).ok).toBe(true)
    s.tick(3 * DAY)
    // Срок вышел (worker ещё не дошёл): ни ожидающему, ни выбравшему возврат — данных нет.
    expect(await s.exchange.offer(tokenOf(b.orderId))).toBe('EXPIRED')
    expect(await s.exchange.offer(tokenOf(c.orderId))).toBe('EXPIRED')
    const late = await s.exchange.exchange(tokenOf(c.orderId), NEXT)
    expect(late).toMatchObject({ ok: false, error: 'CLOSED' })
    expect(late.view).toBeUndefined()
    // Обменявший видит, куда идти, — до начала нового показа (24.11 19:00 +05).
    expect(await viewFor(s, tokenOf(a.orderId))).toMatchObject({
      state: 'exchanged',
      exchangedTo: { performanceId: NEXT },
    })
    s.tick(DAY + 5 * 60 * MIN)
    expect(await s.exchange.offer(tokenOf(a.orderId))).toBe('EXPIRED')
    // Чужая/битая ссылка — по-прежнему «недействительна», а не «истекла».
    expect(await s.exchange.offer('garbage')).toBeNull()
  })

  it('the exchange page takes the token out of the address bar and keeps it in the tab', () => {
    const stored = new Map<string, string>()
    const replaced: string[] = []
    const win = {
      location: { href: 'https://teatrturdus.ru/exchange?token=abc.def&action=refund' },
      history: {
        replaceState: (_: unknown, __: string, url?: string | null) => {
          replaced.push(url ?? '')
          win.location.href = `https://teatrturdus.ru${url}`
        },
      },
      sessionStorage: {
        getItem: (k: string) => stored.get(k) ?? null,
        setItem: (k: string, v: string) => void stored.set(k, v),
      },
    }
    const token = readChoiceToken(win)
    expect(token).toBe('abc.def')
    hideChoiceToken(win, token)
    expect(replaced).toEqual(['/exchange?action=refund'])
    expect(stored.get(TOKEN_STORAGE_KEY)).toBe('abc.def')
    // Обновили страницу — токена в адресе нет, он во вкладке.
    expect(readChoiceToken(win)).toBe('abc.def')
    hideChoiceToken(win, 'abc.def')
    expect(replaced).toHaveLength(1)
  })

  // Ревью M2: вариант, на который обмен всегда падал, и ложное «срок истёк».
  it('a show where the order already has this category is not offered; refusal is honest', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    const item = s.store.dump().items.find((i) => i.orderId === a.orderId)!
    await s.store.transaction((tx) =>
      tx.insertItems([
        { ...item, id: '00000000-0000-4000-8000-0000000000aa', performanceId: NEXT },
      ]),
    )
    const view = await viewFor(s, tokenOf(a.orderId))
    expect(view.options.map((o) => o.performanceId)).toEqual([CHEAP])
    // Прямой запрос на этот показ — «нет такого варианта», не «срок истёк».
    expect(await s.exchange.exchange(tokenOf(a.orderId), NEXT)).toMatchObject({
      ok: false,
      error: 'NOT_AVAILABLE',
      view: { state: 'awaiting' },
    })
    expect((await s.service.view(PERF))!.totals).toMatchObject({ AWAITING_CHOICE: 1 })
  })

  it('the sales core refusing the show maps to NOT_EXCHANGEABLE, a locked order to ORDER_LOCKED', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    const b = await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    const inventory = createInventoryService({ store: s.store })
    const refusing = createExchangeService({
      store: s.cancellations,
      cancellations: s.service,
      commerce: s.store,
      orders: { exchangeTickets: async () => ({ ok: false, error: 'NOT_EXCHANGEABLE' }) },
      ensureInventory: async (p) => void (await inventory.syncCapacity(capacityFromPerformance(p))),
      shows: async () => s.shows,
      secret: CHOICE_SECRET,
      log: s.log,
      now: s.now,
    })
    expect(await refusing.exchange(tokenOf(a.orderId), NEXT)).toMatchObject({
      ok: false,
      error: 'NOT_EXCHANGEABLE',
      view: { state: 'awaiting' },
    })
    // Заказ на ручной проверке: обмена на сайте нет (и вариантов не показываем), возврат — есть.
    expect(
      await s.store.transaction((tx) =>
        tx.updateOrder(b.orderId, 'PAID', { status: 'NEEDS_REVIEW' }, s.now()),
      ),
    ).toBe(true)
    const locked = await viewFor(s, tokenOf(b.orderId))
    expect(locked).toMatchObject({ state: 'awaiting', orderLocked: true, options: [] })
    expect(await s.exchange.exchange(tokenOf(b.orderId), NEXT)).toMatchObject({
      ok: false,
      error: 'ORDER_LOCKED',
    })
    expect(await refusing.exchange(tokenOf(b.orderId), NEXT)).toMatchObject({
      ok: false,
      error: 'ORDER_LOCKED',
    })
    expect((await s.exchange.refund(tokenOf(b.orderId))).ok).toBe(true)
  })

  it('an error after the sales core committed still marks the exchange; before — gives the choice back', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    const b = await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    const inventory = createInventoryService({ store: s.store })
    const withOrders = (exchangeTickets: typeof s.orders.exchangeTickets) =>
      createExchangeService({
        store: s.cancellations,
        cancellations: s.service,
        commerce: s.store,
        orders: { exchangeTickets },
        ensureInventory: async (p) =>
          void (await inventory.syncCapacity(capacityFromPerformance(p))),
        shows: async () => s.shows,
        secret: CHOICE_SECRET,
        log: s.log,
        now: s.now,
      })
    const lostAck = withOrders(async (input, at) => {
      await s.orders.exchangeTickets(input, at)
      throw new Error('connection lost after commit')
    })
    expect(await lostAck.exchange(tokenOf(a.orderId), NEXT)).toMatchObject({
      ok: true,
      view: { state: 'exchanged', exchangedTo: { performanceId: NEXT } },
    })
    const crashed = withOrders(async () => {
      throw new Error('db down')
    })
    await expect(crashed.exchange(tokenOf(b.orderId), NEXT)).rejects.toThrow('db down')
    const rows = (await s.service.view(PERF))!.orders
    expect(rows.find((o) => o.orderNumber === a.orderNumber)!.status).toBe('EXCHANGED')
    expect(rows.find((o) => o.orderNumber === b.orderNumber)).toMatchObject({
      status: 'AWAITING_CHOICE',
      exchangedTo: null,
    })
  })

  it('a repeated sales-core exchange is a duplicate only for the same target show', async () => {
    const s = setup()
    await s.ready
    const a = await s.buyPaid({ quantity: 1 })
    await s.cancel({ mode: 'EXCHANGE' })
    expect((await s.exchange.exchange(tokenOf(a.orderId), NEXT)).ok).toBe(true)
    const again = (to: string) =>
      s.orders.exchangeTickets(
        {
          orderId: a.orderId,
          fromPerformanceId: PERF,
          to: {
            performanceId: to,
            snapshot: {
              showTitle: 'Бесы',
              showSlug: 'besy',
              startsAt: new Date(STARTS),
              venue: null,
            },
            titles: {},
          },
          actor: 'test',
        },
        s.now(),
      )
    expect(await again(NEXT)).toMatchObject({ ok: true, duplicate: true })
    expect(await again(CHEAP)).toEqual({ ok: false, error: 'NOTHING_TO_EXCHANGE' })
  })

  it('the refund term is the standard wording everywhere; the account shows exchanged tickets', () => {
    expect(CANCELLATION_REFUND_TERM).toBe(
      'Деньги вернутся на карту, с которой была оплата; обычно это занимает до 10 рабочих дней, точный срок зависит от банка, выпустившего карту.',
    )
    expect(REFUND_TERM).toBe(CANCELLATION_REFUND_TERM)
    expect(CANCELLATION_REFUND_TERM).not.toMatch(/заглушк|подтверд/i)
  })
})

describe('bonuses are not accrued on the part paid by a gift certificate', () => {
  it('accrual base is the cash part of tickets only', async () => {
    const s = setup()
    await s.ready
    await s.certificate('alice', 1000)
    // Билеты 2 × 1500 ₽: сертификат 1000 ₽, деньгами 2000 ₽ + сбор 400 ₽.
    const { orderId } = await s.buyPaid({ quantity: 2, certificate: 300_000 })
    expect(s.order(orderId)).toMatchObject({ certificateKopecks: 100_000, cashKopecks: 240_000 })
    const accrued = await s.wallet.balance('alice', s.now())
    expect(accrued).toBe(accrualFor(200_000))
    expect(accrued).toBeLessThan(accrualFor(300_000))
  })
})
