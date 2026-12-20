import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'

import { sql } from '@payloadcms/db-postgres/drizzle'
import { drizzle } from '@payloadcms/db-postgres/drizzle/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { accountsTables } from '../../src/db/schema/accounts'
import { commerceTables } from '../../src/db/schema/commerce'
import { walletTables } from '../../src/db/schema/wallet'
import { createLogger } from '../../src/lib/log'
import {
  capacityFromPerformance,
  createInventoryService,
} from '../../src/modules/inventory/inventory'
import { pgCommerceStore } from '../../src/modules/inventory/pgStore'
import { createPurchaseService } from '../../src/modules/orders/purchase'
import { createOrderService } from '../../src/modules/orders/service'
import { createFakeProvider, fakeBankState } from '../../src/modules/payments'
import { createExchangeService } from '../../src/modules/performance-cancellations/exchange'
import { pgCancellationStore } from '../../src/modules/performance-cancellations/pgStore'
import {
  CANCELLATION_EVENT_KIND,
  CHOICE_OFFER_EVENT_KIND,
  createCancellationService,
} from '../../src/modules/performance-cancellations/service'
import {
  choiceSecretFrom,
  signChoiceToken,
} from '../../src/modules/performance-cancellations/token'
import { DEFAULT_REFUND_POLICY } from '../../src/modules/refunds/policy'
import { createRefundService } from '../../src/modules/refunds/service'
import type { SalePerformance, ShowsData } from '../../src/modules/shows'
import { pgWalletStore } from '../../src/modules/wallet/pgStore'
import { createWalletService } from '../../src/modules/wallet/service'

import { grantBonuses } from './wallet-fixture'

/**
 * Отмена показа и массовый возврат (пункт 14 аудита) на настоящем PostgreSQL: все pg-хранилища
 * (продажи, кошелёк, возвраты, отмены), параллельные прогоны worker и отказ банка. Только с
 * CANCELLATIONS_PG_URL (или REFUNDS_PG_URL) — ОДНОРАЗОВАЯ база: схема public пересоздаётся.
 * Например:
 *   docker run --rm -d --name cancellations-pg-test -p 127.0.0.1:55441:5432 \
 *     -e POSTGRES_PASSWORD=x postgres:16.15-alpine
 *   CANCELLATIONS_PG_URL=postgres://postgres:x@127.0.0.1:55441/postgres \
 *     pnpm vitest run performance-cancellations-pg
 */
const url = process.env.CANCELLATIONS_PG_URL ?? process.env.REFUNDS_PG_URL

const NOW = new Date('2026-11-20T10:00:00Z')
const MIN = 60_000
const STARTS = '2026-11-23T19:00:00+05:00'
const STAFF = { staffId: '42', role: 'admin' }
// Десятки запросов к базе на тест: запас для загруженной машины.
const SLOW = 30_000

