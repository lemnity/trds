'use client'

import { useServerInsertedHTML } from 'next/navigation'
import { useLayoutEffect, useRef } from 'react'

import { BETA_SEEN_KEY, betaSeenScript } from './betaSeen'
import { LOADER_SEEN_KEY, loaderSeenScript } from './loaderSeen'
import { LOW_VISION_KEY, lowVisionScript } from './lowVision'

/** То же, что делает скрипт, — уже из React (см. useLayoutEffect ниже). */
function applyBootAttributes() {
  const root = document.documentElement
  try {
    if (localStorage.getItem(LOW_VISION_KEY) === '1') root.dataset.lowVision = '1'
  } catch {
    // Хранилище недоступно — обычная версия.
  }
  try {
    if (sessionStorage.getItem(BETA_SEEN_KEY)) root.dataset.betaSeen = '1'
    if (sessionStorage.getItem(LOADER_SEEN_KEY)) root.dataset.loaderSeen = '1'
  } catch {
    // Приватный режим — полоса и заставка покажутся, не страшно.
  }
}

/**
 * Inline-скрипт, который должен выполниться до первой отрисовки (атрибуты на <html>), — вне дерева
 * React: Next вставляет его в HTML при серверной отрисовке, а гидратация его не видит.
 *
 * Почему не `<script>` детьми `<head>` в layout: такие узлы React гидратирует, и при прерванной
 * гидратации (startTransition) курсор после `<head>` иногда возвращался на его же скрипты —
 * `<body>` сверялся с ними, React перерисовывал страницу с нуля и стирал введённое в формы
 * (React 19.2, ~8 % загрузок кабинета). Так советует Next: docs «Preventing flash before
 * hydration» → Themes. Скрипт выполняется только при загрузке документа — атрибуты на <html>
 * переживают переходы между страницами, повторять его не нужно.
 *
 * Текст скрипта — из модулей без 'use client' и не через пропсы: пропс серверного layout попал бы
 * ещё и в RSC-данные страницы.
 *
 * Страница 404 (notFound() до начала потока) приходит пустой оболочкой `__next_error__`, и React
 * рисует документ в браузере с нуля — атрибуты, поставленные скриптом на <html>, при этом
 * стираются. Поэтому те же атрибуты ставятся ещё раз в useLayoutEffect — до отрисовки; при обычной
 * гидратации это ничего не меняет.
 */
export function BootScript() {
  useLayoutEffect(applyBootAttributes, [])
  const inserted = useRef(false)
  useServerInsertedHTML(() => {
    if (inserted.current) return null
    inserted.current = true
    return (
      <script
        dangerouslySetInnerHTML={{ __html: lowVisionScript + betaSeenScript + loaderSeenScript }}
      />
    )
  })
  return null
}
