import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "accounts_consents" ADD COLUMN "ip" text;
  ALTER TABLE "accounts_consents" ADD COLUMN "user_agent" text;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "accounts_consents" DROP COLUMN "ip";
  ALTER TABLE "accounts_consents" DROP COLUMN "user_agent";`)
}
