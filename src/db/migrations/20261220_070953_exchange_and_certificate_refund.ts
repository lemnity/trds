import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "wallet_certificate_moves" DROP CONSTRAINT "wallet_certificate_moves_sign";
  ALTER TABLE "wallet_certificates" ADD COLUMN "refund_requested_at" timestamp with time zone;
  ALTER TABLE "wallet_certificates" ADD COLUMN "refund_request_note" text;
  ALTER TABLE "wallet_certificates" ADD COLUMN "refund_requested_by" text;
  ALTER TABLE "wallet_certificates" ADD COLUMN "cash_refunded_at" timestamp with time zone;
  ALTER TABLE "wallet_certificates" ADD COLUMN "cash_refunded_by" text;
  ALTER TABLE "commerce_performance_cancellations" ADD COLUMN "mode" text DEFAULT 'REFUND' NOT NULL;
  ALTER TABLE "commerce_performance_cancellations" ADD COLUMN "choice_deadline" timestamp with time zone;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD COLUMN "exchanged_to" text;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD COLUMN "choice_at" timestamp with time zone;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD COLUMN "offer_sent_at" timestamp with time zone;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD COLUMN "reminder_sent_at" timestamp with time zone;
  ALTER TABLE "wallet_certificates" ADD CONSTRAINT "wallet_certificates_refund_request_shape" CHECK (("wallet_certificates"."refund_requested_at" IS NULL) = ("wallet_certificates"."refund_requested_by" IS NULL));
  ALTER TABLE "wallet_certificates" ADD CONSTRAINT "wallet_certificates_cash_refund_shape" CHECK (("wallet_certificates"."cash_refunded_at" IS NULL) = ("wallet_certificates"."cash_refunded_by" IS NULL) AND ("wallet_certificates"."cash_refunded_at" IS NULL OR "wallet_certificates"."refund_requested_at" IS NOT NULL));
  ALTER TABLE "wallet_certificate_moves" ADD CONSTRAINT "wallet_certificate_moves_sign" CHECK (CASE "wallet_certificate_moves"."kind" WHEN 'spend' THEN "wallet_certificate_moves"."amount_kopecks" < 0 WHEN 'release' THEN "wallet_certificate_moves"."amount_kopecks" > 0 WHEN 'refund' THEN "wallet_certificate_moves"."amount_kopecks" > 0 WHEN 'cash_refund' THEN "wallet_certificate_moves"."amount_kopecks" < 0 ELSE "wallet_certificate_moves"."amount_kopecks" = 0 END);
  ALTER TABLE "commerce_performance_cancellations" ADD CONSTRAINT "commerce_performance_cancellations_mode_shape" CHECK (("commerce_performance_cancellations"."mode" = 'EXCHANGE') = ("commerce_performance_cancellations"."choice_deadline" IS NOT NULL));
  ALTER TABLE "commerce_performance_cancellation_orders" ADD CONSTRAINT "commerce_perf_cancel_orders_exchange_shape" CHECK ("commerce_performance_cancellation_orders"."status" NOT IN ('EXCHANGING', 'EXCHANGED') OR "commerce_performance_cancellation_orders"."exchanged_to" IS NOT NULL);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Откат возможен только до первого возврата остатка сертификата деньгами: старое правило знаков
  // не знает движения cash_refund, а молча удалять записи о выплаченных деньгах нельзя.
  await db.execute(sql`
  DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM "wallet_certificate_moves" WHERE "kind" = 'cash_refund') THEN
      RAISE EXCEPTION 'Rollback refused: wallet_certificate_moves has cash_refund moves (certificate cash refunds already recorded). Roll back only before the first cash refund; the records must not be deleted.';
    END IF;
  END $$;`)
  await db.execute(sql`
   ALTER TABLE "wallet_certificates" DROP CONSTRAINT "wallet_certificates_refund_request_shape";
  ALTER TABLE "wallet_certificates" DROP CONSTRAINT "wallet_certificates_cash_refund_shape";
  ALTER TABLE "wallet_certificate_moves" DROP CONSTRAINT "wallet_certificate_moves_sign";
  ALTER TABLE "commerce_performance_cancellations" DROP CONSTRAINT "commerce_performance_cancellations_mode_shape";
  ALTER TABLE "commerce_performance_cancellation_orders" DROP CONSTRAINT "commerce_perf_cancel_orders_exchange_shape";
  ALTER TABLE "wallet_certificates" DROP COLUMN "refund_requested_at";
  ALTER TABLE "wallet_certificates" DROP COLUMN "refund_request_note";
  ALTER TABLE "wallet_certificates" DROP COLUMN "refund_requested_by";
  ALTER TABLE "wallet_certificates" DROP COLUMN "cash_refunded_at";
  ALTER TABLE "wallet_certificates" DROP COLUMN "cash_refunded_by";
  ALTER TABLE "commerce_performance_cancellations" DROP COLUMN "mode";
  ALTER TABLE "commerce_performance_cancellations" DROP COLUMN "choice_deadline";
  ALTER TABLE "commerce_performance_cancellation_orders" DROP COLUMN "exchanged_to";
  ALTER TABLE "commerce_performance_cancellation_orders" DROP COLUMN "choice_at";
  ALTER TABLE "commerce_performance_cancellation_orders" DROP COLUMN "offer_sent_at";
  ALTER TABLE "commerce_performance_cancellation_orders" DROP COLUMN "reminder_sent_at";
  ALTER TABLE "wallet_certificate_moves" ADD CONSTRAINT "wallet_certificate_moves_sign" CHECK (CASE "wallet_certificate_moves"."kind" WHEN 'spend' THEN "wallet_certificate_moves"."amount_kopecks" < 0 WHEN 'release' THEN "wallet_certificate_moves"."amount_kopecks" > 0 WHEN 'refund' THEN "wallet_certificate_moves"."amount_kopecks" > 0 ELSE "wallet_certificate_moves"."amount_kopecks" = 0 END);`)
}
