CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TABLE "customer_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid,
	"store_id" uuid,
	"owner_id" uuid,
	"action" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_audit_log_action_check" CHECK ("customer_audit_log"."action" in ('export', 'erase', 'merge', 'split', 'join_brand', 'leave_brand'))
);
--> statement-breakpoint
ALTER TABLE "customer_audit_log" ADD CONSTRAINT "customer_audit_log_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_audit_log" ADD CONSTRAINT "customer_audit_log_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_audit_log" ADD CONSTRAINT "customer_audit_log_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_audit_log_brand_idx" ON "customer_audit_log" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "customer_profiles_name_trgm_idx" ON "customer_profiles" USING gin (lower("display_name") gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "store_customers_name_trgm_idx" ON "store_customers" USING gin (lower("name") gin_trgm_ops);