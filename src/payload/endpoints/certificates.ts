import type { Endpoint, PayloadRequest } from 'payload'

import { createLogger } from '@/lib/log'
import {
  listCertificates,
  type CertificateListItem,
  type CertificateListStatus,
} from '@/modules/wallet/admin'
import type { WalletService } from '@/modules/wallet/service'

import type { StaffRole } from '../access/roles'
import { writeCmsAudit, type CmsAuditWriter } from '../audit'
import { json, readBody, roleGuard, routeParam } from './http'

/**
 * REST подарочных сертификатов в админке (T-066): /api/cms/certificates…
 *
 * - список — порядковый номер, последние 4 символа, номинал, статус, срок, когда активирован;
 *   из данных покупателя — только id;
 * - выпуск партии — как `pnpm certificates:issue` (src/bin/issue-certificates.ts): полные номера
 *   есть только в этом ответе (в базе — хеш и последние 4), ответ не кешируется, в журнал
 *   и логи номера не попадают;
 * - аннулирование — только выпущенного и ещё не активированного, причина обязательна;
 * - возврат остатка деньгами по письменному заявлению владельца (ЗоЗПП ст. 32): «Заявление
 *   получено» (дата заявления, способ связи — сертификат сразу блокируется), «Отмена заявления»
 *   (владелец передумал — блокировка снимается), «Деньги возвращены» (весь остаток без удержаний
 *   списывается движением `cash_refund`, сертификат закрыт). Сам перевод — вне сайта.
 *
 * Права — по аналогии с возвратами билетов (REFUNDS_ROLES / REFUND_POLICY_ROLES): решения о
 * деньгах — администратор театра; кассир видит список и регистрирует полученное заявление
 * (заявление часто приносят в кассу, а блокировка защищает остаток владельца — её снимает только
 * администратор). Выпуск, аннулирование, отмена заявления и отметка о возврате денег — только
 * администратор. Везде нужна пройденная MFA; каждое изменение и отказ — в журнале аудита.
 */

/** Выпуск, аннулирование, решения по возврату остатка деньгами. */
export const CERTIFICATES_ROLES: readonly StaffRole[] = ['admin']
/** Просмотр списка и регистрация полученного заявления на возврат остатка. */
export const CERTIFICATES_VIEW_ROLES: readonly StaffRole[] = ['admin', 'cashier']
export const CERTIFICATE_REFUND_REQUEST_ROLES: readonly StaffRole[] = ['admin', 'cashier']
export const MAX_NOMINAL_RUB = 1_000_000
export const MAX_CERTIFICATES_PER_REQUEST = 500

const STATUSES: readonly CertificateListStatus[] = [
  'issued',
  'activated',
  'expired',
  'annulled',
  'refund_requested',
  'refunded',
]

type Wallet = Pick<
  WalletService,
  | 'issueCertificates'
  | 'annulCertificate'
  | 'requestCertificateRefund'
  | 'cancelCertificateRefund'
  | 'completeCertificateRefund'
>

export type CertificateEndpointDeps = {
  wallet: () => Promise<Wallet>
  list: (
    req: PayloadRequest,
    opts: { status: CertificateListStatus | null; page: number },
  ) => Promise<{ items: CertificateListItem[]; total: number; page: number; pageSize: number }>
  audit: CmsAuditWriter
  now: () => Date
}

const log = createLogger({ base: { service: 'cms' } })

const defaultDeps: CertificateEndpointDeps = {
  // Динамический импорт: модуль кошелька подтягивает конфигурацию Payload (цикл с payload.config).
  wallet: async () => (await import('@/modules/wallet')).getWallet(),
  list: (req, opts) =>
    listCertificates(
      req.payload.db.drizzle as unknown as Parameters<typeof listCertificates>[0],
      opts,
    ),
  audit: writeCmsAudit,
  now: () => new Date(),
}

const ENTITY = 'wallet_certificates'

/** «до 31.12.2027 включительно» — конец дня по Москве, как в CLI выпуска. */
export const endOfMoscowDay = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const d = new Date(`${iso}T23:59:59.999+03:00`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : d
}

/** Дата заявления «2026-12-18» → начало этого дня по Москве; null — не дата. */
export const startOfMoscowDay = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const noon = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(noon.getTime()) || noon.toISOString().slice(0, 10) !== iso) return null
  return new Date(`${iso}T00:00:00.000+03:00`)
}

/**
 * Дата заявления — не раньше чем столько дней назад (по Москве). Защита от опечатки в годе: дата
 * заявления задаёт срок ответа, старая дата сразу делает возврат «просроченным».
 */
export const CLAIM_MAX_AGE_DAYS = 60

