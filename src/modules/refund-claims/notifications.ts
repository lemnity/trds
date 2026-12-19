import {
  PermanentOutboxError,
  refundClaimDecisionEmail,
  refundClaimNewEmail,
  type EmailProvider,
  type OutboxHandler,
} from '@/modules/email'
import type { CommerceStore } from '@/modules/inventory/store'
import { CLAIM_REASON_LABELS } from '@/modules/refunds/claims-policy'

import { CLAIM_EVENT_KINDS } from './service'
import type { ClaimStore } from './store'

/**
 * Письма по заявкам на возврат (outbox): зрителю — решение (одобрена с суммой или отказ с
 * объяснением), театру — новая заявка в очереди. В событии только id заявки; почта, суммы и
 * спектакль читаются из БД при отправке. Сумма одобренной заявки — из созданного возврата
 * (сотрудник мог выбрать процент и сбор не по закону).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const claimIdFrom = (value: unknown, fallback: string) => {
  const id = typeof value === 'string' ? value : fallback
  if (!UUID.test(id)) throw new PermanentOutboxError('BAD_PAYLOAD')
  return id
}

export function claimNotificationHandlers({
  claims,
  commerce,
  provider,
  siteUrl,
  theatreEmail,
}: {
  claims: Pick<ClaimStore, 'claim' | 'ticketIds'>
  commerce: Pick<CommerceStore, 'order' | 'tickets' | 'items' | 'refund'>
  provider: EmailProvider
  siteUrl: string
  /** Почта театра для уведомлений (THEATRE_NOTIFY_EMAIL); нет — письма театру не шлём. */
  theatreEmail: string | null
}): Record<string, OutboxHandler> {
  const details = async (claimId: string) => {
    const claim = await claims.claim(claimId)
    if (!claim) throw new PermanentOutboxError('CLAIM_NOT_FOUND')
    const order = await commerce.order(claim.orderId)
    if (!order) throw new PermanentOutboxError('ORDER_NOT_FOUND')
    const ids = await claims.ticketIds(claim.id)
    const tickets = (await commerce.tickets(order.id)).filter((t) => ids.includes(t.id))
    const items = await commerce.items(order.id)
    const showTitle =
      items.find((i) => tickets.some((t) => t.orderItemId === i.id))?.showTitleSnapshot ?? null
    return { claim, order, tickets, showTitle }
  }

  const decided: OutboxHandler = async (item) => {
    const { claim, order, tickets, showTitle } = await details(
      claimIdFrom(item.payload.claimId, item.aggregateId),
    )
    if (claim.status !== 'APPROVED' && claim.status !== 'REJECTED')
      throw new PermanentOutboxError('CLAIM_NOT_DECIDED')
    const refund = claim.refundId ? await commerce.refund(claim.refundId) : null
    await provider.send({
      to: order.email,
      ...refundClaimDecisionEmail({
        claimNumber: claim.number,
        orderNumber: order.number,
        ticketNumbers: tickets.map((t) => t.number).sort(),
        showTitle,
        decision: claim.status,
        percent: claim.decidedPercent,
        cashKopecks: refund?.cashKopecks ?? 0,
        bonusKopecks: refund?.bonusKopecks ?? 0,
        certificateKopecks: refund?.certificateKopecks ?? 0,
        comment: claim.decisionComment,
        accountUrl: `${siteUrl}/account`,
      }),
      idempotencyKey: item.dedupeKey,
    })
  }

  const handlers: Record<string, OutboxHandler> = { [CLAIM_EVENT_KINDS.decided]: decided }
  if (theatreEmail)
    handlers[CLAIM_EVENT_KINDS.submitted] = async (item) => {
      const { claim, showTitle } = await details(
        claimIdFrom(item.payload.claimId, item.aggregateId),
      )
      await provider.send({
        to: theatreEmail,
        ...refundClaimNewEmail({
          claimNumber: claim.number,
          reasonLabel: CLAIM_REASON_LABELS[claim.reason],
          legalPercent: claim.legalPercent,
          documentRequired: claim.documentRequired,
          showTitle,
          adminUrl: `${siteUrl}/admin/refunds`,
        }),
        idempotencyKey: item.dedupeKey,
      })
    }
  return handlers
}
