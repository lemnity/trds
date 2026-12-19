'use client'

import { Button, useConfig, useDocumentInfo } from '@payloadcms/ui'
import { useCallback, useEffect, useState } from 'react'

import { formatRub } from '@/lib/money'

import { useAdminDialog } from '../AdminDialog'
import styles from './cancellationPanel.module.css'

/**
 * «Отмена показа» в карточке показа: кнопка «Отменить показ и вернуть деньги всем» (только
 * администратор театра) с подтверждением — число заказов и сумма, — затем прогресс массового
 * возврата: сколько возвращено, у кого ошибка, кому ушло письмо. Деньги двигает worker, не эта
 * страница; все проверки — на сервере (/api/cms/performances/:id/cancellation…).
 *
 * Обмена на другой показ нет — театр ещё не решил, предлагает ли его.
 */

type OrderStatus = 'PENDING' | 'REFUNDING' | 'DONE' | 'SKIPPED' | 'ERROR' | 'REVIEW'

type Preview = {
  orders: number
  tickets: number
  cashKopecks: number
  bonusKopecks: number
  certificateKopecks: number
  feeKopecks: number
  inProgressTickets: number
  unrefundable: { orderNumber: string; orderStatus: string }[]
}

type Progress = {
  status: 'RUNNING' | 'DONE'
  reason: string
  publicNote: string | null
  requestedBy: string
  createdAt: string
  finishedAt: string | null
  totals: Record<OrderStatus, number> & {
    orders: number
    cashKopecks: number
    bonusKopecks: number
    certificateKopecks: number
  }
  orders: {
    orderNumber: string
    status: OrderStatus
    cashKopecks: number
    bonusKopecks: number
    certificateKopecks: number
    feeKopecks: number
    attempts: number
    lastError: string | null
    notified: boolean
  }[]
}

type State = {
  performance: { started: boolean; cancelled: boolean; title: string | null }
  preview: Preview
  progress: Progress | null
  canCancel: boolean
}

const STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING: 'В очереди',
  REFUNDING: 'Ждём банк',
  DONE: 'Возвращено',
  SKIPPED: 'Уже возвращено раньше',
  ERROR: 'Ошибка',
  REVIEW: 'Ручной разбор («Возвраты»)',
}

const ERROR_LABEL: Record<string, string> = {
  PAYMENT_UNAVAILABLE: 'банк не подключён или платёж заказа неизвестен — верните через кассу',
  NOT_REFUNDABLE: 'заказ не в оплаченном статусе (на проверке) — решите в «Возвраты»',
  REFUND_FAILED: 'банк отклонил возврат — нажмите «Повторить» или верните вручную',
  MANUAL_REVIEW: 'банк не ответил — возврат на ручном разборе в «Возвраты»',
  IN_PROGRESS: 'по билетам идёт возврат зрителя — ждём его итог',
  IDEMPOTENCY_CONFLICT: 'конфликт ключа возврата — нажмите «Повторить»',
}

const API_ERRORS: Record<string, string> = {
  reason_required: 'Укажите причину (от 3 до 300 символов).',
  invalid: 'Проверьте причину и текст для зрителей.',
  already_started: 'Показ уже начался — отменить нельзя.',
  forbidden: 'Отменять показ может только администратор театра.',
  mfa_required: 'Подтвердите вход вторым фактором.',
  unauthorized: 'Сессия истекла — войдите снова.',
  not_found: 'Показ не найден. Сохраните его и обновите страницу.',
}

const REFRESH_MS = 10_000

const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('ru-RU', { timeZone: 'Asia/Yekaterinburg' }) : '—'

