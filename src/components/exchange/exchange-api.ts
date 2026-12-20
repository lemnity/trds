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

export type LoadResult = { kind: 'ok'; view: ChoiceView } | { kind: 'missing' } | { kind: 'error' }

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
