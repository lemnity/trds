/**
 * Стартовая страница админки: какие разделы и быстрые действия видит сотрудник. Структура —
 * MENU из AdminNav.tsx (меню и стартовая не расходятся), правило видимости — то же, что в меню:
 * коллекции и глобалы — по праву чтения (permissions Payload), свои экраны — по роли.
 * Права всё равно проверяет сервер; здесь только что показать.
 */

export type MenuItem =
  | { label: string; collection: string; group?: string }
  | { label: string; global: string }
  | { label: string; view: string; roles?: string[] }

export type MenuGroup = { label: string; items: MenuItem[] }

export type Viewer = { role?: string | null; systemAdmin?: boolean | null } | null | undefined

type Ops = { read?: boolean; create?: boolean } | undefined
export type Perms =
  | {
      collections?: Record<string, Ops>
      globals?: Record<string, Ops>
    }
  | null
  | undefined

export type DashboardLink = {
  key: string
  label: string
  description: string
  href: string
  /** Ссылка «Создать» — только для коллекций, где у сотрудника есть право создавать. */
  createHref?: string
}

/** Пояснения к разделам простыми словами. Ключ — как у itemKey. */
const DESCRIPTIONS: Record<string, string> = {
  'collection:shows': 'Карточки спектаклей: описание, фото, состав, премьеры.',
  'view:repertoire': 'Какие спектакли показывать на странице «Репертуар».',
  'collection:performances': 'Даты и время показов, площадки, продажа билетов.',
  'collection:archive': 'Спектакли, которые больше не идут, — для истории театра.',
  'collection:ticket-types': 'Цены и количество билетов по категориям для показов.',
  'view:refunds': 'Возврат билетов и заявки зрителей на возврат денег.',
  'view:certificates': 'Выпуск, проверка и погашение подарочных сертификатов.',
  'view:account-deletions': 'Запросы зрителей на удаление личного кабинета.',
  'view:leads': 'Заявки компаний на корпоративные показы.',
  'collection:venues': 'Залы и адреса, где проходят показы.',
  'collection:seat-price-templates': 'Готовые раскладки цен по местам для залов.',
  'collection:people:actors': 'Актёры труппы: фото, биография, роли.',
  'collection:people:creators': 'Режиссёры, художники и другие авторы постановок.',
  'collection:people:leadership': 'Руководство театра для страницы «О театре».',
  'collection:people': 'Все люди театра одним списком.',
  'collection:pages': 'Текстовые страницы сайта: о театре, контакты, правила.',
  'collection:news': 'Новости и анонсы на сайте.',
  'collection:reviews': 'Отзывы зрителей и прессы.',
  'collection:partners': 'Логотипы и ссылки партнёров театра.',
  'collection:documents': 'Файлы для скачивания: оферта, политики, правила.',
  'collection:media': 'Все загруженные картинки и файлы.',
  'global:site-settings': 'Контакты, соцсети и общие тексты сайта.',
  'collection:admin-users': 'Кто работает в админке и с какой ролью.',
  'view:audit-log': 'Кто и когда менял продажи, возвраты и доступы.',
  'view:mfa': 'Код из приложения для входа — настройка и сброс.',
}

export const itemKey = (item: MenuItem) =>
  'collection' in item
    ? `collection:${item.collection}${item.group ? `:${item.group}` : ''}`
    : 'global' in item
      ? `global:${item.global}`
      : `view:${item.view}`

export const hrefOf = (admin: string, item: MenuItem) =>
  'collection' in item
    ? `${admin}/collections/${item.collection}${
        item.group ? `?where[groups][in]=${item.group}` : ''
      }`
    : 'global' in item
      ? `${admin}/globals/${item.global}`
      : `${admin}/${item.view}`

/** То же правило, что в AdminNav: право чтения для разделов Payload, роль — для своих экранов. */
export const isVisible = (item: MenuItem, user: Viewer, perms: Perms) => {
  if (!user) return false
  if ('collection' in item) return Boolean(perms?.collections?.[item.collection]?.read)
  if ('global' in item) return Boolean(perms?.globals?.[item.global]?.read)
  return !item.roles || user.systemAdmin === true || item.roles.includes(user.role ?? '')
}

