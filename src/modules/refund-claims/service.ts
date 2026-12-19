import { randomBytes, randomUUID } from 'node:crypto'

import type { Logger } from '@/lib/log'
import type { CommerceStore, OrderRow, TicketRow } from '@/modules/inventory/store'
import { refundAmounts } from '@/modules/refunds/amounts'
import {
  assessClaimTickets,
  CLAIM_REASON_LABELS,
  CLAIM_REASONS,
  DOCUMENT_DAYS_AFTER,
  claimReviewTerm,
  endOfTheatreDay,
  type ClaimAssessment,
  type ClaimReason,
  type ClaimReviewTerm,
} from '@/modules/refunds/claims-policy'
import type { RefundPolicy } from '@/modules/refunds/policy'
import type { RefundActor, RefundRequestResult } from '@/modules/refunds/service'

import { MAX_FILE_BYTES, MAX_FILES_PER_CLAIM, sniffMime, type ClaimFileStorage } from './files'
import type { ClaimFileRow, ClaimRow, ClaimStatus, ClaimStore } from './store'

/**
 * Заявки зрителей на возврат (ст. 52.1 Закона о культуре, ПП № 1491). Зритель подаёт заявку в
 * кабинете: причина, комментарий, документы. Система считает, что положено по закону, но деньги не
 * трогает — каждую заявку решает сотрудник в админке: одобряет с процентом (создаётся обычный
 * возврат через банк) или отказывает с объяснением.
 */

const MAX_TICKETS = 20
const COMMENT_MAX = 1000
const DECISION_MIN = 3
const LIST_LIMIT = 50
const DAY_MS = 24 * 60 * 60_000

export const CLAIM_EVENT_KINDS = {
  submitted: 'refund_claim.submitted',
  decided: 'refund_claim.decided',
} as const
export type ClaimEventKind = (typeof CLAIM_EVENT_KINDS)[keyof typeof CLAIM_EVENT_KINDS]

export type ClaimError =
  | 'NOT_FOUND'
  | 'INVALID_REASON'
  | 'COMMENT_TOO_LONG'
  /** Билет не действует, заказ не оплачен или уже возвращается. */
  | 'NOT_REFUNDABLE'
  /** По этим билетам уже есть открытая заявка. */
  | 'ALREADY_CLAIMED'
  /** День спектакля прошёл — заявку подать нельзя. */
  | 'TOO_LATE'
  | 'SHOW_TIME_UNKNOWN'
  /** Заявка уже решена или отменена. */
  | 'CLOSED'
  | 'FILE_TYPE'
  | 'FILE_TOO_LARGE'
  | 'TOO_MANY_FILES'
  /** Срок для документов (14 дней после спектакля) прошёл. */
  | 'DOCUMENT_DEADLINE'
  /** Нет отдельного согласия на обработку сведений о здоровье (152-ФЗ ст. 10). */
  | 'HEALTH_CONSENT'
  | 'INVALID_PERCENT'
  /** Заявка без документа: процент ниже положенного по сроку (ч. 11 ст. 52.1). */
  | 'BELOW_LEGAL'
  /**
   * Отказать нельзя, только одобрить: заявка без документа и возврат по сроку положен, или
   * показ действительно перенесён/заменён (дата или спектакль в афише не совпадает с купленным).
   */
  | 'REFUND_DUE'
  | 'DECISION_COMMENT'
  /** Возврат через банк не оформился (код ошибки — в `refundError`). */
  | 'REFUND_FAILED'

export type ClaimQuote = {
  orderNumber: string
  ticketNumbers: string[]
  showTitle: string | null
  startsAt: Date
  assessment: ClaimAssessment
  /** Что вернётся при решении «по закону» (0 — по закону не положено). */
  amounts: {
    cashKopecks: number
    bonusKopecks: number
    /** Вернётся на остаток подарочного сертификата. */
    certificateKopecks: number
    feeKopecks: number
  }
  /** Сбор, который не возвращается. */
  feeKeptKopecks: number
}

