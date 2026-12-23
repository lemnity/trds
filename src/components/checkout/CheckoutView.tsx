'use client'

import {
  Button,
  Checkbox,
  FieldError,
  Input,
  Label,
  Radio,
  RadioGroup,
  TextField,
} from '@heroui/react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'

import {
  loginHrefFor,
  parseBonusRubles,
  parseContact,
  quoteOrder,
  selectionFromSearch,
  serviceFee,
  type ContactErrors,
  type PaymentMethod,
} from '@/modules/checkout'
import { quoteSeats } from '@/modules/seating'
import { formatRub } from '@/lib/money'
import { applyPayment } from '@/modules/loyalty'
import { ticketsTelegram } from '@/modules/content'
import type { SalePerformance } from '@/modules/shows'

import { IS_STATIC_PREVIEW } from '../auth/session'
import { useTypedBeforeHydration } from '../forms/useTypedBeforeHydration'
import { InlineNotice } from '../ui/InlineNotice'
import styles from './Checkout.module.css'
import { CheckoutBonus, CheckoutCertificate, useBonusAccount } from './CheckoutBonus'
import { CheckoutSummary, type OrderLine } from './CheckoutSummary'
import { newCheckoutKey, submitCheckout, type CheckoutAmounts } from './checkout-api'

type Props = {
  performance: SalePerformance
  backHref: string
}

const noopSubscribe = () => () => {}

const SECTION_LABELS = { left: 'левая сторона', center: 'центр', right: 'правая сторона' } as const

