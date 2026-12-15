import { sceneViewportInsets, sceneViewportZoomLimits, type SceneBounds, type SceneSize, type SceneViewport } from '../../../../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { CampusScenePoint } from '../../../../../packages/contracts/src/campus-scenes/types';

export interface CampusViewportConstraints {
  width: number; height: number; left: number; top: number; availableWidth: number; availableHeight: number; allowFitPan: boolean;
  bounds: SceneBounds; minimumScale: number; maximumScale: number;
}
/** Precomputed outside the gesture loop; matches the shared camera's inset rules. */
export function campusViewportConstraints(size: SceneSize, bounds: SceneBounds, minimumScale: number): CampusViewportConstraints {
  const { left, top, width, height } = sceneViewportInsets(size);
  const zoom = size.allowFitPan ? sceneViewportZoomLimits(size, bounds) : { minimumScale, maximumScale: minimumScale * 8 };
  return { width: size.width, height: size.height, left, top, availableWidth: width, availableHeight: height, allowFitPan: !!size.allowFitPan, bounds, ...zoom };
}
function axis(value: number, length: number, origin: number, extent: number, scale: number, allowFitPan: boolean) {
  'worklet';
  if (allowFitPan) return Math.max(length / 2 - (origin + extent) * scale, Math.min(length / 2 - origin * scale, value));
  const rendered = extent * scale;
  if (rendered <= length - 48) return (length - rendered) / 2 - origin * scale;
  return Math.max(length - (origin + extent) * scale - 24, Math.min(24 - origin * scale, value));
}
/** Numeric-only UI-thread equivalent of clampSceneViewport, covered against it. */
export function constrainCampusSkiaViewport(value: SceneViewport, limits: CampusViewportConstraints): SceneViewport {
  'worklet';
  const scale = Math.max(limits.minimumScale, Math.min(limits.maximumScale, value.scale));
  return { scale, x: limits.left + axis(value.x - limits.left, limits.availableWidth, limits.bounds.x, limits.bounds.width, scale, limits.allowFitPan),
    y: limits.top + axis(value.y - limits.top, limits.availableHeight, limits.bounds.y, limits.bounds.height, scale, limits.allowFitPan) };
}
export function zoomCampusSkiaViewport(value: SceneViewport, x: number, y: number, multiplier: number, limits: CampusViewportConstraints): SceneViewport {
  'worklet';
  const scale = Math.max(limits.minimumScale, Math.min(limits.maximumScale, value.scale * multiplier));
  return constrainCampusSkiaViewport({ scale, x: x - (x - value.x) * scale / value.scale,
    y: y - (y - value.y) * scale / value.scale }, limits);
}

/** Reveal a footprint when it fits. For larger ones keep its anchor available at the current zoom. */
export function revealCampusViewportSelection(value: SceneViewport, target: { anchor: CampusScenePoint; box: SceneBounds }, limits: CampusViewportConstraints, edges: { right: boolean; bottom: boolean }): SceneViewport {
  const displacement = (offset: number, inset: number, span: number, start: number, extent: number, anchor: number) => {
    const margin = Math.min(24, span / 2);
    const footprint = Math.max(34, extent * value.scale);
    const edge = footprint + 2 * margin <= span
      ? (start + extent / 2) * value.scale + footprint / 2
      : anchor * value.scale;
    return Math.min(offset, inset + span - margin - edge);
  };
  const x = edges.right ? displacement(value.x, limits.left, limits.availableWidth, target.box.x, target.box.width, target.anchor.x) : value.x;
  const y = edges.bottom ? displacement(value.y, limits.top, limits.availableHeight, target.box.y, target.box.height, target.anchor.y) : value.y;
  return x === value.x && y === value.y ? value : constrainCampusSkiaViewport({ ...value, x, y }, limits);
}

/** Convert wheel pixels, lines or pages to a bounded scale step. Browsers
 * report a trackpad pinch as a control-modified wheel with finer deltas. */
export function campusWheelZoomMultiplier(deltaMode: number, deltaY: number, height: number, pinch: boolean): number {
  if (!Number.isFinite(deltaY)) return 1;
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? height : 1;
  const speed = pinch ? 96 : 400;
  const step = Math.max(-1, Math.min(1, deltaY * unit / speed));
  return 2 ** -step;
}
