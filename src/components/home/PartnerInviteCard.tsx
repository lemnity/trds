'use client'

import { buttonVariants } from '@heroui/styles'
import { useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import styles from './PartnerList.module.css'

/** Связь для будущих партнёров: Telegram руководителя и почта театра (из админки). */
export type PartnerInvite = { telegramHref: string; email: string }

/**
 * «Стать партнёром»: в сетке — одна ячейка с заголовком; по нажатию раскрывается на две колонки
 * и показывает текст и кнопки связи. Анимация одна — размер карточки плавно переходит от старого
 * к новому (замер до и после, Web Animations), ряд сетки растёт вместе с ней, текст проявляется.
 * «Без движения» — сразу, без анимации.
 */
export function PartnerInviteCard({ invite }: { invite: PartnerInvite }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const card = useRef<HTMLLIElement>(null)
  const running = useRef<Animation | null>(null)

  const toggle = () => {
    const el = card.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOpen((v) => !v)
      return
    }
    running.current?.cancel()
    const from = el.getBoundingClientRect()
    flushSync(() => setOpen((v) => !v))
    const to = el.getBoundingClientRect()
    running.current = el.animate(
      [
        { width: `${from.width}px`, height: `${from.height}px` },
        { width: `${to.width}px`, height: `${to.height}px` },
      ],
      { duration: 450, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
    )
  }

  return (
    <li ref={card} className={styles.invite} data-open={open || undefined}>
      <button
        type="button"
        className={styles.inviteToggle}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        <span className={styles.inviteTitle}>Стать партнёром</span>
        <span className={styles.inviteIcon} aria-hidden="true" />
      </button>

      <div id={panelId} className={styles.invitePanel} hidden={!open}>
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
              className={buttonVariants({ variant: 'outline', className: styles.inviteSecondary })}
              href={`mailto:${invite.email}?subject=${encodeURIComponent('Партнёрство с театром TURDUS')}`}
            >
              Написать на почту
            </a>
          </div>
        </div>
      </div>
    </li>
  )
}
