import type { AssistantInputField, AssistantInputRequest, AssistantInputSubmission } from './assistant-input-request-contract.js';
export type { AssistantInputField, AssistantInputPurpose, AssistantInputRequest, AssistantInputSubmission } from './assistant-input-request-contract.js';

export const ASSISTANT_INPUT_REQUEST_VERSION = '2';
export const ASSISTANT_INPUT_REQUEST_HEADER = 'x-thatcampus-assistant-input';

const MAX_FIELDS = 12;
const MAX_CHOICES = 24;
const MAX_TEXT_LENGTH = 2400;
const MAX_LABEL_LENGTH = 160;
const MAX_REVISION = 2_147_483_647;

type RecordValue = Record<string, unknown>;
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(value);
const identifier = (value: unknown): value is string => typeof value === 'string' &&
  /^[a-z][a-z0-9_]{0,79}$/u.test(value) && value !== 'constructor' && value !== 'prototype';
const schemaId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9._-]{0,95}$/u.test(value);
const choiceId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/u.test(value);
const counter = (value: unknown, minimum: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= MAX_REVISION;
const safeText = (value: string, multiline: boolean): boolean =>
  !/[\p{Cc}\p{Cs}]/u.test(multiline ? value.replace(/[\n\t]/gu, '') : value);
const label = (value: unknown): value is string => typeof value === 'string' &&
  value.length > 0 && value.length <= MAX_LABEL_LENGTH && value.trim() === value && safeText(value, false);

function record(value: unknown): RecordValue | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const prototype = Object.getPrototypeOf(value);
  if (prototype === Object.prototype || prototype === null) return value as RecordValue;
}

function only(value: RecordValue, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

function calendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${value}T`);
}

function instant(value: unknown): value is string {
  return typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z$/u.test(value) &&
    calendarDate(value.slice(0, 10));
}

function parseField(value: unknown): AssistantInputField | undefined {
  const field = record(value);
  if (!field || !identifier(field.id) || !label(field.label) || typeof field.required !== 'boolean') return;
  const base = { id: field.id, label: field.label, required: field.required };
  const keys = ['id', 'label', 'required', 'kind'];
  switch (field.kind) {
    case 'text':
    case 'long_text':
      if (!only(field, [...keys, 'min_length', 'max_length']) || !counter(field.min_length, 1) ||
          !counter(field.max_length, field.min_length) || field.max_length > MAX_TEXT_LENGTH) return;
      return { ...base, kind: field.kind, min_length: field.min_length, max_length: field.max_length };
    case 'date':
      if (only(field, keys)) return { ...base, kind: field.kind };
      return;
    case 'choice': {
      if (!only(field, [...keys, 'choices']) || !Array.isArray(field.choices) ||
          !field.choices.length || field.choices.length > MAX_CHOICES) return;
      const choices: Array<{ id: string; label: string }> = [];
      const ids = new Set<string>();
      for (const candidate of field.choices) {
        const choice = record(candidate);
        if (!choice || !only(choice, ['id', 'label']) || !choiceId(choice.id) || !label(choice.label) || ids.has(choice.id)) return;
        ids.add(choice.id);
        choices.push({ id: choice.id, label: choice.label });
      }
      return { ...base, kind: field.kind, choices };
    }
  }
}

export function parseAssistantInputRequest(value: unknown): AssistantInputRequest | undefined {
  const request = record(value);
  if (!request || !only(request, ['version', 'thread_id', 'run_id', 'input_id', 'purpose', 'definition', 'title', 'expires_at', 'fields']) ||
      request.version !== ASSISTANT_INPUT_REQUEST_VERSION || !uuid(request.thread_id) || !uuid(request.run_id) || !uuid(request.input_id) ||
      (request.purpose !== 'read_parameters' && request.purpose !== 'task_details') || !label(request.title) || !instant(request.expires_at) ||
      !Array.isArray(request.fields) || !request.fields.length || request.fields.length > MAX_FIELDS) return;
  const definition = record(request.definition);
  if (!definition || !only(definition, ['capability', 'schema_id', 'schema_revision']) || !identifier(definition.capability) ||
      !schemaId(definition.schema_id) || !counter(definition.schema_revision, 1)) return;
  const fields: AssistantInputField[] = [];
  const ids = new Set<string>();
  for (const candidate of request.fields) {
    const field = parseField(candidate);
    if (!field || ids.has(field.id)) return;
    ids.add(field.id);
    fields.push(field);
  }
  return {
    version: request.version, thread_id: request.thread_id, run_id: request.run_id, input_id: request.input_id,
    purpose: request.purpose, title: request.title, expires_at: request.expires_at, fields,
    definition: { capability: definition.capability, schema_id: definition.schema_id, schema_revision: definition.schema_revision },
  };
}

function validValue(field: AssistantInputField, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  switch (field.kind) {
    case 'text':
    case 'long_text':
      return value.length <= field.max_length && value.trim().length >= field.min_length && safeText(value, field.kind === 'long_text');
    case 'date':
      return calendarDate(value);
    case 'choice':
      return field.choices.some(choice => choice.id === value);
  }
}

/** Validate submitted values against the same stored request at the server. Omit unanswered optional fields. */
export function parseAssistantInputValues(request: AssistantInputRequest, value: unknown): Record<string, string> | undefined {
  const values = record(value);
  if (!values || !only(values, request.fields.map(field => field.id))) return;
  const parsed: Record<string, string> = {};
  for (const field of request.fields) {
    if (!Object.hasOwn(values, field.id)) {
      if (field.required) return;
      continue;
    }
    const answer = values[field.id];
    if (!validValue(field, answer)) return;
    parsed[field.id] = answer;
  }
  return parsed;
}

export function parseAssistantInputSubmission(request: AssistantInputRequest, value: unknown): AssistantInputSubmission | undefined {
  const body = record(value);
  if (!body || !only(body, ['version', 'input_id', 'request_id', 'values']) ||
      body.version !== ASSISTANT_INPUT_REQUEST_VERSION || body.input_id !== request.input_id || !uuid(body.request_id)) return;
  const values = parseAssistantInputValues(request, body.values);
  if (values) return { version: body.version, input_id: body.input_id, request_id: body.request_id, values };
}
