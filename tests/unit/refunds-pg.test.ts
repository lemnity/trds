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
import { pgDeletionStore } from '../../src/modules/accounts/deletion'
import { createInventoryService } from '../../src/modules/inventory/inventory'
import { pgCommerceStore } from '../../src/modules/inventory/pgStore'
import { createPurchaseService } from '../../src/modules/orders/purchase'
import { createOrderService } from '../../src/modules/orders/service'
import { createFakeProvider, fakeBankState } from '../../src/modules/payments'
import { DEFAULT_REFUND_POLICY } from '../../src/modules/refunds/policy'
import { createRefundService } from '../../src/modules/refunds/service'
import type { SalePerformance } from '../../src/modules/shows'
import { pgWalletStore } from '../../src/modules/wallet/pgStore'
import { createWalletService } from '../../src/modules/wallet/service'

import { grantBonuses } from './wallet-fixture'

/**
 * Возвраты на настоящем PostgreSQL (T-052, T-053, T-064): двойной клик и параллельные запросы
 * (частичный уникальный индекс живого возврата билета), частичный возврат с долями `allocate`,
 * бонусы и долг, таймаут банка и сверка. Только с REFUNDS_PG_URL — ОДНОРАЗОВАЯ база: схема
 * public пересоздаётся. Например:
 *   docker run --rm -d --name refunds-pg-test -p 127.0.0.1:55439:5432 \
 *     -e POSTGRES_PASSWORD=x postgres:16.15-alpine
 *   REFUNDS_PG_URL=postgres://postgres:x@127.0.0.1:55439/postgres pnpm vitest run refunds-pg
 */
const url = process.env.REFUNDS_PG_URL

const NOW = new Date('2026-11-20T10:00:00Z')
const MIN = 60_000
const STAFF = { kind: 'staff' as const, staffId: '1', role: 'admin' }

