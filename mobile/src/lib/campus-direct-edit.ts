import { isSceneIndoorAssetKey, sceneIndoorDimensions, sceneIndoorFootprint } from '../../../packages/contracts/src/campus-scenes/sceneIndoorAssets';
import { sceneElementWidth, scenePointBounds, sceneUnitScale, signedSceneArea } from '../../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { CampusSceneDocument, CampusSceneElement, CampusScenePoint } from '../../../packages/contracts/src/campus-scenes/types';

export type CampusEditBox = { x: number; y: number; width: number; height: number };
export type CampusTransformHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';
type CampusEditLimits = { width: number; height: number; minScale?: number; maxScale?: number };

function pointSize(element: CampusSceneElement, scene: CampusSceneDocument) {
  const unit = sceneUnitScale(scene);
  if (isSceneIndoorAssetKey(element.asset_key)) return sceneIndoorDimensions(element, unit);
  const width = sceneElementWidth(element, unit);
  return { width, depth: element.depth ?? width };
}

/** Ground-plane footprint. Point features use their visual size for the handles. */
export function campusEditBox(element: CampusSceneElement, scene: CampusSceneDocument): CampusEditBox {
  const point = element.geometry.points[0];
  if (!point || element.geometry.type !== 'point') return scenePointBounds(element.geometry.points);
  if (isSceneIndoorAssetKey(element.asset_key)) return scenePointBounds(sceneIndoorFootprint(element, sceneUnitScale(scene)));
  const { width, depth } = pointSize(element, scene);
  return { x: point.x - width / 2, y: point.y - depth / 2, width, height: depth };
}

export function campusRotationPoints(element: CampusSceneElement, scene: CampusSceneDocument): readonly CampusScenePoint[] | null {
  const { points, type } = element.geometry;
  if (!points.length) return null;
  if (type !== 'point') return points;
  const unit = sceneUnitScale(scene);
  if (isSceneIndoorAssetKey(element.asset_key)) return sceneIndoorFootprint(element, unit);
  if (element.kind !== 'fixture' || element.navigation_connector || (element.asset_key !== 'bench' && element.asset_key !== 'gate')) return null;
  const center = points[0]!;
  const halfWidth = sceneElementWidth(element, unit) / 2;
  const halfDepth = halfWidth * (element.asset_key === 'gate' ? .17 : .26);
  const footprint = [
    { x: center.x - halfWidth, y: center.y - halfDepth }, { x: center.x + halfWidth, y: center.y - halfDepth },
    { x: center.x + halfWidth, y: center.y + halfDepth }, { x: center.x - halfWidth, y: center.y + halfDepth },
  ];
  return rotatedPoints(footprint, center, element.rotation_deg ?? 0);
}

