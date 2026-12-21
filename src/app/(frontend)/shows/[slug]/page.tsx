import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { pageOpenGraph, SITE_URL } from '@/lib/site'
import { Suspense } from 'react'

import { HideWhenStarted } from '@/components/board/HideWhenStarted'
import { ShowCard } from '@/components/board/ShowCard'
import { ShowBooking } from '@/components/show/ShowBooking'
import { Gallery, showGalleryItems } from '@/components/show/Gallery'
import { ReviewsShowcase } from '@/components/home/ReviewsShowcase'
import { VideoEmbed } from '@/components/news/VideoEmbed'
import { ShowAbout } from '@/components/show/ShowAbout'
import { ShowBuy, ShowCover } from '@/components/show/ShowHeaderCompact'
import { ShowHero } from '@/components/show/ShowHero'
import { JsonLd } from '@/components/site/JsonLd'
import {
  getPersonPhotos,
  getSiteContent,
  getSiteShows,
  staticExportOnly,
  staticShowsData,
} from '@/app/(frontend)/site-data'
import { videoService } from '@/modules/content'
import { getShowPage, listPublishedShows, listUpcoming } from '@/modules/shows'
import {
  breadcrumbsJsonLd,
  metaDescription,
  playJsonLd,
  theaterEventJsonLd,
} from '@/modules/structured-data'

import styles from './show.module.css'

type Params = { slug: string }

// Статическая сборка — спектакли демо-набора; на сервере — по запросу, из CMS.
export const generateStaticParams = staticExportOnly((): Params[] => {
  const data = staticShowsData()
  return data ? listPublishedShows(data).map((s) => ({ slug: s.slug })) : []
})

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params
  const page = getShowPage(await getSiteShows(), slug, new Date())
  // notFound() здесь, а не только в странице: метаданные для роботов блокирующие — ответ 404.
  if (!page) notFound()
  const { seo } = page.show
  // Без SEO из CMS — запрос, по которому ищут: «<название> — спектакль в Екатеринбурге, билеты».
  const description = seo?.description ?? metaDescription(page.show.lead, page.show.title)
  return {
    title: seo?.title ?? {
      absolute: `«${page.show.title}» — спектакль в Екатеринбурге, билеты | TURDUS`,
    },
    description,
    alternates: { canonical: `/shows/${page.show.slug}` },
    // Обложка спектакля — горизонтальная 16:9, подходит для карточки ссылки в мессенджерах.
    openGraph: pageOpenGraph(page.show.title, seo?.imageUrl ?? page.show.posterUrl, description),
  }
}

const OTHER_SHOWS = 4

export default async function ShowPage({ params }: { params: Promise<Params> }) {
  const { slug } = await params
  const [data, personPhotos, { reviews: allReviews }] = await Promise.all([
    getSiteShows(),
    getPersonPhotos(),
    getSiteContent(),
  ])
  const now = new Date()
  const page = getShowPage(data, slug, now)
  if (!page) notFound()
  const { show, performances } = page
  // Шапка и «Купить» — по действующим датам; отменённые видны в «Даты и билеты» с пометкой.
  const scheduled = performances.filter((p) => !p.cancelled)
  const reviews = allReviews.filter((r) => r.showSlug === show.slug)

  const posters = new Map(data.shows.map((s) => [s.slug, s.previewUrl ?? s.posterUrl]))
  const seen = new Set([slug])
  const others = listUpcoming(data, now)
    .filter((p) => !seen.has(p.show.slug) && seen.add(p.show.slug))
    .slice(0, OTHER_SHOWS)

  const structured = [
    breadcrumbsJsonLd(SITE_URL, [
      { name: 'Главная', path: '/' },
      { name: 'Афиша', path: '/afisha' },
      { name: show.title, path: `/shows/${show.slug}` },
    ]),
    playJsonLd(SITE_URL, show),
    ...performances.map((p) =>
      theaterEventJsonLd(SITE_URL, { view: p, show, ticketTypes: p.ticketTypes }),
    ),
  ]

  // Плеер известного сервиса (VK Видео, Rutube, YouTube) — грузится только по нажатию.
  const teaserService = show.teaserUrl ? videoService(show.teaserUrl) : null
  const teaser =
    show.teaserUrl && teaserService ? { src: show.teaserUrl, service: teaserService.name } : null

  return (
    <>
      <JsonLd data={structured} />
      {/* Обложка первой, под ней крошки, название и факты. */}
      <ShowCover show={show} />
      <ShowHero show={show} performances={scheduled} />

      <section id="about" className={`container ${styles.about}`} aria-label="О спектакле">
        <ShowAbout show={show} photos={personPhotos} buy={<ShowBuy performances={scheduled} />} />
      </section>

      <section id="tickets" className={`container ${styles.section}`} aria-label="Даты и билеты">
        <Suspense>
          <ShowBooking performances={performances} />
        </Suspense>
      </section>

      {teaser && (
        <section id="video" className={`container ${styles.section}`} aria-labelledby="video-title">
          <h2 id="video-title" className={styles.title}>
            Видео
          </h2>
          <div className={styles.teaser}>
            <VideoEmbed
              src={teaser.src}
              title={`Тизер спектакля «${show.title}»`}
              service={teaser.service}
              frameClassName={styles.teaserFrame}
              consentClassName={styles.teaserConsent}
            />
          </div>
        </section>
      )}

      {show.gallery.length > 0 && (
        <section
          id="photos"
          className={`container ${styles.section}`}
          aria-labelledby="photos-title"
        >
          <h2 id="photos-title" className={styles.title}>
            Фото
          </h2>
          <div className={styles.gallery}>
            <Gallery
              label={`Фото спектакля «${show.title}»`}
              items={showGalleryItems(show.gallery, show.title)}
            />
          </div>
        </section>
      )}

      {/* Отзывы, привязанные к спектаклю в CMS; нет таких — блока нет. */}
      {reviews.length > 0 && (
        <section
          id="reviews"
          className={`container ${styles.section}`}
          aria-labelledby="reviews-title"
        >
          <ReviewsShowcase reviews={reviews} />
        </section>
      )}

      {others.length > 0 && (
        <section className={`container ${styles.section}`} aria-labelledby="others-title">
          <div className={styles.head}>
            <h2 id="others-title" className={styles.title}>
              Другие спектакли
            </h2>
            <Link href="/afisha" className={styles.all}>
              Вся афиша
            </Link>
          </div>
          <ul className={styles.cards}>
            {others.map((item) => {
              const poster = posters.get(item.show.slug)
              return poster ? (
                <HideWhenStarted key={item.id} startsAt={item.startsAt}>
                  <li>
                    <ShowCard item={item} posterUrl={poster} />
                  </li>
                </HideWhenStarted>
              ) : null
            })}
          </ul>
        </section>
      )}
    </>
  )
}
