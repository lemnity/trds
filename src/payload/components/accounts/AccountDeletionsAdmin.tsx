'use client'

import { Button } from '@payloadcms/ui'
import { useCallback, useEffect, useState } from 'react'

import { useAdminDialog } from '../AdminDialog'
import { Chip, EmptyState, Note, ui } from '../AdminUi'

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

  const urgent = items?.filter((i) => i.urgent).length ?? 0

  return (
    <div className={ui.stack}>
      {dialog.element}
      <Note summary="Срок по закону и что делает «Удалить»">
        <p>
          Покупатель нажал «Удалить кабинет» в профиле и не восстановил его за 25 дней. Удалите
          кабинет до указанной даты: по закону (152-ФЗ ст. 21 ч. 5) данные уничтожаются не позже 30
          дней с запроса. Если не успеть, на 30-й день кабинет удалит фоновый сервис — это видно в
          журнале действий.
        </p>
      </Note>
      {error && (
        <p role="alert" className={ui.alert}>
          {error}
        </p>
      )}
      {items === null && !error && <p className={`${ui.flush} ${ui.muted}`}>Загружаем…</p>}
      {items?.length === 0 && (
        <EmptyState title="Кабинетов к удалению нет">
          Когда покупатель попросит удалить кабинет и не восстановит его за 25 дней, он появится
          здесь с датой, до которой его нужно удалить.
        </EmptyState>
      )}
      {items && items.length > 0 && (
        <>
          {urgent > 0 && (
            <p className={ui.warning}>
              Срочных: {urgent} — срок удаления истекает в ближайшие два дня.
            </p>
          )}
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>Почта</th>
                  <th>Запрос на удаление</th>
                  <th>Удалить до</th>
                  <th>
                    <span className={ui.visuallyHidden}>Действия</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className={item.urgent ? ui.rowUrgent : undefined}>
                    <td>{item.email}</td>
                    <td className={ui.num}>{when(item.requestedAt)}</td>
                    <td>
                      <span className={ui.num}>{when(item.deleteBy)}</span>{' '}
                      {item.urgent && <Chip tone="bad">срочно</Chip>}
                    </td>
                    <td>
                      <div className={ui.cellActions}>
                        <Button
                          buttonStyle="secondary"
                          size="small"
                          disabled={busy !== null}
                          onClick={() => void erase(item)}
                        >
                          {busy === item.id ? 'Удаляем…' : 'Удалить'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
