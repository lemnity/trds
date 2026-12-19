import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// POST /api/support: без согласия на обработку ПД обращение не принимается; согласие — в журнал.
const holder = vi.hoisted(() => ({
  sent: [] as unknown[],
  consents: [] as unknown[][],
  anonymous: [] as unknown[][],
}))

vi.mock('@/modules/accounts', () => ({
  SESSION_COOKIE: 'turdus_session',
  EmailNotConfiguredError: class EmailNotConfiguredError extends Error {},
  getAccounts: async () => ({
    consent: async (...args: unknown[]) => void holder.consents.push(args),
    anonymousConsent: async (...args: unknown[]) => void holder.anonymous.push(args),
  }),
}))
vi.mock('@/modules/email', () => ({
  getEmailProvider: () => ({ send: async (mail: unknown) => void holder.sent.push(mail) }),
}))

const { POST } = await import('../../src/app/api/support/route')

let ip = 0
const post = (body: unknown) =>
  new NextRequest('http://localhost/api/support', {
    method: 'POST',
    headers: {
      host: 'localhost',
      origin: 'http://localhost',
      'content-type': 'application/json',
      'user-agent': 'TestBrowser/1.0',
      'x-forwarded-for': `10.1.0.${++ip}`,
    },
    body: JSON.stringify(body),
  })

const valid = { topic: 'error', message: 'Кнопка не нажимается', page: '/afisha' }

describe('POST /api/support', () => {
  beforeEach(() => {
    holder.sent = []
    holder.consents = []
    holder.anonymous = []
  })

  it('rejects a request without consent: no letter, no journal entry', async () => {
    const res = await POST(post({ ...valid, email: 'a@b.ru' }))
    expect(res.status).toBe(400)
    expect((await res.json()).fields).toEqual({
      consent: 'Нужно согласие на обработку персональных данных.',
    })
    expect(holder.sent).toEqual([])
    expect(holder.consents).toEqual([])
    expect(holder.anonymous).toEqual([])
  })

  it('records the consent with the reply email, IP and browser', async () => {
    const res = await POST(post({ ...valid, email: 'a@b.ru', consent: true }))
    expect(res.status).toBe(201)
    expect(holder.sent).toHaveLength(1)
    expect(holder.consents).toEqual([
      ['a@b.ru', 'support', 'personal-data', { ip: `10.1.0.${ip}`, userAgent: 'TestBrowser/1.0' }],
    ])
    expect(holder.anonymous).toEqual([])
  })

  it('records the consent without personal data when no email is given', async () => {
    const res = await POST(post({ ...valid, consent: true }))
    expect(res.status).toBe(201)
    expect(holder.consents).toEqual([])
    expect(holder.anonymous).toEqual([
      [expect.stringMatching(/^support:[0-9a-f-]{36}$/), 'support', 'personal-data'],
    ])
  })
})
