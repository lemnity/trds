import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_performances_sale_mode" AS ENUM('site', 'widget');
  CREATE TYPE "public"."enum__performances_v_version_sale_mode" AS ENUM('site', 'widget');
  ALTER TABLE "performances" ADD COLUMN "sale_mode" "enum_performances_sale_mode" DEFAULT 'site';
  ALTER TABLE "performances" ADD COLUMN "widget_url" varchar;
  ALTER TABLE "_performances_v" ADD COLUMN "version_sale_mode" "enum__performances_v_version_sale_mode" DEFAULT 'site';
  ALTER TABLE "_performances_v" ADD COLUMN "version_widget_url" varchar;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "performances" DROP COLUMN "sale_mode";
  ALTER TABLE "performances" DROP COLUMN "widget_url";
  ALTER TABLE "_performances_v" DROP COLUMN "version_sale_mode";
  ALTER TABLE "_performances_v" DROP COLUMN "version_widget_url";
  DROP TYPE "public"."enum_performances_sale_mode";
  DROP TYPE "public"."enum__performances_v_version_sale_mode";`)
}
