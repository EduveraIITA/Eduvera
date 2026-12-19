import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusSceneDirectory } from '../../packages/contracts/src/campus-scenes/contracts';
import { todayPublishedCampus } from '../src/lib/today-campus';

const directory: CampusSceneDirectory = { can_edit: true, campuses: [
  { id: 'first', name: 'Main', code: 'MAIN', is_primary: true, has_published_scene: false },
  { id: 'second', name: 'Branch', code: 'BR', has_published_scene: true },
] };

test('Today chooses an available published scene in all-campus view and respects exact choice', () => {
  assert.equal(todayPublishedCampus(directory, null)?.id, 'second');
  assert.equal(todayPublishedCampus(directory, 'first'), undefined);
  assert.equal(todayPublishedCampus(directory, 'wrong'), undefined);
  assert.equal(todayPublishedCampus(directory, 'second')?.id, 'second');
});
test('legacy directory rows require subsequent publication confirmation; ambiguous identity is ignored', () => {
  const legacy = { ...directory, campuses: directory.campuses.map(({ has_published_scene, ...row }) => row) };
  assert.equal(todayPublishedCampus(legacy, null)?.id, 'first');
  assert.equal(todayPublishedCampus({ ...directory, campuses: [...directory.campuses, directory.campuses[1]!] }, null), undefined);
});
