import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_performances_cancellation_status" AS ENUM('scheduled', 'cancelled');
  CREATE TYPE "public"."enum__performances_v_version_cancellation_status" AS ENUM('scheduled', 'cancelled');
  CREATE TABLE "wallet_certificate_moves" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"certificate_id" uuid NOT NULL,
  	"customer_id" uuid,
  	"kind" text NOT NULL,
  	"amount_kopecks" bigint NOT NULL,
  	"balance_after_kopecks" bigint NOT NULL,
  	"source_ref" text,
  	"related_move_id" uuid,
  	"idempotency_key" text NOT NULL,
  	"created_at" timestamp with time zone NOT NULL,
  	CONSTRAINT "wallet_certificate_moves_idempotency_key_unique" UNIQUE("idempotency_key"),
  	CONSTRAINT "wallet_certificate_moves_sign" CHECK (CASE "wallet_certificate_moves"."kind" WHEN 'spend' THEN "wallet_certificate_moves"."amount_kopecks" < 0 WHEN 'release' THEN "wallet_certificate_moves"."amount_kopecks" > 0 WHEN 'refund' THEN "wallet_certificate_moves"."amount_kopecks" > 0 ELSE "wallet_certificate_moves"."amount_kopecks" = 0 END),
  	CONSTRAINT "wallet_certificate_moves_balance" CHECK ("wallet_certificate_moves"."balance_after_kopecks" >= 0)
  );
  
  CREATE TABLE "commerce_performance_cancellations" (
  	"performance_id" text PRIMARY KEY NOT NULL,
  	"status" text NOT NULL,
  	"show_title" text NOT NULL,
  	"starts_at" timestamp with time zone NOT NULL,
  	"venue_title" text,
  	"reason" text NOT NULL,
  	"public_note" text,
  	"requested_by" text NOT NULL,
  	"staff_id" text NOT NULL,
  	"created_at" timestamp with time zone NOT NULL,
  	"updated_at" timestamp with time zone NOT NULL,
  	"finished_at" timestamp with time zone,
  	CONSTRAINT "commerce_performance_cancellations_finished_shape" CHECK (("commerce_performance_cancellations"."status" = 'DONE') = ("commerce_performance_cancellations"."finished_at" IS NOT NULL))
  );
  
  CREATE TABLE "commerce_performance_cancellation_orders" (
  	"performance_id" text NOT NULL,
  	"order_id" uuid NOT NULL,
  	"status" text NOT NULL,
  	"round" integer DEFAULT 0 NOT NULL,
  	"refund_id" uuid,
  	"cash_kopecks" bigint DEFAULT 0 NOT NULL,
  	"bonus_kopecks" bigint DEFAULT 0 NOT NULL,
  	"certificate_kopecks" bigint DEFAULT 0 NOT NULL,
  	"fee_kopecks" bigint DEFAULT 0 NOT NULL,
  	"attempts" integer DEFAULT 0 NOT NULL,
  	"next_attempt_at" timestamp with time zone,
  	"last_error" text,
  	"notified_at" timestamp with time zone,
  	"created_at" timestamp with time zone NOT NULL,
  	"updated_at" timestamp with time zone NOT NULL,
  	CONSTRAINT "commerce_perf_cancel_orders_pk" PRIMARY KEY("performance_id","order_id"),
  	CONSTRAINT "commerce_perf_cancel_orders_amounts" CHECK ("commerce_performance_cancellation_orders"."cash_kopecks" >= 0 AND "commerce_performance_cancellation_orders"."bonus_kopecks" >= 0 AND "commerce_performance_cancellation_orders"."certificate_kopecks" >= 0 AND "commerce_performance_cancellation_orders"."fee_kopecks" >= 0 AND "commerce_performance_cancellation_orders"."attempts" >= 0 AND "commerce_performance_cancellation_orders"."round" >= 0)
  );
  
  ALTER TABLE "commerce_orders" DROP CONSTRAINT "commerce_orders_amounts_nonneg";
  ALTER TABLE "commerce_orders" DROP CONSTRAINT "commerce_orders_bonus_within_gross";
  ALTER TABLE "commerce_orders" DROP CONSTRAINT "commerce_orders_cash_formula";
  ALTER TABLE "commerce_order_items" DROP CONSTRAINT "commerce_order_items_amounts";
  ALTER TABLE "commerce_order_items" DROP CONSTRAINT "commerce_order_items_cash";
  ALTER TABLE "commerce_tickets" DROP CONSTRAINT "commerce_tickets_amounts";
  ALTER TABLE "commerce_refunds" DROP CONSTRAINT "commerce_refunds_amounts";
  ALTER TABLE "commerce_refund_tickets" DROP CONSTRAINT "commerce_refund_tickets_amounts";
  ALTER TABLE "wallet_certificates" ADD COLUMN "remaining_kopecks" bigint;
  -- Сертификаты отдельно от бонусов (пункт 13 аудита). Активированный по старой схеме сертификат
  -- уже лежит бонусным лотом certificate:<id> в wallet_ledger — его остаток надо перенести вручную;
  -- молча угадывать не будем (на 20.12.2026 в production сертификатов нет).
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM "wallet_certificates" WHERE "status" = 'activated') THEN
      RAISE EXCEPTION 'wallet_certificates: есть активированные сертификаты старой схемы — перенесите остаток из wallet_ledger вручную';
    END IF;
  END $$;
  UPDATE "wallet_certificates" SET "remaining_kopecks" = "amount_kopecks";
  ALTER TABLE "wallet_certificates" ALTER COLUMN "remaining_kopecks" SET NOT NULL;
  ALTER TABLE "wallet_certificates" ADD COLUMN "usable_until" timestamp with time zone;
  ALTER TABLE "wallet_certificates" ADD COLUMN "detached_at" timestamp with time zone;
  ALTER TABLE "commerce_orders" ADD COLUMN "certificate_kopecks" bigint DEFAULT 0 NOT NULL;
  ALTER TABLE "commerce_order_items" ADD COLUMN "age_limit_snapshot" integer;
  ALTER TABLE "commerce_order_items" ADD COLUMN "line_certificate_kopecks" bigint DEFAULT 0 NOT NULL;
  ALTER TABLE "commerce_tickets" ADD COLUMN "certificate_kopecks" bigint DEFAULT 0 NOT NULL;
  ALTER TABLE "commerce_refunds" ADD COLUMN "certificate_kopecks" bigint DEFAULT 0 NOT NULL;
  ALTER TABLE "commerce_refund_tickets" ADD COLUMN "certificate_kopecks" bigint DEFAULT 0 NOT NULL;
  ALTER TABLE "performances" ADD COLUMN "cancellation_status" "enum_performances_cancellation_status" DEFAULT 'scheduled';
  ALTER TABLE "performances" ADD COLUMN "cancellation_cancelled_at" timestamp(3) with time zone;
  ALTER TABLE "performances" ADD COLUMN "cancellation_reason" varchar;
  ALTER TABLE "performances" ADD COLUMN "cancellation_public_note" varchar;
  ALTER TABLE "_performances_v" ADD COLUMN "version_cancellation_status" "enum__performances_v_version_cancellation_status" DEFAULT 'scheduled';
  ALTER TABLE "_performances_v" ADD COLUMN "version_cancellation_cancelled_at" timestamp(3) with time zone;
  ALTER TABLE "_performances_v" ADD COLUMN "version_cancellation_reason" varchar;
  ALTER TABLE "_performances_v" ADD COLUMN "version_cancellation_public_note" varchar;
  ALTER TABLE "site_settings" ADD COLUMN "sales_service_fee_rub" numeric;
  ALTER TABLE "_site_settings_v" ADD COLUMN "version_sales_service_fee_rub" numeric;
  ALTER TABLE "wallet_certificate_moves" ADD CONSTRAINT "wallet_certificate_moves_certificate_id_wallet_certificates_id_fk" FOREIGN KEY ("certificate_id") REFERENCES "public"."wallet_certificates"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "wallet_certificate_moves" ADD CONSTRAINT "wallet_certificate_moves_customer_id_accounts_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."accounts_customers"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "wallet_certificate_moves" ADD CONSTRAINT "wallet_certificate_moves_related_move_id_wallet_certificate_moves_id_fk" FOREIGN KEY ("related_move_id") REFERENCES "public"."wallet_certificate_moves"("id") ON DELETE no action ON UPDATE no action;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD CONSTRAINT "commerce_perf_cancel_orders_cancellation_fk" FOREIGN KEY ("performance_id") REFERENCES "public"."commerce_performance_cancellations"("performance_id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD CONSTRAINT "commerce_perf_cancel_orders_order_fk" FOREIGN KEY ("order_id") REFERENCES "public"."commerce_orders"("id") ON DELETE restrict ON UPDATE no action;
  ALTER TABLE "commerce_performance_cancellation_orders" ADD CONSTRAINT "commerce_perf_cancel_orders_refund_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."commerce_refunds"("id") ON DELETE restrict ON UPDATE no action;
  CREATE INDEX "wallet_certificate_moves_certificate_idx" ON "wallet_certificate_moves" USING btree ("certificate_id","created_at");
  CREATE INDEX "wallet_certificate_moves_source_idx" ON "wallet_certificate_moves" USING btree ("source_ref");
  CREATE INDEX "commerce_performance_cancellations_status_idx" ON "commerce_performance_cancellations" USING btree ("status","updated_at");
  CREATE INDEX "commerce_perf_cancel_orders_status_idx" ON "commerce_performance_cancellation_orders" USING btree ("status","next_attempt_at");
  CREATE INDEX "commerce_perf_cancel_orders_order_idx" ON "commerce_performance_cancellation_orders" USING btree ("order_id");
  ALTER TABLE "wallet_certificates" ADD CONSTRAINT "wallet_certificates_remaining" CHECK ("wallet_certificates"."remaining_kopecks" >= 0 AND "wallet_certificates"."remaining_kopecks" <= "wallet_certificates"."amount_kopecks");
  ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_amounts_nonneg" CHECK ("commerce_orders"."gross_kopecks" >= 0 AND "commerce_orders"."bonus_kopecks" >= 0 AND "commerce_orders"."certificate_kopecks" >= 0 AND "commerce_orders"."fee_kopecks" >= 0 AND "commerce_orders"."cash_kopecks" >= 0);
  ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_bonus_within_gross" CHECK ("commerce_orders"."bonus_kopecks" + "commerce_orders"."certificate_kopecks" <= "commerce_orders"."gross_kopecks");
  ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_cash_formula" CHECK ("commerce_orders"."cash_kopecks" = "commerce_orders"."gross_kopecks" - "commerce_orders"."bonus_kopecks" - "commerce_orders"."certificate_kopecks" + "commerce_orders"."fee_kopecks");
  ALTER TABLE "commerce_order_items" ADD CONSTRAINT "commerce_order_items_amounts" CHECK ("commerce_order_items"."unit_price_kopecks" >= 0 AND "commerce_order_items"."line_bonus_kopecks" >= 0 AND "commerce_order_items"."line_certificate_kopecks" >= 0 AND "commerce_order_items"."line_fee_kopecks" >= 0);
  ALTER TABLE "commerce_order_items" ADD CONSTRAINT "commerce_order_items_cash" CHECK ("commerce_order_items"."line_bonus_kopecks" + "commerce_order_items"."line_certificate_kopecks" <= "commerce_order_items"."line_gross_kopecks" AND "commerce_order_items"."line_cash_kopecks" = "commerce_order_items"."line_gross_kopecks" - "commerce_order_items"."line_bonus_kopecks" - "commerce_order_items"."line_certificate_kopecks");
  ALTER TABLE "commerce_tickets" ADD CONSTRAINT "commerce_tickets_amounts" CHECK ("commerce_tickets"."price_kopecks" >= 0 AND "commerce_tickets"."bonus_kopecks" >= 0 AND "commerce_tickets"."certificate_kopecks" >= 0 AND "commerce_tickets"."fee_kopecks" >= 0 AND "commerce_tickets"."bonus_kopecks" + "commerce_tickets"."certificate_kopecks" <= "commerce_tickets"."price_kopecks" AND "commerce_tickets"."cash_kopecks" = "commerce_tickets"."price_kopecks" - "commerce_tickets"."bonus_kopecks" - "commerce_tickets"."certificate_kopecks");
  ALTER TABLE "commerce_refunds" ADD CONSTRAINT "commerce_refunds_amounts" CHECK ("commerce_refunds"."cash_kopecks" >= 0 AND "commerce_refunds"."bonus_kopecks" >= 0 AND "commerce_refunds"."certificate_kopecks" >= 0 AND "commerce_refunds"."fee_kopecks" >= 0 AND "commerce_refunds"."fee_kopecks" <= "commerce_refunds"."cash_kopecks" AND "commerce_refunds"."bonus_reversal_kopecks" >= 0);
  ALTER TABLE "commerce_refund_tickets" ADD CONSTRAINT "commerce_refund_tickets_amounts" CHECK ("commerce_refund_tickets"."cash_kopecks" >= 0 AND "commerce_refund_tickets"."bonus_kopecks" >= 0 AND "commerce_refund_tickets"."certificate_kopecks" >= 0 AND "commerce_refund_tickets"."fee_kopecks" >= 0);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "wallet_certificate_moves" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "commerce_performance_cancellations" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "commerce_performance_cancellation_orders" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "wallet_certificate_moves" CASCADE;
  DROP TABLE "commerce_performance_cancellations" CASCADE;
  DROP TABLE "commerce_performance_cancellation_orders" CASCADE;
  ALTER TABLE "wallet_certificates" DROP CONSTRAINT "wallet_certificates_remaining";
  ALTER TABLE "commerce_orders" DROP CONSTRAINT "commerce_orders_amounts_nonneg";
  ALTER TABLE "commerce_orders" DROP CONSTRAINT "commerce_orders_bonus_within_gross";
  ALTER TABLE "commerce_orders" DROP CONSTRAINT "commerce_orders_cash_formula";
  ALTER TABLE "commerce_order_items" DROP CONSTRAINT "commerce_order_items_amounts";
  ALTER TABLE "commerce_order_items" DROP CONSTRAINT "commerce_order_items_cash";
  ALTER TABLE "commerce_tickets" DROP CONSTRAINT "commerce_tickets_amounts";
  ALTER TABLE "commerce_refunds" DROP CONSTRAINT "commerce_refunds_amounts";
  ALTER TABLE "commerce_refund_tickets" DROP CONSTRAINT "commerce_refund_tickets_amounts";
  ALTER TABLE "wallet_certificates" DROP COLUMN "remaining_kopecks";
  ALTER TABLE "wallet_certificates" DROP COLUMN "usable_until";
  ALTER TABLE "wallet_certificates" DROP COLUMN "detached_at";
  ALTER TABLE "commerce_orders" DROP COLUMN "certificate_kopecks";
  ALTER TABLE "commerce_order_items" DROP COLUMN "age_limit_snapshot";
  ALTER TABLE "commerce_order_items" DROP COLUMN "line_certificate_kopecks";
  ALTER TABLE "commerce_tickets" DROP COLUMN "certificate_kopecks";
  ALTER TABLE "commerce_refunds" DROP COLUMN "certificate_kopecks";
  ALTER TABLE "commerce_refund_tickets" DROP COLUMN "certificate_kopecks";
  ALTER TABLE "performances" DROP COLUMN "cancellation_status";
  ALTER TABLE "performances" DROP COLUMN "cancellation_cancelled_at";
  ALTER TABLE "performances" DROP COLUMN "cancellation_reason";
  ALTER TABLE "performances" DROP COLUMN "cancellation_public_note";
  ALTER TABLE "_performances_v" DROP COLUMN "version_cancellation_status";
  ALTER TABLE "_performances_v" DROP COLUMN "version_cancellation_cancelled_at";
  ALTER TABLE "_performances_v" DROP COLUMN "version_cancellation_reason";
  ALTER TABLE "_performances_v" DROP COLUMN "version_cancellation_public_note";
  ALTER TABLE "site_settings" DROP COLUMN "sales_service_fee_rub";
  ALTER TABLE "_site_settings_v" DROP COLUMN "version_sales_service_fee_rub";
  ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_amounts_nonneg" CHECK ("commerce_orders"."gross_kopecks" >= 0 AND "commerce_orders"."bonus_kopecks" >= 0 AND "commerce_orders"."fee_kopecks" >= 0 AND "commerce_orders"."cash_kopecks" >= 0);
  ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_bonus_within_gross" CHECK ("commerce_orders"."bonus_kopecks" <= "commerce_orders"."gross_kopecks");
  ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_cash_formula" CHECK ("commerce_orders"."cash_kopecks" = "commerce_orders"."gross_kopecks" - "commerce_orders"."bonus_kopecks" + "commerce_orders"."fee_kopecks");
  ALTER TABLE "commerce_order_items" ADD CONSTRAINT "commerce_order_items_amounts" CHECK ("commerce_order_items"."unit_price_kopecks" >= 0 AND "commerce_order_items"."line_bonus_kopecks" >= 0 AND "commerce_order_items"."line_fee_kopecks" >= 0);
  ALTER TABLE "commerce_order_items" ADD CONSTRAINT "commerce_order_items_cash" CHECK ("commerce_order_items"."line_bonus_kopecks" <= "commerce_order_items"."line_gross_kopecks" AND "commerce_order_items"."line_cash_kopecks" = "commerce_order_items"."line_gross_kopecks" - "commerce_order_items"."line_bonus_kopecks");
  ALTER TABLE "commerce_tickets" ADD CONSTRAINT "commerce_tickets_amounts" CHECK ("commerce_tickets"."price_kopecks" >= 0 AND "commerce_tickets"."bonus_kopecks" >= 0 AND "commerce_tickets"."fee_kopecks" >= 0 AND "commerce_tickets"."bonus_kopecks" <= "commerce_tickets"."price_kopecks" AND "commerce_tickets"."cash_kopecks" = "commerce_tickets"."price_kopecks" - "commerce_tickets"."bonus_kopecks");
  ALTER TABLE "commerce_refunds" ADD CONSTRAINT "commerce_refunds_amounts" CHECK ("commerce_refunds"."cash_kopecks" >= 0 AND "commerce_refunds"."bonus_kopecks" >= 0 AND "commerce_refunds"."fee_kopecks" >= 0 AND "commerce_refunds"."fee_kopecks" <= "commerce_refunds"."cash_kopecks" AND "commerce_refunds"."bonus_reversal_kopecks" >= 0);
  ALTER TABLE "commerce_refund_tickets" ADD CONSTRAINT "commerce_refund_tickets_amounts" CHECK ("commerce_refund_tickets"."cash_kopecks" >= 0 AND "commerce_refund_tickets"."bonus_kopecks" >= 0 AND "commerce_refund_tickets"."fee_kopecks" >= 0);
  DROP TYPE "public"."enum_performances_cancellation_status";
  DROP TYPE "public"."enum__performances_v_version_cancellation_status";`)
}
