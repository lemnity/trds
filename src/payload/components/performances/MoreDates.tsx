'use client'

import { useConfig, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import styles from './moreDates.module.css'

/**
 * «Ещё даты» в показе: строки «дата и время + площадка» → кнопка создаёт по показу-черновику на
 * строку, копией этого показа. Та же площадка — копируются схема зала с ценами, закрытые места,
 * вместимость и категории билетов; другая площадка — только спектакль, дата и площадка (у другого
 * зала другая схема, цены задают заново). Окно продаж не копируется (это конкретные даты).
 * Показ, который у спектакля уже есть в эту дату в этом зале, пропускается.
 */

type Id = number | string
type Venue = { id: Id; title?: string | null }
type Row = { key: number; when: string; venue: string }
type Result = { when: string; venueTitle: string; id?: Id; error?: string; skipped?: boolean }

const idOf = (v: unknown): Id | null =>
  typeof v === 'number' || typeof v === 'string'
    ? v
    : v && typeof v === 'object' && 'id' in v
      ? (v as { id: Id }).id
      : null

/** Дата для <input type="datetime-local"> в часовом поясе браузера. */
const toLocal = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const plusWeek = (local: string) => {
  const d = new Date(local)
  if (Number.isNaN(d.getTime())) return ''
  d.setDate(d.getDate() + 7)
  return toLocal(d)
}

const formatWhen = (local: string) =>
  new Date(local).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

const showsWord = (n: number) => {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return 'показ'
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'показа'
  return 'показов'
}

let nextKey = 1

export function MoreDates() {
  const { id } = useDocumentInfo()
  const {
    config: {
      serverURL,
      routes: { admin, api },
    },
  } = useConfig()
  const startsAt = useFormFields(([f]) => f.startsAt?.value) as string | null | undefined
  const venueId = useFormFields(([f]) => idOf(f.venue?.value))

  const [venues, setVenues] = useState<Venue[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<Result[] | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetch(`${serverURL}${api}/venues?limit=200&depth=0&sort=title&draft=true`, {
      credentials: 'include',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((res: { docs?: Venue[] } | null) => {
        if (!cancelled && res?.docs) setVenues(res.docs)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [serverURL, api])

  if (id === undefined || id === null)
    return (
      <section className={styles.box}>
        <h3 className={styles.title}>Ещё даты</h3>
        <p className={styles.muted}>
          Сохраните показ — затем здесь можно будет добавить другие даты этого спектакля.
        </p>
      </section>
    )

  const base = startsAt ? toLocal(new Date(startsAt)) : ''
  const addRow = () => {
    const prev = rows.at(-1)
    setRows([
      ...rows,
      {
        key: nextKey++,
        when: plusWeek(prev?.when || base),
        venue: prev?.venue || String(venueId ?? ''),
      },
    ])
    setResults(null)
  }
  const update = (key: number, patch: Partial<Row>) =>
    setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const remove = (key: number) => setRows(rows.filter((r) => r.key !== key))

  const valid = rows.length > 0 && rows.every((r) => r.when && r.venue)
  const venueTitle = (vid: string) => venues.find((v) => String(v.id) === vid)?.title ?? 'площадка'

  const create = async () => {
    setBusy(true)
    const done: Result[] = []
    const failed = new Set<number>()
    try {
      const get = async (url: string) => {
        const r = await fetch(`${serverURL}${api}${url}`, { credentials: 'include' })
        if (!r.ok) throw new Error('Не удалось прочитать данные показа')
        return r.json()
      }
      const post = async (url: string, body: unknown) => {
        const r = await fetch(`${serverURL}${api}${url}`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const j = await r.json().catch(() => null)
        if (!r.ok) throw new Error(j?.errors?.[0]?.message ?? 'Не удалось сохранить')
        return j?.doc as { id: Id }
      }

      const source = await get(`/performances/${id}?depth=0&draft=true`)
      const tickets: { docs?: Record<string, unknown>[] } = await get(
        `/ticket-types?where[performance][equals]=${id}&depth=0&limit=100`,
      )
      const showId = idOf(source.show)
      const sameVenue = String(idOf(source.venue))

      for (const row of rows) {
        const iso = new Date(row.when).toISOString()
        const result: Result = { when: row.when, venueTitle: venueTitle(row.venue) }
        try {
          const dup = await get(
            `/performances?where[show][equals]=${showId}&where[venue][equals]=${row.venue}` +
              `&where[startsAt][equals]=${encodeURIComponent(iso)}&limit=1&depth=0&draft=true`,
          )
          if (dup?.totalDocs > 0) {
            result.skipped = true
            done.push(result)
            continue
          }
          const same = row.venue === sameVenue
          const created = await post('/performances?draft=true', {
            show: showId,
            venue: Number(row.venue) || row.venue,
            startsAt: iso,
            _status: 'draft',
            ...(same && { seating: source.seating, entrySeats: source.entrySeats ?? null }),
          })
          result.id = created.id
          if (same)
            for (const t of tickets.docs ?? [])
              await post('/ticket-types', {
                performance: created.id,
                code: t.code,
                title: t.title,
                priceKopecks: t.priceKopecks,
                capacity: t.capacity,
                placeholder: t.placeholder,
                promo: t.promo,
                sortOrder: t.sortOrder,
              })
        } catch (e) {
          result.error = e instanceof Error ? e.message : 'Ошибка'
          failed.add(row.key)
        }
        done.push(result)
      }
      // Остаются только строки с ошибкой — их можно поправить и создать снова.
      setRows(rows.filter((r) => failed.has(r.key)))
    } catch (e) {
      done.push({ when: '', venueTitle: '', error: e instanceof Error ? e.message : 'Ошибка' })
    } finally {
      setResults(done)
      setBusy(false)
    }
  }

  return (
    <section className={styles.box}>
      <h3 className={styles.title}>Ещё даты</h3>
      <p className={styles.muted}>
        Этот же спектакль в другие дни. Для каждой даты выберите площадку — по умолчанию та же.
        Показы создадутся черновиками; на той же площадке — с теми же ценами и билетами.
      </p>

      {rows.length > 0 && (
        <ul className={styles.rows}>
          {rows.map((r, i) => (
            <li key={r.key} className={styles.row}>
              <span className={styles.num}>{i + 1}</span>
              <label className={styles.cell}>
                <span>Дата и время</span>
                <input
                  type="datetime-local"
                  value={r.when}
                  step={900}
                  onChange={(e) => update(r.key, { when: e.target.value })}
                />
              </label>
              <label className={styles.cell}>
                <span>Площадка</span>
                <select value={r.venue} onChange={(e) => update(r.key, { venue: e.target.value })}>
                  <option value="">— выберите —</option>
                  {venues.map((v) => (
                    <option key={String(v.id)} value={String(v.id)}>
                      {v.title}
                      {String(v.id) === String(venueId) ? ' (как в этом показе)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={styles.remove}
                onClick={() => remove(r.key)}
                aria-label={`Убрать дату ${i + 1}`}
              >
                Убрать
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className={styles.actions}>
        <button type="button" className={styles.add} onClick={addRow} disabled={busy}>
          + Добавить дату
        </button>
        {rows.length > 0 && (
          <button
            type="button"
            className={styles.create}
            onClick={() => void create()}
            disabled={!valid || busy}
          >
            {busy ? 'Создаю…' : `Создать ${rows.length} ${showsWord(rows.length)}`}
          </button>
        )}
      </div>

      {results && (
        <ul className={styles.results} aria-live="polite">
          {results.map((r, i) => (
            <li key={i} data-state={r.error ? 'error' : r.skipped ? 'skipped' : 'ok'}>
              {r.when ? `${formatWhen(r.when)}, ${r.venueTitle}: ` : ''}
              {r.error ? (
                `не создан — ${r.error}`
              ) : r.skipped ? (
                'такой показ уже есть — пропущен'
              ) : (
                <>
                  создан черновиком —{' '}
                  <Link href={`${admin}/collections/performances/${r.id}`}>открыть</Link>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
