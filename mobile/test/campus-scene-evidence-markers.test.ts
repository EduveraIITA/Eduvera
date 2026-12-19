import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusSceneElement } from '../../packages/contracts/src/campus-scenes/types';
import type { SceneEvidenceMarker } from '../../packages/contracts/src/campus-scenes/sceneEvidence.types';
import { placeSceneMarkers, sceneEvidenceBadge } from '../../packages/contracts/src/campus-scenes/sceneEvidencePlacement';

const room: CampusSceneElement = { id: 'classroom', label: 'Class 6A', kind: 'room', space_id: 'classroom', floor_id: 'floor', review_state: 'reviewed',
  geometry: { type: 'polygon', points: [{ x: 100, y: 120 }, { x: 180, y: 120 }, { x: 180, y: 200 }, { x: 100, y: 200 }] } };
const marker: SceneEvidenceMarker = { id: 'planned', elementId: room.id, dimension: 'expected', count: 1, label: 'Planned activity', summary: '24 scheduled participants, recorded capacity 30.', plannedLoad: {expectedCount: 24, capacity: 30} };
const measure = (value: string) => value.length * 7.4;
const camera = {x: 0, y: 0, scale: 1};

test('planned capacity shows the exact measured ratio with room for the symbol and tap geometry', () => {
  const badge = sceneEvidenceBadge(marker, measure);
  assert.equal(badge.text, '24/30');
  assert.ok(badge.width >= measure(badge.text) + 36);
  assert.ok(badge.textCenterX + measure(badge.text)/2 <= badge.width/2 - 7);
  const first = placeSceneMarkers([marker], [room], '2d', 1, camera, {width: 393, height: 500}, null, measure)[0]!;
  const zoomed = placeSceneMarkers([marker], [room], '2d', 1, {x: 5, y: 12, scale: 1.5}, {width: 393, height: 500}, null, measure)[0]!;
  assert.equal(first.width, badge.width);
  assert.equal(first.width, zoomed.width);
  assert.notEqual(first.anchor.x, zoomed.anchor.x);
});

test('mixed issues and capacity pressure preserve established issue counts and warning geometry', () => {
  const mixed: SceneEvidenceMarker = {...marker, tone: 'fault', count: 4};
  const pressured: SceneEvidenceMarker = {...marker, plannedLoad: {expectedCount: 34, capacity: 30}, plannedCapacityPressure: {expectedCount: 34, capacity: 30}};
  assert.deepEqual(sceneEvidenceBadge(mixed, measure), {text:'4',width:54,textCenterX:7,ratio:false});
  assert.deepEqual(sceneEvidenceBadge(pressured, measure), {text:'1',width:70,textCenterX:-5,ratio:false});
  assert.equal(sceneEvidenceBadge({...mixed, count: 120}, measure).text, '99+');
  assert.equal(sceneEvidenceBadge({...mixed, count: 3, issueCount: 1}, measure).text, '1');
  assert.equal(sceneEvidenceBadge({...mixed, count: 136, issueCount: 105}, measure).text, '99+');
  assert.equal(sceneEvidenceBadge({...marker, count: 4, issueCount: 1}, measure).text, '24/30');
});

test('colliding planned load badges reserve their larger geometry and yield to issues when space is exhausted', () => {
  const fault = {...marker, id: 'z-fault', tone: 'fault' as const, count: 4};
  const placements = placeSceneMarkers([marker, fault], [room], '2d', 1, camera, {width:393,height:500}, null, measure);
  assert.equal(placements[0]!.marker.id, fault.id);
  assert.ok(Math.abs(placements[0]!.y-placements[1]!.y)>=44);
  const compact = placeSceneMarkers([marker, fault], [room], '2d', 1, camera, {width:393,height:170,topInset:35}, null, measure);
  assert.deepEqual(compact.map(item=>item.marker.id),[fault.id]);
});
