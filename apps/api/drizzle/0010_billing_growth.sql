ALTER TABLE "businesses" ALTER COLUMN "settings" SET DEFAULT '{"minLeadMin":120,"maxAdvanceDays":90,"slotStepMin":15,"cancelWindowHours":24,"cancelFeePct":50,"depositPct":0,"autoConfirm":true,"daycareCapacity":20,"boardingCheckInMin":540,"boardingCheckOutMin":660,"taxPct":0,"noShowFeePct":50,"reminderHours":24,"reviewRequests":true,"rebookWeeks":6,"vaccineAlerts":true,"abandonedRecovery":true,"aiReceptionist":false,"autoDispatch":true,"googleBooking":false,"waitlistOfferMinutes":15,"aiInstructions":"","aiAutonomy":"suggest","autopilot":{"morningPlan":false,"inboxTriage":false,"reviewReplies":false,"weeklyReport":false},"scoopBilling":"per_visit","leadAutoReply":true,"winBack":true,"invoiceReminders":true,"crossSells":{},"missedCallTextBack":true}'::jsonb;--> statement-breakpoint
ALTER TABLE "booking_drafts" ADD COLUMN "nudges" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_drafts" ADD COLUMN "resume_path" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "twilio_number" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "forward_to" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "autopay" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "retry_on" date;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "appointment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD COLUMN "billing" text DEFAULT 'per_visit' NOT NULL;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD COLUMN "status_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recurring_plans" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_twilio_number_unique" UNIQUE("twilio_number");