import { sql } from '@payloadcms/db-postgres/drizzle'
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from '@payloadcms/db-postgres/drizzle/pg-core'

import { customers } from './accounts'

/**
 * Бонусный кошелёк зрителя (T-060…T-063, T-066, PRD §5.6, §5.8): журнал бонусов, подарочные
 * сертификаты, рефералы. Подключаются к схеме Payload через `beforeSchemaInit` (payload.config.ts),
 * как таблицы кабинета. Это не коллекции CMS: сотрудники не правят суммы руками (docs/rules.md §2).
 */

// `release` — компенсация списания по несостоявшемуся заказу; `refund` — возврат потраченных
// бонусов при возврате билета; `reversal` — сторно начисления 3% (text без CHECK — миграция не нужна).
const LEDGER_KINDS = [
  'purchase',
  'referral',
  'certificate',
  'spend',
  'release',
  'expire',
  'manual',
  'refund',
  'reversal',
] as const

/**
 * Журнал бонусов — только добавление. Положительная строка — «лот» начисления со своим сроком;
 * `lot_remaining_kopecks` — единственное изменяемое поле: его только уменьшают условным UPDATE
 * (списание, сгорание). Строки не удаляются и не правятся; коррекции — новыми строками.
 */
export const walletLedger = pgTable(
  'wallet_ledger',
  {
    id: uuid('id').primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: LEDGER_KINDS }).notNull(),
    /** Со знаком: начисление > 0, списание и сгорание < 0. */
    amountKopecks: bigint('amount_kopecks', { mode: 'number' }).notNull(),
    /** Остаток лота (только у начислений). */
    lotRemainingKopecks: bigint('lot_remaining_kopecks', { mode: 'number' }),
    /** Дата сгорания лота (только у начислений). */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    /** Источник: номер заказа, id сертификата, id приглашённого, id лота. */
    sourceRef: text('source_ref'),
    /** Ключ идемпотентности операции: повтор события не создаёт вторую строку. */
    idempotencyKey: text('idempotency_key').notNull().unique(),
    /** Исходная строка (лот для сгорания, операция для компенсации). */
    relatedEntryId: uuid('related_entry_id').references((): AnyPgColumn => walletLedger.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('wallet_ledger_customer_expires_idx').on(t.customerId, t.expiresAt),
    index('wallet_ledger_customer_created_idx').on(t.customerId, t.createdAt),
    check('wallet_ledger_amount_nonzero', sql`${t.amountKopecks} <> 0`),
    check(
      'wallet_ledger_lot_shape',
      sql`(${t.amountKopecks} > 0) = (${t.lotRemainingKopecks} IS NOT NULL AND ${t.expiresAt} IS NOT NULL)`,
    ),
    check(
      'wallet_ledger_lot_remaining',
      sql`${t.lotRemainingKopecks} IS NULL OR (${t.lotRemainingKopecks} >= 0 AND ${t.lotRemainingKopecks} <= ${t.amountKopecks})`,
    ),
  ],
)

