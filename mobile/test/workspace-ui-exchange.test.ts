import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { readWorkspaceUiRun, WORKSPACE_UI_BINDING_HEADER, WORKSPACE_UI_MANIFEST_HEADER, type WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import { parseUiCapabilityReceiptSubmission, workspaceUiCommandInputMaterial, WORKSPACE_UI_REPAIR_REVIEW_HEADER, WORKSPACE_UI_REPORT_REVIEW_HEADER, type UiCapabilitySnapshot, type UiCapabilityStep } from '../../packages/contracts/src/workspace-ui-v2';
import { ApiConnectionError, ApiError } from '../src/lib/api-client';
import { exchangeWorkspaceUi, stopWorkspaceUiRun } from '../src/lib/workspace-ui-exchange';

const threadId = randomUUID(), rootId = randomUUID(), child = randomUUID(), binding = randomUUID();
const feature = 'timetable.schedule', href = '/areas/timetable/schedule?date=2026-11-29';
const revision = randomUUID(), observation = { feature, href, revision, title: 'Timetable', controls: [] };
const open: WorkspaceUiCommand = { id: randomUUID(), kind: 'open', feature, href };
const act: WorkspaceUiCommand = { id: randomUUID(), kind: 'act', feature, observationRevision: revision, controlId: 'next-day' };
const starts = (runId: string) => ({ type: 'RUN_STARTED', threadId, runId });
function frame(runId: string, command?: WorkspaceUiCommand): { version: string; events: Record<string, unknown>[] } {
  const { id, ...args } = command ?? {};
  return { version: '1.0', events: [starts(runId), ...(command ? [
    { type: 'TOOL_CALL_START', toolCallId: id, toolCallName: 'workspace_ui' },
    { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: JSON.stringify(args) },
    { type: 'TOOL_CALL_END', toolCallId: id },
  ] : []), { type: 'RUN_FINISHED', threadId, runId, ...(command ? { outcome: { type: 'success', pendingToolCallIds: [id] } } : {}) }] };
}
const policy = { contextId: randomUUID(), revision: 1, grant: randomUUID() };
const sourceOwner = { definition: { id: 'workspace-shell', revision: 1, variant: 'focused-route' },
  scope: '1'.repeat(64), instance: randomUUID(), registrationEpoch: 1 };
const destinationOwner = { ...sourceOwner, definition: { id: 'timetable-assigned', revision: 1, variant: 'schedule' },
  instance: randomUUID(), registrationEpoch: 2 };
const source = { owner: sourceOwner, observationId: randomUUID(), revision: randomUUID(), observedAt: '2026-12-02T10:00:00.000Z' };
const after: UiCapabilitySnapshot = { owner: destinationOwner, id: randomUUID(), revision, observedAt: '2026-12-02T10:00:01.000Z', readiness: 'ready', values: {} };
const inputHash = (material: string) => createHash('sha256').update(material).digest('hex');
const hash = async (material: string) => inputHash(material);
function stepFrame(runId: string, command: WorkspaceUiCommand, step: number, overrides: Partial<UiCapabilityStep> = {}) {
  const envelope = frame(runId, command);
  envelope.events[1]!.toolCallName = 'workspace_ui_v2';
  envelope.events[2]!.delta = JSON.stringify({ version: '2', step, command, policy, inputHash: inputHash(workspaceUiCommandInputMaterial(command)),
    action: { id: `workspace.${command.kind}`, revision: 1, variant: command.feature }, ...overrides });
  return envelope;
}

test('a workspace run admits only the exact ordered call on the exact run', () => {
  assert.deepEqual(readWorkspaceUiRun(frame(rootId, open), threadId, rootId), { type: 'command', command: open });
  assert.equal(readWorkspaceUiRun(frame(child, open), threadId, rootId), undefined);
  const unordered = frame(rootId, act);
  [unordered.events[2], unordered.events[3]] = [unordered.events[3]!, unordered.events[2]!];
  assert.equal(readWorkspaceUiRun(unordered, threadId, rootId), undefined);
  const mismatch = frame(rootId, open);
  mismatch.events[4] = { ...mismatch.events[4]!, outcome: { type: 'success', pendingToolCallIds: [act.id] } };
  assert.equal(readWorkspaceUiRun(mismatch, threadId, rootId), undefined);
});

test('v2 workspace review opens once only after an exact staged receipt', async () => {
  const command: WorkspaceUiCommand = { ...act, feature: 'account.campuses', controlId: 'review-create-campus' };
  const review = { kind: 'campus_creation', actionId: randomUUID(), name: 'North Campus', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  let presentations = 0, writes = 0, handedOff = false, deliveries = 0;
  const receiptBodies: string[] = [];
  const created = () => { handedOff = true; };
  assert.equal(await exchangeWorkspaceUi({ threadId, rootId, binding, signal: new AbortController().signal,
    protocol: '2', stepReceipts: '2', policy, hash, reviewRequests: '1', onReviewCreated: handoff => handoff(),
    onFirstCommand() {}, refresh() {},
    async fetch(path, init) {
      if (path.endsWith('/events')) return stepFrame(rootId, command, 1);
      if (path.endsWith('/workspace-ui-admit')) return { admitted: true, review };
      if (path.endsWith('/workspace-ui-receipt')) {
        assert.equal(presentations, 0);
        receiptBodies.push(String(init?.body));
        assert.equal(parseUiCapabilityReceiptSubmission(JSON.parse(receiptBodies.at(-1)!))?.receipt.status, 'awaiting_input');
        if (++deliveries === 1) throw new ApiConnectionError('Review receipt response lost');
        return { next_run_id: null, review_staged: true };
      }
      if (path === '/api/v1/onboarding/workspaces/') {
        assert.equal(presentations, 1);
        assert.deepEqual(JSON.parse(String(init?.body)), {
          request_id: review.actionId, name: review.name,
          workspace_review: { thread_id: threadId, root_id: rootId, run_id: rootId, call_id: command.id },
        });
        writes++;
        return { school_id: randomUUID() };
      }
      assert.fail(`Unexpected request ${path}`);
    },
    prepare: () => ({
      source, effect: 'review_request',
      async execute(effect, dispatch) {
        assert.equal(effect, undefined);
        assert.ok(dispatch);
        assert.deepEqual(dispatch.review, review);
        return { outcome: { status: 'awaiting_input', execution: 'not_started', verification: 'inconclusive' },
          async presentReview() {
            presentations++;
            await dispatch.send('/api/v1/onboarding/workspaces/', { method: 'POST',
              body: JSON.stringify({ request_id: review.actionId, name: review.name, workspace_review: dispatch.claim }) });
            return created;
          } };
      },
    }),
  }), true);
  assert.equal(receiptBodies[0], receiptBodies[1]);
  assert.deepEqual([deliveries, presentations, writes, handedOff], [2, 1, 1, true]);
});

test('the negotiated repair review carries its compatibility markers only to the owning submission', async () => {
  const command: WorkspaceUiCommand = { ...act, feature: 'facilities.repairs', controlId: 'review-repair-report' };
  const review = { kind: 'facilities_report', actionId: randomUUID(), location: 'North stair', problem: 'Loose tread',
    intakeRevision: 1, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  const path = `/api/v1/schools/${randomUUID()}/facilities/repairs`;
  let submitted = false;
  await exchangeWorkspaceUi({ threadId, rootId, binding, signal: new AbortController().signal,
    protocol: '2', stepReceipts: '2', policy, hash, reviewRequests: '4', onFirstCommand() {}, refresh() {},
    async fetch(route, init) {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get(WORKSPACE_UI_REPAIR_REVIEW_HEADER), route === path ? '1' : null);
      assert.equal(headers.get(WORKSPACE_UI_REPORT_REVIEW_HEADER), route === path ? '1' : null);
      if (route.endsWith('/events')) return stepFrame(rootId, command, 1);
      if (route.endsWith('/workspace-ui-admit')) return { admitted: true, review };
      if (route.endsWith('/workspace-ui-receipt')) return { next_run_id: null, review_staged: true };
      assert.equal(route, path);
      submitted = true;
    },
    prepare: () => ({ source, effect: 'review_request', async execute(_effect, dispatch) {
      assert.ok(dispatch);
      return { outcome: { status: 'awaiting_input', execution: 'not_started', verification: 'inconclusive' },
        async presentReview() { await dispatch.send(path, { method: 'POST' }); return undefined; } };
    } }),
  });
  assert.equal(submitted, true);
});

test('v2 never presents an unacknowledged, unnegotiated or stopped workspace review', async () => {
  const command: WorkspaceUiCommand = { ...act, feature: 'account.campuses', controlId: 'review-create-campus' };
  const review = { kind: 'campus_creation', actionId: randomUUID(), name: 'North Campus', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  for (const failure of ['missing_receipt', 'wrong_receipt', 'unnegotiated', 'stopped']) {
    const controller = new AbortController();
    await assert.rejects(exchangeWorkspaceUi({ threadId, rootId, binding, signal: controller.signal,
      protocol: '2', stepReceipts: '2', policy, hash, ...(failure === 'unnegotiated' ? {} : { reviewRequests: '1' as const }),
      onFirstCommand() {}, refresh() {},
      async fetch(path) {
        if (path.endsWith('/events')) return stepFrame(rootId, command, 1);
        assert.notEqual(failure, 'unnegotiated');
        if (path.endsWith('/workspace-ui-admit')) return { admitted: true, review };
        assert.ok(path.endsWith('/workspace-ui-receipt'));
        if (failure === 'stopped') controller.abort();
        if (failure === 'missing_receipt') return { next_run_id: null };
        if (failure === 'wrong_receipt') return { next_run_id: child, review_staged: true };
        return { next_run_id: null, review_staged: true };
      },
      prepare: () => ({ source, effect: 'review_request', async execute() {
        return { outcome: { status: 'awaiting_input', execution: 'not_started', verification: 'inconclusive' },
          async presentReview() { assert.fail(`Review presented after ${failure}`); } };
      } }),
    }));
  }
});

test('a lost receipt response retries the same bytes and follows the next model run without a message', async () => {
  const controller = new AbortController(), executed: string[] = [], posted: BodyInit[] = [];
  let started = 0, refreshes = 0;
  assert.equal(await exchangeWorkspaceUi({
    threadId, rootId, binding, signal: controller.signal,
    async fetch(path, init) {
      assert.deepEqual(init?.headers, { [WORKSPACE_UI_BINDING_HEADER]: binding, [WORKSPACE_UI_MANIFEST_HEADER]: '1' });
      if (path.endsWith('/events')) return path.includes(child) ? frame(child, act) : frame(rootId, open);
      assert.ok(path.endsWith('/workspace-ui-result') && init?.body);
      posted.push(init.body);
      if (posted.length === 1) throw new ApiConnectionError('Response lost');
      return { next_run_id: path.includes(child) ? null : child };
    },
    async execute(command) { executed.push(command.id); return { id: command.id, status: 'applied', observation }; },
    onFirstCommand() { started++; },
    refresh() { refreshes++; },
  }), true);
  assert.deepEqual(executed, [open.id, act.id]);
  assert.equal(posted.length, 3);
  assert.equal(posted[0], posted[1]);
  assert.equal(started, 1);
  assert.equal(refreshes, 2);
});

test('v2 gets an exact one-shot admission before each managed UI effect', async () => {
  const controller = new AbortController(), order: string[] = [];
  await exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', signal: controller.signal,
    async fetch(path, init) {
      assert.deepEqual(init?.headers, { [WORKSPACE_UI_BINDING_HEADER]: binding, 'X-ThatCampus-UI-Capabilities': '2' });
      const current = path.includes(child) ? act : open;
      if (path.endsWith('/events')) return path.includes(child) ? frame(child, act) : frame(rootId, open);
      if (path.endsWith('/workspace-ui-admit')) {
        assert.deepEqual(JSON.parse(String(init?.body)), { root_id: rootId, call_id: current.id });
        order.push(`admit:${current.id}`);
        return { admitted: true };
      }
      assert.ok(path.endsWith('/workspace-ui-result'));
      order.push(`receipt:${current.id}`);
      return { next_run_id: path.includes(child) ? null : child };
    },
    async execute(command) { order.push(`effect:${command.id}`); return { id: command.id, status: 'applied', observation }; },
    onFirstCommand() {}, refresh() {},
  });
  assert.deepEqual(order, [open, act].flatMap(command => ['admit', 'effect', 'receipt'].map(stage => `${stage}:${command.id}`)));
});

test('a lost, denied, malformed or stopped v2 admission never retries or dispatches the UI step', async () => {
  const failures = [new ApiConnectionError('Admission response lost'), new ApiError('Mode ended', 403), new ApiError('Run changed', 409), 'invalid', 'stopped'];
  for (const failure of failures) {
    const controller = new AbortController(), calls: string[] = [];
    await assert.rejects(exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', signal: controller.signal,
      async fetch(path) {
        calls.push(path);
        if (path.endsWith('/events')) return frame(rootId, open);
        assert.ok(path.endsWith('/workspace-ui-admit'));
        if (failure instanceof Error) throw failure;
        if (failure === 'stopped') { controller.abort(); return { admitted: true }; }
        return { admitted: true, unrelated: 'another effect' };
      },
      async execute() { assert.fail('Unconfirmed admission cannot execute'); },
      onFirstCommand() {}, refresh() {},
    }));
    assert.equal(calls.length, 2);
  }
});

