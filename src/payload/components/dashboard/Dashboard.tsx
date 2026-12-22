import { Gutter } from '@payloadcms/ui'
import Link from 'next/link'
import type { AdminViewServerProps, PayloadRequest, Where } from 'payload'

import { THEATRE_TIME_ZONE } from '@/modules/shows'

import { ROLE_LABELS, activeStaff, isSystemAdmin, type StaffRole } from '../../access/roles'
import { DashboardActions, DashboardSections } from './DashboardParts'
import { performancesWord } from './menuModel'
import styles from './dashboard.module.css'

/**
 * Стартовая страница админки (/admin) вместо плиток Payload: приветствие, короткая сводка по
 * афише, частые действия и все разделы с пояснениями — в тех же группах, что и меню слева.
 */

const DAY = 24 * 60 * 60_000

const when = new Intl.DateTimeFormat('ru-RU', {
  timeZone: THEATRE_TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

type Facts = {
  week: number
  month: number
  drafts: number
  nearest: { id: number | string; show: string; venue: string; startsAt: string } | null
}

/** Отменённые показы в сводку не входят (у старых записей статуса может не быть). */
const NOT_CANCELLED: Where = {
  or: [
    { 'cancellation.status': { not_equals: 'cancelled' } },
    { 'cancellation.status': { exists: false } },
  ],
}

/**
 * Сводка по показам — Local API с правами текущего сотрудника (overrideAccess: false): четыре
 * лёгких запроса по индексу startsAt. Нет права читать показы — сводки нет.
 */
async function performanceFacts(req: PayloadRequest): Promise<Facts | null> {
  const now = new Date()
  const from = { startsAt: { greater_than_equal: now.toISOString() } }
  const until = (days: number): Where => ({
    and: [from, { startsAt: { less_than: new Date(now.getTime() + days * DAY).toISOString() } }],
  })
  const base = { collection: 'performances', overrideAccess: false, req, user: req.user } as const
  try {
    const [week, month, drafts, next] = await Promise.all([
      req.payload.count({ ...base, where: { and: [until(7), NOT_CANCELLED] } }),
      req.payload.count({ ...base, where: { and: [until(30), NOT_CANCELLED] } }),
      req.payload.count({
        ...base,
        where: { and: [from, NOT_CANCELLED, { _status: { equals: 'draft' } }] },
      }),
      req.payload.find({
        ...base,
        where: { and: [from, NOT_CANCELLED] },
        sort: 'startsAt',
        limit: 1,
        depth: 1,
        pagination: false,
        select: { title: true, startsAt: true, show: true, venue: true },
        populate: { shows: { title: true }, venues: { title: true } },
      }),
    ])
    const doc = next.docs[0]
    const titleOf = (rel: unknown) =>
      rel && typeof rel === 'object' && 'title' in rel ? String(rel.title ?? '') : ''
    return {
      week: week.totalDocs,
      month: month.totalDocs,
      drafts: drafts.totalDocs,
      nearest: doc
        ? {
            id: doc.id,
            show: titleOf(doc.show) || doc.title || 'Показ',
            venue: titleOf(doc.venue),
            startsAt: doc.startsAt,
          }
        : null,
    }
  } catch (err) {
    // Сводка — подсказка: при сбое страница остаётся рабочей, ошибка — в лог.
    req.payload.logger.error({ err, msg: 'dashboard: performance facts failed' })
    return null
  }
}

export async function Dashboard(props: AdminViewServerProps) {
  const { req, permissions } = props.initPageResult
  const admin = req.payload.config.routes.admin
  const staff = activeStaff(req)
  const user = req.user as { name?: string | null; email?: string | null } | null
  const name = user?.name?.trim() || user?.email || ''
  const roleLabel = staff
    ? isSystemAdmin(staff)
      ? 'Системный администратор'
      : staff.role
        ? ROLE_LABELS[staff.role as StaffRole]
        : null
    : null
  const facts =
    staff && permissions?.collections?.performances?.read ? await performanceFacts(req) : null
  const list = `${admin}/collections/performances`

  return (
    <Gutter className={styles.page}>
      <header className={styles.hero}>
        <h1 className={styles.title}>{name ? `Здравствуйте, ${name}` : 'Здравствуйте'}</h1>
        <p className={styles.lead}>
          Здесь ведётся всё, что видят зрители на сайте: афиша, спектакли, билеты и новости.
          Выберите частое действие или нужный раздел ниже.
        </p>
        {roleLabel && <p className={styles.role}>Ваша роль: {roleLabel}</p>}
      </header>

      <DashboardActions />

      {facts && (
        <section className={styles.block} aria-labelledby="dash-facts">
          <h2 id="dash-facts" className={styles.blockTitle}>
            Афиша сейчас
          </h2>
          <ul className={styles.facts}>
            <li className={styles.fact}>
              <span className={styles.factLabel}>Ближайший показ</span>
              {facts.nearest ? (
                <Link href={`${list}/${facts.nearest.id}`} className={styles.factLink}>
                  <span className={styles.factValueSmall}>
                    {when.format(new Date(facts.nearest.startsAt))}
                  </span>
                  <span className={styles.factNote}>
                    {facts.nearest.show}
                    {facts.nearest.venue && ` · ${facts.nearest.venue}`}
                  </span>
                </Link>
              ) : (
                <span className={styles.factNote}>Будущих показов пока нет.</span>
              )}
            </li>
            <li className={styles.fact}>
              <span className={styles.factLabel}>Ближайшие 7 дней</span>
              <span className={styles.factValue}>{facts.week}</span>
              <span className={styles.factNote}>{performancesWord(facts.week)}</span>
            </li>
            <li className={styles.fact}>
              <span className={styles.factLabel}>Ближайшие 30 дней</span>
              <span className={styles.factValue}>{facts.month}</span>
              <span className={styles.factNote}>{performancesWord(facts.month)}</span>
            </li>
            <li className={styles.fact}>
              <span className={styles.factLabel}>Черновики</span>
              {facts.drafts > 0 ? (
                // Список черновиков; прошедшие тоже попадут, но сортировка — по дате.
                <Link href={`${list}?where[_status][equals]=draft`} className={styles.factLink}>
                  <span className={styles.factValue}>{facts.drafts}</span>
                  <span className={styles.factNote}>
                    {performancesWord(facts.drafts)} не на сайте
                  </span>
                </Link>
              ) : (
                <>
                  <span className={styles.factValue}>0</span>
                  <span className={styles.factNote}>все показы на сайте</span>
                </>
              )}
            </li>
          </ul>
        </section>
      )}

      <DashboardSections />
    </Gutter>
  )
}
