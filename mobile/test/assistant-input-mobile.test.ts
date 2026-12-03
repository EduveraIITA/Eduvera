import assert from 'node:assert/strict';
import test from 'node:test';
import type { AssistantInputRequest } from '../../packages/contracts/src/assistant-input-request';
import { assistantInputAction, assistantInputAvailable, assistantInputMessages, assistantInputValidationRefused, createAssistantInputStop, retainAssistantInputSubmission } from '../src/lib/assistant-input';
import { ApiConnectionError, ApiError } from '../src/lib/api-client';
import { parseAssistantStatus, parseAssistantThread } from '../src/lib/assistant-policy';
import { ASSISTANT_A2UI_CATALOG, ASSISTANT_INPUT_A2UI_CATALOG, campusA2uiAction, readCampusA2uiSurfaces } from '../src/lib/campus-a2ui';

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const request: AssistantInputRequest = {
  version: '2', thread_id: id(1), run_id: id(2), input_id: id(3), purpose: 'task_details', title: 'Event details', expires_at: '2027-01-01T12:00:00Z',
  definition: { capability: 'publish_calendar_event', schema_id: 'calendar.event-details', schema_revision: 1 },
  fields: [{ id: 'title', label: 'Title', required: true, kind: 'text', min_length: 2, max_length: 120 },
    { id: 'date', label: 'Date', required: true, kind: 'date' },
    { id: 'notes', label: 'Description', required: false, kind: 'long_text', min_length: 1, max_length: 2400 },
    { id: 'kind', label: 'Category', required: false, kind: 'choice', choices: [{ id: 'display', label: 'Display event' }] }],
};
const before = Date.parse('2026-12-31T12:00:00Z');

test('a current conversation form is available only for its exact thread, run and deadline', () => {
  assert.equal(assistantInputAvailable(request, id(1), id(2), before), true);
  assert.equal(assistantInputAvailable({ ...request, purpose: 'read_parameters' }, id(1), id(2), before), true);
  assert.equal(assistantInputAvailable(request, id(1), id(7), before), false);
  assert.equal(assistantInputAvailable(request, id(8), id(2), before), false);
  assert.equal(assistantInputAvailable(request, id(1), id(2), Date.parse(request.expires_at)), false);
});

test('only the input catalogue accepts its date, bounded fields and locally generated Continue and Dismiss actions', () => {
  const messages = assistantInputMessages(request);
  assert.equal(readCampusA2uiSurfaces(messages, ASSISTANT_A2UI_CATALOG), undefined);
  const [surface] = readCampusA2uiSurfaces(messages, ASSISTANT_INPUT_A2UI_CATALOG)!;
  assert.equal(surface!.components.get('field-date')?.component, 'DateField');
  assert.equal(surface!.components.get('field-notes')?.maxLength, 2400);
  assert.equal(campusA2uiAction(surface!.id, surface!.components.get('submit')!, surface!.model, undefined, ASSISTANT_A2UI_CATALOG), undefined);
  const withValues = (values: unknown) => campusA2uiAction(surface!.id, surface!.components.get('submit')!, { ...surface!.model, values }, undefined, surface!.catalogId)!;
  const values = { title: '  Exhibit ', date: '2026-12-29', notes: 'Line one\nLine two', kind: ['display'] };
  assert.deepEqual(assistantInputAction(request, withValues(values)), { kind: 'submit', values: { ...values, kind: 'display' } });
  assert.deepEqual(assistantInputAction(request, withValues({ ...values, date: '2026-02-31' })), { kind: 'invalid' });
  assert.deepEqual(assistantInputAction(request, withValues({ ...values, kind: ['hidden'] })), { kind: 'invalid' });
  assert.equal(assistantInputAction(request, withValues({ ...values, execute: 'yes' })), undefined);
  const submit = withValues(values);
  assert.equal(assistantInputAction(request, { ...submit, action: { ...submit.action, name: 'confirm_assistant_action' } }), undefined);
  assert.equal(assistantInputAction({ ...request, input_id: id(11) }, submit), undefined);
  const dismiss = campusA2uiAction(surface!.id, surface!.components.get('dismiss')!, surface!.model, undefined, surface!.catalogId)!;
  assert.deepEqual(assistantInputAction(request, dismiss), { kind: 'dismiss' });
});

