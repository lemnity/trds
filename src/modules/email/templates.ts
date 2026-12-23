import { formatRub } from '@/lib/money'
import { contacts, seller } from '@/modules/content'

import { LOGO_PNG_BASE64 } from './logo'
import type { EmailAttachment, EmailMessage } from './types'

/**
 * Шаблоны писем (T-047): билеты после оплаты, уведомление о возврате, ручная проверка заказа для
 * театра. Каждое письмо — HTML и текстовая версия (почтовые клиенты без HTML, доступность).
 * Все подставляемые значения экранируются. В письме зрителя — только его заказ: QR (токен без ПД),
 * номер билета, спектакль, площадка. Письмо театру — без данных покупателя: номер заказа и причина,
 * подробности — в админке под ролью.
 *
 * Оформление — по токенам сайта (src/styles/tokens.css): тёплый фон, белая поверхность, прямые
 * углы, тёмный блок как у hero, тёмно-синий акцент, Onest (где почта не грузит шрифты — Arial).
 * Почтовые клиенты не знают CSS-переменных, поэтому значения повторены здесь.
 */

type Email = Omit<EmailMessage, 'to' | 'idempotencyKey'>

const BRAND = 'Модный театр TURDUS'

const C = {
  background: '#f3f2ef',
  surface: '#ffffff',
  ink: '#15171c',
  muted: '#5d626b',
  hairline: '#e3e1dc',
  brand: '#1f3a8a',
  night: '#0f1426',
  nightMuted: '#b9bfcf',
}
const FONT = `'Onest',Arial,Helvetica,sans-serif`

const LOGO: EmailAttachment = {
  filename: 'turdus.png',
  content: Buffer.from(LOGO_PNG_BASE64, 'base64'),
  contentType: 'image/png',
  cid: 'logo@turdus',
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** Ссылка только http(s): значение пришло из конфигурации, но проверяем на границе. */
const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? escapeHtml(url) : '#')

/** Ссылка в тексте: http(s), а для контактов театра — mailto:/tel:. Остальное (javascript: и т.п.) — «#». */
const link = (href: string, label: string, color: string = C.ink) =>
  `<a href="${/^mailto:|^tel:/i.test(href) ? escapeHtml(href) : safeUrl(href)}" style="color:${color};text-decoration:underline">${escapeHtml(label)}</a>`

/** Подвал как на сайте: как связаться с театром. Контакты — из `@/modules/content`. */
const footer = () =>
  `<p style="margin:0 0 6px;font-weight:700;color:${C.ink}">Вопросы по билетам</p>` +
  `<p style="margin:0 0 6px">${link(contacts.phone.href, contacts.phone.display)} · ${link(`mailto:${contacts.email}`, contacts.email)}</p>` +
  `<p style="margin:0 0 12px">${escapeHtml(contacts.office.hours)}</p>` +
  `<p style="margin:0">${contacts.social.map((s) => link(s.href, s.name, C.muted)).join(' · ')}</p>`

/**
 * Каркас письма: логотип и содержимое на белой поверхности поверх тёплого фона, подвал с
 * контактами. `preheader` — строка превью в списке писем (в теле не видна).
 */
const layout = (title: string, preheader: string, body: string) =>
  `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">` +
  `<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;700&display=swap" rel="stylesheet">` +
  `<title>${escapeHtml(title)}</title>` +
  // Телефон: поля уже, QR билета уходит под факты (iOS Mail, Gmail-приложение понимают @media).
  `<style>@media (max-width:480px){.px{padding-left:20px!important;padding-right:20px!important}` +
  `.cell{display:block!important;width:auto!important}` +
  `.stack{display:block!important;width:auto!important;padding:0 20px 20px!important;text-align:left!important}}</style></head>` +
  `<body style="margin:0;padding:0;background:${C.background};color:${C.ink};font-family:${FONT};font-size:16px;line-height:1.55">` +
  `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.background}"><tr><td align="center" style="padding:24px 12px">` +
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">` +
  `<tr><td class="px" style="background:${C.surface};padding:24px 28px;border-bottom:1px solid ${C.hairline}">` +
  `<img src="cid:${LOGO.cid}" width="123" height="44" alt="${BRAND}" style="display:block;width:123px;height:44px;border:0">` +
  `</td></tr>` +
  `<tr><td class="px" style="background:${C.surface};padding:28px">${body}</td></tr>` +
  `<tr><td class="px" style="padding:24px 28px;font-size:13px;line-height:1.5;color:${C.muted}">${footer()}</td></tr>` +
  `</table></td></tr></table></body></html>`

