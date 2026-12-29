import { useState } from "react";
import { type Format, FORMATS, planDataset, type Ratios, SPLITS, splitCounts } from "../lib/dataset";
import { saveZip } from "../lib/saveZip";
import type { ImageRecord, Project } from "../types";
import { Modal } from "./Modal";

type Status = { kind: "idle" } | { kind: "busy"; at: number } | { kind: "done"; where: string } | { kind: "error"; text: string };

const SPLIT_NAMES = { train: "Train", val: "Validation", test: "Test" };

export function ExportDialog({ project, images, onClose }: { project: Project; images: ImageRecord[]; onClose: () => void }) {
  const [format, setFormat] = useState<Format>("yolo");
  const [ratios, setRatios] = useState<Ratios>({ train: 70, val: 20, test: 10 });
  const [withEmpty, setWithEmpty] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const empty = images.filter((i) => !i.shapes.length).length;
  const chosen = withEmpty ? images : images.filter((i) => i.shapes.length);
  const counts = splitCounts(chosen.length, ratios);
  const total = ratios.train + ratios.val + ratios.test;
  const busy = status.kind === "busy";
  const problem =
    total !== 100
      ? `The split adds up to ${total}%. It needs to be 100%.`
      : !chosen.length
        ? "Annotate at least one image to export a dataset."
        : !counts.train
          ? "Training needs at least one image. Raise the train share."
          : null;

  const run = async () => {
    setStatus({ kind: "busy", at: 0 });
    try {
      const files = planDataset(format, project.classes, chosen, ratios);
      const slug = project.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase() || "dataset";
      const bytes = chosen.reduce((sum, i) => sum + i.bytes, 0);
      const where = await saveZip(`${slug}-${format}.zip`, files, bytes, (at) => setStatus({ kind: "busy", at }));
      setStatus(where ? { kind: "done", where } : { kind: "idle" });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setStatus({ kind: "error", text: `The dataset was not saved. ${detail}` });
    }
  };

  return (
    <Modal title="Export dataset" onClose={onClose} locked={busy}>
      <fieldset disabled={busy} onChange={() => setStatus({ kind: "idle" })}>
        <legend>Format</legend>
        <div className="formats">
          {FORMATS.map((f) => (
            <label key={f.id}>
              <input type="radio" name="format" checked={format === f.id} onChange={() => setFormat(f.id)} />
              <span>
                <strong>{f.name}</strong>
                <small className="muted">{f.hint}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={busy} onChange={() => setStatus({ kind: "idle" })}>
        <legend>Split</legend>
        <div className="splits">
          {SPLITS.map((s) => (
            <label key={s} className="field">
              {SPLIT_NAMES[s]} %
              <input
                type="number"
                min={0}
                max={100}
                value={ratios[s]}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const value = Math.min(100, Math.max(0, Math.round(e.target.valueAsNumber || 0)));
                  setRatios({ ...ratios, [s]: value });
                }}
              />
              <small className="muted num">
                {total === 100 ? `${counts[s]} ${counts[s] === 1 ? "image" : "images"}` : "–"}
              </small>
            </label>
          ))}
        </div>
        {empty > 0 && (
          <label className="check">
            <input type="checkbox" checked={withEmpty} onChange={(e) => setWithEmpty(e.target.checked)} />
            Include {empty} {empty === 1 ? "image" : "images"} without annotations, as background examples
          </label>
        )}
      </fieldset>

      <div className="status" role="status">
        {status.kind === "busy" && <progress value={status.at} />}
        {status.kind === "done" && <p>Saved to {status.where}</p>}
        {status.kind === "error" && <p className="problem">{status.text}</p>}
        {status.kind === "idle" && problem && <p className="muted">{problem}</p>}
      </div>

      <div className="modal-actions">
        <button className="btn" onClick={onClose} disabled={busy}>
          {status.kind === "done" ? "Close" : "Cancel"}
        </button>
        <button className="btn primary" onClick={() => void run()} disabled={busy || !!problem}>
          {busy ? "Exporting…" : `Export ${chosen.length} ${chosen.length === 1 ? "image" : "images"}`}
        </button>
      </div>
    </Modal>
  );
}
