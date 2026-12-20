'use client'

import { Button } from '@heroui/react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import { formatRub } from '@/lib/money'
import { THEATRE_TIME_ZONE } from '@/modules/shows'

import { IS_STATIC_PREVIEW } from '../auth/session'
import { InlineNotice } from '../ui/InlineNotice'
import styles from './ExchangeChoice.module.css'
import {
  REFUND_TERM,
  choose,
  hideChoiceToken,
  loadChoice,
  readChoiceToken,
  type ChoiceView,
  type ChooseRequest,
} from './exchange-api'

type Load =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'expired'; message: string }
  | { state: 'error' }
  | { state: 'ready' }

const when = new Intl.DateTimeFormat('ru-RU', {
  timeZone: THEATRE_TIME_ZONE,
  day: 'numeric',
  month: 'long',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const formatWhen = (iso: string | null) => (iso ? when.format(new Date(iso)) : '—')

const PRICE_NOTE: Record<ChoiceView['options'][number]['price'], string | null> = {
  same: null,
  higher: 'Билеты на этот показ сейчас дороже — доплачивать не нужно.',
  lower: 'Билеты на этот показ дешевле — разница не возвращается.',
  mixed: 'Часть категорий дороже, часть дешевле: доплаты нет, разница не возвращается.',
}

/** Что вернётся: деньги на карту (со сбором), бонусы, сертификат. */
const refundParts = (r: ChoiceView['refund']) =>
  [
    r.cashKopecks > 0 &&
      `${formatRub(r.cashKopecks)} на карту${r.feeKopecks > 0 ? ` (в т. ч. сервисный сбор ${formatRub(r.feeKopecks)})` : ''}`,
    r.bonusKopecks > 0 && `${formatRub(r.bonusKopecks)} бонусами на бонусный счёт`,
    r.certificateKopecks > 0 && `${formatRub(r.certificateKopecks)} на подарочный сертификат`,
  ]
    .filter(Boolean)
    .join(', ')

/**
 * Выбор после отмены показа: «Обменять» на один из будущих показов того же спектакля (без доплаты
 * и без возврата разницы — сказано заранее) или «Вернуть деньги» (100 % и сервисный сбор). Состояние
 * — только с сервера; кнопки блокируются на время запроса, повтор сервер считает тем же выбором.
 * Ссылка «Вернуть деньги» из письма (`&action=refund`) только прокручивает к кнопке — действие
 * делает зритель (почтовые сканеры открывают ссылки сами).
 *
 * Токен читается один раз (из адреса или из sessionStorage вкладки) и сразу убирается из адресной
 * строки — см. `hideChoiceToken`. `useSearchParams` нужен ради отрисовки только на клиенте.
 */
export function ExchangeChoice() {
  const params = useSearchParams()
  const [token] = useState(() =>
    typeof window === 'undefined' ? (params.get('token') ?? '') : readChoiceToken(window),
  )
  const [focusRefund] = useState(() => params.get('action') === 'refund')
  const valid = !IS_STATIC_PREVIEW && token.length > 0
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const [view, setView] = useState<ChoiceView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const refundRef = useRef<HTMLDivElement>(null)

  // Токен — прочь из адресной строки (сторонние скрипты, история, закладки).
  useEffect(() => {
    hideChoiceToken(window, token)
  }, [token])

  useEffect(() => {
    if (!valid) return
    let cancelled = false
    void loadChoice(token).then((result) => {
      if (cancelled) return
      if (result.kind === 'ok') {
        setView(result.view)
        setLoad({ state: 'ready' })
      } else if (result.kind === 'expired') setLoad({ state: 'expired', message: result.message })
      else setLoad({ state: result.kind })
    })
    return () => {
      cancelled = true
    }
  }, [valid, token])

  useEffect(() => {
    if (focusRefund && view?.state === 'awaiting')
      refundRef.current?.scrollIntoView({ block: 'center' })
  }, [focusRefund, view?.state])

  if (!valid || load.state === 'missing')
    return (
      <InlineNotice tone="warning" title="Ссылка недействительна">
        <p>
          Откройте ссылку из письма театра целиком или напишите нам — поможем с билетами.{' '}
          <Link href="/contacts">Контакты</Link>.
        </p>
      </InlineNotice>
    )
  if (load.state === 'expired')
    return (
      <InlineNotice tone="info" title="Ссылка больше не действует">
        <p>
          {load.message} <Link href="/contacts">Контакты театра</Link>.
        </p>
      </InlineNotice>
    )
  if (load.state === 'loading' || !view)
    return load.state === 'error' ? (
      <InlineNotice tone="warning" title="Не удалось загрузить">
        <p>Сервер не ответил. Обновите страницу через минуту.</p>
      </InlineNotice>
    ) : (
      <InlineNotice tone="info" title="Загружаем заказ…" />
    )

  const submit = async (request: ChooseRequest, key: string) => {
    if (busy) return
    setBusy(key)
    setMessage(null)
    try {
      const result = await choose(request)
      if (result.kind === 'ok') setView(result.view)
      else {
        setMessage(result.message)
        if (result.view) setView(result.view)
      }
    } finally {
      setBusy(null)
    }
  }

  const tickets = view.tickets
    .map((t) => `${t.title} × ${t.quantity} (${formatRub(t.paidKopecks)} за билет)`)
    .join(', ')
  const refund = refundParts(view.refund)

  return (
    <div className={styles.stack}>
      <div className={styles.block}>
        <p className={styles.heading}>{view.show.title}</p>
        <p className={styles.muted}>
          {formatWhen(view.show.startsAt)}
          {view.show.venue ? ` · ${view.show.venue}` : ''}
        </p>
        <p>Причина: {view.reason}</p>
        {view.publicNote && <p>{view.publicNote}</p>}
        <p className={styles.muted}>
          Заказ {view.orderNumber}
          {tickets ? `: ${tickets}` : ''}.
        </p>
      </div>

      <div role="status">{message && <InlineNotice tone="warning" title={message} />}</div>

      {view.state === 'exchanged' && (
        <InlineNotice tone="info" title="Билеты обменяны">
          <p>
            Новый показ: {formatWhen(view.exchangedTo?.startsAt ?? null)}
            {view.exchangedTo?.venue ? `, ${view.exchangedTo.venue}` : ''}. Новые билеты отправили
            на почту, они есть в разделе <Link href="/account#tickets">«Мои билеты»</Link> (если
            покупали со входом). Старые билеты больше не действуют.
          </p>
        </InlineNotice>
      )}
      {view.state === 'exchanging' && (
        <InlineNotice tone="info" title="Обмен оформляется">
          <p>Это займёт несколько секунд. Обновите страницу чуть позже.</p>
        </InlineNotice>
      )}
      {view.state === 'refund' && (
        <InlineNotice tone="info" title="Деньги возвращаются">
          <p>
            Возвращаем 100 % стоимости билетов и сервисный сбор{refund ? `: ${refund}` : ''}. Письмо
            с суммой придёт на почту.{view.refund.cashKopecks > 0 && ` ${REFUND_TERM}`}
          </p>
        </InlineNotice>
      )}
      {view.state === 'closed' && (
        <InlineNotice tone="info" title="По заказу нечего возвращать">
          <p>Билеты на этот показ уже были возвращены раньше.</p>
        </InlineNotice>
      )}

      {view.state === 'awaiting' && (
        <>
          <p>
            Выберите до <b>{formatWhen(view.deadline)}</b>: обменять билеты на другую дату или
            вернуть деньги. Если ничего не выбрать, деньги вернутся автоматически.
          </p>

          <div className={styles.block}>
            <p className={styles.heading}>Обменять на другой показ</p>
            <p className={styles.muted}>
              Те же билеты (количество и категория) на другую дату этого спектакля — без доплаты.
              Если новый показ дешевле, разница не возвращается; тогда выгоднее вернуть деньги.
            </p>
            {view.orderLocked ? (
              <p>
                Обмен по этому заказу на сайте недоступен — напишите в{' '}
                <Link href="/contacts">поддержку театра</Link>. Вернуть деньги можно кнопкой ниже.
              </p>
            ) : view.seated ? (
              <p>
                Билеты с местами по схеме зала на сайте не обмениваются — позвоните в театр или
                выберите возврат.
              </p>
            ) : view.options.length === 0 ? (
              <p>Сейчас нет показов этого спектакля со свободными местами для обмена.</p>
            ) : (
              <ul className={styles.list}>
                {view.options.map((o) => (
                  <li key={o.performanceId} className={styles.option}>
                    <p className={styles.when}>
                      {formatWhen(o.startsAt)}
                      {o.venue ? ` · ${o.venue.title}` : ''}
                    </p>
                    {o.venue?.address && <p className={styles.muted}>{o.venue.address}</p>}
                    <p className={styles.muted}>
                      {o.lines.map((l) => `${l.title} × ${l.quantity}`).join(', ')}
                    </p>
                    {PRICE_NOTE[o.price] && <p className={styles.muted}>{PRICE_NOTE[o.price]}</p>}
                    <div className={styles.actions}>
                      <Button
                        variant="outline"
                        isDisabled={busy !== null}
                        isPending={busy === o.performanceId}
                        onPress={() =>
                          void submit(
                            { action: 'exchange', token, performanceId: o.performanceId },
                            o.performanceId,
                          )
                        }
                      >
                        Обменять на этот показ
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={styles.block} ref={refundRef}>
            <p className={styles.heading}>Вернуть деньги</p>
            <p className={styles.muted}>
              100 % стоимости билетов и сервисный сбор{refund ? `: ${refund}` : ''}.
              {view.refund.cashKopecks > 0 && ` ${REFUND_TERM}`}
            </p>
            <div className={styles.actions}>
              <Button
                isDisabled={busy !== null}
                isPending={busy === 'refund'}
                onPress={() => void submit({ action: 'refund', token }, 'refund')}
              >
                Вернуть деньги
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
