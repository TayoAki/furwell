ALTER TABLE "businesses" ADD COLUMN "credits" jsonb DEFAULT '{"sms":0,"ai":0}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "ai_provider" jsonb;