export function campusRotationCenter(box: CampusEditBox): CampusScenePoint {
  'worklet';
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function rotatedPoints(points: readonly CampusScenePoint[], center: CampusScenePoint, degrees: number): CampusScenePoint[] {
  'worklet';
  const angle = degrees * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const cosine = Math.abs(cos) < 1e-12 ? 0 : cos;
  const sine = Math.abs(sin) < 1e-12 ? 0 : sin;
  return points.map(point => {
    const x = point.x - center.x, y = point.y - center.y;
    return { x: center.x + x * cosine - y * sine, y: center.y + x * sine + y * cosine };
  });
}

/** A rigid rotation never drags individual corners back in across a map edge. */
export function rotateCampusPoints(points: readonly CampusScenePoint[], center: CampusScenePoint, bounds: { width: number; height: number }, degrees: number): CampusScenePoint[] | null {
  'worklet';
  if (!points.length || !Number.isFinite(degrees)) return null;
  const rotated = rotatedPoints(points, center, degrees % 360);
  const tolerance = 1e-8;
  if (rotated.some(point => point.x < -tolerance || point.x > bounds.width + tolerance || point.y < -tolerance || point.y > bounds.height + tolerance)) return null;
  return rotated.map(point => ({ x: Math.max(0, Math.min(bounds.width, point.x)), y: Math.max(0, Math.min(bounds.height, point.y)) }));
}

export function rotateCampusElement(element: CampusSceneElement, scene: CampusSceneDocument, degrees: number): CampusSceneElement {
  if (!Number.isFinite(degrees) || Math.abs(degrees % 360) < .01) return element;
  const footprint = campusRotationPoints(element, scene);
  if (!footprint) return element;
  const points = rotateCampusPoints(footprint, campusRotationCenter(campusEditBox(element, scene)), scene.bounds, degrees);
  if (!points) return element;
  if (element.geometry.type !== 'point') return { ...element, geometry: { ...element.geometry, points }, review_state: 'needs_review' };
  const rotation = ((element.rotation_deg ?? 0) + degrees) % 360;
  return { ...element, rotation_deg: rotation < -180 ? rotation + 360 : rotation > 180 ? rotation - 360 : rotation, review_state: 'needs_review' };
}

export function campusEditLimits(element: CampusSceneElement, scene: CampusSceneDocument): CampusEditLimits {
  const { width, height } = scene.bounds;
  if (element.geometry.type === 'polygon') {
    const origin = element.geometry.points[0];
    const area = origin ? Math.abs(signedSceneArea(element.geometry.points.map(point => ({
      x: point.x - origin.x,
      y: point.y - origin.y,
    })))) : 0;
    // Match the scene validator's area floor with room for floating-point error.
    return { width, height, minScale: area > 0 ? Math.min(1, Math.sqrt(1e-6 / area)) : 1 };
  }
  if (element.geometry.type !== 'point') return { width, height };
  const size = pointSize(element, scene);
  return {
    width,
    height,
    minScale: isSceneIndoorAssetKey(element.asset_key) ? undefined : Math.min(1, .1 / size.width),
    maxScale: 10_000 / Math.max(size.width, size.depth),
  };
}

/** Shared by the live gesture preview and draft history commit. */
export function campusTransformBox(
  box: CampusEditBox,
  limits: CampusEditLimits,
  handle: CampusTransformHandle,
  delta: CampusScenePoint,
): CampusEditBox {
  'worklet';
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y) || (!delta.x && !delta.y)) return box;
  if (handle === 'move') {
    // Existing oversized artwork can still move. Keep its anchor in the map.
    const minX = box.width > limits.width ? -box.width / 2 : 0;
    const maxX = box.width > limits.width ? limits.width - box.width / 2 : limits.width - box.width;
    const minY = box.height > limits.height ? -box.height / 2 : 0;
    const maxY = box.height > limits.height ? limits.height - box.height / 2 : limits.height - box.height;
    const x = Math.max(minX, Math.min(maxX, box.x + delta.x));
    const y = Math.max(minY, Math.min(maxY, box.y + delta.y));
    return x === box.x && y === box.y ? box : { ...box, x, y };
  }

  const west = handle === 'nw' || handle === 'sw';
  const north = handle === 'nw' || handle === 'ne';
  const lengthSquared = box.width * box.width + box.height * box.height;
  if (!lengthSquared) return box;

  // A flat line only uses its existing axis so the opposite axis stays flat.
  const scale = 1 + ((west ? -delta.x : delta.x) * box.width + (north ? -delta.y : delta.y) * box.height) / lengthSquared;
  if (scale === 1) return box;
  const fixedX = west ? box.x + box.width : box.x;
  const fixedY = north ? box.y + box.height : box.y;
  const anchorX = Math.max(0, Math.min(limits.width, fixedX));
  const anchorY = Math.max(0, Math.min(limits.height, fixedY));
  const maximum = Math.min(
    box.width ? (west ? anchorX : limits.width - anchorX) / box.width : Infinity,
    box.height ? (north ? anchorY : limits.height - anchorY) / box.height : Infinity,
    limits.maxScale ?? Infinity,
  );
  const minimum = Math.max(Math.min(1, .1 / Math.max(box.width, box.height)), limits.minScale ?? 0);
  if (maximum < minimum) return box;
  const ratio = Math.max(minimum, Math.min(maximum, scale));
  if (ratio === 1 && anchorX === fixedX && anchorY === fixedY) return box;
  const width = box.width * ratio;
  const height = box.height * ratio;
  const x = west ? anchorX - width : anchorX;
  const y = north ? anchorY - height : anchorY;
  return x === box.x && y === box.y && width === box.width && height === box.height ? box : { x, y, width, height };
}

function applyBox(
  element: CampusSceneElement,
  scene: CampusSceneDocument,
  original: CampusEditBox,
  next: CampusEditBox,
): CampusSceneElement {
  if (original === next) return element;
  const ratio = original.width ? next.width / original.width : original.height ? next.height / original.height : 1;
  const points = element.geometry.points.map(point => ({
    x: Math.max(0, Math.min(scene.bounds.width, next.x + (point.x - original.x) * ratio)),
    y: Math.max(0, Math.min(scene.bounds.height, next.y + (point.y - original.y) * ratio)),
  }));
  const moved = points.some((point, index) => point.x !== element.geometry.points[index]?.x || point.y !== element.geometry.points[index]?.y);
  const resizedPoint = ratio !== 1 && element.geometry.type === 'point';
  if (!moved && !resizedPoint) return element;
  const nextElement: CampusSceneElement = { ...element, geometry: { ...element.geometry, points }, review_state: 'needs_review' };
  if (!resizedPoint) return nextElement;

  const size = pointSize(element, scene);
  const width = Math.min(10_000, size.width * ratio);
  const depth = Math.min(10_000, size.depth * ratio);
  return isSceneIndoorAssetKey(element.asset_key) || element.depth !== undefined
    ? { ...nextElement, width, depth }
    : { ...nextElement, width };
}

export function placeCampusElement(element: CampusSceneElement, point: CampusScenePoint, scene: CampusSceneDocument): CampusSceneElement {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !element.geometry.points.length) return element;
  const original = campusEditBox(element, scene);
  const ratio = Math.min(
    1,
    original.width ? scene.bounds.width / original.width : Infinity,
    original.height ? scene.bounds.height / original.height : Infinity,
  );
  const width = original.width * ratio;
  const height = original.height * ratio;
  const x = Math.max(0, Math.min(scene.bounds.width - width, point.x - width / 2));
  const y = Math.max(0, Math.min(scene.bounds.height - height, point.y - height / 2));
  return applyBox(element, scene, original, { x, y, width, height });
}

export function transformCampusElement(
  element: CampusSceneElement,
  scene: CampusSceneDocument,
  handle: CampusTransformHandle,
  delta: CampusScenePoint,
): CampusSceneElement {
  if (!element.geometry.points.length) return element;
  const original = campusEditBox(element, scene);
  const next = campusTransformBox(original, campusEditLimits(element, scene), handle, delta);
  return applyBox(element, scene, original, next);
}
