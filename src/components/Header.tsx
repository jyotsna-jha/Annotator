import {
  ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, EyeOff, Film, ImageUp, X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { timeLabel } from "../lib/video";
import type { ImageRecord, Project } from "../types";

interface MenuProps {
  label: ReactNode;
  disabled: boolean;
  items: { label: string; run: () => void }[];
}

function Menu({ label, disabled, items }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div className="menu" ref={root} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button className="head-btn" disabled={disabled} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label} <ChevronDown />
      </button>
      {open && (
        <div className="menu-list">
          {items.map((item) => (
            <button
              key={item.label}
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  project: Project;
  images: ImageRecord[];
  index: number;
  visible: boolean;
  importing: { done: number; total: number } | null;
  onBack: () => void;
  onOpen: (id: string) => void;
  onRemove: (image: ImageRecord) => void;
  onToggleVisible: () => void;
  onUploadImages: () => void;
  onUploadVideo: () => void;
  onDownload: (annotated: boolean) => void;
  onExport: (format: "json" | "yolo") => void;
  onNext: () => void;
}

export function Header(p: Props) {
  const image = p.images[p.index];
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector("[data-current=true]")?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [image?.id]);

  return (
    <header className="header">
      <div className="header-row">
        <button className="square-btn" aria-label="Back to projects" title="Back" onClick={p.onBack}>
          <ArrowLeft />
        </button>
        <div className="crumbs">
          <span className="path">
            {p.project.name} <i>›</i> <b>Annotate</b>
          </span>
          <span className="file">
            <strong title={image?.name}>{image?.name ?? "No image loaded"}</strong>
            {image && (
              <>
                <span className="muted num">
                  {image.width} × {image.height}
                </span>
                <span className="pill num">
                  {p.index + 1} / {p.images.length}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="header-actions">
          {p.images.length > 1 && (
            <>
              <button className="square-btn" aria-label="Previous image" title="Previous (←)" disabled={!p.index} onClick={() => p.onOpen(p.images[p.index - 1].id)}>
                <ChevronLeft />
              </button>
              <button className="square-btn" aria-label="Next image" title="Next (→)" disabled={p.index === p.images.length - 1} onClick={() => p.onOpen(p.images[p.index + 1].id)}>
                <ChevronRight />
              </button>
            </>
          )}
          <button
            className="square-btn"
            aria-pressed={!p.visible}
            aria-label={p.visible ? "Hide annotations" : "Show annotations"}
            title={p.visible ? "Hide annotations" : "Show annotations"}
            onClick={p.onToggleVisible}
          >
            {p.visible ? <Eye /> : <EyeOff />}
          </button>
          <button className="head-btn" disabled={!!p.importing} onClick={p.onUploadImages}>
            <ImageUp /> {p.importing ? `Adding ${p.importing.done + 1} of ${p.importing.total}` : "Upload Image"}
          </button>
          <button className="head-btn" disabled={!!p.importing} onClick={p.onUploadVideo}>
            <Film /> Upload Video
          </button>
          <Menu
            label={
              <>
                <Download /> Image
              </>
            }
            disabled={!image}
            items={[
              { label: "Original image", run: () => p.onDownload(false) },
              { label: "With annotations", run: () => p.onDownload(true) },
            ]}
          />
          <Menu
            label="Export"
            disabled={!image}
            items={[
              { label: "This image as JSON", run: () => p.onExport("json") },
              { label: "This image as YOLO", run: () => p.onExport("yolo") },
            ]}
          />
          <button className="head-btn solid" disabled={!image || !!p.importing} title="Annotations save automatically. Next prepares the dataset." onClick={p.onNext}>
            Next
          </button>
        </div>
      </div>

      {p.images.length > 1 && (
        <div className="filmstrip" ref={strip}>
          {p.images.map((img, i) => (
            <div key={img.id} className="frame" data-current={i === p.index}>
              <button aria-label={`Open ${img.name}`} aria-current={i === p.index} title={img.name} onClick={() => p.onOpen(img.id)}>
                <img src={img.thumb} alt="" />
                <span className="num">{img.time === undefined ? `#${i + 1}` : timeLabel(img.time)}</span>
              </button>
              {!!img.shapes.length && <Check className="frame-done" aria-label="Annotated" />}
              <button className="frame-remove" aria-label={`Remove ${img.name}`} title="Remove image" onClick={() => p.onRemove(img)}>
                <X />
              </button>
            </div>
          ))}
        </div>
      )}
    </header>
  );
}
