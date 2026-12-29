import { ChevronLeft, ChevronRight } from "lucide-react";
import { KEYPOINT_COLORS, KEYPOINT_NAMES } from "../lib/pose";
import type { PoseShape } from "../types";

interface Props {
  poses: PoseShape[];
  selectedId: string | null;
  names: boolean;
  onSelect: (id: string) => void;
  onNames: (show: boolean) => void;
}

/** Lists the 17 keypoints of one person. Shown while the image has poses. */
export function PosePanel({ poses, selectedId, names, onSelect, onNames }: Props) {
  const index = Math.max(0, poses.findIndex((p) => p.id === selectedId));
  const pose = poses[index];
  if (!pose) return null;
  const go = (step: number) => onSelect(poses[(index + step + poses.length) % poses.length].id);
  return (
    <aside className="pose-panel" aria-label="Pose keypoints">
      <h2>
        Pose Keypoints <span className="muted">(17)</span>
      </h2>
      <div className="pose-person">
        <button className="icon-btn" aria-label="Previous person" disabled={poses.length < 2} onClick={() => go(-1)}>
          <ChevronLeft />
        </button>
        <span className="num">
          Person {index + 1} of {poses.length}, {pose.keypoints.filter((k) => k[2]).length} found
        </span>
        <button className="icon-btn" aria-label="Next person" disabled={poses.length < 2} onClick={() => go(1)}>
          <ChevronRight />
        </button>
      </div>
      <ul>
        {KEYPOINT_NAMES.map((name, i) => {
          const v = pose.keypoints[i][2];
          return (
            <li key={name} data-missing={!v}>
              <i className="dot" style={{ background: KEYPOINT_COLORS[i] }} />
              <span className="name">{name}</span>
              {v !== 2 && <small className="muted">{v ? "hidden" : "not found"}</small>}
            </li>
          );
        })}
      </ul>
      <label className="check">
        <input type="checkbox" checked={names} onChange={(e) => onNames(e.target.checked)} /> Show joint names
      </label>
    </aside>
  );
}
