import { describe, expect, it } from "vitest";
import { createApp } from "../src/server/app";
import type { AdminPhotoPage } from "../src/types";
import { MemoryPicImpactStore } from "./helpers";

async function setup() {
  const store = new MemoryPicImpactStore();
  await store.upsertAlbum({ album_value: "/old", name: "Old" });
  await store.upsertAlbum({ album_value: "/new", name: "New", show: 1 });
  await store.upsertAlbum({ album_value: "/deleted", name: "Deleted", del: 1 });
  for (const id of ["first", "second", "unselected", "deleted"]) {
    await store.upsertImage({ id, del: id === "deleted" ? 1 : 0, show: 0, show_on_mainpage: 0 });
    await store.setImageAlbum(id, "/old");
  }
  const app = createApp({ store });
  const changeAlbum = (body: unknown) => app.request("/api/photos/batch-album", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const listPhotos = async (query = "") => {
    const response = await app.request(`/api/photos${query}`);
    expect(response.status).toBe(200);
    return (await response.json() as AdminPhotoPage).data;
  };
  return { changeAlbum, listPhotos, store };
}

describe("batch photo album API", () => {
  it("replaces only selected active photos' albums and counts unique IDs", async () => {
    const { listPhotos, changeAlbum } = await setup();
    const response = await changeAlbum({
      ids: ["first", "second", "second", "missing", "deleted"], album_value: "/new",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { updated: 2 } });
    expect((await listPhotos("?album=%2Fnew")).map(({ id }) => id).sort()).toEqual(["first", "second"]);
    expect((await listPhotos("?album=%2Fold")).map(({ id }) => id)).toEqual(["unselected"]);
  });

  it("clears the album without deleting the photo", async () => {
    const { listPhotos, changeAlbum } = await setup();
    const response = await changeAlbum({ ids: ["first"], album_value: null });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { updated: 1 } });
    const photo = (await listPhotos()).find(({ id }) => id === "first");
    expect(photo).toMatchObject({ id: "first", del: 0, show: 0, show_on_mainpage: 0 });
    expect(photo?.album_value).toBeUndefined();
  });

  it.each(["/missing", "/deleted"])("rejects unavailable album %s without removing old bindings", async (album_value) => {
    const { listPhotos, changeAlbum } = await setup();
    const response = await changeAlbum({ ids: ["first"], album_value });
    expect(response.status).toBe(400);
    expect(await listPhotos("?album=%2Fold")).toContainEqual(expect.objectContaining({ id: "first" }));
  });

  it.each([{ ids: [], album_value: null }, { ids: ["first"] }, { ids: ["first"], album_value: "" }])(
    "rejects an invalid request: %j",
    async (body) => {
      const { changeAlbum } = await setup();
      expect((await changeAlbum(body)).status).toBe(400);
    },
  );

  it("requires an admin session", async () => {
    const { store } = await setup();
    const app = createApp({ store, auth: {
      handler: () => new Response(),
      isRegistrationOpen: async () => false,
      api: { getSession: async () => null },
    } });
    const response = await app.request("/api/photos/batch-album", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ["first"], album_value: null }),
    });
    expect(response.status).toBe(401);
  });
});
