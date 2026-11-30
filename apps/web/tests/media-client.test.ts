import { describe, expect, it, vi } from "vite-plus/test";

import { photoDetailSource, photoPreviewSource, photoProcessingLabel, startProcessingPolling } from "../src/media-client";

describe("managed media source selection", () => {
  it("never falls back to an original for a managed list card", () => {
    expect(photoPreviewSource({ media_managed: true, preview_url: null, url: "/api/media/p/original" })).toBeNull();
    expect(photoPreviewSource({ media_managed: true, preview_url: "/api/media/p/thumbnail/v1", url: "/api/media/p/original" })).toBe("/api/media/p/thumbnail/v1");
  });

  it("uses the original only for the detail viewer", () => {
    expect(photoDetailSource({ media_managed: true, preview_url: "/thumb", url: "/original" })).toBe("/original");
    expect(photoDetailSource({ media_managed: false, preview_url: "/preview", url: "/original" })).toBe("/preview");
  });

  it("explains pending processing without inventing an image URL", () => {
    expect(photoProcessingLabel("processing")).toBe("生成缩略图");
    expect(photoProcessingLabel("completed")).toBe("");
  });
});

it("pauses status requests in hidden tabs and stops polling completed photos", async () => {
  vi.useFakeTimers();
  const documentStub = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const fetchStub = vi.fn(async () => Response.json({ data: [{ id: "photo", processing_status: "completed" }] }));
  vi.stubGlobal("document", documentStub);
  vi.stubGlobal("fetch", fetchStub);
  const apply = vi.fn();
  const stop = startProcessingPolling(["photo"], true, apply, 20);
  try {
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchStub).not.toHaveBeenCalled();
    documentStub.visibilityState = "visible";
    documentStub.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchStub).toHaveBeenCalledExactlyOnceWith("/api/public/processing?id=photo", { signal: expect.any(AbortSignal) });
    expect(apply).toHaveBeenCalledExactlyOnceWith([{ id: "photo", processing_status: "completed" }]);
  } finally {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
