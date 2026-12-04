CREATE TABLE "photo_task_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photo_task_items" (
	"batch_id" text NOT NULL,
	"image_id" varchar(50) NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"token" text,
	"lease_until" timestamp with time zone,
	CONSTRAINT "photo_task_items_batch_id_image_id_pk" PRIMARY KEY("batch_id","image_id")
);
--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD COLUMN "batch_id" text;--> statement-breakpoint
ALTER TABLE "photo_task_items" ADD CONSTRAINT "photo_task_items_batch_id_photo_task_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."photo_task_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "photo_task_items_state_idx" ON "photo_task_items" USING btree ("state","batch_id","image_id");--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD CONSTRAINT "photo_jobs_batch_id_photo_task_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."photo_task_batches"("id") ON DELETE no action ON UPDATE no action;