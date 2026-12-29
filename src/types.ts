export type Point = [number, number];
/** x, y and visibility (COCO): 0 = not found, 1 = hidden, 2 = visible. */
export type Keypoint = [number, number, 0 | 1 | 2];

interface ShapeBase {
  id: string;
  classId: string;
  source?: "ai";
  confidence?: number;
  occluded?: boolean;
  truncated?: boolean;
  difficult?: boolean;
}

export interface BoxShape extends ShapeBase {
  type: "box";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PolygonShape extends ShapeBase {
  type: "polygon";
  points: Point[];
}

/** A painted or AI-segmented area. Outer outlines run clockwise, holes the other way. */
export interface MaskShape extends ShapeBase {
  type: "mask";
  rings: Point[][];
}

/** A person: a box with the 17 COCO body keypoints. */
export interface PoseShape extends ShapeBase {
  type: "pose";
  x: number;
  y: number;
  w: number;
  h: number;
  keypoints: Keypoint[];
}

/** All coordinates are in image pixels, from the top-left corner. */
export type Shape = BoxShape | PolygonShape | MaskShape | PoseShape;

/** A shape that has no id or class yet. */
export type NewShape = Shape extends infer S ? (S extends Shape ? Omit<S, "id" | "classId"> : never) : never;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelClass {
  id: string;
  name: string;
  color: string;
}

export interface Project {
  id: string;
  name: string;
  classes: LabelClass[];
  createdAt: number;
}

export interface Comment {
  id: string;
  x: number;
  y: number;
  text: string;
  resolved: boolean;
  createdAt: number;
}

/** Image details. The picture itself is stored separately (see lib/db.ts). */
export interface ImageRecord {
  id: string;
  projectId: string;
  name: string;
  width: number;
  height: number;
  bytes: number;
  thumb: string;
  addedAt: number;
  shapes: Shape[];
  tags: string[];
  comments: Comment[];
  /** Seconds into the video, for extracted frames. */
  time?: number;
}

export type Tool = "select" | "roi" | "box" | "polygon" | "segment" | "erase" | "paint" | "comment";