const h1 = (text: string) =>
  `<h1 style="margin:0 0 12px;font-size:30px;line-height:1.1;font-weight:700;letter-spacing:-0.01em">${escapeHtml(text)}</h1>`
const p = (html: string) => `<p style="margin:0 0 12px">${html}</p>`
/** Подпись раздела, как «01 Ближайшие даты» на странице спектакля. */
const section = (index: string, title: string) =>
  `<p style="margin:28px 0 12px;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.muted}">` +
  `<span style="color:${C.brand}">${index}</span>&nbsp;&nbsp;${escapeHtml(title)}</p>`
const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px"><tr><td style="background:${C.brand}">` +
  `<a href="${safeUrl(href)}" style="display:inline-block;padding:14px 24px;color:#ffffff;text-decoration:none;font-weight:700">${escapeHtml(label)}</a>` +
  `</td></tr></table>`
const note = (html: string) =>
  `<p style="margin:16px 0 0;font-size:14px;color:${C.muted}">${html}</p>`

const amountsRows = (rows: [string, string][]) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid ${C.ink}">` +
  rows
    .map(([label, value], i) => {
      const total = i === rows.length - 1
      return (
        `<tr><td style="padding:10px 0;border-bottom:1px solid ${C.hairline};color:${total ? C.ink : C.muted}${total ? ';font-weight:700' : ''}">${escapeHtml(label)}</td>` +
        `<td style="padding:10px 0;border-bottom:1px solid ${C.hairline};text-align:right;font-weight:700${total ? ';font-size:18px' : ''}">${escapeHtml(value)}</td></tr>`
      )
    })
    .join('') +
  `</table>`

export type TicketsEmailInput = {
  orderNumber: string
  tickets: {
    number: string
    showTitle: string | null
    /** Возрастное ограничение (ФЗ-436): 0, 6, 12, 16, 18; null — не указано, строки нет. */
    ageLimit?: number | null
    /** Уже отформатировано во времени театра: «20 ноября, пт, 19:00 (Екб)». */
    when: string | null
    venue: { title: string; address: string } | null
    category: string
    seat: string | null
    /** Цена билета (номинал, без сервисного сбора) — реквизит электронного билета. */
    priceKopecks: number
    /** Сервисный сбор за этот билет (снимок заказа); 0 или нет — строки нет. */
    feeKopecks?: number
    /** Картинка QR (PNG) — вложение внутри письма. */
    qrPng: Buffer
    /** Подписанная ссылка на QR — если почта не показывает картинки. */
    qrLink: string
  }[]
  amounts: {
    grossKopecks: number
    bonusKopecks: number
    /** Оплачено подарочным сертификатом; нет — 0. */
    certificateKopecks?: number
    feeKopecks: number
    cashKopecks: number
  }
  accountUrl: string
}

/** Возрастная маркировка «16+» (ФЗ-436); не указано — null. */
const age = (limit: number | null | undefined) =>
  typeof limit === 'number' && Number.isInteger(limit) && limit >= 0 ? `${limit}+` : null

/** Организатор в билете: ФИО ИП, ИНН, ОГРНИП, адрес (форма электронного билета). */
const sellerLine = `Организатор: ${seller.name}, ИНН ${seller.inn}, ОГРНИП ${seller.ogrnip}, ${seller.address}`

