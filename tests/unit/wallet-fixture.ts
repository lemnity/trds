import { randomUUID } from 'node:crypto'

import { bonusExpiresAt } from '../../src/modules/loyalty'
import type { WalletStore } from '../../src/modules/wallet/service'

/**
 * Начислить покупателю бонусы лотом `manual` (как корректировка сотрудника). Раньше тесты
 * пополняли бонусы активацией сертификата; теперь сертификат — отдельный счёт (пункт 13 аудита).
 */
export async function grantBonuses(
  store: WalletStore,
  customerId: string,
  kopecks: number,
  at: Date,
) {
  const inserted = await store.transaction((tx) =>
    tx.insertEntry({
      id: randomUUID(),
      customerId,
      kind: 'manual',
      amountKopecks: kopecks,
      lotRemainingKopecks: kopecks,
      expiresAt: bonusExpiresAt(at),
      sourceRef: 'test',
      idempotencyKey: `manual:test:${randomUUID()}`,
      relatedEntryId: null,
      createdAt: at,
    }),
  )
  if (!inserted) throw new Error('bonus grant failed')
}
