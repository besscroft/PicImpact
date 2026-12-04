# PicImpact Web

`apps/web` is the v4 web rewrite foundation. It intentionally keeps the first
release small: photos (the v3 `images` domain), albums, configuration, and the
backup and migration tools.

## Stack

- Solid 2 + Vite
- `@ui-sdk/solid` for accessible interaction primitives
- Hono for the runtime-neutral API
- Drizzle ORM with PostgreSQL schema compatibility
- Better Auth with the Drizzle adapter
- Motion for small browser-side transitions
- R2/S3-compatible object storage adapters for original uploads

## Run locally

```shell
pnpm install
pnpm run web:dev
```

`web:dev` runs pending migrations, then starts Vite and the image processor on
the same database. Set `PICIMPACT_PROCESSING_INLINE=false` only if running a
separate processor. Use `pnpm run web:dev:cloudflare` to migrate, build the
client, and start local Wrangler instead. For a direct local Worker connection,
also supply `DATABASE_URL` to Wrangler, pointing at the same database used for
migrations. To exercise the queue locally with Wrangler, start it with
`--test-scheduled` and request `/__scheduled?cron=*+*+*+*+*`.

## PostgreSQL

For a new database, set `DATABASE_URL` to a standard `postgresql://` connection
string in your local shell or `apps/web/.env`, then run `pnpm run web:migrate`
from the repository root. Use a database role that can create schemas, tables,
and indexes. The script applies the checked-in migrations over PostgreSQL; it
does not need a Cloudflare binding. Use the provider's direct or session-mode
connection for migrations. `pnpm run web:db:generate` is only needed when
changing the schema.

The V4 release baseline (`drizzle/0000_initial.sql`) is for empty databases.
For a development instance that already ran the pre-release migrations, use
a new empty database rather than running the new baseline over the old schema.

The Drizzle schema keeps the v3 table names for `images`, `albums`, `configs`,
and `images_albums_relation`, but their columns may differ. Better Auth tables follow
Better Auth 1.7.28's current core schema (`user`, `session`, `account`,
`verification`) plus the two-factor and passkey plugin tables (`two_factor`
and `passkey`, with `user.twoFactorEnabled`), matching the field definitions
of the installed plugin versions rather than the v3 Prisma models.

## Deploy

### Node and Docker

For Node, build with `pnpm run web:build`, apply pending migrations with
`pnpm run web:migrate`, then start with `pnpm run web:start`. Set runtime
variables in the shell or service environment. The Node build does not need
a database connection.

