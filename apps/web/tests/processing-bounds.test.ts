import { expect, it } from "vite-plus/test";

import { readBoundedBody, resourceVersionFor } from "../src/server/processing/worker";

it("rejects a source body that exceeds the processing byte limit", async () => {
  const response = new Response(new Uint8Array([1, 2, 3, 4]));
  await expect(readBoundedBody(response, 3)).rejects.toThrow("processing input exceeds");
});

it("includes pipeline and thumbnail configuration in derivative versions", () => {
  expect(resourceVersionFor("source-revision", "thumbnail")).toMatch(/^1-/);
});
