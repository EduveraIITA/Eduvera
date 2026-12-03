import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseAssistantInputRequest, parseAssistantInputSubmission, parseAssistantInputValues,
  type AssistantInputRequest,
} from '../../packages/contracts/src/assistant-input-request';

const request: AssistantInputRequest = {
  version: '2',
  thread_id: 'f7aa161d-4db7-44b6-a101-05c37b3c6972',
  run_id: '9e415500-524e-4a42-b555-35bea7a4ce14',
  input_id: '4370be1a-9092-4db3-baaa-c8276f9fa8ae',
  purpose: 'task_details',
  definition: { capability: 'publish_campus_date', schema_id: 'campus-date.publication', schema_revision: 1 },
  title: 'Important date details',
  expires_at: '2040-12-15T09:30:00.000Z',
  fields: [
    { id: 'title', label: 'Title', kind: 'text', required: true, min_length: 1, max_length: 120 },
    { id: 'starts_on', label: 'Start date', kind: 'date', required: true },
    { id: 'description', label: 'Description', kind: 'long_text', required: false, min_length: 3, max_length: 300 },
    { id: 'category_label', label: 'Category', kind: 'choice', required: false,
      choices: [{ id: 'campus_event', label: 'Campus event' }, { id: 'holiday', label: 'Holiday' }] },
  ],
};
const answers = { title: 'Campus open day', starts_on: '2040-02-29' };

test('the portable request binds a supported field list to exact thread, run, definition and definition revision', () => {
  assert.deepEqual(parseAssistantInputRequest(request), request);
  assert.deepEqual(parseAssistantInputRequest({ ...request, purpose: 'read_parameters',
    definition: { capability: 'campus_dates', schema_id: 'campus-date.read-filter', schema_revision: 2 },
    fields: [request.fields[1]] })?.fields, [request.fields[1]]);

  assert.equal(parseAssistantInputRequest({ ...request, version: '1' }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, run_id: 'arbitrary-run' }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, input_id: undefined }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, purpose: 'approval' }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, definition: { ...request.definition, schema_revision: 0 } }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, expires_at: '2040-02-30T09:30:00.000Z' }), undefined);
});

test('the form definition rejects defaults, callbacks, links and custom controls', () => {
  const [first] = request.fields;
  assert.equal(parseAssistantInputRequest({ ...request, onSubmit: 'prepare_effect' }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...first, initial_value: 'Guessed date' }] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...first, href: '/areas/calendar' }] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...first, kind: 'file' }] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...first, id: 'constructor' }] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [first, first] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...first, max_length: 2401 }] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: Array.from({ length: 13 }, (_, i) => ({ ...first, id: `field_${i}` })) }), undefined);
});

test('a choice list rejects duplicate or excessive IDs and selections require an offered ID', () => {
  const choice = request.fields.find(field => field.kind === 'choice')!;
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...choice, choices: [choice.choices[0], choice.choices[0]] }] }), undefined);
  assert.equal(parseAssistantInputRequest({ ...request, fields: [{ ...choice,
    choices: Array.from({ length: 25 }, (_, i) => ({ id: `id-${i}`, label: `Option ${i}` })) }] }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, category_label: 'unoffered_category' }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, category_label: 'Campus event' }), undefined);
  assert.deepEqual(parseAssistantInputValues(request, { ...answers, category_label: 'campus_event' }), { ...answers, category_label: 'campus_event' });
});

test('submitted text stays exact and optional keys can be omitted', () => {
  assert.deepEqual(parseAssistantInputValues(request, answers), answers);
  assert.deepEqual(parseAssistantInputValues(request, { ...answers, description: ' Line one\nLine two\t' }), {
    ...answers, description: ' Line one\nLine two\t',
  });
  assert.equal(parseAssistantInputValues(request, { starts_on: answers.starts_on }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, title: ' ' }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, title: 'New\nline' }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, title: 'a'.repeat(121) }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, description: '' }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, description: 'a\x00\nb' }), undefined);
  assert.equal(parseAssistantInputValues(request, { ...answers, approve: true }), undefined);
  assert.equal(parseAssistantInputValues(request, JSON.parse('{"title":"Campus day","starts_on":"2040-02-29","__proto__":{}}')), undefined);
});

test('calendar day fields use exact local date strings with real calendar days', () => {
  for (const starts_on of ['02/29/2040', '2041-02-29', '2040-04-31', '2040-2-9', '2040-01-01T00:00:00Z']) {
    assert.equal(parseAssistantInputValues(request, { ...answers, starts_on }), undefined);
  }
});

test('a submission carries only bounded field values and the idempotency key for its request', () => {
  const body = { version: '2', input_id: request.input_id, request_id: '4cd2fad6-7738-41e6-ae3e-d6f31867908a', values: answers };
  assert.deepEqual(parseAssistantInputSubmission(request, body), body);
  assert.equal(parseAssistantInputSubmission(request, { ...body, input_id: request.run_id }), undefined);
  assert.equal(parseAssistantInputSubmission(request, { ...body, request_id: '' }), undefined);
  assert.equal(parseAssistantInputSubmission(request, { ...body, confirm: true }), undefined);
  assert.equal(parseAssistantInputSubmission(request, { ...body, policy: { context_id: request.thread_id, revision: 1 } }), undefined);
});