Build from the repository root with `docker build -f apps/web/Dockerfile .`.
Run migrations against the target database before starting the container, then
run the image with `DATABASE_URL`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL`.
The connection string must be reachable from the container; for another
container, use its service/DNS name, not `localhost`. Use the database
provider's recommended TLS options.

Docker starts the image processor alongside the web server. To run a separate
processor container, set `PICIMPACT_PROCESSING_INLINE=false` on the web
container and run the same image with `node dist/processor/processor.js`.

### Cloudflare Workers

1. Create a Cloudflare Hyperdrive configuration targeting the same PostgreSQL
   database you migrated. Use the provider's recommended origin connection
   (for Supabase, use a direct connection or its session pooler if IPv4 is
   needed). The database must be reachable by Hyperdrive; private origins
   require [private database connectivity](https://developers.cloudflare.com/hyperdrive/configuration/connect-to-private-database/).
   Disable Hyperdrive query caching for this application so authentication and
   admin reads see writes immediately.
2. Bind that configuration to the Worker as `HYPERDRIVE`. For Wrangler or
   Workers Builds, configure the `[[hyperdrive]]` block in `wrangler.toml` with
   its ID. This is the recommended mode. Alternatively, omit Hyperdrive and set
   `DATABASE_URL` as a Worker Secret to connect directly to a publicly reachable
   PostgreSQL endpoint. Set `BETTER_AUTH_URL` to your public site URL and
   `BETTER_AUTH_SECRET` to a random Worker secret. Do not put database
   credentials in `wrangler.toml`.
3. In Cloudflare Workers Builds, set the root directory to `/`, the build
   command to `pnpm run web:build:cloudflare`, and the deploy command to
   `pnpm run web:deploy:cloudflare`. The build only compiles client assets.
   The deploy command applies pending migrations before uploading the Worker
   and stops if migration fails. Set `DATABASE_URL` in the build environment
   so the deploy command can run migrations; a Worker runtime Secret or
   Hyperdrive binding does not supply it to that command. For a manual
   deployment, run the same two commands from the repository root. Check
   `/api/health` and `/api/public/albums` after deployment.
4. The checked-in Wrangler configuration runs image tasks every minute and
   binds Cloudflare Images as `IMAGES`. Transformations use the account's
   Cloudflare Images quota. The binding accepts up to 20 MB of image input
   and applies Cloudflare's supported format and output limits. The Worker
   reads at most 24 MiB from storage per source. EXIF refresh does not use
   Images transformations.

## Authentication

With the database and Better Auth configured, the admin modules require a
Better Auth session. When no users exist, the admin entry point shows the initial
administrator registration form. Registration and sign-in use only a username and
password; once the first account is created, the entry point shows only username/
password sign-in and the server rejects further registrations. Better Auth keeps a
synthetic internal email identifier for its required user record, but no email
account or email input is required. Registration is serialized with a PostgreSQL
transaction lock, including across app instances.
The development server uses the same authentication rules as Node and Workers.

On upgrade, run the database migrations before starting the new version. The
username migration uses the part before `@` of each existing account's email,
lowercased with unsupported characters replaced by underscores. If the result
is unusable or already assigned, the migration generates a unique username.
Existing passwords continue to work. The assigned username is stored in
`"user".username`.

### Account settings

The 账户设置 module covers the display name, password change (other sessions
are revoked), two-factor authentication (TOTP with backup codes), passkey
management, and active session revocation. Two-factor and passkey data live in
the Better Auth plugin tables. Passkey relies on WebAuthn: `rpID` is derived
from `BETTER_AUTH_URL`, and can be overridden with `BETTER_AUTH_PASSKEY_RP_ID`
(plus an optional display name via `BETTER_AUTH_PASSKEY_RP_NAME`). Passkey
sign-in requires the site to be served over HTTPS or `localhost`.

### Site settings

The 配置 module stores site display settings in the `configs` table:
`custom_title` (site title, defaults to PicImpact), `custom_favicon_url`
(favicon URL), `custom_author`, and Umami analytics via `umami_host` (the
full script URL for self-hosted Umami) and `umami_analytics` (website ID).
With a website ID and no custom URL, `GET /api/public/site` defaults to
`https://cloud.umami.is/script.js`, as in v3. Without a website ID, the
client does not load the script. Umami changes take effect on page reload.

## Testing

Run `pnpm run web:test` for API and backend tests. When a UI change needs visual
verification, start the app locally and inspect screenshots in the built-in browser.

Set `TEST_DATABASE_URL` when running `pnpm run web:test` to include the PostgreSQL
authentication integration tests. They create and remove an isolated schema and
require a database role with permission to create schemas. Without this variable,
the database integration tests are skipped.

## Uploads

- Open **存储管理 → 新增存储** to add named S3-compatible or Cloudflare R2
  destinations. You can add multiple destinations of either type, then choose
  one by name on the upload page. Existing configurations appear in the same list.
- Disable a destination to prevent new uploads without removing access to photos
  already stored there. To switch buckets or endpoints, add a new destination
  rather than changing the address of a named destination.
- Both Docker/Node and Cloudflare Workers support S3-compatible endpoints and
  R2 API credentials. Workers also support an `R2` binding as a fallback when
  R2 is selected and the API credentials are incomplete.
- Uploading to an unconfigured destination returns 503.

`POST /api/photos/upload` accepts multipart `file`, `storage` (a destination ID,
or `s3` / `r2` for legacy configurations),
and optional `preview` fields. The upload limit defaults to 200 MiB per file. Existing
`storage.max_upload_bytes` values are still honored. The old `storage.driver`
value remains a fallback for uploads and proxy links without a provider.

- S3: enter the bucket, access key ID, secret access key, and region. Supply an
  endpoint for S3-compatible services and enable path-style addressing when the
  service expects `endpoint/bucket` instead of `bucket.endpoint`.
- R2: configure `storage.r2.account_id`, `storage.r2.bucket`,
  `storage.r2.access_key_id`, and `storage.r2.secret_access_key`.
  Use the Access Key ID and Secret Access Key generated by an R2 API token
  with **Object Read & Write** permission for the selected bucket. A public
  domain allows reads but does not grant write access to the S3 API.
- Set `storage.storage_folder` (S3) or `storage.r2.storage_folder` (R2) to
  prefix new object keys. Set `storage.public_url` (S3) or
  `storage.r2.public_url` (R2) to publish links on a custom domain; without one,
  the app serves the files through `/api/storage/`. A hostname without a scheme
  is treated as HTTPS.

