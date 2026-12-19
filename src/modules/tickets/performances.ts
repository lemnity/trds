import type { ShowsData } from '@/modules/shows/types'

/**
 * Что билет знает о показе: спектакль, время, площадка. В билете хранится только `performance_id`
 * (ядро продаж не копирует контент CMS), поэтому данные показа берутся из источника афиши.
 * Прошедшие показы тоже ищутся — для вкладки «Прошедшие».
 */
export type PerformanceInfo = {
  showTitle: string
  showSlug: string
  /** ISO 8601 со смещением театра. */
  startsAt: string
  durationMinutes: number | null
  venue: { title: string; address: string } | null
  /** Возрастное ограничение (ФЗ-436): снимок при покупке, у старых заказов — из афиши. */
  ageLimit: number | null
  /** Показ отменён театром (из афиши): причина и текст для зрителей. */
  cancelled?: { reason: string; note: string | null } | null
}

export type PerformanceLookup = (performanceId: string) => PerformanceInfo | null

/** Длительность по умолчанию для «прошёл ли показ» и календаря, если театр её не указал. */
export const DEFAULT_DURATION_MINUTES = 180

export const performanceLookupFrom = (data: ShowsData): PerformanceLookup => {
  const shows = new Map(data.shows.map((s) => [s.slug, s]))
  const venues = new Map(data.venues.map((v) => [v.id, v]))
  const performances = new Map(data.performances.map((p) => [p.id, p]))
  return (id) => {
    const p = performances.get(id)
    const show = p && shows.get(p.showSlug)
    if (!p || !show) return null
    const venue = venues.get(p.venueId)
    return {
      showTitle: show.title,
      showSlug: show.slug,
      startsAt: p.startsAt,
      durationMinutes: show.durationMinutes,
      venue: venue ? { title: venue.title, address: venue.address } : null,
      ageLimit: show.ageLimit,
      cancelled: p.cancelled ? { reason: p.cancelled.reason, note: p.cancelled.note } : null,
    }
  }
}

const BAR_LABELS: Record<string, string> = { b1: 'Барная стойка', b2: 'Стойка у сцены' }

/**
 * Подпись места из id схемы зала: `r3-s12` — «Ряд 3, место 12», `t8-s3` — «Стол 8, место 3»,
 * `b1-s2` — «Барная стойка, место 2» (бар «Дом Культуры»); иной формат — как есть.
 */
export const seatLabel = (seatId: string | null) => {
  if (!seatId) return null
  const m = /^([rtb])(\d+)-s(\d+)$/.exec(seatId)
  if (!m) return seatId
  const [, kind, group, seat] = m
  if (kind === 'r') return `Ряд ${group}, место ${seat}`
  if (kind === 't') return `Стол ${group}, место ${seat}`
  return `${BAR_LABELS[`b${group}`] ?? `Стойка ${group}`}, место ${seat}`
}

/** Окончание показа: начало + длительность (или значение по умолчанию). */
export const performanceEnd = (info: Pick<PerformanceInfo, 'startsAt' | 'durationMinutes'>) =>
  new Date(
    new Date(info.startsAt).getTime() + (info.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000,
  )

/** Снимок показа из позиции заказа (`commerce_order_items.*_snapshot`). */
export type ShowSnapshot = {
  showTitle: string
  showSlug: string
  startsAt: Date
  venue: { title: string; address: string } | null
  /** null — позиция до снимка возраста: берётся из афиши. */
  ageLimit: number | null
}

/** Снимок из колонок позиции; неполный (позиции до снимков) — null. */
export const snapshotFromColumns = (c: {
  showTitleSnapshot: string | null
  showSlugSnapshot: string | null
  startsAtSnapshot: Date | null
  venueTitleSnapshot: string | null
  venueAddressSnapshot: string | null
  ageLimitSnapshot?: number | null
}): ShowSnapshot | null =>
  c.showTitleSnapshot && c.startsAtSnapshot
    ? {
        showTitle: c.showTitleSnapshot,
        showSlug: c.showSlugSnapshot ?? '',
        startsAt: c.startsAtSnapshot,
        venue:
          c.venueTitleSnapshot !== null
            ? { title: c.venueTitleSnapshot, address: c.venueAddressSnapshot ?? '' }
            : null,
        ageLimit: c.ageLimitSnapshot ?? null,
      }
    : null

/**
 * Данные показа для билета: сначала снимок на момент покупки (не зависит от CMS, демо-данных
 * и доступности Payload — так работает worker), длительность — из афиши, если она доступна;
 * возраст — из снимка, у позиций до снимка возраста — из афиши (worker без афиши — не показан).
 * Снимка нет (старые заказы) — из афиши.
 */
export const performanceInfoFor = (
  performanceId: string,
  snapshot: ShowSnapshot | null,
  lookup: PerformanceLookup,
): PerformanceInfo | null => {
  const live = lookup(performanceId)
  if (!snapshot) return live
  return {
    showTitle: snapshot.showTitle,
    showSlug: snapshot.showSlug || live?.showSlug || '',
    startsAt: snapshot.startsAt.toISOString(),
    durationMinutes: live?.durationMinutes ?? null,
    venue: snapshot.venue,
    // Заказы до снимка возраста — текущее значение спектакля (если показ есть в афише).
    ageLimit: snapshot.ageLimit ?? live?.ageLimit ?? null,
    cancelled: live?.cancelled ?? null,
  }
}

/** Источник афиши недоступен (worker без Payload) — только снимки. */
export const noPerformanceLookup: PerformanceLookup = () => null
