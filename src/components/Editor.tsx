import { Film, ImageUp, X } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { PALETTE, useProject } from "../hooks/useProject";
import { yoloLine } from "../lib/dataset";
import { getFile } from "../lib/db";
import { DETECTORS, detectObjects, detectPoses } from "../lib/detect";
import { clamp, clipToRegion, intersect } from "../lib/geometry";
import { ACCEPT } from "../lib/importImage";
import { renderAnnotated } from "../lib/renderImage";
import { saveFile } from "../lib/saveZip";
import { analyseImage, segmentAt } from "../lib/segment";
import { isVideo, VIDEO_ACCEPT } from "../lib/video";
import type { ImageRecord, NewShape, Point, PoseShape, Rect, Shape, Tool } from "../types";
import { AnnotationPopup } from "./AnnotationPopup";
import { BRUSH, BrushPanel } from "./BrushPanel";
import { Canvas } from "./Canvas";
import { CommentPins } from "./CommentPins";
import { ExportDialog } from "./ExportDialog";
import { Header } from "./Header";
import { type DetectSettings, LeftPanel } from "./LeftPanel";
import { Confirm, type ConfirmRequest } from "./Modal";
import { PosePanel } from "./PosePanel";
import { ToolRail } from "./ToolRail";
import { VideoDialog } from "./VideoDialog";

