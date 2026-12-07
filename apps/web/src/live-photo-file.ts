export function livePhotoExtension(name: string) {
  const ext = /\.(heic|heif|jpe?g|mov)$/i.exec(name)?.[1].toLowerCase();
  return ext === "jpeg" ? "jpg" : ext;
}

export async function uploadContentType(file: File) {
  if (/^(image|video)\//.test(file.type)) return file.type;
  if (file.type && file.type !== "application/octet-stream") return null;
  const extension = livePhotoExtension(file.name);
  if (!extension) return null;
  const header = new Uint8Array(await file.slice(0, 128).arrayBuffer());
  if (extension === "jpg") {
    return header[0] === 255 && header[1] === 216 && header[2] === 255 ? "image/jpeg" : null;
  }
  const text = new TextDecoder("latin1").decode(header);
  if (text.slice(4, 8) !== "ftyp" || header.length < 16) return null;
  const boxLength = new DataView(header.buffer).getUint32(0);
  if (boxLength < 16 || boxLength > file.size) return null;
  const brands = [text.slice(8, 12)];
  for (let index = 16; index + 4 <= Math.min(header.length, boxLength); index += 4) {
    brands.push(text.slice(index, index + 4));
  }
  if (extension === "mov") return brands.includes("qt  ") ? "video/quicktime" : null;
  if (brands.some((brand) => /^(heic|heix|hevc|hevx)$/.test(brand))) return `image/${extension}`;
  return null;
}
