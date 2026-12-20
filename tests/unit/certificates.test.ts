import { describe, expect, it } from 'vitest'

import {
  CERTIFICATE_RULES,
  applyPayment,
  certificateSettings,
  certificateUsableUntil,
  maxCertificateSpend,
  planCertificateSpend,
  usableCertificateBalance,
} from '../../src/modules/loyalty'
import { memoryDeletionStore } from '../../src/modules/accounts/deletion'
import { createWalletService, memoryWalletStore } from '../../src/modules/wallet/service'
import { grantBonuses } from './wallet-fixture'

/**
 * Подарочные сертификаты отдельно от бонусов (пункт 13 юридического аудита): до 100% билетов,
 * порядок «сертификат → бонусы → деньги», свой срок, остаток на следующие покупки, удаление
 * кабинета не обнуляет остаток.
 */

const NOW = new Date('2026-12-20T10:00:00Z')
const DAY = 86_400_000
const at = (days: number) => new Date(NOW.getTime() + days * DAY)

describe('payment split rules', () => {
  const base = {
    ticketsKopecks: 300_000,
    feeKopecks: 40_000,
    certificateBalanceKopecks: 0,
    requestedCertificateKopecks: 0,
    bonusBalanceKopecks: 0,
    requestedBonusKopecks: 0,
  }

  it('a certificate pays up to 100% of tickets; the service fee stays cash', () => {
    const r = applyPayment({
      ...base,
      certificateBalanceKopecks: 1_000_000,
      requestedCertificateKopecks: 1_000_000,
    })
    expect(r.certificate).toEqual({ spentKopecks: 300_000, maxKopecks: 300_000 })
    expect(r.bonus.spentKopecks).toBe(0)
    expect(r.cashKopecks).toBe(40_000)
    // База начисления — деньги за билеты; оплаченное сертификатом в неё не входит.
    expect(r.accrualKopecks).toBe(0)
  })

  it('bonuses stay capped at 30% of tickets', () => {
    const r = applyPayment({
      ...base,
      bonusBalanceKopecks: 1_000_000,
      requestedBonusKopecks: 1_000_000,
    })
    expect(r.bonus).toEqual({ spentKopecks: 90_000, maxKopecks: 90_000 })
    expect(r.cashKopecks).toBe(210_000 + 40_000)
    expect(r.accrualKopecks).toBe(6_300)
  })

  it('order: certificate first, then bonuses (30% of the full price, within the rest), then cash', () => {
    const partial = applyPayment({
      ...base,
      certificateBalanceKopecks: 100_000,
      requestedCertificateKopecks: 300_000,
      bonusBalanceKopecks: 1_000_000,
      requestedBonusKopecks: 1_000_000,
    })
    expect(partial.certificate.spentKopecks).toBe(100_000)
    // 30% от 3 000 ₽ = 900 ₽, после сертификата осталось 2 000 ₽ — лимит 900 ₽.
    expect(partial.bonus.spentKopecks).toBe(90_000)
    expect(partial.cashKopecks).toBe(300_000 - 100_000 - 90_000 + 40_000)

    const almost = applyPayment({
      ...base,
      certificateBalanceKopecks: 250_050,
      requestedCertificateKopecks: 300_000,
      bonusBalanceKopecks: 1_000_000,
      requestedBonusKopecks: 1_000_000,
    })
    // После сертификата осталось 499,50 ₽ — бонусами только целые рубли: 499 ₽.
    expect(almost.certificate.spentKopecks).toBe(250_050)
    expect(almost.bonus).toEqual({ spentKopecks: 49_900, maxKopecks: 49_900 })
    expect(almost.cashKopecks).toBe(50 + 40_000)
  })

  it('the client number is only a wish', () => {
    const r = applyPayment({
      ...base,
      certificateBalanceKopecks: 50_000,
      requestedCertificateKopecks: -5,
    })
    expect(r.certificate.spentKopecks).toBe(0)
    expect(maxCertificateSpend(300_000, 50_000)).toBe(50_000)
    expect(() => maxCertificateSpend(1.5, 0)).toThrow(RangeError)
  })

  it('lifetime: own valid_until wins, else 365 days (env override) from activation', () => {
    expect(CERTIFICATE_RULES.lifetimeDays).toBe(365)
    expect(certificateSettings({}).lifetimeDays).toBe(365)
    expect(certificateSettings({ CERTIFICATE_LIFETIME_DAYS: '730' }).lifetimeDays).toBe(730)
    expect(certificateSettings({ CERTIFICATE_LIFETIME_DAYS: '0' }).lifetimeDays).toBe(365)
    expect(certificateSettings({ CERTIFICATE_LIFETIME_DAYS: 'year' }).lifetimeDays).toBe(365)
    expect(CERTIFICATE_RULES.refundGraceDays).toBe(90)
    expect(certificateSettings({}).refundGraceDays).toBe(90)
    expect(certificateSettings({ CERTIFICATE_REFUND_GRACE_DAYS: '180' }).refundGraceDays).toBe(180)
    expect(certificateSettings({ CERTIFICATE_REFUND_GRACE_DAYS: '0' }).refundGraceDays).toBe(90)
    expect(certificateUsableUntil({ validUntil: null, activatedAt: NOW })).toEqual(at(365))
    expect(certificateUsableUntil({ validUntil: at(30), activatedAt: NOW })).toEqual(at(30))
  })

  it('spends earliest-expiring certificates first and ignores expired ones', () => {
    const certs = [
      { id: 'late', remainingKopecks: 50_000, usableUntil: at(200) },
      { id: 'soon', remainingKopecks: 30_000, usableUntil: at(10) },
      { id: 'gone', remainingKopecks: 90_000, usableUntil: at(-1) },
    ]
    expect(usableCertificateBalance(certs, NOW)).toBe(80_000)
    expect(planCertificateSpend(certs, 40_000, NOW)).toEqual([
      { certificateId: 'soon', kopecks: 30_000 },
      { certificateId: 'late', kopecks: 10_000 },
    ])
    expect(planCertificateSpend(certs, 80_001, NOW)).toBeNull()
  })
})

