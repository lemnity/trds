import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "shows" ADD COLUMN "intermission" boolean DEFAULT false;
  ALTER TABLE "_shows_v" ADD COLUMN "version_intermission" boolean DEFAULT false;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "shows" DROP COLUMN "intermission";
  ALTER TABLE "_shows_v" DROP COLUMN "version_intermission";`)
}