/** Билеты после подтверждённой оплаты (заказ PAID). */
export function ticketsEmail(input: TicketsEmailInput): Email {
  const count = input.tickets.length
  const subject = `Билеты по заказу ${input.orderNumber} — ${BRAND}`
  const qrAttachments: EmailAttachment[] = input.tickets.map((t, i) => ({
    filename: `${t.number}.png`,
    content: t.qrPng,
    contentType: 'image/png',
    cid: `qr-${i + 1}@turdus`,
  }))
  const amountRows: [string, string][] = [
    ['Билеты', formatRub(input.amounts.grossKopecks)],
    ...(input.amounts.certificateKopecks
      ? [
          ['Оплачено сертификатом', `−${formatRub(input.amounts.certificateKopecks)}`] as [
            string,
            string,
          ],
        ]
      : []),
    ...(input.amounts.bonusKopecks > 0
      ? [['Оплачено бонусами', `−${formatRub(input.amounts.bonusKopecks)}`] as [string, string]]
      : []),
    ...(input.amounts.feeKopecks > 0
      ? [['Сервисный сбор', formatRub(input.amounts.feeKopecks)] as [string, string]]
      : []),
    ['Оплачено', formatRub(input.amounts.cashKopecks)],
  ]

  const fact = (label: string, value: string) =>
    `<tr><td style="padding:0 12px 8px 0;vertical-align:top;font-size:13px;color:${C.muted};white-space:nowrap">${escapeHtml(label)}</td>` +
    `<td style="padding:0 0 8px;vertical-align:top;font-size:15px">${value}</td></tr>`

  // Билет: тёмная плашка с названием (как hero спектакля) и белая часть с фактами и QR.
  const ticketHtml = input.tickets
    .map((t, i) => {
      const facts = [
        t.when && fact('Когда', `<b>${escapeHtml(t.when)}</b>`),
        t.venue && fact('Где', `${escapeHtml(t.venue.title)}<br>${escapeHtml(t.venue.address)}`),
        fact('Место', escapeHtml(t.seat ? `${t.category}, ${t.seat}` : t.category)),
        fact('Цена', escapeHtml(formatRub(t.priceKopecks))),
        (t.feeKopecks ?? 0) > 0 && fact('Сервисный сбор', escapeHtml(formatRub(t.feeKopecks ?? 0))),
        age(t.ageLimit) && fact('Возраст', `<b>${escapeHtml(age(t.ageLimit)!)}</b>`),
      ].filter(Boolean)
      return (
        `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 16px;border:1px solid ${C.hairline}">` +
        `<tr><td colspan="2" style="background:${C.night};padding:16px 20px">` +
        `<p style="margin:0 0 4px;font-size:13px;letter-spacing:.04em;color:${C.nightMuted}">Билет ${escapeHtml(t.number)}</p>` +
        `<p style="margin:0;font-size:22px;line-height:1.2;font-weight:700;color:#ffffff">${escapeHtml(t.showTitle ?? 'Спектакль театра TURDUS')}${age(t.ageLimit) ? ` <span style="font-size:15px;font-weight:700;border:1px solid ${C.nightMuted};padding:1px 6px;vertical-align:middle">${escapeHtml(age(t.ageLimit)!)}</span>` : ''}</p>` +
        `</td></tr>` +
        `<tr><td class="cell" style="padding:20px;vertical-align:top">` +
        `<table role="presentation" cellpadding="0" cellspacing="0">${facts.join('')}</table>` +
        `<p style="margin:8px 0 0;font-size:14px">${link(t.qrLink, 'Открыть QR-код', C.brand)}</p>` +
        `</td><td class="stack" style="padding:20px 20px 20px 0;width:160px;vertical-align:top" align="right">` +
        `<img src="cid:${qrAttachments[i]!.cid}" width="160" height="160" alt="QR-код билета ${escapeHtml(t.number)}" style="display:block;width:160px;height:160px;border:0">` +
        `</td></tr></table>`
      )
    })
    .join('')

  const title = count === 1 ? 'Ваш билет' : 'Ваши билеты'
  const html = layout(
    subject,
    `Заказ ${input.orderNumber} оплачен. Покажите QR-код на входе.`,
    h1(title) +
      p(
        `Заказ <b>${escapeHtml(input.orderNumber)}</b> оплачен. Покажите QR-код на входе — с экрана телефона или распечатанным.`,
      ) +
      section('01', count === 1 ? 'Билет' : 'Билеты') +
      ticketHtml +
      section('02', 'Оплата') +
      amountsRows(amountRows) +
      button(input.accountUrl, 'Билеты в личном кабинете') +
      note(
        'Не пересылайте письмо: QR-код — это ваш билет. Если письмо пришло вам по ошибке, просто удалите его.',
      ) +
      note(escapeHtml(sellerLine)),
  )

  const text = [
    `${title} — ${BRAND}`,
    '',
    `Заказ ${input.orderNumber} оплачен. Покажите QR-код на входе.`,
    '',
    ...input.tickets.flatMap((t) => [
      `Билет ${t.number}`,
      age(t.ageLimit)
        ? `${t.showTitle ?? 'Спектакль театра TURDUS'} (${age(t.ageLimit)})`
        : (t.showTitle ?? 'Спектакль театра TURDUS'),
      ...(t.when ? [t.when] : []),
      ...(t.venue ? [`${t.venue.title}, ${t.venue.address}`] : []),
      t.seat ? `${t.category}, ${t.seat}` : t.category,
      `Цена: ${formatRub(t.priceKopecks)}`,
      ...((t.feeKopecks ?? 0) > 0 ? [`Сервисный сбор: ${formatRub(t.feeKopecks ?? 0)}`] : []),
      ...(age(t.ageLimit) ? [`Возрастное ограничение: ${age(t.ageLimit)}`] : []),
      `QR-код: ${t.qrLink}`,
      '',
    ]),
    ...amountRows.map(([label, value]) => `${label}: ${value}`),
    '',
    `Билеты в личном кабинете: ${input.accountUrl}`,
    '',
    'Не пересылайте письмо: QR-код — это ваш билет.',
    '',
    `Вопросы по билетам: ${contacts.phone.display}, ${contacts.email}`,
    '',
    sellerLine,
  ].join('\n')

  return { subject, text, html, attachments: [LOGO, ...qrAttachments] }
}

