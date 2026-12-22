import { describe, expect, it } from 'vitest'

import {
  dashboardGroups,
  otherCollections,
  performancesWord,
  quickActions,
  type MenuGroup,
  type Perms,
} from '../../src/payload/components/dashboard/menuModel'

// Стартовая админки: те же разделы и то же правило видимости, что в меню (AdminNav).
const MENU: MenuGroup[] = [
  {
    label: 'Афиша',
    items: [
      { label: 'Спектакли', collection: 'shows' },
      { label: 'Репертуар', view: 'repertoire', roles: ['admin', 'editor'] },
      { label: 'Показы', collection: 'performances' },
    ],
  },
  {
    label: 'Продажи',
    items: [{ label: 'Возвраты', view: 'refunds', roles: ['admin', 'cashier'] }],
  },
  {
    label: 'Люди',
    items: [
      { label: 'Актёры', collection: 'people', group: 'actors' },
      { label: 'Все люди', collection: 'people' },
    ],
  },
  { label: 'Настройки', items: [{ label: 'Настройки сайта', global: 'site-settings' }] },
]

const editorPerms: Perms = {
  collections: {
    shows: { read: true, create: true },
    performances: { read: true, create: true },
    people: { read: true, create: true },
    news: { read: true, create: true },
  },
  globals: { 'site-settings': { read: false } },
}
const cashierPerms: Perms = {
  collections: { shows: { read: true }, performances: { read: true }, people: { read: true } },
  globals: { 'site-settings': { read: true } },
}

const labels = (groups: ReturnType<typeof dashboardGroups>) =>
  groups.map((g) => [g.label, g.links.map((l) => l.label)])

describe('admin dashboard sections', () => {
  it('shows an editor content sections with «Создать», hides sales and unreadable globals', () => {
    const groups = dashboardGroups(MENU, {
      admin: '/admin',
      user: { role: 'editor' },
      perms: editorPerms,
    })
    expect(labels(groups)).toEqual([
      ['Афиша', ['Спектакли', 'Репертуар', 'Показы']],
      ['Люди', ['Актёры', 'Все люди']],
    ])
    const shows = groups[0]!.links[0]!
    expect(shows.href).toBe('/admin/collections/shows')
    expect(shows.createHref).toBe('/admin/collections/shows/create')
    expect(shows.description).not.toBe('')
    // Свой экран — без «Создать»; раздел людей — фильтр в адресе, создание — из «Все люди».
    expect(groups[0]!.links[1]!.createHref).toBeUndefined()
    expect(groups[1]!.links[0]!.href).toBe('/admin/collections/people?where[groups][in]=actors')
    expect(groups[1]!.links[0]!.createHref).toBeUndefined()
    expect(groups[1]!.links[1]!.createHref).toBe('/admin/collections/people/create')
  })

  it('gives a cashier refunds and read-only lists without «Создать»', () => {
    const groups = dashboardGroups(MENU, {
      admin: '/admin',
      user: { role: 'cashier' },
      perms: cashierPerms,
    })
    expect(labels(groups)).toEqual([
      ['Афиша', ['Спектакли', 'Показы']],
      ['Продажи', ['Возвраты']],
      ['Люди', ['Актёры', 'Все люди']],
      ['Настройки', ['Настройки сайта']],
    ])
    expect(groups.flatMap((g) => g.links).every((l) => !l.createHref)).toBe(true)
    expect(groups[3]!.links[0]!.href).toBe('/admin/globals/site-settings')
  })

  it('lets a system admin open every custom view regardless of role', () => {
    const groups = dashboardGroups(MENU, {
      admin: '/admin',
      user: { role: null, systemAdmin: true },
      perms: {},
    })
    expect(labels(groups)).toEqual([
      ['Афиша', ['Репертуар']],
      ['Продажи', ['Возвраты']],
    ])
  })

  it('shows nothing without a user', () => {
    expect(dashboardGroups(MENU, { admin: '/admin', user: null, perms: editorPerms })).toEqual([])
  })

  it('collects readable collections outside the menu into «Прочее», skipping service ones', () => {
    const other = otherCollections(
      MENU,
      [
        { slug: 'shows', labels: { plural: 'Спектакли' } },
        { slug: 'news', labels: { plural: 'Новости' } },
        { slug: 'payload-preferences' },
        { slug: 'admin-mfa' },
      ],
      { collections: { ...editorPerms!.collections, 'payload-preferences': { read: true } } },
    )
    expect(other).toEqual([{ label: 'Новости', collection: 'news' }])
    const groups = dashboardGroups(MENU, {
      admin: '/admin',
      user: { role: 'editor' },
      perms: editorPerms,
      other,
    })
    expect(groups.at(-1)?.label).toBe('Прочее')
  })
})

describe('admin dashboard quick actions', () => {
  it('offers an editor content actions, at most four', () => {
    const keys = quickActions({
      admin: '/admin',
      user: { role: 'editor' },
      perms: editorPerms,
    }).map((a) => a.key)
    expect(keys).toEqual(['new-performance', 'new-show', 'new-news', 'performances'])
  })

  it('offers a cashier refunds and certificates, not creation', () => {
    const keys = quickActions({
      admin: '/admin',
      user: { role: 'cashier' },
      perms: cashierPerms,
    }).map((a) => a.key)
    expect(keys).toEqual(['refunds', 'certificates', 'performances'])
  })
})

describe('performancesWord', () => {
  it.each([
    [0, 'показов'],
    [1, 'показ'],
    [3, 'показа'],
    [5, 'показов'],
    [11, 'показов'],
    [12, 'показов'],
    [21, 'показ'],
    [24, 'показа'],
    [111, 'показов'],
  ])('%i → %s', (n, word) => expect(performancesWord(n)).toBe(word))
})
