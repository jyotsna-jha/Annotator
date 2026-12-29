import { describe, expect, it } from "vitest";
import type { ImageRecord, LabelClass, Shape } from "../types";
import { assignSplits, planDataset, splitCounts, uniqueNames } from "./dataset";
import { area, clipToRegion, moveShape, outlines, resizeShape } from "./geometry";
import { jpegOrientation } from "./importImage";
import { bridgeRings, ringArea, traceRings } from "./mask";

const classes: LabelClass[] = [
  { id: "c", name: "car", color: "" },
  { id: "p", name: 'a "b" & <c>', color: "" },
];
const box: Shape = { id: "1", classId: "c", type: "box", x: 10, y: 20, w: 30, h: 40 };
const tri: Shape = { id: "2", classId: "p", type: "polygon", points: [[0, 0], [100, 0], [0, 50]] };
const image = (id: string, name: string, shapes: Shape[] = []): ImageRecord => ({
  id, name, shapes, projectId: "x", width: 100, height: 200, bytes: 1, thumb: "", addedAt: 0, tags: [], comments: [],
});
const all = { train: 100, val: 0, test: 0 };
const text = (files: ReturnType<typeof planDataset>, path: string) => files.find((f) => f.path === path)?.text;

describe("split", () => {
  it("always adds up and keeps 0% empty", () => {
    for (let n = 0; n < 60; n++) {
      const c = splitCounts(n, { train: 70, val: 20, test: 10 });
      expect(c.train + c.val + c.test).toBe(n);
      expect(splitCounts(n, { train: 67, val: 33, test: 0 }).test).toBe(0);
    }
    expect(splitCounts(10, { train: 70, val: 20, test: 10 })).toEqual({ train: 7, val: 2, test: 1 });
  });
  it("is the same every time", () => {
    const imgs = Array.from({ length: 30 }, (_, i) => image(`${i}`, `${i}.jpg`));
    const r = { train: 50, val: 30, test: 20 };
    expect(assignSplits(imgs, r)).toEqual(assignSplits(imgs, r));
  });
});

describe("names", () => {
  it("never lets two images share a label file", () => {
    const n = uniqueNames([image("1", "a.jpg"), image("2", "A.png"), image("3", "a_2.jpg"), image("4", "my pic?.JPEG")]);
    const stems = [...n.values()].map((v) => v.stem.toLowerCase());
    expect(new Set(stems).size).toBe(4);
    expect(n.get("4")!.file).toBe("my_pic_.jpg");
  });
});

describe("formats", () => {
  const img = image("i", "a.jpg", [box, tri]);
  it("yolo", () => {
    const f = planDataset("yolo", classes, [img], all);
    expect(text(f, "labels/train/a.txt")).toBe("0 0.25 0.2 0.3 0.2\n1 0.5 0.125 1 0.25\n");
    expect(text(f, "data.yaml")).toContain("val: images/train");
    expect(text(f, "data.yaml")).toContain('1: "a \\"b\\" & <c>"');
  });
  it("yolo segmentation", () => {
    const f = planDataset("yolo-seg", classes, [img], all);
    expect(text(f, "labels/train/a.txt")).toBe("0 0.1 0.1 0.4 0.1 0.4 0.3 0.1 0.3\n1 0 0 1 0 0 0.25\n");
  });
  it("coco", () => {
    const j = JSON.parse(text(planDataset("coco", classes, [img], all), "annotations/instances_train.json")!);
    expect(j.annotations[0]).toMatchObject({ id: 1, image_id: 1, category_id: 1, bbox: [10, 20, 30, 40], area: 1200 });
    expect(j.annotations[1]).toMatchObject({ category_id: 2, area: 2500, segmentation: [[0, 0, 100, 0, 0, 50]] });
  });
  it("voc", () => {
    const x = text(planDataset("voc", classes, [img], all), "Annotations/a.xml")!;
    expect(x).toContain("<xmin>11</xmin><ymin>21</ymin><xmax>40</xmax><ymax>60</ymax>");
    expect(x).toContain("a &quot;b&quot; &amp; &lt;c&gt;");
  });
  it("csv", () => {
    const c = text(planDataset("csv", classes, [img], all), "annotations.csv")!.split("\n");
    expect(c[1]).toBe("images/train/a.jpg,train,100,200,car,10,20,40,60");
    expect(c[2]).toContain('"a ""b"" & <c>"');
  });
});

