'use client'

import { Button } from '@payloadcms/ui'
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'

import { LEAD_FORMATS } from '@/modules/leads'

import { Chip, EmptyState, ui, type ChipTone } from '../AdminUi'
import s from './leads.module.css'

/**
 * Канбан корпоративов (T-065, docs/design.md §10): колонки «Новые», «В работе», «Готово» и архив.
 * Карточка — минимум персональных данных (имя, формат, дата, гости); контакты — только в
 * подробностях. Перевод — перетаскиванием или списком «Перевести» (клавиатура). Статус на экране
 * меняется только после ответа сервера: визуальный успех не заменяет подтверждённый статус.
 */

type Status = 'new' | 'in_progress' | 'done' | 'archived'

type Card = {
  id: string
  status: Status
  format: string
  name: string
  eventDate: string | null
  guests: number | null
  assignee: string | null
  createdAt: string
  duplicate: boolean
}

type History = {
  id: string
  fromStatus: Status | null
  toStatus: Status
  actor: string | null
  createdAt: string
}

type Detail = Card & {
  email: string | null
  phone: string | null
  budget: string | null
  comment: string | null
  source: string
  duplicateOf: string | null
  history: History[]
}

type Board = {
  cards: Card[]
  staff: { id: string; label: string }[]
  transitions: Record<Status, Status[]>
  clientEmailEnabled: boolean
}

const COLUMNS: { status: Status; title: string; empty: string }[] = [
  { status: 'new', title: 'Новые', empty: 'Сюда попадают заявки с формы «Корпоративы» на сайте.' },
  { status: 'in_progress', title: 'В работе', empty: 'Перетащите сюда заявку, когда возьмёте её.' },
  { status: 'done', title: 'Готово', empty: 'Сюда — заявки, по которым всё договорено.' },
]

const STATUS_TONE: Record<Status, ChipTone> = {
  new: 'info',
  in_progress: 'warn',
  done: 'ok',
  archived: 'neutral',
}

const STATUS_LABEL: Record<Status, string> = {
  new: 'Новые',
  in_progress: 'В работе',
  done: 'Готово',
  archived: 'Архив',
}

const ERRORS: Record<string, string> = {
  conflict: 'Карточку уже изменил другой сотрудник — доска обновлена.',
  not_found: 'Заявка не найдена — доска обновлена.',
  invalid_transition: 'Такой переход недоступен.',
  unknown_staff: 'Сотрудник не найден.',
  forbidden: 'Нет прав на это действие.',
  mfa_required: 'Подтвердите вход вторым фактором.',
  unauthorized: 'Сессия истекла — войдите снова.',
}

const formatLabel = (id: string) => LEAD_FORMATS.find((f) => f.id === id)?.label ?? id

const dateRu = (iso: string | null) =>
  iso
    ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('ru-RU', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : 'дата не указана'

const timeRu = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Yekaterinburg',
  })

