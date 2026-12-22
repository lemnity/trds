import type { ReactNode } from 'react'

import ui from './adminUi.module.css'

/**
 * Мелкие общие блоки своих разделов админки: статус, пустое состояние, свёрнутая сноска.
 * Без состояния и хуков — годятся и в серверных, и в клиентских компонентах. Стили —
 * adminUi.module.css (там же классы карточек, полей и таблиц).
 */

export { ui }

export type ChipTone = 'neutral' | 'ok' | 'warn' | 'bad' | 'info'

const TONE: Record<ChipTone, string | undefined> = {
  neutral: undefined,
  ok: ui.chipOk,
  warn: ui.chipWarn,
  bad: ui.chipBad,
  info: ui.chipInfo,
}

/** Статус словами на мягком цветном фоне: цвет дублирует текст, а не заменяет его. */
export function Chip({
  tone = 'neutral',
  title,
  children,
}: {
  tone?: ChipTone
  title?: string
  children: ReactNode
}) {
  return (
    <span className={[ui.chip, TONE[tone]].filter(Boolean).join(' ')} title={title}>
      {children}
    </span>
  )
}

/** Пустой список: что здесь появится и что сделать. */
export function EmptyState({
  title,
  children,
  action,
  compact = false,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
  compact?: boolean
}) {
  return (
    <div className={compact ? `${ui.empty} ${ui.emptyCompact}` : ui.empty}>
      <p className={ui.emptyTitle}>{title}</p>
      {children && <p className={ui.emptyText}>{children}</p>}
      {action && <div className={ui.emptyAction}>{action}</div>}
    </div>
  )
}

/** Правила и пояснения свёрнуты в одну строку — раскрываются по нажатию. */
export function Note({
  summary,
  children,
  defaultOpen = false,
}: {
  summary: string
  children: ReactNode
  defaultOpen?: boolean
}) {
  return (
    <details className={ui.note} open={defaultOpen || undefined}>
      <summary className={ui.noteSummary}>{summary}</summary>
      <div className={ui.noteBody}>{children}</div>
    </details>
  )
}
