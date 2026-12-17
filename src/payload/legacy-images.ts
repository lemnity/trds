/**
 * Перенос картинок со старого сайта (CDN Тильды) в «Медиа» — для рабочей CMS, где редакторы уже
 * правили записи и полный seed недопустим. Поле картинки — пара `<name>` (файл из «Медиа») и
 * `<name>Url` (адрес старого сайта); галерея — массив строк `{ image, imageUrl }`. После переноса
 * адрес очищается, файл стоит в поле: сайт перестаёт зависеть от static.tildacdn.com.
 *
 * Здесь — только чистые функции: какие адреса в документе, имя локальной копии, правка документа.
 * Работа с Payload — в src/bin/import-legacy-images.ts.
 */

export type Id = number | string

/** Где в коллекции поля картинок: одиночные (`poster` → `posterUrl`) и галереи. */
export const LEGACY_IMAGE_FIELDS = {
  shows: { single: ['poster', 'cover', 'preview'], galleries: ['gallery'] },
  news: { single: ['cover'], galleries: [] },
  archive: { single: ['poster'], galleries: [] },
  people: { single: ['slide'], galleries: [] },
  pages: { single: [], galleries: ['photos'] },
} as const satisfies Record<string, { single: readonly string[]; galleries: readonly string[] }>

export type LegacyCollection = keyof typeof LEGACY_IMAGE_FIELDS

type Fields = { single: readonly string[]; galleries: readonly string[] }
type GalleryRow = { image?: unknown; imageUrl?: string | null; [key: string]: unknown }
type Doc = Record<string, unknown>

const TILDA = /^https:\/\/(?:static|thb)\.tildacdn\.(?:com|one)\//

export const isTildaUrl = (url: unknown): url is string =>
  typeof url === 'string' && TILDA.test(url)

/**
 * Имя локальной копии в public/legacy (так же названы файлы, перенесённые из кода 17.12.2026):
 * 12 hex-знаков из папки Тильды (`tild6230-3061-…` → `623030614034`) + имя файла латиницей.
 */
export const legacyFileName = (url: string): string => {
  const parts = new URL(url).pathname.split('/').filter(Boolean)
  const id = (parts[0] ?? '')
    .slice(4)
    .replace(/[^0-9a-f]/g, '')
    .slice(0, 12)
  const base = decodeURIComponent(parts.at(-1) ?? '')
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
  const stem =
    base
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24) || 'img'
  return `${id}-${stem}.webp`
}

/** Адреса Тильды в документе: одиночные поля без файла и строки галерей без файла. */
export function legacyUrlsOf(doc: Doc, fields: Fields): string[] {
  const urls = new Set<string>()
  for (const name of fields.single) {
    const url = doc[`${name}Url`]
    if (isTildaUrl(url) && !doc[name]) urls.add(url)
  }
  for (const name of fields.galleries) {
    const rows = doc[name]
    if (!Array.isArray(rows)) continue
    for (const row of rows as GalleryRow[])
      if (isTildaUrl(row?.imageUrl) && !row.image) urls.add(row.imageUrl)
  }
  return [...urls]
}

/**
 * Правка документа: в поле — файл из «Медиа», адрес — null. Строки галереи остаются на месте
 * (порядок фото не меняется). Возвращает только изменённые поля; адрес без файла в `media` не трогает.
 */
export function legacyPatch(doc: Doc, fields: Fields, media: ReadonlyMap<string, Id>): Doc {
  const patch: Doc = {}
  for (const name of fields.single) {
    const url = doc[`${name}Url`]
    const id = isTildaUrl(url) && !doc[name] ? media.get(url) : undefined
    if (id !== undefined) Object.assign(patch, { [name]: id, [`${name}Url`]: null })
  }
  for (const name of fields.galleries) {
    const rows = doc[name]
    if (!Array.isArray(rows)) continue
    let changed = false
    const next = (rows as GalleryRow[]).map((row) => {
      const id = isTildaUrl(row?.imageUrl) && !row.image ? media.get(row.imageUrl) : undefined
      if (id === undefined) return row
      changed = true
      return { ...row, image: id, imageUrl: null }
    })
    if (changed) patch[name] = next
  }
  return patch
}
