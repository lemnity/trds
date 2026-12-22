import type {
  Archive as CmsArchive,
  Media as CmsMedia,
  Performance as CmsPerformance,
  Person as CmsPerson,
  Show as CmsShow,
  TicketType as CmsTicketType,
  Venue as CmsVenue,
} from '@/payload-types'

import {
  getZonePlan,
  layoutOfPricing,
  parseSeatPricing,
  pricesOf,
  zoneColorsOf,
  zoneTicketTypes,
  type SeatPricing,
} from '@/modules/seating'

import {
  CAST_ROLE,
  type ArchivedShow,
  type Credit,
  type CreditEntry,
  type Performance,
  type Show,
  type ShowTeaser,
  type ShowsData,
  type TicketType,
  type Venue,
} from './types'
import { videoEmbedUrl, videoService } from '../content/embed'
import { widgetUrlOf } from './widget'

/**
 * Документы Payload → read model афиши (те же типы, что у демо-набора). Чистые функции:
 * запросы к CMS — в @/modules/site-data. На вход — только опубликованное (draft: false и
 * доступ `publishedOrStaff`); связи на неопубликованные записи приходят id и отбрасываются.
 */

type Ref<T> = number | T | null | undefined

const obj = <T>(ref: Ref<T>): T | null => (ref && typeof ref === 'object' ? ref : null)

export const mediaUrl = (ref: Ref<CmsMedia>) => obj(ref)?.url ?? undefined

/** Файл из «Медиа», иначе временный адрес со старого сайта. */
export const imageOf = (media: Ref<CmsMedia>, legacyUrl: string | null | undefined) =>
  mediaUrl(media) ?? (legacyUrl || undefined)

/** Галерея: файлы из «Медиа» (массовая загрузка), затем строки с адресами старого сайта. */
export const galleryOf = (
  files: Ref<CmsMedia>[] | null | undefined,
  legacy: { image?: Ref<CmsMedia>; imageUrl?: string | null }[] | null | undefined,
): string[] =>
  [
    ...(files ?? []).map((f) => mediaUrl(f)),
    ...(legacy ?? []).map((g) => imageOf(g.image, g.imageUrl)),
  ].filter((u): u is string => !!u)

/** Абзацы: разделитель — пустая строка. */
export const paragraphs = (text: string | null | undefined): string[] =>
  (text ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean)

const focusOf = (media: Ref<CmsMedia>) => {
  const m = obj(media)
  return typeof m?.focalX === 'number' && typeof m.focalY === 'number'
    ? `${m.focalX}% ${m.focalY}%`
    : undefined
}

type CmsCredits = CmsShow['credits']
type CmsCast = CmsShow['cast']
type CmsEntry = { character?: string | null; people?: (number | CmsPerson)[] | null }

const entryOf = (e: CmsEntry): CreditEntry => ({
  ...(e.character ? { character: e.character } : {}),
  people: (e.people ?? []).map((p) => obj<CmsPerson>(p)?.name).filter((n): n is string => !!n),
})

/** Создатели (`credits`), затем действующие лица (`cast`) одной строкой `CAST_ROLE`. */
export const creditsOf = (credits: CmsCredits, cast?: CmsCast): Credit[] => {
  const crew = (credits ?? []).map((c) => ({
    role: c.role,
    entries: (c.entries ?? []).map(entryOf).filter((e) => e.people.length > 0),
  }))
  const actors = {
    role: CAST_ROLE,
    entries: (cast ?? []).map(entryOf).filter((e) => e.people.length > 0),
  }
  return [...crew, actors].filter((c) => c.entries.length > 0)
}

const dateOnly = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : undefined)

/** UTC из CMS → ISO со смещением театра (Екатеринбург, UTC+5 без перехода на летнее время). */
export const THEATRE_OFFSET = '+05:00'
export const toTheatreIso = (utc: string) => {
  const local = new Date(new Date(utc).getTime() + 5 * 3_600_000).toISOString()
  return `${local.slice(0, 19)}${THEATRE_OFFSET}`
}