const setup = () => {
  const store = memoryWalletStore()
  const wallet = createWalletService({ store, secret: 'test-secret-test-secret-test-secret-1' })
  const issue = async (amountKopecks = 300_000, validUntil?: Date) => {
    const [c] = await wallet.issueCertificates(
      { amountKopecks, count: 1, issuedBy: 'касса', validUntil },
      NOW,
    )
    return c!.code
  }
  return { store, wallet, issue }
}

describe('certificate account in the wallet', () => {
  it('is separate from bonuses; the rest carries over to the next purchase', async () => {
    const { wallet, store, issue } = setup()
    await grantBonuses(store, 'alice', 50_000, NOW)
    expect((await wallet.activateCertificate('alice', await issue(), NOW)).ok).toBe(true)
    expect(await wallet.balance('alice', NOW)).toBe(50_000)
    expect(await wallet.certificateBalance('alice', NOW)).toBe(300_000)

    expect(await wallet.spendCertificates('alice', 120_000, 'order-1', NOW)).toMatchObject({
      ok: true,
      duplicate: false,
    })
    // Повтор того же заказа — то же списание.
    expect(await wallet.spendCertificates('alice', 120_000, 'order-1', NOW)).toMatchObject({
      ok: true,
      duplicate: true,
    })
    expect(await wallet.spendCertificates('alice', 1, 'order-1', NOW)).toEqual({
      ok: false,
      error: 'IDEMPOTENCY_CONFLICT',
    })
    expect(await wallet.certificateBalance('alice', NOW)).toBe(180_000)
    expect(await wallet.balance('alice', NOW)).toBe(50_000)
    // Остаток — на следующие покупки.
    expect((await wallet.spendCertificates('alice', 180_000, 'order-2', at(1))).ok).toBe(true)
    expect(await wallet.spendCertificates('alice', 1, 'order-3', at(1))).toEqual({
      ok: false,
      error: 'INSUFFICIENT',
    })
    const s = await wallet.summary('alice', at(1))
    expect(s.certificateBalanceKopecks).toBe(0)
    expect(s.balanceKopecks).toBe(50_000)
    expect(s.certificates[0]).toMatchObject({ amountKopecks: 300_000, remainingKopecks: 0 })
  })

  it('does not burn with bonuses: the bonus expiry worker leaves certificates alone', async () => {
    const { wallet, issue } = setup()
    await wallet.activateCertificate('alice', await issue(), NOW)
    await wallet.expireDue(at(400))
    const s = await wallet.summary('alice', at(400))
    // Через 400 дней срок сертификата (365) прошёл — платить нельзя, но остаток не стёрт.
    expect(s.certificateBalanceKopecks).toBe(0)
    expect(s.certificates[0]).toMatchObject({ remainingKopecks: 300_000, expired: true })
    expect(await wallet.spendCertificates('alice', 100, 'late', at(400))).toEqual({
      ok: false,
      error: 'INSUFFICIENT',
    })
  })

  it('uses its own valid_until when the certificate has one', async () => {
    const { wallet, issue } = setup()
    const r = await wallet.activateCertificate('alice', await issue(300_000, at(40)), NOW)
    expect(r).toMatchObject({ ok: true, expiresAt: at(40) })
    expect(await wallet.certificateBalance('alice', at(41))).toBe(0)
  })

  it('a failed order gives the money back to the same certificate, once', async () => {
    const { wallet, issue } = setup()
    await wallet.activateCertificate('alice', await issue(), NOW)
    await wallet.spendCertificates('alice', 200_000, 'order-1', NOW)
    expect(await wallet.certificateSpendStatus('order-1')).toBe('spent')
    expect(await wallet.releaseCertificateSpend('order-1', NOW)).toEqual({
      releasedKopecks: 200_000,
      duplicate: false,
    })
    expect(await wallet.releaseCertificateSpend('order-1', NOW)).toEqual({
      releasedKopecks: 0,
      duplicate: true,
    })
    expect(await wallet.certificateSpendStatus('order-1')).toBe('released')
    expect(await wallet.certificateBalance('alice', NOW)).toBe(300_000)
  })

  it('a refunded ticket returns its certificate share to the certificate, not to the card', async () => {
    const { wallet, issue } = setup()
    await wallet.activateCertificate('alice', await issue(100_000), NOW)
    await wallet.activateCertificate('alice', await issue(100_000), NOW)
    await wallet.spendCertificates('alice', 150_000, 'order-1', NOW)
    expect(await wallet.certificateBalance('alice', NOW)).toBe(50_000)
    const first = await wallet.refundCertificateSpend(
      { orderId: 'order-1', refundId: 'r1', kopecks: 75_000 },
      NOW,
    )
    expect(first).toEqual({
      returnedKopecks: 75_000,
      totalReturnedKopecks: 75_000,
      duplicate: false,
    })
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'r1', kopecks: 75_000 },
        NOW,
      ),
    ).toEqual({ returnedKopecks: 0, totalReturnedKopecks: 75_000, duplicate: true })
    // Больше списанного не вернётся.
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'r2', kopecks: 90_000 },
        NOW,
      ),
    ).toEqual({ returnedKopecks: 75_000, totalReturnedKopecks: 75_000, duplicate: false })
    expect(await wallet.certificateBalance('alice', NOW)).toBe(200_000)
    // Повтор недовернутого возврата ничего не добавляет: списание исчерпано.
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'r2', kopecks: 90_000 },
        NOW,
      ),
    ).toEqual({ returnedKopecks: 0, totalReturnedKopecks: 75_000, duplicate: true })
    expect(await wallet.certificateBalance('alice', NOW)).toBe(200_000)
  })

  it('a refund that found no certificate payment yet tops up once the late payment spends it', async () => {
    const { wallet, issue } = setup()
    await wallet.activateCertificate('alice', await issue(100_000), NOW)
    // Заказ не состоялся — оплата сертификатом компенсирована; поздняя оплата ещё не списала.
    await wallet.spendCertificates('alice', 60_000, 'order-1', NOW)
    await wallet.releaseCertificateSpend('order-1', NOW)
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'r1', kopecks: 60_000 },
        NOW,
      ),
    ).toEqual({ returnedKopecks: 0, totalReturnedKopecks: 0, duplicate: false })
    await wallet.spendCertificates('alice', 60_000, 'order-1:late', at(1))
    expect(await wallet.certificateBalance('alice', at(1))).toBe(40_000)
    // Повтор того же возврата (сверка) досчитывает недостающее — и только один раз.
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'r1', kopecks: 60_000 },
        at(1),
      ),
    ).toEqual({ returnedKopecks: 60_000, totalReturnedKopecks: 60_000, duplicate: false })
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'r1', kopecks: 60_000 },
        at(1),
      ),
    ).toEqual({ returnedKopecks: 0, totalReturnedKopecks: 60_000, duplicate: true })
    expect(await wallet.certificateBalance('alice', at(1))).toBe(100_000)
  })

  it('a refund to an expired certificate extends its term by the grace period (no money back)', async () => {
    const { wallet, store, issue } = setup()
    // Сертификат со сроком 40 дней: билет куплен сразу, возврат (отмена показа) — на 50-й день.
    await wallet.activateCertificate('alice', await issue(100_000, at(40)), NOW)
    await wallet.spendCertificates('alice', 80_000, 'order-1', NOW)
    expect(await wallet.certificateBalance('alice', at(50))).toBe(0)
    expect(
      await wallet.refundCertificateSpend(
        { orderId: 'order-1', refundId: 'cancel-1', kopecks: 80_000 },
        at(50),
      ),
    ).toMatchObject({ returnedKopecks: 80_000, duplicate: false })
    // Срок продлён до возврат + 90 дней: остатком снова можно платить.
    expect(await wallet.certificateBalance('alice', at(50))).toBe(100_000)
    expect((await wallet.summary('alice', at(50))).certificates[0]).toMatchObject({
      remainingKopecks: 100_000,
      usableUntil: at(140),
      expired: false,
    })
    expect(await wallet.certificateBalance('alice', at(141))).toBe(0)
    // Продление записано в движении возврата.
    const moves = store.dump().certificateMoves
    expect(moves.find((m) => m.kind === 'refund')).toMatchObject({
      amountKopecks: 80_000,
      usableUntilAfter: at(140),
    })
    expect(moves.filter((m) => m.kind !== 'refund').every((m) => m.usableUntilAfter === null)).toBe(
      true,
    )
    // Повтор возврата срок не двигает.
    await wallet.refundCertificateSpend(
      { orderId: 'order-1', refundId: 'cancel-1', kopecks: 80_000 },
      at(60),
    )
    expect((await wallet.summary('alice', at(60))).certificates[0]!.usableUntil).toEqual(at(140))
  })

  it('a refund does not shorten a later term; a failed-order release does not extend it', async () => {
    const { wallet, store, issue } = setup()
    await wallet.activateCertificate('alice', await issue(100_000), NOW) // до at(365)
    await wallet.spendCertificates('alice', 30_000, 'order-1', NOW)
    await wallet.refundCertificateSpend(
      { orderId: 'order-1', refundId: 'r1', kopecks: 10_000 },
      NOW,
    )
    await wallet.spendCertificates('alice', 20_000, 'order-2', at(300))
    await wallet.releaseCertificateSpend('order-2', at(300))
    expect((await wallet.summary('alice', at(300))).certificates[0]!.usableUntil).toEqual(at(365))
    expect(store.dump().certificateMoves.every((m) => m.usableUntilAfter === null)).toBe(true)
  })

  it('a detached certificate extended by a refund can be re-activated past its printed date', async () => {
    const { wallet, issue } = setup()
    const code = await issue(100_000, at(40))
    await wallet.activateCertificate('alice', code, NOW)
    await wallet.spendCertificates('alice', 50_000, 'order-1', NOW)
    await wallet.refundCertificateSpend(
      { orderId: 'order-1', refundId: 'r1', kopecks: 50_000 },
      at(39),
    )
    await wallet.detachCertificates('alice', at(45))
    const again = await wallet.activateCertificate('bob', code, at(60))
    expect(again).toMatchObject({ ok: true, amountKopecks: 100_000, expiresAt: at(129) })
  })

  it('account deletion keeps the rest on the code; the owner re-activates it on a new account', async () => {
    const { wallet, store, issue } = setup()
    await grantBonuses(store, 'alice', 50_000, NOW)
    const code = await issue()
    await wallet.activateCertificate('alice', code, NOW)
    await wallet.spendCertificates('alice', 100_000, 'order-1', NOW)
    const deletion = memoryDeletionStore(
      [{ id: 'alice', email: 'a@x.ru', name: null, hasPassword: false, identities: 0 }],
      { detachCertificates: (id, when) => wallet.detachCertificates(id, when) },
    )
    await deletion.markRequested('alice', NOW)
    expect(await deletion.anonymize('alice', at(30), at(30))).toBe(true)

    // Остаток не обнулён: сертификат снова свободен, без покупателя.
    const [row] = store.dump().certificates
    expect(row).toMatchObject({
      status: 'issued',
      activatedByCustomer: null,
      remainingKopecks: 200_000,
      detachedAt: at(30),
      usableUntil: at(365),
    })
    expect(store.dump().certificateMoves.at(-1)).toMatchObject({
      kind: 'detach',
      balanceAfterKopecks: 200_000,
    })
    // Бонусы удалённого кабинета остались на обезличенном счёте — им никто не воспользуется.
    expect(await wallet.certificateBalance('alice', at(30))).toBe(0)
    // Отвязанный сертификат нельзя аннулировать — это деньги владельца.
    expect(await wallet.annulCertificate(row!.serial)).toBe(false)

    // Владелец активирует тот же код на новый кабинет — остаток и прежний срок.
    expect(await wallet.activateCertificate('alice-new', code, at(31))).toEqual({
      ok: true,
      amountKopecks: 200_000,
      expiresAt: at(365),
      balanceKopecks: 200_000,
    })
    // После срока заново не активируется.
    await wallet.detachCertificates('alice-new', at(32))
    expect(await wallet.activateCertificate('bob', code, at(366))).toEqual({
      ok: false,
      error: 'NOT_AVAILABLE',
    })
  })

  it('a fully spent certificate stays with the deleted account and cannot be re-activated', async () => {
    const { wallet, store, issue } = setup()
    const code = await issue(100_000)
    await wallet.activateCertificate('alice', code, NOW)
    await wallet.spendCertificates('alice', 100_000, 'order-1', NOW)
    expect(await wallet.detachCertificates('alice', at(1))).toEqual([])
    expect(store.dump().certificates[0]).toMatchObject({ status: 'activated', remainingKopecks: 0 })
    expect(await wallet.activateCertificate('bob', code, at(2))).toEqual({
      ok: false,
      error: 'NOT_AVAILABLE',
    })
  })
})

