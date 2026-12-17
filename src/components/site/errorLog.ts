'use client'

/**
 * Журнал ошибок вкладки для «Выявить ошибку» в окне техподдержки: последние ошибки JavaScript,
 * необработанные промисы, console.error и неудачные запросы fetch к сайту. Хранится только
 * в памяти вкладки, никуда не уходит сам — человек видит текст в поле и решает, отправлять ли.
 */

type Entry = { at: Date; kind: string; text: string }

const LIMIT = 15
const TEXT_MAX = 400
const entries: Entry[] = []
let installed = false

const clip = (text: string) => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text)

const describe = (value: unknown): string => {
  if (value instanceof Error) return `${value.name}: ${value.message}`
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const push = (kind: string, text: string) => {
  const last = entries.at(-1)
  // Одна и та же ошибка подряд (цикл рендера) — одна строка.
  if (last && last.kind === kind && last.text === clip(text)) return
  entries.push({ at: new Date(), kind, text: clip(text) })
  if (entries.length > LIMIT) entries.splice(0, entries.length - LIMIT)
}

const sameSite = (url: string) => {
  try {
    return new URL(url, window.location.href).origin === window.location.origin
  } catch {
    return false
  }
}

const shortUrl = (url: string) => {
  try {
    return new URL(url, window.location.href).pathname
  } catch {
    return url
  }
}

/** Подключить перехват один раз на вкладку. Повторные вызовы ничего не делают. */
export function installErrorLog() {
  if (installed || typeof window === 'undefined') return
  installed = true

  window.addEventListener('error', (event) => {
    const where = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : ''
    push('Ошибка JS', `${event.message || describe(event.error)}${where}`)
  })
  window.addEventListener('unhandledrejection', (event) => {
    push('Промис', describe(event.reason))
  })

  const originalError = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    push('console.error', args.map(describe).join(' '))
    originalError(...args)
  }

  const originalFetch = window.fetch.bind(window)
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const input = args[0]
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    try {
      const res = await originalFetch(...args)
      if (!res.ok && sameSite(url)) push('Запрос', `${res.status} ${shortUrl(url)}`)
      return res
    } catch (error) {
      if (sameSite(url)) push('Запрос', `нет ответа ${shortUrl(url)}: ${describe(error)}`)
      throw error
    }
  }
}

const time = (d: Date) => d.toLocaleTimeString('ru-RU', { hour12: false })

/** Техническая информация для поля обращения. */
export function diagnosticsReport(): string {
  const nav = window.navigator
  const lines = [
    '— Техническая информация —',
    `Время: ${new Date().toLocaleString('ru-RU', { hour12: false })}`,
    `Страница: ${window.location.href}`,
    ...(document.referrer ? [`Пришли со страницы: ${document.referrer}`] : []),
    `Браузер: ${nav.userAgent}`,
    `Экран: ${window.screen.width}×${window.screen.height}, окно: ${window.innerWidth}×${window.innerHeight}, масштаб: ${window.devicePixelRatio}`,
    `Язык: ${nav.language}, сеть: ${nav.onLine ? 'есть' : 'нет'}, cookies: ${nav.cookieEnabled ? 'включены' : 'выключены'}`,
  ]
  if (entries.length) {
    lines.push(`Ошибки на странице (${entries.length}):`)
    for (const e of entries) lines.push(`• ${time(e.at)} ${e.kind}: ${e.text}`)
  } else {
    lines.push('Ошибок на странице не обнаружено.')
  }
  return lines.join('\n')
}
