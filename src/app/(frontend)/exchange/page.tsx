import type { Metadata } from 'next'
import { Suspense } from 'react'

import { ExchangeChoice } from '@/components/exchange/ExchangeChoice'
import { cardClass } from '@/components/ui/card'

import styles from '../checkout/[performanceId]/checkout.module.css'

export const metadata: Metadata = {
  title: 'Отмена показа: обмен или возврат',
  robots: { index: false, follow: false },
  // Личная ссылка из письма: не передавать её другим сайтам в Referer.
  referrer: 'no-referrer',
}

/**
 * Выбор зрителя после отмены показа театром: обменять билеты на другой показ или вернуть деньги.
 * Ссылка — из письма (`?token=…`, подписанная, без входа); всё состояние — с сервера.
 */
export default function ExchangePage() {
  return (
    <div className={`container ${styles.page}`}>
      <section className={cardClass(styles.panel)} aria-labelledby="exchange-title">
        <p className={styles.eyebrow}>Билетная касса</p>
        <h1 id="exchange-title" className={styles.title}>
          Показ отменён
        </h1>
        <div className={styles.result}>
          <Suspense>
            <ExchangeChoice />
          </Suspense>
        </div>
      </section>
    </div>
  )
}