test('takeover while a control settles prevents a late result from starting a new model run', async () => {
  const controller = new AbortController(), calls: string[] = [];
  await assert.rejects(exchangeWorkspaceUi({
    threadId, rootId, binding, signal: controller.signal,
    async fetch(path) { calls.push(path); return frame(rootId, open); },
    async execute(command) { controller.abort(); return { id: command.id, status: 'applied', observation }; },
    onFirstCommand() {}, refresh() {},
  }), /stopped/);
  assert.equal(calls.length, 1);
  await stopWorkspaceUiRun(async (path, init) => {
    calls.push(path);
    assert.deepEqual(init?.headers, { [WORKSPACE_UI_BINDING_HEADER]: binding, [WORKSPACE_UI_MANIFEST_HEADER]: '1' });
    return { stopped: true };
  }, threadId, rootId, binding);
  assert.ok(calls[1]?.endsWith('/workspace-ui-stop'));
});


test('a verified result surviving Stop can be journaled without following its continuation', async () => {
  const controller = new AbortController(), calls: string[] = [], history: unknown[] = [];
  let executions = 0, refreshes = 0;
  await assert.rejects(exchangeWorkspaceUi({
    threadId, rootId, binding, signal: controller.signal,
    async fetch(path) { calls.push(path); return frame(rootId, open); },
    async execute(command) {
      executions++;
      controller.abort();
      return { id: command.id, status: 'applied', observation };
    },
    async reportHistorical(path, init) {
      assert.ok(path.endsWith('/workspace-ui-result'));
      assert.deepEqual(init.headers, { [WORKSPACE_UI_BINDING_HEADER]: binding, [WORKSPACE_UI_MANIFEST_HEADER]: '1' });
      history.push(JSON.parse(String(init.body)));
    },
    onFirstCommand() {}, refresh() { refreshes++; },
  }), /stopped/);
  assert.equal(executions, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(history, [{ root_id: rootId, result: { id: open.id, status: 'applied', observation } }]);
  assert.equal(refreshes, 1);
});

test('negotiated step receipts bind source, run and destination and retry only the identical receipt bytes', async () => {
  const messages: string[] = [], ran: string[] = [], claims: unknown[] = [];
  const nextSource = { owner: after.owner, observationId: after.id, revision: after.revision, observedAt: after.observedAt };
  const nextAfter = { ...after, id: randomUUID(), revision: randomUUID(), observedAt: '2026-12-02T10:00:02.000Z' };
  await exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', stepReceipts: '2', policy, hash, signal: new AbortController().signal,
    async fetch(path, init) {
      const next = path.includes(child);
      if (path.endsWith('/events')) return next ? stepFrame(child, act, 2) : stepFrame(rootId, open, 1);
      const body = String(init?.body);
      if (path.endsWith('/workspace-ui-admit')) { claims.push(JSON.parse(body)); return { admitted: true }; }
      assert.ok(path.endsWith('/workspace-ui-receipt'));
      messages.push(body);
      if (messages.length === 1) throw new ApiConnectionError('Response lost');
      return { next_run_id: next ? null : child };
    },
    prepare(command) {
      const first = command.kind === 'open';
      return { source: first ? source : nextSource, async execute() {
        ran.push(command.id);
        const current = first ? after : nextAfter;
        return { outcome: { status: 'verified', execution: 'finished', verification: 'passed', after: current },
          workspace: { ...observation, revision: current.revision } };
      } };
    },
    onFirstCommand() {}, refresh() {},
  });
  assert.deepEqual(ran, [open.id, act.id]);
  assert.deepEqual(claims, [{ root_id: rootId, call_id: open.id, source }, { root_id: rootId, call_id: act.id, source: nextSource }]);
  assert.equal(messages[0], messages[1]);
  assert.deepEqual(parseUiCapabilityReceiptSubmission(JSON.parse(messages[0]!))?.receipt.destination, destinationOwner);
  const final = parseUiCapabilityReceiptSubmission(JSON.parse(messages[2]!))?.receipt;
  assert.equal(final?.destination, undefined);
  assert.equal(final?.callId, act.id);
  assert.equal(final?.step, 2);
});

