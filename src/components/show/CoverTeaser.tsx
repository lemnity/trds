'use client'

import { useState } from 'react'

import type { ShowTeaser } from '@/modules/shows'

import styles from './ShowHeaderCompact.module.css'
import { TeaserPlayer } from './TeaserPlayer'

/**
 * Тизер в обложке спектакля: кнопка поверх обложки, по нажатию плеер встаёт на её место. До
 * нажатия браузер к сервису видео не обращается.
 */
export function CoverTeaser({ teaser, title }: { teaser: ShowTeaser; title: string }) {
  const [opened, setOpened] = useState(false)
  if (opened)
    return (
      <div className={styles.teaserPlayer}>
        <TeaserPlayer teaser={teaser} title={title} />
      </div>
    )
  return (
    <div className={styles.teaserCta}>
      <button type="button" className={styles.teaserButton} onClick={() => setOpened(true)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18">
          <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
        </svg>
        Смотреть тизер
      </button>
    </div>
  )
}
