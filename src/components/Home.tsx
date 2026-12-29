import { Plus, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { hasClassNamed, newClass } from "../hooks/useProject";
import * as db from "../lib/db";
import type { ImageRecord, LabelClass, Project } from "../types";
import { Confirm, type ConfirmRequest, Modal } from "./Modal";

interface Row {
  project: Project;
  images: ImageRecord[];
}

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);

  const load = useCallback(async () => {
    try {
      const projects = await db.listProjects();
      setRows(await Promise.all(projects.map(async (project) => ({ project, images: await db.listImages(project.id) }))));
    } catch {
      setError("Saved projects could not be read on this computer.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const classes: LabelClass[] = [];
    for (const name of String(form.get("classes")).split(",").map((s) => s.trim())) {
      if (name && !hasClassNamed(classes, name)) classes.push(newClass(name, classes));
    }
    const project: Project = {
      id: crypto.randomUUID(),
      name: String(form.get("name")).trim() || "Untitled",
      classes,
      createdAt: Date.now(),
    };
    try {
      await db.saveProject(project);
      onOpen(project.id);
    } catch {
      setCreating(false);
      setError("The project could not be created. Check that this computer has free disk space.");
    }
  };

  const remove = async (id: string) => {
    try {
      await db.deleteProject(id);
      await load();
    } catch {
      setError("The project could not be deleted.");
    }
  };

  return (
    <main className="home">
      <header className="home-head">
        <div>
          <h1>Annotator</h1>
          <p className="muted">Label images and export a training dataset. Everything stays on this computer.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>
          <Plus /> New project
        </button>
      </header>

      {error && <p className="notice" role="alert">{error}</p>}

      {rows?.length === 0 && (
        <div className="empty">
          <h2>No projects yet</h2>
          <p className="muted">A project holds a set of images and the classes you label them with.</p>
          <button className="btn primary" onClick={() => setCreating(true)}>
            Create your first project
          </button>
        </div>
      )}

      {!!rows?.length && (
        <ul className="projects">
          {rows.map(({ project, images }) => {
            const done = images.filter((i) => i.shapes.length).length;
            return (
              <li key={project.id}>
                <button className="project" onClick={() => onOpen(project.id)}>
                  <span className="strip">
                    {images.slice(0, 4).map((i) => (
                      <img key={i.id} src={i.thumb} alt="" />
                    ))}
                  </span>
                  <span className="project-text">
                    <strong>{project.name}</strong>
                    <span className="muted">
                      {images.length ? `${done} of ${images.length} images annotated` : "No images yet"}
                    </span>
                  </span>
                </button>
                <button
                  className="icon-btn"
                  aria-label={`Delete ${project.name}`}
                  title="Delete project"
                  onClick={() =>
                    setConfirm({
                      title: `Delete “${project.name}”?`,
                      text: "Its images and annotations are removed from Annotator. Your original image files are not touched. This can't be undone.",
                      action: "Delete project",
                      run: () => void remove(project.id),
                    })
                  }
                >
                  <Trash2 />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {creating && (
        <Modal title="New project" onClose={() => setCreating(false)}>
          <form onSubmit={create}>
            <label className="field">
              Name
              <input name="name" required maxLength={80} autoFocus placeholder="Street signs" />
            </label>
            <label className="field">
              Classes
              <input name="classes" placeholder="car, person, bicycle" />
              <small className="muted">Separate with commas. You can add more later.</small>
            </label>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button className="btn primary">Create project</button>
            </div>
          </form>
        </Modal>
      )}
      {confirm && <Confirm request={confirm} onClose={() => setConfirm(null)} />}
    </main>
  );
}
