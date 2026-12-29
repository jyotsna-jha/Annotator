import type { ImageRecord } from "../types";

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/bmp"];
export const ACCEPT = TYPES.join(",");
export const isSupported = (f: File) => TYPES.includes(f.type);

/** EXIF orientation of a JPEG (1 = upright), read from the start of the file. */
export function jpegOrientation(buf: ArrayBuffer): number {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let at = 2;
  while (at + 4 <= v.byteLength) {
    const marker = v.getUint16(at);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return 1;
    const size = v.getUint16(at + 2);
    if (marker === 0xffe1 && at + 18 <= v.byteLength && v.getUint32(at + 4) === 0x45786966) {
      const tiff = at + 10;
      const le = v.getUint16(tiff) === 0x4949;
      const ifd = tiff + v.getUint32(tiff + 4, le);
      if (ifd + 2 > v.byteLength) return 1;
      const count = v.getUint16(ifd, le);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > v.byteLength) return 1;
        if (v.getUint16(entry, le) === 0x0112) return v.getUint16(entry + 8, le);
      }
    }
    at += 2 + size;
  }
  return 1;
}

function draw(source: ImageBitmap | HTMLCanvasElement, w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  return canvas;
}

export const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Could not encode the image"))), type, quality),
  );

function makeRecord(
  source: ImageBitmap | HTMLCanvasElement,
  name: string,
  projectId: string,
  addedAt: number,
  blob: Blob,
): ImageRecord {
  const { width, height } = source;
  const k = Math.min(1, 144 / Math.max(width, height));
  const thumb = draw(source, Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
  return {
    id: crypto.randomUUID(),
    projectId,
    name,
    width,
    height,
    bytes: blob.size,
    thumb: thumb.toDataURL("image/webp", 0.8),
    addedAt,
    shapes: [],
    tags: [],
    comments: [],
  };
}

export async function recordFromCanvas(canvas: HTMLCanvasElement, name: string, projectId: string, addedAt: number) {
  const blob = await canvasBlob(canvas, "image/jpeg", 0.93);
  return { record: makeRecord(canvas, name, projectId, addedAt, blob), blob };
}

export async function readImage(file: File, projectId: string, addedAt: number) {
  const bitmap = await createImageBitmap(file);
  try {
    // Phone photos are often stored sideways with a "rotate me" tag, which some
    // training tools ignore. Store them upright so labels always line up.
    let blob: Blob = file;
    if (file.type === "image/jpeg" && jpegOrientation(await file.slice(0, 131072).arrayBuffer()) > 1) {
      blob = await canvasBlob(draw(bitmap, bitmap.width, bitmap.height), "image/jpeg", 0.95);
    }
    return { record: makeRecord(bitmap, file.name, projectId, addedAt, blob), blob };
  } finally {
    bitmap.close();
  }
}
