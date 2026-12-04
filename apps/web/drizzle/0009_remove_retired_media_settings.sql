DROP INDEX "images_variants_ready_del_idx";--> statement-breakpoint
ALTER TABLE "albums" DROP COLUMN "theme";--> statement-breakpoint
ALTER TABLE "albums" DROP COLUMN "random_show";--> statement-breakpoint
ALTER TABLE "albums" DROP COLUMN "daily_weight";--> statement-breakpoint
ALTER TABLE "images" DROP COLUMN "variants_ready";--> statement-breakpoint
ALTER TABLE "images" DROP COLUMN "ready_max_width";