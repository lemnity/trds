import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "accounts_consents" ADD COLUMN "subject_ref" text;
  ALTER TABLE "commerce_refund_claim_tickets" ADD COLUMN "legal_percent" integer;
  ALTER TABLE "commerce_refund_claim_tickets" ADD CONSTRAINT "commerce_refund_claim_tickets_percent" CHECK ("commerce_refund_claim_tickets"."legal_percent" IS NULL OR "commerce_refund_claim_tickets"."legal_percent" BETWEEN 0 AND 100);`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "commerce_refund_claim_tickets" DROP CONSTRAINT "commerce_refund_claim_tickets_percent";
  ALTER TABLE "accounts_consents" DROP COLUMN "subject_ref";
  ALTER TABLE "commerce_refund_claim_tickets" DROP COLUMN "legal_percent";`)
}
