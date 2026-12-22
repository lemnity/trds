import { describe, expect, it } from 'vitest'

import {
  listQueryFor,
  modeOf,
  nextLimit,
  PERFORMANCES_PAGE,
} from '../../src/payload/components/performances/listQuery'

// Список «Показы» в админке: вкладки «Предстоящие / Прошедшие / Все», по 20 и «Загрузить ещё».
describe('performances admin list', () => {
  const now = new Date('2026-12-22T10:00:00.000Z')

  it('предстоящие — ближайший первым, прошедшие — последний первым', () => {
    expect(listQueryFor('upcoming', now)).toEqual({
      where: { startsAt: { greater_than_equal: '2026-12-22T10:00:00.000Z' } },
      sort: 'startsAt',
    })
    expect(listQueryFor('past', now)).toEqual({
      where: { startsAt: { less_than: '2026-12-22T10:00:00.000Z' } },
      sort: '-startsAt',
    })
  })

  it('вкладка по условию; без условия — список открыли впервые', () => {
    for (const mode of ['upcoming', 'past', 'all'] as const)
      expect(modeOf(listQueryFor(mode, now).where)).toBe(mode)
    expect(modeOf(undefined)).toBeNull()
    expect(modeOf({})).toBeNull()
    expect(modeOf({ venue: { equals: 3 } })).toBe('all')
  })

  it('«Загрузить ещё» добавляет по 20', () => {
    expect(PERFORMANCES_PAGE).toBe(20)
    expect(nextLimit(undefined)).toBe(40)
    expect(nextLimit(40)).toBe(60)
  })
})
