import {
  ValidationError,
  type CollectionAfterChangeHook,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
} from 'payload'

import { plural } from '@/lib/plural'
// Не через '@/modules/inventory': его вход импортирует @payload-config (цикл с этим конфигом).
import {
  capacityFromPerformance,
  createInventoryService,
  type InventoryService,
} from '@/modules/inventory/inventory'
import { pgCommerceStore } from '@/modules/inventory/pgStore'
import { getZonePlan, layoutOfPricing, parseSeatPricing, zoneTicketTypes } from '@/modules/seating'
import type { Performance } from '@/modules/shows'

import { transactionDb } from '../db'
import { publicError } from '../errors'
import { TITLE_REFRESH_CONTEXT } from './performanceTitle'

/**
 * CMS → inventory (docs/rules.md §2, docs/architecture.md §5). CMS хранит цену и квоту категории, но
 * остаток не пишет: после сохранения показа/категории вызывается `syncCapacity` в той же
 * транзакции. Отказ (вместимость ниже `sold + held`) — ошибка валидации: правка в CMS
 * откатывается целиком, inventory не меняется.
 */

export const PERFORMANCES_SLUG = 'performances'
export const TICKET_TYPES_SLUG = 'ticket-types'

type Id = number | string
type PerformanceDoc = {
  id: Id
  code: string
  startsAt?: string | null
  _status?: 'draft' | 'published' | null
  seating?: {
    planId?: string | null
    unavailableSeatIds?: string[] | null
    pricing?: unknown
  } | null
}
type TicketTypeDoc = {
  id: Id
  code: string
  title?: string | null
  capacity?: number | null
  priceKopecks?: number | null
  performance?: Id | { id: Id } | null
}

export type InventoryFor = (
  req: PayloadRequest,
) => Promise<Pick<InventoryService, 'syncCapacity' | 'removePerformance'>>

/**
 * Ключ `req.context`: категории удаляются вместе с показом — их guard не синхронизирует
 * вместимость (inventory показа уже убран `removePerformance`, синхронизация вернула бы строки).
 */
export const PERFORMANCE_DELETE_CONTEXT = 'inventorySync.performanceDelete'

const defaultInventory: InventoryFor = async (req) =>
  createInventoryService({
    store: pgCommerceStore(await transactionDb<Parameters<typeof pgCommerceStore>[0]>(req)),
  })

/** Раскладка мест показа: зоны из «Схемы зала». Битый JSON отклоняет валидация поля. */
const pricingOfDoc = (perf: PerformanceDoc) => {
  const parsed = parseSeatPricing(perf.seating?.pricing, perf.seating?.planId)
  return parsed.ok ? parsed.pricing : null
}

const idOf = (ref: TicketTypeDoc['performance']) =>
  ref && typeof ref === 'object' ? ref.id : (ref ?? null)

/** Что продаётся на показе: категории (с заменой/удалением одной) и схема зала. */
export const inventoryPerformance = (
  perf: PerformanceDoc,
  types: TicketTypeDoc[],
  override?: { code: string; capacity: number },
): Performance => {
  const pricing = pricingOfDoc(perf)
  const zonePlan = perf.seating?.planId ? getZonePlan(perf.seating.planId) : null
  // Зонная схема: зоны — категории показа (с ценой и вместимостью из «Схемы зала»).
  const zoneTypes = zonePlan ? zoneTicketTypes(zonePlan, pricing) : []
  const zoneIds = new Set(zoneTypes.map((t) => t.id))
  const ticketTypes = [
    ...types
      .filter((t) => !zoneIds.has(t.code))
      .map((t) => ({
        id: t.code,
        title: t.title ?? t.code,
        priceKopecks: t.priceKopecks ?? 0,
        capacity: override?.code === t.code ? override.capacity : (t.capacity ?? 0),
      })),
    ...zoneTypes,
  ]
  const layout = layoutOfPricing(pricing)
  return {
    id: perf.code,
    showSlug: '',
    venueId: '',
    startsAt: perf.startsAt ?? '',
    ticketTypes,
    ...(perf.seating?.planId &&
      !zonePlan && {
        seating: {
          planId: perf.seating.planId,
          pricesKopecks: {},
          unavailableSeatIds: perf.seating.unavailableSeatIds ?? [],
          ...(layout && { layout }),
        },
      }),
  }
}

