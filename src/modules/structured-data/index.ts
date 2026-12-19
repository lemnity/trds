import type { Contacts } from '@/modules/content'
import type { Credit, PerformanceView, Show, TicketType, Venue } from '@/modules/shows'

import { CITY, THEATRE_NAME } from './constants'

/**
 * Структурированные данные schema.org (JSON-LD) для поисковиков (Яндекс, Google) и ответов
 * ИИ-ассистентов: театр, спектакли с датами, площадками и ценами, хлебные крошки, люди, новости.
 * Только то, что уже есть на странице текстом, — разметка не должна обещать больше страницы.
 */

export { CITY, THEATRE_NAME } from './constants'
export { llmsTxt } from './llms'
const THEATRE_ID = (site: string) => `${site}/#theatre`

type Json = Record<string, unknown>

export const absoluteUrl = (site: string, url: string) =>
  /^https?:\/\//.test(url) ? url : `${site}${url.startsWith('/') ? '' : '/'}${url}`

/**
 * Описание страницы для сниппета: 120–160 знаков. Длинное — обрезается по слову, короткое —
 * дополняется городом и билетами (то, что ищут).
 */
export function metaDescription(text: string, title?: string) {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length > 160) {
    const cut = clean.slice(0, 157)
    return `${cut.slice(0, cut.lastIndexOf(' ') > 100 ? cut.lastIndexOf(' ') : 157).replace(/[,;:.—-]+$/, '')}…`
  }
  if (clean.length >= 110) return clean
  const tail = title
    ? `«${title}» в Екатеринбурге: даты, площадки и билеты на сайте модного театра TURDUS.`
    : 'Екатеринбург: даты, площадки и билеты на сайте модного театра TURDUS.'
  return clean ? `${clean.replace(/[.\s]+$/, '')}. ${tail}` : tail
}

/** Адрес площадки: в базе без города — все площадки театра в Екатеринбурге. */
const postalAddress = (street: string): Json => ({
  '@type': 'PostalAddress',
  streetAddress: street.replace(new RegExp(`^${CITY},\\s*`), ''),
  addressLocality: CITY,
  addressRegion: 'Свердловская область',
  addressCountry: 'RU',
})

/** Театр (труппа без своего здания): организация, адрес офиса, контакты, соцсети. */
export function theatreJsonLd(site: string, contacts: Contacts, logoUrl: string): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'TheaterGroup',
    '@id': THEATRE_ID(site),
    name: THEATRE_NAME,
    alternateName: ['TURDUS', 'Театр TURDUS', 'Театр Турдус', 'Модный театр Турдус'],
    url: site,
    logo: absoluteUrl(site, logoUrl),
    image: absoluteUrl(site, logoUrl),
    telephone: contacts.phone.href.replace(/^tel:/, ''),
    email: contacts.email,
    address: postalAddress(contacts.office.address),
    areaServed: { '@type': 'City', name: CITY },
    sameAs: contacts.social.map((s) => s.href),
  }
}

export function websiteJsonLd(site: string): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${site}/#website`,
    name: THEATRE_NAME,
    url: site,
    inLanguage: 'ru-RU',
    publisher: { '@id': THEATRE_ID(site) },
  }
}

export function breadcrumbsJsonLd(site: string, items: { name: string; path: string }[]): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: absoluteUrl(site, item.path),
    })),
  }
}

const place = (venue: Venue): Json => ({
  '@type': 'Place',
  name: venue.title,
  address: postalAddress(venue.address),
})

const castNames = (credits: Credit[]) => {
  const names = new Set<string>()
  for (const c of credits)
    if (/в ролях|действующие лица|исполнители/i.test(c.role) || c.entries.some((e) => e.character))
      for (const e of c.entries) for (const p of e.people) names.add(p)
  return [...names]
}

const rub = (kopecks: number) => (kopecks / 100).toFixed(2)

type EventInput = {
  view: Pick<PerformanceView, 'id' | 'startsAt' | 'venue' | 'minPriceKopecks' | 'salesOpen'> & {
    availability?: PerformanceView['availability']
    cancelled?: PerformanceView['cancelled']
  }
  show: Pick<
    Show,
    'slug' | 'title' | 'lead' | 'posterUrl' | 'durationMinutes' | 'ageLimit' | 'credits'
  > & { coverUrl?: string }
  /** Категории билетов показа — для диапазона цен; нет — только минимальная цена. */
  ticketTypes?: Pick<TicketType, 'priceKopecks'>[]
}

