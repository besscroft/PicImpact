ALTER TABLE "photo_jobs" ADD COLUMN "requested_resources" jsonb;--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD COLUMN "run_id" text;--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;