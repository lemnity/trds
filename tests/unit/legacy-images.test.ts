import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  LEGACY_IMAGE_FIELDS,
  isTildaUrl,
  legacyFileName,
  legacyPatch,
  legacyUrlsOf,
} from '../../src/payload/legacy-images'

const ROOT = path.resolve(__dirname, '../..')
const URL_A =
  'https://static.tildacdn.com/tild6230-3061-4034-a235-633063333137/025_20210911_Toli_Br.jpg'
const URL_B =
  'https://static.tildacdn.com/tild3336-3435-4138-a439-656331626435/WhatsApp_Image_2024-.jpeg'

describe('legacyFileName', () => {
  it('имя копии в public/legacy: 12 hex из папки Тильды + имя файла латиницей', () => {
    expect(legacyFileName(URL_A)).toBe('623030614034-025-20210911-toli-br.webp')
    expect(legacyFileName(URL_B)).toBe('333634354138-whatsapp-image-2024.webp')
  })

  it('совпадает с файлами, перенесёнными из кода (сайт и скрипт берут одну копию)', () => {
    expect(existsSync(path.join(ROOT, 'public/legacy', legacyFileName(URL_A)))).toBe(true)
    expect(existsSync(path.join(ROOT, 'public/legacy', legacyFileName(URL_B)))).toBe(true)
  })
})

describe('isTildaUrl', () => {
  it('только CDN Тильды по https', () => {
    expect(isTildaUrl(URL_A)).toBe(true)
    expect(isTildaUrl(URL_A.replace('.com/', '.one/'))).toBe(true)
    expect(isTildaUrl('/posters/a.webp')).toBe(false)
    expect(isTildaUrl('https://example.com/a.jpg')).toBe(false)
    expect(isTildaUrl(null)).toBe(false)
  })
})

describe('legacyUrlsOf / legacyPatch', () => {
  const fields = LEGACY_IMAGE_FIELDS.shows
  const doc = {
    poster: null,
    posterUrl: URL_A,
    cover: 7,
    coverUrl: URL_B, // файл уже есть — адрес не трогаем
    preview: null,
    previewUrl: '/posters/x.webp',
    gallery: [
      { id: 'r1', image: null, imageUrl: URL_B },
      { id: 'r2', image: 3, imageUrl: null },
    ],
  }

  it('находит адреса Тильды только там, где нет файла', () => {
    expect(legacyUrlsOf(doc, fields).sort()).toEqual([URL_A, URL_B].sort())
  })

  it('ставит файл и очищает адрес, порядок строк галереи сохраняется', () => {
    const media = new Map([
      [URL_A, 11],
      [URL_B, 12],
    ])
    expect(legacyPatch(doc, fields, media)).toEqual({
      poster: 11,
      posterUrl: null,
      gallery: [
        { id: 'r1', image: 12, imageUrl: null },
        { id: 'r2', image: 3, imageUrl: null },
      ],
    })
  })

  it('без файла в «Медиа» ничего не меняет', () => {
    expect(legacyPatch(doc, fields, new Map())).toEqual({})
  })
})

describe('код сайта не ссылается на CDN Тильды', () => {
  it('demo-data и content — только локальные копии', () => {
    for (const file of ['src/modules/shows/demo-data.ts', 'src/modules/content/index.ts'])
      expect(readFileSync(path.join(ROOT, file), 'utf8')).not.toMatch(/tildacdn\.com/)
  })
})
