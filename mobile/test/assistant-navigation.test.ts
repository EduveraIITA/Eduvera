import assert from 'node:assert/strict';
import test from 'node:test';
import { assistantOfflineOpenRequest, assistantWorkspaceContext, takeAutomaticAssistantDestination, type AssistantNavigationAdmission } from '../src/lib/assistant-navigation';
import { parseAssistantStatus, parseAssistantThread } from '../src/lib/assistant-policy';
import { restoreAssistantCommand, validAssistantCommand } from '../src/lib/assistant-command';

const threadId = '10000000-0000-4000-8000-000000000001';
const runId = '10000000-0000-4000-8000-000000000002';
const clientId = '10000000-0000-4000-8000-000000000003';
const destination = { key: 'nav_01234567890123456789', label: 'Calendar', href: '/areas/calendar' };
const result = { version: '1', thread_id: threadId, run_id: runId, client_id: clientId, mode: 'open', destinations: [destination] } as const;
const navigation = { ...result, destinations: [...result.destinations] };

test('screen context carries only a negotiated stable view key and excludes private selectors', () => {
  assert.equal(assistantWorkspaceContext(undefined,'/areas/calendar'),undefined);
  assert.equal(assistantWorkspaceContext('2','/areas/calendar'),undefined);
  assert.deepEqual(assistantWorkspaceContext('1','/areas/messages/assignments?scope=person&person_id=secret&draft=secret'),
    { version: '1', screen_key: '/areas/messages/assignments|scope:person' });
  assert.deepEqual(assistantWorkspaceContext('1','/areas/people/records?student=' + threadId + '&search=private'),
    { version: '1', screen_key: '/areas/people/records|record:student' });
  assert.deepEqual(assistantWorkspaceContext('1','/areas/fees/ledger?invoice=' + threadId),
    { version: '1', screen_key: '/areas/fees/ledger' });
  assert.deepEqual(assistantWorkspaceContext('1','/areas/calendar?surface=manage&source=' + threadId),
    { version: '1', screen_key: '/areas/calendar|surface:manage' });
  assert.deepEqual(assistantWorkspaceContext('1','/areas/assistant/conversation?thread=' + runId),{ version: '1' });
});

test('a provider outage permits only the advertised, bounded screen request affordance', () => {
  assert.equal(assistantOfflineOpenRequest(' Open Calendar. '),true);
  for (const value of ['open','Explain Calendar', 'reopen Attendance', 'Open Calendar\nMark every item', `Open ${'x'.repeat(121)}`]) {
    assert.equal(assistantOfflineOpenRequest(value),false);
  }
});

test('only the current fresh admitted navigation is consumed once', () => {
  let live = true;
  const accepted: AssistantNavigationAdmission = { threadId,runId,clientId,claimed: false,
    assertCurrent() { if (!live) throw new Error('Closed, stopped, or switched screens'); },
  };
  for (const other of [{ ...navigation,run_id: threadId },{ ...navigation,client_id: runId },
      { ...navigation,thread_id: runId }, { ...navigation,mode: 'choices' as const }]) {
    assert.equal(takeAutomaticAssistantDestination(other,accepted,threadId),undefined);
  }
  assert.equal(takeAutomaticAssistantDestination(navigation,null,threadId),undefined,'history and recovery cannot arm automatic navigation');
  assert.equal(takeAutomaticAssistantDestination(navigation,accepted,runId),undefined);
  live = false;
  assert.equal(takeAutomaticAssistantDestination(navigation,accepted,threadId),undefined);
  assert.equal(accepted.claimed,false);
  live = true;
  assert.equal(takeAutomaticAssistantDestination(navigation,accepted,threadId),destination);
  assert.equal(takeAutomaticAssistantDestination(navigation,accepted,threadId),undefined,'strict-mode replay cannot push twice');
});

test('thread and negotiation parsers reject stale ownership, unsafe routes, busy pairing and unknown protocols', () => {
  const status = { provider: 'vertex', model: 'fixture', ready: true, local: false, tools: 1,
    pro_features_enabled: true, confirmation_required: true };
  assert.equal(parseAssistantStatus(status).navigation_protocol,undefined);
  assert.equal(parseAssistantStatus({ ...status,navigation_protocol: '2' }).navigation_protocol,undefined);
  assert.equal(parseAssistantStatus({ ...status,navigation_protocol: '1' }).navigation_protocol,'1');
  const row = { id: runId, question: 'Open Calendar',answer: 'I found Calendar.', status: 'completed', progress: 'Complete',
    provider: 'vertex', model: 'fixture', created_at: '2026-10-29T06:00:00Z', evidence: [], action: null, navigation };
  const detail = (value: unknown) => parseAssistantThread({ id: threadId,title: 'Test navigation',runs: [value] },threadId);
  assert.deepEqual(detail(row).runs[0]?.navigation,navigation);
  for (const invalid of [{ ...row,status: 'running' },{ ...row,action: {} },{ ...row,navigation: { ...navigation,run_id: threadId } },
      { ...row,navigation: { ...navigation,destinations: [{ ...destination,href: 'https://other.example/' }] } }]) {
    assert.throws(() => detail(invalid));
  }
});

test('recovery preserves the submitted safe view context and never accepts an unverified raw route', () => {
  const command = { kind: 'send',threadId,clientId,question: 'Open Calendar',workspaceContext: { version: '1',screen_key: '/work' } };
  assert.equal(validAssistantCommand(command),true);
  assert.deepEqual(restoreAssistantCommand(command),{ ...command,phase: undefined });
  const forged = { ...command,workspaceContext: { ...command.workspaceContext,href: '/areas/fees?person=secret' } };
  assert.equal(validAssistantCommand(forged),false);
  assert.deepEqual(restoreAssistantCommand(forged),{ kind: 'send',threadId,clientId,question: command.question,phase: 'reconcile' });
});
