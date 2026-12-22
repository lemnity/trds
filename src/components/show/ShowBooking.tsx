'use client'

import { useSearchParams } from 'next/navigation'
import { useId, useState, useSyncExternalStore } from 'react'

import { formatRub } from '@/lib/money'
import { ticketsTelegram } from '@/modules/content'
import { plural } from '@/lib/plural'
import {
  MAX_TICKETS_PER_ORDER,
  quoteOrder,
  remainingOf,
  selectionToSearch,
  serviceFee,
  serviceFeeNote,
} from '@/modules/checkout'
import { quoteSeats } from '@/modules/seating'
import {
  availabilityLevel,
  formatPerformanceDate,
  PROMO_REFUND_NOTE,
  type Availability,
  type SalePerformance,
  type TicketType,
} from '@/modules/shows'

import { Availability as AvailabilityIndicator } from '../ui/Availability'
import { VenueTag } from '../ui/VenueTag'
import { SeatMap } from './SeatMap'
import { WidgetDialog } from './WidgetDialog'
import { ZoneMap } from './ZoneMap'
import styles from './ShowBooking.module.css'
import { Button, NumberField, ToggleButton } from '@heroui/react'
import { ButtonLink } from '../ui/ButtonLink'
import { cardClass } from '../ui/card'

type Props = {
  performances: SalePerformance[]
}

type Day = { key: string; items: SalePerformance[] }

const noopSubscribe = () => () => {}

const groupByDay = (items: SalePerformance[]): Day[] => {
  const days = new Map<string, Day>()
  for (const item of items) {
    const d = formatPerformanceDate(item.startsAt)
    const key = `${d.monthKey}-${d.day}`
    const day = days.get(key) ?? { key, items: [] }
    day.items.push(item)
    days.set(key, day)
  }
  return [...days.values()]
}

/** Остаток дня: сумма по сеансам с открытой продажей; нет таких — неизвестен. */
const dayAvailability = (items: SalePerformance[]): Availability | null => {
  const known = items.flatMap((p) => (p.availability ? [p.availability] : []))
  if (known.length === 0) return null
  const available = known.reduce((sum, a) => sum + a.available, 0)
  const capacity = known.reduce((sum, a) => sum + a.capacity, 0)
  return { available, capacity, level: availabilityLevel(available, capacity) }
}

const initialQuantities = (types: TicketType[]) =>
  // Первая категория с остатком — 1 билет; распроданные — 0.
  Object.fromEntries(types.map((t) => [t.id, t === types.find((x) => remainingOf(x) > 0) ? 1 : 0]))

