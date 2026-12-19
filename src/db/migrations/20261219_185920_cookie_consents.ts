import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "accounts_cookie_consents" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"version" text NOT NULL,
  	"analytics" boolean NOT NULL,
  	"decided_at" timestamp with time zone NOT NULL,
  	"ip" text,
  	"user_agent" text
  );
  
  CREATE INDEX "accounts_cookie_consents_decided_idx" ON "accounts_cookie_consents" USING btree ("decided_at");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "accounts_cookie_consents" CASCADE;`)
}
