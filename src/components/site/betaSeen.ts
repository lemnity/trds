/**
 * Полоса «бета-версия», закрытая в этой сессии. Отдельный модуль без 'use client': серверный
 * layout подставляет скрипт в BootScript — экспорт из клиентского BetaNotice на сервере был бы
 * client reference (в HTML попадал текст функции-заглушки), а не строкой.
 */

/** Ключ sessionStorage: полоса закрыта в этой сессии браузера. */
export const BETA_SEEN_KEY = 'turdus:beta-notice-seen'

/**
 * Скрипт до первой отрисовки: если полосу уже закрыли, ставит html[data-beta-seen] — полоса не
 * мелькает и не сдвигает страницу. Сервер выводит её всегда, прячет CSS.
 */
export const betaSeenScript = `try{if(sessionStorage.getItem('${BETA_SEEN_KEY}'))document.documentElement.dataset.betaSeen='1'}catch(e){}`
