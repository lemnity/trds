'use client'

import dynamic from 'next/dynamic'
import { useEffect, useState } from 'react'
import { Button as AriaButton } from 'react-aria-components'

import type { SupportTopic } from '@/modules/support'

import { installErrorLog } from './errorLog'
import type { SupportRequestEvent } from './SupportDialog'
import styles from './SupportTab.module.css'

/**
 * Окно с формой — отдельный чанк: модальное окно, поля и проверка формы не нужны, пока зритель
 * не открыл техподдержку. Загрузка начинается уже при наведении/фокусе на ярлык.
 */
const loadDialog = () => import('./SupportDialog')
const SupportDialog = dynamic(() => loadDialog().then((m) => m.SupportDialog), { ssr: false })
const preload = () => void loadDialog()

/** Событие «открыть окно техподдержки» — для ссылок вне ярлыка (полоса «Бета» и т. п.). */
const OPEN_EVENT = 'turdus:support-open'

/** Открыть окно техподдержки, при необходимости — сразу с темой. true, если окно есть на странице. */
export const openSupport = (topic?: SupportTopic): boolean =>
  !window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { topic }, cancelable: true }))

/**
 * «Техподдержка» — вертикальный ярлык у левого края на всех страницах сайта (кроме входа
 * и регистрации). Открывает окно обращения (SupportDialog): тема, текст, почта для ответа.
 */
export function SupportTab() {
  const [isOpen, setOpen] = useState(false)
  const [request, setRequest] = useState<SupportRequestEvent | null>(null)

  // Ошибки копятся с загрузки страницы — к моменту обращения они уже в журнале.
  useEffect(() => installErrorLog(), [])

  const open = (topic?: SupportTopic) => {
    setRequest((prev) => ({ seq: (prev?.seq ?? 0) + 1, topic }))
    setOpen(true)
  }

  // Открытие извне (openSupport): окно с выбранной темой, если тема ещё не выбрана.
  useEffect(() => {
    const onOpen = (event: Event) => {
      event.preventDefault()
      setRequest((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        topic: (event as CustomEvent<{ topic?: SupportTopic }>).detail?.topic,
      }))
      setOpen(true)
    }
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])

  return (
    <>
      <AriaButton
        className={styles.tab}
        onHoverStart={preload}
        onFocus={preload}
        onPressStart={preload}
        onPress={() => open()}
      >
        Техподдержка
      </AriaButton>
      {/* После первого открытия окно остаётся смонтированным — черновик не теряется. */}
      {request && <SupportDialog isOpen={isOpen} onOpenChange={setOpen} request={request} />}
    </>
  )
}
