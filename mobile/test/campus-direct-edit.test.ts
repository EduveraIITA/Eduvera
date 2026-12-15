import assert from 'node:assert/strict';
import test from 'node:test';
import { signedSceneArea } from '../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { CampusSceneDocument, CampusSceneElement } from '../../packages/contracts/src/campus-scenes/types';
import { campusEditBox, campusEditLimits, campusRotationCenter, campusRotationPoints, campusTransformBox, placeCampusElement, rotateCampusElement, rotateCampusPoints, transformCampusElement } from '../src/lib/campus-direct-edit';

const scene: CampusSceneDocument = {
  schema_version: 1,
  name: 'Campus',
  bounds: { width: 100, height: 100, unit: 'metres' },
  source: { kind: 'manual', label: 'Reviewed drawing' },
  elements: [],
};

const building: CampusSceneElement = {
  id: 'library',
  kind: 'building',
  label: 'Library',
  space_id: 'linked-library',
  floor_id: null,
  review_state: 'reviewed',
  geometry: { type: 'polygon', points: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 25 }, { x: 10, y: 25 }] },
};

test('a new footprint is centered on the chosen map point and clamped at an edge', () => {
  const moved = placeCampusElement(building, { x: 81, y: 61 }, scene);
  assert.deepEqual(campusEditBox(moved, scene), { x: 71, y: 53.5, width: 20, height: 15 });
  assert.deepEqual(campusEditBox(placeCampusElement(building, { x: 99, y: 2 }, scene), scene), { x: 80, y: 0, width: 20, height: 15 });
  assert.equal(moved.space_id, building.space_id);
  assert.equal(moved.review_state, 'needs_review');
  assert.equal(building.review_state, 'reviewed');
});

test('move keeps the shape and no visible change keeps the original reviewed element', () => {
  const moved = transformCampusElement(building, scene, 'move', { x: -500, y: 500 });
  assert.deepEqual(campusEditBox(moved, scene), { x: 0, y: 85, width: 20, height: 15 });
  assert.equal(moved.review_state, 'needs_review');
  assert.equal(transformCampusElement(building, scene, 'move', { x: 0, y: 0 }), building);
  assert.equal(transformCampusElement(building, scene, 'se', { x: Infinity, y: 0 }), building);
  assert.equal(transformCampusElement({ ...moved, review_state: 'reviewed' }, scene, 'move', { x: -100, y: 100 }).review_state, 'reviewed');
});

test('corner preview matches committed footprint and preserves the opposite corner', () => {
  const delta = { x: -20, y: -15 };
  const predicted = campusTransformBox(campusEditBox(building, scene), campusEditLimits(building, scene), 'nw', delta);
  const resized = transformCampusElement(building, scene, 'nw', delta);
  assert.deepEqual(campusEditBox(resized, scene), predicted);
  assert.deepEqual(resized.geometry.points[2], building.geometry.points[2]);
  assert.equal(predicted.x, 0);
  assert.equal(predicted.width, 30);
  assert.equal(predicted.height, 22.5);
});

test('a flat path resizes along its own axis and cannot collapse or gain another axis', () => {
  const path: CampusSceneElement = {
    ...building, kind: 'path',
    navigation: { walkable: true, accessible: false, status: 'open', start_space_id: null, end_space_id: null },
    geometry: { type: 'polyline', points: [{ x: 10, y: 10 }, { x: 30, y: 10 }] },
  };
  assert.equal(transformCampusElement(path, scene, 'se', { x: 0, y: 5 }), path);
  const edited = transformCampusElement(path, scene, 'se', { x: -100, y: 10 });
  assert.equal(edited.geometry.points[1]?.y, 10);
  assert.ok(edited.geometry.points[1]!.x > 10);
  assert.deepEqual(edited.navigation, path.navigation);
});

