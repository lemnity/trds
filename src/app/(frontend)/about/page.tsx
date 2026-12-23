import type { Metadata } from 'next'
import Image from 'next/image'

import { ButtonLink } from '@/components/ui/ButtonLink'
import { getSiteContent } from '@/app/(frontend)/site-data'

import head from '../page-head.module.css'
import styles from './about.module.css'

export const metadata: Metadata = {
  alternates: { canonical: '/about' },
  title: 'О театре',
  description:
    'Модный театр TURDUS в Екатеринбурге: спектакли на неординарных площадках города, в барах, ресторанах, лофтах и квартирах. История и партнёры.',
}

/** Площадки — отдельным списком: их роль одна и та же, подпись под каждой не нужна. */
const VENUE_ROLE = 'Площадка'

export default async function AboutPage() {
  const { aboutTheatre, partners } = await getSiteContent()
  const [intro, ...rest] = aboutTheatre.paragraphs
  const venues = partners.filter((p) => p.role === VENUE_ROLE)
  const friends = partners.filter((p) => p.role !== VENUE_ROLE)
  const photos = aboutTheatre.photos.slice(0, 3)
  return (
    <div className="container">
      <header className={head.head}>
        <h1 className={head.title}>{aboutTheatre.title}</h1>
        <p className={head.lead}>{aboutTheatre.lead}</p>
      </header>

      <div className={styles.layout}>
        <div className={styles.prose}>
          {intro && <p className={styles.intro}>{intro}</p>}
          {rest.map((p, i) => (
            // Список статичен и не переупорядочивается.
            <p key={i}>{p}</p>
          ))}
          <ButtonLink href="/afisha" className={styles.cta}>
            Смотреть афишу
          </ButtonLink>
        </div>
        {photos.length > 0 && (
          <div className={styles.photos} data-count={photos.length}>
            {photos.map((src, i) => (
              <div key={src} className={styles.photo}>
                <Image
                  src={src}
                  alt="Команда модного театра TURDUS"
                  fill
                  priority={i === 0}
                  sizes={
                    i === 0 ? '(min-width: 60rem) 28vw, 60vw' : '(min-width: 60rem) 18vw, 40vw'
                  }
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {partners.length > 0 && (
        <section className={styles.section} aria-labelledby="partners-title">
          <h2 id="partners-title" className={styles.title}>
            Партнёры и площадки
          </h2>
          <div className={styles.groups}>
            {venues.length > 0 && (
              <div className={styles.group}>
                <h3 className={styles.groupTitle}>Площадки</h3>
                <ul className={styles.list}>
                  {venues.map((p) => (
                    <li key={p.name} className={styles.item}>
                      <span className={styles.partnerName}>{p.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {friends.length > 0 && (
              <div className={styles.group}>
                <h3 className={styles.groupTitle}>Партнёры</h3>
                <ul className={styles.list}>
                  {friends.map((p) => (
                    <li key={p.name} className={styles.item}>
                      <span className={styles.partnerName}>{p.name}</span>
                      <span className={styles.partnerRole}>{p.role}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
