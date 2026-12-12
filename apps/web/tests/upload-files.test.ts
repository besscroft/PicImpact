import { expect, it } from "vite-plus/test";
import { zipSync } from "fflate";
import { prepareUploadFiles } from "../src/upload-files";
import { streamLivePhotoZip } from "../src/server/live-photo";

const text = (value: string) => new TextEncoder().encode(value);
function join(...parts: Uint8Array<ArrayBuffer>[]) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
function box(type: string, ...parts: Uint8Array<ArrayBuffer>[]) {
  const header = new Uint8Array(8);
  header.set(text(type), 4);
  new DataView(header.buffer).setUint32(0, 8 + parts.reduce((length, part) => length + part.length, 0));
  return join(header, ...parts);
}
function movie(brand: string) {
  return join(box("ftyp", text(brand), new Uint8Array(4)), box("mdat", Uint8Array.of(1)),
    box("moov", box("trak", box("mdia", box("hdlr", new Uint8Array(8), text("vide"), new Uint8Array(12))))));
}

const still = Uint8Array.of(255, 216, 255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 5, 255, 217);
const image = (name: string, data = still) => new File([data], name, { type: "image/jpeg" });
const mov = movie("qt  ");
const mp4 = movie("isom");
function archive(entries: Record<string, Uint8Array>, level: 0 | 6 = 6) {
  return new File([Uint8Array.from(zipSync(entries, { level }))], "export.zip");
}

it("keeps a still and standalone video while detecting the embedded motion photo in the same selection", async () => {
  const picture = image("ordinary.jpg");
  const dynamic = image("dynamic.jpg", join(still, mp4));
  const video = new File([mp4], "movie.mp4", { type: "video/mp4" });
  const result = await prepareUploadFiles([picture, dynamic, video]);
  expect(result.issues).toEqual([]);
  expect(result.items.map(({ kind }) => kind)).toEqual(["image", "livephoto", "video"]);
  expect(result.items[0]?.file).toBe(picture);
  const motion = result.items[1];
  expect(motion?.kind).toBe("livephoto");
  if (motion?.kind === "livephoto") {
    expect(new Uint8Array(await motion.file.arrayBuffer())).toEqual(still);
    expect(new Uint8Array(await motion.videoFile.arrayBuffer())).toEqual(mp4);
  }
});

it("recognizes two same-name Apple resources once but leaves ambiguous names alone", async () => {
  const photo = image("IMG_01.JPG");
  const video = new File([mov], "img_01.MOV");
  const result = await prepareUploadFiles([video, photo]);
  expect(result.items).toMatchObject([{ kind: "livephoto", file: photo, videoFile: { name: "img_01.MOV", type: "video/quicktime" } }]);
  expect((await prepareUploadFiles([video, photo, image("IMG_01.jpeg")])).items.map(({ kind }) => kind)).toEqual(["video", "image", "image"]);
});

it("keeps a JPEG with unrelated broken XMP as a regular image", async () => {
  const payload = text("http://ns.adobe.com/xap/1.0/\0<this is unrelated");
  const photo = image("edited.jpg", join(still.slice(0, 2), Uint8Array.of(255, 225, 0, payload.length + 2), payload, still.slice(2)));
  expect((await prepareUploadFiles([photo])).items).toEqual([{ kind: "image", file: photo }]);
});

it.each([0, 6] as const)("imports a ZIP containing a photo and MOV unchanged (level %s)", async (level) => {
  const zip = archive({ "folder/IMG_01.JPG": still, "folder/other-name.MOV": mov, "__MACOSX/._IMG_01.JPG": text("metadata") }, level);
  const result = await prepareUploadFiles([zip]);
  expect(result.issues).toEqual([]);
  const item = result.items[0];
  expect(item).toMatchObject({ kind: "livephoto", file: { name: "IMG_01.JPG", type: "image/jpeg" }, videoFile: { name: "other-name.MOV", type: "video/quicktime" } });
  if (item?.kind === "livephoto") {
    expect(new Uint8Array(await item.file.arrayBuffer())).toEqual(still);
    expect(new Uint8Array(await item.videoFile.arrayBuffer())).toEqual(mov);
  }
});

it("imports a ZIP containing a single intact Android dynamic photo", async () => {
  const zip = archive({ "motion.jpg": join(still, mp4) });
  expect((await prepareUploadFiles([zip])).items).toMatchObject([{ kind: "livephoto", videoFile: { name: "motion.mp4" } }]);
});

it("reimports the ZIP streamed by PicImpact and rejects it if an entry checksum changes", async () => {
  const body = streamLivePhotoZip([
    { name: "IMG_01.jpg", body: new Blob([still]).stream() },
    { name: "IMG_01.mov", body: new Blob([mov]).stream() },
  ]);
  const data = new Uint8Array(await new Response(body).arrayBuffer());
  const result = await prepareUploadFiles([new File([data], "picimpact.zip", { type: "application/zip" })]);
  expect(result.issues).toEqual([]);
  expect(result.items).toMatchObject([{ kind: "livephoto" }]);
  const firstEntry = new DataView(data.buffer);
  const localPayload = 30 + firstEntry.getUint16(26, true) + firstEntry.getUint16(28, true);
  data[localPayload + still.length - 3]! ^= 1;
  expect((await prepareUploadFiles([new File([data], "bad-crc.zip")])).issues).toHaveLength(1);
});

it("rejects incomplete, ambiguous, mislabeled, damaged, and over-limit ZIPs without queuing partial resources", async () => {
  const files = [
    archive({ "single.jpg": still }),
    archive({ "still.jpg": still, "other.jpg": still, "motion.mov": mov }),
    archive({ "still.jpg": still, "motion.mov": text("not a movie") }),
    archive({ "still.jpg": still, "motion.mov": mp4 }),
    new File(["invalid archive container"], "bad.zip"),
    archive({ "still.jpg": still, "motion.mov": mov, "padding.txt": new Uint8Array(4096) }, 0),
    archive({ "still.jpg": still, "motion.mov": join(mov, new Uint8Array(4096)) }),
  ];
  const result = await prepareUploadFiles(files, 2048);
  expect(result.items).toEqual([]);
  expect(result.issues).toHaveLength(files.length);
});

it("does not quietly upload a photo that declares a missing clip", async () => {
  const payload = text('http://ns.adobe.com/xap/1.0/\0<rdf:Description xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:cam="http://ns.google.com/photos/1.0/camera/" cam:MotionPhoto="1"/>');
  const photo = image("incomplete.jpg", join(still.slice(0, 2), Uint8Array.of(255, 225, 0, payload.length + 2), payload, still.slice(2)));
  expect(await prepareUploadFiles([photo])).toEqual({ items: [], issues: [{ file: photo, kind: "motion" }] });
  const result = await prepareUploadFiles([archive({ "incomplete.jpg": new Uint8Array(await photo.arrayBuffer()), "incomplete.mp4": mp4 })]);
  expect(result.items).toMatchObject([{ kind: "livephoto" }]);
});
