import { createHash, randomUUID } from 'node:crypto'

import { errorInfo, type Logger } from '@/lib/log'
import type { RefundService } from '@/modules/refunds/service'

import type {
  CancellationMode,
  CancellationOrderRow,
  CancellationOrderStatus,
  CancellationRow,
  CancellationStore,
  ChoiceNotice,
  PerformanceTicket,
} from './store'

/**
 * Отмена показа театром и массовый возврат (ст. 52.1 Закона о культуре: при отмене или замене
 * мероприятия зрителю возвращается 100 % стоимости билета; сервисный сбор — тоже, это убыток по
 * вине организатора). Деньги двигает только сервис возвратов (`@/modules/refunds`) — тот же
 * банк, та же идемпотентность и то же возмещение бонусов/сертификатов, что у ручного возврата.
 *
 *   1. `cancel` (админка, только администратор театра): строка отмены + аудит; сразу же список
 *      заказов с действующими билетами показа (прогресс виден в админке).
 *   2. `run` (worker, `performances.cancellation`): для каждого заказа — возврат 100 % номинала
 *      и сбора по билетам этого показа с ключом `cancel-<hash(показ, заказ)>-<раунд>` от имени
 *      отменившего сотрудника. Повтор (рестарт worker, второй worker) находит тот же возврат по
 *      ключу — деньги второй раз не уходят. Сбой одного заказа не мешает остальным.
 *   3. Письмо зрителю (outbox `performance.cancelled`, одно на заказ) — как только возврат открыт.
 *   4. Итог: возврат выполнен — DONE; банк отказал — ERROR (сотрудник жмёт «Повторить» — новый
 *      раунд и новый ключ); ручной разбор — REVIEW (решается в разделе «Возвраты»).
 *
 * Режим «Предложить обмен» (`mode: 'EXCHANGE'`, решение театра): обмен — только по выбору зрителя
 * (ст. 52.1: возврат 100 % — его право, молчание — возврат). Заказы ждут выбора (AWAITING_CHOICE)
 * до `choiceDeadline`; зрителю — письмо с двумя действиями по подписанной ссылке (`token.ts`), за
 * 2 дня до срока — одно напоминание. «Вернуть деньги» — строка в PENDING и обычный путь шага 2;
 * «Обменять» — `exchange.ts` (EXCHANGING → EXCHANGED, возврата нет). Срок вышел или админ нажал
 * «Вернуть сейчас всем, кто не выбрал» — не выбравшие уходят в возврат (PENDING).
 */

export const CANCELLATION_EVENT_KIND = 'performance.cancelled'
/** Письмо «показ отменён — обмен или возврат» (режим EXCHANGE). */
export const CHOICE_OFFER_EVENT_KIND = 'performance.cancelled_choice'
/** Напоминание о сроке выбора — за `REMINDER_BEFORE_MS` до срока, один раз. */
export const CHOICE_REMINDER_EVENT_KIND = 'performance.choice_reminder'
export const REMINDER_BEFORE_MS = 2 * 24 * 60 * 60_000
/** Срок выбора по умолчанию и пределы (окно подтверждения в админке). */
export const DEFAULT_CHOICE_DAYS = 14
export const MIN_CHOICE_DAYS = 1
export const MAX_CHOICE_DAYS = 30
/** Обмен «завис» в EXCHANGING дольше этого (процесс упал посреди обмена) — worker разбирает. */
export const EXCHANGING_STALE_MS = 5 * 60_000
const DAY_MS = 24 * 60 * 60_000
/** Сколько раз автоматически повторять заказ с ошибкой, прежде чем ждать сотрудника. */
export const MAX_ORDER_ATTEMPTS = 6
/**
 * Сколько после завершения ещё проверять поздние оплаты броней, сделанных до отмены: 30 дней —
 * с запасом на поздние уведомления и ручную сверку платежей банком.
 */
export const LATE_PAYMENT_WINDOW_MS = 30 * 24 * 60 * 60_000
/** Пауза, если по билетам уже идёт чужой возврат (зритель вернул сам): дождаться его итога. */
export const IN_PROGRESS_WAIT_MS = 5 * 60_000
const REASON_MIN = 3
const REASON_MAX = 300
const NOTE_MAX = 2000
const ACTIVE_LIMIT = 50
const ORDERS_PER_RUN = 200

