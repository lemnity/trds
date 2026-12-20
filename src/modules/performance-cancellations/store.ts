import type {
  CANCELLATION_MODES,
  CANCELLATION_ORDER_STATUSES,
  CANCELLATION_STATUSES,
} from '@/db/schema/commerce'
import type { OrderStatus } from '@/modules/checkout'
import type { MemoryCommerceStore } from '@/modules/inventory/memoryStore'
import type { AuditRow, OutboxRow, TicketStatus } from '@/modules/inventory/store'

export type CancellationStatus = (typeof CANCELLATION_STATUSES)[number]
export type CancellationOrderStatus = (typeof CANCELLATION_ORDER_STATUSES)[number]
export type CancellationMode = (typeof CANCELLATION_MODES)[number]

export type CancellationRow = {
  performanceId: string
  status: CancellationStatus
  /** REFUND — сразу возврат всем; EXCHANGE — сначала выбор зрителя до `choiceDeadline`. */
  mode: CancellationMode
  choiceDeadline: Date | null
  showTitle: string
  startsAt: Date
  venueTitle: string | null
  reason: string
  publicNote: string | null
  requestedBy: string
  staffId: string
  createdAt: Date
  updatedAt: Date
  finishedAt: Date | null
}

export type CancellationOrderRow = {
  performanceId: string
  orderId: string
  status: CancellationOrderStatus
  round: number
  refundId: string | null
  cashKopecks: number
  bonusKopecks: number
  /** Оплачено подарочным сертификатом — вернётся на остаток сертификата. */
  certificateKopecks: number
  feeKopecks: number
  attempts: number
  nextAttemptAt: Date | null
  lastError: string | null
  notifiedAt: Date | null
  /** Показ, на который обменян (обменивается) заказ. */
  exchangedTo: string | null
  /** Когда зритель выбрал обмен или возврат. */
  choiceAt: Date | null
  /** Письмо с выбором поставлено в outbox. */
  offerSentAt: Date | null
  /** Напоминание о сроке выбора поставлено в outbox. */
  reminderSentAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** Какое письмо выбора отмечается в строке заказа. */
export type ChoiceNotice = 'offer' | 'reminder'

export type CancellationOrderUpdate = Partial<
  Pick<
    CancellationOrderRow,
    | 'status'
    | 'round'
    | 'refundId'
    | 'cashKopecks'
    | 'bonusKopecks'
    | 'certificateKopecks'
    | 'feeKopecks'
    | 'attempts'
    | 'nextAttemptAt'
    | 'lastError'
    | 'exchangedTo'
    | 'choiceAt'
  >
>

/** Билет отменённого показа с номером и статусом заказа (из ядра продаж). */
export type PerformanceTicket = {
  ticketId: string
  number: string
  status: TicketStatus
  orderId: string
  orderNumber: string
  orderStatus: OrderStatus
  cashKopecks: number
  bonusKopecks: number
  /** Оплачено подарочным сертификатом — вернётся на остаток сертификата. */
  certificateKopecks: number
  feeKopecks: number
}

/**
 * Хранилище отмен показов (PostgreSQL — `pgStore.ts`; тесты — память поверх
 * `memoryCommerceStore`). Билеты и заказы — только чтение: менять их может лишь сервис возвратов.
 */
export interface CancellationStore {
  /** Все билеты показа (кроме заказов без оплаты — у них билетов нет). */
  performanceTickets(performanceId: string): Promise<PerformanceTicket[]>
  /** Отмена + аудит одной транзакцией. false — показ уже отменён (строка есть). */
  insertCancellation(row: CancellationRow, audit: AuditRow): Promise<boolean>
  cancellation(performanceId: string): Promise<CancellationRow | null>
  /** Идущие отмены и завершённые позже `since` (поздняя оплата брони после отмены). */
  activeCancellations(since: Date, limit: number): Promise<CancellationRow[]>
  /** Сменить статус отмены (условно: `from`); false — уже другой. */
  setCancellationStatus(
    performanceId: string,
    from: CancellationStatus,
    to: CancellationStatus,
    at: Date,
  ): Promise<boolean>
  /** Новые заказы в массовый возврат; уже добавленные не трогаются. Сколько добавлено. */
  addOrders(rows: CancellationOrderRow[]): Promise<number>
  orders(performanceId: string): Promise<CancellationOrderRow[]>
  updateOrder(
    performanceId: string,
    orderId: string,
    set: CancellationOrderUpdate,
    at: Date,
  ): Promise<void>
  /**
   * Условно сменить строку заказа: только если её статус всё ещё `from`. false — уже другой
   * (выбор зрителя, срок выбора и ручная кнопка админки не перетирают друг друга).
   */
  updateOrderIf(
    performanceId: string,
    orderId: string,
    from: CancellationOrderStatus,
    set: CancellationOrderUpdate,
    at: Date,
  ): Promise<boolean>
  /** Письмо зрителю в outbox (дедупликация по ключу) и отметка `notified_at` — одной транзакцией. */
  enqueueNotice(row: OutboxRow, performanceId: string, orderId: string): Promise<void>
  /** Письмо с выбором или напоминание в outbox и отметка `offer_sent_at`/`reminder_sent_at`. */
  enqueueChoiceNotice(
    row: OutboxRow,
    performanceId: string,
    orderId: string,
    notice: ChoiceNotice,
  ): Promise<void>
  insertAudit(row: AuditRow): Promise<void>
  /** id возврата по ключу идемпотентности (`commerce_refunds.idempotency_key`). */
  refundIdByKey(idempotencyKey: string): Promise<string | null>
}

const copy = <T extends object>(row: T): T => ({ ...row })

/** Память поверх ядра продаж в памяти: билеты и заказы читаются из него, outbox/аудит — в него. */
export function memoryCancellationStore(commerce: MemoryCommerceStore): CancellationStore & {
  /** Следующие `count` вызовов `updateOrder` упадут (сбой между банком и записью строки). */
  failNextUpdates: (count: number) => void
} {
  const cancellations = new Map<string, CancellationRow>()
  const orders = new Map<string, CancellationOrderRow>()
  const key = (performanceId: string, orderId: string) => `${performanceId}\u0000${orderId}`
  let failures = 0
  const maybeFail = () => {
    if (failures > 0) {
      failures--
      throw new Error('cancellation store failure (test)')
    }
  }
  return {
    failNextUpdates: (count) => {
      failures = count
    },
    async performanceTickets(performanceId) {
      const dump = commerce.dump()
      const byId = new Map(dump.orders.map((o) => [o.id, o]))
      return dump.tickets
        .filter((t) => t.performanceId === performanceId)
        .flatMap((t) => {
          const o = byId.get(t.orderId)
          return o
            ? [
                {
                  ticketId: t.id,
                  number: t.number,
                  status: t.status,
                  orderId: o.id,
                  orderNumber: o.number,
                  orderStatus: o.status,
                  cashKopecks: t.cashKopecks,
                  bonusKopecks: t.bonusKopecks,
                  certificateKopecks: t.certificateKopecks,
                  feeKopecks: t.feeKopecks,
                },
              ]
            : []
        })
    },
    async insertCancellation(row, audit) {
      if (cancellations.has(row.performanceId)) return false
      cancellations.set(row.performanceId, copy(row))
      await commerce.transaction((tx) => tx.insertAudit(audit))
      return true
    },
    async cancellation(performanceId) {
      const c = cancellations.get(performanceId)
      return c ? copy(c) : null
    },
    async activeCancellations(since, limit) {
      return [...cancellations.values()]
        .filter((c) => c.status === 'RUNNING' || (c.finishedAt && c.finishedAt >= since))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit)
        .map(copy)
    },
    async setCancellationStatus(performanceId, from, to, at) {
      const c = cancellations.get(performanceId)
      if (!c || c.status !== from) return false
      cancellations.set(performanceId, {
        ...c,
        status: to,
        updatedAt: at,
        finishedAt: to === 'DONE' ? at : null,
      })
      return true
    },
    async addOrders(rows) {
      let added = 0
      for (const r of rows) {
        const k = key(r.performanceId, r.orderId)
        if (orders.has(k)) continue
        orders.set(k, copy(r))
        added++
      }
      return added
    },
    async orders(performanceId) {
      return [...orders.values()]
        .filter((o) => o.performanceId === performanceId)
        .sort(
          (a, b) =>
            a.createdAt.getTime() - b.createdAt.getTime() || (a.orderId < b.orderId ? -1 : 1),
        )
        .map(copy)
    },
    async updateOrder(performanceId, orderId, set, at) {
      maybeFail()
      const k = key(performanceId, orderId)
      const o = orders.get(k)
      if (o) orders.set(k, { ...o, ...set, updatedAt: at })
    },
    async updateOrderIf(performanceId, orderId, from, set, at) {
      maybeFail()
      const k = key(performanceId, orderId)
      const o = orders.get(k)
      if (!o || o.status !== from) return false
      orders.set(k, { ...o, ...set, updatedAt: at })
      return true
    },
    async enqueueNotice(row, performanceId, orderId) {
      await commerce.transaction((tx) => tx.insertOutbox(row))
      const k = key(performanceId, orderId)
      const o = orders.get(k)
      if (o && !o.notifiedAt) orders.set(k, { ...o, notifiedAt: row.createdAt })
    },
    async enqueueChoiceNotice(row, performanceId, orderId, notice) {
      await commerce.transaction((tx) => tx.insertOutbox(row))
      const k = key(performanceId, orderId)
      const o = orders.get(k)
      const field = notice === 'offer' ? 'offerSentAt' : 'reminderSentAt'
      if (o && !o[field]) orders.set(k, { ...o, [field]: row.createdAt })
    },
    async insertAudit(row) {
      await commerce.transaction((tx) => tx.insertAudit(row))
    },
    async refundIdByKey(idempotencyKey) {
      return commerce.dump().refunds.find((r) => r.idempotencyKey === idempotencyKey)?.id ?? null
    },
  }
}
