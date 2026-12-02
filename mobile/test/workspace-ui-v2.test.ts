import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  parseUiCapabilityAdmission, parseUiCapabilityContext, parseUiCapabilityReceipt, parseUiCapabilityReceiptSubmission,
  readWorkspaceUiCapabilityRun, workspaceUiCommandInputMaterial,
} from '../../packages/contracts/src/workspace-ui-v2';
import { parseWorkspaceUiResult, readWorkspaceUiRun, type WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';

const id = randomUUID;
const scope = 'a'.repeat(64);
const definition = { id: 'timetable-teaching', revision: 1, variant: 'teaching-day' };
const owner = { definition, instance: id(), scope, registrationEpoch: 1 };
const destination = { ...owner, instance: id(), registrationEpoch: 2 };
const policy = { contextId: id(), revision: 2, grant: id() };
const snapshot = { id: id(), owner: destination, revision: id(), observedAt: '2026-12-02T12:00:00.000Z', readiness: 'ready',
  values: { date: { kind: 'calendar_day', date: '2026-12-03' }, name: { kind: 'matches_requested_value', matches: true } } };
const basis = { version: '2', threadId: id(), runId: id(), step: 1, callId: id(), action: definition, inputHash: 'b'.repeat(64), policy,
  source: { owner, observationId: id(), revision: id(), observedAt: '2026-12-02T11:59:59.000Z' } };

test('v2 is an independently strict branch and carries only bounded observations', () => {
  const context = { version: '2', catalogueRevision: 'manifest-3', origin: 'https://thatcampus.example', policy, active: snapshot };
  assert.ok(parseUiCapabilityContext(context));
  assert.equal(parseUiCapabilityContext({ ...context, version: '1' }), undefined);
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2' })?.stepReceipts, '2');
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2', reviewRequests: '1' })?.reviewRequests, '1');
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2', reviewRequests: '2' })?.reviewRequests, '2');
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2', reviewRequests: '3' })?.reviewRequests, '3');
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2', reviewRequests: '4' })?.reviewRequests, '4');
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2', reviewRequests: '5' })?.reviewRequests, '5');
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '2', reviewRequests: '6' }), undefined);
  assert.equal(parseUiCapabilityContext({ ...context, reviewRequests: '1' }), undefined);
  assert.equal(parseUiCapabilityContext({ ...context, stepReceipts: '1' }), undefined);
  assert.equal(parseUiCapabilityContext({ ...context, origin: context.origin + '/route' }), undefined);
  assert.equal(parseUiCapabilityContext({ ...context, active: { ...snapshot, values: { name: 'Unredacted draft contents' } } }), undefined);
  assert.equal(parseUiCapabilityContext({ ...context, policy: { ...policy, revision: -1 } }), undefined);
  assert.ok(parseWorkspaceUiResult({ id: id(), status: 'stopped' }));
  assert.equal(parseUiCapabilityReceipt({ id: id(), status: 'stopped' }), undefined);
});

