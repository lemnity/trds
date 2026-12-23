/**
 * Заставка-занавес (PageLoader), уже показанная в этой сессии. Отдельный модуль без 'use client':
 * серверный layout подставляет скрипт в BootScript (как betaSeen.ts и lowVision.ts).
 */

/** Ключ sessionStorage: занавес уже открывался в этой сессии браузера. */
export const LOADER_SEEN_KEY = 'turdus:loader-seen'

/**
 * Скрипт до первой отрисовки: занавес уже видели — html[data-loader-seen], заставку прячет CSS
 * с первого кадра (без мигания занавеса и без ожидания window.load при обновлении страницы).
 */
export const loaderSeenScript = `try{if(sessionStorage.getItem('${LOADER_SEEN_KEY}'))document.documentElement.dataset.loaderSeen='1'}catch(e){}`
