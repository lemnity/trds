import { PgDialect } from '@payloadcms/db-postgres/drizzle/pg-core'
import type { SQL } from '@payloadcms/db-postgres/drizzle'
import type { Endpoint, PayloadRequest } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { StaffRole, StaffUser } from '../../src/payload/access/roles'
import { MFA_COOKIE, deriveMfaKeys, signMfaCookie } from '../../src/payload/auth/mfa'
import {
  AUDIT_LOG_PAGE_SIZE,
  AUDIT_LOG_ROLES,
  auditLogEndpoints,
  parseAuditLogQuery,
  sqlAuditLogReader,
  type AuditLogQuery,
} from '../../src/payload/endpoints/audit-log'

// Журнал действий в админке: только администратор театра, только чтение, фильтры и страницы.
const SECRET = 'audit-log-test-secret-0123456789abcdefgh'
beforeAll(() => vi.stubEnv('PAYLOAD_SECRET', SECRET))
afterAll(() => vi.unstubAllEnvs())

const staff = (role: StaffRole, id: number): StaffUser => ({
  id,
  email: `${role}${id}@example.com`,
  role,
  collection: 'admin-users',
  _sid: `sid-${id}`,
})

const reqOf = (user: StaffUser | null, search = '') => {
  const headers = new Headers({ host: 'cms.test' })
  if (user)
    headers.set(
      'cookie',
      `${MFA_COOKIE}=${signMfaCookie(
        { userId: String(user.id), sid: user._sid!, expiresAt: new Date(Date.now() + 3600_000) },
        deriveMfaKeys(SECRET).cookie,
      )}`,
    )
  return {
    user,
    headers,
    context: {},
    routeParams: {},
    searchParams: new URLSearchParams(search),
  } as unknown as PayloadRequest
}

const call = async (endpoints: Endpoint[], req: PayloadRequest) => {
  const ep = endpoints.find((e) => e.method === 'get' && e.path === '/cms/audit-log')!
  const res = await ep.handler(req)
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

const ROW = {
  id: 'a1',
  actor: 'admin-users:7',
  action: 'cms.lead.move',
  entity: 'leads_requests',
  entityId: 'l1',
  reason: null,
  result: 'ok',
  at: new Date('2026-12-18T10:00:00Z'),
}

describe('parseAuditLogQuery', () => {
  it('разбирает фильтры; дни — по Екатеринбургу; мусор отбрасывается', () => {
    expect(
      parseAuditLogQuery(
        new URLSearchParams('action=cms.lead&from=2026-12-01&to=2026-12-18&page=3'),
      ),
    ).toEqual({
      action: 'cms.lead',
      from: new Date('2026-11-30T19:00:00Z'),
      to: new Date('2026-12-18T19:00:00Z'),
      page: 3,
    })
    expect(
      parseAuditLogQuery(new URLSearchParams('action=%25;drop&from=вчера&to=2026-13-45&page=-1')),
    ).toEqual({ action: null, from: null, to: null, page: 1 })
  })
})

describe('GET /cms/audit-log', () => {
  const setup = () => {
    const queries: AuditLogQuery[] = []
    const endpoints = auditLogEndpoints({
      reader: () => ({
        list: async (q) => {
          queries.push(q)
          return { items: [ROW], hasMore: true }
        },
        actions: async () => ['cms.lead.move', 'refund.create'],
      }),
      staff: async () => [{ id: '7', label: 'Анна' }],
      audit: async () => {},
    })
    return { endpoints, queries }
  }

  it('только администратор театра', () => {
    expect(AUDIT_LOG_ROLES).toEqual(['admin'])
  })

  it.each(['cashier', 'editor'] as const)('%s получает 403', async (role) => {
    const s = setup()
    expect((await call(s.endpoints, reqOf(staff(role, 1)))).status).toBe(403)
    expect(s.queries).toEqual([])
  })

  it('без входа — 401', async () => {
    expect((await call(setup().endpoints, reqOf(null))).status).toBe(401)
  })

  it('администратор видит записи с именем сотрудника, типы для фильтра и признак следующей страницы', async () => {
    const s = setup()
    const r = await call(s.endpoints, reqOf(staff('admin', 2), 'action=cms.lead&page=2'))
    expect(r.status).toBe(200)
    expect(r.body).toEqual({
      items: [
        {
          id: 'a1',
          actor: 'admin-users:7',
          actorLabel: 'Анна',
          action: 'cms.lead.move',
          entity: 'leads_requests',
          entityId: 'l1',
          reason: null,
          result: 'ok',
          at: '2026-12-18T10:00:00.000Z',
        },
      ],
      page: 2,
      pageSize: AUDIT_LOG_PAGE_SIZE,
      hasMore: true,
      actions: ['cms.lead.move', 'refund.create'],
    })
    expect(s.queries).toEqual([{ action: 'cms.lead', from: null, to: null, page: 2 }])
  })
})

describe('sqlAuditLogReader', () => {
  const dialect = new PgDialect()
  const fake = (rows: Record<string, unknown>[]) => {
    const seen: { sql: string; params: unknown[] }[] = []
    return {
      seen,
      db: {
        execute: async (q: SQL) => {
          seen.push(dialect.sqlToQuery(q))
          return { rows }
        },
      },
    }
  }

  it('фильтр по началу типа действия и датам, новые сверху, страница + 1 запись для hasMore', async () => {
    const rows = Array.from({ length: AUDIT_LOG_PAGE_SIZE + 1 }, (_, i) => ({
      ...ROW,
      id: `a${i}`,
      entity_id: 'l1',
      at: ROW.at.toISOString(),
    }))
    const f = fake(rows)
    const r = await sqlAuditLogReader(f.db).list({
      action: 'cms_lead',
      from: new Date('2026-12-01T00:00:00Z'),
      to: new Date('2026-12-02T00:00:00Z'),
      page: 3,
    })
    expect(r.items).toHaveLength(AUDIT_LOG_PAGE_SIZE)
    expect(r.hasMore).toBe(true)
    expect(r.items[0]).toMatchObject({ id: 'a0', entityId: 'l1', at: ROW.at })
    const q = f.seen[0]!
    expect(q.sql).toContain('from "commerce_audit_log"')
    expect(q.sql).toContain('order by "commerce_audit_log"."at" desc')
    // `_` в шаблоне LIKE экранирован: это не «любой символ».
    expect(q.params).toContain('cms\\_lead%')
    expect(q.params).toContain(AUDIT_LOG_PAGE_SIZE + 1)
    expect(q.params).toContain(2 * AUDIT_LOG_PAGE_SIZE)
  })

  it('без фильтров — без условий', async () => {
    const f = fake([])
    expect(
      await sqlAuditLogReader(f.db).list({ action: null, from: null, to: null, page: 1 }),
    ).toEqual({
      items: [],
      hasMore: false,
    })
    expect(f.seen[0]!.sql).not.toContain('like')
  })
})
