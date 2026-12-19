import type { NextRequest } from 'next/server'

import { apiError } from '@/lib/correlation'
import { sharedRateLimiter } from '@/lib/rate-limit'
import { getAccounts, SESSION_COOKIE } from '@/modules/accounts'

import { clearedSessionCookie, clientIp, fail, guarded, json, sameOrigin } from '../../auth/http'

export const dynamic = 'force-dynamic'

const byIp = sharedRateLimiter({ name: 'account.deletion.ip', limit: 10, windowMs: 10 * 60_000 })

const unavailable = (correlationId: string) =>
  apiError(503, 'unavailable', 'Удаление кабинета сейчас недоступно.', correlationId)

const statusJson = (s: { requestedAt: Date; deleteAfter: Date } | null) => ({
  deletion: s
    ? { requestedAt: s.requestedAt.toISOString(), deleteAfter: s.deleteAfter.toISOString() }
    : null,
})

/** GET /api/account/deletion — запрошено ли удаление кабинета и до какого дня можно восстановить. */
export const GET = guarded('account.deletion.status', async (req: NextRequest, ctx) => {
  const { auth, deletion } = await getAccounts()
  const session = await auth.getSession(req.cookies.get(SESSION_COOKIE)?.value)
  if (!session) return fail.unauthorized(ctx)
  if (!deletion) return json(statusJson(null))
  return json(statusJson(await deletion.status(session.customer.id)))
})

/**
 * POST /api/account/deletion — «Удалить кабинет» (152-ФЗ ст. 21 ч. 5): все сессии закрываются,
 * 30 дней можно войти и восстановить кабинет, затем его удаляет сотрудник театра.
 */
export const POST = guarded('account.deletion.request', async (req: NextRequest, ctx) => {
  if (!sameOrigin(req)) return fail.forbidden(ctx)
  if (!(await byIp.hit(clientIp(req)))) return fail.tooMany(ctx)
  const { auth, deletion } = await getAccounts()
  const session = await auth.getSession(req.cookies.get(SESSION_COOKIE)?.value)
  if (!session) return fail.unauthorized(ctx, { 'Set-Cookie': clearedSessionCookie() })
  if (!deletion) return unavailable(ctx.correlationId)
  const result = await deletion.request(session.customer.id)
  ctx.log.info('account.deletion_requested', { deleteAfter: result.deleteAfter.toISOString() })
  return json(statusJson(result), 200, { 'Set-Cookie': clearedSessionCookie() })
})

/** DELETE /api/account/deletion — «Восстановить кабинет»: отменить запрос на удаление. */
export const DELETE = guarded('account.deletion.restore', async (req: NextRequest, ctx) => {
  if (!sameOrigin(req)) return fail.forbidden(ctx)
  if (!(await byIp.hit(clientIp(req)))) return fail.tooMany(ctx)
  const { auth, deletion } = await getAccounts()
  const session = await auth.getSession(req.cookies.get(SESSION_COOKIE)?.value)
  if (!session) return fail.unauthorized(ctx)
  if (!deletion) return unavailable(ctx.correlationId)
  await deletion.restore(session.customer.id)
  ctx.log.info('account.deletion_restored', {})
  return json(statusJson(null))
})
