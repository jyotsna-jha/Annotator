import {
  Braces, Hand, History, List, MessageSquare, PersonStanding, Plus, Sparkles, SquareDashed, Tag, Trash2, X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { DETECTORS } from "../lib/detect";
import type { Comment, ImageRecord, LabelClass, Shape, Tool } from "../types";

const TABS = [
  { id: "labels", name: "Labels", Icon: Tag },
  { id: "attributes", name: "Attributes", Icon: List },
  { id: "comments", name: "Comments", Icon: MessageSquare },
  { id: "history", name: "History", Icon: History },
  { id: "data", name: "Raw Data", Icon: Braces },
] as const;

const TYPES: Record<Shape["type"], string> = { box: "Box", polygon: "Polygon", mask: "Mask", pose: "Pose" };
const FLAGS = [
  { id: "occluded", name: "Occluded", hint: "Partly hidden behind something" },
  { id: "truncated", name: "Truncated", hint: "Cut off by the image edge" },
  { id: "difficult", name: "Difficult", hint: "Hard to recognise" },
] as const;

export interface DetectSettings {
  model: string;
  confidence: number;
}

interface Props {
  image: ImageRecord | null;
  classes: LabelClass[];
  label: string;
  selected: Shape | null;
  tool: Tool;
  undoCount: number;
  redoCount: number;
  busy: "objects" | "pose" | null;
  status: { ok: boolean; text: string } | null;
  segmenting: string | null;
  settings: DetectSettings;
  activeComment: string | null;
  onLabel: (label: string) => void;
  onTool: (tool: Tool) => void;
  onDeleteClass: (cls: LabelClass) => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onFlags: (id: string, patch: Partial<Shape>) => void;
  onDetect: () => void;
  onPose: () => void;
  onSettings: (s: DetectSettings) => void;
  onTags: (tags: string[]) => void;
  onComment: (c: Comment) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onExport: (format: "json" | "yolo") => void;
}

function Section({ title, badge, children }: { title: string; badge?: number; children: ReactNode }) {
  return (
    <section className="section">
      <h3>
        {title}
        {!!badge && <span className="pill num">{badge}</span>}
      </h3>
      {children}
    </section>
  );
}

function Nothing({ icon, title, text }: { icon: ReactNode; title?: string; text: string }) {
  return (
    <div className="nothing">
      <span>{icon}</span>
      {title && <strong>{title}</strong>}
      <p className="muted">{text}</p>
    </div>
  );
}

export function LeftPanel(p: Props) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("labels");
  const [sub, setSub] = useState<"classes" | "layers">("classes");
  const [showSettings, setShowSettings] = useState(false);
  const [tag, setTag] = useState("");
  const shapes = p.image?.shapes ?? [];
  const tags = p.image?.tags ?? [];
  const comments = p.image?.comments ?? [];
  const uses = (id: string) => shapes.filter((s) => s.classId === id).length;
  const nameOf = (s: Shape) => p.classes.find((c) => c.id === s.classId)?.name ?? "";
  const colorOf = (s: Shape) => p.classes.find((c) => c.id === s.classId)?.color;
  const group = [...p.classes].sort((a, b) => uses(b.id) - uses(a.id))[0]?.name ?? p.label;
  const ai = shapes.filter((s) => s.source === "ai");
  const sure = ai.length ? ai.reduce((sum, s) => sum + (s.confidence ?? 0), 0) / ai.length : null;

  const addTag = () => {
    const value = tag.trim();
    if (value && !tags.includes(value)) p.onTags([...tags, value]);
    setTag("");
  };

  return (
    <aside className="left" aria-label="Annotation panel">
      <div className="tab-rail" role="tablist" aria-orientation="vertical">
        {TABS.map(({ id, name, Icon }) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            <Icon />
            {name}
          </button>
        ))}
      </div>

      <div className="left-body" role="tabpanel">
        {tab === "labels" && (
          <>
            <h2>
              Annotations <span className="pill num">{shapes.length}</span>
            </h2>
            <p className="group muted">
              <b>Group:</b> {group}
            </p>
            <div className="subtabs">
              {(["classes", "layers"] as const).map((t) => (
                <button key={t} aria-pressed={sub === t} onClick={() => setSub(t)}>
                  {t === "classes" ? "Classes" : "Layers"}
                </button>
              ))}
            </div>

            {sub === "classes" ? (
              <>
                {p.classes.length ? (
                  <ul className="rows">
                    {p.classes.map((c, i) => {
                      const count = uses(c.id);
                      return (
                        <li key={c.id} data-current={c.name === p.label}>
                          <button className="row" aria-pressed={c.name === p.label} onClick={() => p.onLabel(c.name)}>
                            <span className="key num">{i + 1}</span>
                            <span className="name">{c.name}</span>
                            <i className="dot" style={{ background: c.color }} />
                            <span className="count num">{count}</span>
                          </button>
                          {count === 0 && (
                            <button className="row-x" aria-label={`Delete class ${c.name}`} title="Delete class" onClick={() => p.onDeleteClass(c)}>
                              <X />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <Nothing icon={<Tag />} text="No classes yet. Draw a box or run AI detection." />
                )}
                <input
                  className="wide"
                  aria-label="Label for new annotations"
                  value={p.label}
                  maxLength={60}
                  placeholder="Or type a custom label"
                  onChange={(e) => p.onLabel(e.target.value)}
                />
                <div className="pair">
                  <button className="soft-btn" aria-pressed={p.tool === "select"} onClick={() => p.onTool("select")}>
                    <Hand /> Select
                  </button>
                  <button className="soft-btn" aria-pressed={p.tool === "box"} disabled={!p.image} onClick={() => p.onTool("box")}>
                    <SquareDashed /> Draw Box
                  </button>
                </div>
              </>
            ) : shapes.length ? (
              <ul className="rows">
                {/* The top layer is the one drawn last. */}
                {[...shapes].reverse().map((s) => (
                  <li key={s.id} data-current={s.id === p.selected?.id}>
                    <button className="row" aria-pressed={s.id === p.selected?.id} onClick={() => p.onSelect(s.id)}>
                      <i className="dot" style={{ background: colorOf(s) }} />
                      <span className="name">{nameOf(s)}</span>
                      <span className="muted">{TYPES[s.type]}</span>
                    </button>
                    <button className="row-x" aria-label={`Delete ${nameOf(s)} ${TYPES[s.type]}`} title="Delete" onClick={() => p.onDelete(s.id)}>
                      <X />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <Nothing icon={<List />} text="Each annotation on this image shows up here, top layer first." />
            )}

            <button className="ai-btn" disabled={!p.image || !!p.busy} onClick={p.onDetect}>
              {p.busy === "objects" ? <i className="spinner" /> : <Sparkles />}
              {p.busy === "objects" ? "Detecting…" : "Find Objects with AI"}
            </button>
            <button className="ai-btn" disabled={!p.image || !!p.busy} onClick={p.onPose}>
              {p.busy === "pose" ? <i className="spinner" /> : <PersonStanding />}
              {p.busy === "pose" ? "Detecting poses…" : "Detect Poses (keypoints)"}
            </button>
            {p.status && (
              <p className={`status-box ${p.status.ok ? "" : "bad"}`} role="status">
                {p.status.text}
              </p>
            )}
            {p.segmenting && (
              <p className="status-box" role="status">
                <i className="spinner" /> {p.segmenting}
              </p>
            )}
            {p.selected?.type === "pose" && (
              <p className="status-box">
                Drag a point to move it. Alt + click marks it hidden or visible. Grey points were not found: drag them
                into place.
              </p>
            )}
            <button className="text-btn" aria-expanded={showSettings} onClick={() => setShowSettings(!showSettings)}>
              {showSettings ? "Hide detection settings" : "Detection settings"}
            </button>
            {showSettings && (
              <div className="settings">
                <label>
                  Model
                  <select value={p.settings.model} onChange={(e) => p.onSettings({ ...p.settings, model: e.target.value })}>
                    {DETECTORS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="between">
                    Minimum confidence <b className="num">{Math.round(p.settings.confidence * 100)}%</b>
                  </span>
                  <input
                    type="range"
                    min={0.1}
                    max={0.9}
                    step={0.05}
                    value={p.settings.confidence}
                    onChange={(e) => p.onSettings({ ...p.settings, confidence: e.target.valueAsNumber })}
                  />
                </label>
              </div>
            )}

            <hr />
            <Section title="Tags">
              {tags.length ? (
                <div className="tags-list">
                  {tags.map((t) => (
                    <span key={t} className="tag">
                      {t}
                      <button aria-label={`Remove tag ${t}`} onClick={() => p.onTags(tags.filter((x) => x !== t))}>
                        <X />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <Nothing icon={<Tag />} title="No Tags Applied" text="Tags describe the whole image, like night or blurry." />
              )}
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  addTag();
                }}
              >
                <input aria-label="New tag" value={tag} maxLength={40} placeholder="Add tag…" disabled={!p.image} onChange={(e) => setTag(e.target.value)} />
                <button className="solid-btn" disabled={!tag.trim()}>
                  <Plus /> Add
                </button>
              </form>
            </Section>
          </>
        )}

        {tab === "attributes" && (
          <Section title="Attributes">
            {p.selected ? (
              <>
                <p className="group">
                  <i className="dot" style={{ background: colorOf(p.selected) }} /> {nameOf(p.selected)},{" "}
                  {TYPES[p.selected.type].toLowerCase()}
                  {p.selected.confidence !== undefined && ` found by AI, ${Math.round(p.selected.confidence * 100)}% sure`}
                </p>
                {FLAGS.map((f) => (
                  <label key={f.id} className="flag">
                    <input
                      type="checkbox"
                      checked={!!p.selected![f.id]}
                      onChange={(e) => p.onFlags(p.selected!.id, { [f.id]: e.target.checked })}
                    />
                    <span>
                      <b>{f.name}</b>
                      <small className="muted">{f.hint}</small>
                    </span>
                  </label>
                ))}
                <p className="muted small">Included in Pascal VOC and JSON exports.</p>
              </>
            ) : (
              <Nothing icon={<List />} text="Select an annotation to set its attributes." />
            )}
          </Section>
        )}

        {tab === "comments" && (
          <Section title="Comments" badge={comments.filter((c) => !c.resolved).length}>
            {comments.length ? (
              <ul className="comments">
                {comments.map((c, i) => (
                  <li key={c.id}>
                    <button aria-pressed={c.id === p.activeComment} data-resolved={c.resolved} onClick={() => p.onComment(c)}>
                      <span className="between muted small">
                        <span className="pin-number num">{i + 1}</span>
                        {c.resolved ? "Resolved" : new Date(c.createdAt).toLocaleDateString()}
                      </span>
                      {c.text}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <Nothing icon={<MessageSquare />} title="No Comments Yet" text="Pin a note on a spot of this image." />
            )}
            <button className="solid-btn full" disabled={!p.image} onClick={() => p.onTool("comment")}>
              Pin a comment on the image
            </button>
          </Section>
        )}

        {tab === "history" && (
          <Section title="History">
            <div className="pair">
              <button className="soft-btn" disabled={!p.undoCount} onClick={p.onUndo}>
                Undo
              </button>
              <button className="soft-btn" disabled={!p.redoCount} onClick={p.onRedo}>
                Redo
              </button>
            </div>
            <p className="status-box">
              {p.undoCount} {p.undoCount === 1 ? "change" : "changes"} to undo. Ctrl+Z and Ctrl+Y work too.
            </p>
            <button className="soft-btn full danger" disabled={!shapes.length} onClick={p.onClear}>
              <Trash2 /> Clear All Annotations
            </button>
          </Section>
        )}

        {tab === "data" && (
          <>
            <Section title="Summary">
              <dl>
                <dt>Total</dt>
                <dd>{shapes.length}</dd>
                <dt>Manual</dt>
                <dd>{shapes.length - ai.length}</dd>
                <dt>AI</dt>
                <dd>{ai.length}</dd>
                {sure !== null && (
                  <>
                    <dt>Average AI confidence</dt>
                    <dd>{Math.round(sure * 100)}%</dd>
                  </>
                )}
              </dl>
            </Section>
            {p.classes.length > 0 && (
              <Section title="By label">
                <dl>
                  {p.classes.map((c) => (
                    <div key={c.id}>
                      <dt>
                        <i className="dot" style={{ background: c.color }} /> {c.name}
                      </dt>
                      <dd>{uses(c.id)}</dd>
                    </div>
                  ))}
                </dl>
              </Section>
            )}
            <Section title="Export this image">
              <div className="pair">
                <button className="soft-btn" disabled={!shapes.length} onClick={() => p.onExport("json")}>
                  JSON
                </button>
                <button className="soft-btn" disabled={!shapes.length} onClick={() => p.onExport("yolo")}>
                  YOLO
                </button>
              </div>
            </Section>
          </>
        )}
      </div>
    </aside>
  );
}
