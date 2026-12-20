import { randomUUID } from 'node:crypto'

import { errorInfo, type Logger } from '@/lib/log'
import type { OrderStatus } from '@/modules/checkout'
import type { CommerceStore, OrderItemRow, TicketRow } from '@/modules/inventory/store'
import type { OrderService } from '@/modules/orders/service'
import { findPerformance, type Performance, type ShowsData } from '@/modules/shows'

import type { CancellationService } from './service'
import type { CancellationOrderRow, CancellationRow, CancellationStore } from './store'
import { verifyChoiceToken } from './token'

/**
 * Страница выбора зрителя после отмены показа (режим «Предложить обмен»): что отменено, что в
 * заказе, сколько вернётся, на какие показы того же спектакля можно обменять, и два действия —
 * «Обменять» и «Вернуть деньги». Доступ — только по подписанной ссылке из письма (`token.ts`).
 *
 * Обмен: те же билеты (количество и категория) на другой показ без доплаты и без возврата разницы
 * (страница предупреждает заранее; кому важнее деньги — выбирает возврат 100 %). Порядок:
 *   1. строка заказа условно AWAITING_CHOICE → EXCHANGING (двойной клик, вторая вкладка и срок
 *      выбора в worker не пройдут дальше: выигрывает один);
 *   2. `orders.exchangeTickets` — одна транзакция с блокировкой заказа и остатка нового показа
 *      (гонка за последние места — как у оформления);
 *   3. успех — EXCHANGED (возврата не будет); мест не хватило — обратно AWAITING_CHOICE.
 * Процесс упал между 1 и 3 — строку разберёт worker (`EXCHANGING_STALE_MS`).
 *
 * Ссылка — личная и живёт ограниченно: после срока выбора страница не показывает данные заказа
 * (`offer` → 'EXPIRED'), кроме состоявшегося обмена — его итог (дата и площадка нового показа)
 * виден до начала нового показа: зрителю нужно знать, куда идти. Деньги после срока возвращаются
 * сами, сумма — в письме; показывать её по вечной ссылке незачем.
 *
 * Ограничение: обмен только билетов без мест (продажа по категориям) и только на показы без схемы
 * зала с той же категорией билета (по коду категории). Билеты с местом по схеме зала обменять здесь
 * нельзя — зрителю остаётся возврат (или касса театра).
 */

export type ExchangeOption = {
  performanceId: string
  startsAt: string
  venue: { title: string; address: string } | null
  lines: {
    ticketTypeId: string
    title: string
    quantity: number
    /** Сколько стоил билет при покупке (номинал). */
    paidKopecks: number
    /** Цена этой категории на новом показе сейчас. */
    priceKopecks: number
  }[]
  /** Цена нового показа против оплаченной: дороже — без доплаты, дешевле — разница не возвращается. */
  price: 'same' | 'higher' | 'lower' | 'mixed'
}

export type ChoiceState =
  /** Ждём выбора. */
  | 'awaiting'
  /** Обмен оформляется (секунды). */
  | 'exchanging'
  | 'exchanged'
  /** Выбран возврат или срок вышел — деньги возвращаются. */
  | 'refund'
  /** По заказу ничего не возвращается и не обменивается (билеты вернули раньше). */
  | 'closed'

export type ChoiceView = {
  state: ChoiceState
  /** ISO; null — театр обмен не предлагал (сразу возврат). */
  deadline: string | null
  show: { title: string; startsAt: string; venue: string | null }
  reason: string
  publicNote: string | null
  orderNumber: string
  tickets: { title: string; quantity: number; paidKopecks: number }[]
  /** Что вернётся при возврате: деньги (с сервисным сбором), бонусы, сертификат. */
  refund: {
    cashKopecks: number
    feeKopecks: number
    bonusKopecks: number
    certificateKopecks: number
  }
  /** Билеты с местами по схеме зала — обмен на сайте недоступен. */
  seated: boolean
  /**
   * Заказ не в обычном оплаченном состоянии (например, на ручной проверке) — обмен на сайте
   * недоступен, только возврат или поддержка.
   */
  orderLocked: boolean
  options: ExchangeOption[]
  exchangedTo: { performanceId: string; startsAt: string | null; venue: string | null } | null
}

