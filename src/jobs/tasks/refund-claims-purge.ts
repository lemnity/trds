import type { Logger } from '@/lib/log'
import type { ClaimFileStorage } from '@/modules/refund-claims/files'
import { purgeClaimDocuments } from '@/modules/refund-claims/service'
import type { ClaimStore } from '@/modules/refund-claims/store'

import type { Job } from '../worker'

export const REFUND_CLAIMS_PURGE_EVERY_MS = 6 * 60 * 60 * 1000

/**
 * Удаление документов к заявкам на возврат (больничные, свидетельства — сведения о здоровье,
 * 152-ФЗ ст. 10) через `DOCUMENT_RETENTION_MS` после решения или отмены заявки. Идемпотентна:
 * повтор удаляет оставшееся или ничего. Раз в шесть часов — срок в днях, точнее не нужно.
 */
export const refundClaimsPurgeJob = ({
  claims,
  files,
  log,
  now = () => new Date(),
  everyMs = REFUND_CLAIMS_PURGE_EVERY_MS,
}: {
  claims: () => Promise<Pick<ClaimStore, 'closedClaimFilesBefore' | 'deleteFile'>>
  files: () => Pick<ClaimFileStorage, 'remove'>
  log: Logger
  now?: () => Date
  everyMs?: number
}): Job => ({
  name: 'refund_claims.purge_documents',
  everyMs,
  run: async () => {
    await purgeClaimDocuments({ claims: await claims(), files: files(), log, now: now() })
  },
})
