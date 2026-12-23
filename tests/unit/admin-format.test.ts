import { describe, expect, it } from 'vitest'

import { adminDateTime } from '../../src/payload/components/adminFormat'

describe('adminDateTime', () => {
  it('shows the theatre time zone (UTC+5)', () => {
    expect(adminDateTime('2026-12-04T14:00:00.000Z')).toBe('04.12.2026, 19:00:00')
  })

  it('renders a dash when there is no value', () => {
    expect(adminDateTime(null)).toBe('—')
  })
})
