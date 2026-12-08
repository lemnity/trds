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
