import type { CampusSceneElement } from "./types";
import { projectScenePoint, sceneElementHeight, scenePolygonCenter, type SceneBounds, type SceneSize, type SceneViewMode, type SceneViewport } from "./sceneGeometry";

export interface SceneFloatingLabel { id: string; name: string; lines: string[]; selected: boolean; x: number; y: number; width: number; height: number; anchorX: number; anchorY: number }
function wrap(text: string, length: number): string[] {
  const words = text.trim().split(/\s+/u), lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line && line.length + word.length + 1 > length) { lines.push(line); line = ""; }
    if (word.length > length) {
      if (line) { lines.push(line); line = ""; }
      for (let offset = 0; offset < word.length; offset += length) lines.push(word.slice(offset, offset + length));
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Wrap against the same font metrics that will draw the label. A finite line
 * budget preserves a following room identifier even if its preceding word
 * needs shortening. */
export function wrapMeasuredSceneLabel(text: string, width: number, measure: (text: string) => number, lineLimit = Infinity): string[] {
  if (!Number.isFinite(width) || width <= 0 || lineLimit <= 0) return [];
  const prefix = (value: string, suffix = "") => {
    let kept = "";
    for (const character of value) {
      if (measure(kept + character + suffix) > width) break;
      kept += character;
    }
    return kept;
  };
  const shorten = (value: string) => `${prefix(value, "…").trimEnd()}…`;
  const lines: string[] = [];
  let remaining = text.trim().replace(/\s+/gu, " ");
  while (remaining && lines.length < lineLimit) {
    if (measure(remaining) <= width) { lines.push(remaining); break; }
    if (lines.length === lineLimit - 1) {
      if (measure("…") <= width) lines.push(shorten(remaining));
      break;
    }
    const fitting = prefix(remaining);
    if (!fitting) break;
    const wordEnd = remaining[fitting.length] === " " ? fitting.length : fitting.lastIndexOf(" ");
    if (wordEnd > 0) {
      lines.push(remaining.slice(0, wordEnd));
      remaining = remaining.slice(wordEnd).trimStart();
    } else {
      const firstSpace = remaining.indexOf(" ");
      if (Number.isFinite(lineLimit) && firstSpace > 0 && measure("…") <= width) {
        lines.push(shorten(remaining.slice(0, firstSpace)));
        remaining = remaining.slice(firstSpace).trimStart();
      } else {
        lines.push(fitting);
        remaining = remaining.slice(fitting.length).trimStart();
      }
    }
  }
  return lines;
}
/** Only the selected entity receives a floating name; all objects retain accessible names. */
export function layoutSceneLabels(elements: readonly CampusSceneElement[], mode: SceneViewMode, unit: number, viewport: SceneViewport, size: SceneSize, selectedId?: string | null, measure?: (text: string) => number, occupied: readonly SceneBounds[] = []): SceneFloatingLabel[] {
  const element = elements.find(item => item.id === selectedId && item.label.trim());
  if (!element) return [];
  const narrow = size.width < 600, top = (size.topInset ?? 0) + 8;
  const center = element.geometry.type === "polygon" ? scenePolygonCenter(element.geometry.points) : element.geometry.points[Math.floor(element.geometry.points.length / 2)]!;
  const anchor = projectScenePoint(center, sceneElementHeight(element, unit), mode), anchorX = viewport.x + anchor.x * viewport.scale, anchorY = viewport.y + anchor.y * viewport.scale;
  if (anchorX < -20 || anchorX > size.width + 20 || anchorY < -40 || anchorY > size.height + 20) return [];
  const lines = measure ? wrapMeasuredSceneLabel(element.label, Math.min(size.width - 46, (narrow ? 29 : 40) * 6.6), measure) : wrap(element.label, narrow ? 29 : 40);
  if (!lines.length) return [];
  const lineWidth = measure ? Math.ceil(Math.max(...lines.map(measure))) : Math.max(...lines.map(line => line.length)) * 6.6;
  const width = Math.min(size.width - 24, Math.max(76, lineWidth + 22)), height = lines.length * 15 + 12;
  const bottom = Math.max(top, size.height - (size.bottomInset ?? 0) - 90 - height);
  // The selection bubble must not hide a tappable activity or issue badge.
  // The inspector also names the selected item when no safe map label fits.
  const positions = [
    { x: anchorX - width / 2, y: anchorY - height - 14 },
    { x: anchorX - width / 2, y: anchorY + 20 },
    { x: anchorX + 36, y: anchorY - height / 2 },
    { x: anchorX - width - 36, y: anchorY - height / 2 },
    { x: anchorX - width / 2, y: anchorY - height - 58 },
  ].map(point => ({ x: Math.max(8, Math.min(size.width - width - 8, point.x)), y: Math.max(top, Math.min(bottom, point.y)) }));
  const position = positions.find(point => !occupied.some(box => point.x < box.x + box.width + 4 && point.x + width + 4 > box.x
    && point.y < box.y + box.height + 4 && point.y + height + 4 > box.y));
  return position ? [{ id: element.id, name: element.label, selected: true, lines, width, height, anchorX, anchorY, ...position }] : [];
}