export function CancellationPanel() {
  const { id } = useDocumentInfo()
  const { config } = useConfig()
  const base = id
    ? `${config.serverURL}${config.routes.api}/cms/performances/${encodeURIComponent(String(id))}`
    : null
  const dialog = useAdminDialog()

  const [state, setState] = useState<State | null>(null)
  const [hidden, setHidden] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [publicNote, setPublicNote] = useState('')

  const call = useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await fetch(`${base}${path}`, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        ...init,
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      return { ok: res.ok, status: res.status, data }
    },
    [base],
  )

  const load = useCallback(async () => {
    if (!base) return
    const r = await call('/cancellation')
    // Редактору раздел не нужен: прав нет — панели нет.
    if (r.status === 401 || r.status === 403) return setHidden(true)
    if (!r.ok) return setError(API_ERRORS[String(r.data.error)] ?? 'Не удалось загрузить.')
    setError(null)
    setState(r.data as unknown as State)
  }, [base, call])

  useEffect(() => {
    let alive = true
    void call('/cancellation').then((r) => {
      if (!alive || !base) return
      if (r.status === 401 || r.status === 403) setHidden(true)
      else if (!r.ok) setError(API_ERRORS[String(r.data.error)] ?? 'Не удалось загрузить.')
      else setState(r.data as unknown as State)
    })
    return () => {
      alive = false
    }
  }, [base, call])

  // Пока возврат идёт — обновлять прогресс.
  const running = state?.progress?.status === 'RUNNING'
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => void load(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [running, load])

  if (!base || hidden) return null

  const submit = async () => {
    if (!state) return
    setError(null)
    setNotice(null)
    const p = state.preview
    const ok = await dialog.confirm({
      title: 'Отменить показ и вернуть деньги всем?',
      danger: true,
      confirmLabel: 'Отменить показ',
      body: (
        <>
          <p style={{ margin: '0 0 0.5rem' }}>
            Показ снимется с продажи и на сайте будет помечен «Отменён». Зрителям вернётся 100 %
            стоимости билетов и сервисный сбор, каждому придёт письмо. Действие необратимо.
          </p>
          <p style={{ margin: 0 }}>
            <b>
              {p.orders} заказ(ов), {p.tickets} билет(ов): {formatRub(p.cashKopecks)} на карты
            </b>
            {p.feeKopecks > 0 && ` (в т. ч. сбор ${formatRub(p.feeKopecks)})`}
            {p.bonusKopecks > 0 && `, ${formatRub(p.bonusKopecks)} — на бонусные счета`}
            {p.certificateKopecks > 0 &&
              `, ${formatRub(p.certificateKopecks)} — на подарочные сертификаты`}
            .
          </p>
          {p.unrefundable.length > 0 && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Не вернутся автоматически ({p.unrefundable.length}):{' '}
              {p.unrefundable.map((o) => o.orderNumber).join(', ')} — заказы на проверке, решите в
              «Возвраты».
            </p>
          )}
        </>
      ),
    })
    if (!ok) return
    setBusy(true)
    try {
      const r = await call('/cancel', {
        method: 'POST',
        body: JSON.stringify({
          reason,
          publicNote,
          expectedOrders: p.orders,
          expectedCashKopecks: p.cashKopecks,
        }),
      })
      if (r.status === 409 && r.data.error === 'preview_changed') {
        setState({ ...state, preview: r.data.preview as Preview })
        setNotice(
          'Пока вы подтверждали, состав заказов изменился. Проверьте цифры и подтвердите снова.',
        )
        return
      }
      if (!r.ok) {
        setError(API_ERRORS[String(r.data.error)] ?? 'Не удалось отменить показ.')
        return
      }
      setOpen(false)
      setNotice('Показ отменён. Возвраты идут в фоне — прогресс ниже обновляется сам.')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const retry = async () => {
    setBusy(true)
    setError(null)
    try {
      const r = await call('/cancellation/retry', { method: 'POST', body: '{}' })
      if (!r.ok) setError(API_ERRORS[String(r.data.error)] ?? 'Не удалось повторить.')
      else setNotice(`Снова в очереди: ${String(r.data.retried)}.`)
      await load()
    } finally {
      setBusy(false)
    }
  }

  const progress = state?.progress ?? null
  const canStart = state && state.canCancel && !progress && !state.performance.started && !!id

  return (
    <section className={styles.root} aria-labelledby="cancellation-title">
      <h3 id="cancellation-title" className={styles.title}>
        Отмена показа
      </h3>
      {error && <p className={styles.error}>{error}</p>}
      {notice && <p className={styles.notice}>{notice}</p>}
      {!state && !error && <p className={styles.muted}>Загружаем…</p>}

      {state && !progress && (
        <p className={styles.muted}>
          Продано: {state.preview.orders} заказ(ов), {state.preview.tickets} билет(ов) на{' '}
          {formatRub(state.preview.cashKopecks)} (с сервисным сбором).
          {state.preview.inProgressTickets > 0 &&
            ` По ${state.preview.inProgressTickets} билет(ам) уже идёт возврат.`}
        </p>
      )}

      {canStart && !open && (
        <div>
          <Button type="button" buttonStyle="error" onClick={() => setOpen(true)}>
            Отменить показ и вернуть деньги всем
          </Button>
        </div>
      )}

      {canStart && open && (
        <div className={styles.form}>
          <label className={styles.field}>
            Причина отмены (увидят зрители на сайте и в письме)
            <input
              className={styles.input}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              placeholder="Например: болезнь исполнителя главной роли"
            />
          </label>
          <label className={styles.field}>
            Текст для зрителей (необязательно)
            <textarea
              className={styles.input}
              value={publicNote}
              onChange={(e) => setPublicNote(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Приносим извинения… Деньги вернутся автоматически."
            />
          </label>
          {/* Обмен на другой показ театр ещё не выбрал — здесь только возврат. */}
          <p className={styles.muted}>
            Вернётся 100 % стоимости билетов и сервисный сбор по каждому оплаченному заказу;
            потраченные бонусы и сертификаты — на бонусный счёт.
          </p>
          <div className={styles.actions}>
            <Button type="button" buttonStyle="secondary" onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button
              type="button"
              buttonStyle="error"
              disabled={busy || reason.trim().length < 3}
              onClick={() => void submit()}
            >
              Продолжить
            </Button>
          </div>
        </div>
      )}

      {progress && (
        <>
          <p className={progress.status === 'DONE' ? styles.done : styles.running}>
            {progress.status === 'DONE'
              ? `Возврат завершён ${time(progress.finishedAt)}.`
              : 'Возврат идёт…'}{' '}
            Показ отменён {time(progress.createdAt)} ({progress.requestedBy}). Причина:{' '}
            {progress.reason}
          </p>
          <p className={styles.muted}>
            Заказов: {progress.totals.orders} · возвращено: {progress.totals.DONE} · ждём банк:{' '}
            {progress.totals.REFUNDING} · в очереди: {progress.totals.PENDING} · уже возвращено
            раньше: {progress.totals.SKIPPED} · ошибки: {progress.totals.ERROR} · ручной разбор:{' '}
            {progress.totals.REVIEW}. Сумма: {formatRub(progress.totals.cashKopecks)} на карты
            {progress.totals.bonusKopecks > 0 &&
              `, ${formatRub(progress.totals.bonusKopecks)} бонусами`}
            {progress.totals.certificateKopecks > 0 &&
              `, ${formatRub(progress.totals.certificateKopecks)} на сертификаты`}
            .
          </p>
          {progress.orders.length > 0 && (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Заказ</th>
                  <th>Статус</th>
                  <th>На карту</th>
                  <th>Бонусы</th>
                  <th>Сертификат</th>
                  <th>Письмо</th>
                </tr>
              </thead>
              <tbody>
                {progress.orders.map((o) => (
                  <tr key={o.orderNumber} data-status={o.status}>
                    <td>{o.orderNumber}</td>
                    <td>
                      {STATUS_LABEL[o.status]}
                      {o.lastError && o.status !== 'DONE' && o.status !== 'SKIPPED' && (
                        <span className={styles.reason}>
                          {ERROR_LABEL[o.lastError] ?? o.lastError}
                          {o.attempts > 0 && ` (попыток: ${o.attempts})`}
                        </span>
                      )}
                    </td>
                    <td>{o.cashKopecks ? formatRub(o.cashKopecks) : '—'}</td>
                    <td>{o.bonusKopecks ? formatRub(o.bonusKopecks) : '—'}</td>
                    <td>{o.certificateKopecks ? formatRub(o.certificateKopecks) : '—'}</td>
                    <td>{o.notified ? 'Отправлено' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {state?.canCancel && progress.totals.ERROR > 0 && (
            <div>
              <Button type="button" buttonStyle="secondary" disabled={busy} onClick={retry}>
                Повторить заказы с ошибкой
              </Button>
            </div>
          )}
        </>
      )}
      {dialog.element}
    </section>
  )
}
