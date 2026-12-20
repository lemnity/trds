import type { Endpoint, PayloadRequest } from 'payload'

import {
  DEFAULT_CHOICE_DAYS,
  MAX_CHOICE_DAYS,
  MIN_CHOICE_DAYS,
  type CancellationPreview,
  type CancellationService,
  type CancellationView,
} from '@/modules/performance-cancellations/service'

import { hasRole, type StaffRole } from '../access/roles'
import { writeCmsAudit, type CmsAuditWriter } from '../audit'
import {
  writePerformanceCancellation,
  type PerformanceCancellationFields,
} from '../hooks/performanceCancellation'
import { PERFORMANCES_SLUG } from '../hooks/inventorySync'
import { correlationOf, json, readBody, roleGuard, routeParam } from './http'

/**
 * REST отмены показа в админке: /api/cms/performances/:id/cancellation…
 *
 * - GET — сколько заказов и денег вернётся при отмене сейчас и прогресс уже запущенной отмены
 *   (кассир видит прогресс, отменяет только администратор театра);
 * - POST …/cancel — «Отменить показ»: режим `refund` (сразу вернуть деньги всем) или `exchange`
 *   (предложить обмен, срок выбора `choiceDays` — 1–30 дней, по умолчанию 14); подтверждение с
 *   числом заказов и суммой (если за время раздумий продали ещё — 409 и новые цифры), показ
 *   снимается с продажи (поле «Отмена показа» в CMS), заказы — в очередь worker (возврат или
 *   ожидание выбора) — HTTP-запрос деньги не двигает;
 * - POST …/cancellation/retry — повторить заказы с ошибкой;
 * - POST …/cancellation/refund-undecided — «Вернуть сейчас всем, кто не выбрал» (режим обмена).
 *
 * Каждое действие и отказ по роли — в журнале действий (кто отменил, причина, итог).
 */

export const CANCELLATION_READ_ROLES: readonly StaffRole[] = ['admin', 'cashier']
export const CANCELLATION_ROLES: readonly StaffRole[] = ['admin']

/** Что эндпоинту нужно от документа показа. */
export type PerformanceDoc = {
  id: number | string
  code: string | null
  title: string | null
  startsAt: string
  showTitle: string | null
  venueTitle: string | null
  cancellation: Partial<PerformanceCancellationFields> | null
}

export type PerformanceCancellationDeps = {
  cancellations: () => Promise<CancellationService>
  performance: (req: PayloadRequest, id: string) => Promise<PerformanceDoc | null>
  markCancelled: (
    req: PayloadRequest,
    id: number | string,
    fields: PerformanceCancellationFields,
  ) => Promise<void>
  audit: CmsAuditWriter
  now: () => Date
}

const titleOf = (v: unknown) =>
  v && typeof v === 'object' && typeof (v as { title?: unknown }).title === 'string'
    ? (v as { title: string }).title
    : null

const defaultDeps: PerformanceCancellationDeps = {
  // Динамический импорт: модуль подтягивает конфигурацию Payload (цикл с payload.config).
  cancellations: async () =>
    (await import('@/modules/performance-cancellations')).getPerformanceCancellations(),
  performance: async (req, id) => {
    try {
      const doc = (await req.payload.findByID({
        collection: PERFORMANCES_SLUG,
        id,
        depth: 1,
        draft: false,
        overrideAccess: true,
        req,
      })) as unknown as Record<string, unknown>
      return {
        id: doc.id as number,
        code: (doc.code as string | null) ?? null,
        title: (doc.title as string | null) ?? null,
        startsAt: doc.startsAt as string,
        showTitle: titleOf(doc.show),
        venueTitle: titleOf(doc.venue),
        cancellation: (doc.cancellation as PerformanceDoc['cancellation']) ?? null,
      }
    } catch {
      return null
    }
  },
  markCancelled: (req, id, fields) => writePerformanceCancellation(req.payload, id, fields, req),
  audit: writeCmsAudit,
  now: () => new Date(),
}

const ENTITY = 'performances'
const ID = /^\d{1,12}$/

