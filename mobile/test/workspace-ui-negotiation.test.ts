import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import type { AssistantPolicyReference } from '../../packages/contracts/src/assistant-execution-policy';
import { WORKSPACE_UI_CAPABILITY_CATALOGUE, workspaceUiScopeMaterial } from '../../packages/contracts/src/workspace-ui-v2';
import { extractLegacyWorkspaceContext, negotiateWorkspaceUiV2, selectWorkspaceUiProtocol, workspaceUiCapabilityHeaders } from '../src/lib/workspace-ui-negotiation';
import { validAssistantCommand } from '../src/lib/assistant-command';
import { workspaceUiHeaders } from '../src/lib/workspace-ui-exchange';
import { parseAssistantStatus } from '../src/lib/assistant-policy';

const origin = 'https://campus.test';
const threadId = randomUUID();
const policy: AssistantPolicyReference = { version: '1', context_id: randomUUID(), revision: 1,
  client_id: randomUUID(), view_session: randomUUID(), generation: 1, grant_id: randomUUID() };
const reply = { version: '2', catalogueRevision: WORKSPACE_UI_CAPABILITY_CATALOGUE, origin,
  policy: { contextId: policy.context_id, revision: policy.revision, grant: policy.grant_id! } } as const;
const hash = async (value: string) => createHash('sha256').update(value).digest('hex');
const defaults = { threadId, origin, policy, load: async () => reply, assertEligible() {}, hash, active: () => undefined };

test('version selection never treats an unqualified deployment as a compatible one', () => {
  assert.equal(selectWorkspaceUiProtocol(undefined), undefined);
  assert.equal(selectWorkspaceUiProtocol(['1']), '1');
  assert.equal(selectWorkspaceUiProtocol(['1', '2']), '2');
  assert.equal(selectWorkspaceUiProtocol(['2']), '2');
  assert.equal(selectWorkspaceUiProtocol(['3']), undefined);
  assert.equal(selectWorkspaceUiProtocol(['3', '1']), '1');
  assert.equal(selectWorkspaceUiProtocol([]), undefined);
  assert.deepEqual(workspaceUiCapabilityHeaders, { 'X-ThatCampus-UI-Capabilities': '2' });
  assert.deepEqual(workspaceUiHeaders('binding', '1'), { 'x-thatcampus-workspace-ui': 'binding', 'x-thatcampus-workspace-ui-manifest': '1' });
  assert.deepEqual(workspaceUiHeaders('binding', '2'), { 'x-thatcampus-workspace-ui': 'binding', 'X-ThatCampus-UI-Capabilities': '2' });
});

test('the v2 envelope retains bounded campus adapters without admitting mixed durable requests', async () => {
  const legacy = { screen: 'workspace' as const, tools: ['open_virtual_campus' as const], workflow_steps: true as const };
  const context = await negotiateWorkspaceUiV2({ ...defaults, legacy });
  assert.deepEqual(context.legacyCompatibility, { context: { screen: legacy.screen, tools: legacy.tools }, workflowSteps: true, buildingSelection: false });
  assert.deepEqual(extractLegacyWorkspaceContext(context), legacy);
  const command = { kind: 'send', behaviorMode: 'interactive', question: 'Open the workspace map', threadId,
    clientId: randomUUID(), executionPolicy: policy, workspaceBinding: randomUUID(), workspaceUiContext: context };
  assert.ok(validAssistantCommand(command));
  assert.equal(validAssistantCommand({ ...command, uiContext: legacy }), false);
  assert.equal(validAssistantCommand({ ...command, workspaceBinding: undefined }), false);
  assert.equal(validAssistantCommand({ ...command, executionPolicy: { ...policy, grant_id: randomUUID() } }), false);
  assert.equal(validAssistantCommand({ ...command, workspaceUiContext: { ...context, legacyCompatibility: { ...context.legacyCompatibility, context: { ...legacy, extra: 'raw' } } } }), false);
});

