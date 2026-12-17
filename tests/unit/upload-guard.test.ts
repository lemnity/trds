import { describe, expect, it, vi } from 'vitest'

import { ADMIN_USERS_SLUG } from '@/payload/access/roles'
import { guardUploads } from '@/payload/uploadGuard'

const setup = (user: { collection?: string } | null) => {
  const inner = vi.fn(async () => new Response('ok'))
  const auth = vi.fn(async () => user)
  const handler = guardUploads(inner, async () => auth)
  return { handler, inner, auth }
}

const post = (path: string) =>
  new Request(`https://site.test${path}`, { method: 'POST', body: 'x' })

describe('guardUploads', () => {
  it('без сессии сотрудника загрузка в Медиа — 403, тело не читается', async () => {
    const { handler, inner } = setup(null)
    const req = post('/api/media')
    const res = await handler(req, {})
    expect(res.status).toBe(403)
    expect(inner).not.toHaveBeenCalled()
    expect(req.bodyUsed).toBe(false)
  })

  it('покупатель или чужая коллекция — тоже 403 (и для /api/media/:id)', async () => {
    const { handler, inner } = setup({ collection: 'customers' })
    expect((await handler(post('/api/media/5'), {})).status).toBe(403)
    expect(inner).not.toHaveBeenCalled()
  })

  it('сотрудник проходит к обработчику Payload', async () => {
    const { handler, inner } = setup({ collection: ADMIN_USERS_SLUG })
    expect((await handler(post('/api/media'), {})).status).toBe(200)
    expect(inner).toHaveBeenCalledOnce()
  })

  it('другие адреса API не проверяются', async () => {
    const { handler, inner, auth } = setup(null)
    expect((await handler(post('/api/media-kit'), {})).status).toBe(200)
    expect((await handler(post('/api/shows'), {})).status).toBe(200)
    expect(auth).not.toHaveBeenCalled()
    expect(inner).toHaveBeenCalledTimes(2)
  })
})