test('retry retains the nonce and exact values while a changed form cannot reinterpret it', () => {
  const values = { title: 'An exhibit', date: '2026-12-29' };
  let generated = 0;
  const nonce = () => { generated++; return id(7); };
  const initial = retainAssistantInputSubmission(request, values, nonce);
  assert.deepEqual(initial, { version: '2', input_id: request.input_id, request_id: id(7), values });
  assert.deepEqual(retainAssistantInputSubmission(request, values, nonce, initial), initial);
  assert.equal(retainAssistantInputSubmission(request, { ...values, title: 'Changed' }, nonce, initial), undefined);
  assert.equal(retainAssistantInputSubmission({ ...request, input_id: id(8) }, values, nonce, initial), undefined);
  assert.equal(generated, 1);
});

test('only a definitive input validation refusal makes a submitted draft editable again', () => {
  for (const status of [400, 422]) assert.equal(assistantInputValidationRefused(new ApiError('Check the date range', status)), true);
  for (const error of [new ApiError('Check pending work', 409), new ApiError('Connection uncertain', 503),
    new ApiConnectionError('No response'), { status: 400 }]) assert.equal(assistantInputValidationRefused(error), false);
});

test('Stop dispatches against the waiting input immediately and also stops a continuation admitted during the race', async () => {
  const sent: string[] = [];
  let release!: () => void;
  const sourcePending = new Promise<void>(resolve => { release = resolve; });
  const first = createAssistantInputStop(id(2), async runId => { sent.push(runId); if (runId === id(2)) await sourcePending; });
  first.request();
  first.request();
  assert.deepEqual(sent, [id(2)]);
  first.admit(id(11));
  first.request();
  assert.deepEqual(sent, [id(2), id(11)]);
  let settled = false;
  const pending = first.reconcile().then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  release();
  await pending;
  assert.equal(settled, true);

  const late: string[] = [];
  const admitted = createAssistantInputStop(id(2), async runId => { late.push(runId); });
  admitted.admit(id(11));
  assert.deepEqual(late, []);
  admitted.request();
  await admitted.reconcile();
  assert.deepEqual(late, [id(11)]);
});

test('thread parsing refuses foreign, running or executable input requests, while unsupported status stays compatible', () => {
  const run = { id: id(2), question: 'Plan an exhibit', answer: 'Details needed', status: 'completed', progress: 'Complete',
    provider: 'vertex', model: 'fixture', created_at: '2026-12-29T12:00:00Z', action: null, evidence: [], input_request: request };
  const transcript = { id: id(1), title: 'Plan an exhibit', runs: [run] };
  assert.equal(parseAssistantThread(transcript, id(1)).runs[0]?.input_request, request);
  for (const invalid of [{ ...run, status: 'running' }, { ...run, action: {} },
    { ...run, input_request: { ...request, run_id: id(9) } }, { ...run, input_request: { ...request, thread_id: id(9) } },
    { ...run, input_request: { ...request, callback: 'arbitrary' } }]) {
    assert.throws(() => parseAssistantThread({ ...transcript, runs: [invalid] }, id(1)));
  }
  const status = { provider: 'vertex', model: 'fixture', ready: true, local: false, tools: 1, pro_features_enabled: true, confirmation_required: true };
  assert.equal(parseAssistantStatus({ ...status, input_request_protocol: '2' }).input_request_protocol, '2');
  assert.equal(parseAssistantStatus({ ...status, input_request_protocol: '1' }).input_request_protocol, undefined);
});