export type ExchangeError =
  | 'NOT_FOUND'
  /** Срок выбора вышел или обмен не предлагался. */
  | 'CLOSED'
  /** Зритель уже выбрал возврат. */
  | 'REFUND_CHOSEN'
  /** Обмен уже оформляется (вторая вкладка). */
  | 'IN_PROGRESS'
  /** Этого показа нет среди доступных (снят с продажи, отменён, другой спектакль). */
  | 'NOT_AVAILABLE'
  /** Места закончились, пока зритель выбирал. */
  | 'SOLD_OUT'
  | 'SEATED'
  /** На этот показ обменять нельзя (например, в заказе уже есть такие билеты на него). */
  | 'NOT_EXCHANGEABLE'
  /** Заказ не в обычном оплаченном состоянии (ручная проверка и т. п.) — только поддержка/возврат. */
  | 'ORDER_LOCKED'
  /** Действующих билетов на отменённый показ нет (вернули раньше) — обменивать нечего. */
  | 'NOTHING_TO_EXCHANGE'

export type ExchangeResult =
  | { ok: true; duplicate: boolean; view: ChoiceView }
  | { ok: false; error: ExchangeError; view?: ChoiceView }

export type RefundChoiceResult =
  | { ok: true; duplicate: boolean; view: ChoiceView }
  | { ok: false; error: 'NOT_FOUND' | 'EXCHANGED'; view?: ChoiceView }

type Deps = {
  store: CancellationStore
  cancellations: Pick<CancellationService, 'chooseRefund'>
  commerce: Pick<CommerceStore, 'order' | 'tickets' | 'items' | 'inventoryOf'>
  orders: Pick<OrderService, 'exchangeTickets'>
  /** Создать остатки показа в ядре продаж, если их ещё нет (как перед первым оформлением). */
  ensureInventory: (performance: Performance) => Promise<void>
  shows: () => Promise<ShowsData>
  secret: string
  log: Logger
  now?: () => Date
}

type Context = {
  cancellation: CancellationRow
  row: CancellationOrderRow
  orderNumber: string
  orderStatus: OrderStatus
  tickets: TicketRow[]
  items: OrderItemRow[]
}

const STATE: Record<CancellationOrderRow['status'], ChoiceState> = {
  AWAITING_CHOICE: 'awaiting',
  EXCHANGING: 'exchanging',
  EXCHANGED: 'exchanged',
  PENDING: 'refund',
  REFUNDING: 'refund',
  DONE: 'refund',
  ERROR: 'refund',
  REVIEW: 'refund',
  SKIPPED: 'closed',
}