describe('cash refund of the rest by a written claim (ZoZPP art. 32)', () => {
  const by = 'admin-users:1'
  const claimedAt = at(1)

  it('a claim blocks paying with the certificate; cancelling it unblocks', async () => {
    const { wallet, issue } = setup()
    await wallet.activateCertificate('alice', await issue(), NOW)
    expect(await wallet.requestCertificateRefund({ serial: 1, claimedAt, by })).toEqual({
      ok: true,
      serial: 1,
      remainingKopecks: 300_000,
    })
    expect(await wallet.certificateBalance('alice', at(1))).toBe(0)
    expect(await wallet.spendCertificates('alice', 1_000, 'order-1', at(1))).toEqual({
      ok: false,
      error: 'INSUFFICIENT',
    })
    const s = await wallet.summary('alice', at(1))
    expect(s.certificateBalanceKopecks).toBe(0)
    expect(s.certificates[0]).toMatchObject({
      remainingKopecks: 300_000,
      refundRequested: true,
      cashRefunded: false,
    })
    expect(await wallet.requestCertificateRefund({ serial: 1, claimedAt, by })).toEqual({
      ok: false,
      error: 'ALREADY_REQUESTED',
    })

    expect(await wallet.cancelCertificateRefund(1)).toEqual({ ok: true, serial: 1 })
    expect(await wallet.cancelCertificateRefund(1)).toEqual({ ok: false, error: 'NO_REQUEST' })
    expect(await wallet.certificateBalance('alice', at(2))).toBe(300_000)
    expect((await wallet.spendCertificates('alice', 1_000, 'order-2', at(2))).ok).toBe(true)
  })

  it('the cash refund takes the whole rest once, even on a double click; then the certificate is closed', async () => {
    const { wallet, store, issue } = setup()
    await wallet.activateCertificate('alice', await issue(), NOW)
    await wallet.spendCertificates('alice', 120_000, 'order-1', NOW)
    await wallet.requestCertificateRefund({ serial: 1, claimedAt, by, note: 'почта из заявления' })
    expect(
      await wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 100_000, by }, at(2)),
    ).toEqual({ ok: false, error: 'AMOUNT_CHANGED', remainingKopecks: 180_000 })
    const both = await Promise.all([
      wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 180_000, by }, at(2)),
      wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 180_000, by }, at(2)),
    ])
    expect(both.map((r) => r.ok && r.duplicate).sort()).toEqual([false, true])
    expect(both.every((r) => r.ok && r.refundedKopecks === 180_000)).toBe(true)
    const moves = store.dump().certificateMoves.filter((m) => m.kind === 'cash_refund')
    expect(moves).toEqual([
      expect.objectContaining({
        amountKopecks: -180_000,
        balanceAfterKopecks: 0,
        customerId: 'alice',
      }),
    ])
    expect(store.dump().certificates[0]).toMatchObject({
      remainingKopecks: 0,
      cashRefundedAt: at(2),
      cashRefundedBy: by,
      refundRequestNote: 'почта из заявления',
    })
    expect(await wallet.cancelCertificateRefund(1)).toEqual({
      ok: false,
      error: 'ALREADY_REFUNDED',
    })
    expect((await wallet.summary('alice', at(2))).certificates[0]).toMatchObject({
      refundRequested: false,
      cashRefunded: true,
    })
  })

  it('a ticket refunded to a closed certificate stays blocked and is returned by the same step', async () => {
    const { wallet, store, issue } = setup()
    await wallet.activateCertificate('alice', await issue(), NOW)
    await wallet.spendCertificates('alice', 100_000, 'order-1', NOW)
    await wallet.requestCertificateRefund({ serial: 1, claimedAt, by })
    await wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 200_000, by }, at(2))
    await wallet.refundCertificateSpend(
      { orderId: 'order-1', refundId: 'refund-1', kopecks: 100_000 },
      at(3),
    )
    expect(await wallet.certificateBalance('alice', at(3))).toBe(0)
    expect(
      await wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 100_000, by }, at(4)),
    ).toEqual({ ok: true, serial: 1, refundedKopecks: 100_000, duplicate: false })
    expect(
      store
        .dump()
        .certificateMoves.filter((m) => m.kind === 'cash_refund')
        .map((m) => m.amountKopecks),
    ).toEqual([-200_000, -100_000])
  })

  it('works for an expired certificate', async () => {
    const { wallet, issue } = setup()
    await wallet.activateCertificate('alice', await issue(100_000, at(10)), NOW)
    expect(await wallet.certificateBalance('alice', at(20))).toBe(0)
    await wallet.requestCertificateRefund({ serial: 1, claimedAt: at(20), by })
    expect(
      await wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 100_000, by }, at(25)),
    ).toMatchObject({ ok: true, refundedKopecks: 100_000 })
  })

  it('works for a certificate detached on account deletion; deletion keeps the claim in work', async () => {
    const { wallet, store, issue } = setup()
    const code = await issue()
    await wallet.activateCertificate('alice', code, NOW)
    await wallet.requestCertificateRefund({ serial: 1, claimedAt, by })
    const deletion = memoryDeletionStore(
      [{ id: 'alice', email: 'a@x.ru', name: null, hasPassword: false, identities: 0 }],
      { detachCertificates: (id, when) => wallet.detachCertificates(id, when) },
    )
    await deletion.markRequested('alice', at(1))
    expect(await deletion.anonymize('alice', at(30), at(30))).toBe(true)
    expect(store.dump().certificates[0]).toMatchObject({
      status: 'issued',
      activatedByCustomer: null,
      detachedAt: at(30),
      remainingKopecks: 300_000,
      refundRequestedAt: claimedAt,
    })
    // Заблокированный заявлением код не активировать на новый кабинет.
    expect(await wallet.activateCertificate('bob', code, at(31))).toEqual({
      ok: false,
      error: 'NOT_AVAILABLE',
    })
    expect(
      await wallet.completeCertificateRefund({ serial: 1, expectedKopecks: 300_000, by }, at(32)),
    ).toMatchObject({ ok: true, refundedKopecks: 300_000 })
    expect(store.dump().certificateMoves.at(-1)).toMatchObject({
      kind: 'cash_refund',
      customerId: null,
    })
  })

  it('a never-activated certificate can be refunded; an annulled one or an empty one cannot', async () => {
    const { wallet, issue } = setup()
    const code = await issue()
    await issue()
    expect(await wallet.annulCertificate(2)).toBe(true)
    expect(await wallet.requestCertificateRefund({ serial: 2, claimedAt, by })).toEqual({
      ok: false,
      error: 'NOT_REFUNDABLE',
    })
    expect(await wallet.requestCertificateRefund({ serial: 99, claimedAt, by })).toEqual({
      ok: false,
      error: 'NOT_FOUND',
    })
    expect((await wallet.requestCertificateRefund({ serial: 1, claimedAt, by })).ok).toBe(true)
    expect(await wallet.activateCertificate('bob', code, at(2))).toEqual({
      ok: false,
      error: 'NOT_AVAILABLE',
    })
    // Отменили — снова активируется.
    await wallet.cancelCertificateRefund(1)
    expect((await wallet.activateCertificate('bob', code, at(2))).ok).toBe(true)
  })
})
