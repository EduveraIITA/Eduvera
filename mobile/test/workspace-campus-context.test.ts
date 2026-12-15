import assert from 'node:assert/strict';
import test from 'node:test';
import { committedWorkspaceCampus, workspaceCampusForView } from '../src/lib/workspace-campus-context';

const north = '4b426ac1-8c2a-4849-a87f-ec25f723ba47';
const south = '5d36e472-e229-42a9-a787-4dd4a3b1de12';
const campuses = [{ id: north, name: 'North' }, { id: south, name: 'South' }];

test('unscoped destinations inherit the branch while exact links keep their campus', () => {
  assert.equal(workspaceCampusForView(new URLSearchParams(), north), north);
  const exact = new URLSearchParams({ campus_id: south });
  assert.equal(workspaceCampusForView(exact, north), south);
  assert.equal(workspaceCampusForView(new URLSearchParams(), north, false), '');
  assert.equal(workspaceCampusForView(exact, north, false), south);
});

test('shared views update together and retain their own fallback when reloaded', () => {
  const shared = new URLSearchParams({ campus_id: north, campus_context: '1' });
  assert.equal(workspaceCampusForView(shared, south), south);
  assert.equal(workspaceCampusForView(shared, ''), '');
  assert.equal(workspaceCampusForView(shared, undefined), north);
  assert.equal(workspaceCampusForView(shared, south, false), north);
  shared.append('campus_id', south);
  assert.equal(workspaceCampusForView(shared, south), undefined);
});

test('uncommitted, conflicting and out-of-scope selections never update the shared campus', () => {
  const pending = { marker: '2', campusId: south };
  const href = `/work?campus_id=${south}&campus_context=2`;
  assert.equal(committedWorkspaceCampus(`/today?campus_id=${south}&campus_context=1`, pending, campuses), undefined);
  assert.equal(committedWorkspaceCampus(`/work?campus_id=${north}&campus_context=2`, pending, campuses), undefined);
  assert.equal(committedWorkspaceCampus(href, pending, [campuses[0]!]), undefined);
  assert.equal(committedWorkspaceCampus(href + '&campus_context=3', pending, campuses), undefined);
  assert.equal(committedWorkspaceCampus(href, pending, campuses), south);
  assert.equal(committedWorkspaceCampus('/work?campus_context=3', { marker: '3', campusId: '' }, campuses), '');
  assert.equal(committedWorkspaceCampus('/work?campus_context=3&campus_id=undefined', { marker: '3', campusId: '' }, campuses), '');
  assert.equal(committedWorkspaceCampus('/work?campus_context=3&campus_id=' + north, { marker: '3', campusId: '' }, campuses), undefined);
});
