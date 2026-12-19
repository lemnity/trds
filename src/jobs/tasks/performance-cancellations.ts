import type { Logger } from '@/lib/log'
import { pgCancellationStore } from '@/modules/performance-cancellations/pgStore'
import {
  createCancellationService,
  type CancellationService,
} from '@/modules/performance-cancellations/service'
import type { RefundService } from '@/modules/refunds/service'

import type { Job } from '../worker'

/** Раз в минуту (не чаще такта worker): массовый возврат не ждёт часами. */
export const PERFORMANCE_CANCELLATIONS_EVERY_MS = 60_000

/**
 * Массовый возврат по отменённым показам (ст. 52.1 Закона о культуре): по каждому заказу —
 * возврат 100 % номинала и сбора через сервис возвратов (тот же банк и ключи идемпотентности),
 * письмо зрителю — в outbox. Идемпотентно: ключ возврата детерминирован (показ, заказ, раунд),
 * повтор такта и второй worker деньги дважды не вернут; сбой одного заказа не мешает остальным.
 * Повторы в банке и компенсация бонусов — `refunds.reconcile`.
 */
export const performanceCancellationsJob = ({
  cancellations,
  log,
  everyMs = PERFORMANCE_CANCELLATIONS_EVERY_MS,
}: {
  cancellations: () => Promise<Pick<CancellationService, 'run'>>
  log: Logger
  everyMs?: number
}): Job => ({
  name: 'performances.cancellation',
  everyMs,
  run: async () => {
    const stats = await (await cancellations()).run()
    if (stats.refunded || stats.skipped || stats.errors || stats.notified)
      log.info('performances.cancellation_run', { job: 'performances.cancellation', ...stats })
  },
})

/** Сервис отмен для worker — на соединении worker, без Payload; возвраты — общий сервис worker. */
export const workerCancellations = ({
  db,
  refunds,
  log,
}: {
  db: unknown
  refunds: () => Promise<RefundService>
  log: Logger
}) => {
  let service: CancellationService | undefined
  return async () =>
    (service ??= createCancellationService({
      store: pgCancellationStore(db as Parameters<typeof pgCancellationStore>[0]),
      refunds: await refunds(),
      log: log.child({ module: 'performance-cancellations' }),
    }))
}
