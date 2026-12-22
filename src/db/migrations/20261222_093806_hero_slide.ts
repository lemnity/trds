import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "shows" ADD COLUMN "hero_slide" boolean;
  ALTER TABLE "shows" ADD COLUMN "hero_badge" varchar;
  ALTER TABLE "_shows_v" ADD COLUMN "version_hero_slide" boolean;
  ALTER TABLE "_shows_v" ADD COLUMN "version_hero_badge" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "shows" DROP COLUMN "hero_slide";
  ALTER TABLE "shows" DROP COLUMN "hero_badge";
  ALTER TABLE "_shows_v" DROP COLUMN "version_hero_slide";
  ALTER TABLE "_shows_v" DROP COLUMN "version_hero_badge";`)
}
