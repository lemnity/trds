import type { ClaimReason } from '@/modules/refunds/claims-policy'
import type { CLAIM_STATUSES } from '@/db/schema/commerce'
import type { AuditRow } from '@/modules/inventory/store'

export type ClaimStatus = (typeof CLAIM_STATUSES)[number]

export type ClaimRow = {
  id: string
  number: string
  orderId: string
  customerId: string
  reason: ClaimReason
  comment: string | null
  status: ClaimStatus
  startsAt: Date
  legalPercent: number
  basis: string
  includeFee: boolean
  documentRequired: boolean
  documentDeadline: Date | null
  decidedPercent: number | null
  decisionComment: string | null
  decidedBy: string | null
  decidedAt: Date | null
  refundId: string | null
  createdAt: Date
  updatedAt: Date
}

/** Билет заявки и что положено за него по закону (null — заявки до расчёта по билетам). */
export type ClaimTicketRow = { ticketId: string; legalPercent: number | null }

export type ClaimFileRow = {
  id: string
  claimId: string
  originalName: string
  mimeType: string
  sizeBytes: number
  storageKey: string
  uploadedAt: Date
}

export type ClaimDecision = Pick<
  ClaimRow,
  'status' | 'decidedPercent' | 'decisionComment' | 'decidedBy' | 'decidedAt' | 'refundId'
>

/** Хранилище заявок на возврат (PostgreSQL; в тестах и dev без базы — память). */
export interface ClaimStore {
  /** false — один из билетов уже в открытой заявке. */
  insertClaim(
    claim: ClaimRow,
    tickets: readonly { ticketId: string; legalPercent: number }[],
  ): Promise<boolean>
  claim(id: string): Promise<ClaimRow | null>
  ticketIds(claimId: string): Promise<string[]>
  claimTickets(claimId: string): Promise<ClaimTicketRow[]>
  /** Открытая заявка, в которой уже есть билет. */
  openClaimOfTicket(ticketId: string): Promise<ClaimRow | null>
  claimsOfCustomer(customerId: string, limit: number): Promise<ClaimRow[]>
  claimsByStatus(statuses: readonly ClaimStatus[], limit: number): Promise<ClaimRow[]>
  /** Условный переход из SUBMITTED; билеты заявки закрываются. false — уже решена. */
  decide(id: string, decision: ClaimDecision, at: Date): Promise<boolean>
  insertFile(file: ClaimFileRow): Promise<void>
  files(claimId: string): Promise<ClaimFileRow[]>
  file(id: string): Promise<ClaimFileRow | null>
  /** Файлы заявок, закрытых (решена или отменена) раньше `before`, — к удалению. */
  closedClaimFilesBefore(before: Date, limit: number): Promise<ClaimFileRow[]>
  deleteFile(id: string): Promise<void>
  /** Запись в журнал действий (`commerce_audit_log`): удаление документов и т. п. */
  insertAudit(row: AuditRow): Promise<void>
}

export function memoryClaimStore(): ClaimStore & { audit: AuditRow[] } {
  const claims = new Map<string, ClaimRow>()
  const tickets = new Map<
    string,
    { ticketId: string; legalPercent: number | null; open: boolean }[]
  >()
  const audit: AuditRow[] = []
  const files = new Map<string, ClaimFileRow>()
  const copy = <T extends object>(v: T): T => ({ ...v })
  return {
    audit,
    async insertClaim(claim, rows) {
      for (const { ticketId } of rows)
        for (const list of tickets.values())
          if (list.some((t) => t.ticketId === ticketId && t.open)) return false
      claims.set(claim.id, copy(claim))
      tickets.set(
        claim.id,
        rows.map((r) => ({ ticketId: r.ticketId, legalPercent: r.legalPercent, open: true })),
      )
      return true
    },
    async claim(id) {
      const c = claims.get(id)
      return c ? copy(c) : null
    },
    async ticketIds(claimId) {
      return (tickets.get(claimId) ?? []).map((t) => t.ticketId)
    },
    async claimTickets(claimId) {
      return (tickets.get(claimId) ?? []).map((t) => ({
        ticketId: t.ticketId,
        legalPercent: t.legalPercent,
      }))
    },
    async openClaimOfTicket(ticketId) {
      for (const [claimId, list] of tickets)
        if (list.some((t) => t.ticketId === ticketId && t.open)) return copy(claims.get(claimId)!)
      return null
    },
    async claimsOfCustomer(customerId, limit) {
      return [...claims.values()]
        .filter((c) => c.customerId === customerId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit)
        .map(copy)
    },
    async claimsByStatus(statuses, limit) {
      return [...claims.values()]
        .filter((c) => statuses.includes(c.status))
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, limit)
        .map(copy)
    },
    async decide(id, decision, at) {
      const c = claims.get(id)
      if (!c || c.status !== 'SUBMITTED') return false
      claims.set(id, { ...c, ...decision, updatedAt: at })
      for (const t of tickets.get(id) ?? []) t.open = false
      return true
    },
    async insertFile(file) {
      files.set(file.id, copy(file))
    },
    async files(claimId) {
      return [...files.values()]
        .filter((f) => f.claimId === claimId)
        .sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime())
        .map(copy)
    },
    async file(id) {
      const f = files.get(id)
      return f ? copy(f) : null
    },
    async closedClaimFilesBefore(before, limit) {
      return [...files.values()]
        .filter((f) => {
          const c = claims.get(f.claimId)
          return c && c.status !== 'SUBMITTED' && c.updatedAt.getTime() < before.getTime()
        })
        .slice(0, limit)
        .map(copy)
    },
    async deleteFile(id) {
      files.delete(id)
    },
    async insertAudit(row) {
      audit.push({ ...row })
    },
  }
}
