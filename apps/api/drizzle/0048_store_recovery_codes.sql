CREATE TABLE "store_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"created_by_admin" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by_device" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_recovery_codes" ADD CONSTRAINT "store_recovery_codes_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_recovery_codes" ADD CONSTRAINT "store_recovery_codes_created_by_admin_admins_id_fk" FOREIGN KEY ("created_by_admin") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_recovery_codes" ADD CONSTRAINT "store_recovery_codes_used_by_device_pos_devices_id_fk" FOREIGN KEY ("used_by_device") REFERENCES "public"."pos_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_recovery_codes_hash_key" ON "store_recovery_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "store_recovery_codes_store_idx" ON "store_recovery_codes" USING btree ("store_id","created_at");