export type ClaimView = {
  id: string
  number: string
  status: ClaimStatus
  orderNumber: string
  ticketNumbers: string[]
  reason: ClaimReason
  reasonLabel: string
  comment: string | null
  startsAt: Date
  legalPercent: number
  basis: string
  includeFee: boolean
  documentRequired: boolean
  documentDeadline: Date | null
  /** До какого момента можно досылать файлы. */
  filesUntil: Date
  files: { id: string; name: string; mimeType: string; sizeBytes: number; uploadedAt: Date }[]
  decidedPercent: number | null
  decisionComment: string | null
  decidedBy: string | null
  decidedAt: Date | null
  refundId: string | null
  createdAt: Date
}

export type StaffClaimView = ClaimView & {
  customerEmail: string | null
  showTitle: string | null
  /** Что вернётся при решении «по закону» (подсказка сотруднику). */
  legalAmounts: {
    cashKopecks: number
    bonusKopecks: number
    certificateKopecks: number
    feeKopecks: number
  }
  /**
   * Доли билетов (деньги без сбора, бонусы, сбор) и положенный по закону процент за билет —
   * админка пересчитывает сумму при другом %. Процент сотрудника применяется к билетам с
   * положенным возвратом; если таких нет — ко всем (решение театра сверх закона).
   */
  ticketAmounts: {
    cashKopecks: number
    bonusKopecks: number
    certificateKopecks: number
    feeKopecks: number
    legalPercent: number
  }[]
  /** Показ перенесён или заменён: дата или спектакль в афише не совпадает с купленным. */
  eventChanged: boolean
  /** Срок ответа на заявку (10 дней от подачи, ЗоЗПП ст. 22). */
  review: ClaimReviewTerm
}

type PerformanceNow = { startsAt: Date; showTitle: string; showSlug?: string }

type Result<T> = { ok: true; value: T } | { ok: false; error: ClaimError; refundError?: string }

type Deps = {
  claims: ClaimStore
  commerce: CommerceStore
  files: ClaimFileStorage
  policy: () => Promise<RefundPolicy>
  /** Возврат денег по одобренной заявке — обычный возврат сотрудником. */
  staffRefund: (input: {
    staff: Extract<RefundActor, { kind: 'staff' }>
    orderNumber: string
    ticketNumbers: string[]
    reason: string
    includeFee: boolean
    percent: number
    clientKey: string
  }) => Promise<RefundRequestResult>
  /** Акционный ли тип билета (отметка в CMS). */
  isPromo: (performanceId: string, ticketTypeId: string) => boolean | Promise<boolean>
  /**
   * Показ сейчас по афише: начало (при переносе театр меняет его в CMS), спектакль. Снимок
   * позиции хранит то, что было куплено, — по расхождению видно перенос или замену.
   */
  performance: (performanceId: string) => Promise<PerformanceNow | null> | PerformanceNow | null
  customerEmail?: (customerId: string) => Promise<string | null>
  /**
   * Событие для писем (outbox): `refund_claim.submitted` — театру о новой заявке,
   * `refund_claim.decided` — зрителю о решении. Без ПД: письмо само читает заявку по id.
   */
  notify?: (kind: ClaimEventKind, claimId: string, at: Date) => Promise<void>
  timeZone: string
  log: Logger
  now?: () => Date
}

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
/**
 * Заявка, где положенное определяет только срок подачи (передумал, другая причина): проверять
 * сотруднику нечего, поэтому ниже закона не одобрить и при положенном возврате не отказать.
 * Болезнь, смерть близкого, перенос спектакля — решение после проверки документа или факта.
 */
const bySchedule = (reason: ClaimReason) => reason === 'CHANGED_MIND' || reason === 'OTHER'

/**
 * Сколько хранить документы после решения или отмены заявки: срок на претензию по решению.
 * Политику хранения утверждает театр (вместе с политикой обработки ПД); меняется здесь.
 */
export const DOCUMENT_RETENTION_MS = 90 * 24 * 60 * 60_000