const previewView = (p: CancellationPreview) => p

const progressView = (v: CancellationView | null) =>
  v && {
    ...v,
    startsAt: v.startsAt.toISOString(),
    createdAt: v.createdAt.toISOString(),
    finishedAt: v.finishedAt?.toISOString() ?? null,
    choiceDeadline: v.choiceDeadline?.toISOString() ?? null,
    orders: v.orders.map((o) => ({
      ...o,
      choiceAt: o.choiceAt?.toISOString() ?? null,
      updatedAt: o.updatedAt.toISOString(),
    })),
  }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const int = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? v : null)

export function performanceCancellationEndpoints(
  overrides: Partial<PerformanceCancellationDeps> = {},
): Endpoint[] {
  const { cancellations, performance, markCancelled, audit, now } = {
    ...defaultDeps,
    ...overrides,
  }
  const guard = (method: Endpoint['method'], action: string, roles = CANCELLATION_ROLES) =>
    roleGuard({ method, roles, action, entity: ENTITY, audit })

  /** Документ показа по id из адреса; код показа обязателен (на него ссылаются билеты). */
  const load = async (req: PayloadRequest) => {
    const id = routeParam(req, 'id')
    if (!ID.test(id)) return { error: json({ error: 'invalid' }, 400) }
    const doc = await performance(req, id)
    if (!doc || !doc.code) return { error: json({ error: 'not_found' }, 404) }
    return { doc: doc as PerformanceDoc & { code: string } }
  }

  return [
    {
      path: '/cms/performances/:id/cancellation',
      method: 'get',
      handler: guard(
        'get',
        'cms.performance.cancellation',
        CANCELLATION_READ_ROLES,
      )(async (req) => {
        const found = await load(req)
        if (found.error) return found.error
        const { doc } = found
        const service = await cancellations()
        const [preview, progress] = await Promise.all([
          service.preview(doc.code),
          service.view(doc.code),
        ])
        return json({
          performance: {
            id: doc.id,
            code: doc.code,
            title: doc.title,
            startsAt: doc.startsAt,
            started: Date.parse(doc.startsAt) <= now().getTime(),
            cancelled: doc.cancellation?.status === 'cancelled',
          },
          preview: previewView(preview),
          progress: progressView(progress),
          canCancel: hasRole(req, CANCELLATION_ROLES),
        })
      }),
    },
    {
      path: '/cms/performances/:id/cancel',
      method: 'post',
      handler: guard(
        'post',
        'cms.performance.cancel',
      )(async (req, staff) => {
        const found = await load(req)
        if (found.error) return found.error
        const { doc } = found
        const body = await readBody(req)
        const reason = text(body.reason, 1000)
        const publicNote = text(body.publicNote, 5000) || null
        const mode =
          body.mode === 'exchange'
            ? 'EXCHANGE'
            : body.mode === undefined || body.mode === 'refund'
              ? 'REFUND'
              : null
        if (!mode)
          return json({ error: 'invalid', fields: { mode: 'Режим: refund или exchange' } }, 400)
        const choiceDays =
          body.choiceDays === undefined ? DEFAULT_CHOICE_DAYS : int(body.choiceDays)
        if (
          mode === 'EXCHANGE' &&
          (choiceDays === null || choiceDays < MIN_CHOICE_DAYS || choiceDays > MAX_CHOICE_DAYS)
        )
          return json(
            {
              error: 'invalid_choice_days',
              fields: {
                choiceDays: `Срок выбора — от ${MIN_CHOICE_DAYS} до ${MAX_CHOICE_DAYS} дней`,
              },
            },
            400,
          )
        if (reason.length < 3 || reason.length > 300)
          return json(
            { error: 'reason_required', fields: { reason: 'Причина — от 3 до 300 символов' } },
            400,
          )
        if (publicNote && publicNote.length > 2000)
          return json(
            { error: 'invalid', fields: { publicNote: 'Текст для зрителей — до 2000 символов' } },
            400,
          )
        const at = now()
        if (Date.parse(doc.startsAt) <= at.getTime()) return json({ error: 'already_started' }, 409)
        const service = await cancellations()
        const existing = await service.view(doc.code)
        if (existing) {
          // Очередь уже есть; поле показа — на всякий случай тоже (снять с продажи обязательно).
          if (doc.cancellation?.status !== 'cancelled')
            await markCancelled(req, doc.id, {
              status: 'cancelled',
              cancelledAt: existing.createdAt.toISOString(),
              reason: existing.reason,
              publicNote: existing.publicNote,
            })
          return json({ duplicate: true, progress: progressView(existing) })
        }

        // Подтверждали одни цифры, а за это время купили ещё — показать новые, не отменять молча.
        const preview = await service.preview(doc.code)
        if (
          int(body.expectedOrders) !== preview.orders ||
          int(body.expectedCashKopecks) !== preview.cashKopecks
        )
          return json({ error: 'preview_changed', preview: previewView(preview) }, 409)

        // Сначала — снять с продажи (поле CMS читают афиша и оформление), затем — очередь возвратов.
        // Сбой между шагами безопасен: повторное нажатие дойдёт до очереди (показ уже отменён).
        await markCancelled(req, doc.id, {
          status: 'cancelled',
          cancelledAt: at.toISOString(),
          reason,
          publicNote,
        })
        const result = await service.cancel({
          performanceId: doc.code,
          showTitle: doc.showTitle ?? doc.title ?? doc.code,
          startsAt: new Date(doc.startsAt),
          venueTitle: doc.venueTitle,
          reason,
          publicNote,
          staff: { staffId: String(staff.id), role: staff.role ?? 'admin' },
          mode,
          ...(mode === 'EXCHANGE' && { choiceDays: choiceDays ?? DEFAULT_CHOICE_DAYS }),
          correlationId: correlationOf(req),
        })
        if (!result.ok) return json({ error: result.error.toLowerCase() }, 400)
        await audit(req, {
          action: 'cms.performance.cancel',
          entity: ENTITY,
          entityId: String(doc.id),
          result: 'ok',
          reason: `${doc.code}: ${reason}; mode=${mode}${mode === 'EXCHANGE' ? `; days=${choiceDays}` : ''}; orders=${preview.orders}; cash=${preview.cashKopecks}; bonus=${preview.bonusKopecks}`,
        })
        return json({
          duplicate: result.duplicate,
          progress: progressView(await service.view(doc.code)),
        })
      }),
    },
    {
      path: '/cms/performances/:id/cancellation/retry',
      method: 'post',
      handler: guard(
        'post',
        'cms.performance.cancellation_retry',
      )(async (req, staff) => {
        const found = await load(req)
        if (found.error) return found.error
        const { doc } = found
        const service = await cancellations()
        const count = await service.retryErrors(doc.code, {
          staffId: String(staff.id),
          role: staff.role ?? 'admin',
        })
        if (count === null) return json({ error: 'not_found' }, 404)
        await audit(req, {
          action: 'cms.performance.cancellation_retry',
          entity: ENTITY,
          entityId: String(doc.id),
          result: 'ok',
          reason: `${doc.code}: orders=${count}`,
        })
        return json({ retried: count, progress: progressView(await service.view(doc.code)) })
      }),
    },
    {
      path: '/cms/performances/:id/cancellation/refund-undecided',
      method: 'post',
      handler: guard(
        'post',
        'cms.performance.cancellation_refund_undecided',
      )(async (req, staff) => {
        const found = await load(req)
        if (found.error) return found.error
        const { doc } = found
        const service = await cancellations()
        const count = await service.refundUndecided(doc.code, {
          staffId: String(staff.id),
          role: staff.role ?? 'admin',
        })
        if (count === null) return json({ error: 'not_found' }, 404)
        await audit(req, {
          action: 'cms.performance.cancellation_refund_undecided',
          entity: ENTITY,
          entityId: String(doc.id),
          result: 'ok',
          reason: `${doc.code}: orders=${count}`,
        })
        return json({ refunded: count, progress: progressView(await service.view(doc.code)) })
      }),
    },
  ]
}
