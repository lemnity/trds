import { plural } from '@/lib/plural'

import type { Availability, EventType, VenueKind } from './types'

export { plural }

// Формат площадки — главное отличие театра: спектакли идут вне классической сцены.
export const VENUE_KIND_LABELS: Record<VenueKind, string> = {
  bar: 'Бар',
  restaurant: 'Ресторан',
  loft: 'Лофт',
  apartment: 'Квартира',
  stage: 'Сцена',
  city: 'Город',
}

/** «2 ч 40 мин»; с антрактом — «2 ч 40 мин + антракт». Без длительности — null (антракт один не пишем). */
export const formatDuration = (minutes: number | null, intermission = false): string | null => {
  if (minutes === null) return null
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const time = h === 0 ? `${m} мин` : m === 0 ? `${h} ч` : `${h} ч ${m} мин`
  return intermission ? `${time} + антракт` : time
}

export const formatAge = (age: number | null): string | null => (age === null ? null : `${age}+`)

/**
 * Пометка акционного билета для покупателя до оплаты (ч. 14 ст. 52.1 Основ о культуре, ЗоЗПП
 * ст. 10): такой билет не возвращается, кроме уважительных причин.
 */
export const PROMO_REFUND_NOTE =
  'акционный: возврат только при отмене, переносе или замене спектакля, болезни или смерти близкого'

/** Категории информационной продукции (436-ФЗ ст. 6, знак — ст. 12): других значений нет. */
export const AGE_RATINGS = [0, 6, 12, 16, 18] as const

/**
 * Проверка возрастного знака спектакля для CMS. Знак обязателен на афише и в каждом анонсе
 * (436-ФЗ ст. 11 ч. 2, ст. 12), поэтому без него спектакль не публикуется.
 */
export const validateAgeLimit = (value: number | null | undefined): true | string => {
  if (value === null || value === undefined) return 'Возрастной знак обязателен (436-ФЗ).'
  return (AGE_RATINGS as readonly number[]).includes(value)
    ? true
    : 'Возрастной знак — только 0, 6, 12, 16 или 18.'
}

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  spectacle: 'Спектакль',
  immersive: 'Иммерсивный спектакль',
  performance: 'Перформанс',
  concert: 'Концерт, кабаре',
  promenade: 'Спектакль-променад',
}

/** Подпись индикатора остатка: «Свободно N из M», «Осталось N билетов», «Билетов нет». */
export const availabilityText = (a: Availability | null, salesOpen = false): string => {
  // Остаток неизвестен, а продажа открыта — продаёт виджет билетной системы.
  if (!a) return salesOpen ? 'Билеты в продаже' : 'Продажа на сайте не открыта'
  if (a.level === 'none') return 'Билетов нет'
  if (a.level === 'few')
    return `${plural(a.available, 'Остался', 'Осталось', 'Осталось')} ${a.available} ${plural(a.available, 'билет', 'билета', 'билетов')}`
  return `Свободно ${a.available} из ${a.capacity}`
}
