import type { BoxShape, Keypoint, Point, Rect, Shape } from "../types";
import { bridgeRings, ringArea } from "./mask";

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** One decimal is plenty for pixel coordinates and keeps exports readable. */
export const round1 = (v: number) => Math.round(v * 10) / 10;

function pointBounds(points: Point[]): Rect {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function bounds(shape: Shape): Rect {
  if (shape.type === "polygon") return pointBounds(shape.points);
  if (shape.type === "mask") return pointBounds(shape.rings.flat());
  return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
}

/** The shape as one closed outline. */
export function outline(shape: Shape): Point[] {
  if (shape.type === "polygon") return shape.points;
  if (shape.type === "mask") return bridgeRings(shape.rings);
  const { x, y, w, h } = shape;
  return [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
}

/** Separate outlines, each with its own holes bridged in (COCO allows several per object). */
export function outlines(shape: Shape): Point[][] {
  if (shape.type !== "mask") return [outline(shape)];
  const outers = shape.rings.filter((r) => ringArea(r) > 0);
  const holes = shape.rings.filter((r) => ringArea(r) < 0);
  return outers.map((outer) => {
    const b = pointBounds(outer);
    const own = holes.filter((h) => {
      const c = pointBounds(h);
      return (
        c.x >= b.x && c.y >= b.y && c.x + c.w <= b.x + b.w && c.y + c.h <= b.y + b.h && insidePolygon(h[0], outer)
      );
    });
    return bridgeRings([outer, ...own]);
  });
}

export function insidePolygon([x, y]: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function area(shape: Shape): number {
  if (shape.type === "polygon") return Math.abs(ringArea(shape.points));
  if (shape.type === "mask") return Math.abs(shape.rings.reduce((sum, r) => sum + ringArea(r), 0));
  return shape.w * shape.h;
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: round1(Math.min(a[0], b[0])),
    y: round1(Math.min(a[1], b[1])),
    w: round1(Math.abs(a[0] - b[0])),
    h: round1(Math.abs(a[1] - b[1])),
  };
}

export const inRect = ([x, y]: Point, r: Rect) => x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h;
export const clampToRect = ([x, y]: Point, r: Rect): Point => [clamp(x, r.x, r.x + r.w), clamp(y, r.y, r.y + r.h)];

/** The part of `r` inside `region`, or null when they don't overlap. */
export function intersect(r: Rect, region: Rect): Rect | null {
  const x = Math.max(r.x, region.x);
  const y = Math.max(r.y, region.y);
  const w = Math.min(r.x + r.w, region.x + region.w) - x;
  const h = Math.min(r.y + r.h, region.y + region.h) - y;
  return w >= 1 && h >= 1 ? { x, y, w, h } : null;
}

/** AI results limited to the region: dropped when centred outside, else cut at its edge. */
export function clipToRegion(shapes: Shape[], region: Rect | null): Shape[] {
  if (!region) return shapes;
  return shapes.flatMap((s): Shape[] => {
    const b = bounds(s);
    if (!inRect([b.x + b.w / 2, b.y + b.h / 2], region)) return [];
    const cut = intersect(b, region);
    return cut && (s.type === "box" || s.type === "pose") ? [{ ...s, ...cut }] : [s];
  });
}

/** Moves a shape, stopping at the edges of `limit`. */
export function moveShape(shape: Shape, dx: number, dy: number, limit: Rect): Shape {
  const b = bounds(shape);
  const mx = clamp(dx, limit.x - b.x, Math.max(limit.x - b.x, limit.x + limit.w - b.x - b.w));
  const my = clamp(dy, limit.y - b.y, Math.max(limit.y - b.y, limit.y + limit.h - b.y - b.h));
  const shift = ([x, y]: Point): Point => [round1(x + mx), round1(y + my)];
  switch (shape.type) {
    case "polygon":
      return { ...shape, points: shape.points.map(shift) };
    case "mask":
      return { ...shape, rings: shape.rings.map((r) => r.map(shift)) };
    case "box":
      return { ...shape, x: round1(b.x + mx), y: round1(b.y + my) };
    case "pose":
      return {
        ...shape,
        x: round1(b.x + mx),
        y: round1(b.y + my),
        keypoints: shape.keypoints.map(([x, y, v]): Keypoint => [...shift([x, y]), v]),
      };
  }
}

/** Drags one handle to a point. Crossing the opposite edge flips the rectangle. */
export function resizeRect(box: Rect, handle: Handle, [px, py]: Point): Rect {
  let left = box.x;
  let right = box.x + box.w;
  let top = box.y;
  let bottom = box.y + box.h;
  if (handle.includes("w")) left = px;
  if (handle.includes("e")) right = px;
  if (handle.includes("n")) top = py;
  if (handle.includes("s")) bottom = py;
  const r = rectFromPoints([left, top], [right, bottom]);
  return { ...r, w: Math.max(1, r.w), h: Math.max(1, r.h) };
}

/** Resizes a box, or stretches a polygon or mask with its frame. */
export function resizeShape<T extends Shape>(shape: T, handle: Handle, at: Point): T {
  const from = bounds(shape);
  const to = resizeRect(from, handle, at);
  const fit = ([x, y]: Point): Point => [
    round1(to.x + ((x - from.x) * to.w) / (from.w || 1)),
    round1(to.y + ((y - from.y) * to.h) / (from.h || 1)),
  ];
  if (shape.type === "polygon") return { ...shape, points: shape.points.map(fit) };
  if (shape.type === "mask") return { ...shape, rings: shape.rings.map((r) => r.map(fit)) };
  return { ...(shape as BoxShape), ...to } as T;
}

export function handlePoints(b: Rect): [Handle, number, number][] {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const r = b.x + b.w;
  const m = b.y + b.h;
  // Corners last, so they sit on top when a box is tiny.
  return [
    ["n", cx, b.y],
    ["e", r, cy],
    ["s", cx, m],
    ["w", b.x, cy],
    ["nw", b.x, b.y],
    ["ne", r, b.y],
    ["se", r, m],
    ["sw", b.x, m],
  ];
}
