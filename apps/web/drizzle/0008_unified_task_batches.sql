ALTER TABLE "photo_task_batches" ADD COLUMN "scope" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "photo_task_items" ADD COLUMN "result" jsonb;--> statement-breakpoint
UPDATE "photo_task_items" AS item
SET "result" = jsonb_build_object('remainingResources', job."resources", 'attempts', job."attempts", 'error', job."error")
FROM "photo_jobs" AS job
WHERE item."batch_id" = job."batch_id" AND item."image_id" = job."image_id"
  AND item."state" IN ('completed', 'failed', 'cancelled') AND item."state" = job."status";
