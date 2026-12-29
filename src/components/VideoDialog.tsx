import { useEffect, useMemo, useRef, useState } from "react";
import { frameCount, readVideoInfo, timeLabel, type VideoInfo } from "../lib/video";
import { Modal } from "./Modal";

const MAX_OPTIONS = [50, 100, 200, 500];

interface Props {
  file: File;
  onExtract: (
    every: number,
    max: number,
    signal: AbortSignal,
    onProgress: (done: number) => void,
  ) => Promise<{ count: number; first: string | null }>;
  onDone: (firstImageId: string | null) => void;
}

export function VideoDialog({ file, onExtract, onDone }: Props) {
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [every, setEvery] = useState(5);
  const [max, setMax] = useState(100);
  const [done, setDone] = useState<number | null>(null);
  const stop = useRef<AbortController | null>(null);
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    let live = true;
    readVideoInfo(file).then(
      (i) => live && setInfo(i),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
      URL.revokeObjectURL(u);
    };
  }, [file]);
  useEffect(() => () => stop.current?.abort(), []);

  const total = info ? frameCount(info.frames, every, max) : 0;
  const covered = info && total * every < info.frames ? (total * every) / info.fps : null;
  const busy = done !== null;
  const density = useMemo(
    () => (every === 1 ? "every frame" : every <= 5 ? "high detail" : every <= 15 ? "balanced" : "sparse"),
    [every],
  );

  const run = async () => {
    stop.current = new AbortController();
    setError(null);
    setDone(0);
    try {
      const { count, first } = await onExtract(every, max, stop.current.signal, setDone);
      if (!count && !stop.current.signal.aborted) throw new Error("No frames could be read from this video.");
      onDone(first);
    } catch (err) {
      setDone(null);
      setError(`Extraction stopped. ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  // Frames taken so far are kept, so Stop is safe at any moment.
  const close = () => (busy ? stop.current?.abort() : onDone(null));

  return (
    <Modal title={file.name} onClose={close}>
      <p className="muted small num video-info">
        {(file.size / 1048576).toFixed(1)} MB
        {info && ` · ${timeLabel(info.duration)} · ${info.width} × ${info.height} · ${info.frames} frames at ${Math.round(info.fps * 10) / 10} per second`}
      </p>
      <video className="video" src={url} autoPlay muted loop playsInline />

      {busy ? (
        <div className="extracting" role="status">
          <span className="between num">
            <span>
              Extracting frames, {done} of {total}
            </span>
            <b>{total ? Math.round((done / total) * 100) : 0}%</b>
          </span>
          <progress value={done} max={total || 1} />
        </div>
      ) : (
        <div className="extract-settings">
          <label>
            <span className="between">
              <span>
                Extract every <b className="num">{every}</b> {every === 1 ? "frame" : "frames"}
              </span>
              <span className="muted">{density}</span>
            </span>
            <input type="range" min={1} max={60} value={every} onChange={(e) => setEvery(e.target.valueAsNumber)} />
          </label>
          <fieldset>
            <legend>Max frames to extract</legend>
            <div className="choices">
              {MAX_OPTIONS.map((n) => (
                <button key={n} type="button" className="num" aria-pressed={max === n} onClick={() => setMax(n)}>
                  {n}
                </button>
              ))}
            </div>
          </fieldset>
          {covered !== null && (
            <p className="muted small">With this limit, frames come from the first {timeLabel(covered)} of the video.</p>
          )}
        </div>
      )}
      {error && (
        <p className="problem" role="alert">
          {error}
        </p>
      )}

      <div className="modal-actions">
        <button className="btn" onClick={close}>
          {busy ? "Stop and keep frames" : "Cancel"}
        </button>
        <button className="btn primary" disabled={!info || busy} onClick={() => void run()}>
          {busy ? "Extracting…" : info ? `Extract ${total} frames` : error ? "Extract frames" : "Reading video…"}
        </button>
      </div>
    </Modal>
  );
}
