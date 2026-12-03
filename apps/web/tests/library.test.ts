import { describe, expect, it } from "vite-plus/test";

import { createApp } from "../src/server/app";
import { MemoryPicImpactStore } from "./helpers";

async function fixture() {
  const store = new MemoryPicImpactStore();
  await store.upsertAlbum({ album_value: "/coast", name: "Coast", show: 0 });
  await store.upsertAlbum({ album_value: "/quiet", name: "Private album", show: 1 });
  await store.upsertAlbum({ album_value: "/deleted", name: "Deleted album", show: 0, del: 1 });
  await store.upsertImage({
    id: "coast",
    sort: 10,
    preview_url: "/coast.avif",
    show: 0,
    show_on_mainpage: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    exif: { dateTime: "2024:12:31 23:58:00", model: " X-T5 ", make: "FUJIFILM", lens_model: "XF 35mm" },
    labels: ["海边 / 夜景", " 海边 / 夜景 ", ""],
  });
  await store.setImageAlbum("coast", "/coast");
  await store.upsertImage({
    id: "bay",
    sort: 5,
    show: 0,
    show_on_mainpage: 0,
    createdAt: "2025-05-05T00:00:00.000Z",
    exif: { dateTime: "0000:00:00 00:00:00", model: "X-T5", lens_model: "XF 23mm" },
    labels: ["海边 / 夜景"],
  });
  for (const photo of [
    { id: "private-photo", show: 1 },
    { id: "deleted-photo", del: 1 },
    { id: "private-album-photo" },
    { id: "deleted-album-photo" },
  ]) {
    await store.upsertImage({
      show: 0,
      show_on_mainpage: 1,
      sort: 50,
      exif: { dateTime: "2024:02:03 10:00:00", model: "Other camera", lens_model: "Other lens" },
      labels: ["海边 / 夜景", "Hidden tag"],
      ...photo,
    });
  }
  await store.setImageAlbum("private-album-photo", "/quiet");
  await store.setImageAlbum("deleted-album-photo", "/deleted");
  await store.setImageAlbum("private-photo", "/coast");
  return createApp({ store });
}

describe("public photo library", () => {
  it("returns all five public sections together, matching individual dimension results", async () => {
    const app = await fixture();
    const response = await app.request("/api/public/library/overview");
    expect(response.status).toBe(200);
    const { data } = await response.json() as { data: Record<string, unknown> };
    const dimensions = ["year", "camera", "lens", "album", "tag"];
    expect(Object.keys(data)).toEqual(dimensions);
    for (const dimension of dimensions) {
      const section = await app.request(`/api/public/library?dimension=${dimension}`);
      expect(data[dimension]).toEqual((await section.json() as { data: unknown }).data);
    }
  });

  it("includes empty sections in the public overview", async () => {
    const app = createApp({ store: new MemoryPicImpactStore() });
    const response = await app.request("/api/public/library/overview");
    expect(await response.json()).toEqual({ data: { year: [], camera: [], lens: [], album: [], tag: [] } });
  });

  it.each([
    ["year", [["2025", 1], ["2024", 1]]],
    ["camera", [["X-T5", 2]]],
    ["lens", [["XF 23mm", 1], ["XF 35mm", 1]]],
    ["album", [["/coast", 1]]],
    ["tag", [["海边 / 夜景", 2]]],
  ])("lists and paginates the same public groups for %s", async (dimension, groups) => {
    const app = await fixture();
    const response = await app.request(`/api/public/library?dimension=${dimension}`);
    expect(response.status).toBe(200);
    const { data } = await response.json() as {
      data: Array<{ value: string; count: number; covers: Array<{ id: string }> }>;
    };
    expect(data.map(({ value, count }) => [value, count])).toEqual(groups);

    for (const group of data) {
      expect(group.covers).toHaveLength(Math.min(group.count, 7));
      const query = new URLSearchParams({ dimension, value: group.value, pageSize: "1" });
      const page = await app.request(`/api/public/images?${query}`);
      expect(page.status).toBe(200);
      expect(await page.json()).toMatchObject({ total: group.count, data: [{ id: group.covers[0].id }] });
    }
  });

  it("uses the public album name and returns a compact preview cover", async () => {
    const app = await fixture();
    const response = await app.request("/api/public/library?dimension=album");
    expect(await response.json()).toMatchObject({
      data: [{ value: "/coast", label: "Coast", count: 1, covers: [{ id: "coast", preview_url: "/coast.avif" }] }],
    });
  });

  it("returns three cover and four fan photos in feed order without truncating the group count", async () => {
    const store = new MemoryPicImpactStore();
    for (let day = 1; day <= 9; day += 1) {
      const id = `photo-${day}`;
      await store.upsertImage({ id, show: day === 9 ? 1 : 0, preview_url: `/${id}.avif`, createdAt: `2026-02-0${day}T00:00:00.000Z` });
    }
    const app = createApp({ store });
    const response = await app.request("/api/public/library?dimension=year");
    const { data: [group] } = await response.json() as { data: Array<{ count: number; covers: Array<{ id: string }> }> };
    expect(group.count).toBe(8);
    expect(group.covers.map(({ id }) => id)).toEqual(["photo-8", "photo-7", "photo-6", "photo-5", "photo-4", "photo-3", "photo-2"]);
  });

  it("preserves homepage scope and rejects incomplete filters", async () => {
    const app = await fixture();
    expect(await (await app.request("/api/public/images")).json()).toMatchObject({ total: 1, data: [{ id: "bay" }] });
    expect((await app.request("/api/public/images?dimension=tag")).status).toBe(400);
    expect((await app.request("/api/public/library?dimension=iso")).status).toBe(400);
    expect(await (await app.request("/api/public/images?dimension=album&value=%2Fquiet")).json()).toMatchObject({ total: 0, data: [] });
  });
});