export const DOCUMENTS_PURGED_ACTION = 'refund_claim.documents_purged'
const CLAIMS_ENTITY = 'commerce_refund_claims'

type PurgeStore = Pick<
  ClaimStore,
  'claim' | 'files' | 'closedClaimFilesBefore' | 'deleteFile' | 'insertAudit'
>

/**
 * Удалить все документы заявки и записать в журнал действий: номер заявки, сколько файлов,
 * основание. Записи журнала — основа актов уничтожения ПД (Приказ РКН № 179). Запись — до
 * удаления: если сбой случится после неё, следующий запуск удалит остаток и запишет его отдельно;
 * наоборот (сначала удалить) запись при сбое потерялась бы навсегда. Внутри — сначала файл,
 * потом строка.
 */
async function destroyClaimFiles({
  claims,
  files,
  claimId,
  actor,
  basis,
  at,
}: {
  claims: PurgeStore
  files: Pick<ClaimFileStorage, 'remove'>
  claimId: string
  actor: string
  basis: string
  at: Date
}) {
  const c = await claims.claim(claimId)
  const list = await claims.files(claimId)
  if (list.length > 0)
    await claims.insertAudit({
      id: randomUUID(),
      actor,
      action: DOCUMENTS_PURGED_ACTION,
      entity: CLAIMS_ENTITY,
      entityId: claimId,
      reason: `Заявка ${c?.number ?? claimId}: удалено файлов: ${list.length}. Основание: ${basis}.`,
      result: 'ok',
      correlationId: null,
      at,
    })
  for (const f of list) {
    await files.remove(f.storageKey)
    await claims.deleteFile(f.id)
  }
  return list.length
}

export async function purgeClaimDocuments({
  claims,
  files,
  log,
  now,
  batch = 100,
}: {
  claims: PurgeStore
  files: Pick<ClaimFileStorage, 'remove'>
  log: Logger
  now: Date
  batch?: number
}): Promise<number> {
  const before = new Date(now.getTime() - DOCUMENT_RETENTION_MS)
  let total = 0
  for (;;) {
    const doomed = await claims.closedClaimFilesBefore(before, batch)
    // По заявкам: все её файлы сразу — одна запись журнала на заявку.
    for (const claimId of new Set(doomed.map((f) => f.claimId)))
      total += await destroyClaimFiles({
        claims,
        files,
        claimId,
        actor: 'system',
        basis: `истёк срок хранения (${DOCUMENT_RETENTION_MS / DAY_MS} дней после решения или отзыва заявки)`,
        at: now,
      })
    if (doomed.length < batch) break
  }
  if (total > 0) log.info('refund_claim.documents_purged', { files: total })
  return total
}

const err = <T>(error: ClaimError, refundError?: string): Result<T> => ({
  ok: false,
  error,
  refundError,
})

const claimNumber = () => `ВЗ-${randomBytes(4).toString('hex').toUpperCase()}`

const isReason = (v: unknown): v is ClaimReason =>
  typeof v === 'string' && (CLAIM_REASONS as readonly string[]).includes(v)

