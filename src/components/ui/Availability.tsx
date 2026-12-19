import { Meter } from '@heroui/react'

import { availabilityText, type Availability as AvailabilityData } from '@/modules/shows'

import styles from './Availability.module.css'

const COLOR = { many: 'success', few: 'warning', none: 'danger' } as const

/**
 * Индикатор остатка: Meter HeroUI (доля свободных мест) и подпись. Цвет дублируется
 * текстом — не единственный признак (WCAG 1.4.1).
 */
export function Availability({
  availability,
  salesOpen = false,
  tone = 'light',
  cancelled = false,
}: {
  availability: AvailabilityData | null
  /** Продажа открыта без известного остатка (виджет билетной системы): «Билеты в продаже». */
  salesOpen?: boolean
  /** dark — на тёмном/брендовом фоне (выбранная карточка даты). */
  tone?: 'light' | 'dark'
  /** Показ отменён театром — вместо остатка «Показ отменён». */
  cancelled?: boolean
}) {
  const level = cancelled ? 'cancelled' : (availability?.level ?? (salesOpen ? 'many' : 'closed'))
  const text = cancelled ? 'Показ отменён' : availabilityText(availability, salesOpen)
  return (
    <span
      className={`${styles.indicator} ${tone === 'dark' ? styles.dark : ''}`}
      data-level={level}
    >
      {availability && !cancelled && (
        <Meter
          aria-label={text}
          size="sm"
          color={COLOR[availability.level]}
          value={availability.available}
          maxValue={Math.max(availability.capacity, 1)}
          className={styles.meter}
        >
          <Meter.Track>
            <Meter.Fill />
          </Meter.Track>
        </Meter>
      )}
      <span className={styles.text}>{text}</span>
    </span>
  )
}
