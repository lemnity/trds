import type { Logger } from '@/lib/log'
import { autoEraseOverdue, type DeletionStore } from '@/modules/accounts/deletion'

import type { Job } from '../worker'

export const ACCOUNT_DELETION_AUTO_EVERY_MS = 60 * 60 * 1000

/**
 * Удаление кабинетов, которые сотрудник не удалил до 30-го дня после запроса покупателя
 * (152-ФЗ ст. 21 ч. 5: не позже 30 дней). Начиная с 30-го дня (через 29 суток) раз в час
 * обезличивает их тем же способом, что и кнопка в админке, с записью в журнал действий
 * (`account_deletion.auto_erase`, исполнитель `system:worker`) в той же транзакции.
 * Идемпотентна: удалённые кабинеты повтор не находит. В лог — только число, без почты и id.
 */
export const accountDeletionAutoJob = ({
  store,
  log,
  now = () => new Date(),
  everyMs = ACCOUNT_DELETION_AUTO_EVERY_MS,
}: {
  store: () => Promise<DeletionStore>
  log: Logger
  now?: () => Date
  everyMs?: number
}): Job => ({
  name: 'accounts.deletion_auto_erase',
  everyMs,
  run: async () => {
    const erased = await autoEraseOverdue({ store: await store(), now: now() })
    // Сотрудник не успел в срок — предупреждение, чтобы это заметили.
    if (erased > 0)
      log.warn('accounts.deletion_auto_erased', { job: 'accounts.deletion_auto_erase', erased })
  },
})