export function createClaimService(deps: Deps) {
  const { claims, commerce } = deps
  const now = deps.now ?? (() => new Date())

  /** Письмо — не часть решения: сбой постановки в очередь не отменяет заявку или возврат. */
  const notify = async (kind: ClaimEventKind, claimId: string, at: Date) => {
    if (!deps.notify) return
    try {
      await deps.notify(kind, claimId, at)
    } catch (error) {
      deps.log.warn('refund_claim.notify_failed', { kind, claimId, error: String(error) })
    }
  }

  /**
   * Начало самого раннего показа и его название. Дата — актуальная из афиши: при переносе театр
   * меняет начало показа, и сроки заявки считаются от новой даты; снимок позиции (дата покупки) —
   * если показа в афише нет. `changed` — показ перенесён или заменён: дата или спектакль в афише
   * не совпадает со снимком. Отмену по данным не видно (в афише нет признака отмены).
   */
  const showOf = async (order: OrderRow, tickets: readonly TicketRow[]) => {
    const items = await commerce.items(order.id)
    let startsAt: Date | null = null
    let showTitle: string | null = null
    let changed = false
    for (const t of tickets) {
      const item = items.find((i) => i.id === t.orderItemId)
      const info = await deps.performance(t.performanceId)
      const start = info?.startsAt ?? item?.startsAtSnapshot ?? null
      if (!start) return null
      if (
        info &&
        item?.startsAtSnapshot &&
        (info.startsAt.getTime() !== item.startsAtSnapshot.getTime() ||
          (info.showSlug && item.showSlugSnapshot && info.showSlug !== item.showSlugSnapshot))
      )
        changed = true
      if (!startsAt || start < startsAt) {
        startsAt = start
        showTitle = item?.showTitleSnapshot ?? info?.showTitle ?? null
      }
    }
    return startsAt ? { startsAt, showTitle, changed } : null
  }

  /** Билеты покупателя по номерам — из одного его заказа; чужие и неизвестные неразличимы. */
  const customerTickets = async (customerId: string, numbers: readonly string[]) => {
    if (!numbers.length || numbers.length > MAX_TICKETS) return null
    const tickets: TicketRow[] = []
    for (const n of new Set(numbers)) {
      const t = await commerce.ticketByNumber(n)
      if (!t) return null
      tickets.push(t)
    }
    const order = await commerce.order(tickets[0]!.orderId)
    if (!order || order.customerId !== customerId) return null
    if (tickets.some((t) => t.orderId !== order.id)) return null
    return { order, tickets }
  }

  /** Акционный ли каждый билет — правило акции действует на билет, не на всю заявку. */
  const promoFlags = async (tickets: readonly TicketRow[]) => {
    const flags: boolean[] = []
    for (const t of tickets) flags.push(await deps.isPromo(t.performanceId, t.ticketTypeId))
    return flags
  }

  /** Что положено по каждому билету и по заявке в целом. */
  const assess = async (
    tickets: readonly TicketRow[],
    show: { startsAt: Date },
    reason: ClaimReason,
    at: Date,
  ) =>
    assessClaimTickets({
      startsAt: show.startsAt,
      now: at,
      reason,
      promo: await promoFlags(tickets),
      tiers: await deps.policy(),
      timeZone: deps.timeZone,
    })

  /** Сумма по билетам, у каждого свой процент (0 — не возвращается); сбор — целиком или нет. */
  const amountsFor = (
    tickets: readonly TicketRow[],
    percents: readonly number[],
    includeFee: boolean,
  ) => {
    const amounts = { cashKopecks: 0, bonusKopecks: 0, certificateKopecks: 0, feeKopecks: 0 }
    let feeKept = 0
    for (const p of new Set(percents)) {
      const group = tickets.filter((_, i) => percents[i] === p)
      if (p === 0) {
        feeKept += group.reduce((n, t) => n + t.feeKopecks, 0)
        continue
      }
      const r = refundAmounts(group, { includeFee, percent: p })
      amounts.cashKopecks += r.cashKopecks
      amounts.bonusKopecks += r.bonusKopecks
      amounts.certificateKopecks += r.certificateKopecks
      amounts.feeKopecks += r.feeKopecks
      if (!includeFee) feeKept += group.reduce((n, t) => n + t.feeKopecks, 0)
    }
    return { amounts, feeKept }
  }

  /** Билеты заявки с положенным за каждый процентом (старые заявки — процент заявки). */
  const claimTickets = async (c: ClaimRow, order: OrderRow | null) => {
    if (!order) return []
    const rows = await claims.claimTickets(c.id)
    const all = await commerce.tickets(order.id)
    return rows.flatMap((r) => {
      const t = all.find((x) => x.id === r.ticketId)
      return t ? [{ ticket: t, legalPercent: r.legalPercent ?? c.legalPercent }] : []
    })
  }

  const filesUntil = (c: Pick<ClaimRow, 'documentDeadline' | 'startsAt'>) =>
    c.documentDeadline ??
    new Date(endOfTheatreDay(c.startsAt, deps.timeZone).getTime() + DOCUMENT_DAYS_AFTER * DAY_MS)

  const view = async (c: ClaimRow, order?: OrderRow | null): Promise<ClaimView> => {
    const [ids, files, o] = await Promise.all([
      claims.ticketIds(c.id),
      claims.files(c.id),
      order ? Promise.resolve(order) : commerce.order(c.orderId),
    ])
    const tickets = o ? (await commerce.tickets(o.id)).filter((t) => ids.includes(t.id)) : []
    return {
      id: c.id,
      number: c.number,
      status: c.status,
      orderNumber: o?.number ?? '',
      ticketNumbers: tickets.map((t) => t.number).sort(),
      reason: c.reason,
      reasonLabel: CLAIM_REASON_LABELS[c.reason],
      comment: c.comment,
      startsAt: c.startsAt,
      legalPercent: c.legalPercent,
      basis: c.basis,
      includeFee: c.includeFee,
      documentRequired: c.documentRequired,
      documentDeadline: c.documentDeadline,
      filesUntil: filesUntil(c),
      files: files.map((f) => ({
        id: f.id,
        name: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        uploadedAt: f.uploadedAt,
      })),
      decidedPercent: c.decidedPercent,
      decisionComment: c.decisionComment,
      decidedBy: c.decidedBy,
      decidedAt: c.decidedAt,
      refundId: c.refundId,
      createdAt: c.createdAt,
    }
  }

  /** Что положено по заявке с такой причиной — до подачи (кабинет показывает сумму и правила). */
  async function quote(
    customerId: string,
    ticketNumbers: readonly string[],
    reason: ClaimReason,
  ): Promise<Result<ClaimQuote>> {
    if (!isReason(reason)) return err('INVALID_REASON')
    const found = await customerTickets(customerId, ticketNumbers)
    if (!found) return err('NOT_FOUND')
    const show = await showOf(found.order, found.tickets)
    if (!show) return err('SHOW_TIME_UNKNOWN')
    const { assessment, percents } = await assess(found.tickets, show, reason, now())
    const { amounts, feeKept } = amountsFor(found.tickets, percents, assessment.includeFee)
    return ok({
      orderNumber: found.order.number,
      ticketNumbers: found.tickets.map((t) => t.number).sort(),
      showTitle: show.showTitle,
      startsAt: show.startsAt,
      assessment,
      amounts,
      feeKeptKopecks: feeKept,
    })
  }

  /** Подать заявку (POST /api/account/refund-claims). Одна открытая заявка на билет. */
  async function submit(input: {
    customerId: string
    ticketNumbers: string[]
    reason: ClaimReason
    comment?: string | null
  }): Promise<Result<ClaimView>> {
    if (!isReason(input.reason)) return err('INVALID_REASON')
    const comment = input.comment?.trim() || null
    if (comment && comment.length > COMMENT_MAX) return err('COMMENT_TOO_LONG')
    const found = await customerTickets(input.customerId, input.ticketNumbers)
    if (!found) return err('NOT_FOUND')
    const { order, tickets } = found
    if (order.status !== 'PAID' && order.status !== 'PARTIALLY_REFUNDED')
      return err('NOT_REFUNDABLE')
    if (tickets.some((t) => t.status !== 'ISSUED')) return err('NOT_REFUNDABLE')
    for (const t of tickets) if (await claims.openClaimOfTicket(t.id)) return err('ALREADY_CLAIMED')
    const show = await showOf(order, tickets)
    if (!show) return err('SHOW_TIME_UNKNOWN')
    const at = now()
    const { assessment: a, percents } = await assess(tickets, show, input.reason, at)
    if (!a.canSubmit) return err('TOO_LATE')
    const claim: ClaimRow = {
      id: randomUUID(),
      number: claimNumber(),
      orderId: order.id,
      customerId: input.customerId,
      reason: input.reason,
      comment,
      status: 'SUBMITTED',
      startsAt: show.startsAt,
      legalPercent: a.percent,
      basis: a.basis,
      includeFee: a.includeFee,
      documentRequired: a.documentRequired,
      documentDeadline: a.documentDeadline,
      decidedPercent: null,
      decisionComment: null,
      decidedBy: null,
      decidedAt: null,
      refundId: null,
      createdAt: at,
      updatedAt: at,
    }
    if (
      !(await claims.insertClaim(
        claim,
        tickets.map((t, i) => ({ ticketId: t.id, legalPercent: percents[i]! })),
      ))
    )
      return err('ALREADY_CLAIMED')
    await notify(CLAIM_EVENT_KINDS.submitted, claim.id, at)
    deps.log.info('refund_claim.submitted', {
      claim: claim.number,
      order: order.number,
      reason: claim.reason,
      legalPercent: claim.legalPercent,
    })
    return ok(await view(claim, order))
  }

  async function listForCustomer(customerId: string) {
    const rows = await claims.claimsOfCustomer(customerId, LIST_LIMIT)
    return Promise.all(rows.map((c) => view(c)))
  }

  /** Загрузить документ к своей заявке (пока она не решена и не истёк срок). */
  async function addFile(input: {
    customerId: string
    claimId: string
    name: string
    bytes: Buffer
    /** Отдельное согласие на обработку сведений о здоровье: документы — больничные, свидетельства. */
    healthConsent: boolean
  }): Promise<Result<ClaimFileRow & { claimNumber: string }>> {
    if (!input.healthConsent) return err('HEALTH_CONSENT')
    const c = await claims.claim(input.claimId)
    if (!c || c.customerId !== input.customerId) return err('NOT_FOUND')
    if (c.status !== 'SUBMITTED') return err('CLOSED')
    if (now().getTime() > filesUntil(c).getTime()) return err('DOCUMENT_DEADLINE')
    if (input.bytes.length === 0 || input.bytes.length > MAX_FILE_BYTES)
      return err('FILE_TOO_LARGE')
    const mime = sniffMime(input.bytes)
    if (!mime) return err('FILE_TYPE')
    if ((await claims.files(c.id)).length >= MAX_FILES_PER_CLAIM) return err('TOO_MANY_FILES')
    const storageKey = await deps.files.save(input.bytes, mime)
    const file: ClaimFileRow = {
      id: randomUUID(),
      claimId: c.id,
      // Имя — только для показа сотруднику; на диске файл под случайным ключом.
      originalName: input.name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200) || 'документ',
      mimeType: mime,
      sizeBytes: input.bytes.length,
      storageKey,
      uploadedAt: now(),
    }
    await claims.insertFile(file)
    deps.log.info('refund_claim.file_added', { claim: c.number, mime, size: file.sizeBytes })
    // Номер заявки — для журнала согласий: согласие на сведения о здоровье связано с ней.
    return ok({ ...file, claimNumber: c.number })
  }

  /** Зритель отзывает свою заявку (передумал возвращать). */
  async function cancel(customerId: string, claimId: string): Promise<Result<ClaimView>> {
    const c = await claims.claim(claimId)
    if (!c || c.customerId !== customerId) return err('NOT_FOUND')
    const at = now()
    const done = await claims.decide(
      c.id,
      {
        status: 'CANCELLED',
        decidedPercent: null,
        decisionComment: null,
        decidedBy: null,
        decidedAt: null,
        refundId: null,
      },
      at,
    )
    if (!done) return err('CLOSED')
    return ok(await view((await claims.claim(c.id))!))
  }

  // --- Сотрудник ---

  /** Показ заявки перенесён или заменён — по данным афиши и снимку покупки. */
  const eventChangedOf = async (order: OrderRow | null, tickets: readonly TicketRow[]) =>
    order && tickets.length ? ((await showOf(order, tickets))?.changed ?? false) : false

  const staffView = async (c: ClaimRow): Promise<StaffClaimView> => {
    const order = await commerce.order(c.orderId)
    const base = await view(c, order)
    const rows = await claimTickets(c, order)
    const tickets = rows.map((r) => r.ticket)
    const show = order && tickets.length ? await showOf(order, tickets) : null
    return {
      ...base,
      customerEmail: deps.customerEmail ? await deps.customerEmail(c.customerId) : null,
      showTitle: show?.showTitle ?? null,
      legalAmounts: amountsFor(
        tickets,
        rows.map((r) => r.legalPercent),
        c.includeFee,
      ).amounts,
      ticketAmounts: rows.map(({ ticket: t, legalPercent }) => ({
        cashKopecks: t.cashKopecks,
        bonusKopecks: t.bonusKopecks,
        certificateKopecks: t.certificateKopecks,
        feeKopecks: t.feeKopecks,
        legalPercent,
      })),
      eventChanged: show?.changed ?? false,
      review: claimReviewTerm({ submittedAt: c.createdAt, now: now(), timeZone: deps.timeZone }),
    }
  }

  /** Очередь: открытые заявки (старые сверху) и последние решённые. */
  async function listForStaff() {
    const [open, closed] = await Promise.all([
      claims.claimsByStatus(['SUBMITTED'], LIST_LIMIT),
      claims.claimsByStatus(['APPROVED', 'REJECTED', 'CANCELLED'], LIST_LIMIT),
    ])
    closed.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    return {
      open: await Promise.all(open.map(staffView)),
      closed: await Promise.all(closed.slice(0, 20).map(staffView)),
    }
  }

  /**
   * Одобрить: создать возврат через банк на `percent`% номинала (+ сбор, если `includeFee`).
   * Ключ возврата — от id заявки: повторное одобрение (двойной клик) не вернёт деньги дважды.
   */
  async function approve(input: {
    staff: Extract<RefundActor, { kind: 'staff' }>
    claimId: string
    percent: number
    includeFee: boolean
    comment?: string | null
  }): Promise<Result<StaffClaimView>> {
    if (!Number.isInteger(input.percent) || input.percent < 1 || input.percent > 100)
      return err('INVALID_PERCENT')
    const c = await claims.claim(input.claimId)
    if (!c) return err('NOT_FOUND')
    if (c.status !== 'SUBMITTED') return err('CLOSED')
    if (bySchedule(c.reason) && input.percent < c.legalPercent) return err('BELOW_LEGAL')
    const order = await commerce.order(c.orderId)
    if (!order) return err('NOT_FOUND')
    const rows = await claimTickets(c, order)
    // Показ перенесён/заменён на деле — полная стоимость со сбором, меньше нельзя.
    if (
      c.reason === 'EVENT_CHANGED' &&
      (input.percent < 100 || !input.includeFee) &&
      (await eventChangedOf(
        order,
        rows.map((r) => r.ticket),
      ))
    )
      return err('BELOW_LEGAL')
    // Процент — к билетам с положенным возвратом (акционный при «передумал» — 0, не возвращается).
    // Положенного нет ни по одному билету — решение театра сверх закона, ко всем билетам заявки.
    const due = rows.filter((r) => r.legalPercent > 0)
    const tickets = (due.length ? due : rows).map((r) => r.ticket)
    const comment = input.comment?.trim().slice(0, COMMENT_MAX) || null
    const result = await deps.staffRefund({
      staff: input.staff,
      orderNumber: order.number,
      ticketNumbers: tickets.map((t) => t.number),
      reason: `Заявка ${c.number}: ${CLAIM_REASON_LABELS[c.reason]}, ${input.percent}%${comment ? ` — ${comment}` : ''}`,
      includeFee: input.includeFee,
      percent: input.percent,
      clientKey: `claim-${c.id}`,
    })
    if (!result.ok) return err('REFUND_FAILED', result.error)
    const at = now()
    await claims.decide(
      c.id,
      {
        status: 'APPROVED',
        decidedPercent: input.percent,
        decisionComment: comment,
        decidedBy: input.staff.email ?? input.staff.staffId,
        decidedAt: at,
        refundId: result.refund.id,
      },
      at,
    )
    await notify(CLAIM_EVENT_KINDS.decided, c.id, at)
    deps.log.info('refund_claim.approved', { claim: c.number, percent: input.percent })
    return ok(await staffView((await claims.claim(c.id))!))
  }

  /** Отказать: обязательное объяснение — его увидит зритель. */
  async function reject(input: {
    staff: Extract<RefundActor, { kind: 'staff' }>
    claimId: string
    comment: string
  }): Promise<Result<StaffClaimView>> {
    const comment = input.comment.trim()
    if (comment.length < DECISION_MIN || comment.length > COMMENT_MAX)
      return err('DECISION_COMMENT')
    const c = await claims.claim(input.claimId)
    if (!c) return err('NOT_FOUND')
    if (c.status === 'SUBMITTED' && bySchedule(c.reason) && c.legalPercent > 0)
      return err('REFUND_DUE')
    // Причина «перенос/отмена/замена», и по данным показ действительно перенесён или заменён —
    // возврат положен, проверять нечего.
    if (c.status === 'SUBMITTED' && c.reason === 'EVENT_CHANGED') {
      const order = await commerce.order(c.orderId)
      const rows = await claimTickets(c, order)
      if (
        await eventChangedOf(
          order,
          rows.map((r) => r.ticket),
        )
      )
        return err('REFUND_DUE')
    }
    const at = now()
    const done = await claims.decide(
      c.id,
      {
        status: 'REJECTED',
        decidedPercent: null,
        decisionComment: comment,
        decidedBy: input.staff.email ?? input.staff.staffId,
        decidedAt: at,
        refundId: null,
      },
      at,
    )
    if (!done) return err('CLOSED')
    await notify(CLAIM_EVENT_KINDS.decided, c.id, at)
    deps.log.info('refund_claim.rejected', { claim: c.number })
    return ok(await staffView((await claims.claim(c.id))!))
  }

  /**
   * Удалить документы заявок, закрытых больше `DOCUMENT_RETENTION_MS` назад (152-ФЗ ст. 5 ч. 7:
   * не дольше, чем нужно для цели). Сначала файл, потом строка — сбой между шагами повторится
   * следующим запуском. Возвращает число удалённых файлов.
   */
  const purgeDocuments = () =>
    purgeClaimDocuments({ claims, files: deps.files, log: deps.log, now: now() })

  /**
   * Досрочно удалить документы заявки — зритель отозвал согласие на обработку сведений о
   * здоровье (152-ФЗ ст. 9 ч. 2, ст. 21 ч. 5). Права (администратор) проверяет вызывающий.
   * Заявка остаётся: решение по ней принимается без документов. Запись — в журнал действий.
   */
  async function purgeFilesOnConsentWithdrawal(input: {
    staff: Extract<RefundActor, { kind: 'staff' }>
    claimId: string
  }): Promise<Result<{ number: string; files: number }>> {
    const c = await claims.claim(input.claimId)
    if (!c) return err('NOT_FOUND')
    const count = await destroyClaimFiles({
      claims,
      files: deps.files,
      claimId: c.id,
      actor: `staff:${input.staff.staffId}`,
      basis: 'отзыв согласия на обработку сведений о состоянии здоровья',
      at: now(),
    })
    deps.log.info('refund_claim.documents_withdrawn', { claim: c.number, files: count })
    return ok({ number: c.number, files: count })
  }

  /** Документ заявки для сотрудника (права проверяет вызывающий). */
  async function fileForStaff(fileId: string) {
    const f = await claims.file(fileId)
    if (!f) return null
    return { file: f, bytes: await deps.files.read(f.storageKey) }
  }

  return {
    quote,
    submit,
    listForCustomer,
    addFile,
    cancel,
    listForStaff,
    approve,
    reject,
    purgeDocuments,
    purgeFilesOnConsentWithdrawal,
    fileForStaff,
  }
}

export type ClaimService = ReturnType<typeof createClaimService>
