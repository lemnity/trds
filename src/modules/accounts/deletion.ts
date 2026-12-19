import { randomUUID } from 'node:crypto'

import { and, asc, eq, gte, isNotNull, isNull, lt } from '@payloadcms/db-postgres/drizzle'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'

import { customers, identities, sessions } from '@/db/schema/accounts'
import { commerceAuditLog } from '@/db/schema/commerce'

import { pgWalletTx } from '../wallet/pgStore'
import { detachCertificatesInTx } from '../wallet/service'

/**
 * Удаление кабинета по просьбе покупателя (152-ФЗ ст. 21 ч. 5 — отзыв согласия: данные
 * уничтожаются не позже 30 дней с запроса). Покупатель нажимает «Удалить кабинет» — все сессии
 * закрываются; 25 дней он может войти и восстановить кабинет; с 26-го дня сотрудник удаляет его
 * в админке («Удаление кабинетов»); на 30-й день, если сотрудник не успел, кабинет удаляет фоновый
 * сервис (src/jobs/tasks/account-deletion-auto.ts) с записью в журнал действий.
 *
 * Удаление — обезличивание, а не стирание строки: на покупателя ссылаются заказы, заявки
 * на возврат и бонусный счёт. Почта и имя заменяются, пароль, сессии и привязки входа удаляются.
 * Заказы хранят почту покупки сами — их требуют учёт и закон о защите прав потребителей.
 *
 * Бонусы при удалении сгорают (остаются на обезличенном счёте, им никто не может воспользоваться).
 * Подарочные сертификаты — нет: это деньги покупателя (пункт 13 аудита). Сертификат с остатком
 * отвязывается от кабинета в той же транзакции и остаётся за своим кодом без ПД — владелец может
 * активировать его на новый кабинет до конца срока (`detachCertificatesInTx`).
 */

/** Сколько дней после запроса покупатель может восстановить кабинет. */
export const DELETION_RESTORE_DAYS = 25
/** Закон: удалить не позже стольких дней с запроса. */
export const DELETION_DEADLINE_DAYS = 30
/** С начала 30-го дня (через 29 суток) кабинет удаляет фоновый сервис — с запасом до срока. */
export const AUTO_ERASE_AFTER_DAYS = DELETION_DEADLINE_DAYS - 1
/** В админке кабинет «срочный», если до срока осталось не больше стольких дней. */
export const URGENT_DAYS_LEFT = 2

const DAY_MS = 24 * 60 * 60_000
const daysAfter = (at: Date, days: number) => new Date(at.getTime() + days * DAY_MS)
const daysBefore = (at: Date, days: number) => new Date(at.getTime() - days * DAY_MS)

export const restoreUntilOf = (requestedAt: Date) => daysAfter(requestedAt, DELETION_RESTORE_DAYS)
/**
 * Срок для сотрудника — момент автоудаления (начало 30-го дня), а не последний день по закону:
 * иначе в админке «удалить до» показывало бы дату, когда кабинета уже нет.
 */
export const deleteByOf = (requestedAt: Date) => daysAfter(requestedAt, AUTO_ERASE_AFTER_DAYS)

export const anonymizedEmail = (customerId: string) => `deleted-${customerId}@deleted.invalid`

export type DueDeletion = { id: string; email: string; requestedAt: Date }

/** Запись журнала действий при удалении фоновым сервисом (без почты). */
export type DeletionAudit = { actor: string; action: string }

export const AUTO_ERASE_AUDIT: DeletionAudit = {
  actor: 'system:worker',
  action: 'account_deletion.auto_erase',
}

export interface DeletionStore {
  /** null — запроса нет; undefined — покупателя нет или он уже удалён. */
  requestedAt(customerId: string): Promise<Date | null | undefined>
  /** Поставить отметку, если её ещё нет. false — покупателя нет или он удалён. */
  markRequested(customerId: string, at: Date): Promise<boolean>
  /** Снять отметку, если запрос сделан не раньше `since`. false — запроса нет или срок прошёл. */
  clearRequested(customerId: string, since: Date): Promise<boolean>
  dueBefore(before: Date, limit: number): Promise<DueDeletion[]>
  /**
   * Обезличить, только если запрос сделан раньше `before`. false — не положено. С `audit` —
   * запись в журнал действий в той же транзакции.
   */
  anonymize(customerId: string, before: Date, at: Date, audit?: DeletionAudit): Promise<boolean>
}

/**
 * Удаление фоновым сервисом кабинетов, которые сотрудник не удалил до 30-го дня. Идемпотентно:
 * повтор не находит уже удалённых. Возвращает число удалённых.
 */