/** Тизер: видео из «Медиа» (только video/*), иначе ссылка на известный сервис; иначе нет. */
export const teaserOf = (doc: Pick<CmsShow, 'teaserFile' | 'teaserUrl'>): ShowTeaser | null => {
  const file = obj(doc.teaserFile)
  if (file?.url && file.mimeType?.startsWith('video/'))
    return { kind: 'file', src: file.url, mimeType: file.mimeType }
  const src = doc.teaserUrl ? videoEmbedUrl(doc.teaserUrl) : null
  const service = src ? videoService(src) : null
  return src && service ? { kind: 'embed', src, service: service.name } : null
}

export const showFromCms = (doc: CmsShow): Show | null => {
  const gallery = galleryOf(doc.galleryFiles, doc.gallery)
  const posterUrl = imageOf(doc.poster, doc.posterUrl) ?? imageOf(doc.cover, doc.coverUrl)
  if (!doc.slug || !posterUrl) return null
  const coverUrl = imageOf(doc.cover, doc.coverUrl)
  const previewUrl = imageOf(doc.preview, doc.previewUrl)
  const coverFocus = doc.coverFocus || focusOf(doc.cover)
  const seoImage = mediaUrl(doc.seo?.image)
  const teaser = teaserOf(doc)
  return {
    slug: doc.slug,
    title: doc.title,
    genre: doc.genre ?? null,
    ageLimit: doc.ageLimit ?? null,
    durationMinutes: doc.durationMinutes ?? null,
    intermission: doc.intermission ?? false,
    lead: doc.lead,
    description: paragraphs(doc.description),
    credits: creditsOf(doc.credits, doc.cast),
    eventType: doc.eventType,
    ...(doc.premiere && { premiere: true }),
    ...(doc.heroSlide && { heroSlide: true }),
    ...(doc.heroBadge?.trim() && { heroBadge: doc.heroBadge.trim() }),
    announcedAt: dateOnly(doc.announcedAt) ?? dateOnly(doc.createdAt),
    ...(doc.pushkinCard && { pushkinCard: true }),
    ...(doc.studentOffer && { studentOffer: true }),
    gallery,
    posterUrl,
    ...(coverUrl && { coverUrl }),
    ...(coverFocus && { coverFocus }),
    ...(previewUrl && { previewUrl }),
    ...(teaser && { teaser }),
    ...((doc.seo?.title || doc.seo?.description || seoImage) && {
      seo: {
        ...(doc.seo?.title && { title: doc.seo.title }),
        ...(doc.seo?.description && { description: doc.seo.description }),
        ...(seoImage && { imageUrl: seoImage }),
      },
    }),
    status: 'published',
  }
}

export const venueFromCms = (doc: CmsVenue): Venue => ({
  id: doc.code,
  title: doc.title,
  address: doc.address,
  kind: doc.kind,
})

export const ticketTypeFromCms = (doc: CmsTicketType): TicketType => ({
  id: doc.code,
  title: doc.title,
  priceKopecks: doc.priceKopecks,
  capacity: doc.capacity,
  ...(doc.placeholder && { placeholder: true }),
  ...(doc.promo && { promo: true }),
})

/** Цены мест показа: битый JSON (не прошёл бы валидацию поля) — как «цены не заданы». */
const seatPricingOf = (value: unknown, planId?: string | null): SeatPricing | null => {
  const parsed = parseSeatPricing(value, planId)
  return parsed.ok ? parsed.pricing : null
}

