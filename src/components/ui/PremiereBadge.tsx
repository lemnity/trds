import { Chip } from '@heroui/react'

import styles from './PremiereBadge.module.css'

/**
 * Бейдж «Премьера» — по пометке театра (поле premiere спектакля). На слайде главной — и статус
 * из поля «Статус на слайде» («Скоро», «Последний показ»).
 */
export function PremiereBadge({
  overlay = false,
  label = 'Премьера',
}: {
  overlay?: boolean
  label?: string
}) {
  return (
    <Chip
      size="sm"
      color="accent"
      variant="primary"
      className={`${styles.badge} ${overlay ? styles.overlay : ''}`}
    >
      {label}
    </Chip>
  )
}