test('v2 uses mutually exclusive local, monitored and review admission shapes', () => {
  const local = { admitted: true }, effect = { kind: 'homework_completion', commandId: id(), expectedCompleted: false, completionRevision: null };
  const monitored = { ...local, effect };
  const review = { kind: 'campus_creation', actionId: id(), name: 'North Campus', expiresAt: '2026-12-02T12:00:00.000Z' };
  assert.deepEqual(parseUiCapabilityAdmission({ ...local, review }, 'review_request'), { ...local, review });
  assert.equal(parseUiCapabilityAdmission({ ...local, review }, false), undefined);
  const diary = { kind:'diary_acknowledgement', actionId:id(), itemId:id(), studentId:id(),
    sourceRevision:'c'.repeat(64), expiresAt:review.expiresAt };
  assert.equal(parseUiCapabilityAdmission({ ...local, review:diary }, 'review_request', '1'), undefined);
  assert.deepEqual(parseUiCapabilityAdmission({ ...local, review:diary }, 'review_request', '2'), { ...local, review:diary });
  assert.deepEqual(parseUiCapabilityAdmission({ ...local, review }, 'review_request', '2'), { ...local, review });
  const report = { kind:'report_release_review',actionId:id(),batchId:id(),expectedRevision:2,
    note:'Checked the exact learner outcome.\n'.repeat(16).trim(),expiresAt:review.expiresAt };
  assert.equal(parseUiCapabilityAdmission({ ...local,review:report },'review_request','2'),undefined);
  assert.deepEqual(parseUiCapabilityAdmission({ ...local,review:report },'review_request','3'),{ ...local,review:report });
  assert.equal(parseUiCapabilityAdmission({ ...local,review:{...report,expectedRevision:0} },'review_request','3'),undefined);
  assert.equal(parseUiCapabilityAdmission({ ...local,review:{...report,note:'x'.repeat(1001)} },'review_request','3'),undefined);
  const repair = {kind:'facilities_report',actionId:id(),location:'Synthetic classroom',problem:'Check the synthetic switch',intakeRevision:1,expiresAt:review.expiresAt};
  assert.deepEqual(parseUiCapabilityAdmission({...local,review:repair},'review_request','4'),{...local,review:repair});
  assert.equal(parseUiCapabilityAdmission({...local,review:repair},'review_request','3'),undefined);
  assert.equal(parseUiCapabilityAdmission({...local,review:{...repair,reporterId:id()}},'review_request','4'),undefined);
  assert.deepEqual(parseUiCapabilityAdmission({...local,review:report},'review_request','4'),{...local,review:report});
  assert.equal(parseUiCapabilityAdmission({ ...local, review:{...diary, sourceRevision:'stale'} }, 'review_request', '2'), undefined);
  assert.equal(parseUiCapabilityAdmission({ ...local, review:{...diary, name:'unexpected private data'} }, 'review_request', '2'), undefined);
  assert.equal(parseUiCapabilityAdmission({ ...monitored, review }, 'review_request'), undefined);
  assert.equal(parseUiCapabilityAdmission({ ...local, review: { ...review, name: ' North Campus' } }, 'review_request'), undefined);
  assert.deepEqual(parseUiCapabilityAdmission(local, false), local);
  assert.deepEqual(parseUiCapabilityAdmission(monitored, true), monitored);
  assert.equal(parseUiCapabilityAdmission(local, true), undefined);
  assert.equal(parseUiCapabilityAdmission(monitored, false), undefined);
  assert.equal(parseUiCapabilityAdmission({ ...monitored, effect: { ...effect, completionRevision: 'unknown' } }, true), undefined);
});

test('verified receipts need exact fresh destination with a finished execution', () => {
  const receipt = { ...basis, destination, status: 'verified', execution: 'finished', verification: 'passed', after: snapshot };
  assert.ok(parseUiCapabilityReceipt(receipt));
  assert.equal(parseWorkspaceUiResult(receipt), undefined);
  assert.equal(parseUiCapabilityReceipt({ ...receipt, execution: 'started' }), undefined);
  assert.equal(parseUiCapabilityReceipt({ ...receipt, after: { ...snapshot, revision: basis.source.revision } }), undefined);
  assert.equal(parseUiCapabilityReceipt({ ...receipt, after: { ...snapshot, owner } }), undefined);
  assert.equal(parseUiCapabilityReceipt({ ...receipt, after: { ...snapshot, readiness: 'loading' } }), undefined);
  assert.equal(parseUiCapabilityReceipt({ ...receipt, after: { ...snapshot, observedAt: '2026-12-02T11:00:00.000Z' } }), undefined);
});

test('stopping may retain correlated evidence and uncertainty cannot claim nothing was started', () => {
  assert.ok(parseUiCapabilityReceipt({ ...basis, destination, status: 'stopped', execution: 'finished', verification: 'inconclusive', after: snapshot }));
  assert.equal(parseUiCapabilityReceipt({ ...basis, status: 'uncertain', execution: 'not_started', verification: 'inconclusive' }), undefined);
  assert.ok(parseUiCapabilityReceipt({ ...basis, status: 'blocked_before_dispatch', execution: 'not_started', verification: 'inconclusive' }));
  assert.equal(parseUiCapabilityReceipt({ ...basis, status: 'blocked_before_dispatch', execution: 'finished', verification: 'inconclusive' }), undefined);
});