export function LeadsBoard({ apiUrl }: { apiUrl: string }) {
  const [board, setBoard] = useState<Board | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [showArchive, setShowArchive] = useState(false)
  const [dragOver, setDragOver] = useState<Status | null>(null)

  // Загрузчики возвращают результат, состояние ставят вызывающие: эффект — асинхронно, в .then.
  const fetchBoard = useCallback(async (): Promise<{ board: Board } | { error: string }> => {
    try {
      const res = await fetch(apiUrl, { credentials: 'include', cache: 'no-store' })
      const data = (await res.json().catch(() => ({}))) as Board & { error?: string }
      if (!res.ok) return { error: ERRORS[String(data.error)] ?? 'Не удалось загрузить заявки.' }
      return { board: data }
    } catch {
      return { error: 'Нет связи с сервером.' }
    }
  }, [apiUrl])

  const fetchDetail = useCallback(
    async (id: string): Promise<{ lead: Detail } | { error: string }> => {
      try {
        const res = await fetch(`${apiUrl}/${id}`, { credentials: 'include', cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { lead?: Detail; error?: string }
        if (!res.ok || !data.lead)
          return { error: ERRORS[String(data.error)] ?? 'Не удалось открыть заявку.' }
        return { lead: data.lead }
      } catch {
        return { error: 'Нет связи с сервером.' }
      }
    },
    [apiUrl],
  )

  const applyBoard = (r: { board: Board } | { error: string }) => {
    if ('board' in r) {
      setBoard(r.board)
      setLoadError(null)
    } else setLoadError(r.error)
  }

  const applyDetail = (r: { lead: Detail } | { error: string }) => {
    if ('lead' in r) {
      setDetail(r.lead)
      setDetailError(null)
    } else {
      setDetail(null)
      setDetailError(r.error)
    }
  }

  const load = async () => applyBoard(await fetchBoard())
  const loadDetail = async (id: string) => applyDetail(await fetchDetail(id))

  useEffect(() => {
    let alive = true
    void fetchBoard().then((r) => {
      if (alive) applyBoard(r)
    })
    return () => {
      alive = false
    }
  }, [fetchBoard])

  useEffect(() => {
    if (!selected) return
    let alive = true
    void fetchDetail(selected).then((r) => {
      if (alive) applyDetail(r)
    })
    return () => {
      alive = false
    }
  }, [selected, fetchDetail])

  // Подробности показываем только для выбранной карточки (после «Закрыть» — ничего).
  const shownDetail = detail && detail.id === selected ? detail : null
  const shownDetailError = selected ? detailError : null

  const staffLabel = useMemo(() => {
    const map = new Map((board?.staff ?? []).map((st) => [st.id, st.label]))
    return (id: string | null) => (id ? (map.get(id) ?? `сотрудник #${id}`) : null)
  }, [board])

  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    return { ok: res.ok, error: data.error }
  }

  const move = async (card: Card, to: Status) => {
    if (card.status === to || busyId) return
    if (!board?.transitions[card.status]?.includes(to)) {
      setNotice(ERRORS.invalid_transition!)
      return
    }
    setBusyId(card.id)
    setNotice(null)
    try {
      const result = await post(`/${card.id}/move`, { from: card.status, to })
      if (!result.ok)
        setNotice(
          ERRORS[String(result.error)] ?? 'Не удалось перевести карточку. Попробуйте ещё раз.',
        )
      else setNotice(`«${card.name}» → ${STATUS_LABEL[to]}`)
      await load()
      if (selected === card.id) await loadDetail(card.id)
    } catch {
      setNotice('Нет связи с сервером — статус не изменён.')
    } finally {
      setBusyId(null)
    }
  }

  const assign = async (lead: Detail, assignee: string) => {
    setBusyId(lead.id)
    setNotice(null)
    try {
      const result = await post(`/${lead.id}/assign`, {
        expected: lead.assignee,
        assignee: assignee || null,
      })
      if (!result.ok)
        setNotice(ERRORS[String(result.error)] ?? 'Не удалось назначить ответственного.')
      await Promise.all([load(), loadDetail(lead.id)])
    } catch {
      setNotice('Нет связи с сервером — ответственный не изменён.')
    } finally {
      setBusyId(null)
    }
  }

  const onDrop = (to: Status) => (e: DragEvent) => {
    e.preventDefault()
    setDragOver(null)
    const id = e.dataTransfer.getData('text/plain')
    const card = board?.cards.find((c) => c.id === id)
    if (card) void move(card, to)
  }

  if (loadError && !board)
    return (
      <div className={ui.stack}>
        <p role="alert" className={ui.alert}>
          {loadError}
        </p>
        <div className={ui.actions}>
          <Button onClick={() => void load()}>Повторить</Button>
        </div>
      </div>
    )

  if (!board)
    return (
      <p aria-busy="true" className={`${ui.flush} ${ui.muted}`}>
        Загружаем заявки…
      </p>
    )

  const renderCard = (card: Card) => {
    const targets = board.transitions[card.status] ?? []
    const busy = busyId === card.id
    const isSelected = selected === card.id
    return (
      <li
        key={card.id}
        draggable={!busyId}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', card.id)
          e.dataTransfer.effectAllowed = 'move'
        }}
        className={`${s.card} ${isSelected ? s.cardSelected : ''} ${busy ? s.cardBusy : ''}`}
        aria-busy={busy || undefined}
      >
        <button
          type="button"
          onClick={() => setSelected(card.id === selected ? null : card.id)}
          className={s.cardButton}
          aria-expanded={isSelected}
          aria-controls="lead-detail"
        >
          <span className={s.cardName}>
            {card.name}
            {card.duplicate && <Chip tone="warn">возможный повтор</Chip>}
          </span>
          <span className={s.cardMeta}>
            {formatLabel(card.format)} · {dateRu(card.eventDate)}
            {card.guests ? ` · ${card.guests} гостей` : ''}
          </span>
          <span className={s.cardAssignee}>
            {staffLabel(card.assignee) ?? 'без ответственного'}
          </span>
        </button>
        <select
          aria-label={`Перевести «${card.name}»`}
          className={`${ui.input} ${s.move}`}
          value=""
          disabled={!!busyId || targets.length === 0}
          onChange={(e) => {
            if (e.target.value) void move(card, e.target.value as Status)
          }}
        >
          <option value="">{busy ? 'Сохраняем…' : 'Перевести в…'}</option>
          {targets.map((t) => (
            <option key={t} value={t}>
              {STATUS_LABEL[t]}
            </option>
          ))}
        </select>
      </li>
    )
  }

  const archived = board.cards.filter((c) => c.status === 'archived')
  const detailOpen = Boolean(shownDetail || shownDetailError)

  return (
    <section className={ui.stack} aria-label="Заявки на корпоративы">
      <div className={s.toolbar}>
        <p className={`${ui.flush} ${ui.muted}`}>
          Перетащите карточку в колонку или выберите «Перевести в…». Контакты — в карточке заявки.
        </p>
        <label className={`${ui.check} ${s.mailToggle}`}>
          <input type="checkbox" disabled checked={false} readOnly />
          Сообщать клиенту о смене статуса письмом
          <span className={`${ui.muted} ${ui.small}`}>(включится после решения театра)</span>
        </label>
      </div>
      <p
        role="status"
        aria-live="polite"
        className={notice || loadError ? ui.info : ui.visuallyHidden}
      >
        {notice ?? loadError}
      </p>

      <div className={`${s.layout} ${detailOpen ? s.layoutWithDetail : ''}`}>
        <div className={s.board}>
          {COLUMNS.map(({ status, title, empty }) => {
            const cards = board.cards.filter((c) => c.status === status)
            return (
              <div
                key={status}
                className={`${s.column} ${dragOver === status ? s.columnOver : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOver(status)
                }}
                onDragLeave={() => setDragOver(null)}
                onDrop={onDrop(status)}
                aria-labelledby={`col-${status}`}
                role="region"
              >
                <h2 id={`col-${status}`} className={s.columnTitle}>
                  <Chip tone={STATUS_TONE[status]}>{title}</Chip>
                  <span className={s.columnCount}>{cards.length}</span>
                </h2>
                <ul className={s.cards}>
                  {cards.length ? (
                    cards.map(renderCard)
                  ) : (
                    <li className={s.columnEmpty}>
                      <b>Пусто</b>
                      <span>{empty}</span>
                    </li>
                  )}
                </ul>
              </div>
            )
          })}
        </div>

        {detailOpen ? (
          <aside id="lead-detail" aria-label="Заявка" className={`${ui.card} ${s.detail}`}>
            {shownDetailError ? (
              <p role="alert" className={ui.alert}>
                {shownDetailError}
              </p>
            ) : shownDetail ? (
              <>
                <div className={ui.cardHead}>
                  <h2 className={ui.cardTitle}>{shownDetail.name}</h2>
                  <Chip tone={STATUS_TONE[shownDetail.status]}>
                    {STATUS_LABEL[shownDetail.status]}
                  </Chip>
                </div>
                <dl className={s.facts}>
                  <dt>Статус</dt>
                  <dd>{STATUS_LABEL[shownDetail.status]}</dd>
                  <dt>Формат</dt>
                  <dd>{formatLabel(shownDetail.format)}</dd>
                  <dt>Дата</dt>
                  <dd>{dateRu(shownDetail.eventDate)}</dd>
                  <dt>Гостей</dt>
                  <dd>{shownDetail.guests ?? '—'}</dd>
                  <dt>Почта</dt>
                  <dd>
                    {shownDetail.email ? (
                      <a href={`mailto:${shownDetail.email}`}>{shownDetail.email}</a>
                    ) : (
                      '—'
                    )}
                  </dd>
                  <dt>Телефон</dt>
                  <dd>
                    {shownDetail.phone ? (
                      <a href={`tel:${shownDetail.phone}`}>{shownDetail.phone}</a>
                    ) : (
                      '—'
                    )}
                  </dd>
                  <dt>Бюджет</dt>
                  <dd>{shownDetail.budget ?? '—'}</dd>
                  <dt>Комментарий</dt>
                  <dd style={{ whiteSpace: 'pre-wrap' }}>{shownDetail.comment ?? '—'}</dd>
                  <dt>Получена</dt>
                  <dd>{timeRu(shownDetail.createdAt)}</dd>
                </dl>
                {shownDetail.duplicateOf && (
                  <p className={ui.warning}>
                    Возможный повтор: с этого контакта была заявка за последние сутки.
                  </p>
                )}
                <label className={ui.field}>
                  Ответственный
                  <select
                    className={ui.input}
                    value={shownDetail.assignee ?? ''}
                    disabled={!!busyId}
                    onChange={(e) => void assign(shownDetail, e.target.value)}
                  >
                    <option value="">Не назначен</option>
                    {board.staff.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div>
                  <h3 className={s.historyTitle}>История</h3>
                  <ol className={s.history}>
                    {shownDetail.history.map((h) => (
                      <li key={h.id}>
                        <span className={ui.muted}>{timeRu(h.createdAt)}:</span>{' '}
                        {h.fromStatus ? `${STATUS_LABEL[h.fromStatus]} → ` : 'создана → '}
                        {STATUS_LABEL[h.toStatus]}
                        {' · '}
                        {h.actor ? staffLabel(h.actor) : 'посетитель сайта'}
                      </li>
                    ))}
                  </ol>
                </div>
              </>
            ) : null}
            <div className={ui.actions}>
              <Button buttonStyle="secondary" onClick={() => setSelected(null)}>
                Закрыть
              </Button>
            </div>
          </aside>
        ) : null}
      </div>

      <div className={ui.stack}>
        <div className={ui.actions}>
          <Button
            buttonStyle="secondary"
            onClick={() => setShowArchive((v) => !v)}
            aria-expanded={showArchive}
          >
            {showArchive ? 'Скрыть архив' : `Архив (${archived.length})`}
          </Button>
        </div>
        {showArchive && (
          <div
            className={`${s.column} ${s.archive}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={onDrop('archived')}
            role="region"
            aria-label="Архив"
          >
            {archived.length ? (
              <ul className={s.cards}>{archived.map(renderCard)}</ul>
            ) : (
              <EmptyState title="Архив пуст" compact>
                Переведите сюда заявку, которая больше не нужна, — она не будет мешать на доске.
              </EmptyState>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
