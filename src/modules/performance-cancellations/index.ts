import config from '@payload-config'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'
import { getPayload } from 'payload'

import { log } from '@/lib/log'
import {
  capacityFromPerformance,
  getCommerceStore,
  getInventory,
  isMemoryCommerce,
} from '@/modules/inventory'
import type { MemoryCommerceStore } from '@/modules/inventory/memoryStore'
import { getRefunds } from '@/modules/refunds'

import { createExchangeService, type ExchangeService } from './exchange'
import { pgCancellationStore } from './pgStore'
import { createCancellationService, type CancellationService } from './service'
import { memoryCancellationStore, type CancellationStore } from './store'
import { choiceSecretFrom } from './token'

export { cancellationNotificationHandlers } from './notifications'
export { pgCancellationStore } from './pgStore'
export {
  createExchangeService,
  type ChoiceState,
  type ChoiceView,
  type ExchangeError,
  type ExchangeOption,
  type ExchangeResult,
  type ExchangeService,
  type RefundChoiceResult,
} from './exchange'
export {
  CHOICE_TOKEN_FORMAT,
  choiceSecretFrom,
  signChoiceToken,
  verifyChoiceToken,
  type ChoiceTarget,
} from './token'
export {
  CANCELLATION_EVENT_KIND,
  CHOICE_OFFER_EVENT_KIND,
  CHOICE_REMINDER_EVENT_KIND,
  DEFAULT_CHOICE_DAYS,
  EXCHANGING_STALE_MS,
  MAX_CHOICE_DAYS,
  MIN_CHOICE_DAYS,
  REMINDER_BEFORE_MS,
  choiceOpen,
  IN_PROGRESS_WAIT_MS,
  LATE_PAYMENT_WINDOW_MS,
  MAX_ORDER_ATTEMPTS,
  cancellationClientKey,
  createCancellationService,
  orderRetryDelayMs,
  refundKey,
  type CancelInput,
  type CancelResult,
  type CancellationOrderView,
  type CancellationPreview,
  type CancellationService,
  type CancellationStaff,
  type CancellationView,
} from './service'
export {
  memoryCancellationStore,
  type CancellationMode,
  type CancellationOrderRow,
  type CancellationOrderStatus,
  type CancellationRow,
  type CancellationStatus,
  type CancellationStore,
  type PerformanceTicket,
} from './store'

const memory = globalThis as typeof globalThis & {
  __turdusCancellations?: ReturnType<typeof memoryCancellationStore>
}

let service: Promise<{ cancellations: CancellationService; store: CancellationStore }> | undefined

const build = () => {
  service ??= (async () => {
    const [commerce, refunds] = await Promise.all([getCommerceStore(), getRefunds()])
    const store = isMemoryCommerce()
      ? (memory.__turdusCancellations ??= memoryCancellationStore(
          commerce as unknown as MemoryCommerceStore,
        ))
      : pgCancellationStore(
          (await getPayload({ config })).db.drizzle as unknown as NodePgDatabase<
            Record<string, never>
          >,
        )
    return {
      store,
      cancellations: createCancellationService({
        store,
        refunds,
        log: log.child({ module: 'performance-cancellations' }),
      }),
    }
  })()
  service.catch(() => {
    service = undefined
  })
  return service
}

/**
 * Отмены показов на соединении Payload (админка). Массовый возврат идёт в worker
 * (`src/jobs/tasks/performance-cancellations.ts`); здесь — предпросмотр, запуск и прогресс.
 * Dev без базы (ACCOUNTS_STORE=memory) — память поверх ядра продаж в памяти.
 */
export async function getPerformanceCancellations() {
  return (await build()).cancellations
}

/** Секрет ссылок выбора — из PAYLOAD_SECRET отдельной меткой (в памяти без секрета — 'dev'). */
const choiceSecret = () => {
  const base = process.env.PAYLOAD_SECRET || (isMemoryCommerce() ? 'dev' : '')
  if (!base) throw new Error('PAYLOAD_SECRET is not set')
  return choiceSecretFrom(base)
}

let exchange: Promise<ExchangeService> | undefined

/** Страница выбора зрителя «обмен или возврат» (ссылка из письма об отмене показа). */
export function getCancellationExchange() {
  exchange ??= (async () => {
    const [{ store, cancellations }, commerce, inventory, orders, siteData] = await Promise.all([
      build(),
      getCommerceStore(),
      getInventory(),
      // Динамически: заказы и данные сайта тянут Payload/CMS — только для страницы выбора.
      import('@/modules/orders').then((m) => m.getOrders()),
      import('@/modules/site-data'),
    ])
    const exchangeLog = log.child({ module: 'performance-cancellations.exchange' })
    return createExchangeService({
      store,
      cancellations,
      commerce,
      orders,
      ensureInventory: async (performance) => {
        // Как перед первым оформлением: строк остатка нет — создать из данных показа. Вместимость
        // уже созданных строк меняет только CMS (хук публикации показа).
        const known = new Set((await commerce.inventory(performance.id)).map((r) => r.ticketTypeId))
        if (performance.ticketTypes.every((t) => known.has(t.id))) return
        const synced = await inventory.syncCapacity(capacityFromPerformance(performance))
        if (!synced.ok)
          exchangeLog.warn('cancellation.exchange_capacity_conflict', {
            performanceId: performance.id,
          })
      },
      shows: () => siteData.loadShowsData(),
      secret: choiceSecret(),
      log: exchangeLog,
    })
  })()
  exchange.catch(() => {
    exchange = undefined
  })
  return exchange
}
