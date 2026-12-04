import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "../db";
import { images, imagesAlbumsRelation, photoJobs, photoResources, photoSources, photoTaskBatches, photoTaskItems, photoUploads } from "../db/schema";
import { CANCELLABLE_STATUSES, classifyUpload, RESOURCE_KINDS, TASK_RESOURCES, type PhotoTaskItem, type ProcessingStatus, type ResourceKind, type TaskItemSnapshot, type TaskKind } from "./model";

export type Upload = typeof photoUploads.$inferSelect;
export type Source = typeof photoSources.$inferSelect;
export type Job = typeof photoJobs.$inferSelect;
export type Resource = typeof photoResources.$inferSelect;
export type BatchClaim = { batchId: string; imageId: string; token: string; kind: TaskKind };
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const maxAttempts = 4;
const galleryResource = alias(photoResources, "gallery_resource");
const cancelledJob = () => ({ status: "cancelled" as const, token: null, leaseUntil: null, error: null, updatedAt: new Date() });
const taskPageSize = 25;
const skippedResult = { remainingResources: null, attempts: null, error: "图片不存在、原图不可用，或已有进行中的任务。" };

export class ProcessingRepository {
  constructor(private readonly db: Database) {}

  async seen(id: string) {
    const [row] = await this.db.select({ source: photoSources, job: photoJobs, image: images })
      .from(photoSources).innerJoin(images, eq(images.id, photoSources.imageId))
      .leftJoin(photoJobs, eq(photoJobs.imageId, images.id)).where(and(eq(images.id, id), eq(images.del, 0)));
    return row;
  }

  async presentation(ids: string[], publicOnly: boolean) {
    if (!ids.length) return [];
    return this.db.select({ image: images, job: photoJobs, thumbnail: photoResources, gallery: galleryResource, source: photoSources })
      .from(photoSources).innerJoin(images, eq(images.id, photoSources.imageId))
      .leftJoin(photoJobs, eq(photoJobs.imageId, images.id))
      .leftJoin(photoResources, and(eq(photoResources.imageId, images.id), eq(photoResources.kind, "thumbnail"), eq(photoResources.revision, photoSources.revision)))
      .leftJoin(galleryResource, and(eq(galleryResource.imageId, images.id), eq(galleryResource.kind, "gallery"), eq(galleryResource.revision, photoSources.revision)))
      .where(and(inArray(images.id, ids), eq(images.del, 0), publicOnly ? eq(images.show, 0) : undefined));
  }

  async createUpload(upload: Upload) {
    await this.db.insert(photoUploads).values(upload);
  }

  async getUpload(id: string) {
    const [upload] = await this.db.select().from(photoUploads).where(eq(photoUploads.id, id));
    return upload;
  }

