import { sceneEvidenceAnchor, scenePolygonContains } from '../../../../../packages/contracts/src/campus-scenes/sceneEvidencePlacement';
import type { SceneBounds, SceneSize, SceneViewport } from '../../../../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { CampusSceneElement, CampusScenePoint } from '../../../../../packages/contracts/src/campus-scenes/types';
import { draftAssetTone, type DraftTone } from './compileCampusSceneDrawing';

export const DRAFT_MARKER_RADIUS = 10;
export const DRAFT_MARKER_LABEL_HEIGHT = 18;
export const DRAFT_MARKER_LABEL_RADIUS = 4;

// Compact strokes are distinct at 14 px without relying on colour or zoom level.
export const draftMarkerGlyphs = {
  building: 'M -6 6 V -2 L 0 -6 L 6 -2 V 6 Z M -2 6 V 2 H 2 V 6',
  academic: 'M -7 -2 L 0 -5 L 7 -2 L 0 1 Z M -4 0 V 3 Q 0 6 4 3 V 0 M 7 -2 V 2',
  library: 'M -6 -5 H -3 V 5 H -6 Z M -3 -5 H 0 V 5 H -3 M 2 -5 L 4.5 -5.6 L 7 4 L 4 5 Z',
  room: 'M 1 5 H -5 V -5 H 5 V 1 M 5 5 V 2 H 2 V 5',
  tree: 'M 0 6 V 2 M -2 2 C -7 2 -7 -3 -3 -3 C -3 -7 3 -7 3 -3 C 7 -3 7 2 2 2 Z',
  surface: 'M -6 3 L -2 -4 L 6 -4 L 2 3 Z M -6 3 V 5 H 2 L 6 -2 V -4',
  water: 'M -6 -3 Q -4 -5 -2 -3 T 2 -3 T 6 -3 M -6 1 Q -4 -1 -2 1 T 2 1 T 6 1 M -6 5 Q -4 3 -2 5 T 2 5 T 6 5',
  road: 'M -6 6 L -3 -6 M 6 6 L 3 -6 M 0 -5 V -3 M 0 -1 V 1 M 0 3 V 5',
  path: 'M -5 5 H 2 C 6 5 6 0 2 0 H -2 C -6 0 -6 -5 -2 -5 H 5',
  wall: 'M -6 -4 H 6 V 4 H -6 Z M -6 0 H 6 M 0 -4 V 0 M -3 0 V 4 M 3 0 V 4',
  fixture: 'M -5 -5 H 5 V 5 H -5 Z M -5 -1 H 5 M -2 2 H 2',
  computer: 'M -6 -5 H 6 V 3 H -6 Z M 0 3 V 6 M -3 6 H 3',
  seat: 'M -5 -5 V 2 H 5 V 0 H -5 M -4 2 V 6 M 4 2 V 6',
  lamp: 'M -5 -5 H 3 L 6 0 H -6 Z M 0 0 V 5 M -3 5 H 3',
  entrance: 'M -5 6 V -6 H 5 V 6 M -2 0 H 1 M -5 6 H 5',
} as const;
type Glyph = keyof typeof draftMarkerGlyphs;
type LabelBox = { x: number; y: number; width: number; height: number };

export interface DraftAssetMarker {
  id: string;
  kind: CampusSceneElement['kind'];
  glyph: Glyph;
  tone: DraftTone;
  anchor: CampusScenePoint;
  selected: boolean;
  label?: { name: string; x: number; y: number; width: number };
}

type ExistingLabel = LabelBox & { id: string };
export type DraftMarkerHitTest = (point: CampusScenePoint, camera: SceneViewport) => string | null;

function insideDrawingArea(box: LabelBox, size: SceneSize) {
  'worklet';
  return box.x - box.width / 2 > (size.leftInset ?? 0) + 4
    && box.x + box.width / 2 < size.width - (size.rightInset ?? 0) - 4
    && box.y - box.height / 2 > (size.topInset ?? 0) + 4
    && box.y + box.height / 2 < size.height - (size.bottomInset ?? 0) - 4;
}

