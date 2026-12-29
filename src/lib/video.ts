import type { ImageRecord } from "../types";
import { recordFromCanvas } from "./importImage";

export const VIDEO_ACCEPT = ".mp4,.mov,.m4v,.mkv,.webm";
export const isVideo = (f: File) => f.type.startsWith("video/") || /\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(f.name);

async function openVideo(file: File) {
  const { ALL_FORMATS, BlobSource, Input } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("no video track");
    return { input, track };
  } catch {
    input.dispose();
    throw new Error("This video can't be read. Use an MP4, MOV, MKV or WebM file.");
  }
}

export interface VideoInfo {
  frames: number;
  fps: number;
  duration: number;
  width: number;
  height: number;
}

export async function readVideoInfo(file: File): Promise<VideoInfo> {
  const { input, track } = await openVideo(file);
  try {
    if (!(await track.canDecode())) {
      throw new Error("This computer can't decode this video's format. Convert it to H.264 MP4 and try again.");
    }
    const stats = await track.computePacketStats();
    return {
      frames: stats.packetCount,
      fps: stats.averagePacketRate,
      duration: stats.packetCount / (stats.averagePacketRate || 1),
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
    };
  } finally {
    input.dispose();
  }
}

export const frameCount = (frames: number, every: number, max: number) => Math.min(max, Math.ceil(frames / every));

/** Goes through the real video frames in order and hands over every Nth one. */
export async function extractFrames(
  file: File,
  projectId: string,
  every: number,
  max: number,
  signal: AbortSignal,
  onFrame: (record: ImageRecord, blob: Blob) => Promise<void>,
): Promise<number> {
  const { input, track } = await openVideo(file);
  try {
    const { VideoSampleSink } = await import("mediabunny");
    const canvas = document.createElement("canvas");
    const base = file.name.replace(/\.[^.]+$/, "");
    const addedAt = Date.now();
    let index = 0;
    let saved = 0;
    for await (const sample of new VideoSampleSink(track).samples()) {
      try {
        if (signal.aborted || saved >= max) break;
        if (index++ % every) continue;
        canvas.width = sample.displayWidth;
        canvas.height = sample.displayHeight;
        sample.draw(canvas.getContext("2d")!, 0, 0, canvas.width, canvas.height);
        const time = Math.max(0, sample.timestamp);
        const name = `${base}_frame_${String(index - 1).padStart(6, "0")}.jpg`;
        const { record, blob } = await recordFromCanvas(canvas, name, projectId, addedAt);
        await onFrame({ ...record, time }, blob);
        saved++;
      } finally {
        sample.close();
      }
    }
    return saved;
  } finally {
    input.dispose();
  }
}

export function timeLabel(seconds: number) {
  const m = Math.floor(seconds / 60);
  return `${String(m).padStart(2, "0")}:${(seconds - m * 60).toFixed(1).padStart(4, "0")}`;
}
