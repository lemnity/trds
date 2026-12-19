import { describe, expect, it } from 'vitest'

import {
  AUTO_ERASE_AFTER_DAYS,
  DELETION_DEADLINE_DAYS,
  DELETION_RESTORE_DAYS,
  autoEraseOverdue,
  createDeletionService,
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
  return {
    store,
    service,
    revoked,
    now: () => clock,
    tick: (ms: number) => (clock = new Date(clock.getTime() + ms)),
  }
}

describe('удаление кабинета по запросу (152-ФЗ ст. 21 ч. 5)', () => {
  it('сроки: восстановить — 25 дней, удалить — не позже 30 дней, автоудаление на 30-й день', () => {
    expect(DELETION_RESTORE_DAYS).toBe(25)
    expect(DELETION_DEADLINE_DAYS).toBe(30)
    expect(AUTO_ERASE_AFTER_DAYS).toBe(29)
  })

  it('запрос: восстановить до +25 дней, удалить до +29 суток (момент автоудаления), сессии закрыты; повтор не сдвигает', async () => {
    const s = setup()
    const r = await s.service.request('c1')
    expect(r.restoreUntil.toISOString()).toBe('2026-12-26T10:00:00.000Z')
    expect(r.deleteBy.toISOString()).toBe('2026-12-30T10:00:00.000Z')
    expect(s.revoked).toEqual(['c1'])
    s.tick(5 * DAY)
    expect((await s.service.request('c1')).restoreUntil.toISOString()).toBe(
      '2026-12-26T10:00:00.000Z',
    )
    expect(await s.service.status('c1')).toMatchObject({
      requestedAt: new Date('2026-12-01T10:00:00Z'),
      canRestore: true,
    })
    expect(await s.service.status('c2')).toBeNull()
  })

  it('восстановление снимает запрос; после этого удалить нельзя', async () => {
    const s = setup()
    await s.service.request('c1')
    s.tick(24 * DAY)
    expect(await s.service.restore('c1')).toBe(true)
    expect(await s.service.status('c1')).toBeNull()
    s.tick(40 * DAY)
    expect(await s.service.due()).toEqual([])
    expect(await s.service.erase('c1')).toBe('not_due')
  })

  it('после 25 дней восстановить нельзя: запрос остаётся, кабинет ждёт удаления', async () => {
    const s = setup()
    await s.service.request('c1')
    s.tick(25 * DAY + 1)
    expect(await s.service.status('c1')).toMatchObject({ canRestore: false })
    expect(await s.service.restore('c1')).toBe(false)
    expect(await s.service.status('c1')).not.toBeNull()
  })

  it('сотрудник видит и удаляет кабинет с 26-го дня; срок «удалить до» и срочность', async () => {
    const s = setup()
    await s.service.request('c1')
    s.tick(25 * DAY - 1)
    expect(await s.service.due()).toEqual([])
    expect(await s.service.erase('c1')).toBe('not_due')
    s.tick(2)
    expect(await s.service.due()).toEqual([
      {
        id: 'c1',
        email: 'anna@example.ru',
        requestedAt: new Date('2026-12-01T10:00:00Z'),
        deleteBy: new Date('2026-12-30T10:00:00Z'),
        urgent: false,
      },
    ])
    s.tick(3 * DAY)
    expect((await s.service.due())[0]).toMatchObject({ urgent: true })
    expect(await s.service.erase('c1')).toBe('erased')
    // Удаление сотрудником журналирует endpoint (с id сотрудника), не хранилище.
    expect(s.store.audits()).toEqual([])
    const erased = s.store.dump().find((c) => c.id === 'c1')!
    expect(erased).toMatchObject({
      email: 'deleted-c1@deleted.invalid',
      name: null,
      hasPassword: false,
      identities: 0,
      deletionRequestedAt: null,
    })
    expect(erased.deletedAt).toEqual(s.now())
    expect(await s.service.due()).toEqual([])
    expect(await s.service.erase('c1')).toBe('not_due')
    // Второго покупателя не задело.
    expect(s.store.dump().find((c) => c.id === 'c2')!.email).toBe('boris@example.ru')
  })

  it('удалённый кабинет нельзя снова запросить или восстановить', async () => {
    const s = setup()
    await s.service.request('c1')
    s.tick(26 * DAY)
    await s.service.erase('c1')
    expect(await s.service.restore('c1')).toBe(false)
    await expect(s.service.request('c1')).rejects.toThrow()
  })
})

describe('автоудаление на 30-й день, если сотрудник не успел', () => {
  it('до 30-го дня ничего не трогает, на 30-й — обезличивает и пишет журнал', async () => {
    const s = setup()
    await s.service.request('c1')
    const run = () => autoEraseOverdue({ store: s.store, now: s.now() })
    s.tick(29 * DAY - 1)
    expect(await run()).toBe(0)
    expect(s.store.dump().find((c) => c.id === 'c1')!.email).toBe('anna@example.ru')
    s.tick(2)
    expect(await run()).toBe(1)
    expect(s.store.dump().find((c) => c.id === 'c1')).toMatchObject({
      email: 'deleted-c1@deleted.invalid',
      deletedAt: s.now(),
    })
    // Запись в журнал действий — в той же операции, без почты.
    expect(s.store.audits()).toEqual([
      {
        actor: 'system:worker',
        action: 'account_deletion.auto_erase',
        entity: 'accounts_customers',
        entityId: 'c1',
        result: 'ok',
        at: s.now(),
      },
    ])
    // Повтор — ничего.
    expect(await run()).toBe(0)
    expect(s.store.audits()).toHaveLength(1)
    // Срок «не позже 30 дней» соблюдён.
    expect(s.now().getTime()).toBeLessThan(
      new Date('2026-12-01T10:00:00Z').getTime() + DELETION_DEADLINE_DAYS * DAY,
    )
  })
})