/** Project the settled placement with the live camera, for both the rendered and interactive badge. */
export function projectDraftAssetMarker(marker: DraftAssetMarker, camera: SceneViewport, size: SceneSize, settledScale: number) {
  'worklet';
  const center = { x: marker.anchor.x * camera.scale + camera.x, y: marker.anchor.y * camera.scale + camera.y };
  const visible = (marker.selected || camera.scale >= settledScale * .7)
    && insideDrawingArea({ ...center, width: DRAFT_MARKER_RADIUS * 2, height: DRAFT_MARKER_RADIUS * 2 }, size);
  const label = marker.label && visible ? {
    x: center.x + marker.label.x, y: center.y + marker.label.y, width: marker.label.width, height: DRAFT_MARKER_LABEL_HEIGHT,
  } : null;
  return { center, visible, label: label && insideDrawingArea(label, size) ? label : null };
}

function insideLabel(point: CampusScenePoint, label: LabelBox) {
  const x = Math.abs(point.x - label.x), y = Math.abs(point.y - label.y);
  const halfWidth = label.width / 2, halfHeight = label.height / 2;
  if (x > halfWidth || y > halfHeight) return false;
  const dx = Math.max(0, x - halfWidth + DRAFT_MARKER_LABEL_RADIUS), dy = Math.max(0, y - halfHeight + DRAFT_MARKER_LABEL_RADIUS);
  return dx * dx + dy * dy <= DRAFT_MARKER_LABEL_RADIUS ** 2;
}

export function pickDraftAssetMarker(markers: readonly DraftAssetMarker[], point: CampusScenePoint, camera: SceneViewport, size: SceneSize, settledScale: number) {
  // Match the renderer's stacking order when markers temporarily overlap during a gesture.
  for (let index = markers.length - 1; index >= 0; index -= 1) {
    const marker = markers[index]!, { center, visible, label } = projectDraftAssetMarker(marker, camera, size, settledScale);
    if (!visible) continue;
    const dx = point.x - center.x, dy = point.y - center.y;
    if (dx * dx + dy * dy <= DRAFT_MARKER_RADIUS ** 2 || (label && insideLabel(point, label))) return marker.id;
  }
  return null;
}

function markerGlyph(element: CampusSceneElement): Glyph {
  switch (element.asset_key) {
    case 'academic': return 'academic';
    case 'library': return 'library';
    case 'water':
    case 'water_point': return 'water';
    case 'boundary_wall': return 'wall';
    case 'computer': return 'computer';
    case 'bench':
    case 'chair': return 'seat';
    case 'lamp': return 'lamp';
    case 'gate':
    case 'door': return 'entrance';
    default: return element.kind;
  }
}

function anchorsOf(element: CampusSceneElement): CampusScenePoint[] {
  const points = element.geometry.points;
  if (element.geometry.type !== 'polyline' || points.length < 2) {
    const anchor = sceneEvidenceAnchor(element);
    return anchor ? [anchor] : [];
  }
  const middle = Math.floor((points.length - 1) / 2);
  return [middle, middle - 1, middle + 1].flatMap(index => {
    const a = points[index], b = points[index + 1];
    if (!a || !b || (a.x === b.x && a.y === b.y)) return [];
    return [.5, .25, .75].map(part => ({ x: a.x + part * (b.x - a.x), y: a.y + part * (b.y - a.y) }));
  });
}

function overlaps(a: LabelBox, b: LabelBox) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 3 && Math.abs(a.y - b.y) < (a.height + b.height) / 2 + 3;
}

const kindPriority = { building: 0, room: 1, fixture: 2, path: 3, road: 3, surface: 4, tree: 5 } as const;