export type RefundEmailInput = {
  orderNumber: string
  ticketNumbers: string[]
  cashKopecks: number
  bonusKopecks: number
  /** Вернётся на остаток подарочного сертификата; нет — 0. */
  certificateKopecks?: number
  /** true — банк подтвердил возврат; false — запрос принят и обрабатывается. */
  completed: boolean
  accountUrl: string
}

/**
 * Уведомление о возврате. Пока банк не подтвердил — «обрабатывается», не «деньги возвращены»
 * (docs/design.md §9).
 */
/**
 * Куда что вернётся — только те части, что есть: «деньги — на карту, оплата сертификатом — на
 * сертификат, бонусы — на бонусный счёт».
 */
const returnParts = (input: {
  cashKopecks: number
  certificateKopecks?: number
  bonusKopecks: number
}) =>
  [
    ...(input.cashKopecks > 0 ? ['деньги — на карту'] : []),
    ...((input.certificateKopecks ?? 0) > 0 ? ['оплата сертификатом — на сертификат'] : []),
    ...(input.bonusKopecks > 0 ? ['бонусы — на бонусный счёт'] : []),
  ].join(', ')

export function refundEmail(input: RefundEmailInput): Email {
  const subject = input.completed
    ? `Возврат по заказу ${input.orderNumber} выполнен — ${BRAND}`
    : `Возврат по заказу ${input.orderNumber} обрабатывается — ${BRAND}`
  // Денег на карту нет (всё было оплачено сертификатом и бонусами) — о карте и банке не пишем.
  const lead =
    input.cashKopecks === 0
      ? `Возврат оформлен: ${returnParts(input)}. Возвращённым можно оплатить следующие покупки билетов.`
      : input.completed
        ? 'Банк подтвердил возврат. Деньги поступят на карту, с которой оплачен заказ; срок зачисления зависит от вашего банка.'
        : 'Мы приняли запрос на возврат и передали его в банк. Сообщим, когда банк подтвердит операцию.'
  const rows: [string, string][] = [
    ...(input.certificateKopecks
      ? [['На сертификат', formatRub(input.certificateKopecks)] as [string, string]]
      : []),
    ...(input.bonusKopecks > 0
      ? [['Бонусами', formatRub(input.bonusKopecks)] as [string, string]]
      : []),
    ...(input.cashKopecks > 0
      ? [['Деньгами', formatRub(input.cashKopecks)] as [string, string]]
      : []),
  ]
  const tickets = input.ticketNumbers.join(', ')
  const html = layout(
    subject,
    lead,
    h1(input.completed ? 'Возврат выполнен' : 'Возврат обрабатывается') +
      p(escapeHtml(lead)) +
      section('01', 'Заказ') +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ${C.hairline}"><tr><td style="padding:16px 20px">` +
      `<p style="margin:0 0 4px;font-size:13px;color:${C.muted}">Заказ ${escapeHtml(input.orderNumber)}</p>` +
      `<p style="margin:0 0 8px;font-weight:700">Билеты: ${escapeHtml(tickets)}</p>` +
      `<p style="margin:0;font-size:14px;color:${C.muted}">Возвращённые билеты больше не действуют.</p>` +
      `</td></tr></table>` +
      section('02', 'Сумма возврата') +
      amountsRows(rows) +
      button(input.accountUrl, 'Открыть личный кабинет'),
  )
  const text = [
    subject,
    '',
    lead,
    '',
    `Заказ ${input.orderNumber}, билеты: ${tickets}.`,
    'Возвращённые билеты больше не действуют.',
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    `Личный кабинет: ${input.accountUrl}`,
    '',
    `Вопросы по билетам: ${contacts.phone.display}, ${contacts.email}`,
  ].join('\n')
  return { subject, text, html, attachments: [LOGO] }
}

export type NeedsReviewEmailInput = {
  orderNumber: string
  /** Машинная причина (`LATE_PAYMENT_NO_STOCK`, `AMOUNT_MISMATCH`, …). */
  reason: string | null
  adminUrl: string
}

