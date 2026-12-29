import { Minus, Plus } from "lucide-react";
import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  bounds, clamp, clampToRect, type Handle, handlePoints, inRect, intersect, moveShape, rectFromPoints, resizeRect,
  resizeShape, round1,
} from "../lib/geometry";
import { newCanvas, shapePath, strokeBrush, traceCanvas } from "../lib/mask";
import { KEYPOINT_COLORS, KEYPOINT_NAMES, SKELETON } from "../lib/pose";
import type { ImageRecord, Keypoint, LabelClass, NewShape, Point, PoseShape, Rect, Shape, Tool } from "../types";

export interface Projection {
  place: (at: Point) => { x: number; y: number };
  toImage: (e: { clientX: number; clientY: number }) => Point;
}

interface Props {
  image: ImageRecord;
  url: string | null;
  classes: LabelClass[];
  visible: boolean;
  tool: Tool;
  /** Colour of the class new shapes get. */
  color: string;
  selectedId: string | null;
  region: Rect | null;
  brushSize: number;
  jointNames: boolean;
  onSelect: (id: string | null) => void;
  onChange: (shapes: Shape[]) => void;
  onCreate: (shape: NewShape) => void;
  onDelete: (id: string) => void;
  onRegion: (region: Rect | null) => void;
  onSegment: (at: Point) => void;
  onComment: (at: Point) => void;
  overlay: (p: Projection) => ReactNode;
}

type Drag =
  | { kind: "pan"; startX: number; startY: number; view: View }
  | { kind: "draw"; from: Point }
  | { kind: "move"; from: Point; shape: Shape }
  | { kind: "resize"; handle: Handle; shape: Shape }
  | { kind: "vertex"; index: number; shape: Extract<Shape, { type: "polygon" }> }
  | { kind: "joint"; index: number; shape: PoseShape }
  | { kind: "region-draw"; from: Point }
  | { kind: "region-move"; from: Point; region: Rect }
  | { kind: "region-resize"; handle: Handle; region: Rect }
  | { kind: "brush"; last: Point; target: Shape | null; ctx: CanvasRenderingContext2D };

interface View {
  scale: number;
  x: number;
  y: number;
}

const CURSORS: Record<Handle, string> = {
  nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize",
  n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize",
};
// Room kept free around a fitted image for the zoom bar.
const INSET = { x: 25, top: 28, bottom: 64 };
const MIN_SIDE = 3; // screen pixels; anything smaller counts as a click
const MIN_REGION = 10; // image pixels

