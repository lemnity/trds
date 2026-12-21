import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "site_settings_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"shows_id" integer
  );
  
  CREATE TABLE "_site_settings_v_rels" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"shows_id" integer
  );
  
  ALTER TABLE "shows" ADD COLUMN "teaser_file_id" integer;
  ALTER TABLE "shows" ADD COLUMN "teaser_url" varchar;
  ALTER TABLE "_shows_v" ADD COLUMN "version_teaser_file_id" integer;
  ALTER TABLE "_shows_v" ADD COLUMN "version_teaser_url" varchar;
  ALTER TABLE "site_settings_rels" ADD CONSTRAINT "site_settings_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."site_settings"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "site_settings_rels" ADD CONSTRAINT "site_settings_rels_shows_fk" FOREIGN KEY ("shows_id") REFERENCES "public"."shows"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v_rels" ADD CONSTRAINT "_site_settings_v_rels_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."_site_settings_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "_site_settings_v_rels" ADD CONSTRAINT "_site_settings_v_rels_shows_fk" FOREIGN KEY ("shows_id") REFERENCES "public"."shows"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "site_settings_rels_order_idx" ON "site_settings_rels" USING btree ("order");
  CREATE INDEX "site_settings_rels_parent_idx" ON "site_settings_rels" USING btree ("parent_id");
  CREATE INDEX "site_settings_rels_path_idx" ON "site_settings_rels" USING btree ("path");
  CREATE INDEX "site_settings_rels_shows_id_idx" ON "site_settings_rels" USING btree ("shows_id");
  CREATE INDEX "_site_settings_v_rels_order_idx" ON "_site_settings_v_rels" USING btree ("order");
  CREATE INDEX "_site_settings_v_rels_parent_idx" ON "_site_settings_v_rels" USING btree ("parent_id");
  CREATE INDEX "_site_settings_v_rels_path_idx" ON "_site_settings_v_rels" USING btree ("path");
  CREATE INDEX "_site_settings_v_rels_shows_id_idx" ON "_site_settings_v_rels" USING btree ("shows_id");
  ALTER TABLE "shows" ADD CONSTRAINT "shows_teaser_file_id_media_id_fk" FOREIGN KEY ("teaser_file_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "_shows_v" ADD CONSTRAINT "_shows_v_version_teaser_file_id_media_id_fk" FOREIGN KEY ("version_teaser_file_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "shows_teaser_file_idx" ON "shows" USING btree ("teaser_file_id");
  CREATE INDEX "_shows_v_version_version_teaser_file_idx" ON "_shows_v" USING btree ("version_teaser_file_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "site_settings_rels" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "_site_settings_v_rels" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "site_settings_rels" CASCADE;
  DROP TABLE "_site_settings_v_rels" CASCADE;
  ALTER TABLE "shows" DROP CONSTRAINT "shows_teaser_file_id_media_id_fk";
  
  ALTER TABLE "_shows_v" DROP CONSTRAINT "_shows_v_version_teaser_file_id_media_id_fk";
  
  DROP INDEX "shows_teaser_file_idx";
  DROP INDEX "_shows_v_version_version_teaser_file_idx";
  ALTER TABLE "shows" DROP COLUMN "teaser_file_id";
  ALTER TABLE "shows" DROP COLUMN "teaser_url";
  ALTER TABLE "_shows_v" DROP COLUMN "version_teaser_file_id";
  ALTER TABLE "_shows_v" DROP COLUMN "version_teaser_url";`)
}
