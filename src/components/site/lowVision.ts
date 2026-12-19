/**
 * Ключ версии для слабовидящих в localStorage. Отдельный модуль без 'use client':
 * серверный layout подставляет его во встроенный скрипт — экспорт из клиентского
 * модуля на сервере превратился бы в client reference, а не в строку.
 */
export const LOW_VISION_KEY = 'turdus:low-vision'

/** Скрипт до первой отрисовки: включённая версия для слабовидящих — без мигания (BootScript). */
export const lowVisionScript = `try{if(localStorage.getItem('${LOW_VISION_KEY}')==='1')document.documentElement.dataset.lowVision='1'}catch(e){}`
