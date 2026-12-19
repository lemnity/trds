'use client'

import { useState } from 'react'

type Props = {
  src: string
  title: string
  /** Иностранная площадка (foreignVideoService) — плеер только по клику; null — сразу. */
  foreignService: string | null
  frameClassName?: string
  consentClassName?: string
}

/**
 * Плеер из новости. Иностранный (YouTube) грузится только по нажатию: до него браузер не
 * обращается к площадке, и IP зрителя за рубеж не уходит (152-ФЗ ст. 12).
 */
export function VideoEmbed({
  src,
  title,
  foreignService,
  frameClassName,
  consentClassName,
}: Props) {
  const [opened, setOpened] = useState(foreignService === null)
  return (
    <div className={frameClassName}>
      {opened ? (
        <iframe
          src={src}
          title={title}
          loading="lazy"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
        />
      ) : (
        <div className={consentClassName}>
          <button type="button" onClick={() => setOpened(true)}>
            Смотреть видео
          </button>
          <p>
            Видео размещено на сервисе {foreignService}. После нажатия плеер загрузится с его
            серверов, и сервис получит ваш IP-адрес и данные браузера.
          </p>
        </div>
      )}
    </div>
  )
}
