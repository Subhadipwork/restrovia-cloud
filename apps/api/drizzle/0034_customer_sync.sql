CREATE TABLE "brands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"phone_e164" text,
	"display_name" text DEFAULT '' NOT NULL,
	"outlets_count" integer DEFAULT 0 NOT NULL,
	"visit_count" integer DEFAULT 0 NOT NULL,
	"currency" char(3),
	"total_spend" numeric(14, 2),
	"first_visit_at" timestamp with time zone,
	"last_visit_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_sync_sources" (
	"store_id" uuid NOT NULL,
	"source_db_id" text NOT NULL,
	"device_id" uuid,
	"current_epoch" text NOT NULL,
	"first_batch_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_batch_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_sync_sources_store_id_source_db_id_pk" PRIMARY KEY("store_id","source_db_id")
);
--> statement-breakpoint
CREATE TABLE "store_customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"source_db_id" text NOT NULL,
	"pos_customer_id" text NOT NULL,
	"profile_id" uuid NOT NULL,
	"profile_locked" boolean DEFAULT false NOT NULL,
	"src_epoch" text NOT NULL,
	"src_rev" bigint NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"phone" text,
	"phone_e164" text,
	"country_code" text,
	"email" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"removed_on_pos_at" timestamp with time zone,
	"erased_at" timestamp with time zone,
	"source" text DEFAULT 'pos' NOT NULL,
	"visit_count" integer DEFAULT 0 NOT NULL,
	"total_spend" numeric(14, 2) DEFAULT '0' NOT NULL,
	"first_visit_at" timestamp with time zone,
	"last_visit_at" timestamp with time zone,
	"loyalty_points" numeric(14, 2) DEFAULT '0' NOT NULL,
	"tags" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"top_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pos_created_at" timestamp with time zone,
	"pos_updated_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_customers_source_check" CHECK ("store_customers"."source" in ('pos')),
	CONSTRAINT "store_customers_visit_count_check" CHECK ("store_customers"."visit_count" >= 0)
);
--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "brand_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_profiles" ADD CONSTRAINT "customer_profiles_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_sync_sources" ADD CONSTRAINT "customer_sync_sources_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_sync_sources" ADD CONSTRAINT "customer_sync_sources_device_id_pos_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."pos_devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_customers" ADD CONSTRAINT "store_customers_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_customers" ADD CONSTRAINT "store_customers_profile_id_customer_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."customer_profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_profiles_brand_phone_key" ON "customer_profiles" USING btree ("brand_id","phone_e164") WHERE "customer_profiles"."phone_e164" is not null;--> statement-breakpoint
CREATE INDEX "customer_profiles_brand_last_visit_idx" ON "customer_profiles" USING btree ("brand_id","last_visit_at");--> statement-breakpoint
CREATE UNIQUE INDEX "store_customers_source_key" ON "store_customers" USING btree ("store_id","source_db_id","pos_customer_id");--> statement-breakpoint
CREATE INDEX "store_customers_store_last_visit_idx" ON "store_customers" USING btree ("store_id","last_visit_at");--> statement-breakpoint
CREATE INDEX "store_customers_store_phone_idx" ON "store_customers" USING btree ("store_id","phone_e164");--> statement-breakpoint
CREATE INDEX "store_customers_profile_idx" ON "store_customers" USING btree ("profile_id");--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stores_brand_idx" ON "stores" USING btree ("brand_id");--> statement-breakpoint
CREATE FUNCTION "store_customers_refuse_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'store_customers rows are never deleted (customer %)', OLD.id;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "store_customers_no_delete" BEFORE DELETE ON "store_customers" FOR EACH ROW EXECUTE FUNCTION "store_customers_refuse_delete"();--> statement-breakpoint
INSERT INTO "addons" ("code", "name", "tagline", "category", "kind", "price", "interval", "unit", "trial_days", "status", "sort_order", "is_featured") VALUES
	('customer_sync', 'Customer sync', 'See every customer of your café in the Restrovia owner portal.', 'marketing', 'free', '0', 'none', 'outlet', 0, 'draft', 45, false)
ON CONFLICT ("code") DO NOTHING;
