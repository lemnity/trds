import { describe, expect, it, vi } from 'vitest'

import {
  applyWidgetStock,
  availabilityText,
  listUpcoming,
  ticketscloudEventId,
  widgetEventIds,
  type ShowsData,
} from '@/modules/shows'
import { createSiteData, type CmsReader } from '@/modules/site-data'
import { createTicketscloudStock, parseEvents } from '@/modules/ticketscloud'

// Остатки Ticketscloud у показов, которые продаёт виджет: «Билетов нет», когда всё продано.
const EVENT = '6ad8d4fb8f9fd287343a47e7'
const WIDGET = `https://ticketscloud.com/v1/widgets/common?event=${EVENT}&token=t&lang=ru`
const KEY = 'test-key-not-real'

const event = (id: string, amount: number, vacant: number) => ({
  id,
  status: 'public',
  tickets_amount: amount,
  tickets_amount_vacant: vacant,
})

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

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
      startsAt: '2026-12-25T19:00:00+05:00',
      ticketTypes: [],
      widgetUrl: WIDGET,
    },
  ],
}
const NOW = new Date('2026-12-20T12:00:00+05:00')

describe('id события из ссылки виджета', () => {
  it('берёт event у ссылок Ticketscloud', () => {
    expect(ticketscloudEventId(WIDGET)).toBe(EVENT)
    expect(ticketscloudEventId(`https://widget.ticketscloud.ru/?event=${EVENT}`)).toBe(EVENT)
  })
  it('чужой адрес, нет id или кривой id — null', () => {
    expect(ticketscloudEventId(`https://tickets.example.test/w?event=${EVENT}`)).toBeNull()
    expect(ticketscloudEventId('https://ticketscloud.com/v1/widgets/common')).toBeNull()
    expect(ticketscloudEventId('https://ticketscloud.com/w?event=../../x')).toBeNull()
    expect(ticketscloudEventId('не ссылка')).toBeNull()
    expect(ticketscloudEventId(undefined)).toBeNull()
  })
  it('события только будущих показов, без повторов', () => {
    const past = { ...data.performances[0]!, id: 'a-0', startsAt: '2026-12-01T19:00:00+05:00' }
    const twin = { ...data.performances[0]!, id: 'a-2' }
    expect(
      widgetEventIds({ ...data, performances: [past, ...data.performances, twin] }, NOW),
    ).toEqual([EVENT])
  })
})

describe('индикатор у показа через виджет', () => {
  const viewWith = (available: number, capacity = 10) =>
    listUpcoming(applyWidgetStock(data, new Map([[EVENT, { capacity, available }]])), NOW)[0]!

  it('всё продано — «Билетов нет»', () => {
    const view = viewWith(0)
    expect(view.availability).toEqual({ available: 0, capacity: 10, level: 'none' })
    expect(availabilityText(view.availability, view.salesOpen)).toBe('Билетов нет')
  })
  it('мало — «Осталось N билетов», много — «Свободно N из M»', () => {
    expect(availabilityText(viewWith(2).availability, true)).toBe('Осталось 2 билета')
    expect(availabilityText(viewWith(54, 60).availability, true)).toBe('Свободно 54 из 60')
  })
  it('нет данных — как раньше: «Билеты в продаже» без индикатора', () => {
    const view = listUpcoming(applyWidgetStock(data, new Map()), NOW)[0]!
    expect(view.availability).toBeNull()
    expect(availabilityText(view.availability, view.salesOpen)).toBe('Билеты в продаже')
  })
  it('продажа закрыта окном — остатка не показываем', () => {
    const closed: ShowsData = {
      ...data,
      performances: [{ ...data.performances[0]!, salesStartsAt: '2026-12-22T10:00:00+05:00' }],
    }
    const view = listUpcoming(
      applyWidgetStock(closed, new Map([[EVENT, { capacity: 10, available: 0 }]])),
      NOW,
    )[0]!
    expect(view.availability).toBeNull()
  })
})

