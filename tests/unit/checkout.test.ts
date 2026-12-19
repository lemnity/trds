import { describe, expect, it } from 'vitest'

import {
  MAX_TICKETS_PER_ORDER,
  MAX_SERVICE_FEE_RUB,
  resolveServiceFee,
  serviceFeeFromEnv,
  serviceFeeKopecksFromRub,
  serviceFeeNote,
  parseContact,
  quoteOrder,
  serviceFee,
} from '../../src/modules/checkout'

const ticketTypes = [
  { id: 'std', title: 'Входной', priceKopecks: 100_000, capacity: 20 },
  { id: 'vip', title: 'Столик', priceKopecks: 250_050, capacity: 4 },
]

describe('quoteOrder', () => {
  it('computes line and order totals in integer kopecks', () => {
    const result = quoteOrder(ticketTypes, { std: 2, vip: 1 })
    expect(result).toEqual({
      ok: true,
      quote: {
        lines: [
          {
            ticketTypeId: 'std',
            title: 'Входной',
            unitPriceKopecks: 100_000,
            quantity: 2,
            totalKopecks: 200_000,
          },
          {
            ticketTypeId: 'vip',
            title: 'Столик',
            unitPriceKopecks: 250_050,
            quantity: 1,
            totalKopecks: 250_050,
          },
        ],
        ticketCount: 3,
        totalKopecks: 450_050,
      },
    })
  })

  it('skips zero quantities', () => {
    const result = quoteOrder(ticketTypes, { std: 1, vip: 0 })
    expect(result.ok && result.quote.lines.map((l) => l.ticketTypeId)).toEqual(['std'])
  })

  it('requires at least one ticket', () => {
    expect(quoteOrder(ticketTypes, { std: 0 })).toEqual({ ok: false, error: 'EMPTY_ORDER' })
  })

  it('rejects unknown ticket types instead of trusting the client', () => {
    expect(quoteOrder(ticketTypes, { fake: 1 })).toEqual({
      ok: false,
      error: 'UNKNOWN_TICKET_TYPE',
    })
  })

  it('rejects fractional or negative quantities', () => {
    expect(quoteOrder(ticketTypes, { std: 1.5 })).toEqual({ ok: false, error: 'INVALID_QUANTITY' })
    expect(quoteOrder(ticketTypes, { std: -1 })).toEqual({ ok: false, error: 'INVALID_QUANTITY' })
  })

  it('limits tickets per order and per category capacity', () => {
    expect(quoteOrder(ticketTypes, { std: MAX_TICKETS_PER_ORDER + 1 })).toEqual({
      ok: false,
      error: 'TOO_MANY_TICKETS',
    })
    expect(quoteOrder(ticketTypes, { vip: 5 })).toEqual({ ok: false, error: 'TOO_MANY_TICKETS' })
  })
})

describe('quoteOrder with sold tickets', () => {
  const partlySold = [
    { id: 'std', title: 'Входной', priceKopecks: 100_000, capacity: 20, sold: 17 },
  ]

  it('allows buying up to the remaining tickets', () => {
    expect(quoteOrder(partlySold, { std: 3 }).ok).toBe(true)
  })

  it('rejects more than remain and anything when sold out', () => {
    expect(quoteOrder(partlySold, { std: 4 })).toEqual({ ok: false, error: 'TOO_MANY_TICKETS' })
    const soldOut = [{ ...partlySold[0]!, sold: 20 }]
    expect(quoteOrder(soldOut, { std: 1 })).toEqual({ ok: false, error: 'TOO_MANY_TICKETS' })
  })
})

const valid = { email: 'a@b.ru', consent: true, rulesAccepted: true, payment: 'card' }

describe('parseContact', () => {
  it('normalizes the email and keeps optional fields empty', () => {
    expect(parseContact({ ...valid, email: '  Guest@Mail.RU ' })).toEqual({
      ok: true,
      contact: { email: 'guest@mail.ru', payment: 'card' },
    })
  })

  it('requires a valid email and both consents', () => {
    expect(parseContact({ ...valid, email: 'not-an-email' })).toEqual({
      ok: false,
      errors: { email: 'Проверьте адрес электронной почты' },
    })
    expect(parseContact({ ...valid, consent: false })).toEqual({
      ok: false,
      errors: { consent: 'Нужно согласие на обработку персональных данных' },
    })
    expect(parseContact({ ...valid, rulesAccepted: false })).toEqual({
      ok: false,
      errors: { rulesAccepted: 'Нужно согласиться с правилами продажи и возврата' },
    })
  })

  it('does not take a name or phone: the order keeps only the email', () => {
    // Имя и телефон нигде не хранились — форма их больше не спрашивает, сервер не принимает.
    expect(
      parseContact({ ...valid, name: 'Степан Верховенский', phone: '+7 912 345-67-89' }),
    ).toEqual({ ok: true, contact: { email: 'a@b.ru', payment: 'card' } })
  })

  it('accepts only known payment methods', () => {
    for (const payment of ['card', 'sbp'])
      expect(parseContact({ ...valid, payment })).toMatchObject({ ok: true })
    // «В кассе театра» убрано из формы: бронь с оплатой в кассе не подключена.
    for (const payment of ['crypto', 'boxoffice'])
      expect(parseContact({ ...valid, payment })).toEqual({
        ok: false,
        errors: { payment: 'Выберите способ оплаты' },
      })
  })
})

describe('serviceFee', () => {
  it('charges a flat fee per ticket in kopecks', () => {
    expect(serviceFee(20_000, 3)).toBe(60_000)
    expect(serviceFee(20_000, 0)).toBe(0)
    expect(serviceFee(0, 5)).toBe(0)
  })

  it('takes the CMS setting first, then SERVICE_FEE_PER_TICKET_RUB, else no fee', () => {
    expect(resolveServiceFee(150, { SERVICE_FEE_PER_TICKET_RUB: '200' })).toBe(15_000)
    // 0 в CMS — «сбора нет», окружение не подставляется.
    expect(resolveServiceFee(0, { SERVICE_FEE_PER_TICKET_RUB: '200' })).toBe(0)
    expect(resolveServiceFee(null, { SERVICE_FEE_PER_TICKET_RUB: '200' })).toBe(20_000)
    expect(resolveServiceFee(undefined, { SERVICE_FEE_PER_TICKET_RUB: '99,5' })).toBe(9_950)
    expect(resolveServiceFee(null, {})).toBe(0)
    expect(serviceFeeFromEnv({})).toBe(0)
  })

  it('ignores negative, non-numeric and implausibly large values', () => {
    expect(serviceFeeKopecksFromRub(-1)).toBeNull()
    expect(serviceFeeKopecksFromRub('abc')).toBeNull()
    expect(serviceFeeKopecksFromRub(MAX_SERVICE_FEE_RUB + 1)).toBeNull()
    expect(resolveServiceFee(-5, { SERVICE_FEE_PER_TICKET_RUB: 'много' })).toBe(0)
  })

  it('describes the fee next to a price only when there is one', () => {
    expect(serviceFeeNote(0)).toBeNull()
    expect(serviceFeeNote(20_000)).toMatch(/^\+ сервисный сбор 200\s₽ за билет$/)
  })
})