/** Один показ — TheaterEvent: дата, площадка, цена «от», наличие билетов, возраст, состав. */
export function theaterEventJsonLd(site: string, { view, show, ticketTypes }: EventInput): Json {
  const url = absoluteUrl(site, `/shows/${show.slug}`)
  const start = new Date(view.startsAt)
  const prices = (ticketTypes ?? []).map((t) => t.priceKopecks).filter((p) => p > 0)
  const low = prices.length ? Math.min(...prices) : view.minPriceKopecks
  const high = prices.length ? Math.max(...prices) : null
  const soldOut = view.availability?.level === 'none'
  const cast = castNames(show.credits)
  return {
    '@context': 'https://schema.org',
    '@type': 'TheaterEvent',
    '@id': `${url}#${view.id}`,
    name: show.title,
    description: show.lead,
    url,
    image: [absoluteUrl(site, show.coverUrl ?? show.posterUrl)],
    startDate: view.startsAt,
    ...(show.durationMinutes && {
      endDate: new Date(start.getTime() + show.durationMinutes * 60_000).toISOString(),
      duration: `PT${show.durationMinutes}M`,
    }),
    eventStatus: view.cancelled
      ? 'https://schema.org/EventCancelled'
      : 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    inLanguage: 'ru',
    location: place(view.venue),
    organizer: { '@id': THEATRE_ID(site) },
    performer:
      cast.length > 0
        ? cast.map((name) => ({ '@type': 'Person', name }))
        : { '@id': THEATRE_ID(site) },
    ...(show.ageLimit !== null && { typicalAgeRange: `${show.ageLimit}-` }),
    // Отменённый показ билетов не предлагает.
    ...(low !== null &&
      !view.cancelled && {
        offers: {
          '@type': high !== null && high !== low ? 'AggregateOffer' : 'Offer',
          url,
          priceCurrency: 'RUB',
          ...(high !== null && high !== low
            ? { lowPrice: rub(low), highPrice: rub(high) }
            : { price: rub(low) }),
          availability: soldOut
            ? 'https://schema.org/SoldOut'
            : view.salesOpen
              ? 'https://schema.org/InStock'
              : 'https://schema.org/PreOrder',
        },
      }),
  }
}

/** Страница спектакля без будущих показов — сама постановка (CreativeWork). */
export function playJsonLd(site: string, show: EventInput['show']): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    '@id': absoluteUrl(site, `/shows/${show.slug}#play`),
    name: show.title,
    description: show.lead,
    url: absoluteUrl(site, `/shows/${show.slug}`),
    image: absoluteUrl(site, show.coverUrl ?? show.posterUrl),
    genre: 'Театр',
    inLanguage: 'ru',
    producer: { '@id': THEATRE_ID(site) },
    ...(show.ageLimit !== null && { typicalAgeRange: `${show.ageLimit}-` }),
  }
}

/** Человек театра: имя, роль в театре, фото. */
export function personJsonLd(
  site: string,
  person: {
    slug: string
    name: string
    jobTitle?: string
    imageUrl?: string
    description?: string
  },
): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'Person',
    '@id': absoluteUrl(site, `/people/${person.slug}#person`),
    name: person.name,
    url: absoluteUrl(site, `/people/${person.slug}`),
    ...(person.jobTitle && { jobTitle: person.jobTitle }),
    ...(person.imageUrl && { image: absoluteUrl(site, person.imageUrl) }),
    ...(person.description && { description: person.description }),
    memberOf: { '@id': THEATRE_ID(site) },
  }
}

export function newsArticleJsonLd(
  site: string,
  item: { path: string; title: string; summary: string; imageUrl: string; date?: string },
): Json {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: item.title,
    description: item.summary,
    url: absoluteUrl(site, item.path),
    image: [absoluteUrl(site, item.imageUrl)],
    ...(item.date && { datePublished: item.date }),
    inLanguage: 'ru',
    author: { '@id': THEATRE_ID(site) },
    publisher: { '@id': THEATRE_ID(site) },
  }
}