const TOOL_KEYS: Record<string, Tool> = {
  v: "select", r: "roi", b: "box", p: "polygon", s: "segment", e: "erase", m: "paint", c: "comment",
};
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function Editor({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const store = useProject(projectId);
  const { project, images } = store;
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [typedLabel, setLabel] = useState<string | null>(null);
  const [tool, setToolState] = useState<Tool>("box");
  const [visible, setVisible] = useState(true);
  const [drawnRegion, setRegion] = useState<Rect | null>(null);
  const [brushSize, setBrushSize] = useState(20);
  const [jointNames, setJointNames] = useState(true);
  const [commentId, setCommentId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState<Point | null>(null);
  const [settings, setSettings] = useState<DetectSettings>({ model: DETECTORS[0].id, confidence: 0.35 });
  const [busy, setBusy] = useState<"objects" | "pose" | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [segmenting, setSegmenting] = useState<"analysing" | "ready" | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [videos, setVideos] = useState<File[]>([]);
  const [dropping, setDropping] = useState(false);
  const [file, setFile] = useState<{ id: string; url: string } | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  const index = Math.max(0, images.findIndex((i) => i.id === currentId));
  const current: ImageRecord | null = images[index] ?? null;
  const classes = project?.classes ?? [];
  const label = typedLabel ?? classes[0]?.name ?? "Object";
  const labelColor =
    classes.find((c) => c.name.toLowerCase() === label.trim().toLowerCase())?.color ??
    PALETTE[classes.length % PALETTE.length];
  const selected = current?.shapes.find((s) => s.id === selectedId) ?? null;
  const region = drawnRegion && current && intersect(drawnRegion, { x: 0, y: 0, w: current.width, h: current.height });
  const brushing = tool === "erase" || tool === "paint";

  const currentRef = useRef(current?.id);
  currentRef.current = current?.id;

  const setTool = (next: Tool) => {
    setToolState(next);
    setCommentDraft(null);
    setCommentId(null);
  };
  const select = (id: string | null) => {
    setSelectedId(id);
    setFreshId(null);
    const shape = current?.shapes.find((s) => s.id === id);
    const cls = classes.find((c) => c.id === shape?.classId);
    if (cls) setLabel(cls.name);
  };
  const open = (id: string | undefined) => {
    if (!id || id === current?.id) return;
    setCurrentId(id);
    setSelectedId(null);
    setCommentId(null);
    setCommentDraft(null);
    setStatus(null);
  };

  // ---- the picture on screen ----
  const openId = current?.id;
  const { showError } = store;
  useEffect(() => {
    if (!openId) return;
    let live = true;
    let url: string | null = null;
    getFile(openId)
      .then((blob) => {
        if (!live) return;
        if (!blob) throw new Error("missing");
        url = URL.createObjectURL(blob);
        setFile({ id: openId, url });
      })
      .catch(() => live && showError("This picture could not be read from storage."));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [openId, showError]);

  // ---- changing annotations ----
  const change = (shapes: Shape[]) => current && store.setShapes(current.id, shapes);
  const create = (shape: NewShape) => {
    if (!current) return;
    const cls = store.ensureClass(label);
    const made = { ...shape, id: crypto.randomUUID(), classId: cls.id } as Shape;
    store.addShapes(current.id, [made]);
    setLabel(cls.name);
    setSelectedId(made.id);
    setFreshId(made.id);
  };
  const remove = (id: string) => {
    if (!current) return;
    change(current.shapes.filter((s) => s.id !== id));
    if (id === selectedId) setSelectedId(null);
  };
  const patch = (id: string, values: Partial<Shape>) =>
    change((current?.shapes ?? []).map((s) => (s.id === id ? ({ ...s, ...values } as Shape) : s)));
  /** Sets the class of an annotation, creating the class when it is new. */
  const relabel = (shape: Shape, name: string) => {
    const cls = store.ensureClass(name);
    setLabel(cls.name);
    if (cls.id !== shape.classId) patch(shape.id, { classId: cls.id });
  };
  const clearAll = () => {
    if (!current?.shapes.length) return;
    change([]);
    setSelectedId(null);
  };
  const undo = () => current && store.undo(current.id);
  const redo = () => current && store.redo(current.id);

  // ---- AI ----
  const detect = async (kind: "objects" | "pose") => {
    if (!current || busy) return;
    const { id } = current;
    const known = current.shapes;
    setBusy(kind);
    setStatus(null);
    const report = (ok: boolean, text: string) => currentRef.current === id && setStatus({ ok, text });
    try {
      const blob = await getFile(id);
      if (!blob) throw new Error("This picture could not be read from storage.");
      const bitmap = await createImageBitmap(blob);
      const base = { source: "ai" as const };
      let found: Shape[];
      try {
        found =
          kind === "objects"
            ? (await detectObjects(bitmap, settings.model, settings.confidence)).map((d) => ({
                ...base, ...d.box, type: "box", id: crypto.randomUUID(), classId: d.label, confidence: d.confidence,
              }))
            : (await detectPoses(bitmap)).map((d) => ({
                ...base, ...d.box, type: "pose", id: crypto.randomUUID(), classId: "person", confidence: d.confidence,
                keypoints: d.keypoints,
              }));
      } finally {
        bitmap.close();
      }
      // Running it twice should not stack the same boxes on top of each other.
      const same = (a: Shape, b: Shape) =>
        a.type !== "polygon" && a.type !== "mask" && a.type === b.type &&
        Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 4;
      found = clipToRegion(found, region).filter((s) => !known.some((k) => same(k, s)));
      // classId holds the model's label until here; only kept results create classes.
      found = found.map((s) => ({ ...s, classId: store.ensureClass(s.classId).id }));
      store.addShapes(id, found);
      const noun = kind === "objects" ? ["object", "objects"] : ["person", "people"];
      report(
        true,
        found.length
          ? `Found ${found.length} ${noun[found.length === 1 ? 0 : 1]}.`
          : `No new ${noun[1]} found${region ? " in the region" : ""}.${kind === "objects" ? " Try a lower minimum confidence." : ""}`,
      );
      if (kind === "pose" && found.length && currentRef.current === id) {
        setToolState("select");
        setSelectedId(found[0].id);
        setFreshId(null);
      }
    } catch (err) {
      report(false, `Detection failed. ${message(err)}`);
    } finally {
      setBusy(null);
    }
  };

  // Segment prepares an image once it has been on screen for a moment.
  useEffect(() => {
    if (tool !== "segment" || !openId) return setSegmenting(null);
    let live = true;
    let hide: ReturnType<typeof setTimeout>;
    const wait = setTimeout(() => {
      setSegmenting("analysing");
      analyseImage(openId).then(
        () => {
          if (!live) return;
          setSegmenting("ready");
          hide = setTimeout(() => setSegmenting(null), 2200);
        },
        (err) => {
          if (!live) return;
          setSegmenting(null);
          setStatus({ ok: false, text: message(err) });
        },
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(wait);
      clearTimeout(hide);
    };
  }, [tool, openId]);

  const segment = async (at: Point) => {
    if (!current) return;
    const { id } = current;
    setStatus(null);
    try {
      const rings = await segmentAt(id, at, region);
      if (!rings.length) {
        if (currentRef.current === id) setStatus({ ok: false, text: "Nothing to segment there. Click on the object itself." });
        return;
      }
      const cls = store.ensureClass(label);
      const mask: Shape = { id: crypto.randomUUID(), classId: cls.id, type: "mask", rings };
      store.addShapes(id, [mask]);
      if (currentRef.current === id) {
        setSelectedId(mask.id);
        setFreshId(null);
      }
    } catch (err) {
      setStatus({ ok: false, text: message(err) });
    }
  };

  // ---- files ----
  const addFiles = (files: File[]) => {
    const clips = files.filter(isVideo);
    if (clips.length) setVideos((v) => [...v, ...clips]);
    const pictures = files.filter((f) => !isVideo(f));
    if (pictures.length) void store.addFiles(pictures);
  };
  const stem = current?.name.replace(/\.[^.]+$/, "") ?? "image";
  const attempt = (work: () => Promise<unknown>) =>
    void work().catch((err) => store.showError(`The file was not saved. ${message(err)}`));
  const download = (annotated: boolean) =>
    attempt(async () => {
      const blob = current && (await getFile(current.id));
      if (!current || !blob) throw new Error("This picture could not be read from storage.");
      if (annotated) await saveFile(`${stem}_annotated.png`, await renderAnnotated(current, blob, classes));
      else await saveFile(`${stem}.${blob.type.split("/")[1]?.replace("jpeg", "jpg") || "jpg"}`, blob);
    });
  const exportOne = (format: "json" | "yolo") =>
    attempt(async () => {
      if (!current) return;
      if (format === "yolo") {
        const place = new Map(classes.map((c, i) => [c.id, i]));
        const lines = current.shapes.map((s) => `${yoloLine(s, place.get(s.classId) ?? 0, current, "yolo")}\n`);
        return saveFile(`${stem}.txt`, lines.join(""));
      }
      const { name, width, height, tags, comments, shapes } = current;
      const annotations = shapes.map(({ id: _, classId, ...s }) => ({
        label: classes.find((c) => c.id === classId)?.name,
        ...s,
      }));
      return saveFile(`${stem}.json`, JSON.stringify({ image: name, width, height, tags, annotations, comments }, null, 2));
    });

  // ---- keyboard ----
  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof Element && e.target.closest("input, select, textarea, dialog")) return;
    if (document.querySelector("dialog[open]")) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key !== "z" && key !== "y") return;
      e.preventDefault();
      if (key === "y" || e.shiftKey) redo();
      else undo();
      return;
    }
    if (e.altKey || !current) return;
    if (brushing && key === "a") setTool("paint");
    else if (brushing && key === "[") setBrushSize((n) => clamp(n - 2, BRUSH.min, BRUSH.max));
    else if (brushing && key === "]") setBrushSize((n) => clamp(n + 2, BRUSH.min, BRUSH.max));
    else if (TOOL_KEYS[key]) setTool(TOOL_KEYS[key]);
    else if (key === "arrowleft") open(images[index - 1]?.id);
    else if (key === "arrowright") open(images[index + 1]?.id);
    else if (key === "delete" || key === "backspace") {
      if (selectedId) remove(selectedId);
      else if (tool === "roi") setRegion(null);
      else return;
    } else if (key === "escape") {
      if (commentDraft || commentId) {
        setCommentDraft(null);
        setCommentId(null);
      } else if (selectedId) setSelectedId(null);
      else if (brushing) setTool("select");
      else return;
    } else if (/^[1-9]$/.test(key) && classes[Number(key) - 1]) {
      const { name } = classes[Number(key) - 1];
      if (selected) relabel(selected, name);
      else setLabel(name);
    } else return;
    e.preventDefault();
  };
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  if (!project) {
    return (
      <main className="home">
        {store.error && (
          <div className="empty" role="alert">
            <h2>{store.error}</h2>
            <button className="btn" onClick={onClose}>
              Back to projects
            </button>
          </div>
        )}
      </main>
    );
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    addFiles([...e.dataTransfer.files]);
  };
  const poses = current?.shapes.filter((s): s is PoseShape => s.type === "pose") ?? [];

  return (
    <div
      className="editor"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={onDrop}
    >
      <input ref={imageInput} type="file" hidden multiple accept={ACCEPT} aria-label="Images" onChange={(e) => {
        addFiles([...(e.target.files ?? [])]);
        e.target.value = "";
      }} />
      <input ref={videoInput} type="file" hidden multiple accept={VIDEO_ACCEPT} aria-label="Videos" onChange={(e) => {
        addFiles([...(e.target.files ?? [])]);
        e.target.value = "";
      }} />

      <Header
        project={project}
        images={images}
        index={index}
        visible={visible}
        importing={store.importing}
        onBack={onClose}
        onOpen={open}
        onRemove={(img) =>
          setConfirm({
            title: `Remove “${img.name}”?`,
            text: "The image and its annotations are removed from this project. Your original file is not touched. This can't be undone.",
            action: "Remove image",
            run: () => {
              if (img.id === current?.id) open((images[index + 1] ?? images[index - 1])?.id);
              store.removeImage(img.id);
            },
          })
        }
        onToggleVisible={() => setVisible(!visible)}
        onUploadImages={() => imageInput.current?.click()}
        onUploadVideo={() => videoInput.current?.click()}
        onDownload={download}
        onExport={exportOne}
        onNext={() => setExporting(true)}
      />

      <div className="workspace">
        <LeftPanel
          image={current}
          classes={classes}
          label={label}
          selected={selected}
          tool={tool}
          undoCount={current ? store.undoCount(current.id) : 0}
          redoCount={current ? store.redoCount(current.id) : 0}
          busy={busy}
          status={status}
          segmenting={segmenting === "analysing" ? "Analyzing image for Segment…" : null}
          settings={settings}
          activeComment={commentId}
          onLabel={setLabel}
          onTool={setTool}
          onDeleteClass={(cls) => {
            const uses = images.reduce((n, i) => n + i.shapes.filter((s) => s.classId === cls.id).length, 0);
            const run = () => {
              store.removeClass(cls.id);
              if (cls.name === label) setLabel(null);
            };
            if (!uses) return run();
            setConfirm({
              title: `Delete “${cls.name}”?`,
              text: `Its ${uses} ${uses === 1 ? "annotation" : "annotations"} on other images will be deleted too. This can't be undone.`,
              action: "Delete class",
              run,
            });
          }}
          onSelect={(id) => {
            setTool("select");
            select(id);
          }}
          onDelete={remove}
          onFlags={patch}
          onDetect={() => void detect("objects")}
          onPose={() => void detect("pose")}
          onSettings={setSettings}
          onTags={(tags) => current && store.updateImage(current.id, { tags })}
          onComment={(c) => {
            setTool("comment");
            setCommentId(c.id);
          }}
          onUndo={undo}
          onRedo={redo}
          onClear={clearAll}
          onExport={exportOne}
        />

        <main className="stage">
          {store.error && (
            <div className="notice" role="alert">
              {store.error}
              <button className="icon-btn" aria-label="Dismiss" onClick={store.dismissError}>
                <X />
              </button>
            </div>
          )}
          {current ? (
            <>
              <Canvas
                key={current.id}
                image={current}
                url={file?.id === current.id ? file.url : null}
                classes={classes}
                visible={visible}
                tool={tool}
                color={labelColor}
                selectedId={selectedId}
                region={region}
                brushSize={brushSize}
                jointNames={jointNames}
                onSelect={select}
                onChange={change}
                onCreate={create}
                onDelete={remove}
                onRegion={setRegion}
                onSegment={(at) => void segment(at)}
                onComment={(at) => {
                  setCommentId(null);
                  setCommentDraft(at);
                }}
                overlay={(view) => (
                  <CommentPins
                    comments={current.comments}
                    active={tool === "comment"}
                    openId={commentId}
                    draft={commentDraft}
                    onOpen={setCommentId}
                    onDraft={setCommentDraft}
                    onChange={(comments) => store.updateImage(current.id, { comments })}
                    {...view}
                  />
                )}
              />
              <span className="size-badge num">
                {current.width} × {current.height}
              </span>
              {segmenting && (
                <p className="toast" role="status">
                  {segmenting === "analysing" && <i className="spinner" />}
                  {segmenting === "analysing" ? "Analyzing image for Segment" : "Image ready for Segment"}
                </p>
              )}
              {brushing && (
                <BrushPanel
                  erasing={tool === "erase"}
                  size={brushSize}
                  editing={!!selected}
                  onErasing={(on) => setTool(on ? "erase" : "paint")}
                  onSize={setBrushSize}
                  onDone={() => {
                    setTool("select");
                    setSelectedId(null);
                  }}
                />
              )}
              {selected && !brushing && tool !== "comment" && (
                <AnnotationPopup
                  key={selected.id}
                  shape={selected}
                  classes={classes}
                  fresh={selected.id === freshId}
                  onSave={(name) => {
                    relabel(selected, name);
                    setSelectedId(null);
                  }}
                  onDelete={() => remove(selected.id)}
                  onClose={() => setSelectedId(null)}
                  onClass={(id, values) => {
                    if (values.name && classes.find((c) => c.id === id)?.name === label) setLabel(values.name);
                    store.updateClass(id, values);
                  }}
                />
              )}
            </>
          ) : (
            <div className="upload-box">
              <span className="upload-icon">
                <ImageUp />
              </span>
              <h2>Upload images or a video to annotate</h2>
              <p className="muted">Drop files here, or choose them. JPG, PNG, WebP, BMP, MP4, MOV, MKV and WebM.</p>
              <div className="pair">
                <button className="btn primary" disabled={!!store.importing} onClick={() => imageInput.current?.click()}>
                  <ImageUp /> Upload Image
                </button>
                <button className="btn" disabled={!!store.importing} onClick={() => videoInput.current?.click()}>
                  <Film /> Upload Video
                </button>
              </div>
            </div>
          )}
          {dropping && <div className="drop">Drop images or videos to add them</div>}
        </main>

        <PosePanel
          poses={poses}
          selectedId={selectedId}
          names={jointNames}
          onNames={setJointNames}
          onSelect={(id) => {
            setTool("select");
            select(id);
          }}
        />
        <ToolRail
          tool={tool}
          enabled={!!current}
          posing={busy === "pose"}
          poseSelected={selected?.type === "pose"}
          canUndo={!!current && store.undoCount(current.id) > 0}
          canRedo={!!current && store.redoCount(current.id) > 0}
          hasShapes={!!current?.shapes.length}
          onTool={setTool}
          onPose={() => void detect("pose")}
          onUndo={undo}
          onRedo={redo}
          onClear={clearAll}
        />
      </div>

      {videos[0] && (
        <VideoDialog
          key={`${videos.length}-${videos[0].name}`}
          file={videos[0]}
          onExtract={(...args) => store.addVideo(videos[0], ...args)}
          onDone={(first) => {
            setVideos((v) => v.slice(1));
            if (first) open(first);
          }}
        />
      )}
      {exporting && <ExportDialog project={project} images={images} onClose={() => setExporting(false)} />}
      {confirm && <Confirm request={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}
