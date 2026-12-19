import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { COOKIE_CONSENT_VERSION, parseCookieDecision } from '../../src/modules/consent'

// Решение о cookie — на сервере, в журнал (152-ФЗ ст. 9 ч. 3): версия, выбор, время, IP, браузер.
const holder = vi.hoisted(() => ({ decisions: [] as unknown[][] }))

vi.mock('@/modules/accounts', () => ({
  SESSION_COOKIE: 'turdus_session',
  EmailNotConfiguredError: class EmailNotConfiguredError extends Error {},
  getAccounts: async () => ({
    cookieConsent: async (...args: unknown[]) => void holder.decisions.push(args),
  }),
}))

const { POST } = await import('../../src/app/api/consent/cookies/route')

let ip = 0
const post = (body: unknown, origin = 'http://localhost') =>
  new NextRequest('http://localhost/api/consent/cookies', {
    method: 'POST',
    headers: {
      host: 'localhost',
      origin,
      'content-type': 'text/plain',
      'user-agent': 'TestBrowser/1.0',
      'x-forwarded-for': `10.2.0.${++ip}`,
    },
    body: JSON.stringify(body),
  })

describe('parseCookieDecision', () => {
  it('accepts only the current text version and a boolean choice', () => {
    expect(parseCookieDecision({ version: COOKIE_CONSENT_VERSION, analytics: true })).toEqual({
      version: COOKIE_CONSENT_VERSION,
      analytics: true,
    })
    expect(parseCookieDecision({ version: 'old', analytics: true })).toBeNull()
    expect(parseCookieDecision({ version: COOKIE_CONSENT_VERSION, analytics: 'yes' })).toBeNull()
    expect(parseCookieDecision(null)).toBeNull()
  })
})

describe('POST /api/consent/cookies', () => {
  beforeEach(() => {
    holder.decisions = []
  })

  it('records the decision with IP and browser', async () => {
    const res = await POST(post({ version: COOKIE_CONSENT_VERSION, analytics: false }))
    expect(res.status).toBe(204)
    expect(holder.decisions).toEqual([
      [
        { version: COOKIE_CONSENT_VERSION, analytics: false },
        { ip: `10.2.0.${ip}`, userAgent: 'TestBrowser/1.0' },
      ],
    ])
  })

  it('rejects a foreign origin and a stale version without writing', async () => {
    expect(
      (
        await POST(
          post({ version: COOKIE_CONSENT_VERSION, analytics: true }, 'https://evil.example'),
        )
      ).status,
    ).toBe(403)
    expect((await POST(post({ version: 'old', analytics: true }))).status).toBe(400)
    expect(holder.decisions).toEqual([])
  })
})
