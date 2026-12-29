import { Check, GripHorizontal, Pencil, Plus, Tag, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { hasClassNamed } from "../hooks/useProject";
import type { LabelClass, Shape } from "../types";
import { useDragPosition } from "./useDragPosition";

const SWATCHES = [
  "#ff3b30", "#ff9500", "#eab308", "#7dc400", "#22b14c", "#14b8a6", "#00b3c4", "#0a7cff",
  "#5552e0", "#a44cf0", "#ff2d92", "#8c6a00", "#64748b", "#111111", "#ffffff", "#f5a3c7",
];

interface Props {
  shape: Shape;
  classes: LabelClass[];
  /** Just drawn: the label is ready to type over. */
  fresh: boolean;
  onSave: (label: string) => void;
  onDelete: () => void;
  onClose: () => void;
  onClass: (id: string, patch: Partial<Pick<LabelClass, "name" | "color">>) => void;
}

/** The floating card for the selected annotation: relabel it, or edit its class. */
export function AnnotationPopup({ shape, classes, fresh, onSave, onDelete, onClose, onClass }: Props) {
  const current = classes.find((c) => c.id === shape.classId);
  const [label, setLabel] = useState(current?.name ?? "");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [coloring, setColoring] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { style, handle } = useDragPosition("popup", card, { x: 16, y: 16 });

  useEffect(() => {
    if (fresh) input.current?.select();
  }, [fresh]);
  useEffect(() => setLabel(current?.name ?? ""), [current?.name]);

  const isNew = !!label.trim() && !hasClassNamed(classes, label.trim());
  const rename = (c: LabelClass, value: string) => {
    setRenaming(null);
    const name = value.trim();
    if (!name || name === c.name) return;
    if (hasClassNamed(classes, name, c.id)) return setProblem(`“${name}” already exists.`);
    setProblem(null);
    onClass(c.id, { name });
  };

  return (
    <div className="popup" ref={card} style={style} role="dialog" aria-label="Edit annotation">
      <div className="popup-grip" {...handle}>
        <GripHorizontal />
        <button aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(label);
        }}
      >
        <label className="caption" htmlFor="popup-label">
          Label
        </label>
        <div className="with-icon">
          <Tag />
          <input
            id="popup-label"
            ref={input}
            value={label}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && onClose()}
          />
        </div>
        <div className="pair">
          <button type="button" className="soft-btn danger" onClick={onDelete}>
            <Trash2 /> Delete
          </button>
          <button className="solid-btn">{isNew ? <Plus /> : <Check />} {isNew ? "Add class" : "Save"}</button>
        </div>
      </form>

      <p className="caption">Classes ({classes.length})</p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <ul className="popup-classes">
        {classes.map((c, i) => (
          <li key={c.id} data-current={c.id === shape.classId}>
            <div className="popup-class">
              {renaming === c.id ? (
                <input
                  aria-label={`Rename ${c.name}`}
                  defaultValue={c.name}
                  maxLength={60}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => rename(c, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") e.currentTarget.value = c.name;
                    if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
                  }}
                />
              ) : (
                <button className="pick" onClick={() => onSave(c.name)}>
                  <span className="number num" style={{ background: c.color }}>
                    {i + 1}
                  </span>
                  <span className="name">{c.name}</span>
                </button>
              )}
              <button className="icon-btn" aria-label={`Rename class ${c.name}`} title="Rename everywhere" onClick={() => setRenaming(c.id)}>
                <Pencil />
              </button>
              <button
                className="swatch"
                style={{ background: c.color }}
                aria-label={`Change colour of ${c.name}`}
                title="Change colour"
                aria-expanded={coloring === c.id}
                onClick={() => setColoring(coloring === c.id ? null : c.id)}
              />
            </div>
            {coloring === c.id && (
              <div className="swatches">
                {SWATCHES.map((color) => (
                  <button key={color} className="swatch" aria-label={color} aria-pressed={color === c.color} style={{ background: color }} onClick={() => onClass(c.id, { color })} />
                ))}
                <label>
                  <input type="color" value={c.color} onChange={(e) => onClass(c.id, { color: e.target.value })} /> Custom colour
                </label>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
