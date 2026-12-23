'use client'

import { useServerInsertedHTML } from 'next/navigation'
import { useRef } from 'react'

import { betaSeenScript } from './betaSeen'
import { loaderSeenScript } from './loaderSeen'
import { lowVisionScript } from './lowVision'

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
 */
export function BootScript() {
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
