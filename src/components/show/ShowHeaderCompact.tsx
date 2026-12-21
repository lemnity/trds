import Image from 'next/image'

import { formatRub } from '@/lib/money'
import { serviceFeeNote } from '@/modules/checkout'
import { videoService } from '@/modules/content'
import { type SalePerformance, type Show } from '@/modules/shows'

import { CoverTeaser } from './CoverTeaser'
import { minPrice } from './showHeaderParts'
import styles from './ShowHeaderCompact.module.css'
import { buttonVariants } from '@heroui/styles'
import { TicketIcon } from '../ui/TicketIcon'

/** Обложка на всю ширину (название и крошки — в ShowHero над ней). */
export function ShowCover({ show }: { show: Show }) {
  const photo = show.coverUrl ?? show.gallery[0]
  // Тизер известного сервиса (VK Видео, Rutube, YouTube) — кнопкой поверх обложки.
  const service = show.teaserUrl ? videoService(show.teaserUrl) : null
  return (
    <div className="container">
      <div className={styles.media} data-kind={photo ? 'photo' : 'poster'}>
        {photo ? (
          <Image
            src={photo}
            alt=""
            fill
            priority
            sizes="100vw"
            style={show.coverFocus ? { objectPosition: show.coverFocus } : undefined}
          />
        ) : (
          <>
            <Image src={show.posterUrl} alt="" fill sizes="30vw" className={styles.backdrop} />
            <Image
              src={show.posterUrl}
              alt={`Афиша спектакля «${show.title}»`}
              fill
              priority
              sizes="(min-width: 60rem) 50vw, 100vw"
              className={styles.poster}
            />
          </>
        )}
        {show.teaserUrl && service && (
          <CoverTeaser src={show.teaserUrl} service={service.name} title={show.title} />
        )}
      </div>
    </div>
  )
}

/** Цена «от» и кнопка покупки — под карточкой «О спектакле» в правой колонке. */
export function ShowBuy({ performances }: { performances: SalePerformance[] }) {
  const price = minPrice(performances)
  if (!performances[0]) return null
  return (
    <div className={styles.buyBox}>
      {price && (
        <p className={styles.price}>
          от <strong>{formatRub(price.kopecks)}</strong>
          {price.placeholder && <span className={styles.note}> · предварительно</span>}
          {price.feeKopecks > 0 && (
            <span className={styles.note}> {serviceFeeNote(price.feeKopecks)}</span>
          )}
        </p>
      )}
      <a href="#tickets" className={buttonVariants({ fullWidth: true })}>
        <TicketIcon /> Купить билет
      </a>
    </div>
  )
}