/** Пауза перед повтором заказа с ошибкой: 2, 4, 8… минут, не больше часа. */
export const orderRetryDelayMs = (attempts: number) =>
  Math.min(60 * 60_000, 60_000 * 2 ** Math.max(1, attempts))

/**
 * Ключ возврата заказа в массовом возврате. Детерминирован: тот же показ, заказ и раунд — тот же
 * возврат (`requestStaffRefund` вернёт его как дубль, банк не дёргается).
 */
export const cancellationClientKey = (performanceId: string, orderId: string, round: number) =>
  `cancel-${createHash('sha256').update(`${performanceId}:${orderId}`).digest('hex').slice(0, 32)}-${round}`

/**
 * Ключ возврата в `commerce_refunds` для сотрудника — тот же, что строит `open()` сервиса
 * возвратов (`refund:staff:<id>:<clientKey>`); формат сверяет тест восстановления после сбоя.
 */
export const refundKey = (staffId: string, clientKey: string) =>
  `refund:staff:${staffId}:${clientKey}`

export type CancellationStaff = { staffId: string; role: string }

export type CancellationPreview = {
  /** Заказы с действующими билетами показа, которые вернутся автоматически. */
  orders: number
  tickets: number
  /** Деньги на карты: номинал (денежная часть) + сервисный сбор. */
  cashKopecks: number
  /** Потраченные бонусы — вернутся на бонусный счёт. */
  bonusKopecks: number
  /** Оплачено сертификатом — вернётся на остаток сертификата (деньгами не выдаётся). */
  certificateKopecks: number
  /** Сервисный сбор в составе `cashKopecks`. */
  feeKopecks: number
  /** Билеты, по которым уже идёт возврат (зритель вернул сам) — их итог дождёмся. */
  inProgressTickets: number
  /** Заказы не в оплаченном статусе (на проверке) — автоматически не вернутся. */
  unrefundable: { orderNumber: string; orderStatus: string }[]
}

export type CancellationOrderView = {
  orderNumber: string
  status: CancellationOrderStatus
  cashKopecks: number
  bonusKopecks: number
  certificateKopecks: number
  feeKopecks: number
  refundId: string | null
  attempts: number
  lastError: string | null
  notified: boolean
  /** Показ, на который обменян заказ (режим обмена). */
  exchangedTo: string | null
  choiceAt: Date | null
  offerSent: boolean
  reminderSent: boolean
  updatedAt: Date
}

export type CancellationView = {
  performanceId: string
  status: CancellationRow['status']
  mode: CancellationMode
  choiceDeadline: Date | null
  showTitle: string
  startsAt: Date
  reason: string
  publicNote: string | null
  requestedBy: string
  createdAt: Date
  finishedAt: Date | null
  totals: Record<CancellationOrderStatus, number> & {
    orders: number
    /** Возвращено (DONE) или в пути у банка (REFUNDING) — деньгами, с бонусами отдельно. */
    cashKopecks: number
    bonusKopecks: number
    certificateKopecks: number
  }
  orders: CancellationOrderView[]
}

export type CancelInput = {
  performanceId: string
  showTitle: string
  startsAt: Date
  venueTitle: string | null
  reason: string
  publicNote: string | null
  staff: CancellationStaff
  /** REFUND (по умолчанию) — сразу возврат всем; EXCHANGE — предложить обмен. */
  mode?: CancellationMode
  /** Срок выбора в днях для EXCHANGE: от 1 до 30 (по умолчанию 14). */
  choiceDays?: number
  correlationId?: string | null
}

export type CancelResult =
  | { ok: true; duplicate: boolean; cancellation: CancellationRow }
  | { ok: false; error: 'INVALID_REASON' | 'NOTE_TOO_LONG' | 'INVALID_CHOICE_DAYS' }

type Deps = {
  store: CancellationStore
  refunds: Pick<RefundService, 'requestStaffRefund' | 'refund'>
  log: Logger
  now?: () => Date
}

const LIVE_ORDER = ['PAID', 'PARTIALLY_REFUNDED']
const FINAL: readonly CancellationOrderStatus[] = ['DONE', 'SKIPPED', 'EXCHANGED']

