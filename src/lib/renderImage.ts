import type { ImageRecord, LabelClass, Shape } from "../types";
import { bounds } from "./geometry";
import { canvasBlob } from "./importImage";
import { newCanvas, shapePath } from "./mask";
import { KEYPOINT_COLORS, SKELETON } from "./pose";

function drawPose(ctx: CanvasRenderingContext2D, shape: Extract<Shape, { type: "pose" }>, unit: number) {
  ctx.lineWidth = unit * 4;
  ctx.lineCap = "round";
  for (const [a, b] of SKELETON) {
    const [p, q] = [shape.keypoints[a], shape.keypoints[b]];
    if (!p[2] || !q[2]) continue;
    ctx.strokeStyle = KEYPOINT_COLORS[a];
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(q[0], q[1]);
    ctx.stroke();
  }
  shape.keypoints.forEach(([x, y, v], i) => {
    if (!v) return;
    ctx.beginPath();
    ctx.arc(x, y, unit * 5, 0, Math.PI * 2);
    ctx.fillStyle = KEYPOINT_COLORS[i];
    ctx.fill();
    ctx.lineWidth = unit * 1.5;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
  });
}

/** The picture with its annotations drawn on, as a PNG. */
export async function renderAnnotated(image: ImageRecord, file: Blob, classes: LabelClass[]): Promise<Blob> {
  const { canvas, ctx } = newCanvas(image.width, image.height);
  const bitmap = await createImageBitmap(file);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  await document.fonts.load('600 14px "Instrument Sans Variable"');
  const unit = Math.max(1, Math.max(image.width, image.height) / 1100);
  ctx.font = `600 ${14 * unit}px "Instrument Sans Variable", sans-serif`;
  ctx.textBaseline = "middle";

  for (const shape of image.shapes) {
    const cls = classes.find((c) => c.id === shape.classId);
    const color = cls?.color ?? "#000";
    const path = shapePath(shape);
    ctx.fillStyle = color;
    ctx.globalAlpha = shape.type === "mask" ? 0.4 : shape.type === "pose" ? 0 : 0.12;
    ctx.fill(path, "evenodd");
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = unit * 2;
    ctx.stroke(path);
    if (shape.type === "pose") drawPose(ctx, shape, unit);

    const b = bounds(shape);
    const text = cls?.name ?? "";
    const h = 20 * unit;
    const w = ctx.measureText(text).width + 14 * unit;
    const y = b.y > h ? b.y - h : b.y;
    ctx.fillStyle = "#fff";
    ctx.fillRect(b.x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(b.x, y, 4 * unit, h);
    ctx.fillStyle = "#0a0a0a";
    ctx.fillText(text, b.x + 9 * unit, y + h / 2);
  }
  return canvasBlob(canvas, "image/png");
}
