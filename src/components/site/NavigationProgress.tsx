'use client'

import { useEffect, useRef, useState } from 'react'

import styles from './NavigationProgress.module.css'

/** Быстрые переходы проходят без индикатора — иначе он сам мигал бы на каждом клике. */
const SHOW_AFTER_MS = 200
/** Страховка: переход отменён или сорвался — полоса не висит вечно. */
const GIVE_UP_MS = 8000

/**
 * Клик ведёт на другую страницу сайта в этой же вкладке (не новая вкладка, не якорь, не чужой
 * сайт). defaultPrevented не проверяем: next/link сам отменяет переход браузера, чтобы выполнить
 * его роутером.
 */
function isPageNavigation(event: MouseEvent): boolean {
  if (event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  const link = (event.target as Element | null)?.closest?.('a[href]')
  if (!(link instanceof HTMLAnchorElement)) return false
  if (link.target && link.target !== '_self') return false
  if (link.hasAttribute('download')) return false
  const url = new URL(link.href, window.location.href)
  if (url.origin !== window.location.origin) return false
  // Тот же адрес или только другой якорь — страница не меняется.
  return url.pathname !== window.location.pathname || url.search !== window.location.search
}

/**
 * Тонкая полоса прогресса над шапкой при переходе между страницами. Скелетон страницы
 * (loading.tsx) убран: он подменял контент заготовкой «афиши» на каждой странице и прыгал при
 * замене. Теперь до готовности новой страницы остаётся прежняя, а если переход дольше 200 мс —
 * появляется эта полоса (position: fixed, на вёрстку не влияет). Готовность — смена адреса:
 * роутер Next меняет его, когда новая страница уже отрисована.
 */
export function NavigationProgress() {
  const [pending, setPending] = useState(false)
  const timers = useRef<{ show?: number; giveUp?: number; frame?: number }>({})

  useEffect(() => {
    const t = timers.current
    const stop = () => {
      window.clearTimeout(t.show)
      window.clearTimeout(t.giveUp)
      if (t.frame !== undefined) cancelAnimationFrame(t.frame)
      t.frame = undefined
      setPending(false)
    }
    const onClick = (event: MouseEvent) => {
      if (!isPageNavigation(event)) return
      stop()
      const from = window.location.href
      t.show = window.setTimeout(() => setPending(true), SHOW_AFTER_MS)
      t.giveUp = window.setTimeout(stop, GIVE_UP_MS)
      const watch = () => {
        if (window.location.href !== from) return stop()
        t.frame = requestAnimationFrame(watch)
      }
      t.frame = requestAnimationFrame(watch)
    }
    // Назад/вперёд — адрес уже сменился, ждать нечего.
    window.addEventListener('popstate', stop)
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('click', onClick)
      window.removeEventListener('popstate', stop)
      stop()
    }
  }, [])

  return <div className={styles.bar} data-pending={pending || undefined} aria-hidden="true" />
}
