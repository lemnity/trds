import { describe, expect, it } from 'vitest'

import { demoShowsData, formatAge, formatDuration } from '../../src/modules/shows'

const { shows, venues, performances } = demoShowsData

describe('demo shows data', () => {
  it('references only existing shows and venues', () => {
    const slugs = new Set(shows.map((s) => s.slug))
    const venueIds = new Set(venues.map((v) => v.id))
    for (const p of performances) {
      expect(slugs.has(p.showSlug), p.id).toBe(true)
      expect(venueIds.has(p.venueId), p.id).toBe(true)
    }
  })

  it('uses unique ids and slugs', () => {
    expect(new Set(performances.map((p) => p.id)).size).toBe(performances.length)
    expect(new Set(shows.map((s) => s.slug)).size).toBe(shows.length)
  })

  it('stores prices as integer kopecks and dates with the theatre offset', () => {
    for (const p of performances) {
      expect(p.startsAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+05:00$/)
      for (const t of p.ticketTypes) {
        expect(Number.isSafeInteger(t.priceKopecks)).toBe(true)
        expect(Number.isSafeInteger(t.capacity) && t.capacity > 0).toBe(true)
      }
    }
  })
})

describe('December 2026 afisha from teatrturdus.ru', () => {
  it('moves the premiere «ПоТУсторонняя» at the Belinsky library to 5 January', () => {
    const show = shows.find((s) => s.slug === 'otherside')
    expect(show?.premiere).toBe(true)
    expect(show?.ageLimit).toBe(12)
    const p = performances.find((x) => x.id === 'otherside-0105')
    expect(p?.venueId).toBe('belinka')
    expect(p?.startsAt).toBe('2027-01-05T17:00:00+05:00')
  })

  it('has every December date from the theatre afisha, without own ticket categories', () => {
    const december = performances.filter((p) => p.startsAt.startsWith('2026-12'))
    expect(december.map((p) => p.id)).toEqual([
      'shakespeare-1206',
      '8women-1207',
      'playapt-1210',
      'guests-1213',
      'crime-punishment-1214',
      'playapt-1220',
    ])
    for (const p of december) expect(p.ticketTypes, p.id).toEqual([])
  })
})

describe('Ticketscloud widget links', () => {
  const upcoming = performances.filter((p) => p.startsAt >= '2026-12-10')

  it('sells every upcoming performance through the Ticketscloud widget', () => {
    expect(upcoming.length).toBeGreaterThan(0)
    for (const p of upcoming) {
      const url = new URL(p.widgetUrl ?? '', 'invalid:/')
      expect(url.origin, p.id).toBe('https://ticketscloud.com')
      expect(url.pathname, p.id).toBe('/v1/widgets/common')
      expect(url.searchParams.get('event'), p.id).toMatch(/^[0-9a-f]{24}$/)
      expect(url.searchParams.get('token'), p.id).toBeTruthy()
    }
  })

  it('uses a separate Ticketscloud event for every performance', () => {
    const events = upcoming.map((p) => new URL(p.widgetUrl!).searchParams.get('event'))
    expect(new Set(events).size).toBe(upcoming.length)
  })

  it('lists «Тайна Снежной Королевы» twice a day on 2–9 January', () => {
    const snow = performances.filter((p) => p.showSlug === 'snow-queen')
    expect(snow).toHaveLength(16)
    expect(snow[0]?.startsAt).toBe('2027-01-02T11:00:00+05:00')
    expect(snow.at(-1)?.startsAt).toBe('2027-01-09T13:00:00+05:00')
  })
})

describe('placeholder prices', () => {
  it('opens November seat sales of «В бананово-лимонном Сингапуре» with flagged placeholder prices', () => {
    const november = performances.filter(
      (p) => p.showSlug === 'concertsp' && p.startsAt.startsWith('2026-11'),
    )
    expect(november.length).toBeGreaterThan(0)
    for (const p of november) {
      expect(p.seating?.planId).toBe('dom-kultury')
      expect(Object.keys(p.seating?.pricesKopecks ?? {})).toHaveLength(7)
      // Цены не утверждены театром — обязаны быть помечены как заглушка.
      expect(p.seating?.pricesPlaceholder).toBe(true)
    }
  })

  it('puts every show at the bar «Дом Культуры» on its seating plan', () => {
    // Показ с продажей через виджет билетной системы схемы зала не имеет: места — в виджете.
    for (const p of performances.filter((x) => x.venueId === 'dk' && !x.widgetUrl)) {
      expect(p.seating?.planId, p.id).toBe('dom-kultury')
    }
  })

  it('keeps theatre-confirmed prices unflagged', () => {
    const poets = performances.filter((p) => p.showSlug === 'three-poets')
    expect(poets.flatMap((p) => p.ticketTypes).every((t) => !t.placeholder)).toBe(true)
  })
})

describe('demo availability states', () => {
  it('shows few, sold out and free states on «Три поэта» (demo sales until T-042)', () => {
    const sold = (id: string) =>
      performances.find((p) => p.id === id)?.ticketTypes.reduce((n, t) => n + (t.sold ?? 0), 0)
    expect(sold('three-poets-1020')).toBe(17)
    expect(sold('three-poets-1103')).toBe(20)
    expect(sold('three-poets-1110')).toBe(0)
  })
})

describe('labels', () => {
  it('formats duration and age for display', () => {
    expect(formatDuration(150)).toBe('2 ч 30 мин')
    expect(formatDuration(60)).toBe('1 ч')
    expect(formatDuration(45)).toBe('45 мин')
    expect(formatDuration(null)).toBeNull()
    expect(formatDuration(160, true)).toBe('2 ч 40 мин + антракт')
    expect(formatDuration(45, true)).toBe('45 мин + антракт')
    expect(formatDuration(null, true)).toBeNull()
    expect(formatAge(16)).toBe('16+')
  })
})
