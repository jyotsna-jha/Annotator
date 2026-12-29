import type { Point, Rect } from "../types";
import { getFile } from "./db";
import { modelUrl, runtimeUrl } from "./models";
import type { SegmentReply, SegmentRequest } from "./segment.worker";

type Payload = SegmentRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

let worker: Worker | null = null;
let loading: Promise<unknown> | null = null;
let nextId = 1;
const waiting = new Map<number, { ok: (v: Point[][]) => void; fail: (e: Error) => void }>();
const analysing = new Map<string, Promise<unknown>>();

function stop(message: string) {
  worker?.terminate();
  worker = null;
  loading = null;
  analysing.clear();
  for (const w of waiting.values()) w.fail(new Error(message));
  waiting.clear();
}

function ask(payload: Payload): Promise<Point[][]> {
  if (!worker) {
    worker = new Worker(new URL("./segment.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<SegmentReply>) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error) w?.fail(new Error(data.error));
      else w?.ok(data.value ?? []);
    };
    worker.onerror = (e) => stop(e.message || "The Segment model stopped.");
  }
  const id = nextId++;
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail });
    worker!.postMessage({ ...payload, id });
  });
}

function load() {
  loading ??= (async () => {
    const [encoder, decoder] = await Promise.all([
      modelUrl("sam2_hiera_tiny_encoder.ort"),
      modelUrl("sam2_hiera_tiny_decoder_pr1.onnx"),
    ]);
    await ask({ type: "load", runtime: runtimeUrl("ort"), encoder, decoder });
  })().catch((err: Error) => {
    stop(err.message);
    throw err;
  });
  return loading;
}

/** Prepares an image for clicks. Instant when it was analysed recently. */
export function analyseImage(imageId: string): Promise<unknown> {
  let job = analysing.get(imageId);
  if (!job) {
    job = (async () => {
      await load();
      const image = await getFile(imageId);
      if (!image) throw new Error("This picture could not be read from storage.");
      await ask({ type: "analyse", key: imageId, image });
    })();
    analysing.set(imageId, job);
    // The worker remembers a few images; ask it again next time (it answers at once if it still has it).
    void job.catch(() => {}).then(() => analysing.delete(imageId));
  }
  return job;
}

export async function segmentAt(imageId: string, at: Point, region: Rect | null): Promise<Point[][]> {
  await analyseImage(imageId);
  return ask({ type: "click", key: imageId, at, region });
}
