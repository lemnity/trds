/**
 * Обращения в техподдержку (ярлык «Техподдержка» на сайте, пока сайт в бета-версии): темы,
 * проверка формы и текст письма театру. Без зависимостей — общий код для формы и для API.
 */

export const SUPPORT_TOPICS = [
  { id: 'error', label: 'Ошибка на сайте' },
  { id: 'tickets', label: 'Покупка и билеты' },
  { id: 'account', label: 'Вход и личный кабинет' },
  { id: 'idea', label: 'Предложение' },
  { id: 'other', label: 'Другое' },
] as const

export type SupportTopic = (typeof SUPPORT_TOPICS)[number]['id']

/**
 * Все обращения из окна техподдержки — в почту театра (любая тема). Ящик — только у российского
 * почтового сервиса: обращения содержат персональные данные (152-ФЗ ст. 12, ст. 18 ч. 5), а
 * пересылка на иностранную почту — трансграничная передача. На сервере адрес переопределяется
 * SUPPORT_EMAIL (с тем же условием); запасное письмо из формы идёт на этот.
 */
export const SUPPORT_EMAIL = 'rechevik@inbox.ru'

/**
 * Копия каждого обращения (то же условие — российский почтовый сервис). На сервере список
 * переопределяется SUPPORT_EMAIL_CC: адреса через запятую, пустая строка — без копии.
 */
export const SUPPORT_EMAIL_CC = ['euboy@yandex.ru']

/** Адреса копии из строки окружения (`a@x.ru, b@y.ru`); не задано — по умолчанию. */
export const supportCcFrom = (env: string | undefined): string[] =>
  env === undefined
    ? SUPPORT_EMAIL_CC
    : env
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

export const SUPPORT_MESSAGE_MIN = 5
/** С запасом под техническую информацию от «Выявить ошибку». */
export const SUPPORT_MESSAGE_MAX = 6000

export type SupportRequest = {
  topic: SupportTopic
  message: string
  /** Почта для ответа, необязательна. */
  email: string | null
  /** Страница, с которой написали. */
  page: string | null
}

export type SupportErrors = Partial<Record<'topic' | 'message' | 'email' | 'consent', string>>

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const supportTopicLabel = (id: string) =>
  SUPPORT_TOPICS.find((t) => t.id === id)?.label ?? 'Обращение'

const str = (value: unknown) => (typeof value === 'string' ? value : '')

export function parseSupport(
  input: unknown,
): { ok: true; value: SupportRequest } | { ok: false; errors: SupportErrors } {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const errors: SupportErrors = {}

  const topic = str(raw.topic)
  if (!SUPPORT_TOPICS.some((t) => t.id === topic)) errors.topic = 'Выберите тему обращения.'

  const message = str(raw.message).trim()
  if (message.length < SUPPORT_MESSAGE_MIN) errors.message = 'Опишите, что случилось.'
  else if (message.length > SUPPORT_MESSAGE_MAX)
    errors.message = `Слишком длинно — не больше ${SUPPORT_MESSAGE_MAX} символов.`

  const email = str(raw.email).trim()
  if (email && (email.length > 254 || !EMAIL_RE.test(email)))
    errors.email = 'Проверьте адрес почты.'

  const page = str(raw.page).trim().slice(0, 500)

  // Обращение содержит персональные данные (текст, почта, страница) — без согласия не принимаем
  // (152-ФЗ ст. 9). Согласие пишется в журнал на сервере (POST /api/support).
  if (raw.consent !== true) errors.consent = 'Нужно согласие на обработку персональных данных.'

  if (Object.keys(errors).length) return { ok: false, errors }
  return {
    ok: true,
    value: {
      topic: topic as SupportTopic,
      message,
      email: email || null,
      page: page || null,
    },
  }
}

export const supportSubject = (req: SupportRequest) =>
  `Техподдержка: ${supportTopicLabel(req.topic)}`

/** Текст письма — одинаковый для письма с сервера и для запасного mailto. */
export const supportMailBody = (req: SupportRequest) =>
  [
    `Тема: ${supportTopicLabel(req.topic)}`,
    `Почта для ответа: ${req.email ?? 'не указана'}`,
    ...(req.page ? [`Страница: ${req.page}`] : []),
    '',
    req.message,
  ].join('\n')
