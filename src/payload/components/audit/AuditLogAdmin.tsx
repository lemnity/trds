'use client'

import { Button } from '@payloadcms/ui'
import { useEffect, useState, type FormEvent } from 'react'

import { Chip, EmptyState, Note, ui, type ChipTone } from '../AdminUi'

/**
 * Журнал действий для администратора театра: кто, когда, что сделал и с каким итогом. Только
 * чтение. Фильтр по типу действия (начало: «cms.lead» — все действия канбана) и по дням,
 * страницы по 50 записей, новые сверху.
 */

type Row = {
  id: string
  actor: string
  actorLabel: string | null
  action: string
  entity: string
  entityId: string
  reason: string | null
  result: string
  at: string
}

type Page = { items: Row[]; page: number; hasMore: boolean; actions: string[] }

type Filters = { action: string; from: string; to: string }

const EMPTY: Filters = { action: '', from: '', to: '' }

const when = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Yekaterinburg',
  })

/** Исполнитель: имя сотрудника или служебная метка. */
const actorText = (row: Row) => {
  if (row.actorLabel) return row.actorLabel
  if (row.actor === 'system:worker' || row.actor === 'worker') return 'Фоновый сервис'
  if (row.actor === 'system') return 'Система'
  if (row.actor.startsWith('customer:')) return 'Покупатель'
  return row.actor
}

const RESULTS: Record<string, string> = { ok: 'выполнено', denied: 'отказ', failed: 'ошибка' }
const RESULT_TONE: Record<string, ChipTone> = { ok: 'ok', denied: 'warn', failed: 'bad' }

export function AuditLogAdmin({ apiUrl }: { apiUrl: string }) {
  const [draft, setDraft] = useState<Filters>(EMPTY)
  const [query, setQuery] = useState<Filters & { page: number }>({ ...EMPTY, page: 1 })
  const [data, setData] = useState<Page | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  // Загрузчик возвращает результат, состояние ставится в .then — без setState в теле эффекта.
  useEffect(() => {
    let alive = true
    const params = new URLSearchParams({ page: String(query.page) })
    if (query.action) params.set('action', query.action)
    if (query.from) params.set('from', query.from)
    if (query.to) params.set('to', query.to)
    const load = async (): Promise<Page | null> => {
      try {
        const res = await fetch(`${apiUrl}?${params}`, {
          credentials: 'include',
          cache: 'no-store',
        })
        return res.ok ? ((await res.json()) as Page) : null
      } catch {
        return null
      }
    }
    void load().then((r) => {
      if (!alive) return
      setLoading(false)
      if (r) {
        setData(r)
        setError(null)
      } else setError('Не удалось загрузить журнал. Обновите страницу.')
    })
    return () => {
      alive = false
    }
  }, [apiUrl, query])

  const go = (next: Filters & { page: number }) => {
    setLoading(true)
    setQuery(next)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    go({ ...draft, page: 1 })
  }

  const reset = () => {
    setDraft(EMPTY)
    go({ ...EMPTY, page: 1 })
  }

  const filtered = Boolean(query.action || query.from || query.to)

  return (
    <div className={ui.stack}>
      <Note summary="Что попадает в журнал">
        <p>
          Действия сотрудников и системы: изменения в админке, возвраты, решения по заявкам,
          удаление кабинетов (в том числе фоновым сервисом). Почты и паролей в журнале нет — только
          номера записей. Время — екатеринбургское.
        </p>
      </Note>
      <form onSubmit={submit} className={ui.card} aria-label="Фильтр журнала">
        <div className={`${ui.row} ${ui.rowTop}`}>
          <label className={`${ui.field} ${ui.grow}`}>
            Тип действия
            <input
              className={ui.input}
              list="audit-log-actions"
              value={draft.action}
              onChange={(e) => setDraft({ ...draft, action: e.target.value })}
              placeholder="все"
            />
            <span className={ui.hint}>
              Начало названия, например cms.lead — все действия канбана.
            </span>
            <datalist id="audit-log-actions">
              {data?.actions.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </label>
          <label className={ui.field}>
            С
            <input
              className={ui.input}
              type="date"
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          </label>
          <label className={ui.field}>
            По
            <input
              className={ui.input}
              type="date"
              value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          </label>
        </div>
        <div className={ui.actions}>
          <Button type="submit" buttonStyle="primary">
            Показать
          </Button>
          <Button type="button" buttonStyle="secondary" onClick={reset}>
            Сбросить
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className={ui.alert}>
          {error}
        </p>
      )}
      {loading && !data && <p className={`${ui.flush} ${ui.muted}`}>Загружаем…</p>}
      {data && data.items.length === 0 && (
        <EmptyState title="Записей нет">
          {filtered
            ? 'За выбранные дни и тип действия ничего не найдено. Измените фильтр или нажмите «Сбросить».'
            : 'Когда сотрудники или система что-то сделают, записи появятся здесь — новые сверху.'}
        </EmptyState>
      )}
      {data && data.items.length > 0 && (
        <div className={ui.tableWrap} style={{ opacity: loading ? 0.6 : 1 }}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>Когда</th>
                <th>Кто</th>
                <th>Действие</th>
                <th>Объект</th>
                <th>Итог</th>
                <th>Причина</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id}>
                  <td className={ui.num}>{when(row.at)}</td>
                  <td title={row.actor}>{actorText(row)}</td>
                  <td className={ui.mono}>{row.action}</td>
                  <td className={ui.mono} style={{ wordBreak: 'break-all' }}>
                    {row.entity} {row.entityId}
                  </td>
                  <td>
                    <Chip tone={RESULT_TONE[row.result] ?? 'neutral'}>
                      {RESULTS[row.result] ?? row.result}
                    </Chip>
                  </td>
                  <td>{row.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (data.page > 1 || data.hasMore) && (
        <div className={ui.actions}>
          <Button
            buttonStyle="secondary"
            size="small"
            disabled={loading || data.page <= 1}
            onClick={() => go({ ...query, page: data.page - 1 })}
          >
            Новее
          </Button>
          <span className={ui.muted}>Страница {data.page}</span>
          <Button
            buttonStyle="secondary"
            size="small"
            disabled={loading || !data.hasMore}
            onClick={() => go({ ...query, page: data.page + 1 })}
          >
            Старше
          </Button>
        </div>
      )}
    </div>
  )
}