export function Canvas(p: Props) {
  const { image, tool, region, selectedId } = p;
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const [fitScale, setFitScale] = useState(1);
  const viewRef = useRef(view);
  viewRef.current = view;
  const fitted = useRef(true);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Shape | null>(null);
  const [drawing, setDrawing] = useState<Rect | null>(null);
  const [regionDraft, setRegionDraft] = useState<Rect | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [hover, setHover] = useState<Point | null>(null);
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [painting, setPainting] = useState<{ id: string | null; color: string } | null>(null);
  const paintLayer = useRef<HTMLDivElement>(null);
  const cursorRing = useRef<HTMLDivElement>(null);

  const brushing = tool === "erase" || tool === "paint";
  const whole: Rect = { x: 0, y: 0, w: image.width, h: image.height };
  const limit = region ?? whole;
  const color = (s: Shape) => p.classes.find((c) => c.id === s.classId)?.color ?? "#000";
  const shapes = p.visible ? image.shapes.map((s) => (preview?.id === s.id ? preview : s)) : [];
  const selected = shapes.find((s) => s.id === selectedId && s.id !== painting?.id);
  const shownRegion = regionDraft ?? region;

  // ---- zoom and pan ----
  const fit = useCallback(() => {
    const el = svg.current;
    if (!el) return;
    const w = el.clientWidth - INSET.x * 2;
    const h = el.clientHeight - INSET.top - INSET.bottom;
    const scale = Math.max(0.01, Math.min(w / image.width, h / image.height));
    fitted.current = true;
    setFitScale(scale);
    setView({ scale, x: INSET.x + (w - image.width * scale) / 2, y: INSET.top + (h - image.height * scale) / 2 });
  }, [image.width, image.height]);

  const zoom = useCallback((factor: number, at?: Point) => {
    const el = svg.current;
    if (!el) return;
    const [cx, cy] = at ?? [el.clientWidth / 2, el.clientHeight / 2];
    fitted.current = false;
    setView((v) => {
      const scale = clamp(v.scale * factor, 0.01, 60);
      const k = scale / v.scale;
      return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }, []);

  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    fit();
    const observer = new ResizeObserver(() => fitted.current && fit());
    observer.observe(el);
    // React's onWheel can't stop the page from scrolling, so listen directly.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(Math.exp(-clamp(e.deltaY, -120, 120) * 0.0018), [e.clientX - r.left, e.clientY - r.top]);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, [fit, zoom]);

  const toImage = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [
      round1(clamp((e.clientX - r.left - v.x) / v.scale, 0, image.width)),
      round1(clamp((e.clientY - r.top - v.y) / v.scale, 0, image.height)),
    ];
  };
  const place = ([x, y]: Point) => ({ x: x * view.scale + view.x, y: y * view.scale + view.y });
  const screenDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) * viewRef.current.scale;

  // ---- polygon in progress ----
  const cancelPolygon = useCallback(() => {
    setPoints([]);
    setHover(null);
  }, []);
  const finishPolygon = () => {
    if (points.length < 3) return;
    cancelPolygon();
    p.onCreate({ type: "polygon", points });
  };
  useEffect(cancelPolygon, [tool, cancelPolygon]);

  // Keys act on the unfinished polygon first, before the editor's shortcuts.
  const finishRef = useRef(finishPolygon);
  finishRef.current = finishPolygon;
  const drafting = points.length > 0;
  useEffect(() => {
    if (!drafting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, select, textarea, dialog")) return;
      const undo = (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z";
      if (e.key === "Enter") finishRef.current();
      else if (e.key === "Escape") cancelPolygon();
      else if (e.key === "Backspace" || e.key === "Delete" || undo) setPoints((list) => list.slice(0, -1));
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drafting, cancelPolygon]);

  // ---- hold space to pan, F to fit, + and - to zoom ----
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, select, textarea, button, dialog")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        setSpace(true);
      } else if (e.key.toLowerCase() === "f") fit();
      else if (e.key === "+" || e.key === "=") zoom(1.25);
      else if (e.key === "-") zoom(0.8);
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpace(false);
    const blur = () => setSpace(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [fit, zoom]);

  // ---- brush ----
  const startBrush = (at: Point, hitId: string | null) => {
    const brushable = (id: string | null) => image.shapes.find((s) => s.id === id && s.type !== "pose") ?? null;
    const target = brushable(hitId) ?? brushable(selectedId);
    const adding = tool === "paint";
    // Erasing needs something to erase, and a new mask starts inside the region.
    if (!target && (!adding || !inRect(at, limit))) return null;
    const { canvas, ctx } = newCanvas(image.width, image.height);
    ctx.fillStyle = target ? color(target) : p.color;
    if (target) ctx.fill(shapePath(target), "evenodd");
    strokeBrush(ctx, at, at, adding, p.brushSize, region);
    p.onSelect(target?.id ?? null);
    paintLayer.current?.replaceChildren(canvas);
    setPainting({ id: target?.id ?? null, color: ctx.fillStyle });
    return { kind: "brush", last: at, target, ctx } satisfies Drag;
  };

  const endBrush = ({ target, ctx }: Extract<Drag, { kind: "brush" }>) => {
    const rings = traceCanvas(ctx);
    paintLayer.current?.replaceChildren();
    setPainting(null);
    if (!target) {
      if (rings.length) p.onCreate({ type: "mask", rings });
      return;
    }
    if (!rings.length) return p.onDelete(target.id);
    const { id, classId, source, confidence, occluded, truncated, difficult } = target;
    const mask: Shape = { id, classId, source, confidence, occluded, truncated, difficult, type: "mask", rings };
    p.onChange(image.shapes.map((s) => (s.id === id ? mask : s)));
  };

  const moveRing = (e: { clientX: number; clientY: number } | null) => {
    const ring = cursorRing.current;
    if (!ring) return;
    ring.style.display = e ? "block" : "none";
    if (!e) return;
    const r = svg.current!.getBoundingClientRect();
    ring.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px) translate(-50%, -50%)`;
  };

  // ---- pointer ----
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if ((e.button !== 0 && e.button !== 1) || drag.current) return;
    const target = e.target as Element;
    const at = toImage(e);
    const inside = clampToRect(at, limit);
    // Typing in the label box ends when you go back to the image.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const start = (d: Drag) => {
      drag.current = d;
      e.currentTarget.setPointerCapture(e.pointerId);
    };
    const pan = () => {
      setPanning(true);
      start({ kind: "pan", startX: e.clientX, startY: e.clientY, view });
    };
    if (e.button === 1 || space) {
      e.preventDefault();
      return pan();
    }
    const hitId = target.getAttribute("data-shape");

    if (tool === "comment") return p.onComment(at);
    if (tool === "segment") {
      if (inRect(at, limit)) p.onSegment(at);
      return;
    }
    if (brushing) {
      const d = startBrush(at, hitId);
      if (d) start(d);
      return;
    }
    if (tool === "roi") {
      const handle = target.getAttribute("data-region-handle") as Handle | null;
      if (handle && region) return start({ kind: "region-resize", handle, region });
      if (region && inRect(at, region)) return start({ kind: "region-move", from: at, region });
      return start({ kind: "region-draw", from: at });
    }
    if (tool === "polygon") {
      if (points.length >= 3 && screenDistance(points[0], at) < 10) return finishPolygon();
      // The second press of a double-click lands on the last point: skip it.
      if (points.length && screenDistance(points[points.length - 1], inside) < 4) return;
      p.onSelect(null);
      setPoints([...points, inside]);
      setHover(inside);
      return;
    }

    const joint = target.getAttribute("data-joint");
    const owner = image.shapes.find((s) => s.id === target.getAttribute("data-owner"));
    if (joint && owner?.type === "pose") {
      p.onSelect(owner.id);
      if (!e.altKey) return start({ kind: "joint", index: Number(joint), shape: owner });
      const keypoints = owner.keypoints.map(
        (k, i): Keypoint => (i === Number(joint) ? [k[0], k[1], k[2] === 2 ? 1 : 2] : k),
      );
      return p.onChange(image.shapes.map((s) => (s.id === owner.id ? { ...owner, keypoints } : s)));
    }
    const handle = target.getAttribute("data-handle") as Handle | null;
    if (handle && selected) return start({ kind: "resize", handle, shape: selected });
    const vertex = target.getAttribute("data-vertex");
    if (vertex && selected?.type === "polygon") return start({ kind: "vertex", index: Number(vertex), shape: selected });

    if (tool === "box") return start({ kind: "draw", from: inside });
    const hit = image.shapes.find((s) => s.id === hitId);
    p.onSelect(hit?.id ?? null);
    if (hit) start({ kind: "move", from: at, shape: hit });
    else if (region && inRect(at, region)) start({ kind: "region-move", from: at, region });
    else pan();
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (brushing) moveRing(e);
    const d = drag.current;
    if (!d) {
      if (points.length) setHover(clampToRect(toImage(e), limit));
      return;
    }
    if (d.kind === "pan") {
      fitted.current = false;
      setView({ ...d.view, x: d.view.x + e.clientX - d.startX, y: d.view.y + e.clientY - d.startY });
      return;
    }
    const at = toImage(e);
    const inside = clampToRect(at, limit);
    switch (d.kind) {
      case "draw":
        return setDrawing(rectFromPoints(d.from, inside));
      case "resize":
        return setPreview(resizeShape(d.shape, d.handle, inside));
      case "vertex":
        return setPreview({ ...d.shape, points: d.shape.points.map((q, i) => (i === d.index ? inside : q)) });
      case "joint":
        return setPreview({
          ...d.shape,
          keypoints: d.shape.keypoints.map((k, i): Keypoint => (i === d.index ? [...inside, k[2] || 2] : k)),
        });
      case "move": {
        if (screenDistance(d.from, at) < 3 && !preview) return; // a click, not a drag
        // A shape that starts inside the region stays inside it.
        const b = bounds(d.shape);
        const cut = intersect(b, limit);
        const contained = !!cut && cut.w >= b.w - 0.5 && cut.h >= b.h - 0.5;
        return setPreview(moveShape(d.shape, at[0] - d.from[0], at[1] - d.from[1], contained ? limit : whole));
      }
      case "region-draw":
        return setRegionDraft(rectFromPoints(d.from, at));
      case "region-resize":
        return setRegionDraft(resizeRect(d.region, d.handle, at));
      case "region-move": {
        const { x, y, w, h } = d.region;
        return setRegionDraft({
          x: clamp(x + at[0] - d.from[0], 0, image.width - w),
          y: clamp(y + at[1] - d.from[1], 0, image.height - h),
          w,
          h,
        });
      }
      case "brush":
        strokeBrush(d.ctx, d.last, at, tool === "paint", p.brushSize, region);
        d.last = at;
    }
  };

  const reset = () => {
    drag.current = null;
    setPanning(false);
    setDrawing(null);
    setPreview(null);
    setRegionDraft(null);
  };

  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    reset();
    if (d.kind === "brush") return endBrush(d);
    if (d.kind.startsWith("region")) {
      if (regionDraft && regionDraft.w >= MIN_REGION && regionDraft.h >= MIN_REGION) p.onRegion(regionDraft);
      return;
    }
    if (d.kind === "draw") {
      const r = rectFromPoints(d.from, clampToRect(toImage(e), limit));
      if (r.w * view.scale < MIN_SIDE || r.h * view.scale < MIN_SIDE) {
        // A plain click with the box tool selects whatever is under it.
        const under = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.hasAttribute("data-shape"));
        return p.onSelect(under?.getAttribute("data-shape") ?? null);
      }
      return p.onCreate({ type: "box", ...r });
    }
    if (preview) p.onChange(image.shapes.map((s) => (s.id === preview.id ? preview : s)));
  };

  const cancel = () => {
    if (drag.current?.kind === "brush") {
      paintLayer.current?.replaceChildren();
      setPainting(null);
    }
    reset();
  };

  const px = 1 / view.scale; // one screen pixel, in image units
  const canClose = points.length >= 3 && !!hover && screenDistance(points[0], hover) < 10;
  const cursor = panning
    ? "grabbing"
    : space || tool === "select"
      ? "grab"
      : brushing
        ? "none"
        : tool === "comment"
          ? "copy"
          : canClose
            ? "pointer"
            : "crosshair";
  const list = (pts: Point[]) => pts.map((q) => q.join(",")).join(" ");
  const ringPath = (rings: Point[][]) => rings.map((r) => `M${r.map((q) => q.join(" ")).join("L")}Z`).join("");
  const editable = tool === "select" || tool === "box";

  const drawShape = (s: Shape) => {
    if (s.id === painting?.id) return null;
    const on = s.id === selectedId;
    const shared = {
      "data-shape": s.id,
      className: "shape",
      stroke: color(s),
      fill: color(s),
      fillOpacity: s.type === "mask" ? (on ? 0.5 : 0.38) : s.type === "pose" ? 0.03 : on ? 0.22 : 0.1,
      strokeWidth: on ? 2.5 : 2,
      strokeDasharray: s.type === "pose" ? "6 4" : undefined,
      style: { cursor: tool === "select" && !space ? "move" : undefined },
    };
    if (s.type === "polygon") return <polygon key={s.id} {...shared} points={list(s.points)} />;
    if (s.type === "mask") return <path key={s.id} {...shared} fillRule="evenodd" d={ringPath(s.rings)} />;
    const rect = <rect key={s.id} {...shared} x={s.x} y={s.y} width={s.w} height={s.h} />;
    return s.type === "pose" ? (
      <g key={s.id}>
        {rect}
        <PoseLines pose={s} selected={on} px={px} editable={editable} />
      </g>
    ) : (
      rect
    );
  };

  return (
    <div className="canvas">
      <svg
        ref={svg}
        role="application"
        aria-label={`Annotation canvas, ${image.name}`}
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={cancel}
        onPointerLeave={() => moveRing(null)}
        onDoubleClick={() => tool === "polygon" && finishPolygon()}
      >
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
          {p.url && (
            <image
              href={p.url}
              width={image.width}
              height={image.height}
              style={{ imageRendering: view.scale > 4 ? "pixelated" : undefined }}
            />
          )}
          {shapes.map(drawShape)}

          {shownRegion && (
            <g>
              <path
                className="region-dim"
                fillRule="evenodd"
                d={`M0 0H${image.width}V${image.height}H0ZM${shownRegion.x} ${shownRegion.y}h${shownRegion.w}v${shownRegion.h}h${-shownRegion.w}Z`}
              />
              <rect className="region-frame under" x={shownRegion.x} y={shownRegion.y} width={shownRegion.w} height={shownRegion.h} />
              <rect className="region-frame" x={shownRegion.x} y={shownRegion.y} width={shownRegion.w} height={shownRegion.h} />
              {tool === "roi" && <Handles rect={shownRegion} px={px} attribute="data-region-handle" />}
            </g>
          )}

          {drawing && (
            <rect
              className="shape"
              x={drawing.x}
              y={drawing.y}
              width={drawing.w}
              height={drawing.h}
              stroke={p.color}
              fill={p.color}
              fillOpacity={0.15}
              strokeWidth={2}
              strokeDasharray="5 3"
            />
          )}

          {points.length > 0 && (
            <g pointerEvents="none">
              <polyline
                className="shape"
                points={list(hover ? [...points, canClose ? points[0] : hover] : points)}
                stroke={p.color}
                fill={p.color}
                fillOpacity={0.12}
                strokeWidth={2}
              />
              {points.map(([x, y], i) => (
                <circle key={i} className="grip" cx={x} cy={y} r={(i === 0 && canClose ? 7 : 4) * px} />
              ))}
            </g>
          )}

          {editable && selected && selected.type !== "pose" && (
            <>
              {selected.type !== "box" && <SelectionFrame rect={bounds(selected)} />}
              <Handles rect={bounds(selected)} px={px} attribute="data-handle" />
            </>
          )}
          {editable && selected?.type === "polygon" &&
            selected.points.map(([x, y], i) => (
              <g key={i}>
                <circle className="grip" cx={x} cy={y} r={4.5 * px} />
                <circle data-vertex={i} cx={x} cy={y} r={8 * px} fill="transparent" style={{ cursor: "pointer" }} />
              </g>
            ))}
        </g>
      </svg>

      <div
        ref={paintLayer}
        className="paint-layer"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
      />
      {brushing && (
        <div
          ref={cursorRing}
          className={`brush-ring ${tool === "erase" ? "erasing" : ""}`}
          style={{ width: p.brushSize * 2 * view.scale, height: p.brushSize * 2 * view.scale }}
        />
      )}

      <div className="tags">
        {shapes.map((s) => {
          const b = bounds(s);
          const at = place([b.x, b.y]);
          return (
            <span key={s.id} style={{ transform: `translate(${at.x}px, ${at.y}px) translateY(calc(-100% - 5px))`, borderColor: color(s) }}>
              {p.classes.find((c) => c.id === s.classId)?.name}
              {s.confidence !== undefined && <em className="num"> {Math.round(s.confidence * 100)}%</em>}
            </span>
          );
        })}
        {shownRegion && (
          <span
            className="region-tag"
            style={{ transform: `translate(${place([shownRegion.x, shownRegion.y]).x}px, ${place([shownRegion.x, shownRegion.y]).y}px)` }}
          >
            ROI
          </span>
        )}
        {p.jointNames &&
          shapes.map((s) =>
            s.type === "pose" && s.id === selectedId // one person at a time, or the names overlap
              ? s.keypoints.map(([x, y, v], i) => {
                  if (!v) return null;
                  const at = place([x, y]);
                  // Names go on the outer side of the body.
                  const left = x < s.x + s.w / 2;
                  return (
                    <span
                      key={s.id + i}
                      className="joint-name"
                      style={{
                        background: KEYPOINT_COLORS[i],
                        transform: `translate(${at.x + (left ? -9 : 9)}px, ${at.y}px) translate(${left ? "-100%" : "0"}, -50%)`,
                      }}
                    >
                      {KEYPOINT_NAMES[i]}
                    </span>
                  );
                })
              : null,
          )}
      </div>

      {p.overlay({ place, toImage })}

      <div className="zoom">
        <button className="icon-btn" aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoom(0.8)}>
          <Minus />
        </button>
        <span className="num">{Math.round((view.scale / fitScale) * 100)}%</span>
        <button className="icon-btn" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(1.25)}>
          <Plus />
        </button>
        <button className="fit" title="Fit to screen (F)" onClick={fit}>
          Fit
        </button>
      </div>
    </div>
  );
}

const SelectionFrame = ({ rect }: { rect: Rect }) => (
  <rect className="selection-frame" x={rect.x} y={rect.y} width={rect.w} height={rect.h} />
);

function Handles({ rect, px, attribute }: { rect: Rect; px: number; attribute: "data-handle" | "data-region-handle" }) {
  return handlePoints(rect).map(([h, x, y]) => (
    <g key={h}>
      <rect className="grip" x={x - 4 * px} y={y - 4 * px} width={8 * px} height={8 * px} />
      <rect
        {...{ [attribute]: h }}
        x={x - 8 * px}
        y={y - 8 * px}
        width={16 * px}
        height={16 * px}
        fill="transparent"
        style={{ cursor: CURSORS[h] }}
      />
    </g>
  ));
}

function PoseLines({ pose, selected, px, editable }: { pose: PoseShape; selected: boolean; px: number; editable: boolean }) {
  const k = pose.keypoints;
  return (
    <>
      <g pointerEvents="none">
        {SKELETON.map(([a, b]) =>
          k[a][2] && k[b][2] ? (
            <line
              key={`${a}-${b}`}
              className="bone"
              x1={k[a][0]}
              y1={k[a][1]}
              x2={k[b][0]}
              y2={k[b][1]}
              stroke={KEYPOINT_COLORS[a]}
              strokeDasharray={k[a][2] === 1 || k[b][2] === 1 ? "5 5" : undefined}
            />
          ) : null,
        )}
      </g>
      {k.map(([x, y, v], i) =>
        // Joints that were not found are offered on the selected person only.
        v || selected ? (
          <circle
            key={i}
            className="joint"
            data-joint={editable ? i : undefined}
            data-owner={pose.id}
            cx={x}
            cy={y}
            r={(selected ? 6.5 : 5) * px}
            fill={v === 2 ? KEYPOINT_COLORS[i] : v === 1 ? "#fff" : "#9a9a9a"}
            stroke={v === 1 ? KEYPOINT_COLORS[i] : "#fff"}
            style={{ cursor: editable ? "pointer" : undefined }}
          >
            <title>{KEYPOINT_NAMES[i]}</title>
          </circle>
        ) : null,
      )}
    </>
  );
}
