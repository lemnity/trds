import type { Payload } from 'payload'

import { resolveServiceFee, serviceFeeFromEnv } from '../checkout/fees'
import { siteContentFromCms, type CmsContentDocs } from '../content/cms'
import { demoSiteContent, type SiteContent } from '../content'
import { showsDataFromCms, type CmsShowsDocs } from '../shows/cms'
import {
  applyStock,
  applyWidgetStock,
  demoShowsData,
  stockPerformanceIds,
  widgetEventIds,
  type ShowsData,
  type ShowStock,
  type WidgetStock,
} from '../shows'

/**
 * Источник данных публичного сайта (T-021, T-022, T-025, T-026): опубликованное из Payload,
 * если есть база, иначе демо-набор (`@/modules/shows` demo-data, `@/modules/content`). Типы у
 * обоих источников одни. Только для сервера: модуль подтягивает Payload — клиентские компоненты
 * его не импортируют (они получают данные пропсами).
 *
 * Выбор (`CONTENT_SOURCE`):
 * - статическая сборка GitHub Pages (PAGES_EXPORT / NEXT_PUBLIC_STATIC_PREVIEW) или нет
 *   DATABASE_URL — демо-набор; базы там нет, сборка в CI её не требует;
 * - `demo` — демо-набор принудительно;
 * - `cms` — строго CMS: ошибка базы — ошибка страницы, пустая CMS — пустая афиша;
 * - по умолчанию (`auto`) — CMS; вне production при недоступной базе или ещё не наполненной
 *   CMS (ни одного спектакля, даже черновика: не запускали `pnpm cms:seed`) — демо-набор с
 *   предупреждением в лог. В production демо-данные молча не подставляются.
 */

export type Env = Record<string, string | undefined>
export type ContentSource = 'cms' | 'demo'

export const isStaticExport = (env: Env = process.env) =>
  env.PAGES_EXPORT === '1' || env.NEXT_PUBLIC_STATIC_PREVIEW === '1'

export const contentSource = (env: Env = process.env): ContentSource =>
  isStaticExport(env) || env.CONTENT_SOURCE === 'demo' || !env.DATABASE_URL ? 'demo' : 'cms'

/** Чтение опубликованного из CMS (Payload Local API с правами анонимного посетителя). */
export interface CmsReader {
  showsDocs(): Promise<CmsShowsDocs>
  contentDocs(): Promise<CmsContentDocs>
  /** Все спектакли, включая черновики: 0 — CMS ещё не наполнена. */
  countAllShows(): Promise<number>
}

/** Остатки показов из ядра продаж одним пакетом (`@/modules/inventory` `availabilityOf`). */
export type StockReader = (performanceIds: string[]) => Promise<ReadonlyMap<string, ShowStock>>

/**
 * Остатки билетной системы виджета (Ticketscloud) по id события; `null` — интеграция выключена
 * (нет TICKETSCLOUD_API_KEY). Сбои читатель гасит сам и отдаёт то, что знает.
 */
export type WidgetStockReader = () => Promise<ReadonlyMap<string, WidgetStock> | null>

type Logger = { warn: (message: string) => void }

