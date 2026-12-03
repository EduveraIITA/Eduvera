import {
  ASSISTANT_INPUT_REQUEST_VERSION, parseAssistantInputSubmission, parseAssistantInputValues,
  type AssistantInputRequest, type AssistantInputSubmission,
} from '../../../packages/contracts/src/assistant-input-request';
import { ApiError } from './api-client';
import { ASSISTANT_INPUT_A2UI_CATALOG, a2uiRecord, type CampusA2uiActionMessage, type CampusA2uiComponent } from './campus-a2ui';

const surfaceId = (request: AssistantInputRequest) => `assistant-input-${request.input_id}`;
const binding = (path: string) => ({ '@path': path });

export function assistantInputAvailable(request: AssistantInputRequest, threadId: string, runId: string, now = Date.now()): boolean {
  return request.thread_id === threadId && request.run_id === runId && Date.parse(request.expires_at) > now;
}

export function assistantInputMessages(request: AssistantInputRequest) {
  const initial: Record<string, string | string[]> = {};
  const fields = request.fields.map<CampusA2uiComponent>(field => {
    const id = `field-${field.id}`, value = binding(`/values/${field.id}`);
    const label = field.required ? field.label : `${field.label} (optional)`;
    initial[field.id] = field.kind === 'choice' ? [] : '';
    if (field.kind === 'date') return { id, component: 'DateField', label, value, optional: !field.required };
    if (field.kind === 'choice') return { id, component: 'ChoicePicker', label, value, variant: 'mutuallyExclusive',
      options: field.choices.map(choice => ({ value: choice.id, label: choice.label })) };
    return { id, component: 'TextField', label, value, variant: field.kind === 'text' ? 'shortText' : 'longText', maxLength: field.max_length };
  });
  const controls: CampusA2uiComponent[] = [
    { id: 'actions', component: 'Row', children: ['dismiss', 'submit'] },
    { id: 'dismiss', component: 'Button', child: 'dismiss-label', action: { event: { name: 'dismiss_assistant_input', context: { inputId: binding('/inputId') } } } },
    { id: 'dismiss-label', component: 'Text', text: 'Dismiss' },
    { id: 'submit', component: 'Button', child: 'submit-label', variant: 'primary', action: { event: { name: 'submit_assistant_input', context: { inputId: binding('/inputId'), values: binding('/values') } } } },
    { id: 'submit-label', component: 'Text', text: 'Continue' },
  ];
  return [{ version: '1.0', createSurface: {
    surfaceId: surfaceId(request), catalogId: ASSISTANT_INPUT_A2UI_CATALOG,
    components: [{ id: 'root', component: 'Column', children: ['title', ...fields.map(field => field.id), 'actions'] },
      { id: 'title', component: 'Text', text: `## ${request.title}` }, ...fields, ...controls],
    dataModel: { inputId: request.input_id, values: initial },
  } }];
}

export function assistantInputAction(request: AssistantInputRequest, { action }: CampusA2uiActionMessage) {
  if (action.surfaceId !== surfaceId(request) || action.context.inputId !== request.input_id || action.userMessage !== undefined) return;
  if (action.name === 'dismiss_assistant_input' && action.sourceComponentId === 'dismiss' && Object.keys(action.context).length === 1) return { kind: 'dismiss' as const };
  if (action.name !== 'submit_assistant_input' || action.sourceComponentId !== 'submit' || Object.keys(action.context).length !== 2) return;
  const submitted = action.context.values;
  if (!a2uiRecord(submitted) || Object.keys(submitted).some(id => !request.fields.some(field => field.id === id))) return;
  const values: Record<string, unknown> = {};
  for (const field of request.fields) {
    const value = submitted[field.id];
    if (field.kind === 'choice') {
      if (!Array.isArray(value) || value.length > 1) return;
      if (value.length) values[field.id] = value[0];
    } else if (value !== '') values[field.id] = value;
  }
  const parsed = parseAssistantInputValues(request, values);
  return parsed ? { kind: 'submit' as const, values: parsed } : { kind: 'invalid' as const };
}

export function retainAssistantInputSubmission(request: AssistantInputRequest, values: Record<string, string>, nextId: () => string,
  pending?: AssistantInputSubmission): AssistantInputSubmission | undefined {
  if (pending && (pending.input_id !== request.input_id || JSON.stringify(pending.values) !== JSON.stringify(values))) return;
  return parseAssistantInputSubmission(request, pending ?? {
    version: ASSISTANT_INPUT_REQUEST_VERSION, input_id: request.input_id, request_id: nextId(), values,
  });
}

export function assistantInputValidationRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 400 || error.status === 422);
}

/** Stop the checkpoint immediately and reconcile a continuation admitted during the race. */
export function createAssistantInputStop(sourceRunId: string, stop: (runId: string) => Promise<void>) {
  let requested = false, continuationId: string | undefined;
  const sent = new Map<string, Promise<void>>();
  const send = (runId: string) => { if (!sent.has(runId)) sent.set(runId, stop(runId)); };
  return {
    get requested() { return requested; },
    request() { requested = true; send(continuationId ?? sourceRunId); },
    admit(runId: string) { continuationId = runId; if (requested) send(runId); },
    async reconcile() { await Promise.allSettled(sent.values()); },
  };
}
