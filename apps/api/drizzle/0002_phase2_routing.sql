ALTER TYPE "public"."appointment_status" ADD VALUE 'skipped';--> statement-breakpoint
ALTER TYPE "public"."business_kind" ADD VALUE 'scooper';--> statement-breakpoint
ALTER TYPE "public"."care_type" ADD VALUE 'scoop';--> statement-breakpoint
CREATE TABLE "recurring_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"care_type" "care_type" NOT NULL,
	"staff_id" uuid,
	"frequency" text NOT NULL,
	"weekdays" integer[] DEFAULT '{}'::int[] NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"dog_count" integer DEFAULT 1 NOT NULL,
	"price_per_visit" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"source" "booking_source" DEFAULT 'staff' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"generated_through" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_zones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT '#2563eb' NOT NULL,
	"weekdays" integer[] DEFAULT '{}'::int[] NOT NULL,
	"zips" text[] DEFAULT '{}'::text[] NOT NULL,
	"center_lat" real,
	"center_lng" real,
	"radius_km" real,
	"staff_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointment_items" ALTER COLUMN "pet_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "route_order" integer;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "en_route_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "eta_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "proof_photo_url" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "zip" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "gate_code" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "access_notes" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "frequency" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "vehicle" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "base_address" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "base_lat" real;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "base_lng" real;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD CONSTRAINT "recurring_plans_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD CONSTRAINT "recurring_plans_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD CONSTRAINT "recurring_plans_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD CONSTRAINT "recurring_plans_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_zones" ADD CONSTRAINT "service_zones_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_zones" ADD CONSTRAINT "service_zones_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plans_business_idx" ON "recurring_plans" USING btree ("business_id","status");--> statement-breakpoint
CREATE INDEX "plans_client_idx" ON "recurring_plans" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "zones_business_idx" ON "service_zones" USING btree ("business_id");--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_plan_id_recurring_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."recurring_plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "appts_plan_day" ON "appointments" USING btree ("plan_id","check_in") WHERE plan_id is not null;--> statement-breakpoint
-- Scoop visits are dated like daycare (check_in = the visit day). Compared as text: a new enum value can't be used in the migration that adds it.
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_shape";--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_shape" CHECK (
  ("care_type"::text = 'grooming' AND "starts_at" IS NOT NULL AND "ends_at" > "starts_at" AND "held_until" >= "ends_at")
  OR ("care_type"::text = 'boarding' AND "check_in" IS NOT NULL AND "check_out" > "check_in")
  OR ("care_type"::text = 'daycare' AND "check_in" IS NOT NULL)
  OR ("care_type"::text = 'scoop' AND "check_in" IS NOT NULL)
);