const REVIEW_REASONS: Record<string, string> = {
  LATE_PAYMENT_NO_STOCK:
    'Оплата пришла после окончания брони, а свободных мест уже нет. Нужен полный возврат или решение театра.',
  AMOUNT_MISMATCH: 'Сумма платежа не совпала с суммой заказа. Билеты не выпущены.',
  CURRENCY_MISMATCH: 'Валюта платежа не совпала с валютой заказа. Билеты не выпущены.',
}

/** Театру: заказ требует ручного разбора (PRD §5.3, TICKETS-07). Без ПД покупателя. */
export function needsReviewEmail(input: NeedsReviewEmailInput): Email {
  const subject = `Заказ ${input.orderNumber} требует проверки`
  const reason =
    (input.reason && REVIEW_REASONS[input.reason]) ??
    'Заказ переведён на ручную проверку. Подробности — в админке.'
  const html = layout(
    subject,
    reason,
    h1(subject) +
      p(escapeHtml(reason)) +
      (input.reason ? p(`Код причины: <code>${escapeHtml(input.reason)}</code>`) : '') +
      button(input.adminUrl, 'Открыть админку'),
  )
  const text = [
    subject,
    '',
    reason,
    ...(input.reason ? [`Код причины: ${input.reason}`] : []),
    '',
    `Админка: ${input.adminUrl}`,
  ].join('\n')
  return { subject, text, html, attachments: [LOGO] }
}

export type RefundClaimDecisionEmailInput = {
  claimNumber: string
  orderNumber: string
  ticketNumbers: string[]
  showTitle: string | null
  decision: 'APPROVED' | 'REJECTED'
  /** Для одобренной: процент номинала и суммы. */
  percent: number | null
  cashKopecks: number
  bonusKopecks: number
  /** Вернётся на остаток подарочного сертификата; нет — 0. */
  certificateKopecks?: number
  /** Объяснение театра (для отказа — обязательно). */
  comment: string | null
  accountUrl: string
}

/**
 * Решение по заявке на возврат (ст. 52.1 Закона о культуре). Одобрена — сколько вернётся; сами деньги
 * подтверждает банк отдельным письмом «Возврат выполнен». Отказ — с объяснением театра и
 * подсказкой, что билет действует и его можно передать.
 */
export function refundClaimDecisionEmail(input: RefundClaimDecisionEmailInput): Email {
  const approved = input.decision === 'APPROVED'
  const subject = approved
    ? `Заявка на возврат ${input.claimNumber} одобрена — ${BRAND}`
    : `Решение по заявке на возврат ${input.claimNumber} — ${BRAND}`
  const lead = approved
    ? input.cashKopecks > 0
      ? `Театр одобрил возврат ${input.percent}% стоимости билетов. Деньги вернутся на карту, с которой оплачен заказ; когда банк подтвердит операцию, придёт письмо «Возврат выполнен».`
      : `Театр одобрил возврат ${input.percent}% стоимости билетов: ${returnParts(input) || 'возвращать нечего'}.`
    : 'Театр рассмотрел заявку и не может вернуть деньги. Билет по-прежнему действует — его можно передать другому человеку.'
  const tickets = input.ticketNumbers.join(', ')
  const rows: [string, string][] = approved
    ? [
        ...(input.certificateKopecks
          ? [['На сертификат', formatRub(input.certificateKopecks)] as [string, string]]
          : []),
        ...(input.bonusKopecks > 0
          ? [['Бонусами', formatRub(input.bonusKopecks)] as [string, string]]
          : []),
        ...(input.cashKopecks > 0
          ? [['На карту', formatRub(input.cashKopecks)] as [string, string]]
          : []),
      ]
    : []
  const html = layout(
    subject,
    lead,
    h1(approved ? 'Заявка одобрена' : 'В возврате отказано') +
      p(escapeHtml(lead)) +
      (input.comment
        ? p(
            `<span style="color:${C.muted}">Комментарий театра:</span> ${escapeHtml(input.comment)}`,
          )
        : '') +
      section('01', 'Заявка') +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ${C.hairline}"><tr><td style="padding:16px 20px">` +
      `<p style="margin:0 0 4px;font-size:13px;color:${C.muted}">Заявка ${escapeHtml(input.claimNumber)} · заказ ${escapeHtml(input.orderNumber)}</p>` +
      (input.showTitle
        ? `<p style="margin:0 0 4px;font-weight:700">${escapeHtml(input.showTitle)}</p>`
        : '') +
      `<p style="margin:0;font-size:14px">Билеты: ${escapeHtml(tickets)}</p>` +
      `</td></tr></table>` +
      (approved ? section('02', 'Сумма возврата') + amountsRows(rows) : '') +
      button(input.accountUrl, 'Открыть личный кабинет'),
  )
  const text = [
    subject,
    '',
    lead,
    ...(input.comment ? ['', `Комментарий театра: ${input.comment}`] : []),
    '',
    `Заявка ${input.claimNumber}, заказ ${input.orderNumber}${input.showTitle ? `, ${input.showTitle}` : ''}.`,
    `Билеты: ${tickets}.`,
    ...(approved ? ['', ...rows.map(([label, value]) => `${label}: ${value}`)] : []),
    '',
    `Личный кабинет: ${input.accountUrl}`,
    '',
    `Вопросы по билетам: ${contacts.phone.display}, ${contacts.email}`,
  ].join('\n')
  return { subject, text, html, attachments: [LOGO] }
}

