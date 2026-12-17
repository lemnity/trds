'use client'

import { buttonVariants } from '@heroui/styles'
import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState, type CSSProperties } from 'react'

import styles from './CorporateBanner.module.css'

/** Сколько держится один кадр; передаётся в CSS как --slide-ms (индикатор и наезд камеры). */
const SLIDE_MS = 6000
/** Больше кадров на главной не нужно: остальные — в галерее /corporate. */
const MAX_SLIDES = 6

/**
 * Баннер «Корпоративы с театром»: фон — слайд-шоу фото с прошедших корпоративов
 * (раздел «Корпоративы» в админке, в том же порядке); кадры сменяются наплывом
 * с медленным наездом. Слайд-шоу стоит, пока вкладка скрыта или включено «без движения».
 */
export function CorporateBanner({ photos }: { photos: string[] }) {
  const slides = photos.slice(0, MAX_SLIDES)
  const [active, setActive] = useState(0)

  useEffect(() => {
    if (slides.length < 2) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = setInterval(() => {
      if (!document.hidden) setActive((i) => (i + 1) % slides.length)
    }, SLIDE_MS)
    return () => clearInterval(timer)
  }, [slides.length])

  return (
    <div className={styles.banner} style={{ '--slide-ms': `${SLIDE_MS}ms` } as CSSProperties}>
      <div className={styles.slides} aria-hidden="true">
        {slides.map((src, i) => (
          <div key={src} className={styles.slide} data-active={i === active || undefined}>
            <Image src={src} alt="" fill sizes="100vw" />
          </div>
        ))}
      </div>

      <div className={styles.content}>
        <h2 id="corporate-title" className={styles.title}>
          Корпоративы с театром
        </h2>
        <p className={styles.lead}>
          Спектакль или иммерсивный перформанс для вашей компании и частных гостей — превратим
          событие в театральный вечер.
        </p>
        <div className={styles.actions}>
          <Link
            href="/corporate#lead-title"
            className={buttonVariants({ className: styles.primary })}
          >
            Оставить заявку
          </Link>
          <Link
            href="/corporate#corp-photos-title"
            className={buttonVariants({ variant: 'outline', className: styles.secondary })}
          >
            Фото с событий
          </Link>
        </div>
      </div>

      {slides.length > 1 && (
        <ol className={styles.progress} aria-hidden="true">
          {slides.map((src, i) => (
            <li key={src} data-active={i === active || undefined} />
          ))}
        </ol>
      )}
    </div>
  )
}
