import type { CollectionBeforeChangeHook, Payload, PayloadRequest } from 'payload'

import { PERFORMANCES_SLUG } from './inventorySync'

/** Флаг `req.context`: отмену ставит действие админки, а не форма. */
export const CANCELLATION_CONTEXT = 'performanceCancellation'

export type PerformanceCancellationFields = {
  status: 'scheduled' | 'cancelled'
  cancelledAt: string | null
  reason: string | null
  publicNote: string | null
}

type WithCancellation = { cancellation?: Partial<PerformanceCancellationFields> | null }

const isCancelled = (doc: WithCancellation | null | undefined) =>
  doc?.cancellation?.status === 'cancelled'

/** Показ не отменён — значение группы отмены у всего, что пишется мимо действия отмены. */
export const SCHEDULED: PerformanceCancellationFields = {
  status: 'scheduled',
  cancelledAt: null,
  reason: null,
  publicNote: null,
}

/**
 * Поля отмены пишет только действие «Отменить показ и вернуть деньги всем» (флаг в `req.context`
 * вместе с `overrideAccess`) — одновременно с постановкой массового возврата. Всё остальное
 * (форма, REST/GraphQL, дублирование показа, «другие даты», восстановление версии) отмену
 * не ставит и не снимает:
 * - отменённый показ остаётся отменённым: сохранение (в том числе публикация старого черновика,
 *   где отмены ещё не было) не возвращает его в продажу — деньги зрителям уже возвращаются;
 * - новый (в том числе дубликат отменённого) и не отменённый показ — всегда «идёт по плану»:
 *   иначе показ стал бы «отменённым» без очереди возвратов.
 * Доступ к полям группы закрыт и на уровне полей (`access` → false); хук — второй рубеж.
 */
export const keepPerformanceCancellation: CollectionBeforeChangeHook = ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (req.context?.[CANCELLATION_CONTEXT]) return data
  const original =
    operation === 'create' ? undefined : (originalDoc as WithCancellation | undefined)
  if (isCancelled(original)) return { ...data, cancellation: { ...original!.cancellation } }
  return { ...data, cancellation: { ...SCHEDULED } }
}

/** Поля, которые Payload не принимает обратно в `update` (служебные и join). */
const STRIP = ['id', 'createdAt', 'updatedAt', 'ticketTypes', '_status'] as const

const dataOf = (doc: Record<string, unknown>) => {
  const rest = { ...doc }
  for (const key of STRIP) delete rest[key]
  return rest
}

/**
 * Записать отмену в документ показа, не сломав публикацию. У Payload 3 `update()` берёт за основу
 * последнюю версию: при неопубликованном черновике новее опубликованного частичное обновление
 * легло бы в черновик и сняло показ с сайта. Поэтому: опубликованная версия сохраняется целиком
 * с отменой и `_status: published`, затем черновик — целиком, тоже с отменой.
 */
export async function writePerformanceCancellation(
  payload: Payload,
  id: number | string,
  cancellation: PerformanceCancellationFields,
  req?: PayloadRequest,
) {
  const common = {
    collection: PERFORMANCES_SLUG,
    id,
    depth: 0,
    overrideAccess: true,
    context: { [CANCELLATION_CONTEXT]: true },
    ...(req && { req }),
  } as const
  const published = (await payload.findByID({ ...common, draft: false })) as unknown as Record<
    string,
    unknown
  > & { _status?: string | null; updatedAt?: string }
  const latest = (await payload.findByID({ ...common, draft: true })) as unknown as Record<
    string,
    unknown
  > & { _status?: string | null; updatedAt?: string }
  const pendingDraft =
    published._status === 'published' &&
    latest._status === 'draft' &&
    latest.updatedAt !== published.updatedAt
  if (!pendingDraft) {
    await payload.update({
      ...common,
      draft: false,
      data: { cancellation } as never,
    })
    return
  }
  await payload.update({
    ...common,
    draft: false,
    data: { ...dataOf(published), cancellation, _status: 'published' } as never,
  })
  await payload.update({
    ...common,
    draft: true,
    data: { ...dataOf(latest), cancellation } as never,
  })
}
