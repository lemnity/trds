import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CheckoutSummary } from '../../src/components/checkout/CheckoutSummary'

// ЗоЗПП ст. 10: сбор — отдельной строкой и в итоге; сбора нет — о нём ни слова.
const summary = (feeKopecks: number) =>
  renderToStaticMarkup(
    createElement(CheckoutSummary, {
      heading: 'Ваши места',
      lines: [{ key: 'std', title: 'Входной × 2', totalKopecks: 300_000 }],
      ticketCount: 2,
      feeKopecks,
      bonusKopecks: 0,
      accrualKopecks: null,
      totalKopecks: 300_000 + feeKopecks,
    }),
  ).replace(/[\u00a0\u202f]/g, ' ')

describe('checkout summary: service fee', () => {
  it('no fee — no fee line at all', () => {
    const html = summary(0)
    expect(html).not.toMatch(/сбор/i)
    expect(html).toContain('3 000 ₽')
  })

  it('fee > 0 — a separate line without the «preliminary» mark, included in the total', () => {
    const html = summary(40_000)
    expect(html).toContain('Сервисный сбор × 2')
    expect(html).toContain('400 ₽')
    expect(html).toContain('3 400 ₽')
    expect(html).not.toContain('предварительно')
  })
})
