import { describe, expect, it } from 'vitest'

import { aboutTheatre, contacts, schoolPrograms } from '../../src/modules/content'
import { demoShowsData, getShowPage, listUpcoming } from '../../src/modules/shows'
import {
  absoluteUrl,
  breadcrumbsJsonLd,
  llmsTxt,
  metaDescription,
  theaterEventJsonLd,
  theatreJsonLd,
} from '../../src/modules/structured-data'
import { LEGACY_REDIRECTS } from '../../src/lib/legacy-redirects'

// Разметка schema.org и /llms.txt: то, по чему Яндекс, Google и ИИ-ассистенты узнают театр,
// спектакли, даты, площадки и цены.
const SITE = 'https://teatrturdus.ru'

describe('theatreJsonLd', () => {
  it('театр: город, адрес без повторного города, телефон в формате tel, соцсети', () => {
    const t = theatreJsonLd(SITE, contacts, '/apple-icon.png')
    expect(t).toMatchObject({
      '@type': 'TheaterGroup',
      '@id': `${SITE}/#theatre`,
      telephone: '+79826575426',
      logo: `${SITE}/apple-icon.png`,
      address: { addressLocality: 'Екатеринбург', addressCountry: 'RU' },
    })
    expect((t.address as { streetAddress: string }).streetAddress).not.toMatch(/^Екатеринбург/)
    expect(t.sameAs).toEqual(contacts.social.map((s) => s.href))
  })
})

describe('theaterEventJsonLd', () => {
  const now = new Date(demoShowsData.performances[0]!.startsAt)
  now.setDate(now.getDate() - 1)
  const view = listUpcoming(demoShowsData, now)[0]!
  const show = demoShowsData.shows.find((s) => s.slug === view.show.slug)!

  it('событие: дата со смещением, площадка с городом, организатор — театр', () => {
    const e = theaterEventJsonLd(SITE, { view, show })
    expect(e).toMatchObject({
      '@type': 'TheaterEvent',
      name: show.title,
      startDate: view.startsAt,
      url: `${SITE}/shows/${show.slug}`,
      eventStatus: 'https://schema.org/EventScheduled',
      location: {
        '@type': 'Place',
        name: view.venue.title,
        address: { addressLocality: 'Екатеринбург' },
      },
      organizer: { '@id': `${SITE}/#theatre` },
    })
  })

  it('цена: одна — Offer, несколько категорий — AggregateOffer; рубли, не копейки', () => {
    const one = theaterEventJsonLd(SITE, {
      view: { ...view, minPriceKopecks: 150000, salesOpen: true },
      show,
      ticketTypes: [{ priceKopecks: 150000 }],
    })
    expect(one.offers).toMatchObject({ '@type': 'Offer', price: '1500.00', priceCurrency: 'RUB' })
    const many = theaterEventJsonLd(SITE, {
      view: { ...view, salesOpen: true },
      show,
      ticketTypes: [{ priceKopecks: 150000 }, { priceKopecks: 250000 }],
    })
    expect(many.offers).toMatchObject({
      '@type': 'AggregateOffer',
      lowPrice: '1500.00',
      highPrice: '2500.00',
      availability: 'https://schema.org/InStock',
    })
  })

  it('без цены (виджет, продажи не открыты) — без offers; распродано — SoldOut', () => {
    expect(
      theaterEventJsonLd(SITE, { view: { ...view, minPriceKopecks: null }, show }).offers,
    ).toBeUndefined()
    const sold = theaterEventJsonLd(SITE, {
      view: {
        ...view,
        minPriceKopecks: 100000,
        salesOpen: true,
        availability: { available: 0, capacity: 10, level: 'none' },
      },
      show,
    })
    expect(sold.offers).toMatchObject({ availability: 'https://schema.org/SoldOut' })
  })

  it('страница спектакля даёт событие на каждый будущий показ', () => {
    const page = getShowPage(demoShowsData, show.slug, now)!
    const events = page.performances.map((p) => theaterEventJsonLd(SITE, { view: p, show }))
    expect(new Set(events.map((e) => e['@id'])).size).toBe(page.performances.length)
  })
})

describe('breadcrumbs, absoluteUrl, metaDescription', () => {
  it('крошки по порядку с абсолютными адресами', () => {
    const b = breadcrumbsJsonLd(SITE, [
      { name: 'Главная', path: '/' },
      { name: 'Афиша', path: '/afisha' },
    ])
    expect(b.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Афиша', item: `${SITE}/afisha` },
    ])
    expect(absoluteUrl(SITE, 'https://cdn.test/a.jpg')).toBe('https://cdn.test/a.jpg')
  })

  it('описание: длинное обрезается до 160 по слову, короткое дополняется городом', () => {
    const long = metaDescription('слово '.repeat(60))
    expect(long.length).toBeLessThanOrEqual(160)
    expect(long.endsWith('…')).toBe(true)
    const short = metaDescription('Комедия о любви.', 'Восемь')
    expect(short).toContain('Екатеринбург')
    expect(short.length).toBeLessThanOrEqual(160)
  })
})

describe('llmsTxt', () => {
  it('справка: город, контакты, репертуар и ближайшие показы со ссылками на сайт', () => {
    const now = new Date(demoShowsData.performances[0]!.startsAt)
    now.setDate(now.getDate() - 1)
    const text = llmsTxt(SITE, { data: demoShowsData, contacts, about: aboutTheatre }, now)
    expect(text.startsWith('# Модный театр TURDUS (Турдус), Екатеринбург')).toBe(true)
    expect(text).toContain(contacts.phone.display)
    expect(text).toContain('## Ближайшие показы')
    expect(text).toContain(`${SITE}/shows/`)
    expect(text).not.toContain('undefined')
  })
})

describe('LEGACY_REDIRECTS', () => {
  it('старые адреса ведут на существующие разделы, без петель и повторов', () => {
    const sources = LEGACY_REDIRECTS.map(([from]) => from)
    expect(new Set(sources).size).toBe(sources.length)
    for (const [from, to] of LEGACY_REDIRECTS) {
      expect(from).not.toBe(to)
      expect(to).toMatch(/^\/(afisha|repertoire|school(\/[\w-]+)?|troupe|corporate|shows\/[\w-]+)$/)
    }
    const slugs = new Set(demoShowsData.shows.map((s) => s.slug))
    for (const [, to] of LEGACY_REDIRECTS)
      if (to.startsWith('/shows/')) expect(slugs).toContain(to.slice('/shows/'.length))
    const programs = new Set(schoolPrograms.map((p) => p.slug))
    for (const [, to] of LEGACY_REDIRECTS)
      if (to.startsWith('/school/')) expect(programs).toContain(to.slice('/school/'.length))
  })
})
