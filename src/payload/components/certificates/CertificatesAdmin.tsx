'use client'

import { Button } from '@payloadcms/ui'
import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react'

import { certificateSerial } from '@/modules/loyalty'
import { useAdminDialog } from '../AdminDialog'

/**
 * Сертификаты в админке (T-066): список, выпуск партии, аннулирование, возврат остатка деньгами
 * по заявлению владельца. Полные номера приходят только в ответе на выпуск и живут лишь в памяти
 * этой страницы: показываются один раз, их можно скачать CSV или распечатать. После «Готово» их
 * больше не увидеть — в базе только хеш.
 *
 * Возврат остатка: «Заявление получено» (кассир или администратор) блокирует сертификат; «Деньги
 * возвращены» и «Отменить заявление» — только администратор. Перевод денег делается вне сайта.
 */

type Status = 'issued' | 'activated' | 'expired' | 'annulled' | 'refund_requested' | 'refunded'

type Item = {
  serial: number
  last4: string
  amountKopecks: number
  status: Status
  validUntil: string | null
  remainingKopecks: number
  usableUntil: string | null
  detachedAt: string | null
  refundRequestedAt: string | null
  refundDueAt: string | null
  refundRequestNote: string | null
  refundRequestedBy: string | null
  cashRefundedAt: string | null
  cashRefundedBy: string | null
  cashRefundedKopecks: number
  activatedAt: string | null
  activatedByCustomer: string | null
  comment: string | null
  createdAt: string
}

type Page = { items: Item[]; total: number; page: number; pageSize: number }
/** `serial` — уже в виде «С-000123» (как в CSV командной строки). */
type Issued = {
  certificates: { serial: string; code: string }[]
  amountRub: number
  validUntil: string | null
}

const STATUS_LABEL: Record<Status, string> = {
  issued: 'Выпущен',
  activated: 'Активирован',
  expired: 'Срок истёк',
  annulled: 'Аннулирован',
  refund_requested: 'Заявление на возврат',
  refunded: 'Возвращён деньгами',
}

const ERRORS: Record<string, string> = {
  not_annullable: 'Аннулировать нельзя: сертификат уже активирован или аннулирован.',
  reason_required: 'Укажите причину.',
  forbidden: 'Нет прав на это действие.',
  mfa_required: 'Подтвердите вход вторым фактором.',
  unauthorized: 'Сессия истекла — войдите снова.',
  not_found: 'Сертификат не найден.',
  not_refundable: 'Возвращать нечего: сертификат аннулирован или остатка нет.',
  already_requested: 'Заявление по этому сертификату уже зарегистрировано.',
  no_request: 'Заявления по этому сертификату нет.',
  already_refunded: 'Деньги уже возвращены — заявление не отменить.',
  amount_changed: 'Остаток изменился — проверьте новую сумму и подтвердите снова.',
  invalid: 'Проверьте поля.',
}

/** Сегодня по Москве в формате поля даты (YYYY-MM-DD). */
const todayInMoscow = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' })
/** Совпадает с `CLAIM_MAX_AGE_DAYS` в `endpoints/certificates.ts` (сервер проверяет сам). */
const CLAIM_MAX_AGE_DAYS = 60
/** Самая ранняя дата заявления, которую примет сервер (подсказка для поля даты). */
const earliestClaimOn = () => {
  const [y, m, d] = todayInMoscow().split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! - CLAIM_MAX_AGE_DAYS)).toISOString().slice(0, 10)
}

/** Открытый порядковый номер, как в кабинете: С-000123. */
const serialLabel = (n: number) => certificateSerial(n)
const rub = (kopecks: number) => `${(kopecks / 100).toLocaleString('ru-RU')} ₽`
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' }) : '—'

const input: CSSProperties = {
  display: 'block',
  width: '100%',
  padding: '0.4rem 0.5rem',
  marginTop: 4,
}
const cell: CSSProperties = {
  padding: '6px 8px',
  borderBottom: '1px solid var(--theme-elevation-100)',
  textAlign: 'left',
}

