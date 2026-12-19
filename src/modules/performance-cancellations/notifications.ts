import {
  PermanentOutboxError,
  performanceCancelledEmail,
  type EmailProvider,
  type OutboxHandler,
} from '@/modules/email'
import type { CommerceStore } from '@/modules/inventory/store'
import { formatShowTime } from '@/modules/tickets/notifications'

import { CANCELLATION_EVENT_KIND } from './service'
import type { CancellationStore } from './store'

/**
 * Письмо зрителю об отмене показа и возврате (outbox `performance.cancelled`). В событии — только
 * код показа и id заказа; почта, номера билетов и суммы читаются из БД при отправке (суммы — из
 * открытого возврата: 100 % номинала + сбор). Обработчик только читает и отправляет.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function cancellationNotificationHandlers({
  cancellations,
  commerce,
  provider,
  siteUrl,
}: {
  cancellations: Pick<CancellationStore, 'cancellation' | 'orders'>
  commerce: Pick<CommerceStore, 'order' | 'tickets' | 'refund'>
  provider: EmailProvider
  siteUrl: string
}): Record<string, OutboxHandler> {
  const notice: OutboxHandler = async (item) => {
    const performanceId = item.payload.performanceId
    const orderId = item.payload.orderId
    if (typeof performanceId !== 'string' || typeof orderId !== 'string' || !UUID.test(orderId))
      throw new PermanentOutboxError('BAD_PAYLOAD')
    const cancellation = await cancellations.cancellation(performanceId)
    if (!cancellation) throw new PermanentOutboxError('CANCELLATION_NOT_FOUND')
    const row = (await cancellations.orders(performanceId)).find((r) => r.orderId === orderId)
    const order = await commerce.order(orderId)
    if (!row || !order) throw new PermanentOutboxError('ORDER_NOT_FOUND')
    const refund = row.refundId ? await commerce.refund(row.refundId) : null
    // Банк отказал, новый раунд ещё не открыт — «возвращаем» было бы неправдой. Ошибка временная:
    // outbox повторит позже (после «Повторить» в админке у строки будет новый возврат).
    if (!refund || refund.status === 'FAILED') throw new Error('REFUND_NOT_OPEN')
    const tickets = (await commerce.tickets(orderId))
      .filter((t) => t.performanceId === performanceId)
      .map((t) => t.number)
      .sort()
    await provider.send({
      to: order.email,
      ...performanceCancelledEmail({
        orderNumber: order.number,
        ticketNumbers: tickets,
        showTitle: cancellation.showTitle,
        when: formatShowTime(cancellation.startsAt.toISOString()),
        venue: cancellation.venueTitle,
        reason: cancellation.reason,
        publicNote: cancellation.publicNote,
        cashKopecks: refund.cashKopecks,
        feeKopecks: refund.feeKopecks,
        bonusKopecks: refund.bonusKopecks,
        certificateKopecks: refund.certificateKopecks,
        completed: refund.status === 'SUCCEEDED',
        accountUrl: `${siteUrl}/account#tickets`,
      }),
      idempotencyKey: item.dedupeKey,
    })
  }
  return { [CANCELLATION_EVENT_KIND]: notice }
}
