ALTER TYPE "public"."business_kind" ADD VALUE 'home_bakery';--> statement-breakpoint
ALTER TYPE "public"."business_kind" ADD VALUE 'bakery';--> statement-breakpoint
CREATE TABLE "drop_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"drop_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drop_waitlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"drop_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"cover_url" text,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"pickup_date" date NOT NULL,
	"window_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"per_customer" integer DEFAULT 0 NOT NULL,
	"announced_at" timestamp with time zone,
	"published" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"date" date NOT NULL,
	"amount" integer NOT NULL,
	"category" text DEFAULT 'Ingredients' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"ingredient_id" uuid,
	"qty" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingredients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"purchase_qty" real NOT NULL,
	"purchase_unit" text NOT NULL,
	"purchase_price" integer NOT NULL,
	"grams_per_cup" real,
	"allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"stock_qty" real,
	"low_stock_qty" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pickup_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"chosen" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"window_id" uuid NOT NULL,
	"frequency" text DEFAULT 'weekly' NOT NULL,
	"start_date" date NOT NULL,
	"price_per_pickup" integer NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pickup_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"weekdays" integer[] NOT NULL,
	"start_min" integer NOT NULL,
	"end_min" integer NOT NULL,
	"capacity" integer DEFAULT 0 NOT NULL,
	"cutoff_hours" integer DEFAULT 24 NOT NULL,
	"delivery" boolean DEFAULT false NOT NULL,
	"drops_only" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recipes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"name" text NOT NULL,
	"yield_qty" real NOT NULL,
	"yield_unit" text DEFAULT 'pieces' NOT NULL,
	"labor_min" integer DEFAULT 0 NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointment_items" ADD COLUMN "options" jsonb;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "window_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "drop_id" uuid;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "fulfillment" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "pickup_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "rules" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "daily_limit" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "custom_quote" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "subscribable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "recipe_id" uuid;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "recipe_qty" real DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "labor_min" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "packaging_cost" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN "net_weight" text;--> statement-breakpoint
ALTER TABLE "drop_items" ADD CONSTRAINT "drop_items_drop_id_drops_id_fk" FOREIGN KEY ("drop_id") REFERENCES "public"."drops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drop_items" ADD CONSTRAINT "drop_items_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drop_waitlist" ADD CONSTRAINT "drop_waitlist_drop_id_drops_id_fk" FOREIGN KEY ("drop_id") REFERENCES "public"."drops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drop_waitlist" ADD CONSTRAINT "drop_waitlist_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drop_waitlist" ADD CONSTRAINT "drop_waitlist_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drops" ADD CONSTRAINT "drops_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingredients" ADD CONSTRAINT "ingredients_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_plans" ADD CONSTRAINT "pickup_plans_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_plans" ADD CONSTRAINT "pickup_plans_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_plans" ADD CONSTRAINT "pickup_plans_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_plans" ADD CONSTRAINT "pickup_plans_window_id_pickup_windows_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."pickup_windows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pickup_windows" ADD CONSTRAINT "pickup_windows_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drop_items_unique" ON "drop_items" USING btree ("drop_id","service_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drop_waitlist_unique" ON "drop_waitlist" USING btree ("drop_id","service_id","client_id");--> statement-breakpoint
CREATE INDEX "drops_business" ON "drops" USING btree ("business_id","opens_at");--> statement-breakpoint
CREATE INDEX "expenses_business" ON "expenses" USING btree ("business_id","date");--> statement-breakpoint
CREATE INDEX "ingredients_business" ON "ingredients" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "pickup_plans_business" ON "pickup_plans" USING btree ("business_id","status");--> statement-breakpoint
CREATE INDEX "pickup_windows_business" ON "pickup_windows" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "recipes_business" ON "recipes" USING btree ("business_id");--> statement-breakpoint
-- One order per weekly plan per day, so automations can create them safely.
CREATE UNIQUE INDEX IF NOT EXISTS "appts_pickup_plan_day" ON "appointments" USING btree ("pickup_plan_id","check_in") WHERE pickup_plan_id is not null;