test('negotiation binds actual origin, authenticated grant and current catalogue before adding optional projection', async () => {
  const digest = await hash(workspaceUiScopeMaterial(reply.policy));
  const active = { id: randomUUID(), revision: randomUUID(), observedAt: new Date().toISOString(), readiness: 'ready' as const,
    owner: { definition: { id: 'timetable-assigned', revision: 1, variant: 'schedule' }, scope: digest, instance: randomUUID(), registrationEpoch: 3 },
    values: { date: { kind: 'calendar_day' as const, date: '2026-12-03' } } };
  assert.deepEqual(await negotiateWorkspaceUiV2({ ...defaults, async load(path) {
    assert.equal(path, `/api/v1/agent/threads/${threadId}/ui-capabilities?origin=${encodeURIComponent(origin)}`);
    return reply;
  }, active(scope) { assert.equal(scope, digest); return active; } }), { ...reply, active });
  for (const bad of [null, { ...reply, origin: 'https://other.test' }, { ...reply, catalogueRevision: 'other' },
    { ...reply, policy: { ...reply.policy, grant: randomUUID() } }, { ...reply, active }]) {
    await assert.rejects(negotiateWorkspaceUiV2({ ...defaults, load: async () => bad }), /did not confirm/);
  }
  await assert.rejects(negotiateWorkspaceUiV2({ ...defaults, active: () => ({ ...active, owner: { ...active.owner, scope: 'f'.repeat(64) } }) }), /could not be verified/);
});

test('v2 step receipts require their own exact server acknowledgement before submission', async () => {
  const advanced = { ...reply, stepReceipts: '2' } as const;
  assert.deepEqual(await negotiateWorkspaceUiV2({ ...defaults, stepReceipts: '2', async load(path) {
    assert.equal(path, `/api/v1/agent/threads/${threadId}/ui-capabilities?origin=${encodeURIComponent(origin)}&step_receipts=2`);
    return advanced;
  } }), advanced);
  await assert.rejects(negotiateWorkspaceUiV2({ ...defaults, stepReceipts: '2' }), /did not confirm/);
  await assert.rejects(negotiateWorkspaceUiV2({ ...defaults, load: async () => advanced }), /did not confirm/);
  const status = { provider: 'fixture', model: 'fixture', ready: true, local: true, tools: 3, pro_features_enabled: true, confirmation_required: true };
  assert.deepEqual(parseAssistantStatus({ ...status, ui_step_receipt_protocols: ['2'] }).ui_step_receipt_protocols, ['2']);
  assert.throws(() => parseAssistantStatus({ ...status, ui_step_receipt_protocols: ['2', '2'] }), /could not be verified/);
});

test('v2 campus reviews require an explicit capability acknowledgement on the current server', async () => {
  const reviewed = { ...reply, stepReceipts: '2', reviewRequests: '1' } as const;
  const request = { ...defaults, stepReceipts: '2', reviewRequests: '1' } as const;
  assert.deepEqual(await negotiateWorkspaceUiV2({ ...request, async load(path) {
    assert.equal(path, `/api/v1/agent/threads/${threadId}/ui-capabilities?origin=${encodeURIComponent(origin)}&step_receipts=2&review_requests=1`);
    return reviewed;
  } }), reviewed);
  await assert.rejects(negotiateWorkspaceUiV2({ ...request, load: async () => ({ ...reply, stepReceipts: '2' }) }), /did not confirm/);
  await assert.rejects(negotiateWorkspaceUiV2({ ...defaults, stepReceipts: '2', load: async () => reviewed }), /did not confirm/);
});

test('a grant or scope ending after either awaited operation suppresses the active observation', async () => {
  for (const boundary of ['load', 'hash'] as const) {
    let eligible = true;
    await assert.rejects(negotiateWorkspaceUiV2({ ...defaults,
      assertEligible() { if (!eligible) throw new Error('Interactive mode ended'); },
      async load() { if (boundary === 'load') eligible = false; return reply; },
      async hash(value) { if (boundary === 'hash') eligible = false; return hash(value); },
      active() { assert.fail('The ended grant must not read the visible workspace.'); },
    }), /Interactive mode ended/);
  }
});
