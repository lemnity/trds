import { describe, expect, it } from 'vitest'

import {
  createDeletionService,
  DELETION_GRACE_DAYS,
  memoryDeletionStore,
} from '../../src/modules/accounts/deletion'

const DAY = 24 * 60 * 60_000

const setup = () => {
  let clock = new Date('2026-12-01T10:00:00Z')
  const store = memoryDeletionStore([
    { id: 'c1', email: 'anna@example.ru', name: 'Анна', hasPassword: true, identities: 1 },
    { id: 'c2', email: 'boris@example.ru', name: null, hasPassword: false, identities: 0 },
  ])
  const revoked: string[] = []
  const service = createDeletionService({
    store,
    revokeSessions: async (customerId) => void revoked.push(customerId),
    now: () => clock,
  })
  return { store, service, revoked, tick: (ms: number) => (clock = new Date(clock.getTime() + ms)) }
}

describe('удаление кабинета по запросу (152-ФЗ ст. 21 ч. 5)', () => {
  it('запрос: срок 30 дней, все сессии закрыты; повтор не сдвигает срок', async () => {
    const s = setup()
    const r = await s.service.request('c1')
    expect(DELETION_GRACE_DAYS).toBe(30)
    expect(r.deleteAfter.toISOString()).toBe('2026-12-31T10:00:00.000Z')
    expect(s.revoked).toEqual(['c1'])
    s.tick(5 * DAY)
    expect((await s.service.request('c1')).deleteAfter.toISOString()).toBe(
      '2026-12-31T10:00:00.000Z',
    )
    expect(await s.service.status('c1')).toMatchObject({
      requestedAt: new Date('2026-12-01T10:00:00Z'),
    })
    expect(await s.service.status('c2')).toBeNull()
  })

  it('восстановление снимает запрос; после этого удалить нельзя', async () => {
    const s = setup()
    await s.service.request('c1')
    expect(await s.service.restore('c1')).toBe(true)
    expect(await s.service.status('c1')).toBeNull()
    s.tick(40 * DAY)
    expect(await s.service.due()).toEqual([])
    expect(await s.service.erase('c1')).toBe('not_due')
  })

  it('сотрудник видит и удаляет кабинет только после 30 дней', async () => {
    const s = setup()
    await s.service.request('c1')
    s.tick(29 * DAY)
    expect(await s.service.due()).toEqual([])
    expect(await s.service.erase('c1')).toBe('not_due')
    s.tick(2 * DAY)
    expect(await s.service.due()).toEqual([
      { id: 'c1', email: 'anna@example.ru', requestedAt: new Date('2026-12-01T10:00:00Z') },
    ])
    expect(await s.service.erase('c1')).toBe('erased')
    const erased = s.store.dump().find((c) => c.id === 'c1')!
    expect(erased).toMatchObject({
      email: 'deleted-c1@deleted.invalid',
      name: null,
      hasPassword: false,
      identities: 0,
      deletionRequestedAt: null,
    })
    expect(erased.deletedAt).toEqual(new Date('2027-01-01T10:00:00Z'))
    expect(await s.service.due()).toEqual([])
    expect(await s.service.erase('c1')).toBe('not_due')
    // Второго покупателя не задело.
    expect(s.store.dump().find((c) => c.id === 'c2')!.email).toBe('boris@example.ru')
  })

  it('удалённый кабинет нельзя снова запросить или восстановить', async () => {
    const s = setup()
    await s.service.request('c1')
    s.tick(31 * DAY)
    await s.service.erase('c1')
    expect(await s.service.restore('c1')).toBe(false)
    await expect(s.service.request('c1')).rejects.toThrow()
  })
})
