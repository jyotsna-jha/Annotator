// Downloads the object and pose models from Google into models/.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const BASE = "https://storage.googleapis.com/mediapipe-models";
const MODELS = {
  "efficientdet_lite0.tflite": "object_detector/efficientdet_lite0/float16/latest",
  "efficientdet_lite2.tflite": "object_detector/efficientdet_lite2/float16/latest",
  "pose_landmarker_full.task": "pose_landmarker/pose_landmarker_full/float16/latest",
};

mkdirSync("models", { recursive: true });
for (const [name, folder] of Object.entries(MODELS)) {
  if (existsSync(`models/${name}`)) {
    console.log(`${name} is already there`);
    continue;
  }
  const res = await fetch(`${BASE}/${folder}/${name}`);
  if (!res.ok) throw new Error(`Could not download ${name} (${res.status})`);
  writeFileSync(`models/${name}`, Buffer.from(await res.arrayBuffer()));
  console.log(`${name} downloaded`);
}
