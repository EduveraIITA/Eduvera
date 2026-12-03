import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from '../database/types.js';
import type { AuthenticatedRequest } from '../common/request.js';
import { assertChatRun } from './chat-run-scope.js';
import { ASSISTANT_INPUT_REQUEST_HEADER, parseAssistantInputRequest, type AssistantInputDefinition, type AssistantInputField } from './assistant-input-definitions.js';
import { ASSISTANT_INPUT_REQUEST_VERSION } from './assistant-input-request-wire.js';
import { stableHash } from './gateway.js';
import type { ToolDefinition } from './providers.js';

export function offeredAssistantInput(request: AuthenticatedRequest) {
  return request.headers[ASSISTANT_INPUT_REQUEST_HEADER] === ASSISTANT_INPUT_REQUEST_VERSION && Boolean(request.sessionHash) &&
    !request.internalAgentDelegation && !request.hostedCampusSimulator && !request.publicDemo && request.executionEnvironment?.kind!=='simulation';
}

export const assistantInputToolArguments = z.object({
  capability: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/u),
  known_arguments: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,79}$/u), z.union([z.string().max(4000), z.number().int()]))
    .refine(value=>Object.keys(value).length<=12).optional(),
}).strict();
export const assistantInputTool: ToolDefinition = {
  name: 'request_assistant_input',
  description: 'Ask the user for missing details in a conversation form using an available form-capable tool. Call this by itself. Supply only tool arguments the user actually gave or confirmed. Submitting details can read authorized data or prepare a separate review. It does not approve a change.',
  parameters: z.toJSONSchema(assistantInputToolArguments, { io:'input' }),
};

const ASSISTANT_INPUT_CONTINUATION_STEP = 'assistant_input_continuation';
const savedInput = assistantInputToolArguments.omit({known_arguments:true}).extend({
  source_run_id:z.uuid(), arguments:z.record(z.string(),z.union([z.string(),z.number().int()])),
});
type Checkpoint = {
  id: string; run_id: string; request: unknown; known_args: unknown; current: boolean;
  status: 'waiting' | 'answered' | 'dismissed';
  response_key: string | null; response_hash: string | null; continuation_run_id: string | null;
};

export async function assistantInputCheckpoint(db: Kysely<Database>, threadId: string, runId: string, lock = false) {
  const row = (await sql<Checkpoint>`SELECT input.*, input.expires_at>clock_timestamp() AS current
    FROM agent_input_requests input JOIN agent_runs run ON run.id=input.run_id
    WHERE input.run_id=${runId}::uuid AND run.thread_id=${threadId}::uuid
    ${lock ? sql`FOR UPDATE OF run,input` : sql``}`.execute(db)).rows[0];
  if (!row) return;
  const request = parseAssistantInputRequest(row.request);
  if (!request || request.thread_id!==threadId || request.run_id!==runId || request.input_id!==row.id) {
    throw new ConflictException('This saved input form is unavailable. Continue with a new message.');
  }
  return { ...row, request };
}

export async function stageAssistantInput(tx: Transaction<Database>, threadId: string, runId: string,
  definition: AssistantInputDefinition, knownArgs: Record<string, string | number>, fields: AssistantInputField[]) {
  await assertChatRun(tx,runId,undefined,true);
  const run=(await sql<{ expires_at:Date }>`SELECT clock_timestamp()+interval '15 minutes' AS expires_at FROM agent_runs
    WHERE id=${runId}::uuid AND thread_id=${threadId}::uuid AND status='running' AND lease_expires_at>clock_timestamp() FOR UPDATE`.execute(tx)).rows[0];
  if (!run) throw new ConflictException('This Assistant request has stopped.');
  const inputId=randomUUID();
  const request=parseAssistantInputRequest({
    version:ASSISTANT_INPUT_REQUEST_VERSION,thread_id:threadId,run_id:runId,input_id:inputId,title:definition.title,purpose:definition.purpose,
    definition:{capability:definition.capability.name,schema_id:definition.id,schema_revision:definition.revision},
    expires_at:run.expires_at.toISOString(),fields,
  });
  if (!request) throw new ConflictException('This input form could not be prepared.');
  await sql`INSERT INTO agent_input_requests(id,run_id,request,known_args,expires_at)
    VALUES (${inputId}::uuid,${runId}::uuid,${JSON.stringify(request)}::jsonb,${JSON.stringify(knownArgs)}::jsonb,${run.expires_at})`.execute(tx);
  const answer=definition.purpose==='task_details'
    ? 'Fill in the details to prepare a review.'
    : 'Choose the details for this lookup.';
  await sql`UPDATE agent_runs SET status='completed', progress='Waiting for details',
    answer=${answer},
    finished_at=now() WHERE id=${runId}::uuid`.execute(tx);
}

export async function recordAssistantInputContinuation(tx:Transaction<Database>,runId:string,sourceRunId:string,
  capability:string,args:Record<string,string|number>) {
  const input=savedInput.parse({source_run_id:sourceRunId,capability,arguments:args});
  await sql`INSERT INTO agent_tool_steps(run_id,capability,kind,input,result,snapshot_hash)
    VALUES (${runId}::uuid,${ASSISTANT_INPUT_CONTINUATION_STEP},'handoff',${JSON.stringify(input)}::jsonb,'{}'::jsonb,${stableHash(input)})`.execute(tx);
}

export async function restoreAssistantInputContinuation(db:Kysely<Database>,runId:string) {
  const row=(await sql<{input:unknown;snapshot_hash:string;run_id:string}>`SELECT step.input,step.snapshot_hash,source.run_id
    FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
    JOIN agent_input_requests source ON source.continuation_run_id=step.run_id AND source.status='answered'
    JOIN agent_runs original ON original.id=source.run_id AND original.thread_id=run.thread_id
    WHERE step.run_id=${runId}::uuid AND step.capability=${ASSISTANT_INPUT_CONTINUATION_STEP} AND step.kind='handoff'
      AND source.request->'definition'->>'capability'=step.input->>'capability'`.execute(db)).rows[0];
  const input=row && savedInput.safeParse(row.input);
  if (!input?.success || input.data.source_run_id!==row?.run_id || stableHash(input.data)!==row.snapshot_hash) {
    throw new ConflictException('The saved Assistant form response could not be verified.');
  }
  return input.data;
}

export async function dismissThreadAssistantInput(tx: Transaction<Database>, threadId: string) {
  await sql`UPDATE agent_input_requests input SET status='dismissed' FROM agent_runs run
    WHERE run.id=input.run_id AND run.thread_id=${threadId}::uuid AND input.status='waiting'`.execute(tx);
}

export async function dismissRunAssistantInput(tx: Transaction<Database>, runId: string) {
  const rows=(await sql`UPDATE agent_input_requests SET status='dismissed' WHERE run_id=${runId}::uuid
    AND status='waiting' AND expires_at>clock_timestamp() RETURNING id`.execute(tx)).rows;
  if (!rows.length) return false;
  await sql`UPDATE agent_runs SET answer='Input form dismissed.',progress='Dismissed' WHERE id=${runId}::uuid`.execute(tx);
  return true;
}
