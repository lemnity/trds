import { describe, expect, it } from 'vitest'

import {
  assessClaimTickets,
  claimReviewTerm,
  LEGAL_MIN_TIERS,
  REVIEW_DAYS,
} from '../../src/modules/refunds/claims-policy'

const TZ = 'Asia/Yekaterinburg'
const DAY = 24 * 60 * 60_000
const STARTS = new Date('2026-12-20T14:00:00Z') // 19:00 по Екатеринбургу
const at = (daysBefore: number) => new Date(STARTS.getTime() - daysBefore * DAY)

const tickets = (
  daysBefore: number,
  promo: boolean[],
  reason: Parameters<typeof assessClaimTickets>[0]['reason'] = 'CHANGED_MIND',
) =>
  assessClaimTickets({
    startsAt: STARTS,
    now: at(daysBefore),
    reason,
    promo,
    tiers: LEGAL_MIN_TIERS,
    timeZone: TZ,
  })

describe('расчёт по каждому билету заявки (ст. 52.1)', () => {
  it('акционный билет — 0%, обычный в той же заявке — по шкале', () => {
    const r = tickets(7, [false, true])
    expect(r.percents).toEqual([50, 0])
    expect(r.assessment).toMatchObject({ percent: 50, basis: 'FROM_5_TO_10_DAYS' })
  })

  it('все билеты акционные — 0% с основанием «акция»', () => {
    const r = tickets(20, [true, true])
    expect(r.percents).toEqual([0, 0])
    expect(r.assessment).toMatchObject({ percent: 0, basis: 'PROMO' })
  })

  it('без акционных — как раньше', () => {
    expect(tickets(12, [false, false]).percents).toEqual([100, 100])
  })

  it('болезнь, смерть близкого, перенос/отмена/замена — 100% и для акционного', () => {
    for (const reason of ['ILLNESS', 'RELATIVE_DEATH', 'EVENT_CHANGED'] as const) {
      const r = tickets(1, [true, false], reason)
      expect(r.percents, reason).toEqual([100, 100])
      expect(r.assessment.percent, reason).toBe(100)
    }
  })

  it('меньше 3 дней без уважительной причины — 0 по всем билетам', () => {
    expect(tickets(2, [false, true]).percents).toEqual([0, 0])
  })
})

describe('срок рассмотрения заявки — 10 дней (ЗоЗПП ст. 22)', () => {
  // Подана 1 декабря в 15:00 по Екатеринбургу; срок течёт со следующего дня (ГК ст. 191) —
  // последний день 11 декабря.
  const submittedAt = new Date('2026-12-01T10:00:00Z')
  const term = (now: string) => claimReviewTerm({ submittedAt, now: new Date(now), timeZone: TZ })

  it('срок — конец 10-го дня после подачи по времени театра', () => {
    expect(REVIEW_DAYS).toBe(10)
    expect(term('2026-12-01T12:00:00Z').dueAt.toISOString()).toBe('2026-12-11T18:59:59.999Z')
  })

  it('осталось N дней', () => {
    expect(term('2026-12-01T12:00:00Z')).toMatchObject({
      daysLeft: 10,
      overdue: false,
      label: 'осталось 10 дн.',
    })
    expect(term('2026-12-10T05:00:00Z')).toMatchObject({ daysLeft: 1, label: 'осталось 1 дн.' })
  })

  it('последний день', () => {
    expect(term('2026-12-11T18:00:00Z')).toMatchObject({
      daysLeft: 0,
      overdue: false,
      label: 'последний день',
    })
  })

  it('просрочено на N дней', () => {
    expect(term('2026-12-11T19:30:00Z')).toMatchObject({
      daysLeft: -1,
      overdue: true,
      label: 'просрочено на 1 дн.',
    })
    expect(term('2026-12-15T10:00:00Z')).toMatchObject({
      overdue: true,
      label: 'просрочено на 4 дн.',
    })
  })
})