### Managed image derivatives

When R2 API credentials are configured, the upload page uses a managed upload
session that sends original bytes directly to object storage. The API confirms
the object with a HEAD request before creating the photo row and its persistent
processing job; the original file is never replaced or converted.
The R2 bucket must allow browser `PUT` requests from the site origin and expose
the `ETag` response header for the confirmation step.

When running the built Node server outside Docker, set
`PICIMPACT_PROCESSING_INLINE=true` or run a separate processor against the same
database:

```shell
pnpm --filter @picimpact/web process
```

The processor reads the PostgreSQL-backed queue and generates ThumbHash and two
immutable AVIF derivatives: a 640 px longest-edge thumbnail and a 1536 px wide
single-column gallery image. Both preserve aspect ratio without upscaling.
Node uses Sharp with quality 50, effort 2, and 4:2:0 chroma subsampling.
Workers use the Images binding with quality 50. Originals and LivePhoto videos
are not transcoded. In the compatibility upload path, the browser generates the
AVIF preview, loading a WebAssembly encoder on demand when Canvas cannot
encode AVIF. If preview generation fails, only the original is saved.
`PICIMPACT_PROCESSING_CONCURRENCY` controls the maximum number of jobs in
flight (default `1`); `PICIMPACT_PROCESSING_LEASE_MS` controls the job lease
(default ten minutes).
`PICIMPACT_PROCESSING_MAX_BYTES` bounds one source read
(default `512 MiB`) and `PICIMPACT_PROCESSING_FETCH_TIMEOUT_MS` bounds the
read timeout (default five minutes). If the worker is unavailable, originals remain
available to authorized viewers and new photos stay in a pending state.

A browser that cannot decode an AVIF preview falls back to the original when
it can display that format. Formats such as camera RAW may require downloading
the original.

The public photo preview shows RGB and luminance histograms and a tone analysis
based on the displayed image. For images served from another origin, configure
that storage or CDN to allow anonymous CORS reads from your PicImpact site.
Without CORS, the photo still displays and fullscreen zoom uses the browser's
image renderer instead of WebGL, but pixel analysis is unavailable.

### Task center

In **图片管理 → 批量操作**, select photos and use **处理图片** to submit
**更新 EXIF** or **更新压缩图**. Each submission appears as one row in
**任务中心**, regardless of how many photos are selected. Submission only
shows a confirmation and does not leave **图片管理**.

Use **全量更新 EXIF** or **全量更新压缩图** in **任务中心** to process the
whole library, including private photos. Only one full-library batch runs at
a time. Full-library and selected-photo tasks share one list. **查看详情**
shows the submission scope and time, summary counts, and paginated per-photo
results with each requested output, attempt count, errors, and retry where
available. The list and open details refresh every five seconds while visible;
closing the page does not interrupt processing.

Use **取消任务** in the list or details to stop the remaining work in a
batch. Already published metadata and AVIF
files are kept; an in-flight operation cannot publish new results after the
cancellation takes effect. A cancelled photo can be submitted again.

Existing full-library batches remain in the list. Older per-photo jobs without
a batch ID keep their processing state, but do not appear as submissions in
the unified list because their original grouping was not recorded.

EXIF refresh reads the original and updates the stored shooting metadata and
GPS. Compression produces new versions of the 640 px longest-edge thumbnail
and the gallery image up to 1536 px wide without modifying the original. Legacy
photos can be processed when their originals can be located in configured
storage. Video-only records, unresolved originals, and photos with an active
task are skipped during scheduling.

## Backup compatibility

In **配置 → 备份与迁移**, use **从v3备份导入** for Prisma backups from v3
(`picimpact-backup` format version 1). It imports only albums, photo records,
and their album links. Removed v3 fields and all v3 settings are ignored.
Existing photo URLs are retained; the import does not copy files or configure storage.

Use **备份数据** to download a current backup (`picimpact-backup` format version 2)
and **导入数据** to restore it. It contains site and storage settings, albums,
photo records and links, and managed photo source and derivative indexes.
Keep the backup private because it can contain storage credentials. Restore the
object storage separately; media files, account data, and processing tasks are
not included. Imports update matching records and replace links for imported
photos; they do not remove other albums or photos.

- Current: `GET /api/backup/export`, `POST /api/backup/import/preview`, `POST /api/backup/import`
- v3: `POST /api/backup/import/v3/preview`, `POST /api/backup/import/v3`
