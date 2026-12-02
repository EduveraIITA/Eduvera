import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { stopAgentRunBeforeDispatch } from './agent-effect-dispatch.js';

export const WORKSPACE_UI_SESSION_STEP = 'assistant_workspace_ui_session';
export const WORKSPACE_UI_SESSION_TTL_MS = 5 * 60_000;
export const CLIENT_UI_CONTEXT_STEP = 'assistant_client_ui_context';

export function workspaceUiSessionKey(sessionHash: string) {
  return createHash('sha256').update('thatcampus:workspace-ui-session:').update(sessionHash).digest('hex');
}

export async function requireWorkspaceUiAdmission(tx: Transaction<Database>, userId: string, sessionHash: string) {
  // Preference changes and explicit session revocation take this account lock
  // before touching journals. Admission takes it before reserving run capacity.
  const account = (await sql<{ enabled: boolean }>`SELECT pro_features_enabled AS enabled FROM users
    WHERE id=${userId}::uuid AND is_active FOR SHARE`.execute(tx)).rows[0];
  if (!account?.enabled) throw new ForbiddenException('Turn on Pro features in your profile to use this assistant feature.');

  const session = (await sql`SELECT 1 FROM auth_sessions WHERE token_hash=${sessionHash}
    AND user_id=${userId}::uuid AND expires_at>clock_timestamp()`.execute(tx)).rows[0];
  if (!session) throw new UnauthorizedException('This app control session has expired. Sign in to start a new request.');
}

export async function legacyClientUiAuthorized(db: Kysely<Database>, runId: string, sessionHash: string | undefined, lock = false) {
  const context = (await sql<{ result: { session_key?: string; revoked?: boolean } }>`SELECT result FROM agent_tool_steps
    WHERE run_id=${runId}::uuid AND capability=${CLIENT_UI_CONTEXT_STEP} AND kind='handoff'
    ${lock ? sql`FOR SHARE` : sql``}`.execute(db)).rows[0]?.result;
  const sessionKey = sessionHash ? workspaceUiSessionKey(sessionHash) : undefined;
  return Boolean(context && context.revoked !== true && context.session_key === sessionKey);
}

export async function revokeWorkspaceUiFlows(
  tx: Transaction<Database>,
  userId: string,
  {answer,revokedSessionHashes,approvalAnswer}: {answer:string; revokedSessionHashes?:readonly string[]; approvalAnswer?:string},
) {
  if (revokedSessionHashes?.length === 0) return;
  const sessionKeys = revokedSessionHashes?.map(workspaceUiSessionKey);
  // Lock the journal before touching its current run. Issue and receipt take
  // the same order, so a continuation racing revocation is included as well.
  const workspaceHeads = (await sql<{ thread_id: string; head_id: string }>`WITH locked AS (
    SELECT root.id, run.thread_id FROM agent_tool_steps root
    JOIN agent_runs run ON run.id=root.run_id JOIN agent_threads thread ON thread.id=run.thread_id
    WHERE root.capability=${WORKSPACE_UI_SESSION_STEP} AND thread.owner_id=${userId}::uuid
      AND root.created_at>clock_timestamp()-(${WORKSPACE_UI_SESSION_TTL_MS} * interval '1 millisecond')
      AND root.result->>'stopped'='false'
      ${sessionKeys ? sql`AND root.input->>'session_key'=ANY(${sessionKeys}::text[])` : sql``}
    ORDER BY root.id FOR UPDATE OF root
  ) UPDATE agent_tool_steps root SET result=jsonb_set(root.result,'{stopped}','true'::jsonb)
    FROM locked WHERE root.id=locked.id RETURNING locked.thread_id,root.result->>'head' AS head_id`.execute(tx)).rows;

  const legacyHeads = (await sql<{ thread_id: string; head_id: string }>`WITH locked AS (
    SELECT context.id,run.id AS run_id,run.thread_id FROM agent_tool_steps context
    JOIN agent_runs run ON run.id=context.run_id JOIN agent_threads thread ON thread.id=run.thread_id
    WHERE context.capability=${CLIENT_UI_CONTEXT_STEP} AND context.kind='handoff' AND thread.owner_id=${userId}::uuid
      AND run.status IN ('running','completed') AND context.result->>'revoked' IS DISTINCT FROM 'true'
      ${sessionKeys ? sql`AND context.result->>'session_key'=ANY(${sessionKeys}::text[])` : sql``}
      AND NOT EXISTS (SELECT 1 FROM agent_runs newer WHERE newer.thread_id=run.thread_id
        AND (newer.created_at,newer.id)>(run.created_at,run.id))
    ORDER BY context.id FOR UPDATE OF context
  ) UPDATE agent_tool_steps context SET result=jsonb_set(context.result,'{revoked}','true'::jsonb)
    FROM locked WHERE context.id=locked.id RETURNING locked.thread_id,locked.run_id AS head_id`.execute(tx)).rows;

  const heads = new Map([...workspaceHeads,...legacyHeads].map(head=>[head.head_id,head]));
  for (const head of heads.values()) {
    await stopAgentRunBeforeDispatch(tx,head.thread_id,head.head_id,answer,approvalAnswer);
    await sql`UPDATE agent_runs SET progress='Stopped',answer=${answer}
      WHERE id=${head.head_id}::uuid AND status='completed' AND progress IN ('Waiting for app control','Checking the app result')`.execute(tx);
  }
}
