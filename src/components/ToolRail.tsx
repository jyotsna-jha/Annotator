import {
  Brush, Eraser, Hand, Hexagon, MessageSquare, PersonStanding, Redo2, Scan, Sparkles, SquareDashed, Trash2, Undo2,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Tool } from "../types";

interface Props {
  tool: Tool;
  enabled: boolean;
  posing: boolean;
  poseSelected: boolean;
  canUndo: boolean;
  canRedo: boolean;
  hasShapes: boolean;
  onTool: (tool: Tool) => void;
  onPose: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}

export function ToolRail(p: Props) {
  const button = (label: string, icon: ReactNode, run: () => void, on = false, disabled = false, danger = false) => (
    <button className={danger ? "danger" : ""} aria-label={label} aria-pressed={on} disabled={disabled} data-tip={label} onClick={run}>
      {icon}
    </button>
  );
  const pick = (tool: Tool, label: string, icon: ReactNode, toggle = false) =>
    button(label, icon, () => p.onTool(toggle && p.tool === tool ? "select" : tool), p.tool === tool, !p.enabled);

  return (
    <div className="tool-rail" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {pick("select", "Select (V)", <Hand />)}
      {pick("roi", "Region of interest (R)", <Scan />)}
      {pick("box", "Bounding box (B)", <SquareDashed />)}
      {pick("polygon", "Polygon (P)", <Hexagon />)}
      {button(p.posing ? "Detecting…" : "Pose", p.posing ? <i className="spinner" /> : <PersonStanding />, p.onPose, p.poseSelected || p.posing, !p.enabled || p.posing)}
      {pick("segment", "Segment (S)", <Sparkles />)}
      <hr />
      {pick("erase", "Magic eraser (E)", <Eraser />, true)}
      {pick("paint", "Edit mask (M)", <Brush />, true)}
      <hr />
      {pick("comment", "Comment (C)", <MessageSquare />)}
      {button("Undo", <Undo2 />, p.onUndo, false, !p.canUndo)}
      {button("Redo", <Redo2 />, p.onRedo, false, !p.canRedo)}
      <hr />
      {button("Delete all", <Trash2 />, p.onClear, false, !p.hasShapes, true)}
    </div>
  );
}
