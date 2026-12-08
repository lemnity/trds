import { describe, expect, it } from 'vitest'

import {
  findPerformance,
  getShowPage,
  isWidgetUrl,
  listUpcoming,
  widgetUrlOf,
  type ShowsData,
} from '@/modules/shows'
import { performanceReadiness } from '@/payload/components/performances/readiness'

const WIDGET = 'https://tickets.example.test/widget?event=42'

const data: ShowsData = {
  venues: [{ id: 'bar', title: 'Бар', address: 'ул. Бажова, 193', kind: 'bar' }],
  shows: [
    {
      slug: 'a',
      title: 'Спектакль А',
      genre: null,
      ageLimit: 16,
      durationMinutes: 60,
      lead: 'А',
      description: [],
      credits: [],
      gallery: [],
      eventType: 'spectacle',
      posterUrl: 'https://example.test/a.jpg',
      status: 'published',
    },
  ],
  performances: [
    {
      id: 'a-1',
      showSlug: 'a',
      venueId: 'bar',
      startsAt: '2026-10-20T19:00:00+05:00',
      ticketTypes: [],
      widgetUrl: WIDGET,
    },
  ],
}
const now = new Date('2026-10-15T12:00:00+05:00')

describe('продажа через виджет', () => {
  it('принимает только https-ссылки', () => {
    expect(isWidgetUrl(WIDGET)).toBe(true)
    expect(isWidgetUrl('http://tickets.example.test/w')).toBe(false)
    expect(isWidgetUrl('javascript:alert(1)')).toBe(false)
    expect(isWidgetUrl('не ссылка')).toBe(false)
    expect(isWidgetUrl('')).toBe(false)
  })

  it('ссылка действует только в режиме «Виджет по ссылке»', () => {
    expect(widgetUrlOf({ saleMode: 'widget', widgetUrl: ` ${WIDGET} ` })).toBe(WIDGET)
    expect(widgetUrlOf({ saleMode: 'site', widgetUrl: WIDGET })).toBeNull()
    expect(widgetUrlOf({ saleMode: 'widget', widgetUrl: 'http://x.test' })).toBeNull()
  })

  it('показ с виджетом в продаже без цен; остатка и цены «от» нет', () => {
    const view = listUpcoming(data, now)[0]!
    expect(view.salesOpen).toBe(true)
    expect(view.availability).toBeNull()
    expect(view.minPriceKopecks).toBeNull()
    expect(getShowPage(data, 'a', now)?.performances[0]?.widgetUrl).toBe(WIDGET)
  })

  it('окно продаж закрывает и виджет', () => {
    const closed: ShowsData = {
      ...data,
      performances: [{ ...data.performances[0]!, salesStartsAt: '2026-10-18T10:00:00+05:00' }],
    }
    expect(listUpcoming(closed, now)[0]?.salesOpen).toBe(false)
  })

  it('оформление на сайте для показа с виджетом недоступно', () => {
    expect(findPerformance(data, 'a-1', now)).toBeNull()
  })

  it('админка: виджет со ссылкой готов к продаже без цен, без ссылки — нет', () => {
    const base = {
      ticketTypes: [],
      showStatus: 'published' as const,
      venueStatus: 'published' as const,
      performanceStatus: 'published' as const,
      now: new Date('2026-11-19T10:00:00Z'),
    }
    const performance = {
      startsAt: '2026-12-01T14:00:00.000Z',
      salesStartAt: '2026-11-18T05:00:00.000Z',
      saleMode: 'widget',
    }
    expect(
      performanceReadiness({ ...base, performance: { ...performance, widgetUrl: WIDGET } }).ready,
    ).toBe(true)
    expect(performanceReadiness({ ...base, performance }).problems).toEqual([
      'нет ссылки на виджет',
    ])
  })
})
