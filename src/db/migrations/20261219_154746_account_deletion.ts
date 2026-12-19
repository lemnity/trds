import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "accounts_customers" ADD COLUMN "deletion_requested_at" timestamp with time zone;
  ALTER TABLE "accounts_customers" ADD COLUMN "deleted_at" timestamp with time zone;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "accounts_customers" DROP COLUMN "deletion_requested_at";
  ALTER TABLE "accounts_customers" DROP COLUMN "deleted_at";`)
}
