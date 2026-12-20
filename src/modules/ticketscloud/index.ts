/**
 * Остатки билетов Ticketscloud для показов, которые продаёт виджет (CMS «Виджет по ссылке»).
 * Только сервер: ключ API — секрет из окружения (TICKETSCLOUD_API_KEY), в браузер не попадает,
 * в логи не пишется.
 *
 * Источник — `GET /v1/services/simple/events`: все события организатора с количеством билетов
 * (`tickets_amount`) и свободных (`tickets_amount_vacant`). Один список на все показы, кэш в
 * памяти процесса: страницы рендерятся на каждый запрос, а Ticketscloud спрашиваем не чаще раза
 * в минуту. Сбой или медленный ответ не роняет страницу: отдаём последний удачный список (не
 * старше `staleMs`), иначе пусто — на сайте остаётся «Билеты в продаже».
 */

export type WidgetEventStock = { capacity: number; available: number }

/** Остатки по id события Ticketscloud. */
export type TicketscloudStock = () => Promise<ReadonlyMap<string, WidgetEventStock>>

type Logger = { warn: (message: string) => void }

export const TICKETSCLOUD_API_URL = 'https://ticketscloud.com'
const PAGE_SIZE = 100
/** Предохранитель от бесконечной выдачи: 10 страниц по 100 — заведомо больше афиши театра. */
const MAX_PAGES = 10

const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null

/**
 * Остатки из ответа API. Событие без билетов (`tickets_amount` 0 — продажа ещё не настроена)
 * и с непонятными полями пропускаем: остаток неизвестен, а не «билетов нет».
 */
export const parseEvents = (json: unknown): Map<string, WidgetEventStock> => {
  const stock = new Map<string, WidgetEventStock>()
  if (!Array.isArray(json)) return stock
  for (const event of json) {
    if (!event || typeof event !== 'object') continue
    const { id, tickets_amount, tickets_amount_vacant } = event as Record<string, unknown>
    const capacity = count(tickets_amount)
    const vacant = count(tickets_amount_vacant)
    if (typeof id !== 'string' || !id || capacity === null || vacant === null || capacity === 0)
      continue
    stock.set(id, { capacity, available: Math.min(vacant, capacity) })
  }
  return stock
}

export function createTicketscloudStock({
  apiKey,
  apiUrl = TICKETSCLOUD_API_URL,
  fetch: fetchFn = globalThis.fetch,
  ttlMs = 60_000,
  staleMs = 15 * 60_000,
  retryMs = 30_000,
  timeoutMs = 3_000,
  now = Date.now,
  logger = console,
}: {
  apiKey: string
  apiUrl?: string
  fetch?: typeof globalThis.fetch
  /** Сколько список считается свежим. */
  ttlMs?: number
  /** Сколько показываем последний удачный список, если Ticketscloud не отвечает. */
  staleMs?: number
  /** Пауза после сбоя: не долбим API на каждом рендере. */
  retryMs?: number
  timeoutMs?: number
  now?: () => number
  logger?: Logger
}): TicketscloudStock {
  let last: { stock: Map<string, WidgetEventStock>; at: number } | null = null
  let failedAt = -Infinity
  let inflight: Promise<void> | null = null

  async function load(): Promise<void> {
    const stock = new Map<string, WidgetEventStock>()
    for (let page = 1; page <= MAX_PAGES; page++) {
      const url = `${apiUrl}/v1/services/simple/events?page_size=${PAGE_SIZE}&page=${page}`
      const res = await fetchFn(url, {
        headers: { Authorization: `key ${apiKey}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json: unknown = await res.json()
      if (!Array.isArray(json)) throw new Error('unexpected response')
      for (const [id, s] of parseEvents(json)) stock.set(id, s)
      if (json.length < PAGE_SIZE) break
    }
    last = { stock, at: now() }
  }

  const usable = () =>
    last && now() - last.at <= staleMs ? last.stock : new Map<string, WidgetEventStock>()

  return async () => {
    if (last && now() - last.at < ttlMs) return last.stock
    if (!inflight && now() - failedAt >= retryMs) {
      inflight = load()
        .catch((error: unknown) => {
          failedAt = now()
          // Только причина: ни ключа, ни заголовков в логе.
          const reason =
            error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 120) : 'unknown'
          logger.warn(`[ticketscloud] остатки недоступны (${reason})`)
        })
        .finally(() => {
          inflight = null
        })
    }
    if (inflight) await inflight
    return usable()
  }
}

let shared: TicketscloudStock | null | undefined

/** Остатки Ticketscloud процесса; нет ключа в окружении — `null` (интеграция выключена). */
export const ticketscloudStock = (
  env: Record<string, string | undefined> = process.env,
): TicketscloudStock | null => {
  if (shared !== undefined) return shared
  const apiKey = env.TICKETSCLOUD_API_KEY?.trim()
  shared = apiKey ? createTicketscloudStock({ apiKey }) : null
  return shared
}
