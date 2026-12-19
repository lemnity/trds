import type { Metadata } from 'next'
import { Suspense } from 'react'

import { AfishaBoard } from '@/components/afisha/AfishaBoard'
import { Board } from '@/components/board/Board'
import { JsonLd } from '@/components/site/JsonLd'
import { getSiteShows } from '@/app/(frontend)/site-data'
import { SITE_URL } from '@/lib/site'
import { listUpcoming } from '@/modules/shows'
import { breadcrumbsJsonLd, theaterEventJsonLd } from '@/modules/structured-data'

import styles from '../page-head.module.css'

export const metadata: Metadata = {
  alternates: { canonical: '/afisha' },
  title: { absolute: 'Афиша спектаклей в Екатеринбурге — купить билеты | Модный театр TURDUS' },
  description:
    'Афиша модного театра TURDUS в Екатеринбурге: ближайшие спектакли, иммерсивные и камерные постановки, даты, площадки и цены. Билеты — на сайте театра.',
}

/** Разметка событий на афише — не больше этого числа ближайших показов. */
const EVENTS_IN_MARKUP = 60

export default async function AfishaPage() {
  const data = await getSiteShows()
  // Отменённые показы остаются в афише с пометкой «Отменён» — не исчезают молча.
  const upcoming = listUpcoming(data, new Date(), { includeCancelled: true })
  const shows = new Map(data.shows.map((show) => [show.slug, show]))
  const events = upcoming.slice(0, EVENTS_IN_MARKUP).flatMap((view) => {
    const show = shows.get(view.show.slug)
    return show ? [theaterEventJsonLd(SITE_URL, { view, show })] : []
  })
  return (
    <div className="container">
      <JsonLd
        data={[
          breadcrumbsJsonLd(SITE_URL, [
            { name: 'Главная', path: '/' },
            { name: 'Афиша', path: '/afisha' },
          ]),
          ...events,
        ]}
      />
      <header className={styles.head}>
        <h1 className={styles.title}>Афиша</h1>
        <p className={styles.lead}>Даты, площадки и билеты. Время — екатеринбургское.</p>
      </header>
      {/* Фильтр читает ?kind= из адреса; без JS показывается полный список. */}
      <Suspense fallback={<Board items={upcoming} label="Все ближайшие показы" />}>
        <AfishaBoard items={upcoming} />
      </Suspense>
    </div>
  )
}