test('negotiated step receipts never prepare a legacy, modified, cross-policy or out-of-sequence command', async () => {
  for (const invalid of [frame(rootId, open), stepFrame(rootId, open, 2), stepFrame(rootId, open, 1, { inputHash: 'e'.repeat(64) }),
    stepFrame(rootId, open, 1, { policy: { ...policy, grant: randomUUID() } })]) {
    let fetched = 0;
    await assert.rejects(exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', stepReceipts: '2', policy, hash, signal: new AbortController().signal,
      async fetch() { fetched++; return invalid; },
      prepare() { assert.fail('Mismatched command must never reach an owning handler.'); },
      onFirstCommand() {}, refresh() {},
    }));
    assert.equal(fetched, 1);
  }
});

test('an admitted v2 step stopped before dispatch records a truthful historical outcome without following', async () => {
  const controller = new AbortController(), posted: unknown[] = [];
  await assert.rejects(exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', stepReceipts: '2', policy, hash, signal: controller.signal,
    async fetch(path) {
      if (path.endsWith('/events')) return stepFrame(rootId, open, 1);
      assert.ok(path.endsWith('/workspace-ui-admit'));
      controller.abort();
      return { admitted: true };
    },
    prepare() { return { source, async execute() { assert.fail('Stop won before the owning handler.'); } }; },
    async reportHistorical(path, init) {
      assert.ok(path.endsWith('/workspace-ui-receipt'));
      posted.push(JSON.parse(String(init.body)));
    },
    onFirstCommand() {}, refresh() {},
  }), /stopped/);
  const receipt = parseUiCapabilityReceiptSubmission(posted[0])?.receipt;
  assert.equal(receipt?.status, 'stopped');
  assert.equal(receipt?.execution, 'not_started');
});

