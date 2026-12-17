import config from '@payload-config'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { getPayload, type Payload } from 'payload'
import sharp from 'sharp'

import {
  LEGACY_IMAGE_FIELDS,
  legacyFileName,
  legacyPatch,
  legacyUrlsOf,
  type Id,
  type LegacyCollection,
} from '@/payload/legacy-images'

/**
 * Картинки со старого сайта (Тильда) — в «Медиа» рабочей CMS, без seed и без потери правок:
 *
 *   pnpm -s cms:legacy-images          — только отчёт: какие записи и адреса будут перенесены
 *   pnpm -s cms:legacy-images apply    — перенести
 *
 * На сервере (как seed, с томом медиа):
 *   docker compose run --rm -T -v trds_media:/app/media migrate pnpm -s cms:legacy-images apply
 * Перед `apply` — pg_dump (docs/runbook.md, раздел 6). Повторный запуск безопасен: перенесённые
 * поля уже с файлом, файл в «Медиа» ищется по имени и второй раз не создаётся.
 *
 * Источник файла: копия в public/legacy (перенесена из кода 17.12.2026), иначе скачивание с
 * static.tildacdn.com, при недоступности — с зеркала static.tildacdn.one; в webp, до 1920 px.
 *
 * Черновики: опубликованная версия правится и публикуется заново; если поверх неё был
 * неопубликованный черновик, он сохраняется черновиком же, с теми же правками картинок.
 */
const apply = process.argv.slice(2).includes('apply')
const log = (line: string) => process.stdout.write(`cms.legacy-images ${line}\n`)
log(`mode ${apply ? 'apply' : 'dry-run'}`)

const payload = await getPayload({ config })
const tmp = mkdtempSync(path.join(tmpdir(), 'legacy-images-'))
const publicLegacy = path.join(process.cwd(), 'public', 'legacy')

type Doc = Record<string, unknown>

async function download(url: string): Promise<Buffer> {
  const candidates = [...new Set([url, url.replace('.tildacdn.com/', '.tildacdn.one/')])]
  let lastError: unknown
  for (const candidate of candidates) {
    try {
      const res = await fetch(candidate, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return Buffer.from(await res.arrayBuffer())
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(`${url}: ${String(lastError)}`)
}

/** Файл для загрузки: локальная копия или скачанный и пережатый в webp. */
async function sourceFile(url: string): Promise<string> {
  const name = legacyFileName(url)
  const local = path.join(publicLegacy, name)
  if (existsSync(local)) return local
  const file = path.join(tmp, name)
  const webp = await sharp(await download(url))
    .rotate()
    .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer()
  writeFileSync(file, webp)
  return file
}

const mediaIds = new Map<string, Id>()
const stats = { docs: 0, urls: 0, mediaCreated: 0, mediaFound: 0, failed: 0 }

/** Файл в «Медиа» по адресу Тильды: найти по имени (Payload мог добавить «-1») или загрузить. */
async function mediaFor(p: Payload, url: string, alt: string): Promise<Id | undefined> {
  const cached = mediaIds.get(url)
  if (cached !== undefined) return cached
  const found = await p.find({
    collection: 'media',
    where: { filename: { like: path.parse(legacyFileName(url)).name } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  let id = found.docs[0]?.id as Id | undefined
  if (id !== undefined) stats.mediaFound++
  else {
    try {
      const doc = await p.create({
        collection: 'media',
        data: { alt },
        filePath: await sourceFile(url),
        overrideAccess: true,
      })
      id = doc.id as Id
      stats.mediaCreated++
    } catch (error) {
      stats.failed++
      log(`error ${url} ${String(error)}`)
      return undefined
    }
  }
  mediaIds.set(url, id)
  return id
}

const altOf = (doc: Doc) => String(doc.title ?? doc.name ?? doc.slug ?? 'Фото со старого сайта')

for (const collection of Object.keys(LEGACY_IMAGE_FIELDS) as LegacyCollection[]) {
  const fields = LEGACY_IMAGE_FIELDS[collection]
  const all = await payload.find({
    collection,
    limit: 0,
    depth: 0,
    pagination: false,
    draft: true,
    overrideAccess: true,
  })
  for (const { id } of all.docs as { id: Id }[]) {
    // Основная таблица — опубликованная версия; draft: true — последняя (может быть черновиком).
    const published = (await payload.findByID({
      collection,
      id,
      depth: 0,
      draft: false,
      overrideAccess: true,
    })) as unknown as Doc
    const latest = (await payload.findByID({
      collection,
      id,
      depth: 0,
      draft: true,
      overrideAccess: true,
    })) as unknown as Doc
    const isPublished = published._status === 'published'
    const keepDraft = latest._status === 'draft'
    const urls = [
      ...new Set([
        ...(isPublished ? legacyUrlsOf(published, fields) : []),
        ...(keepDraft ? legacyUrlsOf(latest, fields) : []),
      ]),
    ]
    if (urls.length === 0) continue
    stats.docs++
    stats.urls += urls.length
    log(
      `${collection}/${id} «${altOf(latest)}»: ${urls.length}${keepDraft ? ' (есть черновик)' : ''}`,
    )
    if (!apply) continue

    const media = new Map<string, Id>()
    for (const url of urls) {
      const mediaId = await mediaFor(payload, url, altOf(latest))
      if (mediaId !== undefined) media.set(url, mediaId)
    }

    // update() берёт за основу последнюю версию — с черновиком поверх публикации это был бы
    // черновик (проверено 17.12.2026: частичная правка сняла спектакль с публикации). Поэтому
    // обе версии сохраняются целиком и со своим статусом: сначала опубликованная, затем черновик.
    const full = (doc: Doc, patch: Doc, status: 'published' | 'draft'): Doc => {
      const data: Doc = { ...doc, ...patch, _status: status }
      for (const key of ['id', 'createdAt', 'updatedAt']) delete data[key]
      return data
    }
    let republished = false
    if (isPublished) {
      const patch = legacyPatch(published, fields, media)
      if (Object.keys(patch).length) {
        await payload.update({
          collection,
          id,
          data: full(published, patch, 'published'),
          draft: false,
          overrideAccess: true,
        })
        republished = true
      }
    }
    if (keepDraft) {
      const patch = legacyPatch(latest, fields, media)
      if (republished || Object.keys(patch).length)
        await payload.update({
          collection,
          id,
          data: full(latest, patch, 'draft'),
          draft: true,
          overrideAccess: true,
        })
    }
  }
}

rmSync(tmp, { recursive: true, force: true })
log(`done ${JSON.stringify(stats)}`)
process.exit(stats.failed > 0 ? 1 : 0)