export function createSiteData({
  reader,
  stock,
  widgetStock,
  env = process.env,
  logger = console,
  now = () => new Date(),
}: {
  reader: () => Promise<CmsReader>
  /** Нет — витрина показывает квоты CMS как есть. */
  stock?: StockReader
  /** Нет — у показов через виджет остаток неизвестен («Билеты в продаже»). */
  widgetStock?: WidgetStockReader
  env?: Env
  logger?: Logger
  now?: () => Date
}) {
  const strict = env.CONTENT_SOURCE === 'cms' || env.NODE_ENV === 'production'

  /** CMS или демо; `null` — использовать демо-набор. */
  async function fromCms<T>(read: (r: CmsReader) => Promise<T>): Promise<T | null> {
    if (contentSource(env) === 'demo') return null
    try {
      const r = await reader()
      if (!strict && (await r.countAllShows()) === 0) {
        logger.warn('[site-data] CMS пуста — показываем демо-набор (pnpm cms:seed)')
        return null
      }
      return await read(r)
    } catch (error) {
      if (strict) throw error
      logger.warn(
        `[site-data] CMS недоступна (${error instanceof Error ? error.name : 'unknown'}) — показываем демо-набор`,
      )
      return null
    }
  }

  /**
   * Остатки ядра продаж (одним запросом на все будущие показы). Сбой чтения остатков не роняет
   * афишу: показываем квоты CMS с предупреждением в лог — продажу сверх остатка всё равно не
   * допустит `acquire` при оформлении (409 «билетов не осталось»).
   */
  async function readStock(data: ShowsData): Promise<ReadonlyMap<string, ShowStock> | null> {
    if (!stock) return null
    const ids = stockPerformanceIds(data, now())
    if (!ids.length) return null
    try {
      return await stock(ids)
    } catch (error) {
      logger.warn(
        `[site-data] остатки недоступны (${error instanceof Error ? error.name : 'unknown'}) — показываем квоты CMS`,
      )
      return null
    }
  }

  /** Остатки виджета (Ticketscloud) — только если на афише есть будущие показы через него. */
  async function readWidgetStock(
    data: ShowsData,
  ): Promise<ReadonlyMap<string, WidgetStock> | null> {
    if (!widgetStock || widgetEventIds(data, now()).length === 0) return null
    try {
      return await widgetStock()
    } catch (error) {
      logger.warn(
        `[site-data] остатки виджета недоступны (${error instanceof Error ? error.name : 'unknown'})`,
      )
      return null
    }
  }

  /**
   * Афиша из CMS с сервисным сбором из настроек (запасной — SERVICE_FEE_PER_TICKET_RUB, иначе 0).
   * Демо-набор и статическое превью — сбор из окружения, по умолчанию 0.
   */
  const fromDocs = (docs: CmsShowsDocs | null): ShowsData =>
    docs
      ? { ...showsDataFromCms(docs), serviceFeeKopecks: resolveServiceFee(docs.serviceFeeRub, env) }
      : { ...demoShowsData, serviceFeeKopecks: serviceFeeFromEnv(env) }

  return {
    /** Афиша как в CMS (квоты без учёта продаж) — для оформления заказа, его проверяет acquire. */
    async loadShowsData(): Promise<ShowsData> {
      return fromDocs(await fromCms((r) => r.showsDocs()))
    },
    /**
     * Афиша для страниц: CMS + настоящие остатки. Демо-набор (превью, нет базы, пустая CMS)
     * остаётся как есть — его показы в ядре продаж не синхронизируются.
     */
    async loadSiteShows(): Promise<ShowsData> {
      const docs = await fromCms((r) => r.showsDocs())
      if (!docs) return fromDocs(null)
      const data = fromDocs(docs)
      // Оба источника — параллельно: ядро продаж (категории и места) и виджет (свой остаток).
      const [own, widget] = await Promise.all([readStock(data), readWidgetStock(data)])
      const withOwn = own ? applyStock(data, own) : data
      return widget ? applyWidgetStock(withOwn, widget) : withOwn
    },
    async loadSiteContent(): Promise<SiteContent> {
      const docs = await fromCms((r) => r.contentDocs())
      return docs ? siteContentFromCms(docs, demoSiteContent) : demoSiteContent
    },
  }
}

export type SiteData = ReturnType<typeof createSiteData>

/** Читатель Payload: только опубликованное (draft: false, overrideAccess: false — как аноним). */
export async function payloadReader(): Promise<CmsReader> {
  // Динамический импорт: статическая сборка и тесты без базы не загружают Payload вовсе.
  const [{ getPayload }, { default: config }] = await Promise.all([
    import('payload'),
    import('@payload-config'),
  ])
  return payloadReaderFor(await getPayload({ config }))
}

