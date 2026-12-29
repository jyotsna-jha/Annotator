import { fetchModel } from "./models";
import * as ort from "onnxruntime-web/webgpu";
import type { Point, Rect } from "../types";
import { traceRings } from "./mask";

// SAM2 (Meta, Apache 2.0) in its own thread, so the page never freezes. The
// slow part, analysing an image, runs once per image; each click is then quick.

export type SegmentRequest = { id: number } & (
  | { type: "load"; runtime: string; encoder: string; decoder: string }
  | { type: "analyse"; key: string; image: Blob }
  | { type: "click"; key: string; at: Point; region: Rect | null }
);
export type SegmentReply = { id: number; value?: Point[][]; error?: string };

const SIZE = 1024;
const KEEP = 4;

interface Analysis {
  width: number;
  height: number;
  /** Where the image sits in the 1024 square, and its scale. */
  left: number;
  top: number;
  scale: number;
  outputs: ort.Tensor[];
}

let encoder: ort.InferenceSession;
let decoder: ort.InferenceSession;
const analyses = new Map<string, Analysis>();

async function file(url: string) {
  const res = await fetchModel(url);
  if (!res) {
    throw new Error('The Segment model files are missing. See "AI models" in the README.');
  }
  return new Uint8Array(await res.arrayBuffer());
}

async function load(runtime: string, encoderUrl: string, decoderUrl: string) {
  const name = `${runtime}/ort-wasm-simd-threaded.asyncify`;
  const [enc, dec, script] = await Promise.all([file(encoderUrl), file(decoderUrl), file(`${name}.mjs`)]);
  // The runtime starts its CPU threads from this script. In the desktop app those
  // threads can't request app files (a WebView2 limit), so they get it from memory.
  const mjs = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  ort.env.wasm.wasmPaths = { mjs, wasm: `${name}.wasm` };
  const gpu = await (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu?.requestAdapter().catch(() => null);
  const cpu = () => ort.InferenceSession.create(enc, { executionProviders: ["wasm"] });
  encoder = gpu ? await ort.InferenceSession.create(enc, { executionProviders: ["webgpu"] }).catch(cpu) : await cpu();
  decoder = await ort.InferenceSession.create(dec, { executionProviders: ["wasm"] });
}

async function analyse(key: string, image: Blob) {
  if (analyses.has(key)) return;
  const bitmap = await createImageBitmap(image);
  const { width, height } = bitmap;
  const scale = SIZE / Math.max(width, height);
  const left = (SIZE - width * scale) / 2;
  const top = (SIZE - height * scale) / 2;
  const ctx = new OffscreenCanvas(SIZE, SIZE).getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, left, top, width * scale, height * scale);
  bitmap.close();
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const count = SIZE * SIZE;
  const input = new Float32Array(count * 3);
  for (let p = 0; p < count; p++) {
    input[p] = px[p * 4] / 255;
    input[count + p] = px[p * 4 + 1] / 255;
    input[count * 2 + p] = px[p * 4 + 2] / 255;
  }
  const result = await encoder.run({ [encoder.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
  analyses.set(key, { width, height, left, top, scale, outputs: encoder.outputNames.map((n) => result[n]) });
  if (analyses.size > KEEP) analyses.delete(analyses.keys().next().value!);
}

async function click(key: string, [x, y]: Point, region: Rect | null): Promise<Point[][]> {
  const a = analyses.get(key);
  if (!a) throw new Error("This image has not been analysed yet.");
  const [high0, high1, embed] = a.outputs;
  const result = await decoder.run({
    image_embed: embed,
    high_res_feats_0: high0,
    high_res_feats_1: high1,
    point_coords: new ort.Tensor("float32", [x * a.scale + a.left, y * a.scale + a.top], [1, 1, 2]),
    point_labels: new ort.Tensor("float32", [1], [1, 1]),
    mask_input: new ort.Tensor("float32", new Float32Array(256 * 256), [1, 1, 256, 256]),
    has_mask_input: new ort.Tensor("float32", [0], [1]),
  });
  const scores = Array.from(result.iou_predictions.data as Float32Array);
  const [h, w] = result.masks.dims.slice(-2);
  const best = scores.indexOf(Math.max(...scores));
  const logits = (result.masks.data as Float32Array).subarray(best * w * h, (best + 1) * w * h);

  // Enlarge the soft mask to image size before cutting it, for smooth edges.
  const { width, height } = a;
  const filled = new Uint8Array(width * height);
  const inside = (ix: number, iy: number) =>
    !region || (ix >= region.x && iy >= region.y && ix < region.x + region.w && iy < region.y + region.h);
  const k = w / SIZE;
  for (let iy = 0; iy < height; iy++) {
    const my = Math.min(h - 1.001, Math.max(0, ((iy + 0.5) * a.scale + a.top) * k - 0.5));
    const y0 = Math.floor(my);
    const fy = my - y0;
    for (let ix = 0; ix < width; ix++) {
      if (!inside(ix, iy)) continue;
      const mx = Math.min(w - 1.001, Math.max(0, ((ix + 0.5) * a.scale + a.left) * k - 0.5));
      const x0 = Math.floor(mx);
      const fx = mx - x0;
      const i = y0 * w + x0;
      const upper = logits[i] * (1 - fx) + logits[i + 1] * fx;
      const lower = logits[i + w] * (1 - fx) + logits[i + w + 1] * fx;
      if (upper * (1 - fy) + lower * fy > 0) filled[iy * width + ix] = 1;
    }
  }

  // Keep the piece that was clicked, not specks elsewhere. If the click is just
  // off the mask, start from the nearest filled pixel.
  const cx = Math.min(width - 1, Math.floor(x));
  const cy = Math.min(height - 1, Math.floor(y));
  let seed = cy * width + cx;
  if (!filled[seed]) {
    let nearest = Infinity;
    for (let i = 0; i < filled.length; i++) {
      if (!filled[i]) continue;
      const d = ((i % width) - cx) ** 2 + (Math.floor(i / width) - cy) ** 2;
      if (d < nearest) [nearest, seed] = [d, i];
    }
    if (nearest === Infinity) return [];
  }
  const stack = [seed];
  filled[seed] = 2;
  while (stack.length) {
    const i = stack.pop()!;
    const ix = i % width;
    if (ix > 0 && filled[i - 1] === 1) (filled[i - 1] = 2), stack.push(i - 1);
    if (ix < width - 1 && filled[i + 1] === 1) (filled[i + 1] = 2), stack.push(i + 1);
    if (i >= width && filled[i - width] === 1) (filled[i - width] = 2), stack.push(i - width);
    if (i + width < filled.length && filled[i + width] === 1) (filled[i + width] = 2), stack.push(i + width);
  }
  return traceRings((ix, iy) => filled[iy * width + ix] === 2, width, height, 1.1, 12);
}

// One job at a time, in order: a click always finds its analysis finished.
let queue: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent<SegmentRequest>) => {
  const m = e.data;
  queue = queue.then(async () => {
    const reply: SegmentReply = { id: m.id };
    try {
      if (m.type === "load") await load(m.runtime, m.encoder, m.decoder);
      else if (m.type === "analyse") await analyse(m.key, m.image);
      else reply.value = await click(m.key, m.at, m.region);
    } catch (err) {
      reply.error = err instanceof Error ? err.message : String(err);
    }
    self.postMessage(reply);
  });
};
