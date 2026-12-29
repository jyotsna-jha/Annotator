import { type DBSchema, openDB } from "idb";
import type { ImageRecord, Project } from "../types";

// Everything lives in IndexedDB on this computer. It works the same in the
// desktop window and in a normal browser, with no server.
interface Schema extends DBSchema {
  projects: { key: string; value: Project };
  images: { key: string; value: ImageRecord; indexes: { project: string } };
  files: { key: string; value: Blob };
}

const db = openDB<Schema>("annotator", 1, {
  upgrade(d) {
    d.createObjectStore("projects", { keyPath: "id" });
    d.createObjectStore("images", { keyPath: "id" }).createIndex("project", "projectId");
    d.createObjectStore("files");
  },
});

export const listProjects = async () => (await (await db).getAll("projects")).sort((a, b) => b.createdAt - a.createdAt);
export const getProject = async (id: string) => (await db).get("projects", id);
export const saveProject = async (p: Project) => void (await (await db).put("projects", p));

export const listImages = async (projectId: string) =>
  (await (await db).getAllFromIndex("images", "project", projectId))
    // Images saved by version 0.1 have no tags or comments yet.
    .map((r) => ({ ...r, tags: r.tags ?? [], comments: r.comments ?? [] }))
    .sort((a, b) => a.addedAt - b.addedAt || a.name.localeCompare(b.name, undefined, { numeric: true }));
export const getFile = async (id: string) => (await db).get("files", id);

export async function saveImages(records: ImageRecord[]) {
  const tx = (await db).transaction("images", "readwrite");
  await Promise.all([...records.map((r) => tx.store.put(r)), tx.done]);
}

export async function addImage(record: ImageRecord, file: Blob) {
  const tx = (await db).transaction(["images", "files"], "readwrite");
  await Promise.all([tx.objectStore("images").put(record), tx.objectStore("files").put(file, record.id), tx.done]);
}

export async function deleteImage(id: string) {
  const tx = (await db).transaction(["images", "files"], "readwrite");
  await Promise.all([tx.objectStore("images").delete(id), tx.objectStore("files").delete(id), tx.done]);
}

/** Removes a class together with every annotation that used it, in one step. */
export async function saveProjectAndImages(project: Project, records: ImageRecord[]) {
  const tx = (await db).transaction(["projects", "images"], "readwrite");
  await Promise.all([
    tx.objectStore("projects").put(project),
    ...records.map((r) => tx.objectStore("images").put(r)),
    tx.done,
  ]);
}

export async function deleteProject(id: string) {
  const tx = (await db).transaction(["projects", "images", "files"], "readwrite");
  const keys = await tx.objectStore("images").index("project").getAllKeys(id);
  await Promise.all([
    tx.objectStore("projects").delete(id),
    ...keys.flatMap((k) => [tx.objectStore("images").delete(k), tx.objectStore("files").delete(k)]),
    tx.done,
  ]);
}