type CertificatesAdminProps = {
  apiUrl: string
  /** Администратор: выпуск, аннулирование, решения по возврату остатка. */
  canManage: boolean
  /** Может зарегистрировать полученное заявление на возврат (администратор и кассир). */
  canRequestRefund: boolean
}

function CertificatesAdminView({
  apiUrl,
  canManage,
  canRequestRefund,
  dialog,
}: CertificatesAdminProps & { dialog: AdminDialog }) {
  const [filter, setFilter] = useState<Status | ''>('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Page | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [form, setForm] = useState({ amountRub: '', count: '1', validUntil: '', comment: '' })
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [issueError, setIssueError] = useState<string | null>(null)
  const [issuing, setIssuing] = useState(false)
  const [issued, setIssued] = useState<Issued | null>(null)

  const [annulling, setAnnulling] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [annulError, setAnnulError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Шаг 1 «Заявление получено»: какой сертификат и поля формы.
  const [claim, setClaim] = useState<Item | null>(null)
  const [claimForm, setClaimForm] = useState({ claimedOn: '', note: '' })
  const [claimError, setClaimError] = useState<string | null>(null)

  // Загрузчик возвращает результат, состояние ставят вызывающие: эффект — асинхронно, в .then.
  const fetchPage = useCallback(async (): Promise<{ page: Page } | { error: string }> => {
    try {
      const q = new URLSearchParams({ page: String(page), ...(filter && { status: filter }) })
      const res = await fetch(`${apiUrl}?${q}`, { credentials: 'include', cache: 'no-store' })
      const body = (await res.json().catch(() => ({}))) as Page & { error?: string }
      if (!res.ok)
        return { error: ERRORS[String(body.error)] ?? 'Не удалось загрузить сертификаты.' }
      return { page: body }
    } catch {
      return { error: 'Нет связи с сервером.' }
    }
  }, [apiUrl, page, filter])

  const apply = (r: { page: Page } | { error: string }) => {
    if ('page' in r) {
      setData(r.page)
      setLoadError(null)
    } else setLoadError(r.error)
  }

  const load = async () => apply(await fetchPage())

  useEffect(() => {
    let alive = true
    void fetchPage().then((r) => {
      if (alive) apply(r)
    })
    return () => {
      alive = false
    }
  }, [fetchPage])

  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${apiUrl}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return {
      ok: res.ok,
      body: (await res.json().catch(() => ({}))) as Record<string, unknown>,
    }
  }

  const issue = async (e: FormEvent) => {
    e.preventDefault()
    const count = Number(form.count)
    const amount = Number(form.amountRub)
    const ok = await dialog.confirm({
      title: 'Выпустить сертификаты?',
      body: (
        <p style={{ margin: 0 }}>
          {count} шт. номиналом {amount.toLocaleString('ru-RU')} ₽. Полные номера покажутся один раз
          — сохраните их сразу.
        </p>
      ),
      confirmLabel: 'Выпустить',
    })
    if (!ok) return
    setIssuing(true)
    setIssueError(null)
    setFieldErrors({})
    try {
      const { ok, body } = await post('/issue', {
        amountRub: form.amountRub,
        count: form.count,
        validUntil: form.validUntil,
        comment: form.comment,
      })
      if (!ok) {
        setFieldErrors((body.fields as Record<string, string>) ?? {})
        setIssueError(ERRORS[String(body.error)] ?? 'Не удалось выпустить. Проверьте поля.')
        return
      }
      setIssued(body as unknown as Issued)
      setForm({ amountRub: '', count: '1', validUntil: '', comment: '' })
      setPage(1)
      await load()
    } catch {
      setIssueError('Нет связи с сервером. Проверьте список: партия могла выпуститься.')
    } finally {
      setIssuing(false)
    }
  }

  const downloadCsv = () => {
    if (!issued) return
    const csv = [
      'serial,code,amount_rub,valid_until',
      ...issued.certificates.map(
        (c) => `${c.serial},${c.code},${issued.amountRub},${issued.validUntil ?? ''}`,
      ),
    ].join('\n')
    const url = URL.createObjectURL(new Blob([`${csv}\n`], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `certificates-${issued.certificates[0]?.serial ?? 'batch'}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const annul = async (e: FormEvent) => {
    e.preventDefault()
    if (annulling === null) return
    setBusy(true)
    setAnnulError(null)
    try {
      const { ok, body } = await post(`/${annulling}/annul`, { reason })
      if (!ok) {
        setAnnulError(ERRORS[String(body.error)] ?? 'Не удалось аннулировать.')
        return
      }
      setNotice(`${serialLabel(annulling)} аннулирован.`)
      setAnnulling(null)
      setReason('')
      await load()
    } catch {
      setAnnulError('Нет связи с сервером.')
    } finally {
      setBusy(false)
    }
  }

  const submitClaim = async (e: FormEvent) => {
    e.preventDefault()
    if (!claim) return
    setBusy(true)
    setClaimError(null)
    try {
      const { ok, body } = await post(`/${claim.serial}/refund-request`, claimForm)
      if (!ok) {
        const fields = body.fields as Record<string, string> | undefined
        setClaimError(fields?.claimedOn ?? ERRORS[String(body.error)] ?? 'Не удалось сохранить.')
        return
      }
      setNotice(
        `${serialLabel(claim.serial)}: заявление зарегистрировано, сертификат заблокирован для оплаты.`,
      )
      setClaim(null)
      await load()
    } catch {
      setClaimError('Нет связи с сервером.')
    } finally {
      setBusy(false)
    }
  }

  const cancelClaim = async (c: Item) => {
    const ok = await dialog.confirm({
      title: `Отменить заявление по ${serialLabel(c.serial)}?`,
      body: (
        <p style={{ margin: 0 }}>
          Владелец передумал: блокировка снимется, остаток {rub(c.remainingKopecks)} снова можно
          тратить на билеты.
        </p>
      ),
      confirmLabel: 'Отменить заявление',
      cancelLabel: 'Не отменять',
    })
    if (!ok) return
    setBusy(true)
    try {
      const r = await post(`/${c.serial}/refund-request/cancel`, {})
      setNotice(
        r.ok
          ? `${serialLabel(c.serial)}: заявление отменено, блокировка снята.`
          : (ERRORS[String(r.body.error)] ?? 'Не удалось отменить заявление.'),
      )
      await load()
    } catch {
      setNotice('Нет связи с сервером.')
    } finally {
      setBusy(false)
    }
  }

  const markRefunded = async (c: Item) => {
    const ok = await dialog.confirm({
      title: `Деньги по ${serialLabel(c.serial)} возвращены?`,
      body: (
        <p style={{ margin: 0 }}>
          Отметьте после перевода владельцу. Сумма — весь остаток без удержаний:{' '}
          <b>{rub(c.remainingKopecks)}</b>. Остаток спишется, сертификат закроется.
        </p>
      ),
      confirmLabel: 'Да, деньги возвращены',
      cancelLabel: 'Ещё нет',
    })
    if (!ok) return
    setBusy(true)
    try {
      const r = await post(`/${c.serial}/cash-refund`, { expectedKopecks: c.remainingKopecks })
      if (r.ok)
        setNotice(
          `${serialLabel(c.serial)}: возврат ${rub(Number(r.body.refundedKopecks))} отмечен, сертификат закрыт.`,
        )
      else if (r.body.error === 'amount_changed')
        setNotice(
          `${serialLabel(c.serial)}: остаток изменился и теперь ${rub(Number(r.body.remainingKopecks))} — проверьте сумму перевода и отметьте снова.`,
        )
      else setNotice(ERRORS[String(r.body.error)] ?? 'Не удалось отметить возврат.')
      await load()
    } catch {
      setNotice('Нет связи с сервером. Обновите список: отметка могла сохраниться.')
    } finally {
      setBusy(false)
    }
  }

  /** Строка о заявлении под статусом: дата, срок ответа, кто, комментарий; итог возврата. */
  const refundInfo = (c: Item) => {
    if (!c.refundRequestedAt) return null
    const overdue =
      c.status === 'refund_requested' && c.refundDueAt && new Date(c.refundDueAt) < new Date()
    return (
      <div style={{ fontSize: 12, marginTop: 4 }}>
        Заявление от {day(c.refundRequestedAt)} ·{' '}
        <span style={overdue ? { color: 'var(--theme-error-500)', fontWeight: 600 } : undefined}>
          ответить до {day(c.refundDueAt)}
          {overdue ? ' — срок прошёл' : ''}
        </span>
        {c.refundRequestNote && <div>Связь: {c.refundRequestNote}</div>}
        {c.cashRefundedAt && (
          <div>
            Возвращено {rub(c.cashRefundedKopecks)} {day(c.cashRefundedAt)} ({c.cashRefundedBy})
          </div>
        )}
      </div>
    )
  }

  if (issued)
    return (
      <section style={{ marginTop: '2rem' }} aria-labelledby="issued-title">
        <h1 id="issued-title">Выпущено: {issued.certificates.length}</h1>
        <p role="alert">
          Полные номера показываются один раз и нигде больше не хранятся. Скачайте CSV или
          распечатайте, храните в защищённом месте, не пересылайте открытыми каналами.
        </p>
        <p>
          <Button onClick={downloadCsv}>Скачать CSV</Button>{' '}
          <Button buttonStyle="secondary" onClick={() => window.print()}>
            Распечатать
          </Button>
        </p>
        <table style={{ borderCollapse: 'collapse', fontFamily: 'monospace', fontSize: 15 }}>
          <thead>
            <tr>
              <th style={cell}>Номер</th>
              <th style={cell}>Код</th>
              <th style={cell}>Номинал</th>
              <th style={cell}>Действует до</th>
            </tr>
          </thead>
          <tbody>
            {issued.certificates.map((c) => (
              <tr key={c.serial}>
                <td style={cell}>{c.serial}</td>
                <td style={{ ...cell, userSelect: 'all' }}>{c.code}</td>
                <td style={cell}>{issued.amountRub.toLocaleString('ru-RU')} ₽</td>
                <td style={cell}>{issued.validUntil ?? 'год от активации'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p style={{ marginTop: '1.5rem' }}>
          <Button
            onClick={async () => {
              const ok = await dialog.confirm({
                title: 'Номера сохранены?',
                body: <p style={{ margin: 0 }}>После этого их больше не показать.</p>,
                confirmLabel: 'Да, сохранены',
                cancelLabel: 'Вернуться',
              })
              if (ok) setIssued(null)
            }}
          >
            Готово, номера сохранены
          </Button>
        </p>
      </section>
    )

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section style={{ marginTop: '2rem', marginBottom: '3rem' }} aria-labelledby="cert-title">
      <h1 id="cert-title">Подарочные сертификаты</h1>
      <p style={{ maxWidth: 720 }}>
        Остаток сертификата по умолчанию остаётся на нём для следующих билетов. По письменному
        заявлению владельца неиспользованная сумма возвращается деньгами без удержаний — в том числе
        после срока; ответ — в течение 10 дней от даты заявления. Перевод делается вне сайта, здесь
        — только отметки.
      </p>

      {canManage && (
        <form
          onSubmit={issue}
          style={{
            maxWidth: 520,
            padding: '1rem',
            background: 'var(--theme-elevation-50)',
            borderRadius: 8,
          }}
          aria-labelledby="issue-title"
          noValidate
        >
          <h2 id="issue-title" style={{ fontSize: 18, marginTop: 0 }}>
            Выпустить партию
          </h2>
          {(
            [
              ['amountRub', 'Номинал, ₽', 'number', { min: 1, step: 1, required: true }],
              [
                'count',
                'Количество (до 500)',
                'number',
                { min: 1, max: 500, step: 1, required: true },
              ],
              ['validUntil', 'Действует до (включительно; пусто — год от активации)', 'date', {}],
              ['comment', 'Комментарий (для кого партия)', 'text', { maxLength: 500 }],
            ] as const
          ).map(([name, label, type, attrs]) => (
            <label key={name} style={{ display: 'block', marginBottom: '0.75rem' }}>
              {label}
              <input
                style={input}
                type={type}
                name={name}
                value={form[name]}
                onChange={(e) => setForm((f) => ({ ...f, [name]: e.target.value }))}
                aria-invalid={fieldErrors[name] ? true : undefined}
                aria-describedby={fieldErrors[name] ? `err-${name}` : undefined}
                {...attrs}
              />
              {fieldErrors[name] && (
                <span id={`err-${name}`} style={{ color: 'var(--theme-error-500)', fontSize: 13 }}>
                  {fieldErrors[name]}
                </span>
              )}
            </label>
          ))}
          {issueError && (
            <p role="alert" style={{ color: 'var(--theme-error-500)' }}>
              {issueError}
            </p>
          )}
          <Button type="submit" disabled={issuing || !form.amountRub || !form.count}>
            {issuing ? 'Выпускаем…' : 'Выпустить'}
          </Button>
        </form>
      )}

      <h2 style={{ fontSize: 18, marginTop: '2rem' }}>Выпущенные</h2>
      <label style={{ display: 'inline-block', marginBottom: '0.75rem' }}>
        Статус{' '}
        <select
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as Status | '')
            setPage(1)
          }}
        >
          <option value="">Все</option>
          {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <p role="status" aria-live="polite" style={{ minHeight: '1.5em' }}>
        {notice ?? loadError}
      </p>

      {claim && (
        <form
          onSubmit={submitClaim}
          style={{
            maxWidth: 520,
            padding: '1rem',
            border: '1px solid var(--theme-elevation-150)',
            borderRadius: 8,
            marginBottom: '1rem',
          }}
          noValidate
        >
          <h3 style={{ marginTop: 0 }}>
            Возврат остатка по заявлению: {serialLabel(claim.serial)}
          </h3>
          <p>
            Остаток {rub(claim.remainingKopecks)}. После сохранения сертификат сразу блокируется: им
            нельзя оплатить заказ и его нельзя активировать. Срок ответа — 10 дней от даты
            заявления.
          </p>
          <label style={{ display: 'block', marginBottom: '0.75rem' }}>
            Дата заявления
            <input
              style={input}
              type="date"
              value={claimForm.claimedOn}
              max={todayInMoscow()}
              min={earliestClaimOn()}
              required
              onChange={(e) => setClaimForm((f) => ({ ...f, claimedOn: e.target.value }))}
            />
            <span style={{ fontSize: 13 }}>
              Дата с заявления: не позже сегодняшней и не раньше чем {CLAIM_MAX_AGE_DAYS} дней
              назад.
            </span>
          </label>
          <label style={{ display: 'block', marginBottom: '0.75rem' }}>
            Способ связи / комментарий
            <input
              style={input}
              value={claimForm.note}
              maxLength={300}
              placeholder="Например: ответ на почту из заявления"
              onChange={(e) => setClaimForm((f) => ({ ...f, note: e.target.value }))}
            />
            <span style={{ fontSize: 13 }}>
              Только то, что нужно для ответа. Паспорт и банковские реквизиты сюда не вносите — они
              остаются в самом заявлении.
            </span>
          </label>
          {claimError && (
            <p role="alert" style={{ color: 'var(--theme-error-500)' }}>
              {claimError}
            </p>
          )}
          <Button type="submit" disabled={busy || !claimForm.claimedOn}>
            {busy ? 'Сохраняем…' : 'Заявление получено'}
          </Button>{' '}
          <Button
            buttonStyle="secondary"
            onClick={() => {
              setClaim(null)
              setClaimError(null)
            }}
          >
            Отмена
          </Button>
        </form>
      )}

      {annulling !== null && (
        <form
          onSubmit={annul}
          style={{
            maxWidth: 520,
            padding: '1rem',
            border: '1px solid var(--theme-elevation-150)',
            borderRadius: 8,
            marginBottom: '1rem',
          }}
        >
          <h3 style={{ marginTop: 0 }}>Аннулировать {serialLabel(annulling)}</h3>
          <p>Активировать его станет нельзя. Отменить аннулирование нельзя.</p>
          <label style={{ display: 'block', marginBottom: '0.75rem' }}>
            Причина (обязательно)
            <input
              style={input}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={3}
              maxLength={500}
              autoFocus
              aria-invalid={annulError ? true : undefined}
            />
          </label>
          {annulError && (
            <p role="alert" style={{ color: 'var(--theme-error-500)' }}>
              {annulError}
            </p>
          )}
          <Button type="submit" disabled={busy || reason.trim().length < 3}>
            {busy ? 'Аннулируем…' : 'Аннулировать'}
          </Button>{' '}
          <Button
            buttonStyle="secondary"
            onClick={() => {
              setAnnulling(null)
              setReason('')
              setAnnulError(null)
            }}
          >
            Отмена
          </Button>
        </form>
      )}

      {!data ? (
        <p aria-busy="true">{loadError ? '' : 'Загружаем…'}</p>
      ) : data.items.length === 0 ? (
        <p>Сертификатов нет.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
            <thead>
              <tr>
                <th style={cell}>Номер</th>
                <th style={cell}>Последние 4</th>
                <th style={cell}>Номинал</th>
                <th style={cell}>Остаток</th>
                <th style={cell}>Статус</th>
                <th style={cell}>Действует до</th>
                <th style={cell}>Активирован</th>
                <th style={cell}>Комментарий</th>
                <th style={cell}>
                  <span style={{ position: 'absolute', left: -9999 }}>Действия</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr key={c.serial}>
                  <td style={cell}>{serialLabel(c.serial)}</td>
                  <td style={{ ...cell, fontFamily: 'monospace' }}>…{c.last4}</td>
                  <td style={cell}>{rub(c.amountKopecks)}</td>
                  <td style={cell}>{rub(c.remainingKopecks)}</td>
                  <td style={cell}>
                    {STATUS_LABEL[c.status]}
                    {refundInfo(c)}
                  </td>
                  <td style={cell}>
                    {c.usableUntil
                      ? day(c.usableUntil)
                      : c.validUntil
                        ? day(c.validUntil)
                        : 'год от активации'}
                  </td>
                  <td style={cell}>
                    {c.activatedAt
                      ? `${day(c.activatedAt)} · покупатель ${c.activatedByCustomer?.slice(0, 8)}`
                      : c.detachedAt
                        ? `кабинет удалён ${day(c.detachedAt)}, остаток за кодом`
                        : '—'}
                  </td>
                  <td style={cell}>{c.comment ?? ''}</td>
                  <td style={cell}>
                    {canManage && c.status === 'issued' && !c.detachedAt && (
                      <Button
                        buttonStyle="secondary"
                        size="small"
                        onClick={() => {
                          setAnnulling(c.serial)
                          setNotice(null)
                        }}
                      >
                        Аннулировать
                      </Button>
                    )}{' '}
                    {canRequestRefund &&
                      !c.refundRequestedAt &&
                      c.status !== 'annulled' &&
                      c.remainingKopecks > 0 && (
                        <Button
                          buttonStyle="secondary"
                          size="small"
                          onClick={() => {
                            setClaim(c)
                            setClaimForm({ claimedOn: todayInMoscow(), note: '' })
                            setClaimError(null)
                            setNotice(null)
                          }}
                        >
                          Возврат остатка по заявлению
                        </Button>
                      )}
                    {canManage && c.status === 'refund_requested' && (
                      <>
                        <Button
                          size="small"
                          disabled={busy || c.remainingKopecks === 0}
                          onClick={() => void markRefunded(c)}
                        >
                          Деньги возвращены
                        </Button>{' '}
                        {!c.cashRefundedAt && (
                          <Button
                            buttonStyle="secondary"
                            size="small"
                            disabled={busy}
                            onClick={() => void cancelClaim(c)}
                          >
                            Отменить заявление
                          </Button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            <Button
              buttonStyle="secondary"
              size="small"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Назад
            </Button>{' '}
            Страница {data.page} из {pages} · всего {data.total}{' '}
            <Button
              buttonStyle="secondary"
              size="small"
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Дальше
            </Button>
          </p>
        </div>
      )}
    </section>
  )
}

type AdminDialog = ReturnType<typeof useAdminDialog>

export function CertificatesAdmin(props: CertificatesAdminProps) {
  const dialog = useAdminDialog()
  return (
    <>
      {dialog.element}
      <CertificatesAdminView {...props} dialog={dialog} />
    </>
  )
}
