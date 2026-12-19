import { PgDialect } from '@payloadcms/db-postgres/drizzle/pg-core'
import type { SQL } from '@payloadcms/db-postgres/drizzle'
import { describe, expect, it } from 'vitest'

import { accountDeletionAutoJob } from '../../src/jobs/tasks/account-deletion-auto'
import {
  COOKIE_CONSENT_RETENTION_DAYS,
  LEADS_RETENTION_DAYS,
  OUTBOX_RETENTION_DAYS,
  RETENTION_BATCH,
  cookieConsentRetentionJob,
  leadsRetentionJob,
  outboxRetentionJob,
  retentionDays,
} from '../../src/jobs/tasks/retention'
import type { SqlExecutor } from '../../src/jobs/tasks/types'
import { createLogger } from '../../src/lib/log'
import { memoryDeletionStore } from '../../src/modules/accounts/deletion'

// Сроки хранения (152-ФЗ ст. 5 ч. 7): заявки на корпоративы, очередь писем; автоудаление кабинетов.
const NOW = new Date('2026-12-19T12:00:00Z')
const DAY = 24 * 60 * 60_000
const dialect = new PgDialect()

const capture = () => {
  const lines: string[] = []
  const log = createLogger({ level: 'debug', write: (l) => lines.push(l) })
  return { log, lines, records: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) }
}

const fakeDb = (rowCounts: number[]) => {
  const queries: { sql: string; params: unknown[] }[] = []
  const db: SqlExecutor = {
    execute: async (query: SQL) => {
      queries.push(dialect.sqlToQuery(query))
      return { rows: [], rowCount: rowCounts.shift() ?? 0 }
    },
  }
  return { db, queries }
}

describe('сроки хранения из окружения', () => {
  it('по умолчанию: заявки — 365 дней, очередь писем — 90', () => {
    expect(LEADS_RETENTION_DAYS).toBe(365)
    expect(OUTBOX_RETENTION_DAYS).toBe(90)
    expect(retentionDays('LEADS_RETENTION_DAYS', 365, {})).toBe(365)
  })

  it('переменная окружения переопределяет срок; мусор и нули — значение по умолчанию', () => {
    expect(retentionDays('X', 365, { X: '180' })).toBe(180)
    for (const bad of ['', '0', '-5', '1.5', 'abc'])
      expect(retentionDays('X', 365, { X: bad })).toBe(365)
  })
})

describe('leads.retention job', () => {
  it('удаляет заявки, не менявшиеся дольше срока, пачками со SKIP LOCKED', async () => {
    const { db, queries } = fakeDb([RETENTION_BATCH, 3])
    const { log, records, lines } = capture()
    const job = leadsRetentionJob({ db: async () => db, log, now: () => NOW, days: 365 })
    await job.run()

    expect(job.name).toBe('leads.retention')
    expect(queries).toHaveLength(2)
    expect(queries[0]!.sql).toContain('delete from "leads_requests"')
    expect(queries[0]!.sql).toContain('"updated_at" <')
    expect(queries[0]!.sql).toContain('for update skip locked')
    expect(queries[0]!.params).toContain(new Date(NOW.getTime() - 365 * DAY).toISOString())
    expect(records()).toEqual([
      expect.objectContaining({ event: 'leads.retention_deleted', deleted: RETENTION_BATCH + 3 }),
    ])
    // В логе нет контактов — только счётчик.
    expect(lines.join('')).not.toMatch(/@|phone|email/)
  })

  it('молчит, если удалять нечего', async () => {
    const { db } = fakeDb([0])
    const { log, records } = capture()
    await leadsRetentionJob({ db: async () => db, log, now: () => NOW }).run()
    expect(records()).toEqual([])
  })
})

describe('outbox.retention job', () => {
  it('удаляет только отправленные и окончательно упавшие события старше срока', async () => {
    const { db, queries } = fakeDb([2])
    const { log, records } = capture()
    const job = outboxRetentionJob({ db: async () => db, log, now: () => NOW, days: 90 })
    await job.run()

    expect(job.name).toBe('outbox.retention')
    expect(queries[0]!.sql).toContain('delete from "commerce_outbox"')
    expect(queries[0]!.sql).toContain(`"status" in ('done', 'dead')`)
    expect(queries[0]!.sql).toContain('coalesce("commerce_outbox"."processed_at"')
    expect(queries[0]!.params).toContain(new Date(NOW.getTime() - 90 * DAY).toISOString())
    expect(records()).toEqual([
      expect.objectContaining({ event: 'outbox.retention_deleted', deleted: 2 }),
    ])
  })
})

describe('cookie-consents.retention job', () => {
  it('по умолчанию держит журнал решений по cookie три года, затем удаляет пачками', async () => {
    expect(COOKIE_CONSENT_RETENTION_DAYS).toBe(1096)
    const { db, queries } = fakeDb([RETENTION_BATCH, 1])
    const { log, records } = capture()
    const job = cookieConsentRetentionJob({ db: async () => db, log, now: () => NOW })
    await job.run()

    expect(job.name).toBe('cookie-consents.retention')
    expect(queries).toHaveLength(2)
    expect(queries[0]!.sql).toContain('delete from "accounts_cookie_consents"')
    expect(queries[0]!.sql).toContain('"decided_at" <')
    expect(queries[0]!.sql).toContain('for update skip locked')
    expect(queries[0]!.params).toContain(new Date(NOW.getTime() - 1096 * DAY).toISOString())
    expect(records()).toEqual([
      expect.objectContaining({ event: 'cookie_consents.retention_deleted', deleted: 501 }),
    ])
  })
})

describe('accounts.deletion_auto_erase job', () => {
  it('на 30-й день удаляет кабинет и предупреждает в логе без ПД', async () => {
    const store = memoryDeletionStore([
      { id: 'c1', email: 'anna@example.ru', name: 'Анна', hasPassword: true, identities: 1 },
      { id: 'c2', email: 'boris@example.ru', name: null, hasPassword: false, identities: 0 },
    ])
    await store.markRequested('c1', new Date(NOW.getTime() - 29 * DAY - 1))
    await store.markRequested('c2', new Date(NOW.getTime() - 20 * DAY))
    const { log, records, lines } = capture()
    const job = accountDeletionAutoJob({ store: async () => store, log, now: () => NOW })
    await job.run()
    await job.run()

    expect(job.name).toBe('accounts.deletion_auto_erase')
    expect(store.dump().map((c) => c.email)).toEqual([
      'deleted-c1@deleted.invalid',
      'boris@example.ru',
    ])
    expect(store.audits()).toHaveLength(1)
    expect(records()).toEqual([
      expect.objectContaining({ event: 'accounts.deletion_auto_erased', erased: 1 }),
    ])
    expect(lines.join('')).not.toContain('anna@')
  })
})
