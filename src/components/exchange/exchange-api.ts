import type { ChoiceView } from '@/modules/performance-cancellations'

/**
 * Клиент `GET/POST /api/exchange` — выбор зрителя после отмены показа (обмен или возврат). Без
 * React. Сервер сам проверяет подписанную ссылку, сроки и места; здесь — только запрос и ответ.
 */

export type { ChoiceView }

/**
 * Срок зачисления — тот же текст, что `CANCELLATION_REFUND_TERM` в письмах (`@/modules/email`;
 * почтовый модуль в браузер не тянем, совпадение сверяет тест).
 */
export const REFUND_TERM =
  'Деньги вернутся на карту, с которой была оплата; обычно это занимает до 10 рабочих дней, точный срок зависит от банка, выпустившего карту.'

/**
 * Личная ссылка из письма несёт токен в адресе (`/exchange?token=…`). Адрес страницы видят
 * сторонние скрипты (счётчик, расширения), история и закладки — поэтому страница сразу убирает
 * токен из адресной строки и держит его в sessionStorage вкладки (переживает обновление страницы,
 * исчезает с закрытием вкладки). Счётчик на `/exchange` не запускается вовсе (`metrika.ts`).
 */
export const TOKEN_STORAGE_KEY = 'turdus:exchange-token'

type TokenWindow = {
  location: { href: string }
  history: { replaceState(data: unknown, unused: string, url?: string | null): void }
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem'>
}

const storage = (win: TokenWindow) => {
  try {
    return win.sessionStorage ?? null
  } catch {
    return null
  }
}

/** Токен из адреса, иначе — сохранённый раньше в этой вкладке (после обновления страницы). */
export function readChoiceToken(win: TokenWindow): string {
  const fromUrl = new URL(win.location.href).searchParams.get('token')
  if (fromUrl) return fromUrl
  try {
    return storage(win)?.getItem(TOKEN_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Сохранить токен во вкладке и убрать его из адресной строки (остальные параметры — как были). */
export function hideChoiceToken(win: TokenWindow, token: string) {
  const url = new URL(win.location.href)
  if (!url.searchParams.has('token')) return
  if (token)
    try {
      storage(win)?.setItem(TOKEN_STORAGE_KEY, token)
    } catch {
      // Хранилище недоступно — после обновления страницы ссылку придётся открыть из письма снова.
    }
  url.searchParams.delete('token')
  win.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

export type LoadResult =
  | { kind: 'ok'; view: ChoiceView }
  | { kind: 'missing' }
  /** Срок ссылки вышел — сервер данных заказа не отдаёт, только объяснение. */
  | { kind: 'expired'; message: string }
  | { kind: 'error' }

const EXPIRED_FALLBACK =
  'Ссылка больше не действует: срок выбора истёк. Если вы не выбрали обмен, деньги возвращаются автоматически — письмо с суммой приходит на почту.'

export async function loadChoice(
  token: string,
  fetcher: typeof fetch = fetch,
): Promise<LoadResult> {
  try {
    const res = await fetcher(`/api/exchange?token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      credentials: 'same-origin',
    })
    if (res.status === 404) return { kind: 'missing' }
    if (res.status === 410) {
      const data = (await res.json().catch(() => ({}))) as { message?: string }
      return { kind: 'expired', message: data.message ?? EXPIRED_FALLBACK }
    }
    if (!res.ok) return { kind: 'error' }
    return { kind: 'ok', view: (await res.json()) as ChoiceView }
  } catch {
    return { kind: 'error' }
  }
}

export type ChooseRequest =
  { action: 'exchange'; token: string; performanceId: string } | { action: 'refund'; token: string }

export type ChooseResult =
  | { kind: 'ok'; view: ChoiceView }
  /** Отказ с объяснением; `view` — актуальное состояние страницы, если сервер его прислал. */
  | { kind: 'refused'; code: string; message: string; view: ChoiceView | null }

export async function choose(
  request: ChooseRequest,
  fetcher: typeof fetch = fetch,
): Promise<ChooseResult> {
  try {
    const res = await fetcher('/api/exchange', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    })
    const data = (await res.json().catch(() => ({}))) as {
      view?: ChoiceView | null
      code?: string
      message?: string
    }
    if (res.ok && data.view) return { kind: 'ok', view: data.view }
    return {
      kind: 'refused',
      code: data.code ?? 'error',
      message: data.message ?? 'Не получилось. Обновите страницу и попробуйте ещё раз.',
      view: data.view ?? null,
    }
  } catch {
    return {
      kind: 'refused',
      code: 'network',
      message:
        'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз — второго обмена не будет.',
      view: null,
    }
  }
}
