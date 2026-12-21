'use client'

import { useState } from 'react'

import styles from './ShowHeaderCompact.module.css'

/** Плеер с автозапуском: зритель уже нажал «Смотреть тизер». */
const withAutoplay = (src: string) => {
  try {
    const url = new URL(src)
    url.searchParams.set('autoplay', '1')
    return url.toString()
  } catch {
    return src
  }
}

/**
 * Тизер в обложке спектакля: кнопка поверх обложки, по нажатию плеер встаёт на её место. До
 * нажатия браузер к сервису видео не обращается (IP и данные браузера уходят только после
 * нажатия — об этом подпись под кнопкой, 152-ФЗ).
 */
export function CoverTeaser({
  src,
  service,
  title,
}: {
  src: string
  service: string
  title: string
}) {
  const [opened, setOpened] = useState(false)
  if (opened)
    return (
      <div className={styles.teaserPlayer}>
        <iframe
          src={withAutoplay(src)}
          title={`Тизер спектакля «${title}»`}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
        />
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
      <p className={styles.teaserNote}>
        Видео с сервиса {service}: после нажатия он получит ваш IP-адрес и данные браузера.
      </p>
    </div>
  )
}
