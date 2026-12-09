import { buttonVariants } from '@heroui/styles'
import Image from 'next/image'

import { cardClass } from '@/components/ui/card'
import type { Partner } from '@/modules/content'

import styles from './PartnerList.module.css'

/** Вид заведения перед названием — в инициалы не идёт («Бар «Дом Культуры»» → «ДК»). */
const KIND = /^(бар|лофт|ресторан|отель|студия|фонд|ано|кафе|клуб)\s+/i

/** Инициалы для плашки вместо логотипа: название в «ёлочках», иначе без вида заведения. */
export function partnerInitials(name: string): string {
  const quoted = name.match(/«([^»]+)»/)?.[1]
  const words = (quoted ?? name.replace(KIND, ''))
    .split(/[\s,?–—-]+/)
    .filter((w) => /^[\p{L}\d]/u.test(w) && !/^(и|на|в|of|and)$/i.test(w))
  return words
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}

/**
 * Партнёры и площадки: у каждой карточки одинаковое место под логотип — названия и роли стоят
 * на одной линии. Логотип — из админки (Партнёры → «Логотип»); пока его нет — плашка с инициалами.
 */
/** Связь для будущих партнёров: Telegram руководителя и почта театра (из админки). */
export type PartnerInvite = { telegramHref: string; email: string }

export function PartnerList({ partners, invite }: { partners: Partner[]; invite?: PartnerInvite }) {
  return (
    <ul className={styles.list}>
      {partners.map((p) => {
        const body = (
          <>
            <span className={styles.logo} aria-hidden="true">
              {p.logoUrl ? (
                <Image src={p.logoUrl} alt="" fill sizes="12rem" unoptimized />
              ) : (
                <span className={styles.initials}>{partnerInitials(p.name)}</span>
              )}
            </span>
            <span className={styles.name}>{p.name}</span>
            <span className={styles.role}>{p.role}</span>
          </>
        )
        return (
          <li key={p.name} className={cardClass(styles.card)}>
            {p.url ? (
              <a className={styles.link} href={p.url} target="_blank" rel="noopener noreferrer">
                {body}
              </a>
            ) : (
              body
            )}
          </li>
        )
      })}
      {invite && (
        <li className={styles.invite}>
          <h3 className={styles.inviteTitle}>Стать партнёром</h3>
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
        </li>
      )}
    </ul>
  )
}
