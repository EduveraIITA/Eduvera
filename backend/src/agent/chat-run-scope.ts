import { ConflictException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type { Database } from '../database/types.js';
import { stableHash } from './stable-hash.js';

export type ChatRunScope = {
  threadId: string;
  actorId: string;
  institutionId: string;
  childId: string | null;
  namespaceId: string;
  sessionHash?: string;
  origin: string | null;
};

const scopeSchema = z.strictObject({
  version: z.literal('chat.v1'),
  threadId: z.uuid(), actorId: z.uuid(), institutionId: z.uuid(), childId: z.uuid().nullable(),
  namespaceId: z.string(), origin:z.string().nullable(), sessionKey: z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
});
type StoredScope = z.infer<typeof scopeSchema>;

function sessionKey(tokenHash: string) {
  return createHash('sha256').update('thatcampus:chat-run-session:').update(tokenHash).digest('hex');
}

function storeScope(scope: ChatRunScope): StoredScope {
  const { sessionHash, ...authority } = scope;
  return { version: 'chat.v1', ...authority, sessionKey: sessionHash ? sessionKey(sessionHash) : null };
}

async function checkScope(db: Kysely<Database>, scope: StoredScope, lockAccount: boolean) {
  if (scope.namespaceId !== `live:${scope.institutionId}` && !(scope.namespaceId === 'live:global' && scope.childId)) {
    throw new ForbiddenException('The Assistant is available in Live only.');
  }
  const active = (await sql`SELECT 1 FROM users WHERE id=${scope.actorId}::uuid AND is_active AND pro_features_enabled
    ${lockAccount ? sql`FOR SHARE` : sql``}`.execute(db)).rows[0];
  if (!active) throw new ForbiddenException('Turn on Pro features in your profile to use the Assistant.');
  const thread = (await sql`SELECT 1 FROM agent_threads WHERE id=${scope.threadId}::uuid AND NOT archived
    AND owner_id=${scope.actorId}::uuid AND school_id=${scope.institutionId}::uuid
    AND student_id IS NOT DISTINCT FROM ${scope.childId}::uuid`.execute(db)).rows[0];
  if (!thread) throw new ConflictException('Start a new conversation in your current campus and learner context.');
  if (scope.sessionKey) {
    const activeSchool = scope.namespaceId === 'live:global' ? null : scope.institutionId;
    const session = (await sql`SELECT 1 FROM auth_sessions session
      WHERE session.user_id=${scope.actorId}::uuid AND session.active_school_id IS NOT DISTINCT FROM ${activeSchool}::uuid
        AND session.expires_at>clock_timestamp() AND NOT session.is_public_demo
        AND encode(digest('thatcampus:chat-run-session:' || session.token_hash,'sha256'),'hex')=${scope.sessionKey}
        AND NOT EXISTS(SELECT 1 FROM auth_session_execution_environments world WHERE world.token_hash=session.token_hash)`
      .execute(db)).rows[0];
    if (!session) throw new UnauthorizedException('This Assistant session or campus has changed. Start a new request.');
  }
}

export async function admitChatRun(tx: Transaction<Database>, scope: ChatRunScope) {
  const stored = storeScope(scope);
  await checkScope(tx, stored, true);
  return stored;
}

export async function bindChatRun(tx: Transaction<Database>, runId: string, scope: StoredScope) {
  await sql`INSERT INTO agent_run_execution_policies(run_id,snapshot)
    VALUES(${runId}::uuid,${JSON.stringify(scope)}::jsonb)`.execute(tx);
}

export async function assertChatRun(db: Kysely<Database>, runId: string, requestScope?: ChatRunScope, lockAccount = false) {
  const row = (await sql<{ snapshot: unknown }>`SELECT snapshot FROM agent_run_execution_policies WHERE run_id=${runId}::uuid`
    .execute(db)).rows[0];
  const stored = scopeSchema.safeParse(row?.snapshot);
  if (!stored.success) throw new ConflictException('This earlier Assistant request cannot continue. Start a new request.');
  if (requestScope && stableHash(stored.data) !== stableHash(storeScope(requestScope))) {
    throw new ConflictException('This Assistant request belongs to another session or scope.');
  }
  await checkScope(db, stored.data, lockAccount);
  return stored.data;
}
