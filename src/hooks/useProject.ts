import { useCallback, useEffect, useRef, useState } from "react";
import * as db from "../lib/db";
import { isSupported, readImage } from "../lib/importImage";
import { extractFrames } from "../lib/video";
import type { ImageRecord, LabelClass, Project, Shape } from "../types";

export const PALETTE = [
  "#ff3b30", "#0a7cff", "#22b14c", "#ff9500", "#a44cf0",
  "#00b3c4", "#ff2d92", "#8c6a00", "#5552e0", "#7dc400",
];

export const newClass = (name: string, taken: LabelClass[]): LabelClass => ({
  id: crypto.randomUUID(),
  name,
  color: PALETTE.find((c) => !taken.some((t) => t.color === c)) ?? PALETTE[taken.length % PALETTE.length],
});

export const hasClassNamed = (classes: LabelClass[], name: string, exceptId?: string) =>
  classes.some((c) => c.id !== exceptId && c.name.toLowerCase() === name.toLowerCase());

interface History {
  past: Shape[][];
  future: Shape[][];
}

/** One open project: its images, classes, undo history and autosave. */
export function useProject(projectId: string) {
  const [project, setProject] = useState<Project | null>(null);
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  // Always the newest values, so quick edits in a row never use stale data.
  const projectRef = useRef<Project | null>(null);
  const imagesRef = useRef<ImageRecord[]>([]);
  const history = useRef(new Map<string, History>());
  const busy = useRef(false);

  const applyProject = useCallback((p: Project) => {
    projectRef.current = p;
    setProject(p);
  }, []);
  const applyImages = useCallback((list: ImageRecord[]) => {
    imagesRef.current = list;
    setImages(list);
  }, []);

  useEffect(() => {
    let live = true;
    Promise.all([db.getProject(projectId), db.listImages(projectId)])
      .then(([p, list]) => {
        if (!live) return;
        if (!p) return setError("This project could not be found.");
        applyImages(list);
        applyProject(p);
      })
      .catch(() => live && setError("This project could not be opened."));
    return () => {
      live = false;
    };
  }, [projectId, applyProject, applyImages]);

  const persist = useCallback((work: Promise<unknown>) => {
    work.catch(() => setError("Your last change could not be saved. Check that this computer has free disk space."));
  }, []);

  /** Changes an image without an undo step (tags, comments; shapes go through setShapes). */
  const updateImage = useCallback(
    (imageId: string, patch: Partial<ImageRecord>) => {
      const record = imagesRef.current.find((i) => i.id === imageId);
      if (!record) return;
      const next = { ...record, ...patch };
      applyImages(imagesRef.current.map((i) => (i.id === imageId ? next : i)));
      persist(db.saveImages([next]));
    },
    [applyImages, persist],
  );

  const setShapes = useCallback(
    (imageId: string, shapes: Shape[]) => {
      const record = imagesRef.current.find((i) => i.id === imageId);
      if (!record) return;
      const past = history.current.get(imageId)?.past ?? [];
      history.current.set(imageId, { past: [...past.slice(-99), record.shapes], future: [] });
      updateImage(imageId, { shapes });
    },
    [updateImage],
  );

  /** Adds shapes to an image, even when the user has moved on to another one. */
  const addShapes = useCallback(
    (imageId: string, shapes: Shape[]) => {
      const record = imagesRef.current.find((i) => i.id === imageId);
      if (record && shapes.length) setShapes(imageId, [...record.shapes, ...shapes]);
    },
    [setShapes],
  );

  const step = useCallback(
    (imageId: string, from: "past" | "future", to: "past" | "future") => {
      const h = history.current.get(imageId);
      const record = imagesRef.current.find((i) => i.id === imageId);
      const target = h?.[from].pop();
      if (!h || !record || !target) return;
      h[to].push(record.shapes);
      updateImage(imageId, { shapes: target });
    },
    [updateImage],
  );

  const addFiles = useCallback(
    async (all: File[]) => {
      if (busy.current || !all.length) return;
      const files = all
        .filter(isSupported)
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (!files.length) return setError("No supported images found. Use JPG, PNG, WebP or BMP files.");
      busy.current = true;
      setError(null);
      const failed: string[] = [];
      let fresh: ImageRecord[] = [];
      const addedAt = Date.now();
      for (const [i, file] of files.entries()) {
        setImporting({ done: i, total: files.length });
        try {
          const { record, blob } = await readImage(file, projectId, addedAt);
          await db.addImage(record, blob);
          fresh.push(record);
        } catch {
          failed.push(file.name);
        }
        if (fresh.length === 12 || i === files.length - 1) {
          applyImages([...imagesRef.current, ...fresh]);
          fresh = [];
        }
      }
      busy.current = false;
      setImporting(null);
      if (failed.length) {
        const more = failed.length > 3 ? ` and ${failed.length - 3} more` : "";
        setError(`Could not add ${failed.slice(0, 3).join(", ")}${more}. The file may be damaged, or the disk full.`);
      }
    },
    [projectId, applyImages],
  );

  /** Adds every Nth frame of a video as images. Returns how many were added. */
  const addVideo = useCallback(
    async (file: File, every: number, max: number, signal: AbortSignal, onProgress: (done: number) => void) => {
      let fresh: ImageRecord[] = [];
      let first: string | null = null;
      let done = 0;
      const show = () => {
        if (fresh.length) applyImages([...imagesRef.current, ...fresh]);
        fresh = [];
      };
      try {
        const count = await extractFrames(file, projectId, every, max, signal, async (record, blob) => {
          await db.addImage(record, blob);
          first ??= record.id;
          fresh.push(record);
          onProgress(++done);
          if (fresh.length === 12) show();
        });
        return { count, first };
      } finally {
        show();
      }
    },
    [projectId, applyImages],
  );

  const removeImage = useCallback(
    (id: string) => {
      applyImages(imagesRef.current.filter((i) => i.id !== id));
      history.current.delete(id);
      persist(db.deleteImage(id));
    },
    [applyImages, persist],
  );

  const saveClasses = useCallback(
    (classes: LabelClass[]) => {
      if (!projectRef.current) return;
      const next = { ...projectRef.current, classes };
      applyProject(next);
      persist(db.saveProject(next));
    },
    [applyProject, persist],
  );

  const addClass = useCallback(
    (name: string) => {
      const classes = projectRef.current?.classes ?? [];
      const created = newClass(name, classes);
      saveClasses([...classes, created]);
      return created;
    },
    [saveClasses],
  );

  /** The class with this name, created when it is new. */
  const ensureClass = useCallback(
    (name: string) => {
      const wanted = name.trim() || "Object";
      const known = projectRef.current?.classes.find((c) => c.name.toLowerCase() === wanted.toLowerCase());
      return known ?? addClass(wanted);
    },
    [addClass],
  );

  const updateClass = useCallback(
    (id: string, patch: Partial<Pick<LabelClass, "name" | "color">>) =>
      saveClasses((projectRef.current?.classes ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c))),
    [saveClasses],
  );

  const removeClass = useCallback(
    (id: string) => {
      if (!projectRef.current) return;
      const next = { ...projectRef.current, classes: projectRef.current.classes.filter((c) => c.id !== id) };
      const changed: ImageRecord[] = [];
      applyImages(
        imagesRef.current.map((img) => {
          if (!img.shapes.some((s) => s.classId === id)) return img;
          const cleaned = { ...img, shapes: img.shapes.filter((s) => s.classId !== id) };
          changed.push(cleaned);
          return cleaned;
        }),
      );
      // Undo must not bring back annotations of a class that is gone.
      history.current.clear();
      applyProject(next);
      persist(db.saveProjectAndImages(next, changed));
    },
    [applyImages, applyProject, persist],
  );

  return {
    project,
    images,
    error,
    importing,
    dismissError: () => setError(null),
    addFiles,
    addVideo,
    removeImage,
    updateImage,
    setShapes,
    addShapes,
    undo: useCallback((id: string) => step(id, "past", "future"), [step]),
    redo: useCallback((id: string) => step(id, "future", "past"), [step]),
    undoCount: (id: string) => history.current.get(id)?.past.length ?? 0,
    redoCount: (id: string) => history.current.get(id)?.future.length ?? 0,
    showError: setError,
    ensureClass,
    updateClass,
    removeClass,
  };
}
