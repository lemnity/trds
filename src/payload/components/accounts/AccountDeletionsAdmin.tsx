'use client'

import { Button } from '@payloadcms/ui'
import { useCallback, useEffect, useState } from 'react'

import { useAdminDialog } from '../AdminDialog'

/**
 * Кабинеты, которые покупатели попросили удалить и не восстановили за 25 дней. Удалить нужно до
 * срока «удалить до» (30 дней с запроса); срочные — до срока не больше двух дней — выделены.
 * Не успели — на 30-й день кабинет удалит фоновый сервис. Кнопка «Удалить»
 * обезличивает кабинет: почта и имя заменяются, пароль и привязки входа удаляются; заказы и билеты
 * остаются с почтой покупки (учёт, закон о защите прав потребителей). Отменить нельзя.
 */

type Item = { id: string; email: string; requestedAt: string; deleteBy: string; urgent: boolean }

const when = (iso: string) =>
  new Date(iso).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Yekaterinburg',
  })

export function AccountDeletionsAdmin({ apiUrl }: { apiUrl: string }) {
  const dialog = useAdminDialog()
  const [items, setItems] = useState<Item[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // Загрузчик возвращает результат, состояние ставят вызывающие: эффект — асинхронно, в .then.
  const fetchItems = useCallback(async (): Promise<Item[] | null> => {
    try {
      const res = await fetch(apiUrl, { credentials: 'include', cache: 'no-store' })
      if (!res.ok) return null
      return ((await res.json()) as { items: Item[] }).items
    } catch {
      return null
    }
  }, [apiUrl])

  const apply = (r: Item[] | null) => {
    if (r) {
      setItems(r)
      setError(null)
    } else setError('Не удалось загрузить список. Обновите страницу.')
  }

  const load = async () => apply(await fetchItems())

  useEffect(() => {
    let alive = true
    void fetchItems().then((r) => {
      if (alive) apply(r)
    })
    return () => {
      alive = false
    }
  }, [fetchItems])

  const erase = async (item: Item) => {
    const ok = await dialog.confirm({
      title: 'Удалить кабинет?',
      body: (
        <p style={{ margin: 0 }}>
          {item.email}: почта и имя будут стёрты, вход и привязки удалены. Заказы и билеты останутся
          с почтой покупки. Отменить нельзя.
        </p>
      ),
      confirmLabel: 'Удалить',
      danger: true,
    })
    if (!ok) return
    setBusy(item.id)
    try {
      const res = await fetch(`${apiUrl}/${item.id}/erase`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      setError(res.ok ? null : 'Не удалено: покупатель восстановил кабинет или срок ещё не прошёл.')
    } catch {
      setError('Нет связи с сервером. Повторите.')
    } finally {
      setBusy(null)
      await load()
    }
  }

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
      {dialog.element}
      <p style={{ margin: 0 }}>
        Покупатель нажал «Удалить кабинет» в профиле и не восстановил его за 25 дней. Удалите
        кабинет до указанной даты: по закону (152-ФЗ ст. 21 ч. 5) данные уничтожаются не позже 30
        дней с запроса. Если не успеть, на 30-й день кабинет удалит фоновый сервис — это видно в
        журнале действий.
      </p>
      {error && (
        <p role="alert" style={{ margin: 0, color: 'var(--theme-error-500)' }}>
          {error}
        </p>
      )}
      {items === null && !error && <p style={{ margin: 0 }}>Загружаем…</p>}
      {items?.length === 0 && <p style={{ margin: 0 }}>Кабинетов к удалению нет.</p>}
      {items && items.length > 0 && (
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th style={{ padding: '6px 8px' }}>Почта</th>
              <th style={{ padding: '6px 8px' }}>Запрос на удаление</th>
              <th style={{ padding: '6px 8px' }}>Удалить до</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr
                key={item.id}
                style={{
                  borderTop: '1px solid var(--theme-elevation-150)',
                  background: item.urgent ? 'var(--theme-error-50)' : undefined,
                }}
              >
                <td style={{ padding: '6px 8px' }}>{item.email}</td>
                <td style={{ padding: '6px 8px' }}>{when(item.requestedAt)}</td>
                <td
                  style={{
                    padding: '6px 8px',
                    color: item.urgent ? 'var(--theme-error-500)' : undefined,
                    fontWeight: item.urgent ? 600 : undefined,
                  }}
                >
                  {when(item.deleteBy)}
                  {item.urgent && ' — срочно'}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                  <Button
                    buttonStyle="secondary"
                    size="small"
                    disabled={busy !== null}
                    onClick={() => void erase(item)}
                  >
                    {busy === item.id ? 'Удаляем…' : 'Удалить'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