describe('ответ API Ticketscloud', () => {
  it('остатки по id; без билетов и с мусором — пропускаем', () => {
    const stock = parseEvents([
      event(EVENT, 10, 0),
      event('b'.repeat(24), 60, 54),
      event('c'.repeat(24), 0, 0),
      { id: 'd'.repeat(24), tickets_amount: '10', tickets_amount_vacant: 5 },
      { id: 'e'.repeat(24), tickets_amount: 5, tickets_amount_vacant: 9 },
      null,
    ])
    expect([...stock]).toEqual([
      [EVENT, { capacity: 10, available: 0 }],
      ['b'.repeat(24), { capacity: 60, available: 54 }],
      ['e'.repeat(24), { capacity: 5, available: 5 }],
    ])
    expect(parseEvents({ error: 'x' }).size).toBe(0)
  })
})

describe('кэш остатков', () => {
  const setup = (responses: (() => Response | Promise<Response>)[]) => {
    let t = 0
    const calls: { url: string; auth: string | null }[] = []
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') })
      const next = responses.shift()
      if (!next) throw new Error('нет ответа')
      return next()
    }) as unknown as typeof globalThis.fetch
    const logger = { warn: vi.fn() }
    const read = createTicketscloudStock({
      apiKey: KEY,
      fetch,
      now: () => t,
      logger,
      ttlMs: 60_000,
      staleMs: 600_000,
      retryMs: 30_000,
    })
    return { read, calls, logger, tick: (ms: number) => (t += ms) }
  }

  it('ключ в заголовке «key …», минута — без повторного запроса', async () => {
    const { read, calls, tick } = setup([() => okJson([event(EVENT, 10, 3)])])
    expect((await read()).get(EVENT)).toEqual({ capacity: 10, available: 3 })
    tick(59_000)
    await read()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.auth).toBe(`key ${KEY}`)
    expect(calls[0]!.url).toBe(
      'https://ticketscloud.com/v1/services/simple/events?page_size=100&page=1',
    )
  })

  it('листает страницы, пока страница полная', async () => {
    const full = Array.from({ length: 100 }, (_, i) =>
      event(i.toString(16).padStart(24, '0'), 5, 5),
    )
    const { read, calls } = setup([() => okJson(full), () => okJson([event(EVENT, 10, 0)])])
    const stock = await read()
    expect(calls.map((c) => c.url.split('page=')[1])).toEqual(['1', '2'])
    expect(stock.size).toBe(101)
  })

  it('сбой — последний удачный список, пауза перед новой попыткой, ключа в логе нет', async () => {
    const { read, calls, logger, tick } = setup([
      () => okJson([event(EVENT, 10, 3)]),
      () => new Response('nope', { status: 503 }),
      () => okJson([event(EVENT, 10, 0)]),
    ])
    await read()
    tick(61_000)
    expect((await read()).get(EVENT)?.available).toBe(3)
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(String(logger.warn.mock.calls[0]![0])).toContain('HTTP 503')
    expect(String(logger.warn.mock.calls[0]![0])).not.toContain(KEY)
    tick(10_000)
    await read()
    expect(calls).toHaveLength(2)
    tick(30_000)
    expect((await read()).get(EVENT)?.available).toBe(0)
    expect(calls).toHaveLength(3)
  })

  it('слишком старый список не показываем: остаток неизвестен', async () => {
    const { read, tick } = setup([() => okJson([event(EVENT, 10, 3)])])
    await read()
    tick(700_000)
    expect((await read()).size).toBe(0)
  })

  it('одновременные рендеры — один запрос', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { read, calls } = setup([
      async () => {
        await gate
        return okJson([event(EVENT, 10, 1)])
      },
    ])
    const both = Promise.all([read(), read()])
    release()
    const [a, b] = await both
    expect(calls).toHaveLength(1)
    expect(a.get(EVENT)).toEqual(b.get(EVENT))
  })
})

describe('site-data: остатки виджета на афише', () => {
  const reader = async (): Promise<CmsReader> => ({
    showsDocs: async () => {
      throw new Error('не используется')
    },
    contentDocs: async () => {
      throw new Error('не используется')
    },
    countAllShows: async () => 1,
  })

  it('без читателя или без показов через виджет Ticketscloud не спрашиваем', async () => {
    const widgetStock = vi.fn(async () => new Map())
    const site = createSiteData({
      reader,
      widgetStock,
      env: { CONTENT_SOURCE: 'demo' },
      now: () => NOW,
    })
    await site.loadSiteShows()
    expect(widgetStock).not.toHaveBeenCalled()
  })
})
