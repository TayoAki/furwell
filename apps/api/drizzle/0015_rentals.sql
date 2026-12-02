ALTER TYPE "public"."business_kind" ADD VALUE 'rental';--> statement-breakpoint
ALTER TYPE "public"."care_type" ADD VALUE 'rental';--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "lat" real;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "lng" real;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "delivery_fee" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "damage_waiver" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "picked_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "stock" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "photo_url" text;--> statement-breakpoint
-- Rentals: first and last day (both included). Compared as text: the new enum value can't be used in this migration.
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_shape";--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_shape" CHECK (
  ("care_type"::text = 'grooming' AND "starts_at" IS NOT NULL AND "ends_at" > "starts_at" AND "held_until" >= "ends_at")
  OR ("care_type"::text = 'boarding' AND "check_in" IS NOT NULL AND "check_out" > "check_in")
  OR ("care_type"::text = 'daycare' AND "check_in" IS NOT NULL)
  OR ("care_type"::text = 'scoop' AND "check_in" IS NOT NULL)
  OR ("care_type"::text = 'rental' AND "check_in" IS NOT NULL AND "check_out" >= "check_in")
);
