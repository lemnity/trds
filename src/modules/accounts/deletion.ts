import { and, asc, eq, isNotNull, isNull, lt } from '@payloadcms/db-postgres/drizzle'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'

import { customers, identities, sessions } from '@/db/schema/accounts'

/**
 * Удаление кабинета по просьбе покупателя (152-ФЗ ст. 21 ч. 5 — отзыв согласия; решение заказчика
 * 19.12.2026): покупатель нажимает «Удалить кабинет» — все сессии закрываются; 30 дней он может
 * войти и восстановить кабинет; после срока сотрудник в админке удаляет его.
 *
 * Удаление — обезличивание, а не стирание строки: на покупателя ссылаются заказы, заявки
 * на возврат и бонусный счёт. Почта и имя заменяются, пароль, сессии и привязки входа удаляются.
 * Заказы хранят почту покупки сами — их требуют учёт и закон о защите прав потребителей.
 */

export const DELETION_GRACE_DAYS = 30
const DAY_MS = 24 * 60 * 60_000

export const deleteAfterOf = (requestedAt: Date) =>
  new Date(requestedAt.getTime() + DELETION_GRACE_DAYS * DAY_MS)

export const anonymizedEmail = (customerId: string) => `deleted-${customerId}@deleted.invalid`

export type DueDeletion = { id: string; email: string; requestedAt: Date }

export interface DeletionStore {
  /** null — запроса нет; undefined — покупателя нет или он уже удалён. */
  requestedAt(customerId: string): Promise<Date | null | undefined>
  /** Поставить отметку, если её ещё нет. false — покупателя нет или он удалён. */
  markRequested(customerId: string, at: Date): Promise<boolean>
  /** Снять отметку. false — запроса не было (или кабинет уже удалён). */
  clearRequested(customerId: string): Promise<boolean>
  dueBefore(before: Date, limit: number): Promise<DueDeletion[]>
  /** Обезличить, только если запрос сделан раньше `before`. false — не положено. */
  anonymize(customerId: string, before: Date, at: Date): Promise<boolean>
}

export function createDeletionService({
  store,
  revokeSessions,
  now = () => new Date(),
}: {
  store: DeletionStore
  revokeSessions: (customerId: string, at: Date) => Promise<void>
  now?: () => Date
}) {
  return {
    async request(customerId: string) {
      const at = now()
      if (!(await store.markRequested(customerId, at))) throw new Error('customer not found')
      await revokeSessions(customerId, at)
      const requestedAt = (await store.requestedAt(customerId)) ?? at
      return { requestedAt, deleteAfter: deleteAfterOf(requestedAt) }
    },
    async restore(customerId: string) {
      return store.clearRequested(customerId)
    },
    async status(customerId: string) {
      const requestedAt = await store.requestedAt(customerId)
      return requestedAt ? { requestedAt, deleteAfter: deleteAfterOf(requestedAt) } : null
    },
    /** Кабинеты, которые покупатели не восстановили за 30 дней, — к удалению сотрудником. */
    async due(limit = 200) {
      return store.dueBefore(new Date(now().getTime() - DELETION_GRACE_DAYS * DAY_MS), limit)
    },
    async erase(customerId: string): Promise<'erased' | 'not_due'> {
      const at = now()
      const before = new Date(at.getTime() - DELETION_GRACE_DAYS * DAY_MS)
      return (await store.anonymize(customerId, before, at)) ? 'erased' : 'not_due'
    },
  }
}

export type DeletionService = ReturnType<typeof createDeletionService>

type MemoryCustomer = {
  id: string
  email: string
  name: string | null
  hasPassword: boolean
  identities: number
  deletionRequestedAt?: Date | null
  deletedAt?: Date | null
}

/** Для тестов: покупатели в памяти. */
export function memoryDeletionStore(initial: MemoryCustomer[]) {
  const rows = new Map(
    initial.map((c) => [c.id, { deletionRequestedAt: null, deletedAt: null, ...c }]),
  )
  const store: DeletionStore & { dump: () => Required<MemoryCustomer>[] } = {
    async requestedAt(id) {
      const c = rows.get(id)
      return c && !c.deletedAt ? c.deletionRequestedAt : undefined
    },
    async markRequested(id, at) {
      const c = rows.get(id)
      if (!c || c.deletedAt) return false
      c.deletionRequestedAt ??= at
      return true
    },
    async clearRequested(id) {
      const c = rows.get(id)
      if (!c || c.deletedAt || !c.deletionRequestedAt) return false
      c.deletionRequestedAt = null
      return true
    },
    async dueBefore(before, limit) {
      return [...rows.values()]
        .filter((c) => !c.deletedAt && c.deletionRequestedAt && c.deletionRequestedAt < before)
        .slice(0, limit)
        .map((c) => ({ id: c.id, email: c.email, requestedAt: c.deletionRequestedAt! }))
    },
    async anonymize(id, before, at) {
      const c = rows.get(id)
      if (!c || c.deletedAt || !c.deletionRequestedAt || !(c.deletionRequestedAt < before))
        return false
      Object.assign(c, {
        email: anonymizedEmail(id),
        name: null,
        hasPassword: false,
        identities: 0,
        deletionRequestedAt: null,
        deletedAt: at,
      })
      return true
    },
    dump: () => [...rows.values()].map((c) => ({ ...c })) as Required<MemoryCustomer>[],
  }
  return store
}

type Db = NodePgDatabase<Record<string, never>>

export function pgDeletionStore(db: Db): DeletionStore {
  const alive = (id: string) => and(eq(customers.id, id), isNull(customers.deletedAt))
  return {
    async requestedAt(id) {
      const [r] = await db
        .select({ at: customers.deletionRequestedAt })
        .from(customers)
        .where(alive(id))
        .limit(1)
      return r ? r.at : undefined
    },
    async markRequested(id, at) {
      const [exists] = await db.select({ id: customers.id }).from(customers).where(alive(id))
      if (!exists) return false
      await db
        .update(customers)
        .set({ deletionRequestedAt: at })
        .where(and(alive(id), isNull(customers.deletionRequestedAt)))
      return true
    },
    async clearRequested(id) {
      const r = await db
        .update(customers)
        .set({ deletionRequestedAt: null })
        .where(and(alive(id), isNotNull(customers.deletionRequestedAt)))
        .returning({ id: customers.id })
      return r.length > 0
    },
    async dueBefore(before, limit) {
      const rows = await db
        .select({
          id: customers.id,
          email: customers.email,
          requestedAt: customers.deletionRequestedAt,
        })
        .from(customers)
        .where(and(isNull(customers.deletedAt), lt(customers.deletionRequestedAt, before)))
        .orderBy(asc(customers.deletionRequestedAt))
        .limit(limit)
      return rows.map((r) => ({ id: r.id, email: r.email, requestedAt: r.requestedAt! }))
    },
    async anonymize(id, before, at) {
      return db.transaction(async (tx) => {
        const done = await tx
          .update(customers)
          .set({
            email: anonymizedEmail(id),
            name: null,
            passwordHash: null,
            deletionRequestedAt: null,
            deletedAt: at,
          })
          .where(and(alive(id), lt(customers.deletionRequestedAt, before)))
          .returning({ id: customers.id })
        if (done.length === 0) return false
        await tx.delete(identities).where(eq(identities.customerId, id))
        await tx.delete(sessions).where(eq(sessions.customerId, id))
        return true
      })
    },
  }
}
