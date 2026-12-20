import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from '@payloadcms/db-postgres/drizzle'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'

import {
  walletCertificateMoves,
  walletCertificates,
  walletLedger,
  walletReferralCodes,
  walletReferrals,
  walletSpendAllocations,
} from '@/db/schema/wallet'

import type { CertificateMove, CertificateRow, LedgerEntry, WalletStore, WalletTx } from './service'

type Db = NodePgDatabase<Record<string, never>>

const liveLot = (customerId: string, now: Date) =>
  and(
    eq(walletLedger.customerId, customerId),
    gt(walletLedger.amountKopecks, 0),
    gt(walletLedger.lotRemainingKopecks, 0),
    gt(walletLedger.expiresAt, now),
  )

const lotColumns = {
  id: walletLedger.id,
  remainingKopecks: sql<number>`${walletLedger.lotRemainingKopecks}`.mapWith(Number),
  expiresAt: sql<Date>`${walletLedger.expiresAt}`.mapWith(walletLedger.expiresAt),
}

/**
 * Операции одной транзакции (READ COMMITTED + явные блокировки строк). Экспортируется для
 * удаления кабинета: отвязка сертификатов идёт в транзакции обезличивания (accounts/deletion).
 */
export function pgWalletTx(db: Db): WalletTx {
  return pgTx(db)
}

