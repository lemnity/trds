'use client'

import { useCallback, useEffect, useState } from 'react'

import { Chip, EmptyState, ui } from '../AdminUi'
import s from './repertoire.module.css'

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

  const published = items?.filter((i) => i.published).length ?? 0

  return (
    <div className={ui.stack}>
      {error && (
        <p role="alert" className={ui.alert}>
          {error}
        </p>
      )}
      {items === null && !error && <p className={`${ui.flush} ${ui.muted}`}>Загружаем…</p>}
      {items && items.length === 0 && (
        <EmptyState title="Спектаклей пока нет">
          Добавьте спектакль в разделе «Спектакли» и опубликуйте его — он появится в этом списке.
        </EmptyState>
      )}
      {items && items.length > 0 && (
        <section className={`${ui.card} ${s.plain}`} aria-labelledby="rep-title">
          <div className={ui.cardHead}>
            <div>
              <h2 id="rep-title" className={ui.cardTitle}>
                Спектакли
              </h2>
              <p className={ui.cardText}>
                Галочка — спектакль есть на странице «Репертуар» сайта (вкладка «Действующие»).
                Снимите, чтобы убрать его из списка: страница спектакля, афиша и продажа билетов
                останутся как есть.
              </p>
            </div>
            <Chip tone="info">
              В репертуаре на сайте: {shown} из {published} опубликованных
            </Chip>
          </div>
          <ul className={s.list}>
            {items.map((item) => {
              const id = `rep-${item.id}`
              const on = item.published && item.visible
              return (
                <li key={item.id} className={`${s.item} ${item.published ? '' : s.draft}`}>
                  <input
                    id={id}
                    type="checkbox"
                    className={ui.checkbox}
                    checked={on}
                    disabled={!item.published || busy === item.id}
                    onChange={(e) => void toggle(item, e.target.checked)}
                  />
                  <label htmlFor={id} className={s.label}>
                    <span className={s.name}>{item.title}</span>
                    {!item.published && (
                      <span className={ui.sub}>
                        Черновик, на сайте не виден. Опубликуйте в разделе «Спектакли».
                      </span>
                    )}
                  </label>
                  <span className={s.status}>
                    {busy === item.id ? (
                      <Chip>Сохраняем…</Chip>
                    ) : !item.published ? (
                      <Chip tone="warn">Черновик</Chip>
                    ) : on ? (
                      <Chip tone="ok">На сайте</Chip>
                    ) : (
                      <Chip>Скрыт</Chip>
                    )}
                  </span>
                  <a href={`/admin/collections/shows/${item.id}`} className={ui.link}>
                    Открыть
                  </a>
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
