import type { Point, Rect, Shape } from "../types";
import { outline } from "./geometry";

/** Signed area: positive for outer outlines, negative for holes. */
export function ringArea(ring: Point[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i];
    const [nx, ny] = ring[(i + 1) % ring.length];
    sum += x * ny - nx * y;
  }
  return sum / 2;
}

/** Ramer–Douglas–Peucker: drops points closer than `tolerance` to the line. */
function simplify(points: Point[], tolerance: number): Point[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a];
    const dx = points[b][0] - ax;
    const dy = points[b][1] - ay;
    const len = Math.hypot(dx, dy);
    let far = -1;
    let best = tolerance;
    for (let i = a + 1; i < b; i++) {
      const px = points[i][0] - ax;
      const py = points[i][1] - ay;
      const d = len ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (d > best) {
        best = d;
        far = i;
      }
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/**
 * Outlines of the filled pixels, following their edges. Outer outlines come out
 * clockwise and holes counter-clockwise. `at` says whether a pixel is filled.
 */
export function traceRings(
  at: (x: number, y: number) => boolean,
  width: number,
  height: number,
  tolerance = 0.9,
  minArea = 6,
): Point[][] {
  const stride = width + 1;
  // Directed pixel edges with the filled side on the right: start corner → end corners.
  const next = new Map<number, number[]>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const from = y0 * stride + x0;
    const list = next.get(from);
    if (list) list.push(y1 * stride + x1);
    else next.set(from, [y1 * stride + x1]);
  };
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && at(x, y);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!at(x, y)) continue;
      if (!on(x, y - 1)) add(x, y, x + 1, y);
      if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!on(x - 1, y)) add(x, y + 1, x, y);
    }
  }

  const rings: Point[][] = [];
  const point = (k: number): Point => [k % stride, Math.floor(k / stride)];
  for (const start of next.keys()) {
    while (next.get(start)?.length) {
      const ring: Point[] = [point(start)];
      let current = start;
      let step = 0;
      do {
        const options = next.get(current)!;
        let pick = 0;
        if (options.length > 1) {
          // Two areas touch at a corner: turn right, so they stay separate.
          const right = step === 1 ? stride : step === stride ? -1 : step === -1 ? -stride : 1;
          pick = Math.max(0, options.indexOf(current + right));
        }
        const [to] = options.splice(pick, 1);
        step = to - current;
        current = to;
        ring.push(point(current));
      } while (current !== start);
      if (Math.abs(ringArea(ring)) < minArea) continue;
      // Split at the farthest point, so a closed loop simplifies evenly.
      let far = 0;
      let best = 0;
      ring.forEach(([x, y], i) => {
        const d = (x - ring[0][0]) ** 2 + (y - ring[0][1]) ** 2;
        if (d > best) {
          best = d;
          far = i;
        }
      });
      const small = [
        ...simplify(ring.slice(0, far + 1), tolerance).slice(0, -1),
        ...simplify(ring.slice(far), tolerance).slice(0, -1),
      ];
      if (small.length >= 3) rings.push(small);
    }
  }
  return rings;
}

/** Joins rings into one polygon with zero-width bridges (YOLO allows one outline per object). */
export function bridgeRings(rings: Point[][]): Point[] {
  if (!rings.length) return [];
  const left = [...rings].sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)));
  let joined = left.shift()!;
  for (const ring of left) {
    let best = Infinity;
    let i = 0;
    let j = 0;
    joined.forEach((p, a) =>
      ring.forEach((q, b) => {
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
        if (d < best) [best, i, j] = [d, a, b];
      }),
    );
    joined = [...joined.slice(0, i + 1), ...ring.slice(j), ...ring.slice(0, j + 1), ...joined.slice(i)];
  }
  return joined;
}

export function newCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available");
  return { canvas, ctx };
}

export function shapePath(shape: Shape): Path2D {
  const path = new Path2D();
  for (const ring of shape.type === "mask" ? shape.rings : [outline(shape)]) {
    ring.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
  }
  return path;
}

/** Paints or rubs out one round brush stroke, inside `region` when there is one. */
export function strokeBrush(
  ctx: CanvasRenderingContext2D,
  from: Point,
  to: Point,
  add: boolean,
  radius: number,
  region: Rect | null,
) {
  ctx.save();
  if (region) {
    ctx.beginPath();
    ctx.rect(region.x, region.y, region.w, region.h);
    ctx.clip();
  }
  ctx.globalCompositeOperation = add ? "source-over" : "destination-out";
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = radius * 2;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(to[0] + 0.01, to[1]);
  ctx.stroke();
  ctx.restore();
}

export function traceCanvas(ctx: CanvasRenderingContext2D): Point[][] {
  const { width, height } = ctx.canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  return traceRings((x, y) => data[(y * width + x) * 4 + 3] > 127, width, height);
}
