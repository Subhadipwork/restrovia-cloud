CREATE TABLE "table_qr_snapshots" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"device_id" uuid,
	"hash" text NOT NULL,
	"store_name" text DEFAULT '' NOT NULL,
	"gateway" jsonb NOT NULL,
	"tables" jsonb NOT NULL,
	"codes" jsonb NOT NULL,
	"links_enc" "bytea" NOT NULL,
	"design" jsonb NOT NULL,
	"pos_generated_at" timestamp with time zone NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "table_qr_snapshots" ADD CONSTRAINT "table_qr_snapshots_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_qr_snapshots" ADD CONSTRAINT "table_qr_snapshots_device_id_pos_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."pos_devices"("id") ON DELETE set null ON UPDATE no action;