const icon = (path: string) => (
  <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
    <path
      d={path}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

/**
 * Способы оплаты (референс заказчика). Банк не выбран (T-001) — поэтому без логотипов платёжных
 * систем и без обещаний в подписях. «В кассе театра» убрано: бронь с оплатой в кассе не подключена.
 */
const PAYMENT_OPTIONS: Record<PaymentMethod, { title: string; caption: string; icon: ReactNode }> =
  {
    card: {
      title: 'Банковская карта',
      caption: 'Оплата картой на сайте',
      icon: icon('M3 6.5h18v11H3zM3 10h18M6.5 14.5h4'),
    },
    sbp: {
      title: 'СБП',
      caption: 'Через приложение вашего банка',
      icon: icon('M7.5 3h9v18h-9zM11 18h2M10 6.5h4'),
    },
  }

type Order = { lines: OrderLine[]; count: number; total: number; seats: boolean }

/** Что видит зритель после нажатия «Оплатить». */
type Submission =
  | { state: 'idle' }
  | { state: 'sending' }
  /** Оплата на сайте не подключена (сервер ответил так или это превью без сервера). */
  | { state: 'unavailable' }
  | { state: 'error'; message: string }
  /** Сервер насчитал другую сумму: показываем его цифры, заказ не создан, деньги не списаны. */
  | { state: 'changed'; message: string; amounts: CheckoutAmounts }

/**
 * Оформление: выбор приходит из адреса, но суммы и доступность пересчитываются заново
 * по данным показа — параметрам ссылки не доверяем (docs/rules.md §3).
 */
export function CheckoutView({ performance, backHref }: Props) {
  const params = useSearchParams()
  const pathname = usePathname()
  const emailRef = useRef<HTMLInputElement>(null)
  const consentRef = useRef<HTMLDivElement>(null)
  const rulesRef = useRef<HTMLDivElement>(null)
  const [email, setEmail] = useState('')
  const [payment, setPayment] = useState<PaymentMethod>('card')
  const [rulesAccepted, setRulesAccepted] = useState(false)
  const [consent, setConsent] = useState(false)
  const [errors, setErrors] = useState<ContactErrors>({})
  const [submission, setSubmission] = useState<Submission>({ state: 'idle' })
  // Суммы сервера после `amount_changed` — для того же выбора и тех же пожеланий по сертификату
  // и бонусам. Пока выбор не менялся, форма показывает их и с ними же отправляет заказ.
  const [serverAmounts, setServerAmounts] = useState<{
    key: string
    amounts: CheckoutAmounts
  } | null>(null)
  // Ключ попытки живёт, пока не изменился заказ: повтор после сбоя — тот же заказ и платёж.
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null)
  const bonusAccount = useBonusAccount()
  const [bonusText, setBonusText] = useState('')
  // Сертификат — по умолчанию да: это уже оплаченные зрителем деньги.
  const [useCertificate, setUseCertificate] = useState(true)
  // Введённое до гидратации (медленная сеть, автозаполнение) — в состояние, иначе сотрётся.
  const formRef = useRef<HTMLFormElement>(null)
  useTypedBeforeHydration(formRef, {
    text: { email: setEmail },
    radio: { payment: (value) => setPayment(value as PaymentMethod) },
    checked: { rules: setRulesAccepted, consent: setConsent },
  })
  const started = useSyncExternalStore(
    noopSubscribe,
    () => Date.parse(performance.startsAt) <= Date.now(),
    () => false,
  )

  const selection = selectionFromSearch(params)

  let order: Order | null = null
  if (selection?.kind === 'tickets' && !performance.seating) {
    const quote = quoteOrder(performance.ticketTypes, selection.quantities)
    if (quote.ok)
      order = {
        lines: quote.quote.lines.map((l) => ({
          key: l.ticketTypeId,
          title: `${l.title} × ${l.quantity}`,
          totalKopecks: l.totalKopecks,
          promo: performance.ticketTypes.some((t) => t.id === l.ticketTypeId && t.promo === true),
        })),
        count: quote.quote.ticketCount,
        total: quote.quote.totalKopecks,
        seats: false,
      }
  }
  if (selection?.kind === 'seats' && performance.seating) {
    const { plan, pricesKopecks, unavailableSeatIds } = performance.seating
    const categoryTitle = new Map(plan.categories.map((c) => [c.id, c.title]))
    const quote = quoteSeats(plan, pricesKopecks, new Set(unavailableSeatIds), selection.seatIds)
    if (quote.ok)
      order = {
        lines: quote.quote.seats.map((s) => ({
          key: s.id,
          title: `${categoryTitle.get(s.categoryId)} · ${SECTION_LABELS[s.section]}, р.${s.row} м.${s.number}`,
          totalKopecks: s.priceKopecks,
        })),
        count: quote.quote.ticketCount,
        total: quote.quote.totalKopecks,
        seats: true,
      }
  }

  if (started) {
    return (
      <InlineNotice tone="info" title="Показ уже начался">
        <p>
          Продажа на этот показ закрыта. <Link href="/afisha">Выберите другую дату в афише</Link>.
        </p>
      </InlineNotice>
    )
  }

  if (!order) {
    return (
      <InlineNotice tone="warning" title="Не удалось восстановить выбор">
        <p>
          Ссылка неполная, или выбранные места уже недоступны.{' '}
          <Link href={backHref}>Вернуться к выбору билетов</Link>.
        </p>
      </InlineNotice>
    )
  }

  // Сбор за билет — из настроек театра в данных показа; сервер при оформлении считает так же.
  const fee = serviceFee(performance.serviceFeeKopecks, order.count)
  // Суммы — только из applyPayment: сначала сертификат (до 100% билетов), потом бонусы (правило
  // 30%), остальное — деньгами. Введённое зрителем — лишь пожелание; на сервер уйдут желаемые
  // суммы, сервер пересчитает всё по балансам из базы.
  const bonusInput = parseBonusRubles(bonusText)
  const requestedBonus = bonusInput.ok ? bonusInput.kopecks : 0
  const ready = bonusAccount.status === 'ready' ? bonusAccount : null
  const split = applyPayment({
    ticketsKopecks: order.total,
    feeKopecks: fee,
    certificateBalanceKopecks: ready?.certificateBalanceKopecks ?? 0,
    requestedCertificateKopecks: useCertificate ? order.total : 0,
    bonusBalanceKopecks: ready?.balanceKopecks ?? 0,
    requestedBonusKopecks: requestedBonus,
  })
  const bonus = {
    ...split.bonus,
    cashKopecks: split.cashKopecks,
    accrualKopecks: split.accrualKopecks,
  }
  const signedIn = bonusAccount.status !== 'guest'
  const amountKey = JSON.stringify({
    performanceId: performance.id,
    selection,
    bonusKopecks: bonus.spentKopecks,
    certificateKopecks: split.certificate.spentKopecks,
  })
  // Подтверждённые сервером суммы важнее местного расчёта (данные показа или балансы устарели).
  const server = serverAmounts?.key === amountKey ? serverAmounts.amounts : null
  const shown = {
    feeKopecks: server?.feeKopecks ?? fee,
    certificateKopecks: server?.certificateKopecks ?? split.certificate.spentKopecks,
    bonusKopecks: server?.bonusKopecks ?? bonus.spentKopecks,
    cashKopecks: server?.cashKopecks ?? bonus.cashKopecks,
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const contact = parseContact({ email, payment, rulesAccepted, consent })
    const nextErrors = contact.ok ? {} : contact.errors
    setErrors(nextErrors)
    // Фокус — на первое поле с ошибкой, в порядке формы.
    if (nextErrors.email) return emailRef.current?.focus()
    if (nextErrors.rulesAccepted) return rulesRef.current?.querySelector('input')?.focus()
    if (nextErrors.consent) return consentRef.current?.querySelector('input')?.focus()
    if (!contact.ok || !selection || submission.state === 'sending') return
    // Превью без сервера: ничего не бронируем и не показываем «оплачено» (docs/rules.md §7, §9).
    if (IS_STATIC_PREVIEW) {
      setSubmission({ state: 'unavailable' })
      return
    }
    // В запрос — только выбор, контакты и желаемое списание; суммы сервер считает сам.
    const request = {
      performanceId: performance.id,
      selection,
      contact: { ...contact.contact, consent: true as const, rulesAccepted: true as const },
      bonusKopecks: bonus.spentKopecks,
      certificateKopecks: split.certificate.spentKopecks,
      // Сумма, которую зритель видит на кнопке: сервер не спишет другую.
      expectedCashKopecks: shown.cashKopecks,
    }
    const fingerprint = JSON.stringify(request)
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = { fingerprint, key: newCheckoutKey() }
    setSubmission({ state: 'sending' })
    void submitCheckout({ ...request, idempotencyKey: attempt.current.key }).then((outcome) => {
      if (outcome.kind === 'redirect') {
        // Страница банка (или результата). Факт оплаты сайт узнает от банка, не из адреса.
        window.location.assign(outcome.url)
        return
      }
      if (outcome.kind === 'unavailable') return setSubmission({ state: 'unavailable' })
      if (outcome.kind === 'amount_changed') {
        // Заказ не создан. Показываем суммы сервера; следующее «Оплатить» — с ними.
        attempt.current = null
        setServerAmounts({ key: amountKey, amounts: outcome.amounts })
        setSubmission({ state: 'changed', message: outcome.message, amounts: outcome.amounts })
        return
      }
      // Ошибка, требующая нового заказа (бронь истекла, места заняты), — новый ключ.
      if (outcome.kind === 'error') attempt.current = null
      setSubmission({ state: 'error', message: outcome.message })
    })
  }

  return (
    <div className={styles.layout}>
      <form
        ref={formRef}
        className={styles.form}
        onSubmit={submit}
        noValidate
        aria-label="Данные покупателя"
      >
        <TextField
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
          isRequired
          isInvalid={Boolean(errors.email)}
          validationBehavior="aria"
          className={styles.field}
        >
          <Label>Электронная почта</Label>
          <Input ref={emailRef} placeholder="you@theatre.ru" />
          <FieldError>{errors.email}</FieldError>
        </TextField>

        <RadioGroup
          name="payment"
          value={payment}
          onChange={(value) => setPayment(value as PaymentMethod)}
          orientation="horizontal"
          className={styles.payment}
        >
          <Label className={styles.paymentLegend}>Оплата</Label>
          <div className={styles.tiles}>
            {(Object.keys(PAYMENT_OPTIONS) as PaymentMethod[]).map((method) => {
              const option = PAYMENT_OPTIONS[method]
              return (
                <Radio key={method} value={method} className={styles.tile}>
                  {/* Вся плитка — область нажатия Radio (RadioButton react-aria). */}
                  <Radio.Content className={styles.tileBody}>
                    <span className={styles.tileIcon}>{option.icon}</span>
                    <Label className={styles.tileText}>
                      <span className={styles.tileTitle}>{option.title}</span>
                      <span className={styles.tileCaption}>{option.caption}</span>
                    </Label>
                    <Radio.Control className={styles.tileControl}>
                      <Radio.Indicator />
                    </Radio.Control>
                  </Radio.Content>
                </Radio>
              )
            })}
          </div>
        </RadioGroup>

        <CheckoutCertificate
          account={bonusAccount}
          certificate={split.certificate}
          isSelected={useCertificate}
          onChange={setUseCertificate}
        />

        <CheckoutBonus
          account={bonusAccount}
          loginHref={loginHrefFor(pathname, params.toString())}
          bonus={bonus}
          requestedKopecks={requestedBonus}
          value={bonusText}
          isInvalid={!bonusInput.ok}
          onChange={setBonusText}
        />

        <Checkbox
          ref={rulesRef}
          name="rules"
          isSelected={rulesAccepted}
          onChange={setRulesAccepted}
          isRequired
          isInvalid={Boolean(errors.rulesAccepted)}
          validationBehavior="aria"
          className={styles.check}
        >
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label>Согласен с правилами продажи и возврата билетов</Label>
          </Checkbox.Content>
          <FieldError>{errors.rulesAccepted}</FieldError>
        </Checkbox>
        {/* Согласие на ПД — отдельное от правил продажи (152-ФЗ), не объединяем. */}
        <Checkbox
          ref={consentRef}
          name="consent"
          isSelected={consent}
          onChange={setConsent}
          isRequired
          isInvalid={Boolean(errors.consent)}
          validationBehavior="aria"
          className={styles.check}
        >
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label>Согласен на обработку персональных данных для оформления билетов</Label>
          </Checkbox.Content>
          <FieldError>{errors.consent}</FieldError>
        </Checkbox>
        <p className={styles.note}>
          <Link href="/documents/terms" target="_blank" rel="noopener">
            Правила продажи
          </Link>
          {' · '}
          <Link href="/documents/refunds" target="_blank" rel="noopener">
            Возврат билетов
          </Link>
          {' · '}
          <Link href="/documents/personal-data" target="_blank" rel="noopener">
            Обработка персональных данных
          </Link>
        </p>

        <Button
          type="submit"
          fullWidth
          className={styles.pay}
          isPending={submission.state === 'sending'}
        >
          {submission.state === 'sending'
            ? 'Бронируем места…'
            : `Оплатить\u00a0 ${formatRub(shown.cashKopecks)}`}
        </Button>

        {/* Живой регион есть всегда — сообщения появляются внутри (WCAG 4.1.3). */}
        <div role="status">
          {submission.state === 'unavailable' && (
            <div className={styles.notice}>
              <p className={styles.noticeTitle}>Оплата на сайте ещё не подключена</p>
              <p>
                Мы подключаем банк театра. Места не забронированы, деньги не списаны. Билет без
                комиссии забронируют в Telegram театра:{' '}
                <a href={ticketsTelegram.href} target="_blank" rel="noopener noreferrer">
                  {ticketsTelegram.handle}
                </a>
                .
              </p>
            </div>
          )}
          {submission.state === 'changed' && (
            <div className={styles.notice}>
              <p className={styles.noticeTitle}>Сумма к оплате изменилась</p>
              <p>{submission.message}</p>
              <p>
                Билеты {formatRub(submission.amounts.ticketsKopecks)}
                {submission.amounts.feeKopecks > 0 &&
                  `, сервисный сбор ${formatRub(submission.amounts.feeKopecks)}`}
                {submission.amounts.certificateKopecks > 0 &&
                  `, сертификатом −${formatRub(submission.amounts.certificateKopecks)}`}
                {submission.amounts.bonusKopecks > 0 &&
                  `, бонусами −${formatRub(submission.amounts.bonusKopecks)}`}
                . К оплате: <strong>{formatRub(submission.amounts.cashKopecks)}</strong>.
              </p>
            </div>
          )}
          {submission.state === 'error' && (
            <div className={styles.notice}>
              <p className={styles.noticeTitle}>Заказ не оформлен</p>
              <p>{submission.message}</p>
            </div>
          )}
        </div>
      </form>

      <CheckoutSummary
        heading={order.seats ? 'Ваши места' : 'Ваши билеты'}
        lines={order.lines}
        ticketCount={order.count}
        feeKopecks={shown.feeKopecks}
        certificateKopecks={shown.certificateKopecks}
        bonusKopecks={shown.bonusKopecks}
        accrualKopecks={signedIn ? bonus.accrualKopecks : null}
        totalKopecks={shown.cashKopecks}
      />
    </div>
  )
}
