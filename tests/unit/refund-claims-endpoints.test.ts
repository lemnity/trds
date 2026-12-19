import type { Endpoint, PayloadRequest } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { ClaimService } from '../../src/modules/refund-claims/service'
import type { StaffRole, StaffUser } from '../../src/payload/access/roles'
import type { CmsAuditEntry } from '../../src/payload/audit'
import { MFA_COOKIE, deriveMfaKeys, signMfaCookie } from '../../src/payload/auth/mfa'
import { refundClaimEndpoints } from '../../src/payload/components/refunds/claimEndpoints'

// Досрочное удаление документов заявки по отзыву согласия на сведения о здоровье — только
// администратор (с MFA, со своего origin); отказ — в журнале.
const SECRET = 'claims-endpoints-test-secret-0123456789ab'
const CLAIM_ID = '0b5d8a5e-6c1f-4f0b-9b7e-3a1d2c4e5f60'
const PATH = '/cms/refund-claims/:id/purge-documents'

beforeAll(() => vi.stubEnv('PAYLOAD_SECRET', SECRET))
afterAll(() => vi.unstubAllEnvs())

let nextId = 300
const staff = (role: StaffRole): StaffUser => {
  const id = nextId++
  return {
    id,
    email: `${role}${id}@example.com`,
    role,
    collection: 'admin-users',
    _sid: `sid-${id}`,
  }
}

const reqOf = (user: StaffUser) => {
  const headers = new Headers({ host: 'cms.test', origin: 'https://cms.test' })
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
    routeParams: { id: CLAIM_ID },
    searchParams: new URLSearchParams(),
    json: async () => ({}),
  } as unknown as PayloadRequest
}

const setup = () => {
  const audit: CmsAuditEntry[] = []
  const calls: { staffId: string; claimId: string }[] = []
  const service = {
    purgeFilesOnConsentWithdrawal: async (input: {
      staff: { staffId: string }
      claimId: string
    }) => {
      calls.push({ staffId: input.staff.staffId, claimId: input.claimId })
      return { ok: true as const, value: { number: 'ВЗ-0001', files: 2 } }
    },
  } as unknown as ClaimService
  const endpoints: Endpoint[] = refundClaimEndpoints({
    claims: async () => service,
    audit: async (_req, entry) => void audit.push(entry),
  })
  const ep = endpoints.find((e) => e.method === 'post' && e.path === PATH)!
  return { audit, calls, ep }
}

describe('удаление документов заявки по отзыву согласия', () => {
  it('кассир не может — отказ в журнале, сервис не вызывается', async () => {
    const s = setup()
    const res = await s.ep.handler(reqOf(staff('cashier')))
    expect(res.status).toBe(403)
    expect(s.calls).toHaveLength(0)
    expect(s.audit[0]).toMatchObject({
      action: 'cms.refund_claim.purge_documents',
      result: 'denied',
    })
  })

  it('администратор удаляет документы', async () => {
    const s = setup()
    const admin = staff('admin')
    const res = await s.ep.handler(reqOf(admin))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ number: 'ВЗ-0001', files: 2 })
    expect(s.calls).toEqual([{ staffId: String(admin.id), claimId: CLAIM_ID }])
  })
})
