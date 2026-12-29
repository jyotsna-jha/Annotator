import { type PointerEvent, type RefObject, useRef, useState } from "react";
import { clamp } from "../lib/geometry";

// Panels reopen where they were left, until the app closes.
const remembered = new Map<string, { x: number; y: number }>();

/** Lets a floating panel be dragged by a handle, kept inside its parent. */
export function useDragPosition(
  name: string,
  panel: RefObject<HTMLElement | null>,
  start: { x: number; y: number } | null,
) {
  const [position, setPosition] = useState(remembered.get(name) ?? start);
  const grab = useRef<{ dx: number; dy: number } | null>(null);
  const handle = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0 || !panel.current || (e.target as Element).closest("button")) return;
      const r = panel.current.getBoundingClientRect();
      grab.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const el = panel.current;
      const area = el?.offsetParent?.getBoundingClientRect();
      if (!grab.current || !el || !area) return;
      const next = {
        x: clamp(e.clientX - area.left - grab.current.dx, 4, Math.max(4, area.width - el.offsetWidth - 4)),
        y: clamp(e.clientY - area.top - grab.current.dy, 4, Math.max(4, area.height - 48)),
      };
      remembered.set(name, next);
      setPosition(next);
    },
    onPointerUp: () => void (grab.current = null),
    onPointerCancel: () => void (grab.current = null),
  };
  return { style: position ? { left: position.x, top: position.y, transform: "none" } : undefined, handle };
}
