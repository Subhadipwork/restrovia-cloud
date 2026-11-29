CREATE TABLE "pos_backup_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"installation_id" text NOT NULL,
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload_version" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"file_name" text NOT NULL,
	"byte_count" bigint NOT NULL,
	"sha256" text NOT NULL,
	"schema_version" integer NOT NULL,
	"app_version" text NOT NULL,
	"backup_created_at" timestamp with time zone NOT NULL,
	"parts_received" integer DEFAULT 0 NOT NULL,
	"storage_path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "pos_backup_files_kind_check" CHECK ("pos_backup_files"."kind" in ('automatic', 'manual')),
	CONSTRAINT "pos_backup_files_status_check" CHECK ("pos_backup_files"."status" in ('uploading', 'ready', 'failed')),
	CONSTRAINT "pos_backup_files_payload_check" CHECK ("pos_backup_files"."payload_version" in ('sqlite-full-v1')),
	CONSTRAINT "pos_backup_files_byte_count_check" CHECK ("pos_backup_files"."byte_count" > 0),
	CONSTRAINT "pos_backup_files_sha256_check" CHECK ("pos_backup_files"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "pos_backups" DROP CONSTRAINT "pos_backups_destination_check";--> statement-breakpoint
ALTER TABLE "pos_backup_files" ADD CONSTRAINT "pos_backup_files_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pos_backup_files" ADD CONSTRAINT "pos_backup_files_device_id_pos_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."pos_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pos_backup_files_device_run_key" ON "pos_backup_files" USING btree ("device_id","run_id");--> statement-breakpoint
CREATE INDEX "pos_backup_files_store_created_idx" ON "pos_backup_files" USING btree ("store_id","status","backup_created_at");--> statement-breakpoint
CREATE INDEX "pos_backup_files_status_updated_idx" ON "pos_backup_files" USING btree ("status","updated_at");--> statement-breakpoint
ALTER TABLE "pos_backups" ADD CONSTRAINT "pos_backups_destination_check" CHECK ("pos_backups"."destination" in ('local', 'google_drive', 'restrovia_cloud', 'other'));--> statement-breakpoint
INSERT INTO "addons" ("code", "name", "tagline", "category", "kind", "price", "interval", "unit", "trial_days", "status", "sort_order", "is_featured") VALUES
	('cloud_backup', 'Restrovia Cloud backup', 'Your café''s database backed up to Restrovia every day.', 'operations', 'free', '0', 'none', 'outlet', 0, 'draft', 40, false)
ON CONFLICT ("code") DO NOTHING;
