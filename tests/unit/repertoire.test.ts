import type { PayloadRequest } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { listUpcoming, type ShowsData } from '../../src/modules/shows'
import { showsDataFromCms, teaserOf } from '../../src/modules/shows/cms'
import type { CmsShowsDocs } from '../../src/modules/shows/cms'
import type { StaffRole, StaffUser } from '../../src/payload/access/roles'
import { MFA_COOKIE, deriveMfaKeys, signMfaCookie } from '../../src/payload/auth/mfa'
import {
  nextHidden,
  repertoireEndpoints,
  repertoireItems,
} from '../../src/payload/endpoints/repertoire'

// Раздел «Репертуар» в админке: галочки «показывать в репертуаре» и тизеры спектаклей.

describe('галочки репертуара', () => {
  it('снятая галочка добавляет спектакль в скрытые, поставленная — убирает', () => {
    expect(nextHidden([], 5, false)).toEqual([5])
    expect(nextHidden([7, 5], 5, true)).toEqual([7])
    expect(nextHidden([7, 5, 5], 3, false)).toEqual([3, 5, 7])
    expect(nextHidden([5], 5, false)).toEqual([5])
  })

  it('список: все спектакли по алфавиту, черновики помечены, снятые — visible: false', () => {
    const items = repertoireItems(
      [
        { id: 2, title: 'Таро', slug: 'taro', _status: 'published' },
        { id: 1, title: 'Гости', slug: 'guests', _status: 'published' },
        { id: 3, title: 'Тест', slug: 'test', _status: 'draft' },
        { id: 4, title: 'Без адреса', slug: null, _status: 'published' },
      ],
      [2],
    )
    expect(items).toEqual([
      { id: 1, title: 'Гости', slug: 'guests', published: true, visible: true },
      { id: 2, title: 'Таро', slug: 'taro', published: true, visible: false },
      { id: 3, title: 'Тест', slug: 'test', published: false, visible: true },
    ])
  })
})

describe('REST /api/cms/repertoire', () => {
  const SECRET = 'repertoire-test-secret-0123456789abcdef'
  beforeAll(() => vi.stubEnv('PAYLOAD_SECRET', SECRET))
  afterAll(() => vi.unstubAllEnvs())

  const staff = (role: StaffRole): StaffUser => ({
    id: 7,
    email: 'staff@example.com',
    role,
    collection: 'admin-users',
    _sid: 'sid-7',
  })
  const shows = [
    { id: 1, title: 'Гости', slug: 'guests', _status: 'published' },
    { id: 2, title: 'Таро', slug: 'taro', _status: 'published' },
  ]
  const setup = (hidden: number[] = []) => {
    const updateGlobal = vi.fn(async () => ({}))
    const audit = vi.fn(async () => {})
    const req = (body?: unknown, user: StaffUser | null = staff('editor')) => {
      const headers = new Headers({ origin: 'https://cms.test', host: 'cms.test' })
      if (user)
        headers.set(
          'cookie',
          `${MFA_COOKIE}=${signMfaCookie(
            {
              userId: String(user.id),
              sid: user._sid!,
              expiresAt: new Date(Date.now() + 3600_000),
            },
            deriveMfaKeys(SECRET).cookie,
          )}`,
        )
      return {
        user,
        headers,
        json: async () => body,
        payload: {
          find: vi.fn(async () => ({ docs: shows })),
          findGlobal: vi.fn(async () => ({ repertoireHidden: hidden })),
          updateGlobal,
        },
      } as unknown as PayloadRequest
    }
    const [list, toggle] = repertoireEndpoints(audit)
    return { list: list!, toggle: toggle!, req, updateGlobal, audit }
  }

  it('редактор: переключение пишет список скрытых в настройки сайта и журнал', async () => {
    const { toggle, req, updateGlobal, audit } = setup([1])
    const res = await toggle.handler(req({ showId: 2, visible: false }))
    expect(res.status).toBe(200)
    expect(updateGlobal).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'site-settings', data: { repertoireHidden: [1, 2] } }),
    )
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'cms.repertoire.toggle', entityId: '2', result: 'ok' }),
    )
    const body = (await res.json()) as { items: { id: number; visible: boolean }[] }
    expect(body.items.map((i) => [i.id, i.visible])).toEqual([
      [1, false],
      [2, false],
    ])
  })

  it('кривой запрос — 400, чужой спектакль — 404, ничего не пишется', async () => {
    const { toggle, req, updateGlobal } = setup()
    expect((await toggle.handler(req({ showId: '2', visible: false }))).status).toBe(400)
    expect((await toggle.handler(req({ showId: 2 }))).status).toBe(400)
    expect((await toggle.handler(req({ showId: 99, visible: true }))).status).toBe(404)
    expect(updateGlobal).not.toHaveBeenCalled()
  })

  it('без входа — 401; кассир — 403 и отказ в журнале', async () => {
    const { list, toggle, req, audit, updateGlobal } = setup()
    expect((await list.handler(req(undefined, null))).status).toBe(401)
    expect(
      (await toggle.handler(req({ showId: 2, visible: false }, staff('cashier')))).status,
    ).toBe(403)
    expect(audit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'cms.repertoire.toggle', result: 'denied' }),
    )
    expect(updateGlobal).not.toHaveBeenCalled()
  })
})