export function payloadReaderFor(payload: Payload): CmsReader {
  const PUBLISHED = { _status: { equals: 'published' } } as const
  const common = {
    draft: false,
    overrideAccess: false,
    pagination: false,
  } as const

  return {
    async showsDocs() {
      const [shows, venues, performances, ticketTypes, archive, settings] = await Promise.all([
        payload.find({ collection: 'shows', where: PUBLISHED, depth: 1, ...common }),
        payload.find({
          collection: 'venues',
          where: PUBLISHED,
          depth: 0,
          sort: 'sortOrder',
          ...common,
        }),
        payload.find({
          collection: 'performances',
          where: PUBLISHED,
          depth: 1,
          joins: false,
          ...common,
        }),
        payload.find({ collection: 'ticket-types', depth: 0, ...common }),
        payload.find({
          collection: 'archive',
          where: PUBLISHED,
          depth: 1,
          sort: 'sortOrder',
          ...common,
        }),
        // Сервисный сбор — часть цены на афише и в оформлении: читается вместе с показами.
        payload.findGlobal({ slug: 'site-settings', depth: 0, overrideAccess: false }),
      ])
      return {
        shows: shows.docs,
        venues: venues.docs,
        performances: performances.docs,
        ticketTypes: ticketTypes.docs,
        archive: archive.docs,
        serviceFeeRub: settings?.sales?.serviceFeeRub ?? null,
        repertoireHidden: settings?.repertoireHidden ?? null,
      }
    },
    async contentDocs() {
      const [news, reviews, partners, documents, people, pages, settings] = await Promise.all([
        payload.find({ collection: 'news', where: PUBLISHED, depth: 1, ...common }),
        payload.find({
          collection: 'reviews',
          where: PUBLISHED,
          depth: 1,
          sort: '-createdAt',
          // Из связей нужны только адреса страниц.
          populate: { shows: { slug: true }, people: { slug: true, name: true } },
          ...common,
        }),
        payload.find({ collection: 'partners', where: PUBLISHED, depth: 1, ...common }),
        payload.find({ collection: 'documents', where: PUBLISHED, depth: 0, ...common }),
        payload.find({ collection: 'people', where: PUBLISHED, depth: 1, ...common }),
        payload.find({ collection: 'pages', where: PUBLISHED, depth: 1, ...common }),
        payload.findGlobal({ slug: 'site-settings', depth: 1, overrideAccess: false }),
      ])
      return {
        news: news.docs,
        reviews: reviews.docs,
        partners: partners.docs,
        documents: documents.docs,
        people: people.docs,
        pages: pages.docs,
        // Глобал ещё ни разу не сохраняли — пустой объект без контактов.
        settings: settings?.contacts?.phone ? settings : null,
      }
    },
    async countAllShows() {
      return (await payload.count({ collection: 'shows', overrideAccess: true })).totalDocs
    },
  }
}

/** Остатки из ядра продаж; модуль подгружается лениво — статическая сборка его не трогает. */
export const inventoryStock: StockReader = async (performanceIds) => {
  const { getInventory } = await import('../inventory')
  return (await getInventory()).availabilityOf(performanceIds)
}

/** Остатки Ticketscloud; модуль подгружается лениво — статическая сборка его не трогает. */
export const ticketscloudWidgetStock: WidgetStockReader = async () => {
  const { ticketscloudStock } = await import('../ticketscloud')
  const read = ticketscloudStock()
  return read ? read() : null
}

let shared: SiteData | undefined

/** Данные сайта для серверных страниц (один экземпляр на процесс). */
export const siteData = (): SiteData =>
  (shared ??= createSiteData({
    reader: payloadReader,
    stock: inventoryStock,
    widgetStock: ticketscloudWidgetStock,
  }))

export const loadShowsData = () => siteData().loadShowsData()
export const loadSiteShows = () => siteData().loadSiteShows()
export const loadSiteContent = () => siteData().loadSiteContent()

export { DEFAULT_SEO, resolveSiteSeo, type ResolvedSiteSeo } from './seo'
