ALTER TYPE "public"."care_type" ADD VALUE 'event';--> statement-breakpoint
CREATE TABLE "quote_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"quote_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photo_url" text,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"lead_id" uuid,
	"number" integer NOT NULL,
	"token" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"event_date" date,
	"install_from_min" integer,
	"ready_by_min" integer,
	"takedown" boolean DEFAULT false NOT NULL,
	"takedown_date" date,
	"takedown_from_min" integer,
	"venue" text DEFAULT '' NOT NULL,
	"venue_address" text,
	"lat" real,
	"lng" real,
	"message" text DEFAULT '' NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"photos" text[] DEFAULT '{}'::text[] NOT NULL,
	"discount" integer DEFAULT 0 NOT NULL,
	"tax_pct" real DEFAULT 0 NOT NULL,
	"deposit_pct" integer DEFAULT 50 NOT NULL,
	"valid_until" date,
	"sent_at" timestamp with time zone,
	"viewed_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"declined_at" timestamp with time zone,
	"accepted_option_id" uuid,
	"appointment_id" uuid,
	"ai_drafted" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "ready_by_min" integer;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "materials" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_options" ADD CONSTRAINT "quote_options_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_options_quote" ON "quote_options" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quotes_business_idx" ON "quotes" USING btree ("business_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_number" ON "quotes" USING btree ("business_id","number");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_parent_id_appointments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."appointments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Event jobs: dated like daycare (check_in = the event or takedown day). Compared as text: the new enum value can't be used in this migration.
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_shape";--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_shape" CHECK (
  ("care_type"::text = 'grooming' AND "starts_at" IS NOT NULL AND "ends_at" > "starts_at" AND "held_until" >= "ends_at")
  OR ("care_type"::text = 'boarding' AND "check_in" IS NOT NULL AND "check_out" > "check_in")
  OR ("care_type"::text = 'daycare' AND "check_in" IS NOT NULL)
  OR ("care_type"::text = 'scoop' AND "check_in" IS NOT NULL)
  OR ("care_type"::text = 'rental' AND "check_in" IS NOT NULL AND "check_out" >= "check_in")
  OR ("care_type"::text = 'event' AND "check_in" IS NOT NULL)
);
