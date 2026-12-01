export function analyzePhoto(pixels: Uint8ClampedArray) {
  const channels = Array.from({ length: 4 }, () => new Uint32Array(128));
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  let shadows = 0;
  let highlights = 0;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    if (!pixels[offset + 3]) continue;
    const [red, green, blue] = [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
    const luminance = Math.round(0.2126 * red + 0.7152 * green + 0.0722 * blue);
    channels[0][red >> 1]++;
    channels[1][green >> 1]++;
    channels[2][blue >> 1]++;
    channels[3][luminance >> 1]++;
    count++;
    sum += luminance;
    sumSquares += luminance * luminance;
    if (luminance < 64) shadows++;
    if (luminance > 192) highlights++;
  }
  if (!count) return null;
  const mean = sum / count;
  const brightness = Math.round(mean * 100 / 255);
  const contrast = Math.min(100, Math.round(Math.sqrt(Math.max(0, sumSquares / count - mean ** 2)) * 100 / 128));
  const tone = contrast > 60 ? "高反差"
    : brightness < 35 && shadows / count > 0.4 ? "低调"
    : brightness > 65 && highlights / count > 0.4 ? "高调" : "中间调";
  return { channels, tone, brightness, contrast,
    shadows: Math.round(shadows * 100 / count), highlights: Math.round(highlights * 100 / count) };
}

export function loadPhotoImage(source: string, signal: AbortSignal) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    signal.throwIfAborted();
    const image = new Image();
    if (new URL(source, location.href).origin !== location.origin) image.crossOrigin = "anonymous";
    const cleanup = () => {
      signal.removeEventListener("abort", cancel);
      image.onload = image.onerror = null;
    };
    const cancel = () => {
      cleanup();
      image.removeAttribute("src");
      reject(signal.reason);
    };
    signal.addEventListener("abort", cancel, { once: true });
    image.onload = () => { cleanup(); resolve(image); };
    image.onerror = () => { cleanup(); reject(new Error("Image could not be loaded")); };
    image.src = source;
  });
}
