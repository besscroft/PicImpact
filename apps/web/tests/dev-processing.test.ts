import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import config from "../vite.config";

const { run, end } = vi.hoisted(() => ({
  run: vi.fn(async (_signal: AbortSignal) => {}),
  end: vi.fn(async () => {}),
}));

vi.mock("../src/server/db/pool", () => ({ createPostgresPool: () => ({ end }) }));
vi.mock("../src/server/auth", () => ({ createAuth: () => undefined }));
vi.mock("../src/server/storage-s3", () => ({ S3ObjectStorage: vi.fn() }));
vi.mock("../src/server/processing/worker-node", () => ({ createNodeProcessingWorker: () => ({ run }) }));

describe("development task processor", () => {
  const server = { middlewares: { use: vi.fn() } } as unknown as ViteDevServer;

  function apiPlugin() {
    const plugin = config.plugins?.find((entry) => entry && typeof entry === "object" && "name" in entry && entry.name === "picimpact-api");
    return plugin as { configureServer(server: ViteDevServer): void; closeBundle(): Promise<void> };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("starts the queue consumer by default and stops it before closing the database pool", async () => {
    vi.stubEnv("VITEST", undefined);
    vi.stubEnv("PICIMPACT_PROCESSING_INLINE", undefined);
    let runningSignal: AbortSignal | undefined;
    run.mockImplementationOnce((signal) => new Promise<void>((resolve) => {
      runningSignal = signal;
      signal.addEventListener("abort", () => resolve(), { once: true });
    }));
    const plugin = apiPlugin();
    plugin.configureServer(server);
    expect(run).toHaveBeenCalledOnce();
    expect(runningSignal?.aborted).toBe(false);
    expect(end).not.toHaveBeenCalled();
    await plugin.closeBundle();
    expect(runningSignal?.aborted).toBe(true);
    expect(end).toHaveBeenCalledOnce();
  });

  it("leaves queue consumption to a separate processor when explicitly disabled", async () => {
    vi.stubEnv("VITEST", undefined);
    vi.stubEnv("PICIMPACT_PROCESSING_INLINE", "false");
    const plugin = apiPlugin();
    plugin.configureServer(server);
    expect(run).not.toHaveBeenCalled();
    await plugin.closeBundle();
    expect(end).toHaveBeenCalledOnce();
  });
});
