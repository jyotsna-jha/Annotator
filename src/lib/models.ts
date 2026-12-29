import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { resolveResource } from "@tauri-apps/api/path";

/** A model's address: a file next to the installed app, or /models in a browser and in development. */
export async function modelUrl(name: string): Promise<string> {
  if (isTauri() && !import.meta.env.DEV) return convertFileSrc(await resolveResource(`models/${name}`));
  return new URL(`models/${name}`, document.baseURI).href;
}

export const runtimeUrl = (folder: "ort" | "mediapipe") => new URL(folder, document.baseURI).href;

/** Fetches a model file, or null when it is not there. Also used by the Segment worker. */
export async function fetchModel(url: string): Promise<Response | null> {
  const res = await fetch(url).catch(() => null);
  // Web servers often answer a missing file with their home page. (Tauri labels every
  // unknown file type as HTML, so the label means nothing for files it serves.)
  const homePage = url.startsWith(self.location.origin) && res?.headers.get("content-type")?.includes("text/html");
  return res?.ok && !homePage ? res : null;
}

export async function loadModel(name: string): Promise<Uint8Array> {
  const res = await fetchModel(await modelUrl(name));
  if (!res) throw new Error(`The AI model file ${name} is missing. See "AI models" in the README.`);
  return new Uint8Array(await res.arrayBuffer());
}