/** Из каких лотов сделано списание — для возвратов (T-064). Только добавление. */
export const walletSpendAllocations = pgTable(
  'wallet_spend_allocations',
  {
    id: uuid('id').primaryKey(),
    spendEntryId: uuid('spend_entry_id')
      .notNull()
      .references(() => walletLedger.id, { onDelete: 'restrict' }),
    lotEntryId: uuid('lot_entry_id')
      .notNull()
      .references(() => walletLedger.id, { onDelete: 'restrict' }),
    kopecks: bigint('kopecks', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('wallet_spend_allocations_spend_idx').on(t.spendEntryId),
    check('wallet_spend_allocations_positive', sql`${t.kopecks} > 0`),
  ],
)

/**
 * Подарочные сертификаты. Полный номер не хранится: только HMAC-хеш канонической формы
 * и последние 4 символа. Активация — один условный переход issued → activated.
 *
 * Сертификат — отдельный счёт, не бонусы (пункт 13 юридического аудита): деньги за него —
 * предоплата покупателя. Остаток (`remaining_kopecks`) живёт в строке сертификата, а не в журнале
 * бонусов: он не сгорает по сроку бонусов и при удалении кабинета остаётся за кодом сертификата
 * (сертификат снова `issued` без покупателя, `detached_at` — когда отвязан), чтобы владелец мог
 * активировать его на новый кабинет. Движения остатка — `wallet_certificate_moves`.
 */
export const walletCertificates = pgTable(
  'wallet_certificates',
  {
    id: uuid('id').primaryKey(),
    /** Открытый порядковый номер (С-000123) — выдаёт последовательность БД. */
    serial: integer('serial').generatedAlwaysAsIdentity().notNull().unique(),
    codeHash: text('code_hash').notNull().unique(),
    last4: text('last4').notNull(),
    amountKopecks: bigint('amount_kopecks', { mode: 'number' }).notNull(),
    status: text('status', { enum: ['issued', 'activated', 'annulled'] }).notNull(),
    /**
     * Срок действия, указанный в самом сертификате: до него можно активировать и платить.
     * null — срок считается от активации (CERTIFICATE_RULES.lifetimeDays, `usable_until`).
     */
    validUntil: timestamp('valid_until', { withTimezone: true }),
    /** Остаток, которым можно платить за билеты. При выпуске — номинал. */
    remainingKopecks: bigint('remaining_kopecks', { mode: 'number' }).notNull(),
    /**
     * До какого момента остатком можно платить; ставится при первой активации. Меняется только
     * возвратом на сертификат: продлевается до «возврат + CERTIFICATE_RULES.refundGraceDays»
     * (новый срок записан в движении `refund`, `usable_until_after`).
     */
    usableUntil: timestamp('usable_until', { withTimezone: true }),
    /** Когда сертификат отвязан от удалённого кабинета (остаток сохранён за кодом). */
    detachedAt: timestamp('detached_at', { withTimezone: true }),
    /**
     * Возврат остатка деньгами по письменному заявлению владельца (ЗоЗПП ст. 32): дата заявления
     * (начало дня по Москве). Пока поле заполнено, сертификатом нельзя платить и его нельзя
     * активировать; ответ — в 10 дней от этой даты. Отмена заявления (владелец передумал) очищает
     * поля заявления, пока деньги не возвращены.
     */
    refundRequestedAt: timestamp('refund_requested_at', { withTimezone: true }),
    /** Способ связи с владельцем / комментарий сотрудника — без паспортных данных и реквизитов. */
    refundRequestNote: text('refund_request_note'),
    /** Кто зарегистрировал заявление: `admin-users:<id>`. */
    refundRequestedBy: text('refund_requested_by'),
    /**
     * Когда сотрудник отметил «деньги возвращены» (сам перевод — вне сайта); остаток списан
     * движением `cash_refund`. Сертификат закрыт: заявление не отменить, платить им нельзя.
     */
    cashRefundedAt: timestamp('cash_refunded_at', { withTimezone: true }),
    /** Кто отметил возврат денег: `admin-users:<id>`. */
    cashRefundedBy: text('cash_refunded_by'),
    issuedBy: text('issued_by').notNull(),
    comment: text('comment'),
    activatedByCustomer: uuid('activated_by_customer').references(() => customers.id, {
      onDelete: 'restrict',
    }),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('wallet_certificates_customer_idx').on(t.activatedByCustomer),
    check('wallet_certificates_amount_positive', sql`${t.amountKopecks} > 0`),
    check(
      'wallet_certificates_remaining',
      sql`${t.remainingKopecks} >= 0 AND ${t.remainingKopecks} <= ${t.amountKopecks}`,
    ),
    check(
      'wallet_certificates_activation_shape',
      sql`(${t.status} = 'activated') = (${t.activatedByCustomer} IS NOT NULL AND ${t.activatedAt} IS NOT NULL)`,
    ),
    check(
      'wallet_certificates_refund_request_shape',
      sql`(${t.refundRequestedAt} IS NULL) = (${t.refundRequestedBy} IS NULL)`,
    ),
    check(
      'wallet_certificates_cash_refund_shape',
      sql`(${t.cashRefundedAt} IS NULL) = (${t.cashRefundedBy} IS NULL) AND (${t.cashRefundedAt} IS NULL OR ${t.refundRequestedAt} IS NOT NULL)`,
    ),
  ],
)

const CERTIFICATE_MOVE_KINDS = [
  'activate',
  'spend',
  'release',
  'refund',
  'detach',
  'cash_refund',
] as const

/**
 * Движения остатка сертификата — только добавление: активация (на чей кабинет), оплата заказа,
 * компенсация несостоявшегося заказа, возврат доли билета на сертификат, отвязка при удалении
 * кабинета, возврат остатка деньгами по заявлению (`cash_refund`). `amount_kopecks` со знаком
 * (оплата и возврат деньгами < 0; компенсация и возврат на сертификат > 0; активация и отвязка —
 * 0), `balance_after_kopecks` — остаток после движения.
 */
export const walletCertificateMoves = pgTable(
  'wallet_certificate_moves',
  {
    id: uuid('id').primaryKey(),
    certificateId: uuid('certificate_id')
      .notNull()
      .references(() => walletCertificates.id, { onDelete: 'restrict' }),
    /** Чей кабинет (обезличенный после удаления остаётся тем же id). */
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: CERTIFICATE_MOVE_KINDS }).notNull(),
    amountKopecks: bigint('amount_kopecks', { mode: 'number' }).notNull(),
    balanceAfterKopecks: bigint('balance_after_kopecks', { mode: 'number' }).notNull(),
    /** Заказ (`<orderId>` или `<orderId>:late`) или id возврата. */
    sourceRef: text('source_ref'),
    /** Исходное списание (для компенсации и возврата). */
    relatedMoveId: uuid('related_move_id').references((): AnyPgColumn => walletCertificateMoves.id),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    /**
     * Возврат, продливший срок сертификата: новый `usable_until`. null — срок не менялся
     * (у остальных движений всегда null).
     */
    usableUntilAfter: timestamp('usable_until_after', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('wallet_certificate_moves_certificate_idx').on(t.certificateId, t.createdAt),
    index('wallet_certificate_moves_source_idx').on(t.sourceRef),
    check(
      'wallet_certificate_moves_sign',
      sql`CASE ${t.kind} WHEN 'spend' THEN ${t.amountKopecks} < 0 WHEN 'release' THEN ${t.amountKopecks} > 0 WHEN 'refund' THEN ${t.amountKopecks} > 0 WHEN 'cash_refund' THEN ${t.amountKopecks} < 0 ELSE ${t.amountKopecks} = 0 END`,
    ),
    check('wallet_certificate_moves_balance', sql`${t.balanceAfterKopecks} >= 0`),
  ],
)

