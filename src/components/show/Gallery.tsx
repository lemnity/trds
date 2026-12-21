import Image from 'next/image'

import { reveal } from '@/components/ui/reveal'
import styles from './Gallery.module.css'
import { GalleryTeaser, type GalleryTeaserVideo } from './GalleryTeaser'

export type GalleryItem = { src: string; alt: string; caption?: string }

type Props = {
  /** Подпись списка для экранного диктора. */
  label: string
  items: GalleryItem[]
  /** Телефон: лента вбок (по умолчанию) или та же масонри-сетка в две колонки. */
  mobile?: 'strip' | 'masonry'
  /** Тизер спектакля — большим блоком над фото, видео по нажатию. */
  video?: GalleryTeaserVideo | null
}

/**
 * Фото масонри-сеткой (CSS columns). Фото одного спектакля обычно в одной пропорции,
 * поэтому ритм задают плитки разной высоты (4:5, 3:2, 1:1, 4:3); фото заполняет плитку
 * (object-fit: cover). Высота плитки известна до загрузки — сетка не прыгает.
 */
export function Gallery({ label, items, mobile = 'strip', video }: Props) {
  // Фото рядом с тизером — не тот же кадр, что на заставке видео.
  const side = video ? items.find((item) => item.src !== video.posterSrc) : undefined
  const list = items.length > 0 && (
    <ul className={styles.masonry} data-mobile={mobile} aria-label={label}>
      {items.map((item, i) => (
        <li
          key={item.src}
          className={styles.tile}
          data-side={item === side ? '' : undefined}
          {...reveal(i % 4)}
        >
          <Image
            src={item.src}
            alt={item.alt}
            fill
            sizes="(min-width: 80rem) 25vw, (min-width: 60rem) 33vw, 50vw"
          />
          {item.caption && <span className={styles.caption}>{item.caption}</span>}
        </li>
      ))}
    </ul>
  )
  if (!video) return list || null
  // Тизер — первым рядом над фото: на широком экране видео на все колонки сетки, кроме последней,
  // рядом фото той же высоты (в сетке ниже оно тогда скрыто); на телефоне видео во всю ширину.
  return (
    <div className={styles.withVideo} data-side={side ? '' : undefined}>
      <div className={styles.featureRow}>
        <GalleryTeaser video={video} />
        {side && (
          <div className={styles.side} aria-hidden="true">
            <Image src={side.src} alt="" fill sizes="25vw" />
          </div>
        )}
      </div>
      {list}
    </div>
  )
}

/** Фото одного спектакля: подпись «Сцена из спектакля …, фото N». */
export const showGalleryItems = (photos: string[], title: string): GalleryItem[] =>
  photos.map((src, i) => ({ src, alt: `Сцена из спектакля «${title}», фото ${i + 1}` }))
