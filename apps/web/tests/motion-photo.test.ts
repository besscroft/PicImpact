import { expect, it } from "vite-plus/test";
import { readMotionPhoto } from "../src/motion-photo";

const encode = (text: string) => new TextEncoder().encode(text);
const bytes = (...values: number[]) => Uint8Array.of(...values);
function join(...parts: Uint8Array<ArrayBuffer>[]) {
  const output = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}
function uint32(number: number, littleEndian = false) {
  const output = new Uint8Array(4);
  new DataView(output.buffer).setUint32(0, number, littleEndian);
  return output;
}
function box(type: string, ...parts: Uint8Array<ArrayBuffer>[]) {
  const payload = join(...parts);
  return join(uint32(payload.length + 8), encode(type), payload);
}
const ftyp = (brand: string) => box("ftyp", encode(brand), uint32(0), encode(brand));
const movie = (handler = "vide", brand = "isom") => join(ftyp(brand), box("mdat", bytes(1, 2, 3)),
  box("moov", box("trak", box("mdia", box("hdlr", new Uint8Array(8), encode(handler), new Uint8Array(12))))));

function directory(length: number, extra?: number) {
  const item = (semantic: string, mime: string, attrs = "") =>
    `<rdf:li rdf:parseType="Resource"><payload:Item field:Semantic="${semantic}" field:Mime="${mime}" ${attrs}/></rdf:li>`;
  return `<payload:Directory><rdf:Seq>${item("Primary", "image/jpeg", 'field:Padding="2"')}${
    extra ? item("Depth", "application/octet-stream", `field:Length="${extra}"`) : ""
  }${item("MotionPhoto", "video/mp4", `field:Length="${length}"`)}</rdf:Seq></payload:Directory>`;
}
function jpeg(properties = "", children = "") {
  const xmp = encode('http://ns.adobe.com/xap/1.0/\0'
    + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" '
    + 'xmlns:cam="http://ns.google.com/photos/1.0/camera/" xmlns:payload="http://ns.google.com/photos/1.0/container/" '
    + 'xmlns:field="http://ns.google.com/photos/1.0/container/item/">'
    + `<rdf:Description ${properties}>${children}</rdf:Description></rdf:RDF>`);
  const size = xmp.length + 2;
  return join(bytes(255, 216, 255, 225, size >>> 8, size & 255), xmp,
    bytes(255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 5, 255, 0, 217, 255, 208, 255, 217));
}

async function expectPair(file: File, image: Uint8Array, video: Uint8Array, photoType: string, videoType = "video/mp4") {
  const result = await readMotionPhoto(file);
  expect(result.kind).toBe("paired");
  if (result.kind !== "paired") return;
  expect(result.photo.type).toBe(photoType);
  expect(result.video.type).toBe(videoType);
  expect(new Uint8Array(await result.photo.arrayBuffer())).toEqual(image);
  expect(new Uint8Array(await result.video.arrayBuffer())).toEqual(video);
}

it("extracts a namespaced Android Motion Photo directory with padding and another resource", async () => {
  const video = movie();
  const image = jpeg('cam:MotionPhoto="1"', directory(video.length, 3));
  await expectPair(new File([image, bytes(0, 0, 1, 2, 3), video], "picker.jpg"), image, video, "image/jpeg");
});

it("uses the older MicroVideoOffset including RDF element form", async () => {
  const video = movie();
  const image = jpeg('cam:MicroVideo="1"', `<cam:MicroVideoOffset>${video.length}</cam:MicroVideoOffset>`);
  await expectPair(new File([image, video], "legacy.JPG"), image, video, "image/jpeg");
});

it("uses the declared video length after a Pixel auxiliary trailer", async () => {
  const video = movie();
  const image = jpeg('cam:MotionPhoto="1"', directory(video.length));
  await expectPair(new File([image, bytes(0, 0), encode("aecDebug"), bytes(1, 2, 3), video], "pixel.jpg"), image, video, "image/jpeg");
});

it("uses a legacy offset that includes the Samsung directory when its entry offsets are stale", async () => {
  const video = movie();
  const directory = join(encode("SEFH"), uint32(106, true), uint32(1, true),
    bytes(0, 0, 0x30, 0x0a), uint32(9999999, true), uint32(video.length, true));
  const footer = join(uint32(directory.length, true), encode("SEFT"));
  const image = jpeg(`cam:MicroVideo="1" cam:MicroVideoOffset="${video.length + directory.length + footer.length}"`);
  await expectPair(new File([image, video, directory, footer], "legacy-samsung.jpg"), image, video, "image/jpeg");
});

it.each([["heic", "image/heic"], ["avif", "image/avif"]])("splits the %s mpvd box from the still container", async (brand, mime) => {
  const video = movie();
  const image = join(ftyp(brand), box("meta", uint32(0)), box("mdat", bytes(1, 2, 3)));
  await expectPair(new File([image, box("mpvd", video)], `embedded.${brand}`), image, video, mime);
  expect((await readMotionPhoto(new File([image, box("mpvd", video).subarray(0, -1)], `bad.${brand}`))).kind).toBe("invalid");
});

it.each([false, true])("extracts a Samsung SEF resource (mpv2=%s)", async (pointer) => {
  const image = jpeg('cam:MotionPhoto="1"');
  const video = movie();
  const name = encode("MotionPhoto_Data");
  const data = pointer ? join(encode("mpv2"), uint32(image.length), uint32(video.length)) : video;
  const record = join(bytes(0, 0, 0x30, 0x0a), uint32(name.length, true), name, data);
  const directory = join(encode("SEFH"), uint32(101, true), uint32(1, true),
    bytes(0, 0, 0x30, 0x0a), uint32(record.length, true), uint32(record.length, true));
  const footer = join(uint32(directory.length, true), encode("SEFT"));
  await expectPair(new File([image, pointer ? video : bytes(), record, directory, footer], "galaxy.jpg"), image, video, "image/jpeg");
  expect((await readMotionPhoto(new File([image, record, directory, uint32(0xffffffff, true), encode("SEFT")], "overflow.jpg"))).kind).toBe("invalid");
});

it("accepts a contiguous vendor JPEG and movie without guessing a vendor from the filename", async () => {
  const video = movie("vide", "qt  ");
  const image = jpeg();
  await expectPair(new File([image, video], "dynamic-photo.jpg"), image, video, "image/jpeg", "video/quicktime");
});

it("does not accept a fake JPEG end marker inside a segment, random trailing bytes, or an audio-only file", async () => {
  const video = movie();
  const stub = join(bytes(255, 217), video);
  const size = stub.length + 2;
  const image = join(bytes(255, 216, 255, 226, size >>> 8, size & 255), stub, jpeg().subarray(2));
  for (const file of [new File([image], "still.jpg"), new File([image, bytes(1, 2, 3), video], "unknown.jpg")]) {
    expect((await readMotionPhoto(file)).kind).toBe("still");
  }
  expect((await readMotionPhoto(new File([image, movie("soun")], "audio.jpg"))).kind).toBe("invalid");
});

it("rejects a declared video with invalid boundaries or a truncated container", async () => {
  const video = movie();
  for (const file of [
    new File([jpeg('', directory(999999)), video], "overflow.jpg"),
    new File([jpeg('cam:MicroVideoOffset="0"'), video], "bad-offset.jpg"),
    new File([jpeg('', directory(video.length)), bytes(0, 0), video.subarray(0, -1)], "truncated.jpg"),
    new File([jpeg('cam:MotionPhoto="1"')], "dropped-video.jpg"),
  ]) expect((await readMotionPhoto(file)).kind).toBe("invalid");
});