export type RefundClaimNewEmailInput = {
  claimNumber: string
  reasonLabel: string
  legalPercent: number
  documentRequired: boolean
  showTitle: string | null
  adminUrl: string
}

/** Театру: новая заявка на возврат в очереди. Без данных зрителя — подробности в админке под ролью. */
export function refundClaimNewEmail(input: RefundClaimNewEmailInput): Email {
  const subject = `Новая заявка на возврат ${input.claimNumber}`
  const lead = `${input.showTitle ? `${input.showTitle}. ` : ''}Причина: ${input.reasonLabel.toLowerCase()}. По закону — ${input.legalPercent}%${input.documentRequired ? ', нужен подтверждающий документ' : ''}.`
  const html = layout(
    subject,
    lead,
    h1(subject) +
      p(escapeHtml(lead)) +
      p('Решение — в админке: «Возвраты» → «Заявки».') +
      button(input.adminUrl, 'Открыть заявки'),
  )
  const text = [subject, '', lead, '', `Заявки: ${input.adminUrl}`].join('\n')
  return { subject, text, html, attachments: [LOGO] }
}

/**
 * Срок поступления денег в письмах об отмене показа — стандартная формулировка театра: возврат
 * банк проводит сразу, зачисление на карту — по правилам банка-эмитента.
 */
export const CANCELLATION_REFUND_TERM =
  'Деньги вернутся на карту, с которой была оплата; обычно это занимает до 10 рабочих дней, точный срок зависит от банка, выпустившего карту.'

export type PerformanceCancelledEmailInput = {
  orderNumber: string
  ticketNumbers: string[]
  showTitle: string
  /** «20 ноября 2026 г., пт, 19:00 GMT+5» — время театра. */
  when: string
  venue: string | null
  /** Причина отмены (видна зрителю). */
  reason: string
  /** Текст театра для зрителей (необязательный). */
  publicNote: string | null
  /** Деньги на карту: номинал + сервисный сбор. */
  cashKopecks: number
  /** Сервисный сбор в составе `cashKopecks`. */
  feeKopecks: number
  /** Потраченные бонусы — вернутся на бонусный счёт. */
  bonusKopecks: number
  /** Оплачено сертификатом — вернётся на остаток сертификата. */
  certificateKopecks: number
  /** Банк уже подтвердил возврат. */
  completed: boolean
  accountUrl: string
}

/**
 * Зрителю: показ отменён театром, деньги возвращаются полностью — 100 % стоимости билетов и
 * сервисный сбор (ст. 52.1 Закона о культуре). Делать ничего не нужно: возврат уже оформлен.
 * Подтверждение банка — отдельным письмом «Возврат выполнен» (`refundEmail`).
 *
 * Если театр предложил обмен, это письмо уходит после выбора зрителя «Вернуть деньги» или по
 * истечении срока выбора (см. `performanceExchangeOfferEmail`).
 */
