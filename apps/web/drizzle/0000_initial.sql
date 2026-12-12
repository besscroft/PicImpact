CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"accountId" text NOT NULL,
	"providerId" text NOT NULL,
	"userId" text NOT NULL,
	"accessToken" text,
	"refreshToken" text,
	"idToken" text,
	"accessTokenExpiresAt" timestamp,
	"refreshTokenExpiresAt" timestamp,
	"scope" text,
	"password" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "albums" (
	"id" varchar(50) PRIMARY KEY NOT NULL,
	"name" varchar(200) NOT NULL,
	"album_value" text NOT NULL,
	"detail" text,
	"show" smallint DEFAULT 1 NOT NULL,
	"sort" smallint DEFAULT 0 NOT NULL,
	"license" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp,
	"del" smallint DEFAULT 0 NOT NULL,
	"image_sorting" smallint DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "configs" (
	"id" varchar(50) PRIMARY KEY NOT NULL,
	"config_key" varchar(200) NOT NULL,
	"config_value" text,
	"detail" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "images" (
	"id" varchar(50) PRIMARY KEY NOT NULL,
	"image_name" text,
	"url" text,
	"preview_url" text,
	"video_url" text,
	"blurhash" text,
	"image_key" text,
	"storage_id" text,
	"exif" jsonb,
	"labels" jsonb,
	"width" integer DEFAULT 0 NOT NULL,
	"height" integer DEFAULT 0 NOT NULL,
	"lon" text,
	"lat" text,
	"title" varchar(200),
	"detail" text,
	"type" smallint DEFAULT 1 NOT NULL,
	"show" smallint DEFAULT 1 NOT NULL,
	"show_on_mainpage" smallint DEFAULT 1 NOT NULL,
	"sort" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp,
	"del" smallint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "images_albums_relation" (
	"imageId" varchar(50) NOT NULL,
	"album_value" text NOT NULL,
	CONSTRAINT "images_albums_relation_imageId_album_value_pk" PRIMARY KEY("imageId","album_value")
);
--> statement-breakpoint
CREATE TABLE "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"publicKey" text NOT NULL,
	"userId" text NOT NULL,
	"credentialID" text NOT NULL,
	"counter" integer NOT NULL,
	"deviceType" text NOT NULL,
	"backedUp" boolean NOT NULL,
	"transports" text,
	"createdAt" timestamp,
	"aaguid" text
);
--> statement-breakpoint
CREATE TABLE "photo_jobs" (
	"image_id" varchar(50) PRIMARY KEY NOT NULL,
	"revision" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"resources" jsonb NOT NULL,
	"requested_resources" jsonb,
	"run_id" text,
	"batch_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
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
CREATE TABLE "photo_task_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"scope" text DEFAULT 'all' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "photo_task_items" (
	"batch_id" text NOT NULL,
	"image_id" varchar(50) NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"result" jsonb,
	"token" text,
	"lease_until" timestamp with time zone,
	CONSTRAINT "photo_task_items_batch_id_image_id_pk" PRIMARY KEY("batch_id","image_id")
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
	"previews" jsonb,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expiresAt" timestamp NOT NULL,
	"token" text NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"ipAddress" text,
	"userAgent" text,
	"userId" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backupCodes" text NOT NULL,
	"userId" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failedVerificationCount" integer DEFAULT 0,
	"lockedUntil" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"username" text,
	"emailVerified" boolean DEFAULT false NOT NULL,
	"image" text,
	"twoFactorEnabled" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expiresAt" timestamp NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "albums_album_value_idx" ON "albums" USING btree ("album_value");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "images_albums_relation" ADD CONSTRAINT "images_albums_relation_imageId_images_id_fk" FOREIGN KEY ("imageId") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "images_albums_relation" ADD CONSTRAINT "images_albums_relation_album_value_albums_album_value_fk" FOREIGN KEY ("album_value") REFERENCES "public"."albums"("album_value") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD CONSTRAINT "photo_jobs_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_jobs" ADD CONSTRAINT "photo_jobs_batch_id_photo_task_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."photo_task_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_resources" ADD CONSTRAINT "photo_resources_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_sources" ADD CONSTRAINT "photo_sources_image_id_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."images"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_task_items" ADD CONSTRAINT "photo_task_items_batch_id_photo_task_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."photo_task_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "configs_config_key_idx" ON "configs" USING btree ("config_key");--> statement-breakpoint
CREATE INDEX "passkey_user_id_idx" ON "passkey" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "passkey_credential_id_idx" ON "passkey" USING btree ("credentialID");--> statement-breakpoint
CREATE INDEX "photo_jobs_claim_idx" ON "photo_jobs" USING btree ("status","priority","available_at");--> statement-breakpoint
CREATE UNIQUE INDEX "photo_sources_location_key_idx" ON "photo_sources" USING btree ("location","object_key");--> statement-breakpoint
CREATE INDEX "photo_task_items_state_idx" ON "photo_task_items" USING btree ("state","batch_id","image_id");--> statement-breakpoint
CREATE UNIQUE INDEX "session_token_idx" ON "session" USING btree ("token");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "two_factor_secret_idx" ON "two_factor" USING btree ("secret");--> statement-breakpoint
CREATE INDEX "two_factor_user_id_idx" ON "two_factor" USING btree ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "user_email_idx" ON "user" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "user_username_idx" ON "user" USING btree ("username");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");
