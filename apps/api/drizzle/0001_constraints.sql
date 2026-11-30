-- Integrity rules the application relies on. Enforced by Postgres so they hold under concurrency.
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint

-- A groomer can't hold two overlapping grooming appointments (start → end + buffer).
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_staff_overlap"
  EXCLUDE USING gist ("staff_id" WITH =, tstzrange("starts_at", "held_until", '[)') WITH &&)
  WHERE ("care_type" = 'grooming' AND "staff_id" IS NOT NULL AND "status" NOT IN ('cancelled', 'no_show'));--> statement-breakpoint

-- A kennel/run/suite holds one stay at a time (check-out day can be the next check-in day).
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_no_unit_overlap"
  EXCLUDE USING gist ("unit_id" WITH =, daterange("check_in", "check_out", '[)') WITH &&)
  WHERE ("care_type" = 'boarding' AND "unit_id" IS NOT NULL AND "status" NOT IN ('cancelled', 'no_show'));--> statement-breakpoint

ALTER TABLE "appointments" ADD CONSTRAINT "appointments_shape" CHECK (
  ("care_type" = 'grooming' AND "starts_at" IS NOT NULL AND "ends_at" > "starts_at" AND "held_until" >= "ends_at")
  OR ("care_type" = 'boarding' AND "check_in" IS NOT NULL AND "check_out" > "check_in")
  OR ("care_type" = 'daycare' AND "check_in" IS NOT NULL)
);--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_money" CHECK ("subtotal" >= 0 AND "platform_fee" >= 0 AND "amount_paid" >= 0 AND "deposit_due" >= 0);--> statement-breakpoint
ALTER TABLE "staff_hours" ADD CONSTRAINT "staff_hours_range" CHECK ("weekday" BETWEEN 0 AND 6 AND "start_min" >= 0 AND "end_min" <= 1440 AND "end_min" > "start_min");--> statement-breakpoint
ALTER TABLE "staff_time_off" ADD CONSTRAINT "staff_time_off_range" CHECK ("ends_at" > "starts_at");--> statement-breakpoint
ALTER TABLE "lodging_units" ADD CONSTRAINT "lodging_capacity" CHECK ("capacity" >= 1);--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rating" CHECK ("rating" BETWEEN 1 AND 5);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_staff_fk" FOREIGN KEY ("staff_id") REFERENCES "staff"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX "businesses_listed_geo" ON "businesses" ("listed", "lat", "lng");
