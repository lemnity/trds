import { sql } from '@payloadcms/db-postgres/drizzle'

import { cookieConsents } from '@/db/schema/accounts'
import { commerceOutbox } from '@/db/schema/commerce'
import { leadRequests } from '@/db/schema/leads'
import type { Logger } from '@/lib/log'

import type { Job } from '../worker'
import type { SqlExecutor } from './types'

/**
 * Сроки хранения (152-ФЗ ст. 5 ч. 7: персональные данные хранятся не дольше, чем нужно для цели).
 * Значения — по умолчанию; переопределяются переменными окружения worker (целое число дней ≥ 1):
 * - заявки на корпоративы (`leads_requests`) — через `LEADS_RETENTION_DAYS` (365) после последнего
 *   изменения; история статусов удаляется каскадом, журнал согласий (без ПД) остаётся;
 * - очередь писем (`commerce_outbox`) — отправленные (`done`) и окончательно упавшие (`dead`)
 *   события через `OUTBOX_RETENTION_DAYS` (90) после отправки/последней попытки: в событиях писем
 *   есть почта и имя получателя. Ждущие отправки (`pending`, `processing`) не трогаются;
 * - журнал решений по cookie (`accounts_cookie_consents`: IP и браузер) — через
 *   `COOKIE_CONSENT_RETENTION_DAYS` (1096, три года) после решения: доказательство согласия
 *   (152-ФЗ ст. 9 ч. 3) держим срок исковой давности (ГК ст. 196), дальше оно не нужно.
 * Платёжные события (`commerce_payment_events`) не удаляются: это учётные данные (сверка с банком,
 * бухгалтерия); карточных данных в них нет — только уведомление банка.
 */
export const LEADS_RETENTION_DAYS = 365
export const OUTBOX_RETENTION_DAYS = 90
// Три года с запасом на високосный: 3 × 365 + 1.
export const COOKIE_CONSENT_RETENTION_DAYS = 1096

export const RETENTION_EVERY_MS = 6 * 60 * 60 * 1000
// Удаляем пачками: короткие транзакции, без долгих блокировок.
export const RETENTION_BATCH = 500

const DAY_MS = 24 * 60 * 60 * 1000

/** Срок из окружения: целое число дней ≥ 1, иначе — значение по умолчанию. */
export const retentionDays = (
  name: string,
  fallback: number,
  source: Record<string, string | undefined> = process.env,
) => {
  const raw = source[name]?.trim()
  if (!raw || !/^\d+$/.test(raw)) return fallback
  const days = Number(raw)
  return Number.isSafeInteger(days) && days >= 1 ? days : fallback
}

const removeBatches = async (db: SqlExecutor, query: () => ReturnType<typeof sql>) => {
  let total = 0
  for (;;) {
    const result = await db.execute(query())
    const count = result.rowCount ?? result.rows.length
    total += count
    if (count < RETENTION_BATCH) return total
  }
}

type RetentionDeps = {
  db: () => Promise<SqlExecutor>
  log: Logger
  now?: () => Date
  days?: number
  everyMs?: number
}

/** Заявки на корпоративы старше срока. Идемпотентна, безопасна при нескольких worker. */
export const leadsRetentionJob = ({
  db,
  log,
  now = () => new Date(),
  days = retentionDays('LEADS_RETENTION_DAYS', LEADS_RETENTION_DAYS),
  everyMs = RETENTION_EVERY_MS,
}: RetentionDeps): Job => ({
  name: 'leads.retention',
  everyMs,
  run: async () => {
    const before = new Date(now().getTime() - days * DAY_MS).toISOString()
    const deleted = await removeBatches(
      await db(),
      () => sql`with doomed as (
        select ${leadRequests.id} as id from ${leadRequests}
        where ${leadRequests.updatedAt} < ${before}::timestamptz
        limit ${RETENTION_BATCH} for update skip locked
      )
      delete from ${leadRequests} where ${leadRequests.id} in (select id from doomed)`,
    )
    if (deleted > 0)
      log.info('leads.retention_deleted', { job: 'leads.retention', deleted, retentionDays: days })
  },
})

/** Отправленные и окончательно упавшие события outbox старше срока. */
export const outboxRetentionJob = ({
  db,
  log,
  now = () => new Date(),
  days = retentionDays('OUTBOX_RETENTION_DAYS', OUTBOX_RETENTION_DAYS),
  everyMs = RETENTION_EVERY_MS,
}: RetentionDeps): Job => ({
  name: 'outbox.retention',
  everyMs,
  run: async () => {
    const before = new Date(now().getTime() - days * DAY_MS).toISOString()
    // У `dead` processed_at пуст (его видит outbox.monitor) — время последней попытки в next_attempt_at.
    const deleted = await removeBatches(
      await db(),
      () => sql`with doomed as (
        select ${commerceOutbox.id} as id from ${commerceOutbox}
        where ${commerceOutbox.status} in ('done', 'dead')
          and coalesce(${commerceOutbox.processedAt}, ${commerceOutbox.nextAttemptAt}) < ${before}::timestamptz
        limit ${RETENTION_BATCH} for update skip locked
      )
      delete from ${commerceOutbox} where ${commerceOutbox.id} in (select id from doomed)`,
    )
    if (deleted > 0)
      log.info('outbox.retention_deleted', {
        job: 'outbox.retention',
        deleted,
        retentionDays: days,
      })
  },
})

/** Записи журнала решений по cookie старше срока (три года по умолчанию). */
export const cookieConsentRetentionJob = ({
  db,
  log,
  now = () => new Date(),
  days = retentionDays('COOKIE_CONSENT_RETENTION_DAYS', COOKIE_CONSENT_RETENTION_DAYS),
  everyMs = RETENTION_EVERY_MS,
}: RetentionDeps): Job => ({
  name: 'cookie-consents.retention',
  everyMs,
  run: async () => {
    const before = new Date(now().getTime() - days * DAY_MS).toISOString()
    const deleted = await removeBatches(
      await db(),
      () => sql`with doomed as (
        select ${cookieConsents.id} as id from ${cookieConsents}
        where ${cookieConsents.decidedAt} < ${before}::timestamptz
        limit ${RETENTION_BATCH} for update skip locked
      )
      delete from ${cookieConsents} where ${cookieConsents.id} in (select id from doomed)`,
    )
    if (deleted > 0)
      log.info('cookie_consents.retention_deleted', {
        job: 'cookie-consents.retention',
        deleted,
        retentionDays: days,
      })
  },
})