export async function autoEraseOverdue({
  store,
  now,
  limit = 200,
}: {
  store: DeletionStore
  now: Date
  limit?: number
}) {
  const before = daysBefore(now, AUTO_ERASE_AFTER_DAYS)
  let erased = 0
  for (const item of await store.dueBefore(before, limit)) {
    if (await store.anonymize(item.id, before, now, AUTO_ERASE_AUDIT)) erased++
  }
  return erased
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
  const statusOf = (requestedAt: Date) => ({
    requestedAt,
    restoreUntil: restoreUntilOf(requestedAt),
    deleteBy: deleteByOf(requestedAt),
    canRestore: now() < restoreUntilOf(requestedAt),
  })
  return {
    async request(customerId: string) {
      const at = now()
      if (!(await store.markRequested(customerId, at))) throw new Error('customer not found')
      await revokeSessions(customerId, at)
      return statusOf((await store.requestedAt(customerId)) ?? at)
    },
    /** Восстановить можно только 25 дней; потом false — кабинет ждёт удаления. */
    async restore(customerId: string) {
      return store.clearRequested(customerId, daysBefore(now(), DELETION_RESTORE_DAYS))
    },
    async status(customerId: string) {
      const requestedAt = await store.requestedAt(customerId)
      return requestedAt ? statusOf(requestedAt) : null
    },
    /** Кабинеты, которые покупатели не восстановили за 25 дней, — к удалению сотрудником. */
    async due(limit = 200) {
      const at = now()
      const items = await store.dueBefore(daysBefore(at, DELETION_RESTORE_DAYS), limit)
      return items.map((d) => {
        const deleteBy = deleteByOf(d.requestedAt)
        return {
          ...d,
          deleteBy,
          urgent: deleteBy.getTime() - at.getTime() <= URGENT_DAYS_LEFT * DAY_MS,
        }
      })
    },
    async erase(customerId: string): Promise<'erased' | 'not_due'> {
      const at = now()
      const before = daysBefore(at, DELETION_RESTORE_DAYS)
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
export function memoryDeletionStore(
  initial: MemoryCustomer[],
  {
    detachCertificates,
  }: {
    /** Отвязать сертификаты (в тестах — кошелёк в памяти); в pg — та же транзакция. */
    detachCertificates?: (customerId: string, at: Date) => Promise<unknown>
  } = {},
) {
  const rows = new Map(
    initial.map((c) => [c.id, { deletionRequestedAt: null, deletedAt: null, ...c }]),
  )
  const auditRows: {
    actor: string
    action: string
    entity: string
    entityId: string
    result: string
    at: Date
  }[] = []
  const store: DeletionStore & {
    dump: () => Required<MemoryCustomer>[]
    audits: () => typeof auditRows
  } = {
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
    async clearRequested(id, since) {
      const c = rows.get(id)
      if (!c || c.deletedAt || !c.deletionRequestedAt || c.deletionRequestedAt < since) return false
      c.deletionRequestedAt = null
      return true
    },
    async dueBefore(before, limit) {
      return [...rows.values()]
        .filter((c) => !c.deletedAt && c.deletionRequestedAt && c.deletionRequestedAt < before)
        .slice(0, limit)
        .map((c) => ({ id: c.id, email: c.email, requestedAt: c.deletionRequestedAt! }))
    },
    async anonymize(id, before, at, audit) {
      const c = rows.get(id)
      if (!c || c.deletedAt || !c.deletionRequestedAt || !(c.deletionRequestedAt < before))
        return false
      await detachCertificates?.(id, at)
      Object.assign(c, {
        email: anonymizedEmail(id),
        name: null,
        hasPassword: false,
        identities: 0,
        deletionRequestedAt: null,
        deletedAt: at,
      })
      if (audit) auditRows.push({ ...audit, entity: AUDIT_ENTITY, entityId: id, result: 'ok', at })
      return true
    },
    audits: () => [...auditRows],
    dump: () => [...rows.values()].map((c) => ({ ...c })) as Required<MemoryCustomer>[],
  }
  return store
}

const AUDIT_ENTITY = 'accounts_customers'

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
    async clearRequested(id, since) {
      const r = await db
        .update(customers)
        .set({ deletionRequestedAt: null })
        .where(
          and(
            alive(id),
            isNotNull(customers.deletionRequestedAt),
            gte(customers.deletionRequestedAt, since),
          ),
        )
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
    async anonymize(id, before, at, audit) {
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
        // Остаток сертификатов не обнуляется: сертификаты отвязываются и остаются за кодом.
        await detachCertificatesInTx(pgWalletTx(tx as unknown as Db), id, at)
        if (audit)
          await tx.insert(commerceAuditLog).values({
            id: randomUUID(),
            actor: audit.actor,
            action: audit.action,
            entity: AUDIT_ENTITY,
            entityId: id,
            reason: null,
            result: 'ok',
            correlationId: null,
            at,
          })
        return true
      })
    },
  }
}
