import type { ImageRecord, LabelClass, Shape } from "../types";
import { area, bounds, clamp, outline, outlines, round1 } from "./geometry";
import { FLIP_INDEX, KEYPOINT_NAMES, SKELETON } from "./pose";

export type Format = "yolo" | "yolo-seg" | "yolo-pose" | "coco" | "voc" | "csv";
export type Split = "train" | "val" | "test";
export const SPLITS: Split[] = ["train", "val", "test"];
export type Ratios = Record<Split, number>;

export const FORMATS: { id: Format; name: string; hint: string }[] = [
  { id: "yolo", name: "YOLO", hint: "Boxes, one .txt per image" },
  { id: "yolo-seg", name: "YOLO segmentation", hint: "Outlines, one .txt per image" },
  { id: "yolo-pose", name: "YOLO pose", hint: "People with 17 keypoints" },
  { id: "coco", name: "COCO", hint: "Boxes, outlines and poses, JSON" },
  { id: "voc", name: "Pascal VOC", hint: "Boxes, one .xml per image" },
  { id: "csv", name: "CSV", hint: "Boxes, one table" },
];

export interface DatasetFile {
  path: string;
  /** Text content, or the id of the stored image to copy in. */
  text?: string;
  imageId?: string;
}

/** Whole-image counts that add up to n; a 0% split always stays empty. */
export function splitCounts(n: number, ratios: Ratios): Ratios {
  const parts = SPLITS.map((split) => {
    const exact = (n * ratios[split]) / 100;
    return { split, count: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = n - parts.reduce((s, p) => s + p.count, 0);
  const order = parts.filter((p) => ratios[p.split] > 0).sort((a, b) => b.rest - a.rest);
  for (let i = 0; left > 0 && order.length; i++, left--) order[i % order.length].count++;
  return Object.fromEntries(parts.map((p) => [p.split, p.count])) as Ratios;
}

/** Shuffles with a fixed seed, so exporting twice gives the same split. */
export function assignSplits(images: ImageRecord[], ratios: Ratios): Map<string, Split> {
  let seed = 42;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ids = images.map((i) => i.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  const counts = splitCounts(ids.length, ratios);
  return new Map(
    ids.map((id, i) => [id, i < counts.train ? "train" : i < counts.train + counts.val ? "val" : "test"]),
  );
}

const EXT: Record<string, string> = { jpeg: "jpg" };

/** Safe, unique names. a.jpg and a.png would both need a.txt, so stems must differ. */
export function uniqueNames(images: ImageRecord[]): Map<string, { stem: string; file: string }> {
  const used = new Set<string>();
  return new Map(
    images.map((img) => {
      const dot = img.name.lastIndexOf(".");
      const rawExt = (dot > 0 ? img.name.slice(dot + 1) : "jpg").toLowerCase();
      const base = (dot > 0 ? img.name.slice(0, dot) : img.name).replace(/[^\p{L}\p{N}._-]+/gu, "_") || "image";
      let stem = base;
      for (let i = 2; used.has(stem.toLowerCase()); i++) stem = `${base}_${i}`;
      used.add(stem.toLowerCase());
      return [img.id, { stem, file: `${stem}.${EXT[rawExt] ?? rawExt}` }];
    }),
  );
}

const unit = (v: number, size: number) => String(Number(clamp(v / size, 0, 1).toFixed(6)));

type YoloFormat = "yolo" | "yolo-seg" | "yolo-pose";

export function yoloLine(s: Shape, classIndex: number, img: { width: number; height: number }, format: YoloFormat) {
  if (format === "yolo-seg") {
    const pts = outline(s).map(([x, y]) => `${unit(x, img.width)} ${unit(y, img.height)}`);
    return `${classIndex} ${pts.join(" ")}`;
  }
  const b = bounds(s);
  const parts: (string | number)[] = [
    classIndex,
    unit(b.x + b.w / 2, img.width),
    unit(b.y + b.h / 2, img.height),
    unit(b.w, img.width),
    unit(b.h, img.height),
    ...(format === "yolo-pose" && s.type === "pose"
      ? s.keypoints.flatMap(([x, y, v]): (string | number)[] => (v ? [unit(x, img.width), unit(y, img.height), v] : [0, 0, 0]))
      : []),
  ];
  return parts.join(" ");
}

const xml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const csv = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);

/** Lists every file of the dataset. Pure: no disk access, so it is easy to test. */
export function planDataset(
  format: Format,
  classes: LabelClass[],
  images: ImageRecord[],
  ratios: Ratios,
): DatasetFile[] {
  const splits = assignSplits(images, ratios);
  const names = uniqueNames(images);
  const index = new Map(classes.map((c, i) => [c.id, i]));
  const items = images.map((img) => ({
    img,
    split: splits.get(img.id)!,
    ...names.get(img.id)!,
    shapes: img.shapes.filter((s) => index.has(s.classId)),
  }));
  const className = (s: Shape) => classes[index.get(s.classId)!].name;
  const files: DatasetFile[] = [];

  if (format === "voc") {
    for (const { img, stem, file, shapes } of items) {
      const objects = shapes.map((s) => {
        const b = bounds(s);
        // VOC pixels are whole numbers counted from 1.
        const xmin = clamp(Math.round(b.x) + 1, 1, img.width);
        const ymin = clamp(Math.round(b.y) + 1, 1, img.height);
        const xmax = clamp(Math.round(b.x + b.w), xmin, img.width);
        const ymax = clamp(Math.round(b.y + b.h), ymin, img.height);
        return `  <object>
    <name>${xml(className(s))}</name>
    <pose>Unspecified</pose>
    <truncated>${s.truncated ? 1 : 0}</truncated>
    <occluded>${s.occluded ? 1 : 0}</occluded>
    <difficult>${s.difficult ? 1 : 0}</difficult>
    <bndbox><xmin>${xmin}</xmin><ymin>${ymin}</ymin><xmax>${xmax}</xmax><ymax>${ymax}</ymax></bndbox>
  </object>\n`;
      });
      files.push({ path: `JPEGImages/${file}`, imageId: img.id });
      files.push({
        path: `Annotations/${stem}.xml`,
        text: `<annotation>
  <folder>JPEGImages</folder>
  <filename>${xml(file)}</filename>
  <size><width>${img.width}</width><height>${img.height}</height><depth>3</depth></size>
  <segmented>0</segmented>
${objects.join("")}</annotation>\n`,
      });
    }
    for (const split of SPLITS) {
      const stems = items.filter((i) => i.split === split).map((i) => `${i.stem}\n`);
      if (stems.length) files.push({ path: `ImageSets/Main/${split}.txt`, text: stems.join("") });
    }
    return files;
  }

  for (const { img, split, file } of items) files.push({ path: `images/${split}/${file}`, imageId: img.id });
  const present = SPLITS.filter((split) => items.some((i) => i.split === split));

  if (format === "yolo" || format === "yolo-seg" || format === "yolo-pose") {
    for (const { img, split, stem, shapes } of items) {
      const lines = shapes
        .filter((s) => format !== "yolo-pose" || s.type === "pose")
        .map((s) => `${yoloLine(s, index.get(s.classId)!, img, format)}\n`);
      files.push({ path: `labels/${split}/${stem}.txt`, text: lines.join("") });
    }
    // YOLO needs both train and val keys, so point a missing one at what exists.
    const dir = (split: Split) => `images/${present.includes(split) ? split : present[0]}`;
    files.push({
      path: "data.yaml",
      text: [
        `train: ${dir("train")}`,
        `val: ${dir("val")}`,
        ...(present.includes("test") ? ["test: images/test"] : []),
        "",
        ...(format === "yolo-pose" ? ["kpt_shape: [17, 3]", `flip_idx: [${FLIP_INDEX.join(", ")}]`] : []),
        `nc: ${classes.length}`,
        "names:",
        ...classes.map((c, i) => `  ${i}: ${JSON.stringify(c.name)}`),
        "",
      ].join("\n"),
    });
  } else if (format === "coco") {
    const posed = new Set(items.flatMap((i) => i.shapes.filter((s) => s.type === "pose").map((s) => s.classId)));
    for (const split of present) {
      const own = items.filter((i) => i.split === split);
      let id = 0;
      files.push({
        path: `annotations/instances_${split}.json`,
        text: JSON.stringify(
          {
            info: { description: "Exported from Annotator" },
            licenses: [],
            categories: classes.map((c, i) => ({
              id: i + 1,
              name: c.name,
              supercategory: "",
              ...(posed.has(c.id) && {
                keypoints: KEYPOINT_NAMES.map((n) => n.toLowerCase().replace(" ", "_")),
                skeleton: SKELETON.map(([a, b]) => [a + 1, b + 1]),
              }),
            })),
            images: own.map(({ img, file }, i) => ({
              id: i + 1,
              file_name: file,
              width: img.width,
              height: img.height,
            })),
            annotations: own.flatMap(({ shapes }, i) =>
              shapes.map((s) => {
                const b = bounds(s);
                return {
                  id: ++id,
                  image_id: i + 1,
                  category_id: index.get(s.classId)! + 1,
                  bbox: [b.x, b.y, b.w, b.h].map(round1),
                  area: round1(area(s)),
                  segmentation: outlines(s).map((ring) => ring.flat().map(round1)),
                  iscrowd: 0,
                  ...(s.type === "pose" && {
                    keypoints: s.keypoints.flatMap(([x, y, v]): (string | number)[] => (v ? [x, y, v] : [0, 0, 0])),
                    num_keypoints: s.keypoints.filter((k) => k[2]).length,
                  }),
                };
              }),
            ),
          },
          null,
          2,
        ),
      });
    }
  } else {
    const rows = items.flatMap(({ img, split, file, shapes }) =>
      shapes.map((s) => {
        const b = bounds(s);
        const box = [b.x, b.y, b.x + b.w, b.y + b.h].map(round1);
        return [csv(`images/${split}/${file}`), split, img.width, img.height, csv(className(s)), ...box].join(",");
      }),
    );
    files.push({
      path: "annotations.csv",
      text: ["image,split,width,height,class,xmin,ymin,xmax,ymax", ...rows, ""].join("\n"),
    });
  }
  return files;
}