function pgTx(db: Db): WalletTx {
  return {
    async insertEntry(entry) {
      // Повтор того же события — ON CONFLICT по ключу идемпотентности, без ошибки и без второй строки.
      const rows = await db
        .insert(walletLedger)
        .values(entry)
        .onConflictDoNothing({ target: walletLedger.idempotencyKey })
        .returning({ id: walletLedger.id })
      return rows.length === 1
    },
    async findEntryByKey(key) {
      const [row] = await db.select().from(walletLedger).where(eq(walletLedger.idempotencyKey, key))
      return (row as LedgerEntry | undefined) ?? null
    },
    async lockLiveLots(customerId, now) {
      // Детерминированный порядок блокировки (по id) — параллельные списания не взаимоблокируются.
      return db
        .select(lotColumns)
        .from(walletLedger)
        .where(liveLot(customerId, now))
        .orderBy(asc(walletLedger.id))
        .for('update')
    },
    async takeFromLot(lotId, kopecks) {
      const rows = await db
        .update(walletLedger)
        .set({ lotRemainingKopecks: sql`${walletLedger.lotRemainingKopecks} - ${kopecks}` })
        .where(and(eq(walletLedger.id, lotId), gte(walletLedger.lotRemainingKopecks, kopecks)))
        .returning({ id: walletLedger.id })
      return rows.length === 1
    },
    async insertAllocations(rows) {
      if (rows.length) await db.insert(walletSpendAllocations).values(rows)
    },
    async spendAllocations(spendEntryId) {
      const rows = await db
        .select({
          lotEntryId: walletSpendAllocations.lotEntryId,
          kopecks: sql<number>`${walletSpendAllocations.kopecks}`.mapWith(Number),
          expiresAt: walletLedger.expiresAt,
        })
        .from(walletSpendAllocations)
        .innerJoin(walletLedger, eq(walletLedger.id, walletSpendAllocations.lotEntryId))
        .where(eq(walletSpendAllocations.spendEntryId, spendEntryId))
        .orderBy(asc(walletSpendAllocations.lotEntryId))
      return rows.map((r) => ({ ...r, expiresAt: r.expiresAt! }))
    },
    async lockExpiredLots(now, limit) {
      return db
        .select({
          id: walletLedger.id,
          customerId: walletLedger.customerId,
          remainingKopecks: sql<number>`${walletLedger.lotRemainingKopecks}`.mapWith(Number),
        })
        .from(walletLedger)
        .where(
          and(
            gt(walletLedger.amountKopecks, 0),
            gt(walletLedger.lotRemainingKopecks, 0),
            lte(walletLedger.expiresAt, now),
          ),
        )
        .orderBy(asc(walletLedger.id))
        .limit(limit)
        .for('update', { skipLocked: true })
    },
    async zeroLot(lotId, expected) {
      const rows = await db
        .update(walletLedger)
        .set({ lotRemainingKopecks: 0 })
        .where(and(eq(walletLedger.id, lotId), eq(walletLedger.lotRemainingKopecks, expected)))
        .returning({ id: walletLedger.id })
      return rows.length === 1
    },
    async activateCertificate(codeHash, customerId, now, defaultUsableUntil) {
      // Один условный переход: параллельная активация того же номера ждёт блокировку строки,
      // затем перепроверяет WHERE и ничего не находит.
      const c = walletCertificates
      const [row] = await db
        .update(c)
        .set({
          status: 'activated',
          activatedByCustomer: customerId,
          activatedAt: now,
          usableUntil: sql`COALESCE(${c.usableUntil}, ${c.validUntil}, ${defaultUsableUntil.toISOString()}::timestamptz)`,
        })
        .where(
          and(
            eq(c.codeHash, codeHash),
            eq(c.status, 'issued'),
            gt(c.remainingKopecks, 0),
            // Подано заявление на возврат остатка деньгами — сертификат заблокирован.
            isNull(c.refundRequestedAt),
            // Срок использования (если уже был активирован) важнее срока в сертификате: возврат
            // на сертификат мог продлить его дальше `valid_until`.
            sql`(COALESCE(${c.usableUntil}, ${c.validUntil}) IS NULL OR COALESCE(${c.usableUntil}, ${c.validUntil}) > ${now.toISOString()}::timestamptz)`,
          ),
        )
        .returning()
      return (row as CertificateRow | undefined) ?? null
    },
    async lockCustomerCertificates(customerId) {
      const rows = await db
        .select()
        .from(walletCertificates)
        .where(
          and(
            eq(walletCertificates.activatedByCustomer, customerId),
            eq(walletCertificates.status, 'activated'),
          ),
        )
        .orderBy(asc(walletCertificates.id))
        .for('update')
      return rows as CertificateRow[]
    },
    async lockCertificates(ids) {
      if (!ids.length) return []
      const rows = await db
        .select()
        .from(walletCertificates)
        .where(inArray(walletCertificates.id, [...new Set(ids)]))
        .orderBy(asc(walletCertificates.id))
        .for('update')
      return rows as CertificateRow[]
    },
    async setCertificateRemaining(id, expected, next) {
      const rows = await db
        .update(walletCertificates)
        .set({ remainingKopecks: next })
        .where(
          and(eq(walletCertificates.id, id), eq(walletCertificates.remainingKopecks, expected)),
        )
        .returning({ id: walletCertificates.id })
      return rows.length === 1
    },
    async extendCertificateUsableUntil(id, until) {
      const c = walletCertificates
      const rows = await db
        .update(c)
        .set({ usableUntil: until })
        .where(and(eq(c.id, id), or(isNull(c.usableUntil), lt(c.usableUntil, until))))
        .returning({ id: c.id })
      return rows.length === 1
    },
    async detachCertificate(id, customerId, at) {
      const rows = await db
        .update(walletCertificates)
        .set({ status: 'issued', activatedByCustomer: null, activatedAt: null, detachedAt: at })
        .where(
          and(
            eq(walletCertificates.id, id),
            eq(walletCertificates.status, 'activated'),
            eq(walletCertificates.activatedByCustomer, customerId),
          ),
        )
        .returning({ id: walletCertificates.id })
      return rows.length === 1
    },
    async insertCertificateMove(move) {
      const rows = await db
        .insert(walletCertificateMoves)
        .values(move)
        .onConflictDoNothing({ target: walletCertificateMoves.idempotencyKey })
        .returning({ id: walletCertificateMoves.id })
      return rows.length === 1
    },
    async certificateMovesBySource(kind, sourceRef) {
      const rows = await db
        .select()
        .from(walletCertificateMoves)
        .where(
          and(
            eq(walletCertificateMoves.kind, kind),
            eq(walletCertificateMoves.sourceRef, sourceRef),
          ),
        )
        .orderBy(asc(walletCertificateMoves.createdAt), asc(walletCertificateMoves.id))
      return rows as CertificateMove[]
    },
    async certificateMovesOf(certificateId, kind) {
      const m = walletCertificateMoves
      const rows = await db
        .select()
        .from(m)
        .where(and(eq(m.certificateId, certificateId), eq(m.kind, kind)))
        .orderBy(asc(m.createdAt), asc(m.id))
      return rows as CertificateMove[]
    },
    async lockCertificateBySerial(serial) {
      const [row] = await db
        .select()
        .from(walletCertificates)
        .where(eq(walletCertificates.serial, serial))
        .for('update')
      return (row as CertificateRow | undefined) ?? null
    },
    async setCertificateRefundRequest(id, request) {
      const c = walletCertificates
      const rows = await db
        .update(c)
        .set({
          refundRequestedAt: request?.at ?? null,
          refundRequestNote: request?.note ?? null,
          refundRequestedBy: request?.by ?? null,
        })
        .where(and(eq(c.id, id), request ? isNull(c.refundRequestedAt) : isNull(c.cashRefundedAt)))
        .returning({ id: c.id })
      return rows.length === 1
    },
    async markCertificateCashRefunded(id, expected, at, by) {
      const c = walletCertificates
      const rows = await db
        .update(c)
        .set({ remainingKopecks: 0, cashRefundedAt: at, cashRefundedBy: by })
        .where(and(eq(c.id, id), isNotNull(c.refundRequestedAt), eq(c.remainingKopecks, expected)))
        .returning({ id: c.id })
      return rows.length === 1
    },
    async insertCertificate(row) {
      const [inserted] = await db
        .insert(walletCertificates)
        .values(row)
        .onConflictDoNothing({ target: walletCertificates.codeHash })
        .returning({ serial: walletCertificates.serial })
      return inserted?.serial ?? null
    },
    async annulCertificate(serial) {
      const rows = await db
        .update(walletCertificates)
        .set({ status: 'annulled' })
        .where(
          and(
            eq(walletCertificates.serial, serial),
            eq(walletCertificates.status, 'issued'),
            // Отвязанный от удалённого кабинета — деньги владельца: не аннулируется.
            isNull(walletCertificates.detachedAt),
          ),
        )
        .returning({ id: walletCertificates.id })
      return rows.length === 1
    },
    async lockReferrer(referrerId) {
      await db
        .select({ id: walletReferralCodes.customerId })
        .from(walletReferralCodes)
        .where(eq(walletReferralCodes.customerId, referrerId))
        .for('update')
    },
    async findReferral(referredCustomerId) {
      const [row] = await db
        .select()
        .from(walletReferrals)
        .where(eq(walletReferrals.referredCustomerId, referredCustomerId))
      return row ?? null
    },
    async markQualified(referredCustomerId, at) {
      const rows = await db
        .update(walletReferrals)
        .set({ qualifiedAt: at })
        .where(
          and(
            eq(walletReferrals.referredCustomerId, referredCustomerId),
            isNull(walletReferrals.qualifiedAt),
          ),
        )
        .returning({ id: walletReferrals.id })
      return rows.length === 1
    },
    async countQualified(referrerId) {
      const [row] = await db
        .select({ n: sql<number>`count(*)`.mapWith(Number) })
        .from(walletReferrals)
        .where(
          and(
            eq(walletReferrals.referrerId, referrerId),
            sql`${walletReferrals.qualifiedAt} IS NOT NULL`,
          ),
        )
      return row?.n ?? 0
    },
    async unmarkQualified(referredCustomerId) {
      const rows = await db
        .update(walletReferrals)
        .set({ qualifiedAt: null })
        .where(
          and(
            eq(walletReferrals.referredCustomerId, referredCustomerId),
            isNotNull(walletReferrals.qualifiedAt),
            isNull(walletReferrals.rewardEntryId),
          ),
        )
        .returning({ id: walletReferrals.id })
      return rows.length === 1
    },
    async setGroupReward(referrerId, entryId) {
      await db
        .update(walletReferrals)
        .set({ rewardEntryId: entryId })
        .where(
          and(
            eq(walletReferrals.referrerId, referrerId),
            isNotNull(walletReferrals.qualifiedAt),
            isNull(walletReferrals.rewardEntryId),
          ),
        )
    },
    async lockCustomer(customerId) {
      // Блокировка до конца транзакции; ключ — хеш метки и id покупателя (не пересекается с чужими).
      await db.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`wallet:${customerId}`}, 0))`,
      )
    },
    openDebts: (customerId) => openDebts(db, customerId),
    async entriesBySource(customerId, kind, sourceRef) {
      const rows = await db
        .select()
        .from(walletLedger)
        .where(
          and(
            eq(walletLedger.customerId, customerId),
            eq(walletLedger.kind, kind),
            eq(walletLedger.sourceRef, sourceRef),
          ),
        )
        .orderBy(asc(walletLedger.createdAt), asc(walletLedger.id))
      return rows as LedgerEntry[]
    },
  }
}

/** Сторно с непокрытым остатком (долг): −сумма − погашено долями, старые первыми. */
async function openDebts(db: Db, customerId: string) {
  const rows = await db
    .select({
      entryId: walletLedger.id,
      // Имена таблиц явно: в подзапросе неквалифицированный "id" был бы id доли, а не строки.
      outstandingKopecks:
        sql<number>`(-"wallet_ledger"."amount_kopecks" - COALESCE((SELECT SUM(a."kopecks") FROM "wallet_spend_allocations" a WHERE a."spend_entry_id" = "wallet_ledger"."id"), 0))`.mapWith(
          Number,
        ),
    })
    .from(walletLedger)
    .where(and(eq(walletLedger.customerId, customerId), eq(walletLedger.kind, 'reversal')))
    .orderBy(asc(walletLedger.createdAt), asc(walletLedger.id))
  return rows.filter((r) => r.outstandingKopecks > 0)
}

/** Хранилище кошелька в PostgreSQL (таблицы src/db/schema/wallet.ts). */
export function pgWalletStore(db: Db): WalletStore {
  return {
    async transaction(fn) {
      // Ошибка внутри — ROLLBACK: ни перехода сертификата, ни строки журнала.
      return db.transaction((trx) => fn(pgTx(trx as unknown as Db)))
    },
    async liveLots(customerId, now) {
      return db.select(lotColumns).from(walletLedger).where(liveLot(customerId, now))
    },
    async history(customerId, limit) {
      const rows = await db
        .select()
        .from(walletLedger)
        .where(eq(walletLedger.customerId, customerId))
        .orderBy(desc(walletLedger.createdAt), desc(walletLedger.id))
        .limit(limit)
      return rows as LedgerEntry[]
    },
    async customerCertificates(customerId) {
      const rows = await db
        .select()
        .from(walletCertificates)
        .where(
          and(
            eq(walletCertificates.activatedByCustomer, customerId),
            eq(walletCertificates.status, 'activated'),
          ),
        )
        .orderBy(desc(walletCertificates.activatedAt), desc(walletCertificates.serial))
      return rows as CertificateRow[]
    },
    async referralCode(customerId) {
      const [row] = await db
        .select({ code: walletReferralCodes.code })
        .from(walletReferralCodes)
        .where(eq(walletReferralCodes.customerId, customerId))
      return row?.code ?? null
    },
    async insertReferralCode(customerId, code, at) {
      // Конфликт по покупателю (параллельный вызов) или по коду (совпадение) — ничего не делаем.
      await db
        .insert(walletReferralCodes)
        .values({ customerId, code, createdAt: at })
        .onConflictDoNothing()
    },
    async findReferrerByCode(code) {
      const [row] = await db
        .select({ customerId: walletReferralCodes.customerId })
        .from(walletReferralCodes)
        .where(eq(walletReferralCodes.code, code))
      return row?.customerId ?? null
    },
    async attachReferral(row) {
      const rows = await db
        .insert(walletReferrals)
        .values(row)
        .onConflictDoNothing({ target: walletReferrals.referredCustomerId })
        .returning({ id: walletReferrals.id })
      return rows.length === 1
    },
    async qualifiedCount(referrerId) {
      return pgTx(db).countQualified(referrerId)
    },
    async debt(customerId) {
      return (await openDebts(db, customerId)).reduce((n, d) => n + d.outstandingKopecks, 0)
    },
  }
}
