export async function readBlobWithProgress(response: Response, onProgress: (progress: number | null) => void) {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`File request failed (${response.status})`);
  }

  const length = Number(response.headers.get("content-length"));
  const encoding = response.headers.get("content-encoding");
  if (!response.body || !Number.isSafeInteger(length) || length <= 0 || (encoding && encoding !== "identity")) {
    onProgress(null);
    return response.blob();
  }

  let received = 0;
  onProgress(0);
  const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      onProgress(received > length ? null : Math.floor(received * 100 / length));
      controller.enqueue(chunk);
    },
  }));
  return new Response(stream, { headers: { "Content-Type": response.headers.get("content-type") ?? "" } }).blob();
}