export function createExchangeService({
  store,
  cancellations,
  commerce,
  orders,
  ensureInventory,
  shows,
  secret,
  log,
  now = () => new Date(),
}: Deps) {
  /** Отмена, строка заказа и билеты по токену; null — токен чужой/битый или заказа нет в отмене. */
  async function load(token: string): Promise<Context | null> {
    const target = verifyChoiceToken(secret, token)
    if (!target) return null
    const cancellation = await store.cancellation(target.performanceId)
    if (!cancellation) return null
    const row = (await store.orders(target.performanceId)).find((r) => r.orderId === target.orderId)
    if (!row) return null
    const [order, tickets, items] = await Promise.all([
      commerce.order(row.orderId),
      commerce.tickets(row.orderId),
      commerce.items(row.orderId),
    ])
    if (!order) return null
    return {
      cancellation,
      row,
      orderNumber: order.number,
      orderStatus: order.status,
      tickets,
      items,
    }
  }

  /** Обмен ядро продаж оформляет только для обычного оплаченного заказа. */
  const exchangeableOrder = (ctx: Context) =>
    ctx.orderStatus === 'PAID' || ctx.orderStatus === 'PARTIALLY_REFUNDED'

  /** Действующие билеты отменённого показа (их обменивают или возвращают). */
  const liveOf = (ctx: Context) =>
    ctx.tickets.filter(
      (t) => t.performanceId === ctx.cancellation.performanceId && t.status === 'ISSUED',
    )

  /** Что меняем: категории с количеством и оплаченной ценой. */
  const needOf = (ctx: Context, live: TicketRow[]) => {
    const map = new Map<string, { title: string; quantity: number; paidKopecks: number }>()
    for (const t of live) {
      const item = ctx.items.find((i) => i.id === t.orderItemId)
      const current = map.get(t.ticketTypeId)
      if (current) current.quantity++
      else
        map.set(t.ticketTypeId, {
          title: item?.titleSnapshot ?? t.ticketTypeId,
          quantity: 1,
          paidKopecks: t.priceKopecks,
        })
    }
    return map
  }

  /** Будущие показы того же спектакля, где хватает мест той же категории (без схемы зала). */
  async function optionsFor(ctx: Context, live: TicketRow[], data: ShowsData, at: Date) {
    if (!live.length || live.some((t) => t.seatId !== null)) return []
    const need = needOf(ctx, live)
    const from = ctx.cancellation.performanceId
    const slug =
      data.performances.find((p) => p.id === from)?.showSlug ??
      ctx.items.find((i) => i.performanceId === from)?.showSlugSnapshot ??
      null
    if (!slug) return []
    // В заказе уже есть позиция той же категории на этот показ — ядро продаж такой обмен не
    // оформит (одна позиция на показ и категорию), не предлагаем его.
    const taken = (performanceId: string) =>
      ctx.items.some(
        (i) => i.performanceId === performanceId && i.seatId === null && need.has(i.ticketTypeId),
      )
    const candidates = data.performances
      .filter((p) => p.showSlug === slug && p.id !== from && !taken(p.id))
      .map((p) => ({ raw: p, sale: findPerformance(data, p.id, at) }))
      .filter(
        (c): c is { raw: Performance; sale: NonNullable<typeof c.sale> } =>
          c.sale !== null && !c.sale.seating,
      )
    if (!candidates.length) return []
    const stock = await commerce.inventoryOf(candidates.map((c) => c.raw.id))
    const options: (ExchangeOption & { raw: Performance })[] = []
    for (const { raw, sale } of candidates) {
      const lines: ExchangeOption['lines'] = []
      for (const [ticketTypeId, n] of need) {
        const type = sale.ticketTypes.find((t) => t.id === ticketTypeId)
        if (!type) break
        const row = stock.find((r) => r.performanceId === raw.id && r.ticketTypeId === ticketTypeId)
        const remaining = row ? row.capacity - row.sold - row.held : type.capacity
        if (remaining < n.quantity) break
        lines.push({
          ticketTypeId,
          title: type.title,
          quantity: n.quantity,
          paidKopecks: n.paidKopecks,
          priceKopecks: type.priceKopecks,
        })
      }
      if (lines.length !== need.size) continue
      const higher = lines.some((l) => l.priceKopecks > l.paidKopecks)
      const lower = lines.some((l) => l.priceKopecks < l.paidKopecks)
      options.push({
        raw,
        performanceId: raw.id,
        startsAt: sale.startsAt,
        venue: sale.venue ? { title: sale.venue.title, address: sale.venue.address } : null,
        lines,
        price: higher && lower ? 'mixed' : higher ? 'higher' : lower ? 'lower' : 'same',
      })
    }
    return options
  }

  async function viewOf(ctx: Context, data?: ShowsData): Promise<ChoiceView> {
    const at = now()
    const c = ctx.cancellation
    const live = liveOf(ctx)
    let state = STATE[ctx.row.status]
    // Срок вышел, worker ещё не дошёл: выбора уже нет — деньги вернутся автоматически.
    if (state === 'awaiting' && (!c.choiceDeadline || at >= c.choiceDeadline)) state = 'refund'
    const forView =
      live.length || state !== 'refund'
        ? live
        : ctx.tickets.filter((t) => t.performanceId === c.performanceId)
    const orderLocked = !exchangeableOrder(ctx)
    const options =
      state === 'awaiting' && !orderLocked
        ? await optionsFor(ctx, live, data ?? (await shows()), at)
        : []
    const target = ctx.row.exchangedTo
    const targetItem = target ? ctx.items.find((i) => i.performanceId === target) : undefined
    const sum = (pick: (t: TicketRow) => number) => forView.reduce((s, t) => s + pick(t), 0)
    return {
      state,
      deadline: c.choiceDeadline?.toISOString() ?? null,
      show: { title: c.showTitle, startsAt: c.startsAt.toISOString(), venue: c.venueTitle },
      reason: c.reason,
      publicNote: c.publicNote,
      orderNumber: ctx.orderNumber,
      tickets: [...needOf(ctx, forView).values()],
      refund: {
        cashKopecks: sum((t) => t.cashKopecks + t.feeKopecks),
        feeKopecks: sum((t) => t.feeKopecks),
        bonusKopecks: sum((t) => t.bonusKopecks),
        certificateKopecks: sum((t) => t.certificateKopecks),
      },
      seated: live.some((t) => t.seatId !== null),
      orderLocked,
      options: options.map((o) => ({
        performanceId: o.performanceId,
        startsAt: o.startsAt,
        venue: o.venue,
        lines: o.lines,
        price: o.price,
      })),
      exchangedTo:
        target && (state === 'exchanged' || state === 'exchanging')
          ? {
              performanceId: target,
              startsAt: targetItem?.startsAtSnapshot?.toISOString() ?? null,
              venue: targetItem?.venueTitleSnapshot ?? null,
            }
          : null,
    }
  }

  /**
   * Ссылка отслужила: срок выбора вышел (или обмен не предлагался). Исключение — состоявшийся
   * обмен: его итог виден до начала нового показа; «обмен оформляется» — секунды, тоже виден.
   */
  function expired(ctx: Context, at: Date) {
    const deadline = ctx.cancellation.choiceDeadline
    if (deadline && at < deadline) return false
    if (ctx.row.status === 'EXCHANGING') return false
    if (ctx.row.status === 'EXCHANGED') {
      const target = ctx.items.find((i) => i.performanceId === ctx.row.exchangedTo)
      const startsAt = target?.startsAtSnapshot
      return !startsAt || at >= startsAt
    }
    return true
  }

  /**
   * Страница выбора: null — ссылка недействительна (не раскрываем, есть ли такой заказ);
   * 'EXPIRED' — подпись верна, но срок ссылки вышел: данных заказа не отдаём.
   */
  async function offer(token: string): Promise<ChoiceView | 'EXPIRED' | null> {
    const ctx = await load(token)
    if (!ctx) return null
    return expired(ctx, now()) ? 'EXPIRED' : viewOf(ctx)
  }

  /** Актуальное состояние для ответа на действие; после срока ссылки — без данных заказа. */
  const reload = async (token: string) => {
    const ctx = await load(token)
    return ctx && !expired(ctx, now()) ? viewOf(ctx) : undefined
  }

  /** Отказ ядра продаж — в ошибку для зрителя (честная причина, а не «срок истёк»). */
  async function refusalOf(
    ctx: Context,
    error: Exclude<Awaited<ReturnType<OrderService['exchangeTickets']>>, { ok: true }>['error'],
  ): Promise<ExchangeError> {
    switch (error) {
      case 'UNAVAILABLE':
        return 'SOLD_OUT'
      case 'SEATED':
      case 'IN_PROGRESS':
      case 'NOT_FOUND':
      case 'NOTHING_TO_EXCHANGE':
        return error
      case 'NOT_EXCHANGEABLE': {
        // Либо заказ сменил статус (ручная проверка), либо на этот показ обменять нельзя.
        const order = await commerce.order(ctx.row.orderId)
        return order && exchangeableOrder({ ...ctx, orderStatus: order.status })
          ? 'NOT_EXCHANGEABLE'
          : 'ORDER_LOCKED'
      }
    }
  }

  /** «Обменять на этот показ». Идемпотентно: повтор после успеха — тот же обмен (`duplicate`). */
  async function exchange(token: string, toPerformanceId: string): Promise<ExchangeResult> {
    const ctx = await load(token)
    if (!ctx) return { ok: false, error: 'NOT_FOUND' }
    const c = ctx.cancellation
    const at = now()
    const fail = async (error: ExchangeError): Promise<ExchangeResult> => ({
      ok: false,
      error,
      view: await reload(token),
    })
    switch (ctx.row.status) {
      case 'EXCHANGED':
        return ctx.row.exchangedTo === toPerformanceId
          ? { ok: true, duplicate: true, view: await viewOf(ctx) }
          : fail('IN_PROGRESS')
      case 'EXCHANGING':
        return fail('IN_PROGRESS')
      case 'AWAITING_CHOICE':
        break
      case 'SKIPPED':
        return fail('NOTHING_TO_EXCHANGE')
      default:
        return fail('REFUND_CHOSEN')
    }
    if (c.mode !== 'EXCHANGE' || !c.choiceDeadline || at >= c.choiceDeadline) return fail('CLOSED')
    if (!exchangeableOrder(ctx)) return fail('ORDER_LOCKED')
    const live = liveOf(ctx)
    if (!live.length) return fail('NOTHING_TO_EXCHANGE')
    if (live.some((t) => t.seatId !== null)) return fail('SEATED')
    const data = await shows()
    const option = (await optionsFor(ctx, live, data, at)).find(
      (o) => o.performanceId === toPerformanceId,
    )
    const sale = option ? findPerformance(data, toPerformanceId, at) : null
    if (!option || !sale) return fail('NOT_AVAILABLE')
    await ensureInventory(option.raw)

    // Шаг 1: взять выбор. Проиграл — кто-то уже выбрал (вторая вкладка, срок, админ).
    const claimed = await store.updateOrderIf(
      c.performanceId,
      ctx.row.orderId,
      'AWAITING_CHOICE',
      { status: 'EXCHANGING', exchangedTo: toPerformanceId, choiceAt: at },
      at,
    )
    if (!claimed) {
      const fresh = await load(token)
      if (!fresh) return { ok: false, error: 'NOT_FOUND' }
      if (fresh.row.status === 'EXCHANGED' && fresh.row.exchangedTo === toPerformanceId)
        return { ok: true, duplicate: true, view: await viewOf(fresh) }
      const state = STATE[fresh.row.status]
      return fail(
        state === 'refund'
          ? 'REFUND_CHOSEN'
          : state === 'closed'
            ? 'NOTHING_TO_EXCHANGE'
            : 'IN_PROGRESS',
      )
    }
    const release = () =>
      store.updateOrderIf(
        c.performanceId,
        ctx.row.orderId,
        'EXCHANGING',
        { status: 'AWAITING_CHOICE', exchangedTo: null, choiceAt: null },
        now(),
      )

    // Шаг 2: сам обмен (одна транзакция ядра продаж).
    let result: Awaited<ReturnType<typeof orders.exchangeTickets>>
    try {
      result = await orders.exchangeTickets(
        {
          orderId: ctx.row.orderId,
          fromPerformanceId: c.performanceId,
          to: {
            performanceId: toPerformanceId,
            snapshot: {
              showTitle: sale.show.title,
              showSlug: sale.show.slug,
              startsAt: new Date(sale.startsAt),
              venue: sale.venue ? { title: sale.venue.title, address: sale.venue.address } : null,
              ageLimit: sale.show.ageLimit,
            },
            titles: Object.fromEntries(option.lines.map((l) => [l.ticketTypeId, l.title])),
          },
          actor: 'customer:link',
        },
        at,
      )
    } catch (error) {
      log.warn('cancellation.exchange_failed', {
        performanceId: c.performanceId,
        orderId: ctx.row.orderId,
        error: errorInfo(error),
      })
      // Ошибка не значит, что транзакция откатилась (обрыв связи после фиксации): смотрим на
      // билеты, как worker при разборе зависших. Не смогли посмотреть — строка остаётся в
      // EXCHANGING, её разберёт worker (`EXCHANGING_STALE_MS`).
      const after = await commerce.tickets(ctx.row.orderId).catch(() => null)
      if (!after) throw error
      const fromNow = after.filter((t) => t.performanceId === c.performanceId)
      const done =
        fromNow.some((t) => t.status === 'EXCHANGED') &&
        !fromNow.some((t) => t.status === 'ISSUED') &&
        after.some((t) => t.performanceId === toPerformanceId)
      if (!done) {
        // Обмена не было — вернуть выбор зрителю (повторит или выберет возврат).
        await release().catch(() => false)
        throw error
      }
      log.warn('cancellation.exchange_committed_despite_error', {
        performanceId: c.performanceId,
        orderId: ctx.row.orderId,
      })
      result = {
        ok: true,
        duplicate: false,
        tickets: after.filter((t) => t.performanceId === toPerformanceId),
      }
    }
    if (!result.ok) {
      await release()
      const error = await refusalOf(ctx, result.error)
      log.info('cancellation.exchange_refused', {
        performanceId: c.performanceId,
        orderId: ctx.row.orderId,
        error: result.error,
      })
      return fail(error)
    }

    // Шаг 3: обмен состоялся — возврата по этому заказу не будет.
    await store.updateOrderIf(
      c.performanceId,
      ctx.row.orderId,
      'EXCHANGING',
      { status: 'EXCHANGED', nextAttemptAt: null, lastError: null },
      now(),
    )
    await store.insertAudit({
      id: randomUUID(),
      actor: 'customer:link',
      action: 'performance.cancellation_choice',
      entity: 'order',
      entityId: ctx.row.orderId,
      reason: null,
      result: `EXCHANGE performance=${c.performanceId} to=${toPerformanceId} tickets=${result.tickets.length}`,
      correlationId: null,
      at,
    })
    log.info('cancellation.exchanged', {
      performanceId: c.performanceId,
      to: toPerformanceId,
      tickets: result.tickets.length,
    })
    const view = await reload(token)
    if (!view) throw new Error('exchanged order vanished')
    return { ok: true, duplicate: result.duplicate, view }
  }

  /** «Вернуть деньги»: заказ — в обычный массовый возврат (worker, 100 % и сервисный сбор). */
  async function refund(token: string): Promise<RefundChoiceResult> {
    const ctx = await load(token)
    if (!ctx) return { ok: false, error: 'NOT_FOUND' }
    const result = await cancellations.chooseRefund(ctx.cancellation.performanceId, ctx.row.orderId)
    const view = await reload(token)
    if (!result.ok) return { ok: false, error: result.error, view }
    if (!view) return { ok: false, error: 'NOT_FOUND' }
    return { ok: true, duplicate: result.duplicate, view }
  }

  return { offer, exchange, refund }
}

export type ExchangeService = ReturnType<typeof createExchangeService>
