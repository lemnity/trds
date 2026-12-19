'use client'

import { buttonVariants } from '@heroui/styles'
import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import styles from './PartnerList.module.css'

/** Связь для будущих партнёров: Telegram руководителя и почта театра (из админки). */
export type PartnerInvite = { telegramHref: string; email: string }

/**
 * Как раскрывается карточка:
 * - `wide` — справа в ряду есть место: ячейка занимает две колонки, ряд растёт вместе с ней;
 * - `over` — карточка в последней колонке: ячейка остаётся прежней, панель шириной в две колонки
 *   ложится влево поверх соседней карточки, высота ряда не меняется;
 * - `inline` — узкий экран: карточка растёт вниз в своей ячейке.
 */
type Mode = 'wide' | 'over' | 'inline'

const DESKTOP = '(min-width: 48rem)'

/**
 * «Стать партнёром»: в сетке — одна ячейка с заголовком; по нажатию показывает текст и кнопки
 * связи (см. `Mode`). Анимация одна — размер плавно переходит от старого к новому (замер до и
 * после, Web Animations), текст проявляется. «Без движения» — сразу, без анимации.
 */
export function PartnerInviteCard({ invite }: { invite: PartnerInvite }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>('inline')
  const panelId = useId()
  const card = useRef<HTMLLIElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const running = useRef<Animation | null>(null)
  const closing = useRef(false)

  /* Режим по положению ячейки в ряду: есть ли справа ещё одна колонка. */
  const pickMode = (): Mode => {
    const el = card.current
    const list = el?.parentElement
    if (!el || !list || !window.matchMedia(DESKTOP).matches) return 'inline'
    const gap = parseFloat(getComputedStyle(list).columnGap) || 0
    const cell = el.hasAttribute('data-wide') ? (el.offsetWidth - gap) / 2 : el.offsetWidth
    const fits = el.offsetLeft - list.offsetLeft + cell * 2 + gap <= list.clientWidth + 1
    return fits ? 'wide' : 'over'
  }

  /*
   * Закрытие панели «поверх»: она остаётся над соседом и прижатой вправо, гасит текст и сжимается
   * до своей ячейки — и только тогда возвращается в поток. Иначе, сразу вернувшись в ячейку, она
   * сжималась бы от левого края и прыгала.
   */
  const collapseOver = () => {
    const el = card.current
    const b = box.current
    if (closing.current) return
    if (!el || !b || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOpen(false)
      return
    }
    closing.current = true
    running.current?.cancel()
    el.setAttribute('data-closing', '')
    const from = b.getBoundingClientRect()
    const fade = panel.current?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 150,
      fill: 'forwards',
    })
    const shrink = b.animate(
      [
        { width: `${from.width}px`, height: `${from.height}px` },
        { width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` },
      ],
      { duration: 400, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'forwards' },
    )
    running.current = shrink
    shrink.onfinish = () => {
      flushSync(() => setOpen(false))
      el.removeAttribute('data-closing')
      shrink.cancel()
      fade?.cancel()
      closing.current = false
    }
  }

  useEffect(() => {
    const el = card.current
    const list = el?.parentElement
    if (!open || !el || !list) return
    const ro = new ResizeObserver(() => setMode(pickMode()))
    ro.observe(list)
    // Панель поверх соседней карточки закрывается по Esc и по нажатию мимо неё.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && el.hasAttribute('data-over')) {
        collapseOver()
        toggleRef.current?.focus()
      }
    }
    const onPointer = (e: PointerEvent) => {
      if (el.hasAttribute('data-over') && !el.contains(e.target as Node)) collapseOver()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      ro.disconnect()
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  const toggle = () => {
    if (closing.current) return
    if (open && mode === 'over') {
      collapseOver()
      return
    }
    const nextMode = open ? mode : pickMode()
    // В режиме «поверх» растёт сама панель, в остальных — ячейка сетки.
    const target = nextMode === 'over' ? box.current : card.current
    if (!target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setMode(nextMode)
      setOpen((v) => !v)
      return
    }
    running.current?.cancel()
    const from = target.getBoundingClientRect()
    flushSync(() => {
      setMode(nextMode)
      setOpen((v) => !v)
    })
    const to = target.getBoundingClientRect()
    running.current = target.animate(
      [
        { width: `${from.width}px`, height: `${from.height}px` },
        { width: `${to.width}px`, height: `${to.height}px` },
      ],
      { duration: 450, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
    )
  }

  return (
    <li
      ref={card}
      className={styles.invite}
      data-open={open || undefined}
      data-wide={(open && mode === 'wide') || undefined}
      data-over={(open && mode === 'over') || undefined}
    >
      <div ref={box} className={styles.inviteBox}>
        <button
          ref={toggleRef}
          type="button"
          className={styles.inviteToggle}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
        >
          <span className={styles.inviteTitle}>Стать партнёром</span>
          <span className={styles.inviteIcon} aria-hidden="true" />
        </button>

        <div ref={panel} id={panelId} className={styles.invitePanel} hidden={!open}>
          <div className={styles.invitePanelInner}>
            <p className={styles.inviteText}>
              Площадка, бренд или медиа? Сделаем вместе спектакль, событие или спецпроект.
            </p>
            <div className={styles.inviteActions}>
              <a
                className={buttonVariants({ className: styles.invitePrimary })}
                href={invite.telegramHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                Написать в Telegram
              </a>
              <a
                className={buttonVariants({
                  variant: 'outline',
                  className: styles.inviteSecondary,
                })}
                href={`mailto:${invite.email}?subject=${encodeURIComponent('Партнёрство с театром TURDUS')}`}
              >
                Написать на почту
              </a>
            </div>
          </div>
        </div>
      </div>
    </li>
  )
}