test('full v2 managed commands correlate the AG-UI call independently of the legacy branch', () => {
  const command: WorkspaceUiCommand = {
    id: id(), kind: 'act', feature: 'timetable.schedule', observationRevision: id(), controlId: 'date', value: '2026-12-03',
  };
  const material = workspaceUiCommandInputMaterial(command);
  assert.equal(material, JSON.stringify({ controlId: 'date', feature: 'timetable.schedule', kind: 'act',
    observationRevision: command.observationRevision, value: '2026-12-03' }));
  assert.equal(workspaceUiCommandInputMaterial({ ...command, id: id() }), material);
  const packet = { version: '2', step: 2, action: { id: 'workspace.act', revision: 1, variant: command.feature },
    inputHash: createHash('sha256').update(material).digest('hex'), policy, command };
  const batch = (tool: string, argument: unknown) => ({ version: '1.0', events: [
    { type: 'RUN_STARTED', threadId: basis.threadId, runId: basis.runId },
    { type: 'TOOL_CALL_START', toolCallId: command.id, toolCallName: tool },
    { type: 'TOOL_CALL_ARGS', toolCallId: command.id, delta: JSON.stringify(argument) },
    { type: 'TOOL_CALL_END', toolCallId: command.id },
    { type: 'RUN_FINISHED', threadId: basis.threadId, runId: basis.runId, outcome: { type: 'success', pendingToolCallIds: [command.id] } },
  ] });
  const parse = (tool: string, payload: unknown) => readWorkspaceUiCapabilityRun(batch(tool, payload), basis.threadId, basis.runId);
  assert.deepEqual(parse('workspace_ui_v2', packet), { type: 'command', step: packet });
  assert.equal(parse('workspace_ui_v2', { ...packet, command: { ...command, id: id() } }), undefined);
  assert.equal(parse('workspace_ui_v2', { ...packet, action: { ...packet.action, variant: 'other' } }), undefined);
  assert.equal(parse('workspace_ui_v2', { ...packet, version: '1' }), undefined);
  assert.equal(parse('workspace_ui', packet), undefined);
  assert.equal(readWorkspaceUiRun(batch('workspace_ui_v2', packet), basis.threadId, basis.runId), undefined);
});

test('step receipts correlate the safe projection and retain blocked destination evidence as partial', () => {
  const receipt = { ...basis, destination, status: 'verified', execution: 'finished', verification: 'passed', after: snapshot };
  const workspace = { feature: basis.action.variant, href: '/areas/timetable', revision: snapshot.revision, title: 'Timetable',
    controls: [{ id: 'date', label: 'Date', enabled: true, kind: 'date', value: '2026-12-03' },
      { id: 'search', label: 'Search', enabled: true, kind: 'text' }] };
  const submission = { root_id: id(), receipt, workspace };
  assert.ok(parseUiCapabilityReceiptSubmission(submission));
  assert.equal(parseUiCapabilityReceiptSubmission({ root_id: submission.root_id, receipt }), undefined);
  assert.equal(parseUiCapabilityReceiptSubmission({ ...submission, workspace: { ...workspace, revision: id() } }), undefined);
  assert.equal(parseUiCapabilityReceiptSubmission({ ...submission, workspace: { ...workspace,
    controls: [workspace.controls[0], { ...workspace.controls[1], value: 'Unsaved private draft' }] } }), undefined);
  assert.equal(parseUiCapabilityReceiptSubmission({ ...submission, receipt: { ...receipt, after: { ...snapshot,
    values: { date: { kind: 'calendar_day', date: '2026-12-04' } } } } }), undefined);
  const partial = { ...receipt, status: 'partial', verification: 'inconclusive', after: { ...snapshot, readiness: 'blocked' } };
  assert.ok(parseUiCapabilityReceiptSubmission({ ...submission, receipt: partial }));
  assert.equal(parseUiCapabilityReceiptSubmission({ ...submission, receipt: { ...partial, after: snapshot } }), undefined);
});
