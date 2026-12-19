import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusSceneElement } from '../../packages/contracts/src/campus-scenes/types';
import { layoutSceneLabels } from '../../packages/contracts/src/campus-scenes/sceneLabels';
import { layoutSceneDraftPlanLabels, layoutSceneInteriorLabels } from '../src/features/campus/CampusSceneInteriorLabels';

const room = (id: string, label: string, x: number, width: number): CampusSceneElement => ({
  id, label, kind: 'room', space_id: id, floor_id: 'floor', review_state: 'reviewed',
  geometry: { type: 'polygon', points: [{ x, y: 110 }, { x: x + width, y: 110 }, { x: x + width, y: 180 }, { x, y: 180 }] },
});
// The real 11px campus font measures Class 6A at 49px, beyond the old
// 46.4px character estimate. This test supplies the rendering-side measure.
const measure = (value: string) => value.length * 6.5;
const frame = { viewport: { x: 0, y: 0, scale: 1 }, size: { width: 393, height: 430, topInset: 90 }, unit: 20, measure };

test('floor-fit labels retain the distinct classroom numbers and reserve their measured width', () => {
  const elements = [room('a', 'Class 6A', 25, 78), room('b', 'Class 6B', 110, 78), room('c', 'Class 10A', 195, 78)];
  const labels = layoutSceneInteriorLabels({ ...frame, elements });
  assert.equal(labels.length, 3);
  for (const { id, name, lines, width } of labels) {
    assert.equal(name, elements.find(element => element.id === id)!.label);
    assert.equal(lines.join(' '), name);
    assert.ok(lines.every(line => measure(line) <= width));
    assert.ok(!lines.some(line => line.includes('…')));
  }
});

test('a narrow two-line room label keeps the identifying suffix when the category is too wide', () => {
  const element = room('lab', 'Classroom 10B', 40, 64);
  const labels = layoutSceneInteriorLabels({ ...frame, elements: [element] });
  assert.equal(labels.length, 1);
  assert.equal(labels[0]!.name, 'Classroom 10B');
  assert.equal(labels[0]!.lines.at(-1), '10B');
  assert.ok(labels[0]!.lines.every(line => measure(line) <= labels[0]!.width));
});

test('selected names use the actual font width and stay within the bubble', () => {
  const element = room('chosen', 'Academic Block', 100, 100);
  const wideMeasure = (value: string) => value.length * 9;
  const [label] = layoutSceneLabels([element], '2d', 1, frame.viewport, frame.size, element.id, wideMeasure);
  assert.ok(label);
  assert.equal(label.lines.join(' '), element.label);
  assert.ok(label.lines.every(line => wideMeasure(line) <= label.width - 22));
  assert.ok(label.x + label.width <= frame.size.width - 8);
});

test('the selected name moves away from a tappable issue badge, or yields when space is exhausted', () => {
  const element = room('chosen', 'Academic Block', 100, 100);
  const [original] = layoutSceneLabels([element], '2d', 1, frame.viewport, frame.size, element.id, measure);
  const badge = { x: original!.x + original!.width / 2 - 27, y: original!.y, width: 54, height: 30 };
  const [moved] = layoutSceneLabels([element], '2d', 1, frame.viewport, frame.size, element.id, measure, [badge]);
  assert.ok(moved);
  assert.ok(moved!.x + moved!.width + 4 <= badge.x || badge.x + badge.width + 4 <= moved!.x
    || moved!.y + moved!.height + 4 <= badge.y || badge.y + badge.height + 4 <= moved!.y);
  const covered = { x: 0, y: 0, width: frame.size.width, height: frame.size.height };
  assert.deepEqual(layoutSceneLabels([element], '2d', 1, frame.viewport, frame.size, element.id, measure, [covered]), []);
});

test('draft labels still avoid selected geometry and room labels respect tiny footprints and control insets', () => {
  const small = room('tiny', 'Tiny room', 15, 45), visible = room('open', 'Open room', 100, 88);
  const elements = [small, visible], before = structuredClone(elements);
  assert.deepEqual(layoutSceneInteriorLabels({ ...frame, elements, selectedId: visible.id }), []);
  assert.deepEqual(layoutSceneInteriorLabels({ ...frame, elements }).map(label => label.id), [visible.id]);
  const building: CampusSceneElement = { ...visible, kind: 'building' };
  assert.deepEqual(layoutSceneDraftPlanLabels({ ...frame, elements: [building], selectionBox: { x: 98, y: 108, width: 92, height: 74 } }), []);
  assert.deepEqual(elements, before);
});