describe('сайт: репертуар и тизер из CMS', () => {
  const show = (id: number, slug: string, extra: Record<string, unknown> = {}) => ({
    id,
    slug,
    title: slug,
    eventType: 'spectacle',
    lead: 'Анонс',
    posterUrl: `https://example.test/${slug}.jpg`,
    _status: 'published',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...extra,
  })
  const docs = (extra: Partial<CmsShowsDocs> = {}): CmsShowsDocs =>
    ({
      shows: [
        show(1, 'guests'),
        show(2, 'taro', { teaserUrl: 'https://vkvideo.ru/video21476450_456239589' }),
        show(3, 'bad', { teaserUrl: 'https://example.com/v.mp4' }),
      ],
      venues: [],
      performances: [],
      ticketTypes: [],
      archive: [],
      ...extra,
    }) as unknown as CmsShowsDocs

  it('тизер по ссылке — плеер VK Видео с названием сервиса; неизвестная площадка — тизера нет', () => {
    const data = showsDataFromCms(docs())
    const by = (slug: string) => data.shows.find((s) => s.slug === slug)
    expect(by('taro')?.teaser).toEqual({
      kind: 'embed',
      src: 'https://vkvideo.ru/video_ext.php?oid=21476450&id=456239589',
      service: 'VK Видео (ООО «ВК»)',
    })
    expect(by('guests')?.teaser).toBeUndefined()
    expect(by('bad')?.teaser).toBeUndefined()
  })

  it('«Показывать на слайде» и статус из CMS; пустой статус не берётся', () => {
    const data = showsDataFromCms(
      docs({
        shows: [
          show(1, 'guests', { heroSlide: true, heroBadge: '  Скоро ' }),
          show(2, 'taro', { heroSlide: false, heroBadge: '   ' }),
        ],
      } as never),
    )
    const by = (slug: string) => data.shows.find((s) => s.slug === slug)
    expect(by('guests')).toMatchObject({ heroSlide: true, heroBadge: 'Скоро' })
    expect(by('taro')?.heroSlide).toBeUndefined()
    expect(by('taro')?.heroBadge).toBeUndefined()
  })

  it('видео файлом важнее ссылки; не видео из «Медиа» не берётся', () => {
    const file = (mimeType: string) => ({ id: 9, url: '/api/media/file/t.mp4', mimeType })
    expect(
      teaserOf({
        teaserFile: file('video/mp4'),
        teaserUrl: 'https://vkvideo.ru/video21476450_456239589',
      } as never),
    ).toEqual({ kind: 'file', src: '/api/media/file/t.mp4', mimeType: 'video/mp4' })
    expect(teaserOf({ teaserFile: file('image/jpeg'), teaserUrl: null } as never)).toBeNull()
    expect(teaserOf({ teaserFile: 9, teaserUrl: null } as never)).toBeNull()
  })

  it('снятые галочкой помечены, остальные — нет; спектакль на сайте остаётся', () => {
    const data: ShowsData = showsDataFromCms(docs({ repertoireHidden: [2, { id: 3 }] }))
    expect(data.shows.map((s) => [s.slug, s.hiddenFromRepertoire === true])).toEqual([
      ['guests', false],
      ['taro', true],
      ['bad', true],
    ])
    expect(listUpcoming(data, new Date())).toEqual([])
  })
})
