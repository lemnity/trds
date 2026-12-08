import { describe, expect, it } from 'vitest'

import {
  domKulturyPlan,
  getSeatingPlan,
  quoteSeats,
  seatPlace,
  seatsOf,
} from '../../src/modules/seating'
import { seatLabel } from '../../src/modules/tickets/performances'

const seats = seatsOf(domKulturyPlan)

describe('Бар «Дом Культуры» floor plan', () => {
  it('keeps the bar floor plan as updated by the theatre on 01.12.2026 (v3)', () => {
    expect(getSeatingPlan('dom-kultury')).toBe(domKulturyPlan)
    expect(domKulturyPlan.version).toBe(3)
    expect(domKulturyPlan.venueId).toBe('dk')
    // Столы 1–22; 25–28 убраны театром 01.12.2026.
    expect(domKulturyPlan.floor?.tables?.map((t) => t.row).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 22 }, (_, i) => i + 1),
    )
  })

  it('has 88 seats with unique ids, each placed on the floor', () => {
    expect(seats).toHaveLength(88)
    expect(new Set(seats.map((s) => s.id)).size).toBe(88)
    for (const s of seats) {
      expect(s.x, s.id).toBeGreaterThan(0)
      expect(s.y, s.id).toBeGreaterThan(0)
      expect(s.x!).toBeLessThan(domKulturyPlan.floor!.width)
      expect(s.y!).toBeLessThan(domKulturyPlan.floor!.height)
    }
  })

  it('closes the grey seats of the theatre scheme by default', () => {
    const closed = new Set(domKulturyPlan.defaultClosedSeatIds)
    expect(closed.size).toBe(seats.length - 41)
    expect(closed.has('t18-s1')).toBe(true)
    expect(closed.has('t8-s1')).toBe(false)
    expect(closed.has('b1-s4')).toBe(false)
    for (const id of closed)
      expect(
        seats.some((s) => s.id === id),
        id,
      ).toBe(true)
  })

  it('keeps seat ids stable: bar seats 1–2 removed, the rest keep their numbers', () => {
    const bar = seats.filter((s) => s.id.startsWith('b1-'))
    expect(bar.map((s) => s.id)).toEqual(Array.from({ length: 8 }, (_, i) => `b1-s${i + 3}`))
    expect(bar.map((s) => s.number)).toEqual(Array.from({ length: 8 }, (_, i) => i + 3))
    expect(seats.some((s) => /^t2[5-8]-/.test(s.id))).toBe(false)
  })

  it('labels seats by table and bar', () => {
    const t8 = seats.find((s) => s.id === 't8-s3')!
    expect(seatPlace(domKulturyPlan, t8)).toBe('Стол 8, место 3')
    expect(
      seatPlace(
        domKulturyPlan,
        seats.find((s) => s.id === 'b2-s5')!,
      ),
    ).toBe('Стойка у сцены, место 5')
    expect(seatLabel('t8-s3')).toBe('Стол 8, место 3')
    expect(seatLabel('b1-s2')).toBe('Барная стойка, место 2')
    expect(seatLabel('r3-s12')).toBe('Ряд 3, место 12')
  })

  it('sells seats one by one by their category', () => {
    const result = quoteSeats(domKulturyPlan, { 'cat-1': 150_000, 'cat-4': 200_000 }, new Set(), [
      'b1-s4',
      't7-s1',
    ])
    expect(result.ok && result.quote.totalKopecks).toBe(350_000)
  })
})
