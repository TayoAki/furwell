CREATE TABLE "usage_counters" (
	"business_id" uuid NOT NULL,
	"month" text NOT NULL,
	"meter" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_counters_business_id_month_meter_pk" PRIMARY KEY("business_id","month","meter")
);
--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;