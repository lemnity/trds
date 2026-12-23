import { and, count, desc, eq, sql, type SQL } from '@payloadcms/db-postgres/drizzle'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'

import { walletCertificateMoves, walletCertificates } from '@/db/schema/wallet'
import { CERTIFICATE_CASH_REFUND_ANSWER_DAYS } from '@/modules/loyalty'

import type { CertificateStatus } from './service'

/**
 * Чтение сертификатов для админки (T-066, docs/plan/plan-main.md §7.2): только просмотр. Выпуск,
 * аннулирование и возврат остатка по заявлению — методы сервиса кошелька. Хеш номера наружу не
 * отдаётся; из данных покупателя — только его id (кто активировал), без почты и имени.
 */

/**
 * «Срок истёк» — выпущен (или отвязан от удалённого кабинета), но срок прошёл: активировать
 * нельзя (в базе статус остаётся `issued`, остаток не обнуляется).
 * «Заявление на возврат» — подано заявление о возврате остатка деньгами, остаток ещё не
 * возвращён (сертификат заблокирован). «Возвращён деньгами» — остаток возвращён, сертификат
 * закрыт. Эти два статуса важнее остальных: они про деньги владельца.
 */
export type CertificateListStatus = CertificateStatus | 'expired' | 'refund_requested' | 'refunded'

export type CertificateListItem = {
  serial: number
  last4: string
  amountKopecks: number
  status: CertificateListStatus
  validUntil: Date | null
  /** Остаток для оплаты билетов (отдельный счёт, не бонусы). */
  remainingKopecks: number
  /** До какого момента остатком можно платить (с первой активации). */
  usableUntil: Date | null
  /** Отвязан от удалённого кабинета: остаток сохранён за кодом, аннулировать нельзя. */
  detachedAt: Date | null
  /** Дата заявления на возврат остатка деньгами (null — заявления нет). */
  refundRequestedAt: Date | null
  /** Крайний срок ответа: дата заявления + 10 дней. */
  refundDueAt: Date | null
  /** Способ связи / комментарий к заявлению. */
  refundRequestNote: string | null
  refundRequestedBy: string | null
  cashRefundedAt: Date | null
  cashRefundedBy: string | null
  /** Сколько всего возвращено деньгами по заявлению (движения `cash_refund`). */
  cashRefundedKopecks: number
  activatedAt: Date | null
  activatedByCustomer: string | null
  comment: string | null
  createdAt: Date
}

export const CERTIFICATES_PAGE_SIZE = 50

type Db = NodePgDatabase<Record<string, never>>

const DAY_MS = 86_400_000

/** Статус строки списка — те же правила, что у фильтра `filterOf`. */
export const listStatus = (
  r: Pick<
    CertificateListItem,
    | 'status'
    | 'usableUntil'
    | 'validUntil'
    | 'refundRequestedAt'
    | 'cashRefundedAt'
    | 'remainingKopecks'
  > & { status: CertificateStatus | CertificateListStatus },
  now: Date,
): CertificateListStatus => {
  if (r.refundRequestedAt)
    return r.cashRefundedAt && r.remainingKopecks === 0 ? 'refunded' : 'refund_requested'
  if (r.status === 'issued' && (r.usableUntil ?? r.validUntil ?? now) < now) return 'expired'
  return r.status
}

const filterOf = (status: CertificateListStatus | null, now: Date): SQL | undefined => {
  const c = walletCertificates
  // Срок использования (после активации) важнее срока в сертификате: возврат на сертификат мог
  // продлить его дальше `valid_until`.
  const term = sql`COALESCE(${c.usableUntil}, ${c.validUntil})`
  const at = sql`${now.toISOString()}::timestamptz`
  // Заявление в работе: подано и остаток ещё не возвращён (или после закрытия вернулась доля билета).
  const pending = sql`(${c.refundRequestedAt} IS NOT NULL AND (${c.cashRefundedAt} IS NULL OR ${c.remainingKopecks} > 0))`
  const refunded = sql`(${c.cashRefundedAt} IS NOT NULL AND ${c.remainingKopecks} = 0)`
  const plain = sql`${c.refundRequestedAt} IS NULL`
  switch (status) {
    case 'refund_requested':
      return pending
    case 'refunded':
      return refunded
    case 'issued':
      return and(plain, eq(c.status, 'issued'), sql`(${term} IS NULL OR ${term} >= ${at})`)
    case 'expired':
      return and(plain, eq(c.status, 'issued'), sql`${term} < ${at}`)
    case 'activated':
    case 'annulled':
      return and(plain, eq(c.status, status))
    default:
      return undefined
  }
}

export async function listCertificates(
  db: Db,
  {
    status = null,
    page = 1,
    now = new Date(),
  }: { status?: CertificateListStatus | null; page?: number; now?: Date } = {},
): Promise<{ items: CertificateListItem[]; total: number; page: number; pageSize: number }> {
  const c = walletCertificates
  const m = walletCertificateMoves
  const where = filterOf(status, now)
  const safePage = Number.isSafeInteger(page) && page > 0 ? page : 1
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        serial: c.serial,
        last4: c.last4,
        amountKopecks: c.amountKopecks,
        status: c.status,
        validUntil: c.validUntil,
        remainingKopecks: c.remainingKopecks,
        usableUntil: c.usableUntil,
        detachedAt: c.detachedAt,
        refundRequestedAt: c.refundRequestedAt,
        refundRequestNote: c.refundRequestNote,
        refundRequestedBy: c.refundRequestedBy,
        cashRefundedAt: c.cashRefundedAt,
        cashRefundedBy: c.cashRefundedBy,
        cashRefundedKopecks:
          sql<number>`COALESCE((SELECT -SUM(${m.amountKopecks}) FROM ${m} WHERE ${m.certificateId} = ${c.id} AND ${m.kind} = 'cash_refund'), 0)`.mapWith(
            Number,
          ),
        activatedAt: c.activatedAt,
        activatedByCustomer: c.activatedByCustomer,
        comment: c.comment,
        createdAt: c.createdAt,
      })
      .from(c)
      .where(where)
      .orderBy(desc(c.serial))
      .limit(CERTIFICATES_PAGE_SIZE)
      .offset((safePage - 1) * CERTIFICATES_PAGE_SIZE),
    db.select({ n: count() }).from(c).where(where),
  ])
  return {
    items: rows.map((r) => ({
      ...r,
      status: listStatus(r, now),
      refundDueAt: r.refundRequestedAt
        ? new Date(r.refundRequestedAt.getTime() + CERTIFICATE_CASH_REFUND_ANSWER_DAYS * DAY_MS)
        : null,
    })),
    total: Number(totals?.n ?? 0),
    page: safePage,
    pageSize: CERTIFICATES_PAGE_SIZE,
  }
}
