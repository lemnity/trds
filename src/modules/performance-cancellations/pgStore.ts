import { and, asc, eq, gte, isNull, or } from '@payloadcms/db-postgres/drizzle'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'

import {
  commerceAuditLog,
  commerceOrders,
  commerceOutbox,
  commerceRefunds,
  commercePerformanceCancellationOrders as cancelOrders,
  commercePerformanceCancellations as cancellations,
  commerceTickets,
} from '@/db/schema/commerce'

import type { CancellationStore } from './store'

type Db = NodePgDatabase<Record<string, never>>

/**
 * Отмены показов в PostgreSQL. Без Payload — работает и в worker (esbuild-бандл без CMS).
 * Заказы и билеты только читаются; деньги двигает сервис возвратов (`@/modules/refunds`).
 */
export function pgCancellationStore(db: Db): CancellationStore {
  return {
    async performanceTickets(performanceId) {
      return db
        .select({
          ticketId: commerceTickets.id,
          number: commerceTickets.number,
          status: commerceTickets.status,
          orderId: commerceOrders.id,
          orderNumber: commerceOrders.number,
          orderStatus: commerceOrders.status,
          cashKopecks: commerceTickets.cashKopecks,
          bonusKopecks: commerceTickets.bonusKopecks,
          certificateKopecks: commerceTickets.certificateKopecks,
          feeKopecks: commerceTickets.feeKopecks,
        })
        .from(commerceTickets)
        .innerJoin(commerceOrders, eq(commerceOrders.id, commerceTickets.orderId))
        .where(eq(commerceTickets.performanceId, performanceId))
        .orderBy(asc(commerceTickets.number))
    },
    async insertCancellation(row, audit) {
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(cancellations)
          .values(row)
          .onConflictDoNothing()
          .returning({ id: cancellations.performanceId })
        if (!inserted.length) return false
        await tx.insert(commerceAuditLog).values(audit)
        return true
      })
    },
    async cancellation(performanceId) {
      const [r] = await db
        .select()
        .from(cancellations)
        .where(eq(cancellations.performanceId, performanceId))
        .limit(1)
      return r ?? null
    },
    async activeCancellations(since, limit) {
      return db
        .select()
        .from(cancellations)
        .where(or(eq(cancellations.status, 'RUNNING'), gte(cancellations.finishedAt, since)))
        .orderBy(asc(cancellations.createdAt))
        .limit(limit)
    },
    async setCancellationStatus(performanceId, from, to, at) {
      const rows = await db
        .update(cancellations)
        .set({ status: to, updatedAt: at, finishedAt: to === 'DONE' ? at : null })
        .where(and(eq(cancellations.performanceId, performanceId), eq(cancellations.status, from)))
        .returning({ id: cancellations.performanceId })
      return rows.length === 1
    },
    async addOrders(rows) {
      if (!rows.length) return 0
      const inserted = await db
        .insert(cancelOrders)
        .values(rows)
        .onConflictDoNothing()
        .returning({ id: cancelOrders.orderId })
      return inserted.length
    },
    async orders(performanceId) {
      return db
        .select()
        .from(cancelOrders)
        .where(eq(cancelOrders.performanceId, performanceId))
        .orderBy(asc(cancelOrders.createdAt), asc(cancelOrders.orderId))
    },
    async updateOrder(performanceId, orderId, set, at) {
      await db
        .update(cancelOrders)
        .set({ ...set, updatedAt: at })
        .where(
          and(eq(cancelOrders.performanceId, performanceId), eq(cancelOrders.orderId, orderId)),
        )
    },
    async updateOrderIf(performanceId, orderId, from, set, at) {
      const rows = await db
        .update(cancelOrders)
        .set({ ...set, updatedAt: at })
        .where(
          and(
            eq(cancelOrders.performanceId, performanceId),
            eq(cancelOrders.orderId, orderId),
            eq(cancelOrders.status, from),
          ),
        )
        .returning({ id: cancelOrders.orderId })
      return rows.length === 1
    },
    async enqueueChoiceNotice(row, performanceId, orderId, notice) {
      const column = notice === 'offer' ? cancelOrders.offerSentAt : cancelOrders.reminderSentAt
      await db.transaction(async (tx) => {
        await tx.insert(commerceOutbox).values(row).onConflictDoNothing()
        await tx
          .update(cancelOrders)
          .set({
            ...(notice === 'offer'
              ? { offerSentAt: row.createdAt }
              : { reminderSentAt: row.createdAt }),
            updatedAt: row.createdAt,
          })
          .where(
            and(
              eq(cancelOrders.performanceId, performanceId),
              eq(cancelOrders.orderId, orderId),
              isNull(column),
            ),
          )
      })
    },
    async enqueueNotice(row, performanceId, orderId) {
      await db.transaction(async (tx) => {
        await tx.insert(commerceOutbox).values(row).onConflictDoNothing()
        await tx
          .update(cancelOrders)
          .set({ notifiedAt: row.createdAt, updatedAt: row.createdAt })
          .where(
            and(
              eq(cancelOrders.performanceId, performanceId),
              eq(cancelOrders.orderId, orderId),
              isNull(cancelOrders.notifiedAt),
            ),
          )
      })
    },
    async insertAudit(row) {
      await db.insert(commerceAuditLog).values(row)
    },
    async refundIdByKey(idempotencyKey) {
      const [r] = await db
        .select({ id: commerceRefunds.id })
        .from(commerceRefunds)
        .where(eq(commerceRefunds.idempotencyKey, idempotencyKey))
        .limit(1)
      return r?.id ?? null
    },
  }
}
