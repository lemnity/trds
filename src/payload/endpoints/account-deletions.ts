import type { Endpoint } from 'payload'

import type { DeletionService } from '@/modules/accounts'

import type { StaffRole } from '../access/roles'
import { writeCmsAudit, type CmsAuditWriter } from '../audit'
import { json, roleGuard, routeParam } from './http'

/**
 * REST удаления кабинетов в админке: /api/cms/account-deletions…
 *
 * Покупатель нажал «Удалить кабинет» и не восстановил его за 25 дней — с 26-го дня кабинет в списке;
 * сотрудник удаляет его (обезличивает: почта и имя заменяются, пароль и привязки входа удаляются;
 * заказы остаются с почтой покупки) до срока «удалить до» — 30 дней с запроса (152-ФЗ ст. 21 ч. 5).
 * Не успел — на 30-й день кабинет удаляет фоновый сервис. Раньше срока удалить нельзя — проверяет
 * и сервис.
 *
 * Только администратор театра с пройденной MFA; удаление — в журнале аудита (без почты).
 */

export const ACCOUNT_DELETIONS_ROLES: readonly StaffRole[] = ['admin']

export type AccountDeletionDeps = {
  deletion: () => Promise<DeletionService | null>
  audit: CmsAuditWriter
}

const defaultDeps: AccountDeletionDeps = {
  // Динамический импорт: модуль кабинета подтягивает конфигурацию Payload (цикл с payload.config).
  deletion: async () => (await (await import('@/modules/accounts')).getAccounts()).deletion,
  audit: writeCmsAudit,
}

const ENTITY = 'accounts_customers'
const UUID = /^[0-9a-f-]{36}$/

export function accountDeletionEndpoints(overrides: Partial<AccountDeletionDeps> = {}): Endpoint[] {
  const { deletion, audit } = { ...defaultDeps, ...overrides }
  const guard = (method: Endpoint['method'], action: string) =>
    roleGuard({ method, roles: ACCOUNT_DELETIONS_ROLES, action, entity: ENTITY, audit })

  return [
    {
      path: '/cms/account-deletions',
      method: 'get',
      handler: guard(
        'get',
        'cms.account_deletion.list',
      )(async () => {
        const service = await deletion()
        if (!service) return json({ items: [] })
        const items = await service.due()
        return json({
          items: items.map((d) => ({
            id: d.id,
            email: d.email,
            requestedAt: d.requestedAt.toISOString(),
            deleteBy: d.deleteBy.toISOString(),
            urgent: d.urgent,
          })),
        })
      }),
    },
    {
      path: '/cms/account-deletions/:id/erase',
      method: 'post',
      handler: guard(
        'post',
        'cms.account_deletion.erase',
      )(async (req) => {
        const id = routeParam(req, 'id')
        if (!UUID.test(id)) return json({ error: 'invalid' }, 400)
        const service = await deletion()
        if (!service) return json({ error: 'unavailable' }, 503)
        const result = await service.erase(id)
        await audit(req, {
          action: 'cms.account_deletion.erase',
          entity: ENTITY,
          entityId: id,
          result: result === 'erased' ? 'ok' : 'failed',
        })
        // Не найден, восстановлен, уже удалён или срок не прошёл — ничего не меняется.
        return result === 'erased' ? json({ ok: true }) : json({ error: 'not_due' }, 409)
      }),
    },
  ]
}