const toLink = (admin: string, item: MenuItem, perms: Perms): DashboardLink => {
  const key = itemKey(item)
  // Люди по разделам создаются из общего списка «Все люди» — там и «Создать».
  const canCreate =
    'collection' in item && !item.group && Boolean(perms?.collections?.[item.collection]?.create)
  return {
    key,
    label: item.label,
    description: DESCRIPTIONS[key] ?? '',
    href: hrefOf(admin, item),
    createHref:
      canCreate && 'collection' in item
        ? `${admin}/collections/${item.collection}/create`
        : undefined,
  }
}

/**
 * Группы разделов для стартовой: как в меню, без недоступного; пустые группы не выводятся.
 * `other` — коллекции вне MENU (как «Прочее» в меню).
 */
export function dashboardGroups(
  menu: readonly MenuGroup[],
  {
    admin,
    user,
    perms,
    other = [],
  }: { admin: string; user: Viewer; perms: Perms; other?: MenuItem[] },
): { label: string; links: DashboardLink[] }[] {
  return [...menu, { label: 'Прочее', items: other }]
    .map((g) => ({
      label: g.label,
      links: g.items.filter((i) => isVisible(i, user, perms)).map((i) => toLink(admin, i, perms)),
    }))
    .filter((g) => g.links.length > 0)
}

export type QuickAction = { key: string; label: string; hint: string; href: string }

/**
 * Частые действия наверху (не больше четырёх): что сотрудник может сделать с его правами.
 * Порядок — по частоте в работе театра.
 */
export function quickActions(
  { admin, user, perms }: { admin: string; user: Viewer; perms: Perms },
  limit = 4,
): QuickAction[] {
  const canCreate = (slug: string) => Boolean(perms?.collections?.[slug]?.create)
  const canView = (roles: string[]) =>
    !!user && (user.systemAdmin === true || roles.includes(user.role ?? ''))
  const all: (QuickAction & { ok: boolean })[] = [
    {
      key: 'new-performance',
      label: 'Добавить показ',
      hint: 'Новая дата спектакля в афише',
      href: `${admin}/collections/performances/create`,
      ok: canCreate('performances'),
    },
    {
      key: 'new-show',
      label: 'Добавить спектакль',
      hint: 'Карточка новой постановки',
      href: `${admin}/collections/shows/create`,
      ok: canCreate('shows'),
    },
    {
      key: 'refunds',
      label: 'Возвраты',
      hint: 'Вернуть билет, разобрать заявки',
      href: `${admin}/refunds`,
      ok: canView(['admin', 'cashier']),
    },
    {
      key: 'new-news',
      label: 'Написать новость',
      hint: 'Анонс или новость на сайте',
      href: `${admin}/collections/news/create`,
      ok: canCreate('news'),
    },
    {
      key: 'certificates',
      label: 'Сертификаты',
      hint: 'Выпустить или погасить',
      href: `${admin}/certificates`,
      ok: canView(['admin', 'cashier']),
    },
    {
      key: 'performances',
      label: 'Афиша показов',
      hint: 'Ближайшие показы и билеты',
      href: `${admin}/collections/performances`,
      ok: Boolean(perms?.collections?.performances?.read),
    },
  ]
  return all
    .filter((a) => a.ok)
    .slice(0, limit)
    .map(({ key, label, hint, href }) => ({ key, label, hint, href }))
}

/** Служебные коллекции (как HIDDEN в AdminNav). */
const HIDDEN = /^(payload-|admin-mfa)/

/** Коллекции вне MENU с правом чтения — раздел «Прочее», как в меню. */
export function otherCollections(
  menu: readonly MenuGroup[],
  collections: readonly { slug: string; labels?: { plural?: unknown } }[],
  perms: Perms,
): MenuItem[] {
  const listed = new Set(
    menu.flatMap((g) => g.items.flatMap((i) => ('collection' in i ? [i.collection] : []))),
  )
  return collections
    .filter(
      (c) =>
        !listed.has(c.slug) && !HIDDEN.test(c.slug) && Boolean(perms?.collections?.[c.slug]?.read),
    )
    .map((c) => ({
      label: typeof c.labels?.plural === 'string' ? c.labels.plural : c.slug,
      collection: c.slug,
    }))
}

/** «1 показ», «3 показа», «5 показов». */
export const performancesWord = (n: number) => {
  const d10 = n % 10
  const d100 = n % 100
  if (d10 === 1 && d100 !== 11) return 'показ'
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return 'показа'
  return 'показов'
}
