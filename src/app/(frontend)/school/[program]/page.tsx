import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'

import { formatRub } from '@/lib/money'
import { pageOpenGraph, SITE_URL } from '@/lib/site'
import { findSchoolProgram, school, schoolPrograms, type Contacts } from '@/modules/content'
import { breadcrumbsJsonLd } from '@/modules/structured-data'
import { getPersonPhotos, getSiteContent, staticExportOnly } from '@/app/(frontend)/site-data'

import { ShowsGallery } from '@/components/school/ShowsGallery'
import { JsonLd } from '@/components/site/JsonLd'
import { ButtonLink } from '@/components/ui/ButtonLink'
import { PageCrumbs } from '@/components/ui/PageCrumbs'
import { PersonAvatar } from '@/components/ui/PersonAvatar'
import { reveal } from '@/components/ui/reveal'

import schoolStyles from '../school.module.css'
import styles from './program.module.css'

type Params = { program: string }

// Программ четыре и они в коде: статическая сборка перечисляет их, сервер рендерит по запросу.
export const generateStaticParams = staticExportOnly((): Params[] =>
  schoolPrograms.map((p) => ({ program: p.slug })),
)

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const program = findSchoolProgram((await params).program)
  if (!program) notFound()
  return {
    title: program.seoTitle,
    description: program.description,
    alternates: { canonical: `/school/${program.slug}` },
    openGraph: pageOpenGraph(program.title, program.heroPhoto, program.description),
  }
}

function Actions({ contacts }: { contacts: Contacts }) {
  return (
    <div className={schoolStyles.actions}>
      <ButtonLink href={school.signup.href} target="_blank" rel="noopener noreferrer" size="lg">
        {school.signup.label}
        <span className="visually-hidden"> (откроется в новой вкладке)</span>
      </ButtonLink>
      <ButtonLink href={contacts.phone.href} variant="outline" size="lg">
        {contacts.phone.display}
      </ButtonLink>
    </div>
  )
}

/**
 * Программа школы (детская школа, курсы для малышей, курс речи, студенческий театр): тексты,
 * группы и расписание, тарифы, педагог и фото — `schoolPrograms` в modules/content. Оформление —
 * как у взрослой школы (/school), запись — через Telegram и телефон.
 */