const emptyTotals = (): Record<CancellationOrderStatus, number> => ({
  AWAITING_CHOICE: 0,
  EXCHANGING: 0,
  EXCHANGED: 0,
  PENDING: 0,
  REFUNDING: 0,
  DONE: 0,
  SKIPPED: 0,
  ERROR: 0,
  REVIEW: 0,
})

/** Выбор «обмен или возврат» ещё открыт: режим обмена и срок не вышел. */
export const choiceOpen = (c: Pick<CancellationRow, 'mode' | 'choiceDeadline'>, at: Date) =>
  c.mode === 'EXCHANGE' && c.choiceDeadline !== null && at < c.choiceDeadline

export function createCancellationService({ store, refunds, log, now = () => new Date() }: Deps) {
  const staffLabel = (staffId: string) => `staff:${staffId}`

  const byOrder = (tickets: readonly PerformanceTicket[]) => {
    const map = new Map<string, PerformanceTicket[]>()
    for (const t of tickets) map.set(t.orderId, [...(map.get(t.orderId) ?? []), t])
    return map
  }

  /** Сколько вернётся, если отменить сейчас (окно подтверждения в админке). */
  async function preview(performanceId: string): Promise<CancellationPreview> {
    const tickets = await store.performanceTickets(performanceId)
    const result: CancellationPreview = {
      orders: 0,
      tickets: 0,
      cashKopecks: 0,
      bonusKopecks: 0,
      certificateKopecks: 0,
      feeKopecks: 0,
      inProgressTickets: tickets.filter((t) => t.status === 'REFUND_PENDING').length,
      unrefundable: [],
    }
    for (const list of byOrder(tickets).values()) {
      const issued = list.filter((t) => t.status === 'ISSUED')
      if (!issued.length) continue
      const order = issued[0]!
      if (!LIVE_ORDER.includes(order.orderStatus)) {
        result.unrefundable.push({ orderNumber: order.orderNumber, orderStatus: order.orderStatus })
        continue
      }
      result.orders++
      result.tickets += issued.length
      for (const t of issued) {
        result.cashKopecks += t.cashKopecks + t.feeKopecks
        result.bonusKopecks += t.bonusKopecks
        result.certificateKopecks += t.certificateKopecks
        result.feeKopecks += t.feeKopecks
      }
    }
    return result
  }

  /** Добавить в возврат заказы с действующими билетами показа (повторно — только новые). */
  async function enumerate(c: CancellationRow, at: Date, tickets?: PerformanceTicket[]) {
    const list = tickets ?? (await store.performanceTickets(c.performanceId))
    const orderIds = [...new Set(list.filter((t) => t.status === 'ISSUED').map((t) => t.orderId))]
    // Режим обмена и срок не вышел — ждём выбора зрителя; иначе — сразу в возврат.
    const choosing = choiceOpen(c, at)
    return store.addOrders(
      orderIds.map((orderId) => ({
        performanceId: c.performanceId,
        orderId,
        status: choosing ? 'AWAITING_CHOICE' : 'PENDING',
        round: 0,
        refundId: null,
        cashKopecks: 0,
        bonusKopecks: 0,
        certificateKopecks: 0,
        feeKopecks: 0,
        attempts: 0,
        nextAttemptAt: choosing ? null : at,
        lastError: null,
        notifiedAt: null,
        exchangedTo: null,
        choiceAt: null,
        offerSentAt: null,
        reminderSentAt: null,
        createdAt: at,
        updatedAt: at,
      })),
    )
  }

  /**
   * Отменить показ (только администратор театра — проверяет вызывающий). Повтор — та же отмена
   * (`duplicate`), новые причина и текст не перезаписывают уже разосланные.
   */
  async function cancel(input: CancelInput): Promise<CancelResult> {
    const reason = input.reason.trim()
    if (reason.length < REASON_MIN || reason.length > REASON_MAX)
      return { ok: false, error: 'INVALID_REASON' }
    const note = input.publicNote?.trim() || null
    if (note && note.length > NOTE_MAX) return { ok: false, error: 'NOTE_TOO_LONG' }
    const mode = input.mode ?? 'REFUND'
    const days = input.choiceDays ?? DEFAULT_CHOICE_DAYS
    if (
      mode === 'EXCHANGE' &&
      (!Number.isSafeInteger(days) || days < MIN_CHOICE_DAYS || days > MAX_CHOICE_DAYS)
    )
      return { ok: false, error: 'INVALID_CHOICE_DAYS' }
    const at = now()
    const row: CancellationRow = {
      performanceId: input.performanceId,
      status: 'RUNNING',
      mode,
      choiceDeadline: mode === 'EXCHANGE' ? new Date(at.getTime() + days * DAY_MS) : null,
      showTitle: input.showTitle,
      startsAt: input.startsAt,
      venueTitle: input.venueTitle,
      reason,
      publicNote: note,
      requestedBy: staffLabel(input.staff.staffId),
      staffId: input.staff.staffId,
      createdAt: at,
      updatedAt: at,
      finishedAt: null,
    }
    const before = await preview(input.performanceId)
    const inserted = await store.insertCancellation(row, {
      id: randomUUID(),
      actor: staffLabel(input.staff.staffId),
      action: 'performance.cancelled',
      entity: 'performance',
      entityId: input.performanceId,
      reason,
      result: `RUNNING mode=${mode}${row.choiceDeadline ? ` deadline=${row.choiceDeadline.toISOString()}` : ''} orders=${before.orders} tickets=${before.tickets} cash=${before.cashKopecks} bonus=${before.bonusKopecks} certificate=${before.certificateKopecks} fee=${before.feeKopecks} unrefundable=${before.unrefundable.length}`,
      correlationId: input.correlationId ?? null,
      at,
    })
    const current = inserted ? row : await store.cancellation(input.performanceId)
    if (!current) throw new Error('cancellation vanished')
    try {
      // Сразу — список заказов (прогресс в админке); не вышло — сделает worker.
      await enumerate(current, at)
    } catch (error) {
      log.warn('cancellation.enumerate_failed', {
        performanceId: input.performanceId,
        error: errorInfo(error),
      })
    }
    return { ok: true, duplicate: !inserted, cancellation: current }
  }

  type ProcessStats = {
    refunded: number
    skipped: number
    errors: number
    notified: number
    /** Срок выбора вышел — не выбравшие отправлены в возврат. */
    expired: number
    reminded: number
  }

  async function notify(c: CancellationRow, row: CancellationOrderRow, at: Date) {
    await store.enqueueNotice(
      {
        id: randomUUID(),
        kind: CANCELLATION_EVENT_KIND,
        // Одно письмо на заказ при любом числе повторов и раундов.
        dedupeKey: `${CANCELLATION_EVENT_KIND}:${c.performanceId}:${row.orderId}`,
        aggregateId: row.orderId,
        // Без ПД: письмо само читает отмену, заказ и возврат.
        payload: { performanceId: c.performanceId, orderId: row.orderId },
        status: 'pending',
        attempts: 0,
        nextAttemptAt: at,
        lastError: null,
        createdAt: at,
        processedAt: null,
      },
      c.performanceId,
      row.orderId,
    )
  }

  /** Письмо с выбором или напоминание (одно на заказ: ключ дедупликации outbox). */
  async function notifyChoice(
    c: CancellationRow,
    row: CancellationOrderRow,
    notice: ChoiceNotice,
    at: Date,
  ) {
    const kind = notice === 'offer' ? CHOICE_OFFER_EVENT_KIND : CHOICE_REMINDER_EVENT_KIND
    await store.enqueueChoiceNotice(
      {
        id: randomUUID(),
        kind,
        dedupeKey: `${kind}:${c.performanceId}:${row.orderId}`,
        aggregateId: row.orderId,
        // Без ПД: письмо само читает отмену, заказ и строит подписанную ссылку.
        payload: { performanceId: c.performanceId, orderId: row.orderId },
        status: 'pending',
        attempts: 0,
        nextAttemptAt: at,
        lastError: null,
        createdAt: at,
        processedAt: null,
      },
      c.performanceId,
      row.orderId,
      notice,
    )
  }

  /** Выбор не сделан — в возврат (срок вышел или кнопка админки). Условно: выбор зрителя не перетрём. */
  const toRefund = (c: CancellationRow, row: CancellationOrderRow, at: Date) =>
    store.updateOrderIf(
      c.performanceId,
      row.orderId,
      'AWAITING_CHOICE',
      { status: 'PENDING', nextAttemptAt: at, lastError: null },
      at,
    )

  /**
   * Режим обмена: письма с выбором, напоминание за 2 дня до срока, по сроку — возврат не
   * выбравшим, разбор зависших обменов (процесс упал между «взял» и «обменял»).
   */
  async function processChoices(
    c: CancellationRow,
    rows: readonly CancellationOrderRow[],
    tickets: readonly PerformanceTicket[],
    at: Date,
    stats: ProcessStats,
  ) {
    if (c.mode !== 'EXCHANGE' || !c.choiceDeadline) return
    const deadline = c.choiceDeadline.getTime()
    const open = at.getTime() < deadline
    // Напоминание — только если окно выбора длиннее 2 дней (иначе оно пришло бы вместе с письмом).
    const remindFrom = deadline - REMINDER_BEFORE_MS
    const remind = open && at.getTime() >= remindFrom && remindFrom > c.createdAt.getTime()
    for (const row of rows) {
      try {
        if (
          row.status === 'EXCHANGING' &&
          at.getTime() - row.updatedAt.getTime() >= EXCHANGING_STALE_MS
        ) {
          const mine = tickets.filter((t) => t.orderId === row.orderId)
          const exchanged =
            mine.some((t) => t.status === 'EXCHANGED') && !mine.some((t) => t.status === 'ISSUED')
          await store.updateOrderIf(
            c.performanceId,
            row.orderId,
            'EXCHANGING',
            exchanged
              ? { status: 'EXCHANGED' }
              : { status: 'AWAITING_CHOICE', exchangedTo: null, choiceAt: null },
            at,
          )
          log.warn('cancellation.exchange_recovered', {
            performanceId: c.performanceId,
            orderId: row.orderId,
            exchanged,
          })
          continue
        }
        if (row.status !== 'AWAITING_CHOICE') continue
        if (!open) {
          if (await toRefund(c, row, at)) stats.expired++
          continue
        }
        if (!row.offerSentAt) {
          await notifyChoice(c, row, 'offer', at)
          stats.notified++
        } else if (remind && !row.reminderSentAt) {
          await notifyChoice(c, row, 'reminder', at)
          stats.reminded++
        }
      } catch (error) {
        stats.errors++
        log.warn('cancellation.choice_failed', {
          performanceId: c.performanceId,
          orderId: row.orderId,
          error: errorInfo(error),
        })
      }
    }
  }

  const statusOfRefund = (status: string): CancellationOrderStatus =>
    status === 'SUCCEEDED'
      ? 'DONE'
      : status === 'FAILED'
        ? 'ERROR'
        : status === 'MANUAL_REVIEW'
          ? 'REVIEW'
          : 'REFUNDING'

  /** Один заказ: открыть возврат или проверить уже открытый. Ошибка — в строке, не наружу. */
  async function processOrder(
    c: CancellationRow,
    row: CancellationOrderRow,
    tickets: readonly PerformanceTicket[],
    at: Date,
    stats: ProcessStats,
  ) {
    const set = (patch: Parameters<CancellationStore['updateOrder']>[2]) =>
      store.updateOrder(c.performanceId, row.orderId, patch, at)

    // Возврат уже открыт: следим за банком (повторы делает refunds.reconcile).
    if (row.refundId && (row.status === 'REFUNDING' || row.status === 'REVIEW')) {
      const refund = await refunds.refund(row.refundId)
      if (!refund) return
      const status = statusOfRefund(refund.status)
      if (status !== row.status)
        await set({
          status,
          lastError:
            status === 'ERROR' ? 'REFUND_FAILED' : status === 'REVIEW' ? 'MANUAL_REVIEW' : null,
          nextAttemptAt: null,
        })
      if (status === 'DONE') stats.refunded++
      if (!row.notifiedAt) {
        await notify(c, row, at)
        stats.notified++
      }
      return
    }
    if (row.status !== 'PENDING' && row.status !== 'ERROR') return
    if (!row.nextAttemptAt || row.nextAttemptAt > at) return

    const mine = tickets.filter((t) => t.orderId === row.orderId)
    const issued = mine.filter((t) => t.status === 'ISSUED')
    const orderNumber = mine[0]?.orderNumber
    if (!orderNumber)
      return set({ status: 'SKIPPED', lastError: 'NO_TICKETS', nextAttemptAt: null })

    const clientKey = cancellationClientKey(c.performanceId, row.orderId, row.round)
    const fail = async (code: string) => {
      const attempts = row.attempts + 1
      stats.errors++
      log.warn('cancellation.order_failed', {
        performanceId: c.performanceId,
        orderNumber,
        code,
        attempts,
      })
      await set({
        status: 'ERROR',
        attempts,
        lastError: code,
        nextAttemptAt:
          attempts < MAX_ORDER_ATTEMPTS
            ? new Date(at.getTime() + orderRetryDelayMs(attempts))
            : null,
      })
    }

    // Возврат этого раунда уже открыт (сбой между банком и записью строки) — подхватить его.
    const known = await store.refundIdByKey(refundKey(c.staffId, clientKey))
    let refund = known ? await refunds.refund(known) : null
    if (!refund) {
      if (!issued.length) {
        if (mine.some((t) => t.status === 'REFUND_PENDING'))
          // Идёт чужой возврат (зритель вернул сам) — дождаться: отказ банка вернёт билеты.
          return set({
            status: 'PENDING',
            lastError: 'IN_PROGRESS',
            nextAttemptAt: new Date(at.getTime() + IN_PROGRESS_WAIT_MS),
          })
        // Билеты этого показа уже возвращены раньше (по одному).
        stats.skipped++
        return set({ status: 'SKIPPED', lastError: 'NOTHING_TO_REFUND', nextAttemptAt: null })
      }
      let result: Awaited<ReturnType<typeof refunds.requestStaffRefund>>
      try {
        result = await refunds.requestStaffRefund({
          staff: { kind: 'staff', staffId: c.staffId, role: 'admin' },
          orderNumber,
          // Только билеты отменённого показа: другие показы того же заказа не трогаем.
          ticketNumbers: issued.map((t) => t.number),
          reason: `Отмена показа театром: ${c.reason}`.slice(0, 500),
          // 100 % номинала и сервисный сбор (ст. 52.1: отмена по инициативе организатора).
          includeFee: true,
          percent: 100,
          clientKey,
        })
      } catch (error) {
        return fail(`EXCEPTION:${errorInfo(error).name}`)
      }
      if (!result.ok) {
        if (result.error === 'IN_PROGRESS')
          return set({
            status: 'PENDING',
            lastError: 'IN_PROGRESS',
            nextAttemptAt: new Date(at.getTime() + IN_PROGRESS_WAIT_MS),
          })
        return fail(result.error)
      }
      refund = result.refund
    }

    const status = statusOfRefund(refund.status)
    await set({
      status,
      refundId: refund.id,
      cashKopecks: refund.cashKopecks,
      bonusKopecks: refund.bonusKopecks,
      certificateKopecks: refund.certificateKopecks,
      feeKopecks: refund.feeKopecks,
      lastError:
        status === 'ERROR' ? 'REFUND_FAILED' : status === 'REVIEW' ? 'MANUAL_REVIEW' : null,
      nextAttemptAt: null,
    })
    if (status === 'DONE') stats.refunded++
    if (status === 'ERROR') stats.errors++
    // Письмо — как только возврат открыт (сумма известна); банк отказал — пока не пишем.
    if (status !== 'ERROR' && !row.notifiedAt) {
      await notify(c, row, at)
      stats.notified++
    }
  }

  async function processCancellation(c: CancellationRow, at: Date, stats: ProcessStats) {
    const tickets = await store.performanceTickets(c.performanceId)
    const added = await enumerate(c, at, tickets)
    if (added && c.status === 'DONE') {
      // Поздняя оплата брони, сделанной до отмены: снова в работе.
      await store.setCancellationStatus(c.performanceId, 'DONE', 'RUNNING', at)
      log.info('cancellation.reopened', { performanceId: c.performanceId, added })
    }
    await processChoices(c, await store.orders(c.performanceId), tickets, at, stats)
    const rows = await store.orders(c.performanceId)
    // Выполнен, а письмо не легло в outbox (сбой между шагами) — дописать.
    const noticeDue = (r: CancellationOrderRow) =>
      r.status === 'DONE' && r.refundId !== null && r.notifiedAt === null
    let calls = 0
    for (const row of rows) {
      if (FINAL.includes(row.status) && !noticeDue(row)) continue
      // Ждут выбора зрителя или обмен оформляется — возврата нет (см. processChoices).
      if (row.status === 'AWAITING_CHOICE' || row.status === 'EXCHANGING') continue
      if (calls++ >= ORDERS_PER_RUN) break
      try {
        if (noticeDue(row)) {
          await notify(c, row, at)
          stats.notified++
        } else await processOrder(c, row, tickets, at, stats)
      } catch (error) {
        stats.errors++
        log.warn('cancellation.order_crashed', {
          performanceId: c.performanceId,
          orderId: row.orderId,
          error: errorInfo(error),
        })
      }
    }
    const after = await store.orders(c.performanceId)
    const finished = after.every((r) => FINAL.includes(r.status))
    if (finished && (added || c.status === 'RUNNING')) {
      if (await store.setCancellationStatus(c.performanceId, 'RUNNING', 'DONE', at)) {
        const totals = summarize(after)
        await store.insertAudit({
          id: randomUUID(),
          actor: 'worker',
          action: 'performance.cancellation_done',
          entity: 'performance',
          entityId: c.performanceId,
          reason: null,
          result: `DONE orders=${after.length} refunded=${totals.DONE} exchanged=${totals.EXCHANGED} skipped=${totals.SKIPPED} cash=${totals.cashKopecks} bonus=${totals.bonusKopecks} certificate=${totals.certificateKopecks}`,
          correlationId: null,
          at,
        })
        log.info('cancellation.done', { performanceId: c.performanceId, orders: after.length })
      }
    }
  }

  /** Проход worker: все идущие отмены (и недавно завершённые — поздние оплаты). */
  async function run() {
    const at = now()
    const stats = {
      cancellations: 0,
      refunded: 0,
      skipped: 0,
      errors: 0,
      notified: 0,
      expired: 0,
      reminded: 0,
    }
    const active = await store.activeCancellations(
      new Date(at.getTime() - LATE_PAYMENT_WINDOW_MS),
      ACTIVE_LIMIT,
    )
    for (const c of active) {
      stats.cancellations++
      try {
        await processCancellation(c, at, stats)
      } catch (error) {
        stats.errors++
        log.warn('cancellation.run_failed', {
          performanceId: c.performanceId,
          error: errorInfo(error),
        })
      }
    }
    return stats
  }

  const summarize = (rows: readonly CancellationOrderRow[]) => {
    const totals = {
      ...emptyTotals(),
      orders: rows.length,
      cashKopecks: 0,
      bonusKopecks: 0,
      certificateKopecks: 0,
    }
    for (const r of rows) {
      totals[r.status]++
      if (r.status === 'DONE' || r.status === 'REFUNDING') {
        totals.cashKopecks += r.cashKopecks
        totals.bonusKopecks += r.bonusKopecks
        totals.certificateKopecks += r.certificateKopecks
      }
    }
    return totals
  }

  /** Отмена и прогресс для админки (номера заказов, без ПД покупателей). */
  async function view(performanceId: string): Promise<CancellationView | null> {
    const c = await store.cancellation(performanceId)
    if (!c) return null
    const [rows, tickets] = await Promise.all([
      store.orders(performanceId),
      store.performanceTickets(performanceId),
    ])
    const numbers = new Map(tickets.map((t) => [t.orderId, t.orderNumber]))
    return {
      performanceId: c.performanceId,
      status: c.status,
      mode: c.mode,
      choiceDeadline: c.choiceDeadline,
      showTitle: c.showTitle,
      startsAt: c.startsAt,
      reason: c.reason,
      publicNote: c.publicNote,
      requestedBy: c.requestedBy,
      createdAt: c.createdAt,
      finishedAt: c.finishedAt,
      totals: summarize(rows),
      orders: rows.map((r) => ({
        orderNumber: numbers.get(r.orderId) ?? '—',
        status: r.status,
        cashKopecks: r.cashKopecks,
        bonusKopecks: r.bonusKopecks,
        certificateKopecks: r.certificateKopecks,
        feeKopecks: r.feeKopecks,
        refundId: r.refundId,
        attempts: r.attempts,
        lastError: r.lastError,
        notified: r.notifiedAt !== null,
        exchangedTo: r.exchangedTo,
        choiceAt: r.choiceAt,
        offerSent: r.offerSentAt !== null,
        reminderSent: r.reminderSentAt !== null,
        updatedAt: r.updatedAt,
      })),
    }
  }

  /**
   * «Повторить» в админке: заказы с ошибкой — снова в очередь. Отказ банка — новый раунд (новый
   * ключ: прежний возврат окончательно FAILED, его билеты снова действуют).
   */
  async function retryErrors(performanceId: string, staff: CancellationStaff) {
    const c = await store.cancellation(performanceId)
    if (!c) return null
    const at = now()
    const rows = (await store.orders(performanceId)).filter((r) => r.status === 'ERROR')
    for (const r of rows) {
      const bankFailed = r.lastError === 'REFUND_FAILED'
      await store.updateOrder(
        performanceId,
        r.orderId,
        {
          status: 'PENDING',
          attempts: 0,
          nextAttemptAt: at,
          ...(bankFailed && { round: r.round + 1, refundId: null }),
        },
        at,
      )
    }
    if (rows.length && c.status === 'DONE')
      await store.setCancellationStatus(performanceId, 'DONE', 'RUNNING', at)
    await store.insertAudit({
      id: randomUUID(),
      actor: staffLabel(staff.staffId),
      action: 'performance.cancellation_retry',
      entity: 'performance',
      entityId: performanceId,
      reason: null,
      result: `orders=${rows.length}`,
      correlationId: null,
      at,
    })
    return rows.length
  }

  /**
   * «Вернуть сейчас всем, кто не выбрал» (админка): заказы, ждущие выбора, — в возврат, не дожидаясь
   * срока. Уже выбравшие (обмен оформляется/оформлен, возврат) не трогаются. Сколько отправлено.
   */
  async function refundUndecided(performanceId: string, staff: CancellationStaff) {
    const c = await store.cancellation(performanceId)
    if (!c) return null
    const at = now()
    let moved = 0
    for (const r of await store.orders(performanceId))
      if (r.status === 'AWAITING_CHOICE' && (await toRefund(c, r, at))) moved++
    if (moved && c.status === 'DONE')
      await store.setCancellationStatus(performanceId, 'DONE', 'RUNNING', at)
    await store.insertAudit({
      id: randomUUID(),
      actor: staffLabel(staff.staffId),
      action: 'performance.cancellation_refund_undecided',
      entity: 'performance',
      entityId: performanceId,
      reason: null,
      result: `orders=${moved}`,
      correlationId: null,
      at,
    })
    return moved
  }

  /**
   * Зритель выбрал «Вернуть деньги» по ссылке из письма: строка — в возврат (обычный шаг 2 worker).
   * Повтор — тот же итог. Уже обменянный заказ не возвращается этим путём.
   */
  async function chooseRefund(
    performanceId: string,
    orderId: string,
  ): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: 'NOT_FOUND' | 'EXCHANGED' }> {
    const at = now()
    const row = (await store.orders(performanceId)).find((r) => r.orderId === orderId)
    if (!row) return { ok: false, error: 'NOT_FOUND' }
    if (row.status === 'AWAITING_CHOICE') {
      const moved = await store.updateOrderIf(
        performanceId,
        orderId,
        'AWAITING_CHOICE',
        { status: 'PENDING', nextAttemptAt: at, lastError: null, choiceAt: at },
        at,
      )
      if (moved) {
        await store.insertAudit({
          id: randomUUID(),
          actor: 'customer:link',
          action: 'performance.cancellation_choice',
          entity: 'order',
          entityId: orderId,
          reason: null,
          result: `REFUND performance=${performanceId}`,
          correlationId: null,
          at,
        })
        return { ok: true, duplicate: false }
      }
      return chooseRefund(performanceId, orderId)
    }
    if (row.status === 'EXCHANGING' || row.status === 'EXCHANGED')
      return { ok: false, error: 'EXCHANGED' }
    return { ok: true, duplicate: true }
  }

  return {
    preview,
    cancel,
    run,
    view,
    retryErrors,
    refundUndecided,
    chooseRefund,
    cancellation: store.cancellation,
  }
}

export type CancellationService = ReturnType<typeof createCancellationService>
