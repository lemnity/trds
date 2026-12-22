import type { Where } from 'payload'

/** Список «Показы» в админке: по 20 строк, «Загрузить ещё» добавляет следующие 20. */
export const PERFORMANCES_PAGE = 20

export type PerformancesListMode = 'upcoming' | 'past' | 'all'

/**
 * Условие и порядок вкладки: предстоящие — ближайший первым, прошедшие — последний первым.
 * «Все» — условие, которое выполняется всегда: пустое условие значит «список открыли впервые».
 */
export const listQueryFor = (
  mode: PerformancesListMode,
  now: Date,
): { where: Where; sort: string } => {
  const iso = now.toISOString()
  if (mode === 'upcoming')
    return { where: { startsAt: { greater_than_equal: iso } }, sort: 'startsAt' }
  if (mode === 'past') return { where: { startsAt: { less_than: iso } }, sort: '-startsAt' }
  return { where: { startsAt: { exists: true } }, sort: 'startsAt' }
}

/** Какая вкладка открыта; свои фильтры редактора (без условия на дату) — «Все». */
export const modeOf = (where: Where | undefined): PerformancesListMode | null => {
  if (!where || Object.keys(where).length === 0) return null
  const startsAt = (where as { startsAt?: Record<string, unknown> }).startsAt
  if (startsAt && 'greater_than_equal' in startsAt) return 'upcoming'
  if (startsAt && 'less_than' in startsAt) return 'past'
  return 'all'
}

/** Сколько строк показать после «Загрузить ещё». */
export const nextLimit = (limit: number | undefined) =>
  (limit || PERFORMANCES_PAGE) + PERFORMANCES_PAGE
