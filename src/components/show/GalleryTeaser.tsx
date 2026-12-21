'use client'

import Image from 'next/image'
import { useState } from 'react'

import type { ShowTeaser } from '@/modules/shows'

import styles from './Gallery.module.css'
import { TeaserPlayer } from './TeaserPlayer'

export type GalleryTeaserVideo = {
  teaser: ShowTeaser
  /** Кадр до нажатия: обложка или фото спектакля. */
  posterSrc: string
  title: string
}

/**
 * Тизер в начале галереи — большим блоком во всю ширину: кадр с кнопкой ▶, по нажатию плеер
 * на его месте. До нажатия браузер к сервису видео не обращается.
 */
export function GalleryTeaser({ video }: { video: GalleryTeaserVideo }) {
  const [opened, setOpened] = useState(false)
  return (
    <div className={styles.feature}>
      {opened ? (
        <TeaserPlayer teaser={video.teaser} title={video.title} className={styles.player} />
      ) : (
        <>
          <Image src={video.posterSrc} alt="" fill sizes="(min-width: 75rem) 75rem, 100vw" />
          <button
            type="button"
            className={styles.play}
            onClick={() => setOpened(true)}
            aria-label={`Смотреть тизер спектакля «${video.title}»`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="36" height="36">
              <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
            </svg>
          </button>
        </>
      )}
    </div>
  )
}