  async confirm(upload: Upload, source: Source, photo: { album: string; title?: string; detail?: string; labels?: string[]; videoOnly: boolean }) {
    return this.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(photoUploads).where(eq(photoUploads.id, upload.id)).for("update");
      if (!locked) {
        const [existing] = await tx.select().from(photoSources).where(eq(photoSources.imageId, upload.id));
        return Boolean(existing);
      }
      if (locked.expiresAt <= new Date()) return false;
      await tx.insert(images).values({
        id: upload.id, image_name: upload.filename, title: photo.title, detail: photo.detail, labels: photo.labels,
        type: photo.videoOnly || upload.videoKey ? 2 : 1,
      });
      await tx.insert(imagesAlbumsRelation).values({ imageId: upload.id, album_value: photo.album });
      await tx.insert(photoSources).values(source);
      if (!photo.videoOnly) {
        const resources = [...RESOURCE_KINDS];
        await tx.insert(photoJobs).values({ imageId: upload.id, revision: source.revision, resources, requestedResources: resources });
      }
      await tx.delete(photoUploads).where(eq(photoUploads.id, upload.id));
      return true;
    });
  }

  async claim(leaseMs: number): Promise<Job | undefined> {
    return this.db.transaction(async (tx) => {
      const [next] = await tx.select({ imageId: photoJobs.imageId, attempts: photoJobs.attempts, batchId: photoJobs.batchId, remainingResources: photoJobs.resources })
        .from(photoJobs).innerJoin(images, eq(images.id, photoJobs.imageId))
        .where(and(eq(images.del, 0), sql`((${photoJobs.status} in ('pending', 'partial') and ${photoJobs.availableAt} <= now()) or (${photoJobs.status} = 'processing' and ${photoJobs.leaseUntil} <= now()))`))
        .orderBy(sql`${photoJobs.priority} desc`, photoJobs.availableAt, photoJobs.imageId)
        .limit(1).for("update", { of: photoJobs, skipLocked: true });
      if (!next) return;
      if (next.attempts >= maxAttempts) {
        await tx.update(photoJobs).set({ status: "failed", error: "Attempts exhausted", token: null, leaseUntil: null, updatedAt: new Date() }).where(eq(photoJobs.imageId, next.imageId));
        await this.markBatchItem(tx, next, "failed", { remainingResources: next.remainingResources, attempts: next.attempts, error: "已达到重试次数上限。" });
        return;
      }
      const [job] = await tx.update(photoJobs).set({ status: "processing", token: crypto.randomUUID(),
        attempts: next.attempts + 1, leaseUntil: new Date(Date.now() + leaseMs), error: null, updatedAt: new Date(),
      }).where(eq(photoJobs.imageId, next.imageId)).returning();
      return job;
    });
  }

  async resources(id: string) {
    return this.db.select().from(photoResources).where(eq(photoResources.imageId, id));
  }

  async expiredUploads(limit = 20) {
    return this.db.select().from(photoUploads)
      .where(sql`${photoUploads.expiresAt} <= now()`)
      .limit(limit);
  }

  async deleteUpload(id: string) {
    await this.db.delete(photoUploads).where(eq(photoUploads.id, id));
  }

  async renew(job: Job, leaseMs: number) {
    await this.db.update(photoJobs).set({ leaseUntil: new Date(Date.now() + leaseMs) })
      .where(and(eq(photoJobs.imageId, job.imageId), eq(photoJobs.token, job.token!), eq(photoJobs.status, "processing")));
  }

  async ownsClaim(job: Job) {
    const [current] = await this.db.select({ imageId: photoJobs.imageId }).from(photoJobs)
      .where(this.claimCondition(job)).limit(1);
    return Boolean(current);
  }

  private claimCondition(job: Job) {
    return and(eq(photoJobs.imageId, job.imageId), eq(photoJobs.revision, job.revision),
      eq(photoJobs.token, job.token!), eq(photoJobs.status, "processing"), gt(photoJobs.leaseUntil, sql`now()`));
  }

  async finish(job: Job, result: { rows: Resource[]; patch: Partial<typeof images.$inferInsert>; remaining: ResourceKind[]; error?: string }) {
    return this.db.transaction(async (tx) => {
      const status = !result.remaining.length ? "completed" : job.attempts >= maxAttempts ? "failed" : result.rows.length ? "partial" : "pending";
      const [current] = await tx.update(photoJobs).set({
        status,
        resources: result.remaining, force: job.force, error: result.error ?? null,
        updatedAt: new Date(),
        availableAt: new Date(Date.now() + Math.min(300_000, 5_000 * 2 ** job.attempts)), token: null, leaseUntil: null,
      }).where(this.claimCondition(job)).returning({ imageId: photoJobs.imageId });
      if (!current) return false;
      if (status === "completed" || status === "failed") await this.markBatchItem(tx, job, status, {
        remainingResources: result.remaining, attempts: job.attempts, error: result.error ?? null,
      });
      for (const row of result.rows) {
        await tx.insert(photoResources).values(row).onConflictDoUpdate({
          target: [photoResources.imageId, photoResources.kind], set: {
            revision: row.revision,
            version: row.version,
            location: row.location,
            key: row.key,
            width: row.width,
            height: row.height,
          },
        });
      }
      if (Object.keys(result.patch).length) {
        await tx.update(images).set(result.patch).where(and(eq(images.id, job.imageId), eq(images.del, 0)));
      }
      return true;
    });
  }

  async schedule(source: Source, kinds: ResourceKind[], force: boolean, priority: number, replacing?: Job) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(photoSources).where(eq(photoSources.imageId, source.imageId)).for("update");
      if (!current) return false;
      const [job] = await tx.select().from(photoJobs).where(eq(photoJobs.imageId, source.imageId)).for("update");
      if (replacing && (!job || job.token !== replacing.token || job.status !== "processing" || !job.leaseUntil || job.leaseUntil <= new Date())) return false;
      if (current.revision === source.revision && job && ["processing", "pending", "partial", "paused"].includes(job.status)) return false;
      const changed = current.revision !== source.revision;
      if (changed) {
        await tx.update(photoSources).set(source).where(eq(photoSources.imageId, source.imageId));
        await tx.update(images).set({ blurhash: null }).where(eq(images.id, source.imageId));
      }
      const resources = changed && !job?.runId ? [...RESOURCE_KINDS] : kinds;
      const values = { revision: source.revision, status: "pending" as const, resources,
        requestedResources: resources, runId: force ? crypto.randomUUID() : null,
        batchId: replacing?.batchId ?? null,
        force, priority, attempts: 0, availableAt: new Date(), token: null, leaseUntil: null, error: null, updatedAt: new Date() };
      if (!replacing && job && CANCELLABLE_STATUSES.includes(job.status)) await this.markBatchItem(tx, job, "skipped", {
        remainingResources: job.resources, attempts: job.attempts, error: "已被新的处理任务替换。",
      });
      await tx.insert(photoJobs).values({ imageId: source.imageId, ...values }).onConflictDoUpdate({ target: photoJobs.imageId, set: values });
      return true;
    });
  }

  async control(id: string, action: "pause" | "resume") {
    const statuses: Job["status"][] = action === "pause" ? ["processing", "pending", "partial"] : ["paused"];
    const result = await this.db.update(photoJobs).set({ status: action === "pause" ? "paused" : "pending",
      token: null, leaseUntil: null, availableAt: new Date(), updatedAt: new Date(),
      ...(action === "pause" ? { attempts: sql`greatest(0, ${photoJobs.attempts} - case when ${photoJobs.status} = 'processing' then 1 else 0 end)` } : {}),
    }).where(and(eq(photoJobs.imageId, id), inArray(photoJobs.status, statuses))).returning({ id: photoJobs.imageId });
    return result.length > 0;
  }

  async enqueue(ids: string[], kinds: ResourceKind[], resolveOriginal: (image: typeof images.$inferSelect) => Promise<Source | null>, batch?: BatchClaim) {
    const candidates = await this.db.select({ image: images, source: photoSources })
      .from(images).leftJoin(photoSources, eq(photoSources.imageId, images.id))
      .where(and(eq(images.del, 0), inArray(images.id, ids)));
    const scheduled: string[] = [];
    for (const { image, source } of candidates) {
      const original = source ?? await resolveOriginal(image);
      if (!original || classifyUpload(original.filename, original.mime) !== "image") continue;
      const enqueued = await this.db.transaction(async (tx) => {
        if (batch) {
          if (!(await this.lockActiveBatch(tx, batch.batchId))) return false;
          const [owned] = await tx.select({ token: photoTaskItems.token }).from(photoTaskItems)
            .where(this.batchClaimCondition(batch)).for("update");
          if (!owned) return false;
        }
        if (!source) {
          await tx.insert(photoSources).values(original).onConflictDoNothing();
        }
        const [current] = await tx.select({ revision: photoSources.revision }).from(photoSources)
          .innerJoin(images, eq(images.id, photoSources.imageId))
          .where(and(eq(photoSources.imageId, image.id), eq(images.del, 0)))
          .for("update", { of: photoSources });
        if (!current) return false;
        const values = {
          revision: current.revision, status: "pending" as const, resources: kinds, requestedResources: kinds,
          runId: crypto.randomUUID(), batchId: batch?.batchId ?? null, force: true, priority: batch ? 0 : 10, attempts: 0, availableAt: new Date(),
          token: null, leaseUntil: null, error: null, updatedAt: new Date(),
        };
        const result = await tx.insert(photoJobs).values({ imageId: image.id, ...values }).onConflictDoUpdate({
          target: photoJobs.imageId, set: values, setWhere: inArray(photoJobs.status, ["completed", "failed", "cancelled"]),
        }).returning({ imageId: photoJobs.imageId });
        if (batch && result.length) {
          await tx.update(photoTaskItems).set({ state: "queued", token: null, leaseUntil: null }).where(this.batchClaimCondition(batch));
        }
        return result.length > 0;
      });
      if (enqueued) scheduled.push(image.id);
    }
    if (batch && !scheduled.length) {
      await this.db.update(photoTaskItems).set({ state: "skipped", token: null, leaseUntil: null, result: skippedResult }).where(this.batchClaimCondition(batch));
    }
    return scheduled;
  }

  async retry(id: string, batchId?: string) {
    return this.db.transaction(async (tx) => {
      const [previous] = await tx.select({ batchId: photoJobs.batchId }).from(photoJobs)
        .where(and(eq(photoJobs.imageId, id), eq(photoJobs.status, "failed"), batchId ? eq(photoJobs.batchId, batchId) : undefined));
      if (!previous || (previous.batchId && !(await this.lockActiveBatch(tx, previous.batchId)))) return false;
      const [job] = await tx.update(photoJobs).set({
        status: "pending", attempts: 0, availableAt: new Date(), updatedAt: new Date(), error: null,
      }).where(and(eq(photoJobs.imageId, id), eq(photoJobs.status, "failed"),
        previous.batchId ? eq(photoJobs.batchId, previous.batchId) : isNull(photoJobs.batchId),
        sql`exists (select 1 from ${images} where ${images.id} = ${photoJobs.imageId} and ${images.del} = 0)`,
      )).returning({ imageId: photoJobs.imageId, batchId: photoJobs.batchId });
      if (job) await this.markBatchItem(tx, job, "queued");
      return Boolean(job);
    });
  }

  async cancelTask(id: string, runId: string | null) {
    return this.db.transaction(async (tx) => {
      const [job] = await tx.update(photoJobs).set(cancelledJob())
        .where(and(eq(photoJobs.imageId, id), inArray(photoJobs.status, CANCELLABLE_STATUSES),
          runId === null ? isNull(photoJobs.runId) : eq(photoJobs.runId, runId),
          sql`exists (select 1 from ${images} where ${images.id} = ${photoJobs.imageId} and ${images.del} = 0)`,
        )).returning({ imageId: photoJobs.imageId, batchId: photoJobs.batchId, remainingResources: photoJobs.resources, attempts: photoJobs.attempts });
      if (job) await this.markBatchItem(tx, job, "cancelled", { remainingResources: job.remainingResources, attempts: job.attempts, error: null });
      return Boolean(job);
    });
  }

  private taskRows() {
    return this.db.select({
      imageId: images.id, title: images.title, filename: photoSources.filename, status: photoJobs.status,
      requestedResources: sql<ResourceKind[]>`coalesce(${photoJobs.requestedResources}, ${JSON.stringify(RESOURCE_KINDS)}::jsonb)`,
      remainingResources: photoJobs.resources, runId: photoJobs.runId, batchId: photoJobs.batchId,
      attempts: photoJobs.attempts, updatedAt: photoJobs.updatedAt, error: photoJobs.error,
    }).from(photoJobs).innerJoin(images, eq(images.id, photoJobs.imageId))
      .innerJoin(photoSources, eq(photoSources.imageId, images.id));
  }

  async tasks(page: number, status?: ProcessingStatus, batchId?: string) {
    return this.taskRows()
      .where(and(eq(images.del, 0), status ? eq(photoJobs.status, status) : undefined, batchId ? eq(photoJobs.batchId, batchId) : undefined))
      .orderBy(desc(photoJobs.updatedAt), photoJobs.imageId).limit(26).offset((page - 1) * 25);
  }

  async task(id: string) {
    const [task] = await this.taskRows().where(and(eq(images.del, 0), eq(images.id, id))).limit(1);
    return task;
  }

  private batchClaimCondition(batch: BatchClaim) {
    return and(eq(photoTaskItems.batchId, batch.batchId), eq(photoTaskItems.imageId, batch.imageId),
      eq(photoTaskItems.state, "waiting"), eq(photoTaskItems.token, batch.token));
  }

  private async lockActiveBatch(tx: Transaction, batchId: string) {
    const [batch] = await tx.select({ id: photoTaskBatches.id }).from(photoTaskBatches)
      .where(and(eq(photoTaskBatches.id, batchId), isNull(photoTaskBatches.cancelledAt))).for("share");
    return Boolean(batch);
  }

  private async markBatchItem(tx: Transaction, job: Pick<Job, "batchId" | "imageId">, state: "queued" | "completed" | "failed" | "skipped" | "cancelled", result?: TaskItemSnapshot) {
    if (job.batchId) {
      await tx.update(photoTaskItems).set({ state, result: result ?? null }).where(and(eq(photoTaskItems.batchId, job.batchId), eq(photoTaskItems.imageId, job.imageId)));
    }
  }

  private async activeFullBatch(db: Database | Transaction) {
    const [active] = await db.select({ id: photoTaskBatches.id }).from(photoTaskItems)
      .innerJoin(photoTaskBatches, eq(photoTaskItems.batchId, photoTaskBatches.id))
      .leftJoin(images, eq(photoTaskItems.imageId, images.id))
      .where(and(eq(photoTaskBatches.scope, "all"), or(eq(photoTaskItems.state, "waiting"), and(eq(photoTaskItems.state, "queued"), eq(images.del, 0))))).limit(1);
    return Boolean(active);
  }

  async startBatch(kind: TaskKind, ids?: string[]) {
    return this.db.transaction(async (tx) => {
      if (!ids) {
        await tx.execute(sql`select pg_advisory_xact_lock(1869208151)`);
        if (await this.activeFullBatch(tx)) return null;
      }
      const [batch] = await tx.insert(photoTaskBatches).values({ id: crypto.randomUUID(), kind, scope: ids ? "selection" : "all" }).returning();
      if (ids) {
        const unique = [...new Set(ids)];
        await tx.execute(sql`insert into ${photoTaskItems} (batch_id, image_id)
          select ${batch.id}, value from jsonb_array_elements_text(${JSON.stringify(unique)}::jsonb)`);
        return { ...batch, total: unique.length };
      }
      const result = await tx.execute(sql`insert into ${photoTaskItems} (batch_id, image_id)
        select ${batch.id}, ${images.id} from ${images} where ${images.del} = 0`);
      return { ...batch, total: result.rowCount ?? 0 };
    });
  }

  async cancelBatch(batchId: string) {
    return this.db.transaction(async (tx) => {
      const [batch] = await tx.select({ id: photoTaskBatches.id }).from(photoTaskBatches)
        .where(and(eq(photoTaskBatches.id, batchId), isNull(photoTaskBatches.cancelledAt))).for("update");
      if (!batch) return false;
      await tx.update(photoJobs).set(cancelledJob())
        .where(and(eq(photoJobs.batchId, batchId), inArray(photoJobs.status, CANCELLABLE_STATUSES)));
      const result = await tx.update(photoTaskItems).set({ state: "cancelled", token: null, leaseUntil: null,
        result: sql`(select jsonb_build_object('remainingResources', ${photoJobs.resources}, 'attempts', ${photoJobs.attempts}, 'error', null)
          from ${photoJobs} where ${photoJobs.batchId} = ${photoTaskItems.batchId} and ${photoJobs.imageId} = ${photoTaskItems.imageId} and ${photoJobs.status} = 'cancelled')`,
      })
        .where(and(eq(photoTaskItems.batchId, batchId), inArray(photoTaskItems.state, ["waiting", "queued"])));
      if (!result.rowCount) return false;
      await tx.update(photoTaskBatches).set({ cancelledAt: new Date() }).where(eq(photoTaskBatches.id, batchId));
      return true;
    });
  }

  async claimBatch(leaseMs: number, compressionAvailable: boolean): Promise<BatchClaim | undefined> {
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select({ batchId: photoTaskItems.batchId, imageId: photoTaskItems.imageId, kind: photoTaskBatches.kind })
        .from(photoTaskItems).innerJoin(photoTaskBatches, eq(photoTaskBatches.id, photoTaskItems.batchId))
        .where(and(eq(photoTaskItems.state, "waiting"), sql`(${photoTaskItems.leaseUntil} is null or ${photoTaskItems.leaseUntil} <= now())`,
          compressionAvailable ? undefined : eq(photoTaskBatches.kind, "exif")))
        .orderBy(sql`${photoTaskBatches.scope} = 'selection' desc`, photoTaskBatches.createdAt, photoTaskItems.batchId, photoTaskItems.imageId)
        .limit(1).for("update", { of: photoTaskItems, skipLocked: true });
      if (!item) return;
      const token = crypto.randomUUID();
      await tx.update(photoTaskItems).set({ token, leaseUntil: new Date(Date.now() + leaseMs) })
        .where(and(eq(photoTaskItems.batchId, item.batchId), eq(photoTaskItems.imageId, item.imageId)));
      return { ...item, token };
    });
  }

  private batchRows(page: number, id?: string) {
    const recent = this.db.select().from(photoTaskBatches).where(id ? eq(photoTaskBatches.id, id) : undefined)
      .orderBy(desc(photoTaskBatches.createdAt), desc(photoTaskBatches.id)).limit(taskPageSize + 1).offset((page - 1) * taskPageSize).as("recent_batches");
    return this.db.select({ id: recent.id, kind: recent.kind, scope: recent.scope, createdAt: recent.createdAt, cancelledAt: recent.cancelledAt,
      total: sql<number>`count(${photoTaskItems.imageId})::int`,
      waiting: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'waiting')::int`,
      queued: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'queued' and ${images.del} = 0 and ${photoJobs.status} is distinct from 'processing')::int`,
      processing: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'queued' and ${images.del} = 0 and ${photoJobs.status} = 'processing')::int`,
      completed: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'completed')::int`,
      failed: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'failed')::int`,
      skipped: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'skipped' or (${photoTaskItems.state} = 'queued' and ${images.del} is distinct from 0))::int`,
      cancelled: sql<number>`count(*) filter (where ${photoTaskItems.state} = 'cancelled')::int`,
    }).from(recent).leftJoin(photoTaskItems, eq(photoTaskItems.batchId, recent.id))
      .leftJoin(images, eq(images.id, photoTaskItems.imageId))
      .leftJoin(photoJobs, and(eq(photoJobs.imageId, photoTaskItems.imageId), eq(photoJobs.batchId, recent.id)))
      .groupBy(recent.id, recent.kind, recent.scope, recent.createdAt, recent.cancelledAt).orderBy(desc(recent.createdAt), desc(recent.id));
  }

  async batches(page = 1) {
    const [rows, activeFull] = await Promise.all([this.batchRows(page), this.activeFullBatch(this.db)]);
    return { data: rows.slice(0, taskPageSize), hasNext: rows.length > taskPageSize, activeFull };
  }

  async batchDetail(id: string, page: number) {
    const [batch] = await this.batchRows(1, id);
    if (!batch) return;
    const rows = await this.db.select({ imageId: photoTaskItems.imageId, title: images.title,
      filename: sql<string | null>`coalesce(${images.image_name}, ${photoSources.filename})`, deleted: images.del,
      state: photoTaskItems.state, result: photoTaskItems.result, job: photoJobs,
    }).from(photoTaskItems)
      .leftJoin(images, eq(photoTaskItems.imageId, images.id))
      .leftJoin(photoSources, eq(photoTaskItems.imageId, photoSources.imageId))
      .leftJoin(photoJobs, and(eq(photoJobs.batchId, id), eq(photoJobs.imageId, photoTaskItems.imageId)))
      .where(eq(photoTaskItems.batchId, id)).orderBy(photoTaskItems.imageId).limit(taskPageSize + 1).offset((page - 1) * taskPageSize);
    const items = rows.slice(0, taskPageSize).map(({ imageId, title, filename, deleted, state, result, job }): PhotoTaskItem => {
      const status = state === "queued" ? deleted !== 0 ? "skipped" : job?.status ?? "pending" : state;
      return { imageId, title, filename, status, requestedResources: TASK_RESOURCES[batch.kind],
        remainingResources: result?.remainingResources ?? job?.resources ?? (status === "completed" ? [] : null),
        attempts: result?.attempts ?? job?.attempts ?? null,
        error: result?.error ?? job?.error ?? (status === "skipped" ? skippedResult.error : null),
        runId: job?.runId ?? null,
        retryable: status === "failed" && job?.status === "failed" && deleted === 0 && !batch.cancelledAt,
      };
    });
    return { batch, items, hasNext: rows.length > taskPageSize };
  }

  async statistics() {
    return this.db.select({ status: photoJobs.status, count: sql<number>`count(*)::int` })
      .from(photoJobs).innerJoin(images, eq(images.id, photoJobs.imageId)).where(eq(images.del, 0)).groupBy(photoJobs.status);
  }
}
