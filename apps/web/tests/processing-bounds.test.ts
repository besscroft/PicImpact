import { expect, it, vi } from "vite-plus/test";

import type { Job, ProcessingRepository } from "../src/server/processing/repository";
import type { ProcessingService } from "../src/server/processing/service";
import { ProcessingWorker, readBoundedBody, resourceVersionFor } from "../src/server/processing/worker";

it("rejects a source body that exceeds the processing byte limit", async () => {
  const response = new Response(new Uint8Array([1, 2, 3, 4]));
  await expect(readBoundedBody(response, 3)).rejects.toThrow("processing input exceeds");
});

it("uses a new thumbnail cache version for longest-edge AVIF resizing", () => {
  expect(resourceVersionFor("source-revision", "thumbnail")).toMatch(/^4-640-50-2-420-/);
});

it("gives each manual compression run its own immutable AVIF version", () => {
  expect(resourceVersionFor("same-original", "thumbnail", "run-one"))
    .not.toBe(resourceVersionFor("same-original", "thumbnail", "run-two"));
  expect(resourceVersionFor("same-original", "thumbnail", "run-one"))
    .not.toBe(resourceVersionFor("same-original", "thumbnail"));
});

it("reports a failed job write without discarding the rest of a processing tick", async () => {
  const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  const completed = vi.fn(async () => undefined);
  const repository = {
    expiredUploads: async () => [],
    claim: vi.fn()
      .mockResolvedValueOnce({ imageId: "interrupted", resources: ["metadata"] } satisfies Partial<Job>)
      .mockResolvedValueOnce({ imageId: "next", resources: ["metadata"] } satisfies Partial<Job>),
    seen: async (id: string) => {
      if (id === "interrupted") throw reset;
      await completed();
      return undefined;
    },
    finish: async () => { throw reset; },
  } as unknown as ProcessingRepository;
  const logger = { info: vi.fn(), error: vi.fn() };
  const worker = new ProcessingWorker({
    repository,
    service: {} as ProcessingService,
    derive: vi.fn(),
    concurrency: 2,
    logger,
  });

  await expect(worker.tick()).resolves.toBe(2);
  expect(completed).toHaveBeenCalledOnce();
  expect(logger.error).toHaveBeenCalledWith("Could not finish image processing job", { imageId: "interrupted", error: reset });
});
