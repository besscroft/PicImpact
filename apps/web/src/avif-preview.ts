export const AVIF_PREVIEW = {
  extension: "avif",
  mime: "image/avif",
  maxEdge: 640,
  quality: 50,
  effort: 2,
  chromaSubsampling: "4:2:0",
} as const;

export const AVIF_GALLERY_MAX_WIDTH = 1536;

export function hasAvifBrand(buffer: ArrayBuffer) {
  if (buffer.byteLength < 16) return false;
  const view = new DataView(buffer);
  const size = view.getUint32(0);
  if (view.getUint32(4) !== 0x66747970 || size < 16 || size > buffer.byteLength || size % 4 !== 0) return false;
  const avif = 0x61766966;
  if (view.getUint32(8) === avif) return true;
  for (let offset = 16; offset < size; offset += 4) {
    if (view.getUint32(offset) === avif) return true;
  }
  return false;
}
