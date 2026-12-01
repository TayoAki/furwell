ALTER TABLE "client_memberships" ADD COLUMN "failed_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "client_memberships" ADD COLUMN "retry_on" date;--> statement-breakpoint
ALTER TABLE "client_memberships" ADD COLUMN "past_due_invoice_id" uuid;