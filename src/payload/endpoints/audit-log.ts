import { sql, type SQL } from '@payloadcms/db-postgres/drizzle'
import type { Endpoint, PayloadRequest } from 'payload'

import { commerceAuditLog } from '@/db/schema/commerce'

import { ADMIN_USERS_SLUG, type StaffRole, type StaffUser } from '../access/roles'
import { writeCmsAudit, type CmsAuditWriter } from '../audit'
import { json, roleGuard } from './http'

/**
 * Журнал действий в админке: /api/cms/audit-log — последние записи `commerce_audit_log` (действия
 * сотрудников, возвраты, автоудаление кабинетов и т. п.). Только чтение и только администратор
 * театра с пройденной MFA. Фильтры — начало типа действия (`cms.lead` → `cms.lead.*`) и дни
 * по Екатеринбургу; страницы по 50 записей, новые сверху. В журнале нет почты и секретов —
 * только id; имя показывается лишь для сотрудников.
 */

export const AUDIT_LOG_ROLES: readonly StaffRole[] = ['admin']
export const AUDIT_LOG_PAGE_SIZE = 50
const MAX_PAGE = 1000
/** Типы действий для подсказки фильтра — за последние 90 дней (индекс по `at`). */
const ACTIONS_WINDOW_DAYS = 90

export type AuditLogQuery = {
  action: string | null
  from: Date | null
  to: Date | null
  page: number
}

export type AuditLogRow = {
  id: string
  actor: string
  action: string
  entity: string
  entityId: string
  reason: string | null
  result: string
  at: Date
}

export type AuditLogReader = {
  list: (q: AuditLogQuery) => Promise<{ items: AuditLogRow[]; hasMore: boolean }>
  actions: (since: Date) => Promise<string[]>
}

type SqlExecutor = { execute: (query: SQL) => Promise<{ rows: Record<string, unknown>[] }> }

const ACTION = /^[A-Za-z0-9_.-]{1,100}$/
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 24 * 60 * 60 * 1000

/** Начало дня по Екатеринбургу (UTC+5, без перехода на летнее время). */
const startOfDay = (raw: string | null) => {
  const m = raw ? DAY.exec(raw) : null
  if (!m) return null
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00+05:00`)
  if (Number.isNaN(d.getTime())) return null
  // 2026-02-31 Date «переносит» на март — такой день не принимаем.
  return new Date(d.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10) === raw ? d : null
}

export const parseAuditLogQuery = (q: URLSearchParams | undefined): AuditLogQuery => {
  const action = q?.get('action')?.trim() ?? ''
  const to = startOfDay(q?.get('to') ?? null)
  const page = Number(q?.get('page') ?? '1')
  return {
    action: ACTION.test(action) ? action : null,
    from: startOfDay(q?.get('from') ?? null),
    // «По» включительно — до начала следующего дня.
    to: to ? new Date(to.getTime() + DAY_MS) : null,
    page: Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1,
  }
}

const likePrefix = (s: string) => `${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

const toDate = (v: unknown) => (v instanceof Date ? v : new Date(String(v)))

/** Чтение журнала через drizzle (`execute`) — тот же SQL в тестах проверяется без базы. */
export const sqlAuditLogReader = (db: SqlExecutor): AuditLogReader => ({
  async list({ action, from, to, page }) {
    const t = commerceAuditLog
    const where: SQL[] = []
    if (action) where.push(sql`${t.action} like ${likePrefix(action)}`)
    if (from) where.push(sql`${t.at} >= ${from.toISOString()}::timestamptz`)
    if (to) where.push(sql`${t.at} < ${to.toISOString()}::timestamptz`)
    const result = await db.execute(sql`
      select ${t.id} as id, ${t.actor} as actor, ${t.action} as action, ${t.entity} as entity,
        ${t.entityId} as entity_id, ${t.reason} as reason, ${t.result} as result, ${t.at} as at
      from ${t}
      ${where.length ? sql`where ${sql.join(where, sql` and `)}` : sql``}
      order by ${t.at} desc, ${t.id} desc
      limit ${AUDIT_LOG_PAGE_SIZE + 1} offset ${(page - 1) * AUDIT_LOG_PAGE_SIZE}`)
    const items = result.rows.slice(0, AUDIT_LOG_PAGE_SIZE).map((r) => ({
      id: String(r.id),
      actor: String(r.actor),
      action: String(r.action),
      entity: String(r.entity),
      entityId: String(r.entity_id),
      reason: r.reason == null ? null : String(r.reason),
      result: String(r.result),
      at: toDate(r.at),
    }))
    return { items, hasMore: result.rows.length > AUDIT_LOG_PAGE_SIZE }
  },
  async actions(since) {
    const t = commerceAuditLog
    const result = await db.execute(sql`
      select distinct ${t.action} as action from ${t}
      where ${t.at} >= ${since.toISOString()}::timestamptz
      order by 1 limit 300`)
    return result.rows.map((r) => String(r.action))
  },
})

export type StaffLabel = { id: string; label: string }

export type AuditLogDeps = {
  reader: (req: PayloadRequest) => AuditLogReader
  staff: (req: PayloadRequest) => Promise<StaffLabel[]>
  audit: CmsAuditWriter
  now: () => Date
}

const defaultDeps: AuditLogDeps = {
  reader: (req) => sqlAuditLogReader(req.payload.db.drizzle as unknown as SqlExecutor),
  // Имена сотрудников вместо id (данные сотрудников, не покупателей).
  staff: async (req) => {
    const { docs } = await req.payload.find({
      collection: ADMIN_USERS_SLUG,
      depth: 0,
      limit: 500,
      pagination: false,
      overrideAccess: true,
      req,
    })
    return (docs as (StaffUser & { name?: string | null })[]).map((u) => ({
      id: String(u.id),
      label: u.name?.trim() || u.email || `#${u.id}`,
    }))
  },
  audit: writeCmsAudit,
  now: () => new Date(),
}

/** `admin-users:7`, `staff:7` — сотрудник; остальное (`system`, `worker`, `customer:…`) — как есть. */
const STAFF_ACTOR = /^(?:admin-users|staff):(.+)$/

export function auditLogEndpoints(overrides: Partial<AuditLogDeps> = {}): Endpoint[] {
  const { reader, staff, audit, now } = { ...defaultDeps, ...overrides }
  return [
    {
      path: '/cms/audit-log',
      method: 'get',
      handler: roleGuard({
        method: 'get',
        roles: AUDIT_LOG_ROLES,
        action: 'cms.audit_log.list',
        entity: 'commerce_audit_log',
        audit,
      })(async (req) => {
        const query = parseAuditLogQuery(req.searchParams)
        const r = reader(req)
        const [page, actions, people] = await Promise.all([
          r.list(query),
          r.actions(new Date(now().getTime() - ACTIONS_WINDOW_DAYS * DAY_MS)),
          staff(req),
        ])
        const names = new Map(people.map((p) => [p.id, p.label]))
        return json({
          items: page.items.map((row) => {
            const staffId = STAFF_ACTOR.exec(row.actor)?.[1]
            return {
              ...row,
              actorLabel: (staffId && names.get(staffId)) || null,
              at: row.at.toISOString(),
            }
          }),
          page: query.page,
          pageSize: AUDIT_LOG_PAGE_SIZE,
          hasMore: page.hasMore,
          actions,
        })
      }),
    },
  ]
}