const loadTypes = async (req: PayloadRequest, performanceId: Id) =>
  (
    await req.payload.find({
      collection: TICKET_TYPES_SLUG,
      where: { performance: { equals: performanceId } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req,
    })
  ).docs as unknown as TicketTypeDoc[]

const loadPerformance = async (req: PayloadRequest, id: Id) =>
  (await req.payload.findByID({
    collection: PERFORMANCES_SLUG,
    id,
    depth: 0,
    overrideAccess: true,
    req,
  })) as unknown as PerformanceDoc

const ticketsWord = (n: number) => plural(n, 'билет', 'билета', 'билетов')

async function sync(
  req: PayloadRequest,
  inventoryFor: InventoryFor,
  perf: Performance,
  collection: string,
  path: string,
  label: string,
) {
  const result = await (await inventoryFor(req)).syncCapacity(capacityFromPerformance(perf))
  if (result.ok) return result
  throw new ValidationError(
    {
      collection,
      errors: result.conflicts.map((c) => ({
        path,
        label,
        message: `Нельзя меньше проданного и забронированного: «${c.ticketTypeId}» — уже ${c.committed} ${ticketsWord(c.committed)}, указано ${c.capacity}.`,
      })),
      req,
    },
    req.t,
  )
}

/** Категория билетов сохранена → синхронизировать вместимость всего показа. */
export const syncTicketTypeCapacity =
  (inventoryFor: InventoryFor = defaultInventory): CollectionAfterChangeHook<TicketTypeDoc> =>
  async ({ doc, req }) => {
    const performanceId = idOf(doc.performance)
    if (performanceId === null) return doc
    const perf = await loadPerformance(req, performanceId)
    const types = await loadTypes(req, performanceId)
    await sync(
      req,
      inventoryFor,
      inventoryPerformance(perf, types),
      TICKET_TYPES_SLUG,
      'capacity',
      'Вместимость (квота)',
    )
    return doc
  }

/** Удаление категории: сначала обнулить её вместимость; если есть проданные — отказ. */
export const guardTicketTypeDelete =
  (inventoryFor: InventoryFor = defaultInventory): CollectionBeforeDeleteHook =>
  async ({ id, req, context }) => {
    if (context?.[PERFORMANCE_DELETE_CONTEXT]) return
    const type = (await req.payload.findByID({
      collection: TICKET_TYPES_SLUG,
      id,
      depth: 0,
      overrideAccess: true,
      req,
    })) as unknown as TicketTypeDoc
    const performanceId = idOf(type.performance)
    if (performanceId === null) return
    const perf = await loadPerformance(req, performanceId)
    const types = await loadTypes(req, performanceId)
    await sync(
      req,
      inventoryFor,
      inventoryPerformance(perf, types, { code: type.code, capacity: 0 }),
      TICKET_TYPES_SLUG,
      'capacity',
      'Вместимость (квота)',
    )
  }

/** Опубликованный показ со схемой зала → места в inventory (добавить, закрыть снятые). */
export const syncPerformanceSeating =
  (inventoryFor: InventoryFor = defaultInventory): CollectionAfterChangeHook<PerformanceDoc> =>
  async ({ doc, req, context }) => {
    if (doc._status === 'draft' || context?.[TITLE_REFRESH_CONTEXT]) return doc
    const types = await loadTypes(req, doc.id)
    if (!doc.seating?.planId && types.length === 0) return doc
    await sync(
      req,
      inventoryFor,
      inventoryPerformance(doc, types),
      PERFORMANCES_SLUG,
      'seating',
      'Схема зала',
    )
    return doc
  }

/**
 * Отказ в удалении, который доходит до админки текстом. Payload (3.90) показывает сообщение
 * ошибки `beforeDelete`, только если она публичная: одиночное удаление — routeError/formatErrors
 * → `errors[].message` в toast; массовое — `{ message, isPublic }` в `errors` ответа, toast
 * с этим описанием. Непубличная ошибка заменяется на «Something went wrong.». ValidationError
 * не подходит: в toast попадает её общий заголовок, а не текст поля.
 */
const refuseDelete = (message: string) => publicError(message)

/**
 * Показ удаляется, если по нему ничего не продано и не забронировано и нет позиций заказов;
 * иначе — снять с публикации. Вместе с показом в той же транзакции уходят его места и категории
 * в ядре продаж и категории билетов в CMS (их `performance` обязателен).
 */
export const guardPerformanceDelete =
  (inventoryFor: InventoryFor = defaultInventory): CollectionBeforeDeleteHook =>
  async ({ id, req }) => {
    const perf = await loadPerformance(req, id)
    const removed = await (await inventoryFor(req)).removePerformance(perf.code)
    if (!removed.ok)
      throw refuseDelete(
        'Показ с проданными или забронированными билетами нельзя удалить — снимите его с публикации.',
      )
    const types = await req.payload.delete({
      collection: TICKET_TYPES_SLUG,
      where: { performance: { equals: id } },
      overrideAccess: true,
      req,
      context: { [PERFORMANCE_DELETE_CONTEXT]: true },
    })
    // Массовое удаление не бросает — ошибки по документам в ответе.
    if (types.errors.length) {
      req.payload.logger.error(
        { errors: types.errors, performance: id },
        'Не удалось удалить категории билетов показа',
      )
      throw refuseDelete(
        'Не удалось удалить категории билетов показа — повторите или удалите их вручную.',
      )
    }
  }

/** Спектакль с показами не удаляется: иначе показы остаются без спектакля (`show` = null). */
export const guardShowDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const { totalDocs } = await req.payload.count({
    collection: PERFORMANCES_SLUG,
    where: { show: { equals: id } },
    overrideAccess: true,
    req,
  })
  if (totalDocs > 0)
    throw refuseDelete(
      `У спектакля есть показы (${totalDocs}) — сначала удалите их или перенесите на другой спектакль.`,
    )
}
