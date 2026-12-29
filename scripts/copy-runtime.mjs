// Puts the AI runtimes where the app serves them itself, so nothing is fetched online.
import { cpSync, mkdirSync } from "node:fs";

const copy = (from, to, names) => {
  mkdirSync(to, { recursive: true });
  for (const name of names) cpSync(`${from}/${name}`, `${to}/${name}`);
};
copy("node_modules/onnxruntime-web/dist", "public/ort", [
  "ort-wasm-simd-threaded.asyncify.mjs",
  "ort-wasm-simd-threaded.asyncify.wasm",
]);
copy("node_modules/@mediapipe/tasks-vision/wasm", "public/mediapipe", [
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
]);