export function performanceCancelledEmail(input: PerformanceCancelledEmailInput): Email {
  const cash = input.cashKopecks > 0
  // «Возвращаем деньги» — только если что-то вернётся на карту; иначе — «оплату».
  const subject = `Показ «${input.showTitle}» ${input.when.split(',')[0]} отменён — ${cash ? 'возвращаем деньги' : 'возвращаем оплату'}`
  const fee = input.feeKopecks > 0 ? ', включая сервисный сбор' : ''
  const lead = `Театр отменил показ. Мы полностью вернём стоимость билетов по заказу ${input.orderNumber}${fee}: ${returnParts(input)}. Делать ничего не нужно — возврат уже оформлен.`
  const status = !cash
    ? 'Возвращённым можно оплатить следующие покупки билетов — остаток виден в личном кабинете.'
    : input.completed
      ? 'Банк уже подтвердил возврат.'
      : 'Возврат передан в банк; когда он подтвердит операцию, придёт письмо «Возврат выполнен».'
  const term = cash ? ` ${CANCELLATION_REFUND_TERM}` : ''
  const rows: [string, string][] = [
    ...(input.certificateKopecks > 0
      ? [['На подарочный сертификат', formatRub(input.certificateKopecks)] as [string, string]]
      : []),
    ...(input.bonusKopecks > 0
      ? [['Бонусами — на бонусный счёт', formatRub(input.bonusKopecks)] as [string, string]]
      : []),
    ...(cash ? [['На карту', formatRub(input.cashKopecks)] as [string, string]] : []),
    ...(cash && input.feeKopecks > 0
      ? [['В том числе сервисный сбор', formatRub(input.feeKopecks)] as [string, string]]
      : []),
  ]
  const tickets = input.ticketNumbers.join(', ')
  const place = [input.when, input.venue].filter(Boolean).join(' · ')
  const html = layout(
    subject,
    lead,
    h1('Показ отменён') +
      p(escapeHtml(lead)) +
      section('01', 'Отменённый показ') +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ${C.hairline}"><tr><td style="padding:16px 20px">` +
      `<p style="margin:0 0 4px;font-weight:700">${escapeHtml(input.showTitle)}</p>` +
      `<p style="margin:0 0 8px;font-size:14px;color:${C.muted}">${escapeHtml(place)}</p>` +
      `<p style="margin:0 0 4px;font-size:14px"><span style="color:${C.muted}">Причина:</span> ${escapeHtml(input.reason)}</p>` +
      (input.publicNote
        ? `<p style="margin:8px 0 0;font-size:14px">${escapeHtml(input.publicNote)}</p>`
        : '') +
      `</td></tr></table>` +
      section('02', 'Возврат') +
      p(
        `<span style="color:${C.muted}">Заказ ${escapeHtml(input.orderNumber)}, билеты:</span> ${escapeHtml(tickets)}. Билеты больше не действуют.`,
      ) +
      amountsRows(rows) +
      note(escapeHtml(`${status}${term}`)) +
      button(input.accountUrl, 'Открыть личный кабинет') +
      note('Приносим извинения. Будем рады видеть вас на других спектаклях театра.'),
  )
  const text = [
    subject,
    '',
    lead,
    '',
    `${input.showTitle}, ${place}.`,
    `Причина: ${input.reason}`,
    ...(input.publicNote ? [input.publicNote] : []),
    '',
    `Заказ ${input.orderNumber}, билеты: ${tickets}. Билеты больше не действуют.`,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    status,
    ...(cash ? [CANCELLATION_REFUND_TERM] : []),
    '',
    `Личный кабинет: ${input.accountUrl}`,
    '',
    `Вопросы по билетам: ${contacts.phone.display}, ${contacts.email}`,
  ].join('\n')
  return { subject, text, html, attachments: [LOGO] }
}

export type PerformanceExchangeOfferEmailInput = {
  orderNumber: string
  ticketNumbers: string[]
  showTitle: string
  /** «20 ноября 2026 г., пт, 19:00 GMT+5» — время театра. */
  when: string
  venue: string | null
  reason: string
  publicNote: string | null
  /** До какого момента можно выбрать — в том же формате, что `when`. */
  deadline: string
  /** Что вернётся при выборе возврата: деньги (с сервисным сбором), бонусы, сертификат. */
  cashKopecks: number
  feeKopecks: number
  bonusKopecks: number
  certificateKopecks: number
  /** Страница выбора (подписанная ссылка, без входа). */
  exchangeUrl: string
  /** Та же страница, сразу к возврату (действие — кнопкой на странице, не переходом по ссылке). */
  refundUrl: string
  /** Напоминание за 2 дня до срока. */
  reminder: boolean
}

/**
 * Зрителю: показ отменён, театр предлагает обмен на другой показ того же спектакля — по выбору
 * зрителя (ст. 52.1 Закона о культуре: возврат 100 % стоимости и сервисного сбора — его право).
 * Ничего не выбрал до срока — деньги вернутся автоматически. Обе ссылки ведут на страницу выбора:
 * само действие — кнопкой там (почтовые сканеры открывают ссылки из писем).
 */
