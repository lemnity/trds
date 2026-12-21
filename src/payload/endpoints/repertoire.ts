import type { Endpoint, PayloadRequest } from 'payload'

import type { StaffRole } from '../access/roles'
import { writeCmsAudit, type CmsAuditWriter } from '../audit'
import { json, readBody, roleGuard } from './http'

/**
 * REST раздела «Репертуар» в админке: /api/cms/repertoire…
 *
 * Галочка у спектакля — есть ли он во вкладке «Действующие» на /repertoire. Снятые галочки хранятся
 * в «Настройках сайта» (`repertoireHidden`): у глобала нет черновиков, поэтому переключение не
 * трогает версии спектакля и не может снять его с публикации. Страница спектакля, афиша и
 * продажа от галочки не зависят. Черновик на сайте не виден вовсе — его галочка не действует,
 * пока спектакль не опубликуют.
 *
 * Редактор и администратор театра — те же, кто правит спектакли; переключение — в журнале.
 */

export const REPERTOIRE_ROLES: readonly StaffRole[] = ['admin', 'editor']

const ENTITY = 'site-settings.repertoireHidden'

export type RepertoireItem = {
  id: number
  title: string
  slug: string
  published: boolean
  visible: boolean
}

type ShowRow = { id: number; title?: string | null; slug?: string | null; _status?: string | null }

const idOf = (v: unknown): number | null =>
  typeof v === 'number'
    ? v
    : v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'number'
      ? (v as { id: number }).id
      : null

/** Новый список скрытых: галочка снята — id в списке, поставлена — нет. Без дублей, по порядку. */
export const nextHidden = (hidden: readonly number[], showId: number, visible: boolean) => {
  const set = new Set(hidden.filter((id) => id !== showId))
  if (!visible) set.add(showId)
  return [...set].sort((a, b) => a - b)
}

export const repertoireItems = (shows: ShowRow[], hidden: readonly number[]): RepertoireItem[] => {
  const off = new Set(hidden)
  return shows
    .filter((s) => typeof s.id === 'number' && s.slug)
    .map((s) => ({
      id: s.id,
      title: s.title || s.slug || String(s.id),
      slug: s.slug ?? '',
      published: s._status === 'published',
      visible: !off.has(s.id),
    }))
    .sort((a, b) => a.title.localeCompare(b.title, 'ru'))
}

async function readHidden(req: PayloadRequest): Promise<number[]> {
  const settings = (await req.payload.findGlobal({
    slug: 'site-settings',
    depth: 0,
    overrideAccess: true,
    req,
  })) as { repertoireHidden?: unknown[] | null }
  return (settings.repertoireHidden ?? []).map(idOf).filter((id): id is number => id !== null)
}

async function readShows(req: PayloadRequest): Promise<ShowRow[]> {
  const found = await req.payload.find({
    collection: 'shows',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { title: true, slug: true, _status: true },
    req,
  })
  return found.docs as unknown as ShowRow[]
}

export function repertoireEndpoints(audit: CmsAuditWriter = writeCmsAudit): Endpoint[] {
  const guard = (method: Endpoint['method'], action: string) =>
    roleGuard({ method, roles: REPERTOIRE_ROLES, action, entity: ENTITY, audit })

  return [
    {
      path: '/cms/repertoire',
      method: 'get',
      handler: guard(
        'get',
        'cms.repertoire.list',
      )(async (req) => {
        const [shows, hidden] = await Promise.all([readShows(req), readHidden(req)])
        return json({ items: repertoireItems(shows, hidden) })
      }),
    },
    {
      path: '/cms/repertoire',
      method: 'post',
      handler: guard(
        'post',
        'cms.repertoire.toggle',
      )(async (req) => {
        const body = await readBody(req)
        const showId = body.showId
        const visible = body.visible
        if (typeof showId !== 'number' || !Number.isInteger(showId) || typeof visible !== 'boolean')
          return json({ error: 'invalid' }, 400)
        const shows = await readShows(req)
        if (!shows.some((s) => s.id === showId)) return json({ error: 'not_found' }, 404)
        const hidden = nextHidden(await readHidden(req), showId, visible)
        await req.payload.updateGlobal({
          slug: 'site-settings',
          data: { repertoireHidden: hidden },
          depth: 0,
          overrideAccess: true,
          req,
        })
        await audit(req, {
          action: 'cms.repertoire.toggle',
          entity: ENTITY,
          entityId: String(showId),
          result: 'ok',
          reason: visible ? 'показан в репертуаре' : 'скрыт из репертуара',
        })
        return json({ items: repertoireItems(shows, hidden) })
      }),
    },
  ]
}
