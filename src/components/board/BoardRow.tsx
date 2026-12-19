import Image from 'next/image'
import Link from 'next/link'

import { formatRub } from '@/lib/money'
import { serviceFeeNote } from '@/modules/checkout'
import { formatAge, formatPerformanceDate, type PerformanceView } from '@/modules/shows'

import { ButtonLink } from '../ui/ButtonLink'
import { Availability } from '../ui/Availability'
import { PremiereBadge } from '../ui/PremiereBadge'
import { VenueTag } from '../ui/VenueTag'
import styles from './Board.module.css'
import { cardClass } from '../ui/card'

type Props = {
  item: PerformanceView
  highlight?: boolean
  /** На странице спектакля название не повторяем. */
  showTitle?: boolean
}

export function BoardRow({ item, highlight = false, showTitle = true }: Props) {
  const date = formatPerformanceDate(item.startsAt)
  const age = formatAge(item.show.ageLimit)

  return (
    <article className={cardClass(`${styles.row} ${highlight ? styles.highlight : ''}`)}>
      <div className={styles.thumb} aria-hidden="true">
        <Image src={item.show.imageUrl} alt="" fill sizes="7rem" />
      </div>
      <div className={styles.date}>
        <span className={styles.day}>{date.day}</span>
        <span className={styles.month}>
          {date.month}, {date.weekday}
        </span>
      </div>
      <p className={styles.time}>
        <span className="visually-hidden">Начало в </span>
        {date.time}
      </p>
      <div className={styles.title}>
        {(highlight || item.show.premiere || item.cancelled) && (
          <p className={styles.badges}>
            {item.cancelled && (
              <span className={`${styles.badge} ${styles.cancelledBadge}`}>Отменён</span>
            )}
            {highlight && !item.cancelled && <span className={styles.badge}>Ближайший показ</span>}
            {item.show.premiere && <PremiereBadge />}
          </p>
        )}
        {showTitle ? (
          <h3>
            <Link href={`/shows/${item.show.slug}`}>{item.show.title}</Link>
          </h3>
        ) : null}
        <p className={styles.genre}>
          {showTitle ? [item.show.genre, age].filter(Boolean).join(' · ') : item.venue.address}
        </p>
        {item.cancelled && (
          <p className={styles.cancelReason}>
            Показ отменён: {item.cancelled.reason.replace(/[.\s]+$/, '')}. Деньги за билеты вернутся
            автоматически.
          </p>
        )}
      </div>
      <div className={styles.venue}>
        <VenueTag kind={item.venue.kind} />
        <span>{item.venue.title}</span>
      </div>
      <div className={styles.action}>
        {item.salesOpen && item.availability?.level !== 'none' ? (
          <>
            {/* Продажа через виджет — цены на сайте нет, только кнопка. */}
            {item.minPriceKopecks !== null && (
              <span className={styles.price}>
                от {formatRub(item.minPriceKopecks)}
                {item.pricePlaceholder && (
                  <span className={styles.placeholder}>предварительно</span>
                )}
                {item.serviceFeeKopecks > 0 && (
                  <span className={styles.fee}>{serviceFeeNote(item.serviceFeeKopecks)}</span>
                )}
              </span>
            )}
            <ButtonLink href={`/shows/${item.show.slug}?date=${item.id}#tickets`}>
              Билеты
              <span className="visually-hidden">
                {' '}
                на «{item.show.title}», {date.longDate}
              </span>
            </ButtonLink>
          </>
        ) : null}
        <div className={styles.availability}>
          <Availability
            availability={item.availability}
            salesOpen={item.salesOpen}
            cancelled={item.cancelled !== null}
          />
        </div>
      </div>
    </article>
  )
}
