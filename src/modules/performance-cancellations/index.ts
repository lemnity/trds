import config from '@payload-config'
import type { NodePgDatabase } from '@payloadcms/db-postgres/drizzle/node-postgres'
import { getPayload } from 'payload'

import { log } from '@/lib/log'
import { getCommerceStore, isMemoryCommerce } from '@/modules/inventory'
import type { MemoryCommerceStore } from '@/modules/inventory/memoryStore'
import { getRefunds } from '@/modules/refunds'

import { pgCancellationStore } from './pgStore'
import { createCancellationService, type CancellationService } from './service'
import { memoryCancellationStore } from './store'

export { cancellationNotificationHandlers } from './notifications'
export { pgCancellationStore } from './pgStore'
export {
  CANCELLATION_EVENT_KIND,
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

let service: Promise<CancellationService> | undefined

/**
 * Отмены показов на соединении Payload (админка). Массовый возврат идёт в worker
 * (`src/jobs/tasks/performance-cancellations.ts`); здесь — предпросмотр, запуск и прогресс.
 * Dev без базы (ACCOUNTS_STORE=memory) — память поверх ядра продаж в памяти.
 */
export function getPerformanceCancellations() {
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
    return createCancellationService({
      store,
      refunds,
      log: log.child({ module: 'performance-cancellations' }),
    })
  })()
  service.catch(() => {
    service = undefined
  })
  return service
}
