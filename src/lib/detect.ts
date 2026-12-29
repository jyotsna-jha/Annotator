import type { ObjectDetector, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { Keypoint, Rect } from "../types";
import { clamp } from "./geometry";
import { loadModel, runtimeUrl } from "./models";

// Object and pose detection with Google's MediaPipe, fully on this computer.

export const DETECTORS = [
  { id: "efficientdet_lite2.tflite", name: "EfficientDet Lite2 (accurate)" },
  { id: "efficientdet_lite0.tflite", name: "EfficientDet Lite0 (fast)" },
];

async function vision() {
  const lib = await import("@mediapipe/tasks-vision");
  const base = runtimeUrl("mediapipe");
  const files = {
    wasmLoaderPath: `${base}/vision_wasm_internal.js`,
    wasmBinaryPath: `${base}/vision_wasm_internal.wasm`,
  };
  return { lib, files };
}

/** Keeps one loaded copy per key; a failed load can be tried again. */
function cached<T>(load: (key: string) => Promise<T>) {
  const ready = new Map<string, Promise<T>>();
  return (key: string) => {
    let item = ready.get(key);
    if (!item) {
      item = load(key);
      item.catch(() => ready.delete(key));
      ready.set(key, item);
    }
    return item;
  };
}

const detector = cached<ObjectDetector>(async (model) => {
  const [{ lib, files }, modelAssetBuffer] = await Promise.all([vision(), loadModel(model)]);
  return lib.ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetBuffer, delegate: "CPU" },
    runningMode: "IMAGE",
    maxResults: 100,
    scoreThreshold: 0.1,
  });
});

const landmarker = cached<PoseLandmarker>(async (model) => {
  const [{ lib, files }, modelAssetBuffer] = await Promise.all([vision(), loadModel(model)]);
  return lib.PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetBuffer, delegate: "CPU" },
    runningMode: "IMAGE",
    numPoses: 4,
    minPoseDetectionConfidence: 0.35,
  });
});

const overlap = (a: Rect, b: Rect) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const shared = Math.max(0, w) * Math.max(0, h);
  return shared / (a.w * a.h + b.w * b.h - shared || 1);
};

export interface Detection {
  label: string;
  confidence: number;
  box: Rect;
}

export async function detectObjects(image: ImageBitmap, model: string, minConfidence: number): Promise<Detection[]> {
  const found = (await detector(model)).detect(image).detections.flatMap((d): Detection[] => {
    const best = d.categories[0];
    const b = d.boundingBox;
    if (!best || !b || best.score < minConfidence) return [];
    const x = clamp(b.originX, 0, image.width);
    const y = clamp(b.originY, 0, image.height);
    const box = {
      x: Math.round(x),
      y: Math.round(y),
      w: Math.round(clamp(b.originX + b.width, 0, image.width) - x),
      h: Math.round(clamp(b.originY + b.height, 0, image.height) - y),
    };
    return box.w > 1 && box.h > 1 ? [{ label: best.categoryName, confidence: best.score, box }] : [];
  });
  // The same object is sometimes found twice; keep the surer one.
  const kept: Detection[] = [];
  for (const d of found.sort((a, b) => b.confidence - a.confidence)) {
    if (!kept.some((k) => k.label === d.label && overlap(k.box, d.box) > 0.55)) kept.push(d);
  }
  return kept;
}

/** MediaPipe's 33 landmarks → the 17 COCO keypoints. */
const COCO = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

export interface DetectedPose {
  keypoints: Keypoint[];
  box: Rect;
  confidence: number;
}

type Landmark = { x: number; y: number; visibility?: number };

/** Turns landmarks (0–1 inside `area`) into a pose in image pixels. */
function toPose(all: Landmark[], area: Rect, width: number, height: number): DetectedPose | null {
  const points = all.map((p) => ({ x: area.x + p.x * area.w, y: area.y + p.y * area.h, sure: p.visibility ?? 1 }));
  const inside = (p: { x: number; y: number }) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height;
  const keypoints = COCO.map((i): Keypoint => {
    const p = points[i];
    return [
      Math.round(clamp(p.x, 0, width)),
      Math.round(clamp(p.y, 0, height)),
      !inside(p) || p.sure < 0.2 ? 0 : p.sure < 0.5 ? 1 : 2,
    ];
  });
  if (keypoints.filter((k) => k[2]).length < 3) return null;

  // Joints sit inside the body, so give the frame some room, most of it above the head.
  const seen = points.filter((p) => inside(p) && p.sure >= 0.2);
  const [x0, x1] = [Math.min(...seen.map((p) => p.x)), Math.max(...seen.map((p) => p.x))];
  const [y0, y1] = [Math.min(...seen.map((p) => p.y)), Math.max(...seen.map((p) => p.y))];
  const padX = (x1 - x0) * 0.12 + 4;
  const x = Math.round(Math.max(0, x0 - padX));
  const y = Math.round(Math.max(0, y0 - (y1 - y0) * 0.12 - 4));
  const w = Math.round(Math.min(width, x1 + padX)) - x;
  const h = Math.round(Math.min(height, y1 + (y1 - y0) * 0.04 + 4)) - y;
  return { keypoints, box: { x, y, w, h }, confidence: COCO.reduce((sum, i) => sum + points[i].sure, 0) / COCO.length };
}

/**
 * The pose model expects one large person, so people are found first and each
 * one is read from their own crop. The whole picture is read as well, for
 * close-ups the object model does not recognise as a person.
 */
export async function detectPoses(image: ImageBitmap): Promise<DetectedPose[]> {
  const { width, height } = image;
  const model = await landmarker("pose_landmarker_full.task");
  const people = (await detectObjects(image, DETECTORS[0].id, 0.3)).filter((d) => d.label === "person").slice(0, 30);
  const poses: DetectedPose[] = [];
  const add = (pose: DetectedPose | null) => {
    if (pose && !poses.some((p) => overlap(p.box, pose.box) > 0.5)) poses.push(pose);
  };

  for (const { box } of people) {
    const pad = Math.max(box.w, box.h) * 0.15;
    const x = Math.round(Math.max(0, box.x - pad));
    const y = Math.round(Math.max(0, box.y - pad));
    const area = {
      x,
      y,
      w: Math.round(Math.min(width, box.x + box.w + pad)) - x,
      h: Math.round(Math.min(height, box.y + box.h + pad)) - y,
    };
    const crop = await createImageBitmap(image, area.x, area.y, area.w, area.h);
    try {
      // A crop can show a neighbour too: keep the pose that belongs to this person.
      const best = model
        .detect(crop)
        .landmarks.map((all) => toPose(all, area, width, height))
        .filter((p) => p !== null)
        .sort((a, b) => overlap(b.box, box) - overlap(a.box, box))[0];
      if (best && overlap(best.box, box) > 0.2) add(best);
    } finally {
      crop.close();
    }
  }
  for (const all of model.detect(image).landmarks) add(toPose(all, { x: 0, y: 0, w: width, h: height }, width, height));
  return poses;
}