/** Screen-space label collision runs once at camera settlement. Geometry and identities remain untouched. */
export function layoutDraftAssetMarkers({ elements, viewport, size, footprintLabels, selectedId, selectionBox, measure }: {
  elements: readonly CampusSceneElement[];
  viewport: SceneViewport;
  size: SceneSize;
  footprintLabels: readonly ExistingLabel[];
  selectedId?: string | null;
  selectionBox?: SceneBounds;
  measure: (text: string) => number;
}): DraftAssetMarker[] {
  if (!Number.isFinite(viewport.scale) || viewport.scale <= 0) return [];
  const screen = (point: CampusScenePoint) => ({ x: point.x * viewport.scale + viewport.x, y: point.y * viewport.scale + viewport.y });
  const world = (point: CampusScenePoint) => ({ x: (point.x - viewport.x) / viewport.scale, y: (point.y - viewport.y) / viewport.scale });
  const byId = new Map(footprintLabels.map(label => [label.id, label]));
  const occupied: LabelBox[] = [...footprintLabels];
  const handleBox = selectionBox ? {
    ...screen({ x: selectionBox.x + selectionBox.width / 2, y: selectionBox.y + selectionBox.height / 2 }),
    width: selectionBox.width * viewport.scale + 8, height: selectionBox.height * viewport.scale + 8,
  } : undefined;
  const ordered = elements.filter(element => element.id !== 'map-boundary').sort((a, b) =>
    Number(b.id === selectedId) - Number(a.id === selectedId) || kindPriority[a.kind] - kindPriority[b.kind] || a.id.localeCompare(b.id));
  const placed: { marker: DraftAssetMarker; center: CampusScenePoint; name: string }[] = [];
  const markerLimit = size.width < 600 ? 20 : 36;
  const labelLimit = size.width < 600 ? 8 : 16;
  for (const element of ordered) {
    if (placed.length >= markerLimit) break;
    const selected = element.id === selectedId, footprint = byId.get(element.id);
    const positions = footprint ? [{ x: footprint.x, y: footprint.y - footprint.height / 2 - DRAFT_MARKER_RADIUS - 4 }]
      : anchorsOf(element).map(screen);
    const badge = positions.map(center => ({ ...center, width: DRAFT_MARKER_RADIUS * 2, height: DRAFT_MARKER_RADIUS * 2 }))
      .find(box => insideDrawingArea(box, size) && (selected || !occupied.some(other => overlaps(box, other))));
    if (!badge) continue;
    const center = { x: badge.x, y: badge.y };
    const position = world(center);
    if (footprint && !scenePolygonContains(position, element.geometry.points)) continue;
    const marker: DraftAssetMarker = { id: element.id, kind: element.kind, glyph: markerGlyph(element), tone: draftAssetTone(element), anchor: position, selected };
    occupied.push(badge);
    placed.push({ marker, center, name: footprint ? '' : element.label.trim() });
  }
  let labelsAdded = 0;
  for (const { marker, center, name } of placed) {
    if (labelsAdded >= labelLimit) break;
    if (!name) continue;
    const width = Math.min(134, measure(name) + 12), height = DRAFT_MARKER_LABEL_HEIGHT;
    const dx = DRAFT_MARKER_RADIUS + width / 2 + 4, dy = DRAFT_MARKER_RADIUS + height / 2 + 4;
    const clearHandles = marker.selected && handleBox;
    const offsets = clearHandles ? [
      { x: Math.max(dx, handleBox.x - center.x + (handleBox.width + width) / 2 + 4), y: 0 },
      { x: Math.min(-dx, handleBox.x - center.x - (handleBox.width + width) / 2 - 4), y: 0 },
      { x: 0, y: Math.min(-dy, handleBox.y - center.y - (handleBox.height + height) / 2 - 4) },
      { x: 0, y: Math.max(dy, handleBox.y - center.y + (handleBox.height + height) / 2 + 4) },
    ] : [{ x: dx, y: 0 }, { x: -dx, y: 0 }, { x: 0, y: -dy }, { x: 0, y: dy }];
    if (marker.kind === 'path' || marker.kind === 'road') offsets.sort((a, b) => Math.abs(b.y) - Math.abs(a.y));
    for (const offset of offsets) {
      const box = { x: center.x + offset.x, y: center.y + offset.y, width, height };
      if (!insideDrawingArea(box, size) || occupied.some(other => overlaps(box, other)) || (handleBox && overlaps(box, handleBox))) continue;
      marker.label = { name, ...offset, width };
      occupied.push(box);
      labelsAdded += 1;
      break;
    }
  }
  return placed.map(({ marker }) => marker);
}
