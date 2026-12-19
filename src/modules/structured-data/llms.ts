import { formatRub } from '@/lib/money'
import type { AboutPage, Contacts } from '@/modules/content'
import {
  EVENT_TYPE_LABELS,
  formatAge,
  formatDuration,
  formatPerformanceDate,
  listPublishedShows,
  listUpcoming,
  type ShowsData,
} from '@/modules/shows'

import { CITY, THEATRE_NAME } from './constants'

/** Ближайших показов в справке — не больше. */
const UPCOMING_LIMIT = 40

/**
 * /llms.txt — справка о театре для ИИ-ассистентов (формат llmstxt.org): кто, где, как связаться,
 * что идёт и когда, где площадки. Только факты с сайта, ссылки — на страницы сайта.
 */
export function llmsTxt(
  site: string,
  { data, contacts, about }: { data: ShowsData; contacts: Contacts; about: AboutPage },
  now: Date,
): string {
  const link = (path: string) => `${site}${path}`
  const shows = listPublishedShows(data)
  const upcoming = listUpcoming(data, now).slice(0, UPCOMING_LIMIT)
  const venues = data.venues.filter((v) => upcoming.some((p) => p.venue.id === v.id))

  const showLine = (s: (typeof shows)[number]) => {
    const facts = [
      s.genre ?? EVENT_TYPE_LABELS[s.eventType],
      formatAge(s.ageLimit),
      formatDuration(s.durationMinutes, s.intermission),
      s.pushkinCard ? 'по Пушкинской карте' : null,
    ].filter(Boolean)
    return `- [${s.title}](${link(`/shows/${s.slug}`)}): ${facts.join(', ')}. ${s.lead}`
  }

  const performanceLine = (p: (typeof upcoming)[number]) => {
    const d = formatPerformanceDate(p.startsAt)
    const fee =
      p.serviceFeeKopecks > 0 ? ` + сервисный сбор ${formatRub(p.serviceFeeKopecks)} за билет` : ''
    const price =
      p.minPriceKopecks !== null ? `, билеты от ${formatRub(p.minPriceKopecks)}${fee}` : ''
    return `- ${d.longDate}, ${d.time} — [${p.show.title}](${link(`/shows/${p.show.slug}`)}), ${p.venue.title} (${p.venue.address})${price}`
  }

  return [
    `# ${THEATRE_NAME} (Турдус), ${CITY}`,
    '',
    `> ${about.lead} Театр без постоянной сцены: спектакли идут на неординарных площадках Екатеринбурга — в барах, ресторанах, лофтах, квартирах и на улицах города. Билеты продаются на сайте театра.`,
    '',
    ...about.paragraphs,
    '',
    '## Контакты',
    `- Город: ${CITY}`,
    `- Офис: ${contacts.office.address}. ${contacts.office.hours}`,
    `- Телефон: ${contacts.phone.display}`,
    `- Почта: ${contacts.email}`,
    ...contacts.social.map((s) => `- ${s.name}: ${s.href}`),
    '',
    '## Ближайшие показы',
    `Время — екатеринбургское (UTC+5). Полная афиша: ${link('/afisha')}`,
    ...(upcoming.length
      ? upcoming.map(performanceLine)
      : ['- Даты новых показов — на странице афиши.']),
    '',
    '## Репертуар',
    ...shows.map(showLine),
    '',
    ...(venues.length
      ? ['## Площадки', ...venues.map((v) => `- ${v.title}: ${CITY}, ${v.address}`), '']
      : []),
    '## Разделы сайта',
    `- [Афиша](${link('/afisha')}): все ближайшие спектакли с датами, площадками и ценами`,
    `- [Репертуар](${link('/repertoire')}): спектакли, которые идут сейчас, и архив`,
    `- [Площадки](${link('/venues')}): где играет театр`,
    `- [Труппа](${link('/troupe')}) и [руководство](${link('/leadership')})`,
    `- [Актёрская школа для взрослых](${link('/school')})`,
    `- [Спектакль на корпоратив или частное событие](${link('/corporate')})`,
    `- [Новости](${link('/news')})`,
    `- [Контакты](${link('/contacts')})`,
    '',
  ].join('\n')
}
