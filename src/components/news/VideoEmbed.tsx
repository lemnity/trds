'use client'

import { useState } from 'react'

type Props = {
  src: string
  title: string
  /** Сервис плеера с правообладателем (videoService().name) — для заглушки. */
  service: string
  frameClassName?: string
  consentClassName?: string
}

/**
 * Плеер из новости — любой (YouTube, VK Видео, Rutube) грузится только по нажатию: до него
 * браузер не обращается к сервису видео, и тот не получает IP и данные браузера зрителя
 * (а иностранный — не получает их за рубежом, 152-ФЗ ст. 12).
 */
export function VideoEmbed({ src, title, service, frameClassName, consentClassName }: Props) {
  const [opened, setOpened] = useState(false)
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
            Видео размещено на сервисе {service}. После нажатия плеер загрузится с его серверов, и
            сервис получит ваш IP-адрес и данные браузера.
          </p>
        </div>
      )}
    </div>
  )
}