export function performanceExchangeOfferEmail(input: PerformanceExchangeOfferEmailInput): Email {
  const day = input.when.split(',')[0]
  const subject = input.reminder
    ? `Напоминание: выберите обмен или возврат по заказу ${input.orderNumber} до ${input.deadline.split(',')[0]}`
    : `Показ «${input.showTitle}» ${day} отменён — обмен на другую дату или возврат`
  const cash = input.cashKopecks > 0
  const fee = cash && input.feeKopecks > 0 ? ', включая сервисный сбор' : ''
  const parts = returnParts(input)
  const lead = input.reminder
    ? `Вы ещё не выбрали, что сделать с билетами на отменённый показ. До ${input.deadline} можно обменять их на другую дату или вернуть деньги. Если ничего не выбрать, деньги вернутся автоматически.`
    : `Театр отменил показ. Вы можете обменять билеты по заказу ${input.orderNumber} на другую дату этого спектакля или вернуть полную стоимость${fee}. Выбрать можно до ${input.deadline}; если ничего не выбрать, деньги вернутся автоматически.`
  const refundLine = `Возврат: 100 % стоимости билетов${fee}${parts ? ` (${parts})` : ''}.`
  const exchangeLine =
    'Обмен: те же билеты (количество и категория) на другую дату без доплаты. Если новый показ дешевле, разница не возвращается — тогда выгоднее вернуть деньги.'
  const term = cash ? CANCELLATION_REFUND_TERM : null
  const rows: [string, string][] = [
    ...(input.certificateKopecks > 0
      ? [['На подарочный сертификат', formatRub(input.certificateKopecks)] as [string, string]]
      : []),
    ...(input.bonusKopecks > 0
      ? [['Бонусами — на бонусный счёт', formatRub(input.bonusKopecks)] as [string, string]]
      : []),
    ...(cash ? [['На карту', formatRub(input.cashKopecks)] as [string, string]] : []),
    ...(cash && input.feeKopecks > 0
      ? [['В том числе сервисный сбор', formatRub(input.feeKopecks)] as [string, string]]
      : []),
  ]
  const tickets = input.ticketNumbers.join(', ')
  const place = [input.when, input.venue].filter(Boolean).join(' · ')
  const html = layout(
    subject,
    lead,
    h1(input.reminder ? 'Осталось два дня на выбор' : 'Показ отменён') +
      p(escapeHtml(lead)) +
      section('01', 'Отменённый показ') +
      `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border:1px solid ${C.hairline}"><tr><td style="padding:16px 20px">` +
      `<p style="margin:0 0 4px;font-weight:700">${escapeHtml(input.showTitle)}</p>` +
      `<p style="margin:0 0 8px;font-size:14px;color:${C.muted}">${escapeHtml(place)}</p>` +
      `<p style="margin:0 0 4px;font-size:14px"><span style="color:${C.muted}">Причина:</span> ${escapeHtml(input.reason)}</p>` +
      (input.publicNote
        ? `<p style="margin:8px 0 0;font-size:14px">${escapeHtml(input.publicNote)}</p>`
        : '') +
      `</td></tr></table>` +
      section('02', 'Что можно сделать') +
      p(
        `<span style="color:${C.muted}">Заказ ${escapeHtml(input.orderNumber)}, билеты:</span> ${escapeHtml(tickets)}.`,
      ) +
      p(escapeHtml(exchangeLine)) +
      button(input.exchangeUrl, 'Обменять на другой показ') +
      p(escapeHtml(refundLine)) +
      amountsRows(rows) +
      button(input.refundUrl, 'Вернуть деньги') +
      (term ? note(escapeHtml(term)) : '') +
      note(
        escapeHtml(
          `Выбрать можно до ${input.deadline}. Ссылки личные — не пересылайте письмо. Приносим извинения.`,
        ),
      ),
  )
  const text = [
    subject,
    '',
    lead,
    '',
    `${input.showTitle}, ${place}.`,
    `Причина: ${input.reason}`,
    ...(input.publicNote ? [input.publicNote] : []),
    '',
    `Заказ ${input.orderNumber}, билеты: ${tickets}.`,
    '',
    exchangeLine,
    `Обменять на другой показ: ${input.exchangeUrl}`,
    '',
    refundLine,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    `Вернуть деньги: ${input.refundUrl}`,
    ...(term ? ['', term] : []),
    '',
    `Выбрать можно до ${input.deadline}. Ссылки личные — не пересылайте письмо.`,
    '',
    `Вопросы по билетам: ${contacts.phone.display}, ${contacts.email}`,
  ].join('\n')
  return { subject, text, html, attachments: [LOGO] }
}