export function ShowBooking({ performances }: Props) {
  const ids = useId()
  const params = useSearchParams()

  // Страница собрана заранее: начавшиеся показы убираем уже в браузере (WEB-02, TICKETS-01).
  const startedKey = useSyncExternalStore(
    noopSubscribe,
    () =>
      performances
        .filter((p) => Date.parse(p.startsAt) <= Date.now())
        .map((p) => p.id)
        .join(','),
    () => '',
  )
  const started = new Set(startedKey.split(',').filter(Boolean))
  const available = performances.filter((p) => !started.has(p.id))
  const days = groupByDay(available)

  const requested = params.get('date')
  const [selectedId, setSelectedId] = useState<string | null>(requested)
  // По умолчанию — ближайшая неотменённая дата; отменённую открывают ссылкой ?date= (из письма).
  const selected =
    available.find((p) => p.id === selectedId) ??
    available.find((p) => !p.cancelled) ??
    available[0]

  const [quantities, setQuantities] = useState<Record<string, number>>(() =>
    initialQuantities(selected?.ticketTypes ?? []),
  )
  const [seatIds, setSeatIds] = useState<string[]>([])

  // Дату могут выбрать на первом экране ссылкой ?date=<id>: подхватываем смену параметра
  // без перезагрузки (паттерн «состояние от предыдущего значения», без эффекта).
  const [seenRequested, setSeenRequested] = useState(requested)
  if (requested !== seenRequested) {
    setSeenRequested(requested)
    const target = available.find((p) => p.id === requested)
    if (target) {
      setSelectedId(target.id)
      setQuantities(initialQuantities(target.ticketTypes))
      setSeatIds([])
    }
  }

  if (!selected) {
    return (
      <div className={cardClass(styles.empty)} role="status">
        <p>Ближайших показов нет. Новые даты появятся здесь, как только театр их откроет.</p>
        <p className={styles.note}>
          Узнать о ближайшей дате и забронировать билет без комиссии можно в Telegram театра:{' '}
          <a href={ticketsTelegram.href} target="_blank" rel="noopener noreferrer">
            {ticketsTelegram.handle}
          </a>
          .
        </p>
      </div>
    )
  }

  /** Запасной путь, как на teatrturdus.ru: «Купить билеты без комиссии» → Telegram театра. */
  const telegramButton = (
    <ButtonLink
      href={ticketsTelegram.href}
      target="_blank"
      rel="noopener noreferrer"
      variant="secondary"
      fullWidth
    >
      {ticketsTelegram.label}
    </ButtonLink>
  )

  const date = formatPerformanceDate(selected.startsAt)
  const selectedDay = days.find((d) => d.items.some((p) => p.id === selected.id))
  const seating = selected.seating
  const seatPricesSet = seating ? Object.keys(seating.pricesKopecks).length > 0 : false

  // Только категории выбранного показа: выбор мог смениться после гидрации.
  const selectedQuantities = Object.fromEntries(
    selected.ticketTypes.map((t) => [t.id, quantities[t.id] ?? 0]),
  )
  const categoryQuote = quoteOrder(selected.ticketTypes, selectedQuantities)
  const ticketCount = Object.values(selectedQuantities).reduce((sum, q) => sum + q, 0)
  const seatQuote = seating
    ? quoteSeats(seating.plan, seating.pricesKopecks, new Set(seating.unavailableSeatIds), seatIds)
    : null

  const order = seating
    ? seatQuote?.ok
      ? { count: seatQuote.quote.ticketCount, total: seatQuote.quote.totalKopecks, ok: true }
      : { count: 0, total: 0, ok: false }
    : categoryQuote.ok
      ? {
          count: categoryQuote.quote.ticketCount,
          total: categoryQuote.quote.totalKopecks,
          ok: true,
        }
      : { count: 0, total: 0, ok: false }
  // Сервисный сбор (если театр его взимает) — в сумме сразу, до оформления (ЗоЗПП ст. 10).
  const fee = order.ok ? serviceFee(selected.serviceFeeKopecks, order.count) : 0
  const feeNote = serviceFeeNote(selected.serviceFeeKopecks)

  // Страница оформления получает только выбор; цены и занятость она пересчитывает сама.
  const checkoutHref = `/checkout/${selected.id}?${selectionToSearch(
    seating ? { kind: 'seats', seatIds } : { kind: 'tickets', quantities: selectedQuantities },
  )}`

  const select = (performance: SalePerformance) => {
    if (performance.id === selected.id) return
    setSelectedId(performance.id)
    setQuantities(initialQuantities(performance.ticketTypes))
    setSeatIds([])
  }

  /** Потолок для категории: остаток мест и общий лимит заказа (с учётом других категорий). */
  const maxFor = (type: TicketType) => {
    const current = quantities[type.id] ?? 0
    const room = MAX_TICKETS_PER_ORDER - ticketCount + current
    return Math.max(0, Math.min(remainingOf(type), MAX_TICKETS_PER_ORDER, room))
  }

  const setQuantity = (type: TicketType, value: number) => {
    // Пустое поле (NaN) — ноль; значение зажато в допустимые границы.
    const next = Number.isFinite(value) ? Math.max(0, Math.min(maxFor(type), Math.trunc(value))) : 0
    setQuantities((prev) => ({ ...prev, [type.id]: next }))
  }

  const toggleSeat = (seatId: string) => {
    setSeatIds((prev) =>
      prev.includes(seatId) ? prev.filter((id) => id !== seatId) : [...prev, seatId],
    )
  }

  const ticketsWord = (n: number) => plural(n, 'билет', 'билета', 'билетов')

  const orderBar = (
    <div className={`${styles.orderBar} on-dark`} role="status">
      <p className={styles.orderBarText}>
        {order.ok ? (
          <>
            <span className={styles.orderBarCount}>
              {order.count} {ticketsWord(order.count)}
            </span>
            <span className={styles.orderBarTotal}>{formatRub(order.total + fee)}</span>
            {fee > 0 && (
              <span className={styles.orderBarCount}>
                в том числе сервисный сбор {formatRub(fee)}
              </span>
            )}
          </>
        ) : (
          <span className={styles.orderBarEmpty}>
            {seating ? 'Выберите места на схеме' : 'Выберите билеты'}
          </span>
        )}
      </p>
      {order.ok ? (
        <ButtonLink href={checkoutHref}>Оформить заказ</ButtonLink>
      ) : (
        <Button isDisabled className={styles.orderBarButton}>
          Оформить заказ
        </Button>
      )}
    </div>
  )

  const closedNotice = (
    <div className={cardClass(styles.card)}>
      <p className={styles.cardTitle}>Продажа на сайте пока не открыта</p>
      {telegramButton}
      <p className={styles.note}>
        {seating
          ? 'Схема зала готова, цены категорий театр ещё не утвердил. '
          : 'Театр ещё не открыл продажу этого показа на новом сайте. '}
        Билет без комиссии забронируют в Telegram театра ({ticketsTelegram.handle}).
      </p>
    </div>
  )

  // Покупка в карточке показа: виджет — одна кнопка, отменённый показ — объяснение.
  const inlineAction = selected.cancelled ? (
    // Обмена на другую дату театр пока не предлагает — если решит, кнопка появится здесь.
    <div className={styles.actionText} role="status">
      <p className={styles.actionTitle}>Показ отменён</p>
      <p className={styles.note}>Причина: {selected.cancelled.reason}</p>
      {selected.cancelled.note && <p className={styles.note}>{selected.cancelled.note}</p>}
      <p className={styles.note}>
        Если вы купили билеты на этот показ, театр вернёт 100 % их стоимости вместе с сервисным
        сбором — делать ничего не нужно, письмо с суммой придёт на почту заказа. Потраченные бонусы
        вернутся на бонусный счёт. Выберите другую дату выше.
      </p>
    </div>
  ) : !selected.widgetUrl ? null : selected.availability?.level === 'none' ? (
    // Билетная система виджета сообщила: свободных нет — окно продажи не открываем.
    <div className={styles.actionText}>
      <p className={styles.actionTitle}>Все билеты проданы</p>
      <p className={styles.note}>Выберите другую дату выше.</p>
    </div>
  ) : selected.salesOpen ? (
    <>
      <div className={styles.actionButton}>
        <WidgetDialog url={selected.widgetUrl} title={selected.show.title} />
      </div>
      <div className={styles.actionText}>
        <p className={styles.note}>
          Места и оплата — в окне продажи билетов. Без комиссии — в Telegram театра:{' '}
          <a href={ticketsTelegram.href} target="_blank" rel="noopener noreferrer">
            {ticketsTelegram.handle}
          </a>
          .
        </p>
      </div>
    </>
  ) : (
    <>
      <div className={styles.actionButton}>{telegramButton}</div>
      <div className={styles.actionText}>
        <p className={styles.actionTitle}>Продажа пока не открыта</p>
        <p className={styles.note}>
          Онлайн-продажа появится позже, а забронировать билет можно уже сейчас — в Telegram театра.
        </p>
      </div>
    </>
  )

  return (
    <>
      <div className={styles.sectionHead}>
        <div>
          <h2 className={styles.title}>Когда пойдёте?</h2>
        </div>
        <p className={styles.hint}>
          {days.length > 1
            ? `${days.length} ${plural(days.length, 'дата', 'даты', 'дат')} впереди`
            : 'Один показ'}
        </p>
      </div>

      <ul className={styles.strip} aria-label="Даты показов">
        {days.map((day) => {
          const first = day.items[0]!
          const d = formatPerformanceDate(first.startsAt)
          const isSelected = day.key === selectedDay?.key
          return (
            <li key={day.key}>
              <button
                type="button"
                className={styles.day}
                aria-pressed={isSelected}
                onClick={() => select(first)}
              >
                <span className={styles.dayNum}>
                  {d.day} <span className={styles.dayMonth}>{d.month}</span>
                </span>
                <span className={styles.weekday}>{d.weekday}</span>
                <span className={styles.times}>
                  {day.items.map((p) => (
                    <span key={p.id} className={styles.timePill}>
                      {formatPerformanceDate(p.startsAt).time}
                    </span>
                  ))}
                </span>
                <span className={styles.status}>
                  <AvailabilityIndicator
                    availability={dayAvailability(day.items)}
                    salesOpen={day.items.some((p) => p.salesOpen)}
                    tone={isSelected ? 'dark' : 'light'}
                    cancelled={day.items.every((p) => p.cancelled !== null)}
                  />
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {/* Выбранный показ: зоны «Дата · Время · Площадка · Билеты», как факты в шапке; у показа
          с продажей через виджет (и у отменённого) здесь же, нижней строкой, — покупка. */}
      <div className={cardClass(styles.sessionCard)}>
        <dl className={styles.session} aria-label="Выбранный показ">
          <div className={styles.zone}>
            <dt className={styles.zoneLabel}>Дата</dt>
            <dd>
              <span className={styles.zoneValue}>{date.longDate}</span>
              <span className={styles.zoneNote}>
                {new Intl.DateTimeFormat('ru-RU', {
                  weekday: 'long',
                  timeZone: 'Asia/Yekaterinburg',
                }).format(new Date(selected.startsAt))}
              </span>
            </dd>
          </div>
          <div className={styles.zone}>
            <dt className={styles.zoneLabel}>Время начала</dt>
            {/* Кнопки — на случай нескольких сеансов в день. */}
            <dd className={styles.sessionTimes} role="group" aria-label="Время начала">
              {(selectedDay?.items ?? [selected]).map((p) => (
                <ToggleButton
                  key={p.id}
                  className={styles.timeButton}
                  isSelected={p.id === selected.id}
                  onChange={(on) => on && select(p)}
                >
                  {formatPerformanceDate(p.startsAt).time}
                </ToggleButton>
              ))}
            </dd>
          </div>
          <div className={styles.zone}>
            <dt className={styles.zoneLabel}>Площадка</dt>
            <dd>
              <span className={styles.zoneValue}>{selected.venue.title}</span>
              <span className={styles.zoneNote}>
                <VenueTag kind={selected.venue.kind} /> {selected.venue.address}
              </span>
            </dd>
          </div>
          <div className={styles.zone}>
            <dt className={styles.zoneLabel}>Билеты</dt>
            <dd>
              <AvailabilityIndicator
                availability={selected.availability}
                salesOpen={selected.salesOpen}
                cancelled={selected.cancelled !== null}
              />
            </dd>
          </div>
        </dl>
        {inlineAction && <div className={styles.sessionAction}>{inlineAction}</div>}
      </div>

      {!inlineAction && (
        <div className={`${styles.sectionHead} ${styles.second}`}>
          <div>
            <h2 className={styles.title}>
              {selected.cancelled || selected.widgetUrl
                ? 'Билеты'
                : seating
                  ? seatPricesSet
                    ? 'Выберите места'
                    : 'Схема зала'
                  : 'Сколько билетов?'}
            </h2>
          </div>
          <p className={styles.hint}>
            {selected.cancelled
              ? 'Показ отменён театром'
              : selected.widgetUrl
                ? selected.availability?.level === 'none'
                  ? 'Все билеты проданы'
                  : 'Места и оплата — в окне продажи билетов'
                : selected.zonePlan
                  ? `${selected.zonePlan.title} · выберите зону`
                  : !seating
                    ? 'Места по категориям, без схемы зала'
                    : seatPricesSet
                      ? `${seating.plan.title} · нажмите на место на схеме`
                      : seating.plan.title}
          </p>
        </div>
      )}

      {inlineAction ? null : seating ? (
        <div className={styles.stack}>
          <div className={cardClass(styles.card)}>
            <SeatMap
              seating={seating}
              selectedIds={seatIds}
              interactive={seatPricesSet}
              maxSeats={MAX_TICKETS_PER_ORDER}
              onToggle={toggleSeat}
            />
            {seatPricesSet && feeNote && (
              <p className={styles.note}>Цены мест без сервисного сбора: {feeNote}.</p>
            )}
          </div>
          {seatPricesSet ? orderBar : closedNotice}
        </div>
      ) : selected.availability?.level === 'none' ? (
        <div className={cardClass(styles.card)}>
          <p className={styles.cardTitle}>Билетов нет</p>
          <p className={styles.note}>
            На этот показ все билеты проданы. Выберите другую дату выше.
          </p>
        </div>
      ) : selected.salesOpen ? (
        <div className={styles.stack}>
          {selected.zonePlan && (
            <div className={cardClass(styles.card)}>
              <ZoneMap
                plan={selected.zonePlan}
                ticketTypes={selected.ticketTypes}
                quantities={quantities}
                canAdd={(type) => maxFor(type) > (quantities[type.id] ?? 0)}
                onPick={(type) => setQuantity(type, (quantities[type.id] ?? 0) + 1)}
              />
            </div>
          )}
          <fieldset className={cardClass(styles.card)}>
            <legend className={styles.cardTitle}>Категории</legend>
            <ul className={styles.types}>
              {selected.ticketTypes.map((type) => {
                const qty = quantities[type.id] ?? 0
                const labelId = `${ids}-${type.id}`
                return (
                  <li key={type.id} className={styles.type}>
                    <div>
                      <p id={labelId} className={styles.typeTitle}>
                        {type.title}
                      </p>
                      <p className={styles.price}>
                        {formatRub(type.priceKopecks)}
                        {type.placeholder && (
                          <span className={styles.placeholder}> · предварительная цена</span>
                        )}
                      </p>
                      {type.promo && <p className={styles.placeholder}>{PROMO_REFUND_NOTE}</p>}
                    </div>
                    <NumberField
                      aria-labelledby={labelId}
                      value={qty}
                      minValue={0}
                      maxValue={maxFor(type)}
                      onChange={(value) => setQuantity(type, value)}
                      formatOptions={{ maximumFractionDigits: 0 }}
                      className={styles.stepper}
                    >
                      <NumberField.Group>
                        <NumberField.DecrementButton aria-label={`Убрать билет: ${type.title}`} />
                        <NumberField.Input className={styles.stepperInput} />
                        <NumberField.IncrementButton aria-label={`Добавить билет: ${type.title}`} />
                      </NumberField.Group>
                    </NumberField>
                  </li>
                )
              })}
            </ul>
            {feeNote && <p className={styles.note}>Цены без сервисного сбора: {feeNote}.</p>}
            <p className={styles.note}>
              Не больше {MAX_TICKETS_PER_ORDER} билетов в одном заказе. Электронные билеты придут на
              почту.
            </p>
          </fieldset>
          {orderBar}
        </div>
      ) : (
        closedNotice
      )}
    </>
  )
}
