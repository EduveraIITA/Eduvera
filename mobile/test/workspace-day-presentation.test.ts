import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeWorkspaceManifest } from '../../packages/contracts/src/workspace-normalizer';
import { dailyPriorityWork, workspaceDayAgenda } from '../src/lib/workspace-day-presentation';

function manifest(priority_ids?: readonly string[]) {
  const item = { kind: 'task', title: 'Connected duty', href: '/work', action_label: 'Open', urgency: 'normal' };
  return { revision: 'r1', generated_at: '2026-12-18T20:00:00Z', context: { institution_id: 'campus', actor_user_id: 'member', time_zone: 'UTC', operating_time_zone: 'Asia/Kolkata', local_date: '2026-12-19', environment: { kind: 'live', namespace_id: 'live:campus' } },
    work: { total: 3, items: [{...item,id:'today'}, {...item,id:'future'}, {...item,id:'waiting',direction:'waiting'}], counts: { needs_me: 2, waiting: 1 }, completed: [{id:'closed',title:'Acknowledged',status_label:'Acknowledged'}] },
    today: { now: [], attention: {total:2,overdue:0,due_soon:0}, ...(priority_ids===undefined ? {} : {priority_ids}), horizon_until:'2026-12-26', next: [{id:'today',title:'Workshop',starts_at:'2026-12-18T20:30:00Z'}, {id:'holiday',title:'Holiday',local_date:'2026-12-20'}, {id:'future',title:'Class',starts_at:'2026-12-26T00:00:00Z'}] }, areas: [], more: {setup:[],other:[]}, freshness: {state:'current',as_of:'1:30 AM',source_revision:'r1'} };
}

test('today displays exact daily priorities and operating-zone dated agenda independently of Work', () => {
  const value=normalizeWorkspaceManifest(manifest(['today']));
  assert.deepEqual(dailyPriorityWork(value).map(item=>item.id), ['today']);
  assert.deepEqual(workspaceDayAgenda(value).today.map(item=>item.id), ['today']);
  assert.deepEqual(workspaceDayAgenda(value).future.map(item=>item.day), ['2026-12-20','2026-12-26']);
  assert.equal(value.work.items.length,3);
  assert.equal(value.work.completed?.[0]?.id,'closed');
  assert.deepEqual(dailyPriorityWork(normalizeWorkspaceManifest(manifest())).map(item=>item.id), ['today','future']);
  assert.deepEqual(dailyPriorityWork(normalizeWorkspaceManifest(manifest([]))), []);
});

test('the shared parser rejects foreign, duplicate and waiting priority identities', () => {
  for(const ids of [['unknown'],['today','today'],['waiting']]) assert.throws(()=>normalizeWorkspaceManifest(manifest(ids)));
});
