CREATE TABLE "gateway_enrollments" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"gateway_store_id" text NOT NULL,
	"domain" text NOT NULL,
	"enrolled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gateway_enrollments" ADD CONSTRAINT "gateway_enrollments_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;