describe.skipIf(!url)('refunds on PostgreSQL', () => {
  const db = drizzle({ connection: { connectionString: url!, max: 30 } })
  const store = pgCommerceStore(db as unknown as Parameters<typeof pgCommerceStore>[0])
  const walletStore = pgWalletStore(db as unknown as Parameters<typeof pgWalletStore>[0])
  let clock = NOW
  const now = () => clock
  const log = createLogger({ write: () => {} })
  const wallet = createWalletService({ store: walletStore, secret: 'pg-wallet-secret-0123456789' })
  const bankState = fakeBankState()
  const fake = createFakeProvider({ secret: 'pg-fake-bank', state: bankState, now })
  const call = { sleep: async () => {} }
  const purchase = createPurchaseService({
    orders: createOrderService({ store, ticketSecret: 'pg-ticket-secret' }),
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
  // Та же покупка, но шаг после оплаты (3% и засчёт друга) «не успел» — для T-064.
  const purchaseWithoutAfterPaid = createPurchaseService({
    orders: createOrderService({ store, ticketSecret: 'pg-ticket-secret' }),
    inventory: createInventoryService({ store }),
    stock: store,
    wallet: {
      ...wallet,
      accrue: async () => ({ amountKopecks: 0, duplicate: true }),
      qualifyReferral: async () => ({ qualified: false as const, rewarded: false }),
    },
    provider: fake.provider,
    statusSecret: 'pg-status',
    log,
    now,
    call,
    allowPlaceholderPrices: true,
  })

  let seq = 0
  const key = () => `pg-refund-key-${String(++seq).padStart(8, '0')}`
  const performance = (id: string, price = 150_000) =>
    ({
      id,
      startsAt: '2026-11-25T19:00:00+05:00',
      show: { slug: 'besy', title: 'Бесы' },
      venue: { id: 'loft', title: 'Лофт', address: 'ул. Ленина, 1', kind: 'loft' },
      ticketTypes: [{ id: 'std', title: 'Стандарт', priceKopecks: price, capacity: 20 }],
      seating: null,
      serviceFeeKopecks: 20_000,
    }) as unknown as SalePerformance

  const customer = async (rubles = 0) => {
    const id = randomUUID()
    await db.execute(
      sql`INSERT INTO accounts_customers (id, email, created_at) VALUES (${id}, ${`${id}@example.com`}, ${NOW})`,
    )
    if (rubles > 0) await grantBonuses(walletStore, id, rubles * 100, now())
    return id
  }

  const buyPaid = async (
    perf: SalePerformance,
    customerId: string,
    quantity: number,
    bonus = 0,
    via = purchase,
    certificate = 0,
  ) => {
    const placed = await via.checkout({
      clientKey: key(),
      performance: perf,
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
    await via.handleNotification('fake', {
      headers: new Headers(n.headers),
      rawBody: n.rawBody,
    })
    const tickets = (await store.tickets(placed.orderId)).sort((a, b) =>
      a.number < b.number ? -1 : 1,
    )
    return { ...placed, payment, tickets }
  }

  const count = async (query: ReturnType<typeof sql>) =>
    Number((await db.execute<{ n: string }>(query)).rows[0]!.n)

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
    await refunds.updatePolicy({ ...DEFAULT_REFUND_POLICY, customerRefundsEnabled: true }, STAFF)
  }, 60_000)

  afterAll(async () => {
    await db.$client.end()
  })

  it('gift certificate: parallel orders cannot overspend it, refund returns to it, deletion keeps it on the code', async () => {
    const buyer = await customer()
    const [cert] = await wallet.issueCertificates(
      { amountKopecks: 300_000, count: 1, issuedBy: 'pg' },
      now(),
    )
    expect((await wallet.activateCertificate(buyer, cert!.code, now())).ok).toBe(true)
    // Две параллельные оплаты по 3000 ₽ одним сертификатом на 3000 ₽: проходит одна.
    const spent = await Promise.all([
      wallet.spendCertificates(buyer, 300_000, 'pg-cert-a', now()),
      wallet.spendCertificates(buyer, 300_000, 'pg-cert-b', now()),
    ])
    expect(spent.filter((r) => r.ok)).toHaveLength(1)
    const winner = spent[0]!.ok ? 'pg-cert-a' : 'pg-cert-b'
    expect(await wallet.releaseCertificateSpend(winner, now())).toMatchObject({
      releasedKopecks: 300_000,
    })
    expect(await wallet.certificateBalance(buyer, now())).toBe(300_000)

    // Билет сертификатом целиком; возврат — на сертификат.
    const order = await buyPaid(performance('pg-cert'), buyer, 1, 0, purchase, 150_000)
    expect(order.tickets[0]).toMatchObject({ certificateKopecks: 150_000, cashKopecks: 0 })
    expect(await wallet.certificateBalance(buyer, now())).toBe(150_000)
    const refund = await refunds.requestCustomerRefund({
      customerId: buyer,
      ticketNumbers: [order.tickets[0]!.number],
      clientKey: key(),
    })
    expect(refund).toMatchObject({ ok: true, refund: { certificateKopecks: 150_000 } })
    expect(await wallet.certificateBalance(buyer, now())).toBe(300_000)

    // Удаление кабинета: остаток за кодом, сертификат снова свободен.
    const deletion = pgDeletionStore(db as unknown as Parameters<typeof pgDeletionStore>[0])
    expect(await deletion.markRequested(buyer, now())).toBe(true)
    const later = new Date(now().getTime() + 30 * 86_400_000)
    expect(await deletion.anonymize(buyer, later, later)).toBe(true)
    expect(await wallet.certificateBalance(buyer, later)).toBe(0)
    const again = await customer()
    expect(await wallet.activateCertificate(again, cert!.code, later)).toMatchObject({
      ok: true,
      amountKopecks: 300_000,
      balanceKopecks: 300_000,
    })
    expect(
      await count(
        sql`SELECT count(*) AS n FROM wallet_certificate_moves WHERE kind = 'detach' AND balance_after_kopecks = 300000`,
      ),
    ).toBe(1)
  })

  it('a refund to an expired certificate extends its term (90 days); the detached code re-activates past valid_until', async () => {
    const DAY = 86_400_000
    const buyer = await customer()
    const [cert] = await wallet.issueCertificates(
      {
        amountKopecks: 100_000,
        count: 1,
        issuedBy: 'pg',
        validUntil: new Date(NOW.getTime() + 10 * DAY),
      },
      NOW,
    )
    await wallet.activateCertificate(buyer, cert!.code, NOW)
    await wallet.spendCertificates(buyer, 80_000, 'pg-grace', NOW)
    const later = new Date(NOW.getTime() + 20 * DAY)
    expect(await wallet.certificateBalance(buyer, later)).toBe(0)
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'pg-grace', refundId: 'pg-grace-r1', kopecks: 80_000 },
        later,
      ),
    ).toMatchObject({ returnedKopecks: 80_000, totalReturnedKopecks: 80_000 })
    const until = new Date(later.getTime() + 90 * DAY)
    expect(await wallet.certificateBalance(buyer, later)).toBe(100_000)
    const [row] = (
      await db.execute<{ usable_until: Date; usable_until_after: Date }>(
        sql`SELECT c.usable_until, m.usable_until_after FROM wallet_certificates c
            JOIN wallet_certificate_moves m ON m.certificate_id = c.id AND m.kind = 'refund'
            WHERE m.source_ref = 'pg-grace'`,
      )
    ).rows
    expect(new Date(row!.usable_until).getTime()).toBe(until.getTime())
    expect(new Date(row!.usable_until_after).getTime()).toBe(until.getTime())
    // Удаление кабинета: код снова активируется, хотя срок в самом сертификате прошёл.
    const deletion = pgDeletionStore(db as unknown as Parameters<typeof pgDeletionStore>[0])
    expect(await deletion.markRequested(buyer, NOW)).toBe(true)
    expect(await deletion.anonymize(buyer, later, later)).toBe(true)
    const again = await customer()
    expect(await wallet.activateCertificate(again, cert!.code, later)).toMatchObject({
      ok: true,
      amountKopecks: 100_000,
      expiresAt: until,
    })
  })

  it('cash refund by a written claim: blocks paying, double click takes the rest once, works after deletion', async () => {
    const by = 'admin-users:1'
    const buyer = await customer()
    const [cert] = await wallet.issueCertificates(
      { amountKopecks: 200_000, count: 1, issuedBy: 'pg' },
      now(),
    )
    const serial = Number(cert!.serial.replace(/\D/g, ''))
    await wallet.activateCertificate(buyer, cert!.code, now())
    await wallet.spendCertificates(buyer, 50_000, 'pg-cash-1', now())
    expect(
      await wallet.requestCertificateRefund({ serial, claimedAt: now(), by, note: 'почта' }),
    ).toMatchObject({ ok: true, remainingKopecks: 150_000 })
    // Заблокирован: оплата не проходит, баланс 0.
    expect(await wallet.certificateBalance(buyer, now())).toBe(0)
    expect(await wallet.spendCertificates(buyer, 1_000, 'pg-cash-2', now())).toMatchObject({
      ok: false,
      error: 'INSUFFICIENT',
    })
    // Отмена снимает блокировку, повторное заявление снова блокирует.
    expect(await wallet.cancelCertificateRefund(serial)).toMatchObject({ ok: true })
    expect(await wallet.certificateBalance(buyer, now())).toBe(150_000)
    await wallet.requestCertificateRefund({ serial, claimedAt: now(), by })

    // Удаление кабинета: сертификат отвязан, заявление осталось, код не активируется.
    const deletion = pgDeletionStore(db as unknown as Parameters<typeof pgDeletionStore>[0])
    expect(await deletion.markRequested(buyer, now())).toBe(true)
    const later = new Date(now().getTime() + 30 * 86_400_000)
    expect(await deletion.anonymize(buyer, later, later)).toBe(true)
    expect((await wallet.activateCertificate(await customer(), cert!.code, later)).ok).toBe(false)

    const results = await Promise.all(
      [0, 1, 2].map(() =>
        wallet.completeCertificateRefund({ serial, expectedKopecks: 150_000, by }, later),
      ),
    )
    expect(results.filter((r) => r.ok && !r.duplicate)).toHaveLength(1)
    expect(results.every((r) => r.ok && r.refundedKopecks === 150_000)).toBe(true)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM wallet_certificate_moves m JOIN wallet_certificates c ON c.id = m.certificate_id
            WHERE c.serial = ${serial} AND m.kind = 'cash_refund' AND m.amount_kopecks = -150000`,
      ),
    ).toBe(1)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM wallet_certificates WHERE serial = ${serial}
            AND remaining_kopecks = 0 AND cash_refunded_at IS NOT NULL AND detached_at IS NOT NULL`,
      ),
    ).toBe(1)
    expect(await wallet.cancelCertificateRefund(serial)).toEqual({
      ok: false,
      error: 'ALREADY_REFUNDED',
    })
    // CHECK: возврат деньгами — только со знаком минус; отметка о возврате — только с заявлением.
    await expect(
      db.execute(
        sql`INSERT INTO wallet_certificate_moves (id, certificate_id, kind, amount_kopecks, balance_after_kopecks, idempotency_key, created_at)
            SELECT ${randomUUID()}, id, 'cash_refund', 100, 0, ${`pg-bad-${randomUUID()}`}, now() FROM wallet_certificates WHERE serial = ${serial}`,
      ),
    ).rejects.toThrow()
    await expect(
      db.execute(
        sql`UPDATE wallet_certificates SET refund_requested_at = NULL, refund_requested_by = NULL WHERE serial = ${serial}`,
      ),
    ).rejects.toThrow()
  })

  it('double click and parallel requests for one ticket: one refund row, one bank refund', async () => {
    const buyer = await customer()
    const order = await buyPaid(performance('pg-par'), buyer, 2)
    fake.bank.refunds.mode = 'pending'
    const k = key()
    const same = await Promise.all(
      Array.from({ length: 4 }, () =>
        refunds.requestCustomerRefund({
          customerId: buyer,
          ticketNumbers: [order.tickets[0]!.number],
          clientKey: k,
        }),
      ),
    )
    const other = await Promise.all(
      Array.from({ length: 6 }, () =>
        refunds.requestCustomerRefund({
          customerId: buyer,
          ticketNumbers: [order.tickets[0]!.number],
          clientKey: key(),
        }),
      ),
    )
    fake.bank.refunds.mode = 'succeeded'
    expect(same.every((r) => r.ok)).toBe(true)
    expect(new Set(same.map((r) => (r.ok ? r.refund.id : '')))).toHaveProperty('size', 1)
    expect(other.every((r) => !r.ok && r.error === 'IN_PROGRESS')).toBe(true)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM commerce_refunds WHERE order_id = ${order.orderId}`,
      ),
    ).toBe(1)
    expect(
      [...bankState.refunds.values()].filter((r) => r.paymentId === order.payment.id),
    ).toHaveLength(1)
    expect(bankState.payments.get(order.payment.id)!.refundedKopecks).toBe(150_000)
  })

  it('parallel refunds of all tickets: order REFUNDED, stock returned, money equals the payment', async () => {
    const buyer = await customer()
    const perf = performance('pg-all')
    const order = await buyPaid(perf, buyer, 3)
    const results = await Promise.all(
      order.tickets.map((t) =>
        refunds.requestCustomerRefund({
          customerId: buyer,
          ticketNumbers: [t.number],
          clientKey: key(),
        }),
      ),
    )
    expect(results.every((r) => r.ok && r.refund.status === 'SUCCEEDED')).toBe(true)
    expect((await store.order(order.orderId))!.status).toBe('REFUNDED')
    expect((await store.inventory('pg-all'))[0]).toMatchObject({ sold: 0, held: 0 })
    // Сбор не возвращается по умолчанию: вернули ровно денежную часть билетов.
    expect(bankState.payments.get(order.payment.id)!.refundedKopecks).toBe(3 * 150_000)
  })

  it('partial refunds with bonus shares (allocate) sum exactly; bonuses come back, accrual reversed', async () => {
    const buyer = await customer(1000)
    // 3 × 1000,01 ₽, бонусами 900 ₽ → доли 300 ₽ на билет; копейки цены — нечётное деление 3%.
    const order = await buyPaid(performance('pg-round', 100_001), buyer, 3, 90_000)
    const bonusShares = order.tickets.map((t) => t.bonusKopecks)
    expect(bonusShares.reduce((n, b) => n + b, 0)).toBe(90_000)
    const balanceAfterBuy = await wallet.balance(buyer, now())
    const accrued = balanceAfterBuy - (100_000 - 90_000)

    let cash = 0
    let reversed = 0
    for (const t of order.tickets) {
      const r = await refunds.requestStaffRefund({
        staff: STAFF,
        orderNumber: order.orderNumber,
        ticketNumbers: [t.number],
        reason: 'Тест округления',
        includeFee: true,
        clientKey: key(),
      })
      if (!r.ok) throw new Error(r.error)
      cash += r.refund.cashKopecks
      reversed += (await refunds.refund(r.refund.id))!.bonusReversalKopecks
    }
    const o = (await store.order(order.orderId))!
    expect(cash).toBe(o.cashKopecks)
    expect(reversed).toBe(accrued)
    expect(o.status).toBe('REFUNDED')
    expect(await wallet.balance(buyer, now())).toBe(100_000)
    expect(await wallet.debt(buyer)).toBe(0)
  })

  it('debt rule: reversal of already spent accrual never makes the balance negative', async () => {
    const buyer = await customer()
    const a = await buyPaid(performance('pg-debt'), buyer, 2) // начислено 90 ₽
    await buyPaid(performance('pg-debt'), buyer, 1, 9_000) // потрачено 90 ₽, начислено 42 ₽
    const r = await refunds.requestStaffRefund({
      staff: STAFF,
      orderNumber: a.orderNumber,
      ticketNumbers: [],
      reason: 'Отмена',
      includeFee: false,
      clientKey: key(),
    })
    expect(r).toMatchObject({ ok: true, refund: { status: 'SUCCEEDED' } })
    expect(await wallet.balance(buyer, now())).toBe(0)
    expect(await wallet.debt(buyer)).toBe(4_800)
    // Параллельные начисления гасят долг ровно один раз.
    await Promise.all([
      buyPaid(performance('pg-debt'), buyer, 1),
      buyPaid(performance('pg-debt'), buyer, 1),
    ])
    expect(await wallet.debt(buyer)).toBe(0)
    expect(await wallet.balance(buyer, now())).toBe(2 * 4_500 - 4_800)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM wallet_ledger WHERE customer_id = ${buyer} AND lot_remaining_kopecks < 0`,
      ),
    ).toBe(0)
  })

  it('bank timeout with a lost response: reconcile repeats with the same key, money once', async () => {
    const buyer = await customer()
    const order = await buyPaid(performance('pg-timeout'), buyer, 1)
    const original = fake.provider.refund.bind(fake.provider)
    let lose = 3
    fake.provider.refund = async (input, signal) => {
      const result = await original(input, signal)
      if (lose-- > 0) throw new Error('socket hang up')
      return result
    }
    const r = await refunds.requestCustomerRefund({
      customerId: buyer,
      ticketNumbers: [order.tickets[0]!.number],
      clientKey: key(),
    })
    expect(r).toMatchObject({ ok: true, refund: { status: 'REQUESTED' } })
    clock = new Date(clock.getTime() + 2 * MIN)
    // Две сверки параллельно (два worker): банк спрашивают с тем же ключом, итог один.
    await Promise.all([refunds.reconcile(), refunds.reconcile()])
    fake.provider.refund = original
    expect((await refunds.refund(r.ok ? r.refund.id : ''))!.status).toBe('SUCCEEDED')
    expect(bankState.payments.get(order.payment.id)!.refundedKopecks).toBe(150_000)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM commerce_outbox WHERE kind = 'refund.succeeded' AND aggregate_id = ${r.ok ? r.refund.id : ''}`,
      ),
    ).toBe(1)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM commerce_audit_log WHERE entity = 'refund' AND entity_id = ${r.ok ? r.refund.id : ''} AND action = 'refund.succeeded'`,
      ),
    ).toBe(1)
  })

  it('order item snapshot is stored for tickets, emails and the worker', async () => {
    const buyer = await customer()
    const order = await buyPaid(performance('pg-snap'), buyer, 1)
    const [item] = await store.items(order.orderId)
    expect(item).toMatchObject({
      showTitleSnapshot: 'Бесы',
      venueTitleSnapshot: 'Лофт',
      venueAddressSnapshot: 'ул. Ленина, 1',
      startsAtSnapshot: new Date('2026-11-25T14:00:00Z'),
    })
  })
  it('T-064: partial refund before the accrual → accrual of the remaining tickets; a parallel refund is reversed once', async () => {
    const buyer = await customer()
    const order = await buyPaid(
      performance('pg-late-accrual'),
      buyer,
      3,
      0,
      purchaseWithoutAfterPaid,
    )
    const refund = (t: { number: string }) =>
      refunds.requestCustomerRefund({
        customerId: buyer,
        ticketNumbers: [t.number],
        clientKey: key(),
      })
    expect(await refund(order.tickets[0]!)).toMatchObject({ ok: true })
    expect(await wallet.balance(buyer, now())).toBe(0)
    // Начисление (3% от 4500 ₽ = 135 ₽, по 45 ₽ на билет) наперегонки с возвратом второго билета.
    await Promise.all([
      purchase.afterPaid(order.orderId),
      purchase.afterPaid(order.orderId),
      refund(order.tickets[1]!),
    ])
    await refunds.reconcile()
    expect(await wallet.balance(buyer, now())).toBe(4_500)
    expect(await wallet.debt(buyer)).toBe(0)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM wallet_ledger WHERE customer_id = ${buyer} AND kind = 'purchase'`,
      ),
    ).toBe(1)
    expect(
      await count(
        sql`SELECT coalesce(sum(amount_kopecks), 0) AS n FROM wallet_ledger WHERE customer_id = ${buyer} AND kind = 'reversal'`,
      ),
    ).toBe(-9_000)
  })

  it('T-062: full refund before the reward un-qualifies the friend; the rewarded trio stays', async () => {
    const referrer = await customer()
    const code = await wallet.ensureReferralCode(referrer, now())
    const friends = [await customer(), await customer(), await customer(), await customer()]
    for (const f of friends)
      expect(await wallet.attachReferral(f, code, now())).toEqual({ ok: true })
    const perf = performance('pg-referral')
    const refundAll = (customerId: string, tickets: { number: string }[]) =>
      refunds.requestCustomerRefund({
        customerId,
        ticketNumbers: tickets.map((t) => t.number),
        clientKey: key(),
      })
    const qualified = () =>
      count(
        sql`SELECT count(*) AS n FROM wallet_referrals WHERE referrer_id = ${referrer} AND qualified_at IS NOT NULL`,
      )

    const first = await buyPaid(perf, friends[0]!, 1)
    expect(await qualified()).toBe(1)
    // Полный возврат и повтор урегулирования параллельно — снятие одно.
    const r = await refundAll(friends[0]!, first.tickets)
    if (!r.ok) throw new Error(r.error)
    await Promise.all([refunds.settleBonuses(r.refund.id), refunds.reconcile()])
    expect(await qualified()).toBe(0)

    // Тройка: друг 0 (снова купил), 1, 2 — награда одна и у всех троих.
    const trio = await Promise.all([
      buyPaid(perf, friends[0]!, 1),
      buyPaid(perf, friends[1]!, 1),
      buyPaid(perf, friends[2]!, 1),
    ])
    expect(await qualified()).toBe(3)
    expect(await wallet.balance(referrer, now())).toBe(100_000)
    expect(
      await count(
        sql`SELECT count(*) AS n FROM wallet_referrals WHERE referrer_id = ${referrer} AND reward_entry_id IS NOT NULL`,
      ),
    ).toBe(3)
    const fourth = await buyPaid(perf, friends[3]!, 1)
    expect(await qualified()).toBe(4)
    // Друг из награждённой тройки вернул единственную покупку — не снимается, награда остаётся.
    await refundAll(friends[2]!, trio[2].tickets)
    expect(await qualified()).toBe(4)
    expect(await wallet.balance(referrer, now())).toBe(100_000)
    // Друг 3 (вне тройки) вернул единственную покупку — снят.
    await refundAll(friends[3]!, fourth.tickets)
    expect(await qualified()).toBe(3)
  })
})
