import { describe, expect, it } from "vite-plus/test";

import { createApp } from "../src/server/app";
import { readImageExif } from "../src/photo-client";
import { MemoryObjectStorage, MemoryPicImpactStore } from "./helpers";

/**
 * 构造带 GPS IFD 的最小 JPEG（LE TIFF：IFD0 -> GPS IFD），用于回归测试
 * readImageExif 对经纬度符号（半球标记 N/S/E/W）与缺省值的处理。
 */
function buildGpsJpeg(latRef: "N" | "S", lonRef: "E" | "W"): ArrayBuffer {
  const dv = new DataView(new ArrayBuffer(1024));
  const u16 = (o: number, v: number) => dv.setUint16(o, v, true);
  const u32 = (o: number, v: number) => dv.setUint32(o, v, true);
  u16(0, 0x4949); u16(2, 42); u32(4, 8);
  // IFD0：仅 GPSInfo 指针（0x8825），指向偏移 100 的 GPS IFD
  u16(8, 1);
  u16(10, 0x8825); u16(12, 4); u32(14, 1); u32(18, 100); u32(22, 0);
  u16(100, 4);
  // GPSLatitudeRef/GPSLongitudeRef 为 ASCII，2 字节（含 \0）可内联进 4 字节 value 槽
  u16(102, 0x0001); u16(104, 2); u32(106, 2); u32(110, latRef.charCodeAt(0));
  u16(114, 0x0002); u16(116, 5); u32(118, 3); u32(122, 200);
  u16(126, 0x0003); u16(128, 2); u32(130, 2); u32(134, lonRef.charCodeAt(0));
  u16(138, 0x0004); u16(140, 5); u32(142, 3); u32(146, 224);
  u32(150, 0);
  // RATIONAL 值区：纬度 33°51′54″，经度 118°45′30″
  const rat = (o: number, n: number, d: number) => { u32(o, n); u32(o + 4, d); };
  rat(200, 33, 1); rat(208, 51, 1); rat(216, 54, 1);
  rat(224, 118, 1); rat(232, 45, 1); rat(240, 30, 1);

  // 包进 JPEG 容器：SOI + APP1("Exif\0\0" + TIFF) + EOI
  const tiff = new Uint8Array(dv.buffer, 0, 256);
  const header = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const payloadLen = header.length + tiff.length;
  const seg = new Uint8Array(2 + payloadLen);
  seg[0] = (payloadLen + 2) >> 8; seg[1] = (payloadLen + 2) & 0xff;
  seg.set(header, 2); seg.set(tiff, 2 + header.length);
  const jpeg = new Uint8Array(4 + seg.length + 2);
  jpeg[0] = 0xff; jpeg[1] = 0xd8; jpeg[2] = 0xff; jpeg[3] = 0xe1;
  jpeg.set(seg, 4);
  jpeg[jpeg.length - 2] = 0xff; jpeg[jpeg.length - 1] = 0xd9;
  return jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength);
}

describe("readImageExif GPS 经纬度", () => {
  it("N/E 半球返回正值", async () => {
    const { gpsLat, gpsLon, exif } = await readImageExif(buildGpsJpeg("N", "E"));
    expect(gpsLat).toBe("33.865");
    expect(gpsLon).toBe("118.75833333333334");
    expect(exif.make).toBe("");
  });

  it("S/W 半球返回负值（符号来自 GPS Ref 标记）", async () => {
    const { gpsLat, gpsLon } = await readImageExif(buildGpsJpeg("S", "W"));
    expect(gpsLat).toBe("-33.865");
    expect(gpsLon).toBe("-118.75833333333334");
  });

  it("无 GPS 数据时返回空字符串", async () => {
    // 纯 JPEG：无 APP1 Exif 段
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer;
    const { gpsLat, gpsLon } = await readImageExif(jpeg);
    expect(gpsLat).toBe("");
    expect(gpsLon).toBe("");
  });

  it("解析 → 上传 → 入库全链路保存经纬度", async () => {
    const app = createApp({
      store: new MemoryPicImpactStore(),
      storage: new MemoryObjectStorage(),
    });

    // 1. 客户端解析（与 UploadView.parseItemMeta 同一函数）
    const { gpsLat, gpsLon } = await readImageExif(buildGpsJpeg("N", "E"));
    expect(gpsLat).toBe("33.865");

    // 2. persist=0 直传对象存储（与 UploadView.uploadItem 相同的表单结构）
    const form = new FormData();
    form.set("file", new File([buildGpsJpeg("N", "E")], "gps.jpg", { type: "image/jpeg" }));
    form.set("storage", "r2");
    form.set("persist", "0");
    const uploadRes = await app.request("/api/photos/upload", { method: "POST", body: form });
    expect(uploadRes.status).toBe(201);
    const { object } = await uploadRes.json() as { object: { key: string; url: string; previewUrl: string } };
    expect(object.key).toBeTruthy();

    // 3. 入库（与 UploadView.saveUploaded 相同的请求体结构）
    const saveRes = await app.request("/api/photos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: crypto.randomUUID(),
        image_name: "gps.jpg",
        url: object.url,
        preview_url: object.previewUrl,
        image_key: object.key,
        type: 1,
        width: 0,
        height: 0,
        lat: gpsLat,
        lon: gpsLon,
      }),
    });
    expect(saveRes.status).toBe(201);

    // 4. 管理端读回
    const listRes = await app.request("/api/photos");
    const { data } = await listRes.json() as { data: Array<{ lat: string; lon: string }> };
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ lat: "33.865", lon: "118.75833333333334" });
  });
});
