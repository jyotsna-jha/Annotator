import { Check, RotateCcw, Trash2, X } from "lucide-react";
import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import type { Comment, Point } from "../types";

interface Props {
  comments: Comment[];
  /** The Comment tool is on: pins can be opened and dragged. */
  active: boolean;
  openId: string | null;
  draft: Point | null;
  place: (at: Point) => { x: number; y: number };
  toImage: (e: { clientX: number; clientY: number }) => Point;
  onOpen: (id: string | null) => void;
  onDraft: (at: Point | null) => void;
  onChange: (comments: Comment[]) => void;
}

export function CommentPins(p: Props) {
  const [drag, setDrag] = useState<{ id: string; at: Point } | null>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false); // a drag also ends in a click event, which must not open the note
  const spot = (at: Point): CSSProperties => {
    const { x, y } = p.place(at);
    return { left: x, top: y };
  };
  const update = (id: string, patch: Partial<Comment>) =>
    p.onChange(p.comments.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const open = p.active && !p.draft ? p.comments.find((c) => c.id === p.openId) : undefined;

  const pin = (c: Comment) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      press.current = { x: e.clientX, y: e.clientY };
      moved.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const from = press.current;
      if (from && (drag || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4)) {
        moved.current = true;
        setDrag({ id: c.id, at: p.toImage(e) });
      }
    },
    onPointerUp() {
      press.current = null;
      if (drag) update(c.id, { x: drag.at[0], y: drag.at[1] });
      setDrag(null);
    },
    onClick() {
      if (!moved.current) {
        p.onDraft(null);
        p.onOpen(p.openId === c.id ? null : c.id);
      }
    },
  });

  return (
    <div className="pins" data-active={p.active}>
      {p.comments.map((c, i) =>
        p.active || !c.resolved ? (
          <button
            key={c.id}
            className="pin num"
            data-resolved={c.resolved}
            aria-label={`Comment ${i + 1}`}
            tabIndex={p.active ? 0 : -1}
            style={spot(drag?.id === c.id ? drag.at : [c.x, c.y])}
            {...pin(c)}
          >
            {i + 1}
          </button>
        ) : null,
      )}

      {p.active && p.draft && (
        <>
          <span className="pin" style={spot(p.draft)} />
          <Note
            key="new"
            title="New comment"
            style={spot(p.draft)}
            text=""
            onClose={() => p.onDraft(null)}
            onSave={(text) => {
              const [x, y] = p.draft!;
              const created = { id: crypto.randomUUID(), x, y, text, resolved: false, createdAt: Date.now() };
              p.onChange([...p.comments, created]);
              p.onDraft(null);
            }}
          />
        </>
      )}
      {open && (
        <Note
          key={open.id}
          title={`Comment ${p.comments.indexOf(open) + 1}`}
          style={spot(drag?.id === open.id ? drag.at : [open.x, open.y])}
          text={open.text}
          resolved={open.resolved}
          onClose={() => p.onOpen(null)}
          onSave={(text) => {
            update(open.id, { text });
            p.onOpen(null);
          }}
          onResolve={() => update(open.id, { resolved: !open.resolved })}
          onDelete={() => {
            p.onOpen(null);
            p.onChange(p.comments.filter((c) => c.id !== open.id));
          }}
        />
      )}
    </div>
  );
}

interface NoteProps {
  title: string;
  style: CSSProperties;
  text: string;
  resolved?: boolean;
  onClose: () => void;
  onSave: (text: string) => void;
  onResolve?: () => void;
  onDelete?: () => void;
}

function Note({ title, style, text, resolved, onClose, onSave, onResolve, onDelete }: NoteProps) {
  const [value, setValue] = useState(text);
  const ready = !!value.trim() && value.trim() !== text;
  // Open towards the middle of the canvas, so the note stays in view.
  const flipX = Number(style.left) > 420;
  const flipY = Number(style.top) > 300;
  return (
    <div
      className="note"
      role="dialog"
      aria-label={title}
      style={{ ...style, transform: `translate(${flipX ? "calc(-100% - 18px)" : "18px"}, ${flipY ? "-100%" : "-12px"})` }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && ready) onSave(value.trim());
      }}
    >
      <div className="between">
        <b>{title}</b>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <X />
        </button>
      </div>
      <textarea autoFocus aria-label="Comment text" rows={3} maxLength={1000} placeholder="Write a note…" value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="note-actions">
        {onDelete && (
          <button className="icon-btn" aria-label="Delete comment" title="Delete" onClick={onDelete}>
            <Trash2 />
          </button>
        )}
        {onResolve && (
          <button className="soft-btn" onClick={onResolve}>
            {resolved ? <RotateCcw /> : <Check />} {resolved ? "Reopen" : "Resolve"}
          </button>
        )}
        <button className="solid-btn" disabled={!ready} onClick={() => onSave(value.trim())}>
          Save
        </button>
      </div>
    </div>
  );
}
