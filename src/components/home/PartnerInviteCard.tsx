'use client'

import { buttonVariants } from '@heroui/styles'
import { useId, useState } from 'react'
import { flushSync } from 'react-dom'

import styles from './PartnerList.module.css'

/** Связь для будущих партнёров: Telegram руководителя и почта театра (из админки). */
export type PartnerInvite = { telegramHref: string; email: string }

/**
 * «Стать партнёром»: в сетке — одна ячейка с заголовком; по нажатию плавно раскрывается на две
 * колонки и показывает текст и кнопки связи. Расширение ячейки анимирует View Transitions
 * (где их нет — раскрывается сразу), содержимое — CSS. «Без движения» — без анимации.
 */
export function PartnerInviteCard({ invite }: { invite: PartnerInvite }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()

  const toggle = () => {
    const next = () => flushSync(() => setOpen((v) => !v))
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!document.startViewTransition || reduce) next()
    else document.startViewTransition(next)
  }

  return (
    <li className={styles.invite} data-open={open || undefined}>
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

      <div id={panelId} className={styles.invitePanel} inert={!open}>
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
