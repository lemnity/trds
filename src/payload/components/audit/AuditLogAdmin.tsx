'use client'

import { Button } from '@payloadcms/ui'
import { useEffect, useState, type FormEvent } from 'react'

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

const cell = { padding: '6px 8px', verticalAlign: 'top' } as const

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

  const field = { display: 'grid', gap: 4, fontSize: 13 } as const

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <p style={{ margin: 0, maxWidth: 760 }}>
        Действия сотрудников и системы: изменения в админке, возвраты, решения по заявкам, удаление
        кабинетов (в том числе фоновым сервисом). Почты и паролей в журнале нет — только номера
        записей. Время — екатеринбургское.
      </p>
      <form
        onSubmit={submit}
        style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end' }}
      >
        <label style={field}>
          Тип действия
          <input
            list="audit-log-actions"
            value={draft.action}
            onChange={(e) => setDraft({ ...draft, action: e.target.value })}
            placeholder="все"
            style={{ minWidth: 260 }}
          />
          <datalist id="audit-log-actions">
            {data?.actions.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label style={field}>
          С
          <input
            type="date"
            value={draft.from}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
          />
        </label>
        <label style={field}>
          По
          <input
            type="date"
            value={draft.to}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
          />
        </label>
        <Button type="submit" buttonStyle="primary" size="small" margin={false}>
          Показать
        </Button>
        <Button type="button" buttonStyle="secondary" size="small" margin={false} onClick={reset}>
          Сбросить
        </Button>
      </form>
      {error && (
        <p role="alert" style={{ margin: 0, color: 'var(--theme-error-500)' }}>
          {error}
        </p>
      )}
      {loading && !data && <p style={{ margin: 0 }}>Загружаем…</p>}
      {data && data.items.length === 0 && <p style={{ margin: 0 }}>Записей нет.</p>}
      {data && data.items.length > 0 && (
        <div style={{ overflowX: 'auto', opacity: loading ? 0.6 : 1 }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left' }}>
                <th style={cell}>Когда</th>
                <th style={cell}>Кто</th>
                <th style={cell}>Действие</th>
                <th style={cell}>Объект</th>
                <th style={cell}>Итог</th>
                <th style={cell}>Причина</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr key={row.id} style={{ borderTop: '1px solid var(--theme-elevation-150)' }}>
                  <td style={{ ...cell, whiteSpace: 'nowrap' }}>{when(row.at)}</td>
                  <td style={cell} title={row.actor}>
                    {actorText(row)}
                  </td>
                  <td style={{ ...cell, fontFamily: 'monospace' }}>{row.action}</td>
                  <td style={{ ...cell, fontFamily: 'monospace', wordBreak: 'break-all' }}>
                    {row.entity} {row.entityId}
                  </td>
                  <td
                    style={{
                      ...cell,
                      color: row.result === 'ok' ? undefined : 'var(--theme-error-500)',
                    }}
                  >
                    {RESULTS[row.result] ?? row.result}
                  </td>
                  <td style={cell}>{row.reason ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && (data.page > 1 || data.hasMore) && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Button
            buttonStyle="secondary"
            size="small"
            margin={false}
            disabled={loading || data.page <= 1}
            onClick={() => go({ ...query, page: data.page - 1 })}
          >
            Новее
          </Button>
          <span>Страница {data.page}</span>
          <Button
            buttonStyle="secondary"
            size="small"
            margin={false}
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