/** Самая ранняя допустимая дата заявления: начало дня по Москве `CLAIM_MAX_AGE_DAYS` дней назад. */
export const earliestClaimDay = (at: Date) => {
  const today = at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' })
  const start = startOfMoscowDay(today)!
  return new Date(start.getTime() - CLAIM_MAX_AGE_DAYS * 24 * 60 * 60_000)
}

const rubText = (kopecks: number) => `${(kopecks / 100).toFixed(2)} RUB`

/** Ошибки шагов возврата остатка → HTTP. */
const REFUND_ERROR_STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  NOT_REFUNDABLE: 409,
  ALREADY_REQUESTED: 409,
  NO_REQUEST: 409,
  ALREADY_REFUNDED: 409,
  AMOUNT_CHANGED: 409,
}

const positiveInt = (v: unknown, max: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : null
}

export function certificateEndpoints(overrides: Partial<CertificateEndpointDeps> = {}): Endpoint[] {
  const { wallet, list, audit, now } = { ...defaultDeps, ...overrides }
  const guard = (method: Endpoint['method'], action: string, roles = CERTIFICATES_ROLES) =>
    roleGuard({ method, roles, action, entity: ENTITY, audit })
  const serialOf = (req: PayloadRequest) => positiveInt(routeParam(req, 'id'), 2_147_483_647)

  return [
    {
      path: '/cms/certificates',
      method: 'get',
      handler: guard(
        'get',
        'cms.certificate.list',
        CERTIFICATES_VIEW_ROLES,
      )(async (req) => {
        const q = req.searchParams
        const raw = q?.get('status') ?? ''
        const status = (STATUSES as readonly string[]).includes(raw)
          ? (raw as CertificateListStatus)
          : null
        const page = positiveInt(q?.get('page') ?? '1', 10_000) ?? 1
        return json(await list(req, { status, page }))
      }),
    },
    {
      path: '/cms/certificates/issue',
      method: 'post',
      handler: guard(
        'post',
        'cms.certificate.issue',
      )(async (req, staff) => {
        const body = await readBody(req)
        const amountRub = positiveInt(body.amountRub, MAX_NOMINAL_RUB)
        const count = positiveInt(body.count, MAX_CERTIFICATES_PER_REQUEST)
        const rawValidUntil = typeof body.validUntil === 'string' ? body.validUntil.trim() : ''
        const validUntil = rawValidUntil ? endOfMoscowDay(rawValidUntil) : null
        const comment =
          typeof body.comment === 'string' ? body.comment.trim().slice(0, 500) || null : null
        const fields: Record<string, string> = {}
        if (!amountRub) fields.amountRub = `Номинал — целое число рублей от 1 до ${MAX_NOMINAL_RUB}`
        if (!count) fields.count = `Количество — от 1 до ${MAX_CERTIFICATES_PER_REQUEST}`
        if (rawValidUntil && (!validUntil || validUntil <= now()))
          fields.validUntil = 'Срок — дата в будущем'
        if (Object.keys(fields).length) return json({ error: 'invalid', fields }, 400)

        const issued = await (
          await wallet()
        ).issueCertificates(
          {
            amountKopecks: amountRub! * 100,
            count: count!,
            validUntil,
            comment,
            issuedBy: `admin-users:${staff.id}`,
          },
          now(),
        )
        const serials = issued.map((c) => c.serial)
        // Журнал — после выпуска (у кошелька своя транзакция). Сбой журнала не должен «съесть»
        // уже выпущенные номера: они показываются один раз — отдаём их и сигналим в лог.
        try {
          await audit(req, {
            action: 'cms.certificate.issue',
            entity: ENTITY,
            entityId: `${serials[0]}..${serials[serials.length - 1]}`,
            result: 'ok',
            reason: `count: ${issued.length}; amount: ${amountRub} RUB; valid until: ${rawValidUntil || '—'}`,
          })
        } catch (error) {
          log.error('cms.certificate.issue_audit_failed', {
            error: error instanceof Error ? error.name : 'unknown',
            first: serials[0],
            count: issued.length,
          })
        }
        return json({
          certificates: issued,
          amountRub,
          validUntil: rawValidUntil || null,
        })
      }),
    },
    {
      path: '/cms/certificates/:id/annul',
      method: 'post',
      handler: guard(
        'post',
        'cms.certificate.annul',
      )(async (req) => {
        const serial = positiveInt(routeParam(req, 'id'), 2_147_483_647)
        const body = await readBody(req)
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : ''
        if (!serial) return json({ error: 'invalid' }, 400)
        if (reason.length < 3)
          return json({ error: 'reason_required', fields: { reason: 'Укажите причину' } }, 400)
        const ok = await (await wallet()).annulCertificate(serial)
        await audit(req, {
          action: 'cms.certificate.annul',
          entity: ENTITY,
          entityId: String(serial),
          result: ok ? 'ok' : 'failed',
          reason,
        })
        // Не найден, уже активирован или уже аннулирован — состояние не меняется.
        return ok ? json({ ok: true, serial }) : json({ error: 'not_annullable' }, 409)
      }),
    },
    {
      // Шаг 1: заявление получено — сертификат блокируется для оплаты и активации.
      path: '/cms/certificates/:id/refund-request',
      method: 'post',
      handler: guard(
        'post',
        'cms.certificate.refund_request',
        CERTIFICATE_REFUND_REQUEST_ROLES,
      )(async (req, staff) => {
        const serial = serialOf(req)
        const body = await readBody(req)
        const rawDate = typeof body.claimedOn === 'string' ? body.claimedOn.trim() : ''
        const claimedAt = startOfMoscowDay(rawDate)
        // Способ связи / комментарий: только то, что нужно для ответа (без паспорта и реквизитов).
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) || null : null
        if (!serial) return json({ error: 'invalid' }, 400)
        if (!claimedAt || claimedAt > now())
          return json(
            { error: 'invalid', fields: { claimedOn: 'Дата заявления — не позже сегодняшней' } },
            400,
          )
        if (claimedAt < earliestClaimDay(now()))
          return json(
            {
              error: 'invalid',
              fields: {
                claimedOn: `Дата заявления — не раньше чем ${CLAIM_MAX_AGE_DAYS} дней назад. Проверьте дату (год) на заявлении.`,
              },
            },
            400,
          )
        const r = await (
          await wallet()
        ).requestCertificateRefund({ serial, claimedAt, note, by: `admin-users:${staff.id}` })
        await audit(req, {
          action: 'cms.certificate.refund_request',
          entity: ENTITY,
          entityId: String(serial),
          result: r.ok ? 'ok' : 'failed',
          // Без комментария: в нём могут быть контакты владельца.
          reason: r.ok
            ? `claim date: ${rawDate}; remaining: ${rubText(r.remainingKopecks)}`
            : r.error.toLowerCase(),
        })
        return r.ok
          ? json({ ok: true, serial, remainingKopecks: r.remainingKopecks })
          : json({ error: r.error.toLowerCase() }, REFUND_ERROR_STATUS[r.error] ?? 409)
      }),
    },
    {
      // Отмена заявления (владелец передумал) — снимает блокировку, пока деньги не возвращены.
      path: '/cms/certificates/:id/refund-request/cancel',
      method: 'post',
      handler: guard(
        'post',
        'cms.certificate.refund_cancel',
      )(async (req) => {
        const serial = serialOf(req)
        if (!serial) return json({ error: 'invalid' }, 400)
        const r = await (await wallet()).cancelCertificateRefund(serial)
        await audit(req, {
          action: 'cms.certificate.refund_cancel',
          entity: ENTITY,
          entityId: String(serial),
          result: r.ok ? 'ok' : 'failed',
          reason: r.ok ? 'owner withdrew the claim' : r.error.toLowerCase(),
        })
        return r.ok
          ? json({ ok: true, serial })
          : json({ error: r.error.toLowerCase() }, REFUND_ERROR_STATUS[r.error] ?? 409)
      }),
    },
    {
      // Шаг 2: деньги возвращены (вне сайта) — весь остаток списывается, сертификат закрыт.
      path: '/cms/certificates/:id/cash-refund',
      method: 'post',
      handler: guard(
        'post',
        'cms.certificate.cash_refund',
      )(async (req, staff) => {
        const serial = serialOf(req)
        const body = await readBody(req)
        const expected = body.expectedKopecks
        if (
          !serial ||
          typeof expected !== 'number' ||
          !Number.isSafeInteger(expected) ||
          expected < 0
        )
          return json({ error: 'invalid' }, 400)
        const r = await (
          await wallet()
        ).completeCertificateRefund(
          { serial, expectedKopecks: expected, by: `admin-users:${staff.id}` },
          now(),
        )
        await audit(req, {
          action: 'cms.certificate.cash_refund',
          entity: ENTITY,
          entityId: String(serial),
          result: r.ok ? 'ok' : 'failed',
          reason: r.ok
            ? `${r.duplicate ? 'already refunded' : 'refunded'}: ${rubText(r.refundedKopecks)}`
            : r.error === 'AMOUNT_CHANGED'
              ? `amount_changed: expected ${rubText(expected)}, now ${rubText(r.remainingKopecks)}`
              : r.error.toLowerCase(),
        })
        if (r.ok)
          return json({
            ok: true,
            serial,
            refundedKopecks: r.refundedKopecks,
            duplicate: r.duplicate,
          })
        return json(
          {
            error: r.error.toLowerCase(),
            ...(r.error === 'AMOUNT_CHANGED' && { remainingKopecks: r.remainingKopecks }),
          },
          REFUND_ERROR_STATUS[r.error] ?? 409,
        )
      }),
    },
  ]
}
