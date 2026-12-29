import { Brush, Eraser, GripVertical, Minus, Plus } from "lucide-react";
import { useRef } from "react";
import { clamp } from "../lib/geometry";
import { useDragPosition } from "./useDragPosition";

export const BRUSH = { min: 4, max: 80 };

interface Props {
  erasing: boolean;
  size: number;
  editing: boolean;
  onErasing: (erasing: boolean) => void;
  onSize: (size: number) => void;
  onDone: () => void;
}

/** Floating brush controls for Magic Eraser and Edit Mask. */
export function BrushPanel({ erasing, size, editing, onErasing, onSize, onDone }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const { style, handle } = useDragPosition("brush", panel, null);
  const set = (n: number) => onSize(clamp(n, BRUSH.min, BRUSH.max));
  const tip = Math.min(28, 6 + size / 3);
  return (
    <div className="brush-panel" ref={panel} style={style} role="toolbar" aria-label="Mask brush">
      <div className="brush-row">
        <span className="grip" title="Drag to move" {...handle}>
          <GripVertical />
        </span>
        <div className="segmented">
          <button aria-pressed={!erasing} title="Paint mask (A)" onClick={() => onErasing(false)}>
            <Brush /> Add
          </button>
          <button aria-pressed={erasing} title="Erase mask (E)" onClick={() => onErasing(true)}>
            <Eraser /> Erase
          </button>
        </div>
        <span className="muted">Size</span>
        <button className="icon-btn" aria-label="Smaller brush" title="Smaller ([)" onClick={() => set(size - 2)}>
          <Minus />
        </button>
        <input type="range" aria-label="Brush size" min={BRUSH.min} max={BRUSH.max} value={size} onChange={(e) => set(e.target.valueAsNumber)} />
        <button className="icon-btn" aria-label="Bigger brush" title="Bigger (])" onClick={() => set(size + 2)}>
          <Plus />
        </button>
        <span className="tip-box">
          <i className={erasing ? "dashed" : ""} style={{ width: tip, height: tip }} />
        </span>
        <b className="num">{size}</b>
        <button className="soft-btn" onClick={onDone}>
          Done
        </button>
      </div>
      <p className="muted small">
        {editing
          ? `${erasing ? "Erasing" : "Painting"} the selected annotation. Press Esc to deselect it.`
          : erasing
            ? "Drag over any annotation to erase part of it."
            : "Paint a new mask, or paint on an annotation to extend it."}
      </p>
    </div>
  );
}
