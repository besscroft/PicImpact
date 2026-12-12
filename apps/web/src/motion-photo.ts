import { DOMParser, type Element } from "@xmldom/xmldom";

export type MotionPhoto = { kind: "paired"; photo: File; video: File } | { kind: "still" } | { kind: "invalid" };

const XMP_HEADER = "http://ns.adobe.com/xap/1.0/\0";
const CAMERA = "http://ns.google.com/photos/1.0/camera/";
const CONTAINER = "http://ns.google.com/photos/1.0/container/";
const ITEM = "http://ns.google.com/photos/1.0/container/item/";
const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const READ_SIZE = 64 * 1024;

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid motion photo container");
}

function ascii(bytes: Uint8Array, offset: number, length: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

class BlobReader {
  private offset = 0;
  private cache = new Uint8Array(0);

  constructor(readonly file: File) {}

  async read(offset: number, length: number) {
    requireValid(offset >= 0 && length >= 0 && offset + length <= this.file.size && length <= READ_SIZE);
    if (offset < this.offset || offset + length > this.offset + this.cache.length) {
      this.cache = new Uint8Array(await this.file.slice(offset, offset + READ_SIZE).arrayBuffer());
      this.offset = offset;
    }
    return this.cache.subarray(offset - this.offset, offset - this.offset + length);
  }

  async view(offset: number, length: number) {
    const bytes = await this.read(offset, length);
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
}

async function jpegLayout(reader: BlobReader) {
  const packets: string[] = [];
  let offset = 2;
  let scanned = false;
  while (offset < reader.file.size) {
    requireValid((await reader.read(offset++, 1))[0] === 255);
    let marker: number;
    do { marker = (await reader.read(offset++, 1))[0]!; } while (marker === 255);
    if (marker === 217) {
      requireValid(scanned);
      return { imageEnd: offset, packets };
    }
    requireValid(marker >= 192 && marker !== 216 && (marker < 208 || marker > 215));
    const size = (await reader.view(offset, 2)).getUint16(0);
    requireValid(size >= 2 && offset + size <= reader.file.size);
    if (marker === 225 && size >= 2 + XMP_HEADER.length) {
      const segment = await reader.read(offset + 2, size - 2);
      if (ascii(segment, 0, XMP_HEADER.length) === XMP_HEADER) {
        requireValid(packets.length < 16);
        packets.push(new TextDecoder().decode(segment.subarray(XMP_HEADER.length)).replace(/\0+$/, ""));
      }
    }
    offset += size;
    if (marker !== 218) continue;
    scanned = true;
    let markerStart = -1;
    scan: while (offset < reader.file.size) {
      const block = await reader.read(offset, Math.min(READ_SIZE, reader.file.size - offset));
      for (let index = 0; index < block.length; index++) {
        const byte = block[index]!;
        if (byte === 255) {
          if (markerStart < 0) markerStart = offset + index;
        } else if (markerStart >= 0) {
          if (byte !== 0 && (byte < 208 || byte > 215)) {
            offset = markerStart;
            break scan;
          }
          markerStart = -1;
        }
      }
      offset += block.length;
    }
  }
  throw new Error("Missing JPEG end marker");
}

function numberField(text: string | null) {
  if (text == null) return undefined;
  const number = Number(text);
  requireValid(/^\d+$/.test(text.trim()) && Number.isSafeInteger(number));
  return number;
}

function property(element: Element, namespace: string, name: string) {
  return element.hasAttributeNS(namespace, name) ? element.getAttributeNS(namespace, name)
    : Array.from(element.childNodes).find((child): child is Element => child.nodeType === 1
      && (child as Element).namespaceURI === namespace && (child as Element).localName === name)?.textContent ?? null;
}

function motionXmp(packets: string[], imageEnd: number, fileEnd: number) {
  let advertised = false;
  let legacyLength: number | undefined;
  let declaredStart: { start: number; minimum: number } | undefined;
  for (const packet of packets) {
    if (!packet.includes(CAMERA) && !packet.includes(CONTAINER)) continue;
    requireValid(!/<!DOCTYPE/i.test(packet));
    const document = new DOMParser({ onError: (level) => { if (level !== "warning") requireValid(false); } })
      .parseFromString(packet, "application/xml");
    for (const description of Array.from(document.getElementsByTagNameNS(RDF, "Description"))) {
      const motion = property(description, CAMERA, "MotionPhoto");
      const micro = property(description, CAMERA, "MicroVideo");
      if (motion === "1" || micro === "1") advertised = true;
      if (micro !== "0") {
        const length = numberField(property(description, CAMERA, "MicroVideoOffset"));
        if (length !== undefined) {
          requireValid(legacyLength === undefined || legacyLength === length);
          legacyLength = length;
        }
      }
      if (motion === "0") continue;
      const directory = description.getElementsByTagNameNS(CONTAINER, "Directory").item(0);
      if (!directory) continue;
      const items = Array.from(directory.getElementsByTagNameNS(CONTAINER, "Item"));
      const semantic = (entry: Element) => property(entry, ITEM, "Semantic");
      const videos = items.filter((entry) => semantic(entry) === "MotionPhoto");
      if (videos.length === 0) continue;
      const primary = items[0];
      const last = items.at(-1);
      requireValid(primary && last && semantic(primary) === "Primary" && videos.length === 1 && videos[0] === last);
      requireValid(property(primary, ITEM, "Mime") === "image/jpeg" && property(last, ITEM, "Mime") === "video/mp4");
      let offset = imageEnd + (numberField(property(primary, ITEM, "Padding")) ?? 0);
      const primaryLength = numberField(property(primary, ITEM, "Length"));
      requireValid(!primaryLength || primaryLength === imageEnd);
      for (const entry of items.slice(1, -1)) {
        const length = numberField(property(entry, ITEM, "Length"));
        requireValid(length !== undefined && length <= fileEnd - offset);
        offset += length;
      }
      const length = numberField(property(last, ITEM, "Length"));
      requireValid(length && length <= fileEnd - offset);
      const start = fileEnd - length;
      requireValid(declaredStart === undefined || declaredStart.start === start && declaredStart.minimum === offset);
      declaredStart = { start, minimum: offset };
    }
  }
  return { declaredStart, legacyLength, advertised };
}

async function samsungTrailer(reader: BlobReader, imageEnd: number) {
  const end = reader.file.size;
  if (end - imageEnd < 8 || ascii(await reader.read(end - 4, 4), 0, 4) !== "SEFT") return;
  const length = (await reader.view(end - 8, 4)).getUint32(0, true);
  const directoryStart = end - 8 - length;
  requireValid(length >= 12 && length <= READ_SIZE && directoryStart >= imageEnd);
  const directory = await reader.view(directoryStart, length);
  const count = directory.getUint32(8, true);
  requireValid(directory.getUint32(0) === 0x53454648 && count <= (length - 12) / 12);
  let video: { start: number; end: number } | undefined;
  let trailerStart = directoryStart;
  for (let index = 0; index < count; index++) {
    const entry = 12 + 12 * index;
    const offset = directory.getUint32(entry + 4, true);
    const size = directory.getUint32(entry + 8, true);
    const start = directoryStart - offset;
    if (start < imageEnd || size < 8 || size > offset) {
      return { video: undefined, trailerStart: directoryStart, staleOffsets: true };
    }
    trailerStart = Math.min(trailerStart, start);
    if (directory.getUint16(entry + 2, true) !== 0x0a30) continue;
    const header = await reader.view(start, 8);
    const nameSize = header.getUint32(4, true);
    requireValid(!video && nameSize === "MotionPhoto_Data".length && size >= 8 + nameSize);
    requireValid(ascii(await reader.read(start + 8, nameSize), 0, nameSize) === "MotionPhoto_Data");
    const payloadStart = start + 8 + nameSize;
    const payloadEnd = start + size;
    if (payloadEnd - payloadStart === 12 && ascii(await reader.read(payloadStart, 4), 0, 4) === "mpv2") {
      const pointer = await reader.view(payloadStart, 12);
      const dataStart = pointer.getUint32(4);
      const dataSize = pointer.getUint32(8);
      requireValid(dataStart >= imageEnd && dataSize > 0 && dataStart + dataSize <= start);
      video = { start: dataStart, end: dataStart + dataSize };
    } else {
      video = { start: payloadStart, end: payloadEnd };
    }
  }
  return { video, trailerStart, staleOffsets: false };
}

type Box = { type: string; start: number; payload: number; end: number };

async function* boxes(reader: BlobReader, start: number, end: number): AsyncGenerator<Box> {
  let count = 0;
  while (start < end) {
    requireValid(++count <= 8192 && end - start >= 8);
    const bytes = await reader.read(start, 8);
    const type = ascii(bytes, 4, 4);
    const size = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(0);
    const headerSize = size === 1 ? 16 : 8;
    requireValid(end - start >= headerSize);
    const length = size === 1 ? Number((await reader.view(start + 8, 8)).getBigUint64(0)) : size || end - start;
    requireValid(Number.isSafeInteger(length) && length >= headerSize && length <= end - start);
    yield { type, start, payload: start + headerSize, end: start + length };
    start += length;
  }
}

async function brands(reader: BlobReader, box: Box) {
  const length = box.end - box.payload;
  requireValid(length >= 8 && length <= 1024 && length % 4 === 0);
  const data = await reader.read(box.payload, length);
  const major = ascii(data, 0, 4);
  const compatible = new Set([major]);
  for (let offset = 8; offset < length; offset += 4) compatible.add(ascii(data, offset, 4));
  return { major, compatible };
}

function imageType(compatible: Set<string>) {
  if (compatible.has("avif") || compatible.has("avis")) return "image/avif";
  if (["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"].some((brand) => compatible.has(brand))) return "image/heic";
  if (compatible.has("mif1") || compatible.has("msf1")) return "image/heif";
}

async function hasVideoTrack(reader: BlobReader, movie: Box) {
  for await (const track of boxes(reader, movie.payload, movie.end)) {
    if (track.type !== "trak") continue;
    for await (const media of boxes(reader, track.payload, track.end)) {
      if (media.type !== "mdia") continue;
      for await (const handler of boxes(reader, media.payload, media.end)) {
        if (handler.type === "hdlr" && handler.end - handler.payload >= 24
          && ascii(await reader.read(handler.payload + 8, 4), 0, 4) === "vide") return true;
      }
    }
  }
  return false;
}

async function videoType(reader: BlobReader, start: number, end: number) {
  let mime: string | undefined;
  let media = false;
  let track = false;
  for await (const box of boxes(reader, start, end)) {
    if (box.start === start) {
      requireValid(box.type === "ftyp");
      const { major, compatible } = await brands(reader, box);
      requireValid(!imageType(compatible) && (major === "qt  " || [...compatible].some((brand) => /^(isom|iso[2-9]|mp4[12]|avc1|dash|M4V )$/.test(brand))));
      mime = major === "qt  " ? "video/quicktime" : "video/mp4";
    }
    if (box.type === "moov") track = await hasVideoTrack(reader, box) || track;
    if (box.type === "mdat" && box.payload < box.end) media = true;
  }
  requireValid(mime && track && media);
  return mime;
}

export async function readPairedVideoType(file: File) {
  try {
    return await videoType(new BlobReader(file), 0, file.size);
  } catch {
    return undefined;
  }
}

export async function readPairedImageType(file: File) {
  const reader = new BlobReader(file);
  try {
    if (file.size < 8) return;
    const header = await reader.read(0, Math.min(file.size, 12));
    if (header[0] === 255 && header[1] === 216) {
      await jpegLayout(reader);
      return "image/jpeg";
    }
    if (ascii(header, 4, 4) === "ftyp") {
      for await (const box of boxes(reader, 0, file.size)) {
        return imageType((await brands(reader, box)).compatible);
      }
    }
    if (ascii(header, 0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
    if (ascii(header, 0, 4) === "RIFF" && ascii(header, 8, 4) === "WEBP") return "image/webp";
    if (["II*\0", "MM\0*"].includes(ascii(header, 0, 4))) return "image/tiff";
  } catch {
    return undefined;
  }
}

function filePart(file: File, start: number, end: number, mime: string) {
  const stem = file.name.replace(/\.[^.]+$/, "") || "motion-photo";
  const ext = mime === "image/jpeg" ? "jpg" : mime === "video/quicktime" ? "mov" : mime.split("/")[1];
  return new File([file.slice(start, end)], `${stem}.${ext}`, { type: mime, lastModified: file.lastModified });
}

async function pair(reader: BlobReader, imageEnd: number, mime: string, start: number, end: number): Promise<MotionPhoto> {
  requireValid(imageEnd <= start && start < end && end <= reader.file.size);
  const video = await videoType(reader, start, end);
  return { kind: "paired", photo: filePart(reader.file, 0, imageEnd, mime), video: filePart(reader.file, start, end, video) };
}

export async function readMotionPhoto(file: File): Promise<MotionPhoto> {
  const reader = new BlobReader(file);
  try {
    if (file.size >= 2 && (await reader.view(0, 2)).getUint16(0) === 0xffd8) {
      const { imageEnd, packets } = await jpegLayout(reader);
      const trailer = await samsungTrailer(reader, imageEnd);
      const fileEnd = trailer?.trailerStart ?? file.size;
      if (trailer?.video) return await pair(reader, imageEnd, "image/jpeg", trailer.video.start, trailer.video.end);
      const { declaredStart, legacyLength, advertised } = motionXmp(packets, imageEnd, fileEnd);
      if (declaredStart) {
        const { start, minimum } = declaredStart;
        requireValid(start === minimum || (start - minimum >= 8 && ascii(await reader.read(minimum, 8), 0, 8) === "aecDebug"));
        return await pair(reader, imageEnd, "image/jpeg", start, fileEnd);
      }
      if (legacyLength !== undefined) {
        requireValid(legacyLength > 0);
        const candidates = trailer?.staleOffsets ? [file.size - legacyLength, fileEnd - legacyLength] : [fileEnd - legacyLength, file.size - legacyLength];
        for (const start of new Set(candidates)) {
          if (start >= imageEnd && fileEnd - start >= 8 && ascii(await reader.read(start + 4, 4), 0, 4) === "ftyp") {
            return await pair(reader, imageEnd, "image/jpeg", start, fileEnd);
          }
        }
        return { kind: "invalid" };
      }
      requireValid(!trailer?.staleOffsets);
      if (fileEnd - imageEnd >= 8 && ascii(await reader.read(imageEnd + 4, 4), 0, 4) === "ftyp") {
        return await pair(reader, imageEnd, "image/jpeg", imageEnd, fileEnd);
      }
      return { kind: advertised ? "invalid" : "still" };
    }
    if (file.size < 8 || ascii(await reader.read(4, 4), 0, 4) !== "ftyp") return { kind: "still" };
    let mime: string | undefined;
    let metadata = false;
    for await (const box of boxes(reader, 0, file.size)) {
      if (box.start === 0) {
        mime = imageType((await brands(reader, box)).compatible);
        if (!mime) return { kind: "still" };
      } else if (box.type === "meta") {
        metadata = true;
      } else if (box.type === "mpvd") {
        requireValid(metadata && mime && box.end === file.size);
        return await pair(reader, box.start, mime, box.payload, box.end);
      }
    }
    return { kind: "still" };
  } catch {
    return { kind: "invalid" };
  }
}
