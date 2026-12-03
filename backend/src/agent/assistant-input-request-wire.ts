import { z } from 'zod';
import type {
  AssistantInputField, AssistantInputRequest, AssistantInputSubmission,
} from '../../../packages/contracts/src/assistant-input-request-contract.js';

export const ASSISTANT_INPUT_REQUEST_HEADER = 'x-thatcampus-assistant-input';
export const ASSISTANT_INPUT_REQUEST_VERSION = '2';

const uuid = z.string().regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u);
const key = z.string().regex(/^[a-z][a-z0-9_]{0,79}$/u).refine(value => value !== 'prototype' && value !== 'constructor');
const revision = z.number().int().nonnegative().max(2_147_483_647);
const length = z.number().int().min(1).max(2400);
const safeText = (value: string, multiline: boolean): boolean =>
  !/[\p{Cc}\p{Cs}]/u.test(multiline ? value.replace(/[\n\t]/gu, '') : value);
const label = z.string().min(1).max(160).refine(value => value.trim() === value && safeText(value, false));
const day = z.iso.date().refine(value => !value.startsWith('0000'));
const instant = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{3})?Z$/u)
  .refine(value => day.safeParse(value.slice(0, 10)).success);
const unique = (items: readonly { id: string }[]) => new Set(items.map(item => item.id)).size === items.length;

const common = { id: key, label, required: z.boolean() };
const choice = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/u), label });
const field = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.enum(['text', 'long_text']), min_length: length, max_length: length })
    .refine(candidate => candidate.min_length <= candidate.max_length),
  z.strictObject({ ...common, kind: z.literal('date') }),
  z.strictObject({ ...common, kind: z.literal('choice'), choices: z.array(choice).min(1).max(24).refine(unique) }),
]);
const requestSchema = z.strictObject({
  version: z.literal(ASSISTANT_INPUT_REQUEST_VERSION), thread_id: uuid, run_id: uuid, input_id: uuid,
  purpose: z.enum(['read_parameters', 'task_details']),
  definition: z.strictObject({ capability: key, schema_id: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/u), schema_revision: revision.min(1) }),
  title: label, expires_at: instant, fields: z.array(field).min(1).max(12).refine(unique),
});
const submissionSchema = z.strictObject({
  version: z.literal(ASSISTANT_INPUT_REQUEST_VERSION), input_id: uuid, request_id: uuid, values: z.unknown(),
});

export function parseAssistantInputRequest(value: unknown): AssistantInputRequest | undefined {
  const parsed = requestSchema.safeParse(value);
  if (parsed.success) return parsed.data;
}

function validValue(field: AssistantInputField, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (field.kind === 'date') return day.safeParse(value).success;
  if (field.kind === 'choice') return field.choices.some(choice => choice.id === value);
  return value.length <= field.max_length && value.trim().length >= field.min_length && safeText(value, field.kind === 'long_text');
}

export function parseAssistantInputSubmission(request: AssistantInputRequest, value: unknown): AssistantInputSubmission | undefined {
  const parsed = submissionSchema.safeParse(value);
  if (!parsed.success || parsed.data.input_id !== request.input_id) return;
  const answers = parsed.data.values;
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return;
  const prototype: unknown = Object.getPrototypeOf(answers);
  if (prototype !== null && prototype !== Object.prototype) return;
  const entries = Object.entries(answers) as Array<[string, unknown]>;
  const values: Record<string, string> = {};
  for (const [id, answer] of entries) {
    const field = request.fields.find(item => item.id === id);
    if (!field || !validValue(field, answer)) return;
    values[id] = answer;
  }
  if (request.fields.some(field => field.required && !Object.hasOwn(values, field.id))) return;
  return { version: parsed.data.version, input_id: parsed.data.input_id, request_id: parsed.data.request_id, values };
}
