import type { AssistantExecutionPolicy, AssistantPolicyReference } from './assistant-execution-policy-contract.js';
export type { AssistantBehaviorMode, AssistantPresentation, AssistantExecutionPolicy, AssistantPolicyChange, AssistantPolicyReference } from './assistant-execution-policy-contract.js';

export const ASSISTANT_EXECUTION_POLICY_VERSION = '1';
export const ASSISTANT_EXECUTION_POLICY_HEADER = 'x-thatcampus-assistant-policy';
export const ASSISTANT_EXECUTION_POLICY_MAX_COUNTER = 2_147_483_647;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
const id = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const counter = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 &&
  value <= ASSISTANT_EXECUTION_POLICY_MAX_COUNTER;
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const only = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key));

export function parseAssistantPolicyReference(value: unknown): AssistantPolicyReference | null {
  const input = record(value);
  if (!input || !only(input, ['version','context_id','revision','client_id','view_session','generation','grant_id']) ||
      input.version !== ASSISTANT_EXECUTION_POLICY_VERSION || !id(input.context_id) || !counter(input.revision) ||
      !id(input.client_id) || !id(input.view_session) || !counter(input.generation) ||
      (input.grant_id !== undefined && !id(input.grant_id))) return null;
  return {
    version: input.version, context_id: input.context_id, revision: input.revision, client_id: input.client_id,
    view_session: input.view_session, generation: input.generation,
    ...(input.grant_id === undefined ? {} : { grant_id: input.grant_id }),
  };
}

export function parseAssistantExecutionPolicy(value: unknown): AssistantExecutionPolicy | null {
  const input = record(value);
  if (!input || !only(input, ['version','context_id','revision','mode','route','effect_ceiling','client_id','view_session','generation','grant']) ||
      input.version !== ASSISTANT_EXECUTION_POLICY_VERSION || !id(input.context_id) || !counter(input.revision) ||
      !id(input.client_id) || !(input.view_session === null || id(input.view_session)) || !counter(input.generation)) return null;
  const mode = input.mode;
  if (mode !== 'chat' && mode !== 'interactive' && mode !== 'read_only') return null;
  const route = mode === 'interactive' ? 'workspace' : 'api';
  const ceiling = mode === 'read_only' ? 'observe' : 'authorized';
  if (input.route !== route || input.effect_ceiling !== ceiling) return null;

  let grant: AssistantExecutionPolicy['grant'] = null;
  if (input.grant !== null) {
    const candidate = record(input.grant);
    if (mode !== 'interactive' || input.view_session === null || !candidate ||
        !only(candidate,['id','expires_at']) || !id(candidate.id) || typeof candidate.expires_at !== 'string' ||
        !Number.isFinite(Date.parse(candidate.expires_at))) return null;
    grant = { id: candidate.id, expires_at: candidate.expires_at };
  }

  return {
    version: input.version, context_id: input.context_id, revision: input.revision, client_id: input.client_id,
    mode, route, effect_ceiling: ceiling, view_session: input.view_session, generation: input.generation, grant,
  };
}

export function assistantPolicyReference(policy: AssistantExecutionPolicy): AssistantPolicyReference | null {
  if (!policy.view_session || policy.mode === 'interactive' && (!policy.grant || Date.parse(policy.grant.expires_at) <= Date.now())) {
    return null;
  }
  return {
    version: policy.version, context_id: policy.context_id, revision: policy.revision, client_id: policy.client_id,
    view_session: policy.view_session, generation: policy.generation,
    ...(policy.grant ? { grant_id: policy.grant.id } : {}),
  };
}

export function assistantPolicyHeaders(reference: AssistantPolicyReference): Record<string, string> {
  return { [ASSISTANT_EXECUTION_POLICY_HEADER]: JSON.stringify(reference) };
}