test('rotated fixture resizing preserves rotation, proportion, position and holding link', () => {
  const fixture: CampusSceneElement = {
    ...building, kind: 'fixture', asset_key: 'desk', width: 8, depth: 4, rotation_deg: 45,
    holding_id: 'resource', geometry: { type: 'point', points: [{ x: 35, y: 35 }] },
  };
  const box = campusEditBox(fixture, scene);
  const delta = { x: box.width / 2, y: box.height / 2 };
  const predicted = campusTransformBox(box, campusEditLimits(fixture, scene), 'se', delta);
  const resized = transformCampusElement(fixture, scene, 'se', delta);
  const actual = campusEditBox(resized, scene);
  for (const dimension of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(actual[dimension] - predicted[dimension]) < 1e-10);
  assert.equal(resized.width, 12);
  assert.equal(resized.depth, 6);
  assert.equal(resized.rotation_deg, 45);
  assert.equal(resized.holding_id, 'resource');
});

test('point width limits work across large campuses and default sizes use scene units', () => {
  const tree: CampusSceneElement = {
    ...building, kind: 'tree', asset_key: 'tree_palm', geometry: { type: 'point', points: [{ x: 25, y: 25 }] },
  };
  const largeScene = { ...scene, bounds: { width: 50000, height: 50000, unit: 'relative' as const } };
  assert.equal(campusEditBox(tree, largeScene).width, 1800);
  const largeTree = placeCampusElement(tree, { x: 15000, y: 15000 }, largeScene);
  const resized = transformCampusElement(largeTree, largeScene, 'se', { x: 40000, y: 40000 });
  assert.equal(resized.width, 10000);
  assert.equal(campusEditBox(resized, largeScene).width, 10000);
});

test('a narrow polygon stays above the scene validator minimum area when shrunk', () => {
  const narrow: CampusSceneElement = {
    ...building,
    geometry: { type: 'polygon', points: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 10.001 }] },
  };
  const resized = transformCampusElement(narrow, scene, 'se', { x: -90, y: 0 });
  assert.ok(Math.abs(signedSceneArea(resized.geometry.points)) > .0000005);
  assert.ok(campusEditBox(resized, scene).width < campusEditBox(narrow, scene).width);
});

test('rotation preserves a polygon’s shape, anchor and place link', () => {
  const center = campusRotationCenter(campusEditBox(building, scene));
  const rotated = rotateCampusElement(building, scene, 90);
  assert.deepEqual(rotated.geometry.points, [{ x: 27.5, y: 7.5 }, { x: 27.5, y: 27.5 }, { x: 12.5, y: 27.5 }, { x: 12.5, y: 7.5 }]);
  assert.deepEqual(campusRotationCenter(campusEditBox(rotated, scene)), center);
  assert.equal(signedSceneArea(rotated.geometry.points), signedSceneArea(building.geometry.points));
  assert.equal(rotated.space_id, building.space_id);
  assert.equal(rotated.review_state, 'needs_review');
});

test('an out-of-bounds rotation preserves the original and the preview rejects it', () => {
  const nearEdge = placeCampusElement(building, { x: 20, y: 0 }, scene);
  const center = campusRotationCenter(campusEditBox(nearEdge, scene));
  assert.equal(rotateCampusPoints(nearEdge.geometry.points, center, scene.bounds, 90), null);
  assert.equal(rotateCampusElement(nearEdge, scene, 90), nearEdge);
  assert.equal(rotateCampusElement(building, scene, 360), building);
  assert.equal(rotateCampusElement(building, scene, Infinity), building);
});

test('rotation turns an orientable fixture in place and leaves a circular tree alone', () => {
  const fixture: CampusSceneElement = {
    ...building, asset_key: 'desk', kind: 'fixture', width: 8, depth: 4, rotation_deg: 155, holding_id: 'resource',
    geometry: { type: 'point', points: [{ x: 35, y: 35 }] },
  };
  const rotated = rotateCampusElement(fixture, scene, 45);
  assert.equal(rotated.rotation_deg, -160);
  assert.deepEqual(rotated.geometry, fixture.geometry);
  assert.equal(rotated.holding_id, fixture.holding_id);
  const tree: CampusSceneElement = { ...fixture, kind: 'tree', asset_key: 'tree_palm' };
  assert.equal(campusRotationPoints(tree, scene), null);
  assert.equal(rotateCampusElement(tree, scene, 90), tree);
});
