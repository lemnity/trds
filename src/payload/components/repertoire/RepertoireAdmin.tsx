'use client'

import { useCallback, useEffect, useState } from 'react'

/**
 * Галочки «Показывать в репертуаре»: какие спектакли видны во вкладке «Действующие» на
 * /repertoire. Сохраняется сразу при нажатии. Страница спектакля, афиша и продажа билетов от
 * галочки не зависят. Черновик на сайте не виден вовсе — сначала его нужно опубликовать.
 */

type Item = { id: number; title: string; slug: string; published: boolean; visible: boolean }

export function RepertoireAdmin({ apiUrl }: { apiUrl: string }) {
  const [items, setItems] = useState<Item[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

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

  useEffect(() => {
    let alive = true
    void fetchItems().then((r) => {
      if (!alive) return
      if (r) setItems(r)
      else setError('Не удалось загрузить список. Обновите страницу.')
    })
    return () => {
      alive = false
    }
  }, [fetchItems])

  const toggle = async (item: Item, visible: boolean) => {
    setBusy(item.id)
    setError(null)
    try {
      const res = await fetch(apiUrl, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ showId: item.id, visible }),
      })
      if (!res.ok) throw new Error(String(res.status))
      setItems(((await res.json()) as { items: Item[] }).items)
    } catch {
      setError('Не сохранилось. Повторите.')
    } finally {
      setBusy(null)
    }
  }

  const shown = items?.filter((i) => i.published && i.visible).length ?? 0

  return (
    <div style={{ display: 'grid', gap: 16, maxWidth: 760, marginTop: 24 }}>
      <h1 style={{ margin: 0 }}>Репертуар</h1>
      <p style={{ margin: 0 }}>
        Галочка — спектакль есть на странице «Репертуар» сайта (вкладка «Действующие»). Снимите,
        чтобы убрать его из списка: страница спектакля, афиша и продажа билетов останутся как есть.
        Сохраняется сразу.
      </p>
      {error && (
        <p role="alert" style={{ margin: 0, color: 'var(--theme-error-500)' }}>
          {error}
        </p>
      )}
      {items === null && !error && <p style={{ margin: 0 }}>Загружаем…</p>}
      {items && (
        <>
          <p style={{ margin: 0, color: 'var(--theme-elevation-600)' }}>
            В репертуаре на сайте: {shown} из {items.filter((i) => i.published).length}{' '}
            опубликованных.
          </p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map((item) => {
              const id = `rep-${item.id}`
              return (
                <li
                  key={item.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '10px 8px',
                    borderTop: '1px solid var(--theme-elevation-150)',
                    opacity: item.published ? 1 : 0.6,
                  }}
                >
                  <input
                    id={id}
                    type="checkbox"
                    checked={item.published && item.visible}
                    disabled={!item.published || busy === item.id}
                    onChange={(e) => void toggle(item, e.target.checked)}
                    style={{
                      width: 18,
                      height: 18,
                      cursor: item.published ? 'pointer' : 'default',
                    }}
                  />
                  <label
                    htmlFor={id}
                    style={{ flex: 1, cursor: item.published ? 'pointer' : 'default' }}
                  >
                    {item.title}
                    {!item.published && (
                      <span style={{ marginLeft: 8, fontSize: 13 }}>
                        — черновик, на сайте не виден. Опубликуйте в разделе «Спектакли».
                      </span>
                    )}
                  </label>
                  <a href={`/admin/collections/shows/${item.id}`} style={{ fontSize: 13 }}>
                    Открыть
                  </a>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}