/** Код приглашения зрителя — один на покупателя. */
export const walletReferralCodes = pgTable('wallet_referral_codes', {
  customerId: uuid('customer_id')
    .primaryKey()
    .references(() => customers.id, { onDelete: 'cascade' }),
  code: text('code').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
})

/**
 * Приглашённые: каждый покупатель привязан не более чем к одному пригласившему, себя
 * пригласить нельзя. `qualified_at` — подтверждённая покупка друга; снимается, если покупку
 * вернули целиком до награды за его тройку (T-062), и ставится снова следующей покупкой.
 */
export const walletReferrals = pgTable(
  'wallet_referrals',
  {
    id: uuid('id').primaryKey(),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'restrict' }),
    referredCustomerId: uuid('referred_customer_id')
      .notNull()
      .unique()
      .references(() => customers.id, { onDelete: 'restrict' }),
    attachedAt: timestamp('attached_at', { withTimezone: true }).notNull(),
    qualifiedAt: timestamp('qualified_at', { withTimezone: true }),
    /** Награда за тройку, в которую засчитан друг (у всех троих); после неё друга не снимают. */
    rewardEntryId: uuid('reward_entry_id').references(() => walletLedger.id),
  },
  (t) => [
    index('wallet_referrals_referrer_idx').on(t.referrerId, t.qualifiedAt),
    check('wallet_referrals_not_self', sql`${t.referrerId} <> ${t.referredCustomerId}`),
  ],
)

export const walletTables = {
  wallet_ledger: walletLedger,
  wallet_spend_allocations: walletSpendAllocations,
  wallet_certificates: walletCertificates,
  wallet_certificate_moves: walletCertificateMoves,
  wallet_referral_codes: walletReferralCodes,
  wallet_referrals: walletReferrals,
}