describe.skipIf(!url)('performance cancellation on PostgreSQL', () => {
  const db = drizzle({ connection: { connectionString: url!, max: 30 } })
  const store = pgCommerceStore(db as unknown as Parameters<typeof pgCommerceStore>[0])
  const walletStore = pgWalletStore(db as unknown as Parameters<typeof pgWalletStore>[0])
  const cancellations = pgCancellationStore(
    db as unknown as Parameters<typeof pgCancellationStore>[0],
  )
  let clock = NOW
  const now = () => clock
  const log = createLogger({ write: () => {} })
  const wallet = createWalletService({ store: walletStore, secret: 'pg-wallet-secret-0123456789' })
  const bankState = fakeBankState()
  const fake = createFakeProvider({ secret: 'pg-fake-bank', state: bankState, now })
  const call = { sleep: async () => {} }
  const orders = createOrderService({ store, ticketSecret: 'pg-ticket-secret' })
  const purchase = createPurchaseService({
    orders,
    inventory: createInventoryService({ store }),
    stock: store,
    wallet,
    provider: fake.provider,
    statusSecret: 'pg-status',
    log,
    now,
    call,
    allowPlaceholderPrices: true,
  })
  const refunds = createRefundService({ store, provider: fake.provider, wallet, log, now, call })
  const service = createCancellationService({ store: cancellations, refunds, log, now })
  // Второй worker: свой экземпляр сервиса на той же базе.
  const otherWorker = createCancellationService({ store: cancellations, refunds, log, now })
  const choiceSecret = choiceSecretFrom('pg-payload-secret')
  const inventory = createInventoryService({ store })
  let shows: ShowsData = { venues: [], shows: [], performances: [] }
  // Два экземпляра сайта на одной базе (двойной клик в двух вкладках может уйти на разные).
  const exchangeOn = () =>
    createExchangeService({
      store: cancellations,
      cancellations: service,
      commerce: store,
      orders,
      ensureInventory: async (p) => void (await inventory.syncCapacity(capacityFromPerformance(p))),
      shows: async () => shows,
      secret: choiceSecret,
      log,
      now,
    })
  const exchange = exchangeOn()
  const otherSite = exchangeOn()

  let seq = 0
  const key = () => `pg-cancel-key-${String(++seq).padStart(8, '0')}`
  // Код показа уникален на запуск: тест проходит и на базе после прошлого прогона.
  const run = randomUUID().slice(0, 8)
  const perfId = (name: string) => `${name}-${run}`
  const performance = (id: string) =>
    ({
      id,
      startsAt: STARTS,
      show: { slug: 'besy', title: 'Бесы' },
      venue: { id: 'loft', title: 'Лофт', address: 'ул. Ленина, 1', kind: 'loft' },
      ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity: 20 }],
      seating: null,
      serviceFeeKopecks: 20_000,
    }) as unknown as SalePerformance

  const customer = async () => {
    const id = randomUUID()
    await db.execute(
      sql`INSERT INTO accounts_customers (id, email, created_at) VALUES (${id}, ${`${id}@example.com`}, ${NOW})`,
    )
    return id
  }

  const buyPaid = async (
    perf: string,
    customerId: string | null,
    quantity: number,
    bonus = 0,
    certificate = 0,
  ) => {
    const placed = await purchase.checkout({
      clientKey: key(),
      performance: performance(perf),
      selection: { kind: 'tickets', quantities: { std: quantity } },
      email: 'buyer@example.com',
      customerId,
      requestedBonusKopecks: bonus,
      requestedCertificateKopecks: certificate,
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
    const tickets = await store.tickets(placed.orderId)
    return { ...placed, payment, tickets }
  }

  const cancel = (performanceId: string) =>
    service.cancel({
      performanceId,
      showTitle: 'Бесы',
      startsAt: new Date(STARTS),
      venueTitle: 'Лофт',
      reason: 'Болезнь исполнителя главной роли',
      publicNote: 'Приносим извинения.',
      staff: STAFF,
    })

  const count = async (query: ReturnType<typeof sql>) =>
    Number((await db.execute<{ n: string }>(query)).rows[0]!.n)
  const bankRefunds = (paymentIds: string[]) =>
    [...bankState.refunds.values()].filter((r) => paymentIds.includes(r.paymentId))
  const notices = (orderId: string) =>
    count(
      sql`SELECT count(*) AS n FROM commerce_outbox WHERE kind = ${CANCELLATION_EVENT_KIND} AND aggregate_id = ${orderId}`,
    )
  const refundRows = (orderId: string) =>
    count(sql`SELECT count(*) AS n FROM commerce_refunds WHERE order_id = ${orderId}`)
  const audits = (action: string, performanceId: string) =>
    count(
      sql`SELECT count(*) AS n FROM commerce_audit_log WHERE action = ${action} AND entity_id = ${performanceId}`,
    )

  beforeAll(async () => {
    const kit = createRequire(path.resolve('node_modules/@payloadcms/db-postgres/package.json'))(
      'drizzle-kit/api',
    ) as {
      generateDrizzleJson: (imports: Record<string, unknown>) => Promise<unknown>
      generateMigration: (prev: unknown, cur: unknown) => Promise<string[]>
    }
    const statements = await kit.generateMigration(
      await kit.generateDrizzleJson({}),
      await kit.generateDrizzleJson({ ...accountsTables, ...commerceTables, ...walletTables }),
    )
    await db.execute(sql.raw('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'))
    for (const statement of statements) await db.execute(sql.raw(statement))
    await refunds.updatePolicy(
      { ...DEFAULT_REFUND_POLICY, customerRefundsEnabled: true },
      { kind: 'staff', ...STAFF },
    )
  }, 60_000)

  afterAll(async () => {
    await db.$client.end()
  })

  it(
    'refunds every order in full with the fee; bonuses and certificate come back; one email each; DONE',
    async () => {
      const perf = perfId('pg-cancel-all')
      const alice = await customer()
      const [cert] = await wallet.issueCertificates(
        { amountKopecks: 100_000, count: 1, issuedBy: 'pg' },
        now(),
      )
      expect((await wallet.activateCertificate(alice, cert!.code, now())).ok).toBe(true)
      await grantBonuses(walletStore, alice, 90_000, now())

      // Билеты 2 × 1500 ₽: сертификат 1000 ₽, бонусы 900 ₽, деньгами 1100 ₽ + сбор 2 × 200 ₽.
      const mixed = await buyPaid(perf, alice, 2, 90_000, 100_000)
      expect(await wallet.certificateBalance(alice, now())).toBe(0)
      const plain = await buyPaid(perf, await customer(), 2)
      const guest = await buyPaid(perf, null, 1)
      const other = await buyPaid(perfId('pg-cancel-other'), null, 1)
      const all = [mixed, plain, guest]

      expect(await service.preview(perf)).toMatchObject({
        orders: 3,
        tickets: 5,
        feeKopecks: 5 * 20_000,
        bonusKopecks: 90_000,
        certificateKopecks: 100_000,
        unrefundable: [],
      })
      expect(await cancel(perf)).toMatchObject({ ok: true, duplicate: false })
      // Запрос админки денег не двигает: только очередь.
      expect(bankRefunds(all.map((o) => o.payment.id))).toHaveLength(0)
      expect((await service.view(perf))!.totals).toMatchObject({ orders: 3, PENDING: 3 })

      const stats = await service.run()
      expect(stats).toMatchObject({ errors: 0 })

      for (const o of all) {
        expect((await store.order(o.orderId))!.status).toBe('REFUNDED')
        for (const t of await store.tickets(o.orderId)) expect(t.status).toBe('REFUNDED')
        expect(await notices(o.orderId)).toBe(1)
        expect(await refundRows(o.orderId)).toBe(1)
      }
      // 100 % денежной части и сервисный сбор — на карту.
      expect(bankState.payments.get(mixed.payment.id)!.refundedKopecks).toBe(110_000 + 40_000)
      expect(bankState.payments.get(plain.payment.id)!.refundedKopecks).toBe(2 * 170_000)
      expect(bankState.payments.get(guest.payment.id)!.refundedKopecks).toBe(170_000)
      // Бонусы 900 ₽ — обратно (начисление с денежной части — сторно), сертификат — снова 1000 ₽.
      expect(await wallet.balance(alice, now())).toBe(90_000)
      expect(await wallet.debt(alice)).toBe(0)
      expect(await wallet.certificateBalance(alice, now())).toBe(100_000)
      // Чужой показ не тронут.
      expect((await store.tickets(other.orderId))[0]!.status).toBe('ISSUED')
      expect(await notices(other.orderId)).toBe(0)

      const view = (await service.view(perf))!
      expect(view.status).toBe('DONE')
      expect(view.finishedAt).not.toBeNull()
      expect(view.totals).toMatchObject({
        orders: 3,
        DONE: 3,
        cashKopecks: 150_000 + 340_000 + 170_000,
        bonusKopecks: 90_000,
        certificateKopecks: 100_000,
      })
      expect(view.orders.every((o) => o.notified && o.feeKopecks > 0 && o.refundId)).toBe(true)
      expect(await audits('performance.cancelled', perf)).toBe(1)
      expect(await audits('performance.cancellation_done', perf)).toBe(1)
    },
    SLOW,
  )

  it(
    'two workers run in parallel: no second bank refund, no duplicate row, one email per order',
    async () => {
      const perf = perfId('pg-cancel-par')
      const orders = await Promise.all([
        buyPaid(perf, await customer(), 2),
        buyPaid(perf, await customer(), 1),
        buyPaid(perf, null, 3),
        buyPaid(perf, null, 1),
      ])
      await cancel(perf)
      await Promise.all([service.run(), otherWorker.run(), service.run()])
      await Promise.all([service.run(), otherWorker.run()])
      clock = new Date(clock.getTime() + 10 * MIN)
      await service.run()

      const payments = orders.map((o) => o.payment.id)
      expect(bankRefunds(payments)).toHaveLength(orders.length)
      for (const o of orders) {
        expect(await refundRows(o.orderId)).toBe(1)
        expect(await notices(o.orderId)).toBe(1)
        expect((await store.order(o.orderId))!.status).toBe('REFUNDED')
        expect(bankState.payments.get(o.payment.id)!.refundedKopecks).toBe(
          o.tickets.length * 170_000,
        )
      }
      expect(
        await count(
          sql`SELECT count(*) AS n FROM commerce_performance_cancellation_orders WHERE performance_id = ${perf}`,
        ),
      ).toBe(orders.length)
      expect((await service.view(perf))!).toMatchObject({
        status: 'DONE',
        totals: { orders: orders.length, DONE: orders.length },
      })
      expect(await audits('performance.cancellation_done', perf)).toBe(1)
      // Повторный клик — та же отмена, второго аудита нет.
      expect(await cancel(perf)).toMatchObject({ ok: true, duplicate: true })
      expect(await audits('performance.cancelled', perf)).toBe(1)
    },
    SLOW,
  )

  it(
    'exchange mode: race for the last seats, double click, refund choice and deadline on PostgreSQL',
    async () => {
      const perf = perfId('pg-exch')
      const next = perfId('pg-exch-next')
      const show = (id: string, startsAt: string, capacity: number, cancelled = false) => ({
        id,
        showSlug: 'besy',
        venueId: 'loft',
        startsAt,
        ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: 150_000, capacity }],
        ...(cancelled && { cancelled: { at: null, reason: 'Болезнь', note: null } }),
      })
      shows = {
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
        performances: [show(perf, STARTS, 20, true), show(next, '2026-12-24T19:00:00+05:00', 3)],
      } as unknown as ShowsData
      const a = await buyPaid(perf, await customer(), 2)
      const b = await buyPaid(perf, null, 2)
      const c = await buyPaid(perf, null, 1)
      const d = await buyPaid(perf, null, 1)
      const token = (orderId: string) =>
        signChoiceToken(choiceSecret, { performanceId: perf, orderId })
      expect(
        await service.cancel({
          performanceId: perf,
          showTitle: 'Бесы',
          startsAt: new Date(STARTS),
          venueTitle: 'Лофт',
          reason: 'Болезнь исполнителя главной роли',
          publicNote: null,
          staff: STAFF,
          mode: 'EXCHANGE',
          choiceDays: 5,
        }),
      ).toMatchObject({ ok: true })
      await Promise.all([service.run(), otherWorker.run()])
      expect(
        await count(
          sql`SELECT count(*) AS n FROM commerce_outbox WHERE kind = ${CHOICE_OFFER_EVENT_KIND} AND dedupe_key LIKE ${`%${perf}%`}`,
        ),
      ).toBe(4)

      // 3 места на новом показе: a (2) и b (2) одновременно — один выигрывает; плюс двойной клик a.
      const results = await Promise.all([
        exchange.exchange(token(a.orderId), next),
        otherSite.exchange(token(a.orderId), next),
        otherSite.exchange(token(b.orderId), next),
      ])
      const won = results.filter((r) => r.ok && !r.duplicate)
      expect(won).toHaveLength(1)
      const [row] = (
        await db.execute<{ sold: number; held: number; capacity: number }>(
          sql`SELECT sold, held, capacity FROM commerce_inventory WHERE performance_id = ${next} AND ticket_type_id = 'std'`,
        )
      ).rows
      expect(row).toMatchObject({ sold: 2, held: 0, capacity: 3 })
      const live = await count(
        sql`SELECT count(*) AS n FROM commerce_tickets WHERE performance_id = ${next} AND status = 'ISSUED'`,
      )
      expect(live).toBe(2)
      // c (1 место) — успевает на последнее; d — уже нет.
      expect(await exchange.exchange(token(c.orderId), next)).toMatchObject({ ok: true })
      expect(await otherSite.exchange(token(d.orderId), next)).toMatchObject({
        ok: false,
        error: 'NOT_AVAILABLE',
      })
      // Проигравший a/b выбирает возврат.
      const loser = won[0] === results[2] ? a : b
      expect(await exchange.refund(token(loser.orderId))).toMatchObject({ ok: true })
      await service.run()
      expect((await store.order(loser.orderId))!.status).toBe('REFUNDED')
      // d молчит — по сроку возврат.
      clock = new Date(clock.getTime() + 5 * 24 * 60 * MIN)
      await Promise.all([service.run(), otherWorker.run()])
      expect((await store.order(d.orderId))!.status).toBe('REFUNDED')
      expect(await refundRows(d.orderId)).toBe(1)
      const view = (await service.view(perf))!
      expect(view).toMatchObject({ status: 'DONE', totals: { EXCHANGED: 2, DONE: 2 } })
      expect(await audits('performance.cancellation_done', perf)).toBe(1)
    },
    SLOW,
  )

  it(
    'a bank refusal on one order does not stop the others; retry finishes it in a new round',
    async () => {
      const perf = perfId('pg-cancel-fail')
      const orders = [
        await buyPaid(perf, await customer(), 1),
        await buyPaid(perf, await customer(), 1),
        await buyPaid(perf, null, 1),
      ]
      const payments = orders.map((o) => o.payment.id)
      await cancel(perf)
      fake.bank.faults.refund = { kind: 'rejected' }
      const first = await service.run()
      expect(first.errors).toBeGreaterThanOrEqual(1)
      let view = (await service.view(perf))!
      expect(view).toMatchObject({ status: 'RUNNING', totals: { DONE: 2, ERROR: 1 } })
      const failed = view.orders.find((o) => o.status === 'ERROR')!
      expect(failed).toMatchObject({ lastError: 'REFUND_FAILED', notified: false })
      expect(bankRefunds(payments)).toHaveLength(2)

      // Автоматически банк второй раз не дёргаем — ждём сотрудника.
      clock = new Date(clock.getTime() + 2 * 60 * MIN)
      await service.run()
      expect(bankRefunds(payments)).toHaveLength(2)

      expect(await service.retryErrors(perf, STAFF)).toBe(1)
      await Promise.all([service.run(), otherWorker.run()])
      view = (await service.view(perf))!
      expect(view).toMatchObject({ status: 'DONE', totals: { DONE: 3, ERROR: 0 } })
      expect(bankRefunds(payments)).toHaveLength(3)
      for (const o of orders) {
        expect((await store.order(o.orderId))!.status).toBe('REFUNDED')
        expect(bankState.payments.get(o.payment.id)!.refundedKopecks).toBe(170_000)
        expect(await notices(o.orderId)).toBe(1)
      }
      // У заказа с отказом — два возврата: FAILED (раунд 0) и выполненный (раунд 1).
      const failedOrder = orders.find((o) => o.orderNumber === failed.orderNumber)!
      expect(await refundRows(failedOrder.orderId)).toBe(2)
      expect(await audits('performance.cancellation_retry', perf)).toBe(1)
      expect(await audits('performance.cancellation_done', perf)).toBe(1)
    },
    SLOW,
  )
})