test('a partial negotiated receipt cannot release a continuation even if the response offers one', async () => {
  const calls: string[] = [];
  await assert.rejects(exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', stepReceipts: '2', policy, hash, signal: new AbortController().signal,
    async fetch(path, init) {
      calls.push(path);
      if (path.endsWith('/events')) return stepFrame(rootId, open, 1);
      if (path.endsWith('/workspace-ui-admit')) return { admitted: true };
      assert.equal(parseUiCapabilityReceiptSubmission(JSON.parse(String(init?.body)))?.receipt.status, 'partial');
      return { next_run_id: child };
    },
    prepare() { return { source, async execute() {
      return { outcome: { status: 'partial', execution: 'finished', verification: 'inconclusive', after: { ...after, readiness: 'blocked' } }, workspace: observation };
    } }; },
    onFirstCommand() {}, refresh() {},
  }), /next Assistant run/);
  assert.equal(calls.length, 3);
});

test('a lost monitored domain HTTP response yields one send and an uncertain receipt', async () => {
  const commandId = randomUUID(), item = randomUUID(), learner = randomUUID();
  const command: WorkspaceUiCommand = { id: randomUUID(), kind: 'act', feature: 'messages.diary', observationRevision: source.revision, controlId: 'complete-homework' };
  const effect = { kind: 'homework_completion', commandId, expectedCompleted: false, completionRevision: null };
  const domainPath = `/api/v1/homework/${item}/complete/`;
  const controller = new AbortController();
  let writes = 0, receipts = 0;
  await exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', stepReceipts: '2', policy, hash, signal: controller.signal,
    async fetch(path, init) {
      assert.deepEqual(init?.headers, { [WORKSPACE_UI_BINDING_HEADER]: binding, 'X-ThatCampus-UI-Capabilities': '2' });
      assert.equal(init?.signal, controller.signal);
      if (path.endsWith('/events')) return stepFrame(rootId, command, 1);
      if (path.endsWith('/workspace-ui-admit')) return { admitted: true, effect };
      if (path === domainPath) {
        writes++;
        assert.equal(init?.method, 'POST');
        assert.deepEqual(JSON.parse(String(init?.body)), { student_id: learner, command: { command_id: commandId },
          workspace_admission: { thread_id: threadId, run_id: rootId, root_id: rootId, call_id: command.id } });
        throw new ApiConnectionError('Response lost');
      }
      assert.ok(path.endsWith('/workspace-ui-receipt'));
      receipts++;
      const submitted = parseUiCapabilityReceiptSubmission(JSON.parse(String(init?.body)))!.receipt;
      assert.equal(submitted.status, 'uncertain');
      assert.equal(submitted.execution, 'started');
      return { next_run_id: null };
    },
    prepare() { return { source, effect: 'monitored_effect', async execute(dispatch) {
      assert.deepEqual(dispatch?.admission, effect);
      await assert.rejects(dispatch!.send(domainPath, { method: 'POST', body: JSON.stringify({ student_id: learner,
        command: { command_id: dispatch!.admission.commandId }, workspace_admission: dispatch!.claim }) }), /Response lost/);
      return { outcome: { status: 'uncertain', execution: 'started', verification: 'inconclusive' } };
    } }; },
    onFirstCommand() {}, refresh() {},
  });
  assert.equal(writes, 1);
  assert.equal(receipts, 1);
});

test('a monitored control rejects absent or unrecognized admission data before the owner runs', async () => {
  const effect = { kind: 'homework_completion', commandId: randomUUID(), expectedCompleted: false, completionRevision: null };
  for (const reply of [{ admitted: true }, { admitted: true, effect: { ...effect, extra: true } },
    { admitted: true, effect: { ...effect, completionRevision: undefined } }, { admitted: true, effect: { ...effect, kind: 'other' } }]) {
    let requests = 0;
    await assert.rejects(exchangeWorkspaceUi({ threadId, rootId, binding, protocol: '2', stepReceipts: '2', policy, hash, signal: new AbortController().signal,
      async fetch(path) {
        requests++;
        if (path.endsWith('/events')) return stepFrame(rootId, act, 1);
        assert.ok(path.endsWith('/workspace-ui-admit'));
        return reply;
      },
      prepare() { return { source, effect: 'monitored_effect', async execute() { assert.fail('An unverified owning admission cannot run'); } }; },
      onFirstCommand() {}, refresh() {},
    }), /stopped before it could run/);
    assert.equal(requests, 2);
  }
});
