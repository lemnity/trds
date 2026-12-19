import { formatRub } from '@/lib/money'
import { bonusWord } from '@/modules/checkout'
import { PROMO_REFUND_NOTE } from '@/modules/shows'

import styles from './Checkout.module.css'

export type OrderLine = { key: string; title: string; totalKopecks: number; promo?: boolean }

type Props = {
  heading: string
  lines: OrderLine[]
  ticketCount: number
  /** Сервисный сбор за заказ; 0 — сбора нет, строки нет. */
  feeKopecks: number
  /** Оплачено подарочным сертификатом (из applyPayment); 0 — строки нет. */
  certificateKopecks?: number
  /** Списано бонусами (из applyPayment). */
  bonusKopecks: number
  /** Начислится после оплаты; null — гостю не начисляется, строку не показываем. */
  accrualKopecks: number | null
  /** К оплате деньгами (из applyBonus). */
  totalKopecks: number
}

/**
 * «Ваши места»: позиции, сервисный сбор (если театр его взимает), отдельными строками сертификат
 * и бонусы, сумма к оплате (референс заказчика). Сбор — отдельной строкой и входит в «К оплате»
 * (ЗоЗПП ст. 10).
 */
export function CheckoutSummary({
  heading,
  lines,
  ticketCount,
  feeKopecks,
  certificateKopecks = 0,
  bonusKopecks,
  accrualKopecks,
  totalKopecks,
}: Props) {
  // 1 бонус = 1 ₽; начисление и списание — целые рубли (applyBonus).
  const accrualCount = accrualKopecks === null ? 0 : Math.floor(accrualKopecks / 100)
  return (
    <aside className={styles.summary} aria-labelledby="checkout-summary">
      <h2 id="checkout-summary" className={styles.summaryTitle}>
        {heading}
      </h2>
      <ul className={styles.lines}>
        {lines.map((line) => (
          <li key={line.key} className={styles.line}>
            <span>
              {line.title}
              {line.promo && <span className={styles.placeholder}> · {PROMO_REFUND_NOTE}</span>}
            </span>
            <span className={styles.amount}>{formatRub(line.totalKopecks)}</span>
          </li>
        ))}
        {feeKopecks > 0 && (
          <li className={styles.line}>
            <span>Сервисный сбор × {ticketCount}</span>
            <span className={styles.amount}>{formatRub(feeKopecks)}</span>
          </li>
        )}
        {certificateKopecks > 0 && (
          <li className={styles.line}>
            <span>Сертификат</span>
            <span className={styles.amount}>−{formatRub(certificateKopecks)}</span>
          </li>
        )}
        {bonusKopecks > 0 && (
          <li className={styles.line}>
            <span>Бонусы</span>
            <span className={styles.amount}>−{formatRub(bonusKopecks)}</span>
          </li>
        )}
      </ul>
      <p className={styles.total}>
        <span>К оплате</span>
        <span className={styles.totalAmount}>{formatRub(totalKopecks)}</span>
      </p>
      {accrualKopecks !== null && (
        <p className={styles.accrual}>
          Начислится после оплаты: +{accrualCount} {bonusWord(accrualCount)}
        </p>
      )}
      <p className={styles.note}>Электронные билеты придут на почту сразу после оплаты.</p>
    </aside>
  )
}
