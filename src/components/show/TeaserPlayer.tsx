'use client'

import type { ShowTeaser } from '@/modules/shows'

/** Плеер с автозапуском: зритель уже нажал «Смотреть». */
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
 * Тизер после нажатия: файл из «Медиа» — встроенный плеер браузера, ссылка — плеер сервиса
 * (VK Видео, Rutube, YouTube). Заполняет родителя (position: absolute; inset: 0).
 */
export function TeaserPlayer({
  teaser,
  title,
  className,
}: {
  teaser: ShowTeaser
  title: string
  className?: string
}) {
  if (teaser.kind === 'file')
    return (
      <video
        className={className}
        controls
        autoPlay
        playsInline
        aria-label={`Тизер спектакля «${title}»`}
      >
        <source
          src={teaser.src}
          type={teaser.mimeType === 'video/quicktime' ? 'video/mp4' : teaser.mimeType}
        />
      </video>
    )
  return (
    <iframe
      className={className}
      src={withAutoplay(teaser.src)}
      title={`Тизер спектакля «${title}»`}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
      allowFullScreen
    />
  )
}
