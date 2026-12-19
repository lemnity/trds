import { CONSENT_DOCUMENTS, type ConsentDocument } from '@/modules/consent'

/**
 * Откуда дано согласие — для журнала (доказательство по 152-ФЗ ст. 9 ч. 3). `subjectRef` — к
 * какому объекту оно относится, без персональных данных: для сведений о здоровье — номер заявки
 * на возврат (`refund-claim:ВЗ-…`), чтобы согласие было связано с конкретной целью.
 */
export type ConsentMeta = {
  ip?: string | null
  userAgent?: string | null
  subjectRef?: string | null
}

/** Строка журнала согласий (`accounts_consents`): документ, версия, контекст, время, объект. */
export const consentEntry = ({
  id,
  email,
  context,
  document = 'personal-data',
  meta = {},
  at,
}: {
  id: string
  email: string
  context: string
  document?: ConsentDocument
  meta?: ConsentMeta
  at: Date
}) => ({
  id,
  email: email.trim().toLowerCase(),
  document,
  version: CONSENT_DOCUMENTS[document].version,
  context,
  givenAt: at,
  ip: meta.ip ?? null,
  userAgent: meta.userAgent?.slice(0, 300) ?? null,
  subjectRef: meta.subjectRef?.slice(0, 100) ?? null,
})
