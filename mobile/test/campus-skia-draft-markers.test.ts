import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusSceneElement, CampusScenePoint } from '../../packages/contracts/src/campus-scenes/types';
import { DRAFT_MARKER_RADIUS, layoutDraftAssetMarkers, pickDraftAssetMarker, projectDraftAssetMarker } from '../src/features/campus/skia/campusSkiaDraftMarkers';

const fixture = (id: string, key: CampusSceneElement['asset_key'], point: CampusScenePoint): CampusSceneElement => ({
  id, asset_key: key, label: id, kind: 'fixture', geometry: { type: 'point', points: [point] },
  space_id: null, floor_id: null, review_state: 'needs_review',
});
const layout = { viewport: { x: 0, y: 0, scale: 1 }, size: { width: 520, height: 540 }, footprintLabels: [], measure: (text: string) => text.length * 6 };

test('draft asset icons identify selected tiny equipment, trees and the middle of a two-point walkway', () => {
  const computer = fixture('Computer', 'computer', { x: 110, y: 190 });
  const tree = { ...fixture('Tree', 'tree_broadleaf', { x: 385, y: 255 }), kind: 'tree' } as const;
  const walkway: CampusSceneElement = { ...fixture('Walkway', 'paving', { x: 210, y: 310 }), kind: 'path',
    geometry: { type: 'polyline', points: [{ x: 190, y: 310 }, { x: 295, y: 330 }] } };
  const markers = layoutDraftAssetMarkers({ ...layout, elements: [tree, walkway, computer], selectedId: computer.id,
    selectionBox: { x: 100, y: 180, width: 20, height: 20 } });
  assert.equal(markers[0]?.id, computer.id);
  assert.equal(markers[0]?.selected, true);
  assert.equal(markers[0]?.label?.name, 'Computer');
  assert.deepEqual(markers.map(marker => [marker.glyph, marker.anchor]), [
    ['computer', { x: 110, y: 190 }], ['path', { x: 242.5, y: 320 }], ['tree', { x: 385, y: 255 }],
  ]);
});

test('draft labels reserve space for both feature symbols and side panels', () => {
  const behindPanel = fixture('Hidden', 'lamp', { x: 32, y: 160 });
  const left = fixture('Wide label for computer', 'computer', { x: 185, y: 200 });
  const neighbor = fixture('Neighbor', 'equipment', { x: 220, y: 200 });
  const markers = layoutDraftAssetMarkers({ ...layout, size: { ...layout.size, leftInset: 100 }, elements: [behindPanel, left, neighbor] });
  assert.deepEqual(markers.map(marker => marker.id), [neighbor.id, left.id]);
  const label = markers[1]?.label;
  assert.ok(label);
  assert.equal(label.x, 0, 'the label must move above or below the icons instead of covering another icon or a panel');
});

test('a building icon accompanies the seated footprint name without duplicating it', () => {
  const library: CampusSceneElement = { ...fixture('Library', 'library', { x: 100, y: 100 }), kind: 'building',
    geometry: { type: 'polygon', points: [{ x: 100, y: 100 }, { x: 260, y: 100 }, { x: 260, y: 250 }, { x: 100, y: 250 }] } };
  const footprint = { x: 180, y: 175, width: 70, height: 13, id: library.id };
  const [marker] = layoutDraftAssetMarkers({ ...layout, elements: [library], footprintLabels: [footprint] });
  assert.equal(marker?.glyph, 'library');
  assert.equal(marker?.label, undefined);
  assert.ok(marker!.anchor.y + DRAFT_MARKER_RADIUS < footprint.y - footprint.height / 2);
});

test('draft hit testing follows the visible symbol and offset name at the live camera position', () => {
  const computer = fixture('Computer', 'computer', { x: 120, y: 200 });
  const markers = layoutDraftAssetMarkers({ ...layout, elements: [computer] });
  const [marker] = markers;
  assert.ok(marker?.label);
  const camera = { x: 45, y: 18, scale: 1.2 };
  const geometry = projectDraftAssetMarker(marker, camera, layout.size, layout.viewport.scale);
  assert.ok(geometry.visible && geometry.label);
  assert.equal(pickDraftAssetMarker(markers, geometry.center, camera, layout.size, layout.viewport.scale), computer.id);
  assert.equal(pickDraftAssetMarker(markers, geometry.label, camera, layout.size, layout.viewport.scale), computer.id);
  assert.equal(pickDraftAssetMarker(markers, computer.geometry.points[0]!, camera, layout.size, layout.viewport.scale), null);
});

test('clipped labels and zoom-hidden draft symbols cannot consume canvas taps', () => {
  const computer = fixture('Computer', 'computer', { x: 120, y: 200 });
  const markers = layoutDraftAssetMarkers({ ...layout, elements: [computer] });
  const [marker] = markers;
  assert.ok(marker?.label);
  const camera = { x: 310, y: 0, scale: 1 };
  const size = { ...layout.size, rightInset: 32 };
  const geometry = projectDraftAssetMarker(marker, camera, size, layout.viewport.scale);
  assert.equal(geometry.label, null);
  assert.equal(pickDraftAssetMarker(markers, geometry.center, camera, size, layout.viewport.scale), computer.id);
  assert.equal(pickDraftAssetMarker(markers, { x: geometry.center.x + marker.label.x, y: geometry.center.y }, camera, size, layout.viewport.scale), null);
  const zoom = { x: 0, y: 0, scale: .65 };
  assert.equal(pickDraftAssetMarker(markers, { x: 78, y: 130 }, zoom, layout.size, layout.viewport.scale), null);
});
