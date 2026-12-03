import { isDeepStrictEqual } from 'node:util';
import type {
  AssistantInputField, AssistantInputPurpose, AssistantInputRequest, AssistantInputSubmission,
} from '../../../packages/contracts/src/assistant-input-request-contract.js';
import { parseAssistantInputRequest, parseAssistantInputSubmission } from './assistant-input-request-wire.js';
import { availableCapabilities, type AgentScope, type Capability } from './catalogue.js';

export type {
  AssistantInputField, AssistantInputPurpose, AssistantInputRequest, AssistantInputSubmission,
} from '../../../packages/contracts/src/assistant-input-request-contract.js';
export {
  ASSISTANT_INPUT_REQUEST_HEADER, ASSISTANT_INPUT_REQUEST_VERSION, parseAssistantInputRequest, parseAssistantInputSubmission,
} from './assistant-input-request-wire.js';

export type AssistantInputForm = {
  id: string;
  revision: number;
  title: string;
  purpose: AssistantInputPurpose;
  fields: AssistantInputField[];
};
export type AssistantInputDefinition = AssistantInputForm & { capability: Capability };
type Arguments = Record<string, string | number>;

export function resolveAssistantInputDefinition(capability: Capability, scope: AgentScope): AssistantInputDefinition | undefined {
  const form = capability.inputForm;
  if (!form || capability.discoveryHidden || !capability.request) return;
  const scoped = availableCapabilities(scope);
  if (!scoped.includes(capability)) return;
  if (form.purpose === 'read_parameters') {
    if (capability.kind !== 'read' || capability.contract.effect !== 'observe' || capability.observationSafety !== 'verified_read') return;
  } else {
    if (capability.kind !== 'write' || capability.contract.control !== 'approval' || !capability.prepare) return;
    const source = scoped.find(item => item.name === capability.prepare?.read);
    if (source?.kind !== 'read' || source.contract.effect !== 'observe' || source.observationSafety !== 'verified_read') return;
  }
  return { ...form, capability };
}

export function assistantInputSummary(definition: AssistantInputDefinition) {
  return { purpose: definition.purpose, fields: definition.fields.map(({ id, required }) => ({ id, required })) };
}

function safeArguments(input: unknown): Arguments | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const prototype: unknown = Object.getPrototypeOf(input);
  if (prototype !== null && prototype !== Object.prototype) return;
  const args: Arguments = {};
  for (const [key, value] of Object.entries(input) as Array<[string, unknown]>) {
    if (!/^[a-z][a-z0-9_]{0,79}$/u.test(key) || key === 'constructor' || key === 'prototype' ||
        typeof value !== 'string' && (typeof value !== 'number' || !Number.isSafeInteger(value))) return;
    args[key] = value;
  }
  return args;
}

export function prepareAssistantInput(definition: AssistantInputDefinition, knownArgs: unknown): {
  knownArgs: Arguments;
  fields: AssistantInputField[];
} | undefined {
  const known = safeArguments(knownArgs);
  const schema = definition.capability.toolSchema ?? definition.capability.schema;
  if (!known || !Object.entries(known).every(([key, value]) =>
    Object.hasOwn(schema.shape, key) && schema.shape[key]?.safeParse(value).success === true)) return;
  const fields = definition.fields.filter(field => !Object.hasOwn(known, field.id));
  if (fields.some(field => field.required)) return { knownArgs: known, fields };
}

export function completeAssistantInput(definition: AssistantInputDefinition, request: AssistantInputRequest, knownArgs: unknown, input: unknown): {
  submission: AssistantInputSubmission;
  arguments: Arguments;
} | undefined {
  const current = parseAssistantInputRequest(request);
  const prepared = prepareAssistantInput(definition, knownArgs);
  if (!current || !prepared || current.purpose !== definition.purpose || current.title !== definition.title ||
      current.definition.capability !== definition.capability.name || current.definition.schema_id !== definition.id ||
      current.definition.schema_revision !== definition.revision || !isDeepStrictEqual(current.fields, prepared.fields)) return;
  const submission = parseAssistantInputSubmission(current, input);
  if (!submission) return;
  const args = { ...prepared.knownArgs, ...submission.values };
  if (!(definition.capability.toolSchema ?? definition.capability.schema).safeParse(args).success) return;
  try {
    definition.capability.parseArguments?.(args);
  } catch {
    return;
  }
  return { submission, arguments: args };
}
