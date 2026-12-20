/**
 * Продажа через виджет билетной системы: в показе вместо схемы зала и категорий — ссылка,
 * кнопка «Купить билет» открывает её в окне на сайте. Только https: страница сайта открыта
 * по https, а иначе браузер не покажет виджет.
 */
export const isWidgetUrl = (value: string | null | undefined): value is string => {
  if (!value) return false
  try {
    return new URL(value.trim()).protocol === 'https:'
  } catch {
    return false
  }
}

/** Ссылка виджета показа, если выбран режим «Виджет по ссылке» и ссылка годная. */
export const widgetUrlOf = (doc: {
  saleMode?: string | null
  widgetUrl?: string | null
}): string | null =>
  doc.saleMode === 'widget' && isWidgetUrl(doc.widgetUrl) ? doc.widgetUrl.trim() : null

/**
 * Id события Ticketscloud из ссылки виджета (`…/v1/widgets/common?event=<id>&…`): по нему
 * сайт находит остаток билетов в API Ticketscloud. Чужой адрес или нет id — `null`.
 */
export const ticketscloudEventId = (url: string | null | undefined): string | null => {
  if (!url) return null
  try {
    const parsed = new URL(url)
    if (!/(^|\.)ticketscloud\.(com|ru|org)$/.test(parsed.hostname)) return null
    const id = parsed.searchParams.get('event')?.trim()
    return id && /^[a-f0-9]{24}$/i.test(id) ? id : null
  } catch {
    return null
  }
}

/** Метки рекламы, которые tcwidget.js Ticketscloud переносит со страницы в виджет. */
export const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
] as const

export type Utm = Partial<Record<(typeof UTM_KEYS)[number], string>>

/** UTM-метки из строки запроса (`?utm_source=…`); пустые значения отбрасываются. */
export const utmFromSearch = (search: string): Utm => {
  const params = new URLSearchParams(search)
  const utm: Utm = {}
  for (const key of UTM_KEYS) {
    const value = params.get(key)?.trim()
    if (value) utm[key] = value
  }
  return utm
}

/**
 * Адрес виджета с привязкой покупки к визиту — как это делает tcwidget.js на старом сайте:
 * `ym-uid` (cookie `_ym_uid` Метрики: Ticketscloud передаёт заказ в Метрику театра, по нему
 * Директ видит конверсии) и UTM-метки. Только для виджета Ticketscloud: чужой адрес не трогаем.
 * Метки, уже заданные в самой ссылке редактором, не перезаписываются.
 */
export const widgetUrlWithAttribution = (
  url: string,
  { ymUid, utm }: { ymUid?: string | null; utm?: Utm },
): string => {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return url
  }
  if (!/(^|\.)ticketscloud\.(com|ru|org)$/.test(parsed.hostname)) return url
  const params = parsed.searchParams
  if (ymUid && /^\d{1,40}$/.test(ymUid) && !params.has('ym-uid')) params.set('ym-uid', ymUid)
  for (const key of UTM_KEYS) {
    const value = utm?.[key]
    if (value && !params.has(key)) params.set(key, value)
  }
  return parsed.toString()
}
