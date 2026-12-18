CREATE TABLE "pos_recovery_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" uuid NOT NULL,
	"email" "citext" NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pos_recovery_codes" ADD CONSTRAINT "pos_recovery_codes_device_id_pos_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."pos_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pos_recovery_codes_device_idx" ON "pos_recovery_codes" USING btree ("device_id","created_at");--> statement-breakpoint
CREATE INDEX "pos_recovery_codes_email_idx" ON "pos_recovery_codes" USING btree ("email","created_at");