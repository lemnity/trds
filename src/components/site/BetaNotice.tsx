'use client'

import { useState } from 'react'

import { SUPPORT_EMAIL } from '@/modules/support'

import styles from './BetaNotice.module.css'
import { openSupport } from './SupportTab'

/** Ключ sessionStorage: полоса закрыта в этой сессии браузера. */
export const BETA_SEEN_KEY = 'turdus:beta-notice-seen'

/**
 * Скрипт для <head>: если полосу уже закрыли, ставит html[data-beta-seen] до первой отрисовки —
 * полоса не мелькает и не сдвигает страницу. Сервер выводит её всегда, прячет CSS.
 */
export const betaSeenScript = `try{if(sessionStorage.getItem('${BETA_SEEN_KEY}'))document.documentElement.dataset.betaSeen='1'}catch(e){}`

/**
 * Полоса «бета-версия» над шапкой: не перекрывает страницу, закрывается крестиком до конца
 * сессии браузера. «Сообщить о проблеме» открывает окно техподдержки (тема «Ошибка на сайте»);
 * без JS или без окна на странице — письмо в техподдержку с готовой темой.
 */
export function BetaNotice() {
  const [closed, setClosed] = useState(false)
  if (closed) return null

  const close = () => {
    setClosed(true)
    try {
      sessionStorage.setItem(BETA_SEEN_KEY, '1')
      document.documentElement.dataset.betaSeen = '1'
    } catch {
      // приватный режим — покажем снова, не страшно
    }
  }

  return (
    <div className={styles.bar} role="region" aria-label="Бета-версия сайта">
      <p className={styles.text}>
        <strong className={styles.badge}>Бета</strong>
        <span>
          Сайт работает в тестовом режиме
          <span className={styles.long}> — что-то может работать неправильно</span>.{' '}
          <a
            className={styles.help}
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Помощь: проблема на сайте')}`}
            onClick={(event) => {
              if (openSupport('error')) event.preventDefault()
            }}
          >
            Сообщить о проблеме
          </a>
        </span>
      </p>
      <button
        type="button"
        className={styles.close}
        onClick={close}
        aria-label="Скрыть уведомление о бета-версии"
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M3.5 3.5l9 9M12.5 3.5l-9 9"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  )
}