const whole = { x: 0, y: 0, w: 100, h: 200 };

describe("poses", () => {
  const keypoints = Array.from({ length: 17 }, (_, i): [number, number, 0 | 2] => [i, i * 2, i === 3 ? 0 : 2]);
  const pose: Shape = { id: "3", classId: "p", type: "pose", x: 0, y: 0, w: 50, h: 100, keypoints };
  const img = image("i", "a.jpg", [box, pose]);
  it("exports YOLO pose with people only", () => {
    const f = planDataset("yolo-pose", classes, [img], all);
    const lines = text(f, "labels/train/a.txt")!.trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(lines[0].split(" ")).toHaveLength(5 + 51);
    expect(lines[0].split(" ").slice(5 + 9, 5 + 12)).toEqual(["0", "0", "0"]);
    expect(text(f, "data.yaml")).toContain("kpt_shape: [17, 3]");
  });
  it("exports COCO keypoints", () => {
    const j = JSON.parse(text(planDataset("coco", classes, [img], all), "annotations/instances_train.json")!);
    expect(j.annotations[1].num_keypoints).toBe(16);
    expect(j.annotations[1].keypoints).toHaveLength(51);
    expect(j.categories[1].keypoints[5]).toBe("left_shoulder");
    expect(j.categories[0].keypoints).toBeUndefined();
  });
});

describe("masks", () => {
  const grid = (rows: string[]) => traceRings((x, y) => rows[y][x] === "#", rows[0].length, rows.length, 0.1, 0);
  it("traces a square with a hole", () => {
    const rings = grid(["#####", "#...#", "#...#", "#####"]);
    expect(rings).toHaveLength(2);
    expect(rings.map(ringArea).sort((a, b) => a - b)).toEqual([-6, 20]);
    const mask: Shape = { id: "m", classId: "c", type: "mask", rings };
    expect(area(mask)).toBe(14);
    expect(outlines(mask)).toHaveLength(1);
    expect(Math.abs(ringArea(bridgeRings(rings)))).toBe(14);
  });
  it("keeps areas that only touch at a corner apart", () => {
    const rings = grid(["##..", "##..", "..##", "..##"]);
    expect(rings.map(ringArea)).toEqual([4, 4]);
  });
  it("keeps every pixel of a random blob", () => {
    const rows = ["..##..#", ".####.#", "##.####", ".##.##.", "..###.."];
    const filled = rows.join("").split("#").length - 1;
    expect(grid(rows).reduce((s, r) => s + ringArea(r), 0)).toBe(filled);
  });
});

describe("geometry", () => {
  it("limits AI results to the region", () => {
    const region = { x: 20, y: 0, w: 50, h: 200 };
    expect(clipToRegion([box], region)).toMatchObject([{ x: 20, w: 20 }]);
    expect(clipToRegion([box], { x: 60, y: 0, w: 40, h: 200 })).toEqual([]);
  });
  it("keeps moved shapes inside the image", () => {
    expect(moveShape(box, 999, -999, whole)).toMatchObject({ x: 70, y: 0, w: 30, h: 40 });
    expect(moveShape(tri, 5, 999, whole)).toMatchObject({ points: [[0, 150], [100, 150], [0, 200]] });
  });
  it("flips a box dragged past its opposite edge", () => {
    expect(resizeShape(box, "e", [5, 0])).toMatchObject({ x: 5, w: 5, y: 20, h: 40 });
  });
});

it("reads JPEG rotation", () => {
  const exif = [0xff, 0xd8, 0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0,
    1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
  expect(jpegOrientation(new Uint8Array(exif).buffer)).toBe(6);
  expect(jpegOrientation(new Uint8Array([1, 2, 3, 4, 5]).buffer)).toBe(1);
});