export default async function SchoolProgramPage({ params }: { params: Promise<Params> }) {
  const program = findSchoolProgram((await params).program)
  if (!program) notFound()
  const [{ contacts }, personPhotos] = await Promise.all([getSiteContent(), getPersonPhotos()])
  const teacher = program.teacherSlug
    ? school.teachers.find((t) => t.slug === program.teacherSlug)
    : undefined
  const others = schoolPrograms.filter((p) => p.slug !== program.slug)

  return (
    <div className={`container ${schoolStyles.page}`}>
      <JsonLd
        data={[
          breadcrumbsJsonLd(SITE_URL, [
            { name: 'Главная', path: '/' },
            { name: 'Актёрская школа', path: '/school' },
            { name: program.title, path: `/school/${program.slug}` },
          ]),
        ]}
      />
      <PageCrumbs
        className={styles.crumbs}
        items={[
          { label: 'Главная', href: '/' },
          { label: 'Актёрская школа', href: '/school' },
          { label: program.title },
        ]}
      />

      <header className={schoolStyles.hero}>
        <div className={schoolStyles.heroText} {...reveal()}>
          <p className={schoolStyles.kicker}>{program.audience}</p>
          <h1 className={schoolStyles.title}>{program.title}</h1>
          <p className={schoolStyles.lead}>{program.lead}</p>
          <Actions contacts={contacts} />
        </div>
        <div className={schoolStyles.heroPhoto} {...reveal(1)}>
          <Image
            src={program.heroPhoto}
            alt={program.heroAlt}
            fill
            priority
            sizes="(min-width: 60rem) 40vw, 100vw"
          />
        </div>
      </header>

      <ul className={schoolStyles.facts} aria-label="Коротко о программе">
        {program.facts.map((fact, i) => (
          <li key={fact.label} className={schoolStyles.fact} {...reveal(i)}>
            <b>{fact.value}</b>
            <span>{fact.label}</span>
          </li>
        ))}
      </ul>

      {program.about && (
        <section className={schoolStyles.section} aria-labelledby="about-title">
          <h2 id="about-title" className={schoolStyles.sectionTitle} {...reveal()}>
            {program.slug === 'student-theatre' ? 'О театре' : 'О курсе'}
          </h2>
          <div className={styles.about} {...reveal()}>
            {program.about.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        </section>
      )}

      {program.lists && (
        <div
          className={`${schoolStyles.section} ${styles.lists}`}
          data-count={program.lists.length}
        >
          {program.lists.map((list, i) => (
            <section key={list.title} aria-labelledby={`list-${i}`} {...reveal(i)}>
              <h2 id={`list-${i}`} className={schoolStyles.sectionTitle}>
                {list.title}
              </h2>
              <ul className={schoolStyles.lines}>
                {list.items.map((item) => (
                  <li key={item}>
                    <b>{item}</b>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {program.groups && (
        <section className={schoolStyles.section} aria-labelledby="groups-title">
          <h2 id="groups-title" className={schoolStyles.sectionTitle} {...reveal()}>
            Группы и расписание
          </h2>
          <ul className={styles.groups}>
            {program.groups.map((group, i) => (
              <li
                key={`${group.title}-${group.subtitle ?? i}`}
                className={styles.group}
                {...reveal(i % 4)}
              >
                <p className={styles.groupTitle}>
                  {group.title}
                  {group.subtitle && <span>{group.subtitle}</span>}
                </p>
                <dl className={styles.sessions}>
                  {group.sessions.map((s) => (
                    <div key={s.day}>
                      <dt>{s.day}</dt>
                      {s.lines.map((line) => (
                        <dd key={line}>{line}</dd>
                      ))}
                    </div>
                  ))}
                </dl>
                {group.priceRub !== undefined && (
                  <p className={styles.groupPrice}>
                    {formatRub(group.priceRub * 100)} <span>/ мес</span>
                    {group.duration && <small>{group.duration}</small>}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {program.groupsNote && (
            <div className={styles.note}>
              {program.groupsNote.map((n) => (
                <p key={n}>{n}</p>
              ))}
            </div>
          )}
        </section>
      )}

      <section
        className={`${schoolStyles.section} ${program.tariffs ? styles.pricing : styles.termsOnly}`}
        aria-labelledby="terms-title"
      >
        <h2 id="terms-title" className="visually-hidden">
          Стоимость и условия
        </h2>
        {program.tariffs && (
          <ul className={styles.tariffs} data-count={program.tariffs.length}>
            {program.tariffs.map((t, i) => (
              <li key={t.title} className={schoolStyles.tariffCard} {...reveal(i)}>
                <p className={schoolStyles.tariffName}>{t.title}</p>
                <p className={schoolStyles.price}>
                  {formatRub(t.priceRub * 100)}
                  <span> / мес</span>
                </p>
                <p className={styles.tariffSchedule}>{t.schedule}</p>
                <ButtonLink href={school.signup.href} target="_blank" rel="noopener noreferrer">
                  Записаться
                  <span className="visually-hidden"> (откроется в новой вкладке)</span>
                </ButtonLink>
              </li>
            ))}
          </ul>
        )}
        <dl className={schoolStyles.terms} {...reveal(1)}>
          {program.terms.map((term) => (
            <div key={term.label}>
              <dt>{term.label}</dt>
              <dd>{term.value}</dd>
            </div>
          ))}
          <div>
            <dt>Запись и вопросы</dt>
            <dd>
              <a href={school.signup.href} target="_blank" rel="noopener noreferrer">
                Telegram <span className="visually-hidden">(откроется в новой вкладке)</span>
              </a>
              <a href={contacts.phone.href}>{contacts.phone.display}</a>
              <a href={`mailto:${contacts.email}`}>{contacts.email}</a>
            </dd>
          </div>
        </dl>
      </section>

      {teacher && (
        <section className={schoolStyles.section} aria-labelledby="teacher-title">
          <h2 id="teacher-title" className={schoolStyles.sectionTitle} {...reveal()}>
            Руководитель и режиссёр-постановщик
          </h2>
          <div className={`${schoolStyles.teacher} ${styles.teacher}`} {...reveal()}>
            <PersonAvatar
              name={teacher.name}
              photo={personPhotos[teacher.slug]}
              className={schoolStyles.portrait}
            />
            <h3 className={schoolStyles.teacherName}>{teacher.name}</h3>
            {teacher.bio.map((p) => (
              <p key={p} className={schoolStyles.bio}>
                {p}
              </p>
            ))}
            {teacher.works && (
              <details className={schoolStyles.works}>
                <summary>Спектакли ({teacher.works.length})</summary>
                <ul>
                  {teacher.works.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </section>
      )}

      {program.staged && (
        <section className={schoolStyles.section} aria-labelledby="staged-title">
          <h2 id="staged-title" className={schoolStyles.sectionTitle} {...reveal()}>
            Поставленные спектакли
          </h2>
          <ol className={schoolStyles.program}>
            {program.staged.map((item, i) => (
              <li key={item} {...reveal(i % 3)}>
                <span className={schoolStyles.num} aria-hidden="true">
                  {String(i + 1).padStart(2, '0')}
                </span>
                {item}
              </li>
            ))}
          </ol>
        </section>
      )}

      {program.gallery && (
        <section className={schoolStyles.section} aria-labelledby="gallery-title">
          <h2 id="gallery-title" className={schoolStyles.sectionTitle} {...reveal()}>
            Фотографии спектаклей
          </h2>
          <ShowsGallery label="Фотографии спектаклей" shows={program.gallery} />
        </section>
      )}

      <section className={schoolStyles.section} aria-labelledby="programs-title">
        <h2 id="programs-title" className={schoolStyles.sectionTitle} {...reveal()}>
          Другие программы
        </h2>
        <ul className={schoolStyles.programs}>
          <li {...reveal(0)}>
            <Link href="/school">
              <span className={schoolStyles.audience}>Взрослым</span>
              <b>{school.title}</b>
              <span className={schoolStyles.programText}>{school.promise}</span>
              <span className={schoolStyles.more}>Подробнее</span>
            </Link>
          </li>
          {others.map((p, i) => (
            <li key={p.slug} {...reveal(i + 1)}>
              <Link href={`/school/${p.slug}`}>
                <span className={schoolStyles.audience}>{p.audience}</span>
                <b>{p.title}</b>
                <span className={schoolStyles.programText}>{p.cardText}</span>
                <span className={schoolStyles.more}>Подробнее</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className={schoolStyles.final} aria-labelledby="final-title" {...reveal()}>
        <h2 id="final-title" className={schoolStyles.finalTitle}>
          Остались вопросы? Напишите или позвоните
        </h2>
        <Actions contacts={contacts} />
      </section>
    </div>
  )
}
