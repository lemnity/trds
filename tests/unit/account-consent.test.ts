import { describe, expect, it } from 'vitest'

import { consentEntry } from '../../src/modules/accounts/consent'
import { CONSENT_DOCUMENTS } from '../../src/modules/consent'

describe('запись журнала согласий (152-ФЗ ст. 9 ч. 3)', () => {
  const at = new Date('2026-12-19T10:00:00Z')

  it('согласие на сведения о здоровье связано с заявкой на возврат', () => {
    const e = consentEntry({
      id: 'c1',
      email: ' Buyer@Example.com ',
      context: 'refund-claim',
      document: 'health-data',
      meta: { ip: '10.0.0.1', userAgent: 'x'.repeat(400), subjectRef: 'refund-claim:ВЗ-0A1B2C3D' },
      at,
    })
    expect(e).toEqual({
      id: 'c1',
      email: 'buyer@example.com',
      document: 'health-data',
      version: CONSENT_DOCUMENTS['health-data'].version,
      context: 'refund-claim',
      givenAt: at,
      ip: '10.0.0.1',
      userAgent: 'x'.repeat(300),
      subjectRef: 'refund-claim:ВЗ-0A1B2C3D',
    })
  })

  it('без объекта — пусто', () => {
    const e = consentEntry({ id: 'c2', email: 'a@b.ru', context: 'register', at })
    expect(e).toMatchObject({ document: 'personal-data', subjectRef: null, ip: null })
  })
})
