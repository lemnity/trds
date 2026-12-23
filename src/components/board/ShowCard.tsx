import Image from 'next/image'
import Link from 'next/link'

import { formatAge, formatPerformanceDate, type PerformanceView } from '@/modules/shows'

import { Availability } from '../ui/Availability'
import { PremiereBadge } from '../ui/PremiereBadge'
import styles from './ShowCard.module.css'
import { cardClass } from '../ui/card'

type Props = {
  item: PerformanceView
  posterUrl: string
  /**
   * Копия карточки для бесконечной ленты: мышью и касанием кликается, но ссылка выведена из
   * порядка Tab (диктор её не видит — список с aria-hidden). Не inert: inert гасит и клики,
   * а боковые копии видны на экране.
   */
  duplicate?: boolean
  /** `sizes` афиши: по умолчанию — карточка в сетке; лента главной передаёт свою ширину. */
  sizes?: string
}

const GRID_SIZES = '(min-width: 60rem) 25vw, (min-width: 36rem) 50vw, 100vw'

export function ShowCard({ item, posterUrl, duplicate = false, sizes = GRID_SIZES }: Props) {
  const date = formatPerformanceDate(item.startsAt)
  return (
    <article className={cardClass(styles.card)}>
      <div className={styles.media}>
        {item.show.premiere && <PremiereBadge overlay />}
        <Image src={posterUrl} alt="" fill sizes={sizes} />
      </div>
      <div className={styles.body}>
        <p className={styles.meta}>
          <span>
            {date.longDate}, {date.time}
          </span>
        </p>
        <h3 className={styles.title}>
          <Link href={`/shows/${item.show.slug}`} tabIndex={duplicate ? -1 : undefined}>
            {item.show.title}
          </Link>
        </h3>
        <p className={styles.genre}>
          {[item.show.genre, formatAge(item.show.ageLimit)].filter(Boolean).join(' · ')}
        </p>
        <div className={styles.availability}>
          <Availability availability={item.availability} salesOpen={item.salesOpen} />
        </div>
      </div>
    </article>
  )
}