export const performanceFromCms = (
  doc: CmsPerformance,
  ticketTypes: CmsTicketType[],
): Performance | null => {
  const show = obj<CmsShow>(doc.show)
  const venue = obj<CmsVenue>(doc.venue)
  if (!doc.code || !show?.slug || !venue) return null
  const widgetUrl = widgetUrlOf(doc)
  const pricing = seatPricingOf(doc.seating?.pricing, doc.seating?.planId)
  const layout = layoutOfPricing(pricing)
  const zonePlan = doc.seating?.planId ? getZonePlan(doc.seating.planId) : null
  const zoneTypes = zonePlan
    ? zoneTicketTypes(zonePlan, pricing, doc.seating?.pricesPlaceholder === true)
    : []
  const zoneIds = new Set(zoneTypes.map((t) => t.id))
  const seating =
    doc.seating?.planId && !zonePlan
      ? {
          planId: doc.seating.planId,
          pricesKopecks: pricesOf(pricing),
          ...(doc.seating.pricesPlaceholder && { pricesPlaceholder: true }),
          unavailableSeatIds: doc.seating.unavailableSeatIds ?? [],
          ...(layout && { layout }),
        }
      : undefined
  return {
    id: doc.code,
    showSlug: show.slug,
    venueId: venue.code,
    startsAt: toTheatreIso(doc.startsAt),
    ticketTypes: [
      ...ticketTypes.map(ticketTypeFromCms).filter((t) => !zoneIds.has(t.id)),
      ...zoneTypes,
    ],
    ...(seating && { seating }),
    ...(zonePlan && { zonePlanId: zonePlan.id }),
    ...(zonePlan &&
      Object.keys(zoneColorsOf(pricing)).length > 0 && { zoneColors: zoneColorsOf(pricing) }),
    ...(doc.salesStartAt && { salesStartsAt: toTheatreIso(doc.salesStartAt) }),
    ...(doc.salesEndAt && { salesEndsAt: toTheatreIso(doc.salesEndAt) }),
    ...(widgetUrl && { widgetUrl }),
    ...(doc.cancellation?.status === 'cancelled' && {
      cancelled: {
        at: doc.cancellation.cancelledAt ? toTheatreIso(doc.cancellation.cancelledAt) : null,
        reason: doc.cancellation.reason?.trim() || 'Показ отменён театром',
        note: doc.cancellation.publicNote?.trim() || null,
      },
    }),
  }
}

export const archivedFromCms = (doc: CmsArchive): ArchivedShow | null => {
  const posterUrl = imageOf(doc.poster, doc.posterUrl)
  if (!doc.slug || !posterUrl) return null
  return {
    slug: doc.slug,
    title: doc.title,
    genre: doc.genre ?? null,
    posterUrl,
    credits: creditsOf(doc.credits, doc.cast),
  }
}

export type CmsShowsDocs = {
  shows: CmsShow[]
  venues: CmsVenue[]
  performances: CmsPerformance[]
  ticketTypes: CmsTicketType[]
  archive: CmsArchive[]
  /**
   * «Настройки сайта» → «Сервисный сбор за билет, ₽» (как в CMS, без проверки). Сбор итогом
   * считает `@/modules/site-data` (`resolveServiceFee`: CMS → окружение → 0).
   */
  serviceFeeRub?: number | null
  /** «Настройки сайта» → спектакли, снятые галочкой в админке «Репертуар» (id или документы). */
  repertoireHidden?: (number | { id: number })[] | null
}

const performanceId = (t: CmsTicketType) =>
  typeof t.performance === 'object' ? t.performance?.id : t.performance

/** Собирает ShowsData: показы — только опубликованных спектаклей на опубликованных площадках. */
export const showsDataFromCms = (docs: CmsShowsDocs): ShowsData => {
  const hidden = new Set(
    (docs.repertoireHidden ?? []).map((h) => (typeof h === 'number' ? h : h.id)),
  )
  const shows = docs.shows
    .map((doc) => {
      const show = showFromCms(doc)
      return show && hidden.has(doc.id) ? { ...show, hiddenFromRepertoire: true } : show
    })
    .filter((s): s is Show => s !== null)
  const venues = docs.venues.map(venueFromCms)
  const typesBy = new Map<number, CmsTicketType[]>()
  for (const t of [...docs.ticketTypes].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
    const id = performanceId(t)
    if (typeof id === 'number') typesBy.set(id, [...(typesBy.get(id) ?? []), t])
  }
  const performances = docs.performances
    .map((p) => performanceFromCms(p, typesBy.get(p.id) ?? []))
    .filter((p): p is Performance => p !== null)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  const archive = docs.archive.map(archivedFromCms).filter((a): a is ArchivedShow => a !== null)
  return { venues, shows, performances, archive }
}
