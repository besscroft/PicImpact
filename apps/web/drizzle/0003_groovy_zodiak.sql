CREATE TABLE "photo_jobs" (
	"image_id" varchar(50) PRIMARY KEY NOT NULL,
	"revision" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"resources" jsonb NOT NULL,
	"force" boolean DEFAULT false NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"token" text,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "photo_resources" (
	"image_id" varchar(50) NOT NULL,
	"kind" text NOT NULL,
	"revision" text NOT NULL,
	"version" text NOT NULL,
	"location" text,
	"object_key" text,
	"width" integer,
	"height" integer,
	CONSTRAINT "photo_resources_image_id_kind_pk" PRIMARY KEY("image_id","kind")
);
--> statement-breakpoint
CREATE TABLE "photo_sources" (
	"image_id" varchar(50) PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"location" text NOT NULL,
	"object_key" text NOT NULL,
	"size" bigint NOT NULL,
	"etag" text NOT NULL,
	"last_modified" text NOT NULL,
	"mime" text NOT NULL,
	"filename" text NOT NULL,
	"video_key" text,
	"video_mime" text,
	"revision" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photo_uploads" (
	"id" varchar(50) PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"location" text NOT NULL,
	"object_key" text NOT NULL,
	"filename" text NOT NULL,
	"mime" text NOT NULL,
	"size" bigint NOT NULL,
	"video_key" text,
	"video_mime" text,
	"video_size" bigint,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD CONSTRAINT "photo_jobs_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_resources" ADD CONSTRAINT "photo_resources_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_sources" ADD CONSTRAINT "photo_sources_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "photo_jobs_claim_idx" ON "photo_jobs" USING btree ("status","priority","available_at");--> statement-breakpoint
CREATE UNIQUE INDEX "photo_sources_location_key_idx" ON "photo_sources" USING btree ("location","object_key");