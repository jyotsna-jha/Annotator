import { isTauri } from "@tauri-apps/api/core";
import { Zip, ZipPassThrough } from "fflate";
import type { DatasetFile } from "./dataset";
import { getFile } from "./db";

interface Sink {
  /** Shown to the user once the export is done. */
  location: string;
  write(chunk: Uint8Array<ArrayBuffer>): Promise<void>;
  finish(): Promise<void>;
  abort(): Promise<void>;
}

/** Desktop: ask where to save, then write straight to that file. */
async function desktopSink(fileName: string): Promise<Sink | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const { open, remove } = await import("@tauri-apps/plugin-fs");
  const ext = fileName.split(".").pop() ?? "zip";
  const path = await save({ defaultPath: fileName, filters: [{ name: `${ext.toUpperCase()} file`, extensions: [ext] }] });
  if (!path) return null;
  const handle = await open(path, { write: true, create: true, truncate: true });
  return {
    location: path,
    async write(chunk) {
      for (let at = 0; at < chunk.length; ) at += await handle.write(chunk.subarray(at));
    },
    finish: () => handle.close(),
    async abort() {
      await handle.close();
      await remove(path);
    },
  };
}

/** Browser: collect the archive and hand it to the normal download. */
function browserSink(fileName: string): Sink {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  return {
    location: `your downloads as ${fileName}`,
    write: async (chunk) => void chunks.push(chunk),
    async finish() {
      const url = URL.createObjectURL(new Blob(chunks));
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    abort: async () => void (chunks.length = 0),
  };
}

const openSink = async (fileName: string) => (isTauri() ? desktopSink(fileName) : browserSink(fileName));

/** Saves one file. Returns where it went, or null if the user cancels. */
export async function saveFile(fileName: string, content: Blob | string): Promise<string | null> {
  const sink = await openSink(fileName);
  if (!sink) return null;
  try {
    await sink.write(new Uint8Array(await new Blob([content]).arrayBuffer()));
    await sink.finish();
    return sink.location;
  } catch (err) {
    await sink.abort().catch(() => {});
    throw err;
  }
}

// The basic zip format stops at 4 GB and 65,535 files.
const MAX_BYTES = 3.9e9;
const MAX_FILES = 65_000;

/** Writes the dataset one file at a time. Returns null if the user cancels. */
export async function saveZip(
  fileName: string,
  files: DatasetFile[],
  imageBytes: number,
  onProgress: (fraction: number) => void,
): Promise<string | null> {
  if (imageBytes > MAX_BYTES || files.length > MAX_FILES) {
    throw new Error("This dataset is too big for one zip (about 4 GB or 65,000 files). Split it into two projects.");
  }
  const sink = await openSink(fileName);
  if (!sink) return null;

  try {
    const pending: Uint8Array<ArrayBuffer>[] = [];
    let failure: Error | null = null;
    const zip = new Zip((err, chunk) => {
      if (err) failure = err;
      else pending.push(chunk as Uint8Array<ArrayBuffer>);
    });
    const flush = async () => {
      if (failure) throw failure;
      for (const chunk of pending.splice(0)) await sink.write(chunk);
    };

    const encoder = new TextEncoder();
    for (const [i, file] of files.entries()) {
      let data: Uint8Array;
      if (file.imageId) {
        const blob = await getFile(file.imageId);
        if (!blob) throw new Error(`The picture for ${file.path} is missing.`);
        data = new Uint8Array(await blob.arrayBuffer());
      } else {
        data = encoder.encode(file.text);
      }
      const entry = new ZipPassThrough(file.path);
      zip.add(entry);
      entry.push(data, true);
      await flush();
      onProgress((i + 1) / files.length);
    }
    zip.end();
    await flush();
    await sink.finish();
    return sink.location;
  } catch (err) {
    await sink.abort().catch(() => {});
    throw err;
  }
}
