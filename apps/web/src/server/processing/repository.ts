import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "../db";
import { images, imagesAlbumsRelation, photoJobs, photoResources, photoSources, photoUploads } from "../db/schema";
import { RESOURCE_KINDS, type ResourceKind } from "./model";

export type Upload = typeof photoUploads.$inferSelect;
export type Source = typeof photoSources.$inferSelect;
export type Job = typeof photoJobs.$inferSelect;
export type Resource = typeof photoResources.$inferSelect;
const maxAttempts = 4;
const galleryResource = alias(photoResources, "gallery_resource");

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
      if (!photo.videoOnly) await tx.insert(photoJobs).values({ imageId: upload.id, revision: source.revision, resources: [...RESOURCE_KINDS] });
      await tx.delete(photoUploads).where(eq(photoUploads.id, upload.id));
      return true;
    });
  }

  async claim(leaseMs: number): Promise<Job | undefined> {
    return this.db.transaction(async (tx) => {
      const [next] = await tx.select({ imageId: photoJobs.imageId, attempts: photoJobs.attempts })
        .from(photoJobs).innerJoin(images, eq(images.id, photoJobs.imageId))
        .where(and(eq(images.del, 0), sql`((${photoJobs.status} in ('pending', 'partial') and ${photoJobs.availableAt} <= now()) or (${photoJobs.status} = 'processing' and ${photoJobs.leaseUntil} <= now()))`))
        .orderBy(sql`${photoJobs.priority} desc`, photoJobs.availableAt, photoJobs.imageId)
        .limit(1).for("update", { of: photoJobs, skipLocked: true });
      if (!next) return;
      if (next.attempts >= maxAttempts) {
        await tx.update(photoJobs).set({ status: "failed", error: "Attempts exhausted", token: null, leaseUntil: null }).where(eq(photoJobs.imageId, next.imageId));
        return;
      }
      const [job] = await tx.update(photoJobs).set({ status: "processing", token: crypto.randomUUID(),
        attempts: next.attempts + 1, leaseUntil: new Date(Date.now() + leaseMs), error: null,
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

  async finish(job: Job, result: { rows: Resource[]; patch: Partial<typeof images.$inferInsert>; remaining: ResourceKind[]; error?: string }) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.update(photoJobs).set({
        status: !result.remaining.length ? "completed" : job.attempts >= maxAttempts ? "failed" : result.rows.length ? "partial" : "pending",
        resources: result.remaining, force: job.force, error: result.error ?? null,
        availableAt: new Date(Date.now() + Math.min(300_000, 5_000 * 2 ** job.attempts)), token: null, leaseUntil: null,
      }).where(and(eq(photoJobs.imageId, job.imageId), eq(photoJobs.revision, job.revision),
        eq(photoJobs.token, job.token!), eq(photoJobs.status, "processing"), gt(photoJobs.leaseUntil, sql`now()`),
      )).returning({ imageId: photoJobs.imageId });
      if (!current) return false;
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

  async schedule(source: Source, kinds: ResourceKind[], force: boolean, priority: number) {
    return this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(photoSources).where(eq(photoSources.imageId, source.imageId)).for("update");
      if (!current) return false;
      const [job] = await tx.select().from(photoJobs).where(eq(photoJobs.imageId, source.imageId)).for("update");
      if (current.revision === source.revision && job && ["processing", "pending", "partial", "paused"].includes(job.status)) return false;
      const changed = current.revision !== source.revision;
      if (changed) {
        await tx.update(photoSources).set(source).where(eq(photoSources.imageId, source.imageId));
        await tx.update(images).set({ blurhash: null }).where(eq(images.id, source.imageId));
      }
      const values = { revision: source.revision, status: "pending" as const, resources: changed ? [...RESOURCE_KINDS] : kinds,
        force, priority, attempts: 0, availableAt: new Date(), token: null, leaseUntil: null, error: null };
      await tx.insert(photoJobs).values({ imageId: source.imageId, ...values }).onConflictDoUpdate({ target: photoJobs.imageId, set: values });
      return true;
    });
  }

  async control(id: string, action: "pause" | "resume") {
    const statuses: Job["status"][] = action === "pause" ? ["processing", "pending", "partial"] : ["paused"];
    const result = await this.db.update(photoJobs).set({ status: action === "pause" ? "paused" : "pending",
      token: null, leaseUntil: null, availableAt: new Date(),
      ...(action === "pause" ? { attempts: sql`greatest(0, ${photoJobs.attempts} - case when ${photoJobs.status} = 'processing' then 1 else 0 end)` } : {}),
    }).where(and(eq(photoJobs.imageId, id), inArray(photoJobs.status, statuses))).returning({ id: photoJobs.imageId });
    return result.length > 0;
  }

  async statistics() {
    return this.db.select({ status: photoJobs.status, count: sql<number>`count(*)::int` })
      .from(photoJobs).innerJoin(images, eq(images.id, photoJobs.imageId)).where(eq(images.del, 0)).groupBy(photoJobs.status);
  }
}
