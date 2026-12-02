import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import type {
  AssistantBehaviorMode, AssistantExecutionPolicy, AssistantPolicyChange, AssistantPolicyReference,
} from '../../../packages/contracts/src/assistant-execution-policy-contract.js';
import type { Database } from '../database/types.js';
import { requireAssistantOperation, type AssistantOperation } from './assistant-mode-operations.js';

const VERSION = '1';
const COUNTER_MAX = 2_147_483_647;
const GRANT_MINUTES = 5;
export const ASSISTANT_EXECUTION_POLICY_HEADER = 'x-thatcampus-assistant-policy';

const counter = z.number().int().min(0).max(COUNTER_MAX);
export const assistantPolicyReferenceSchema = z.object({
  version: z.literal(VERSION), context_id: z.uuid(), revision: counter,
  client_id: z.uuid(), view_session: z.uuid(), generation: counter, grant_id: z.uuid().optional(),
}).strict();
const changeSchema = z.object({
  expected_revision: counter, mode: z.enum(['chat', 'interactive', 'read_only']), client_id: z.uuid(),
  view_session: z.uuid(), generation: counter, presentation: z.enum(['compact', 'fullscreen', 'split']), request_id: z.uuid(),
}).strict();

export function parseAssistantPolicyReference(input: unknown): AssistantPolicyReference {
  const value = assistantPolicyReferenceSchema.parse(input);
  const { grant_id, ...reference } = value;
  return grant_id ? { ...reference, grant_id } : reference;
}

export function parseAssistantPolicyChange(input: unknown): AssistantPolicyChange {
  return changeSchema.parse(input);
}

export function readAssistantPolicyHeader(input: unknown): AssistantPolicyReference | undefined {
  if (input === undefined) return;
  if (typeof input !== 'string' || input.length > 512) throw new BadRequestException('Invalid Assistant execution policy reference.');
  try { return parseAssistantPolicyReference(JSON.parse(input)); }
  catch { throw new BadRequestException('Invalid Assistant execution policy reference.'); }
}

export type AssistantPolicyScope = {
  threadId: string;
  actorId: string;
  institutionId: string;
  childId: string | null;
  namespaceId: string;
  sessionHash?: string;
  origin?: string;
};

type PersistedScope = Omit<AssistantPolicyScope, 'sessionHash' | 'origin'> & {
  sessionKey: string | null;
  origin: string | null;
};
type LegacyChatPolicy = {
  version: '1'; context_id: string | null; revision: number; mode: 'chat'; route: 'api';
  effect_ceiling: 'authorized'; client_id: null; view_session: null; generation: 0; grant: null;
};
export type AssistantPolicyAdmission = {
  scope: PersistedScope;
  policy: AssistantExecutionPolicy | LegacyChatPolicy;
  reference: AssistantPolicyReference | null;
  preferenceRevision: number;
};

type PolicyPreference = { read_only: boolean; revision: number };

type PolicyRow = {
  context_id: string; revision: number; preference_revision: number; namespace_id: string; mode: AssistantBehaviorMode;
  client_id: string; session_key: string; origin: string | null; view_session: string | null; generation: number;
  grant_id: string | null; grant_expires_at: Date | null; grant_current: boolean;
};
type PolicyRevocation = (tx: Transaction<Database>, previous: AssistantExecutionPolicy, updated: AssistantExecutionPolicy) => Promise<void>;

function policySessionKey(sessionHash: string) {
  return createHash('sha256').update('thatcampus:assistant-policy-session:').update(sessionHash).digest('hex');
}

/** Call under the existing account-row write lock when a sign-in changes its
 * institution/world or loses Pro. Retain history and an explicit Read-only preference. */
export async function retireAssistantClientPolicies(tx: Transaction<Database>, actorId: string, sessionHash?: string) {
  let retire = tx.updateTable('agent_execution_policies').set({
    revision: sql<number>`LEAST(revision::bigint+1,${COUNTER_MAX})::int`,
    mode: sql<AssistantBehaviorMode>`CASE WHEN mode='interactive' THEN 'chat' ELSE mode END`,
    view_session: null, generation: 0, grant_id: null, grant_expires_at: null, updated_at: sql<Date>`clock_timestamp()`,
  }).where(sql<boolean>`thread_id IN (SELECT id FROM agent_threads WHERE owner_id=${actorId}::uuid)`)
    .where('view_session','is not',null);
  if (sessionHash !== undefined) retire = retire.where('session_key','=',policySessionKey(sessionHash));
  await retire.execute();
}

function persistScope(scope: AssistantPolicyScope): PersistedScope {
  const { sessionHash, origin, ...authority } = scope;
  return {
    ...authority, origin: origin ?? null, sessionKey: sessionHash ? policySessionKey(sessionHash) : null,
  };
}

function sameAuthority(a: PersistedScope, b: PersistedScope) {
  return a.threadId === b.threadId && a.actorId === b.actorId && a.institutionId === b.institutionId &&
    a.childId === b.childId && a.namespaceId === b.namespaceId;
}

function sameTransport(a: PersistedScope, b: PersistedScope) {
  return sameAuthority(a, b) && a.sessionKey === b.sessionKey && a.origin === b.origin;
}

function sameReference(a: AssistantPolicyReference | null | undefined, b: AssistantPolicyReference | null | undefined) {
  if (!a || !b) return !a && !b;
  return a.version === b.version && a.context_id === b.context_id && a.revision === b.revision &&
    a.client_id === b.client_id && a.view_session === b.view_session && a.generation === b.generation &&
    a.grant_id === b.grant_id;
}

/** Acquire before run/approval/journal locks. The account lock is taken first by
 * negotiated sends and effect claims to compose with Pro/session revocation. */
export async function lockAssistantPolicy(tx: Transaction<Database>, threadId: string) {
  await sql`SELECT pg_advisory_xact_lock(hashtext('assistant-execution-policy'), hashtext(${threadId}))`.execute(tx);
}

function assertLive(scope: Pick<PersistedScope, 'namespaceId' | 'institutionId' | 'childId'>) {
  // A relationship-selected child can supply the institution without an active
  // campus on the app session. The thread still binds that exact school and child.
  if (scope.namespaceId !== `live:${scope.institutionId}` && !(scope.namespaceId === 'live:global' && scope.childId)) {
    throw new ForbiddenException('Assistant policies are available in Live only.');
  }
}

async function assertThread(db: Kysely<Database>, scope: PersistedScope) {
  const thread = (await sql<{ id: string }>`SELECT id FROM agent_threads WHERE id=${scope.threadId}::uuid AND NOT archived
    AND owner_id=${scope.actorId}::uuid AND school_id=${scope.institutionId}::uuid
    AND student_id IS NOT DISTINCT FROM ${scope.childId}::uuid`.execute(db)).rows[0];
  if (!thread) throw new NotFoundException('Conversation is unavailable in this Assistant scope.');
}

async function lockAccount(tx: Transaction<Database>, actorId: string, changing = false) {
  const account = (await sql<{ enabled: boolean }>`SELECT pro_features_enabled AS enabled FROM users
    WHERE id=${actorId}::uuid AND is_active ${changing ? sql`FOR NO KEY UPDATE` : sql`FOR SHARE`}`.execute(tx)).rows[0];
  if (!account?.enabled) throw new ForbiddenException('Turn on Pro features in your profile to use this Assistant feature.');
}

async function assertSession(db: Kysely<Database>, scope: PersistedScope) {
  if (!scope.sessionKey) throw new UnauthorizedException('An authenticated app session is required for this Assistant policy.');
  const activeSchool = scope.namespaceId === 'live:global' ? null : scope.institutionId;
  const session = (await sql`SELECT 1 FROM auth_sessions session
    WHERE session.user_id=${scope.actorId}::uuid AND session.active_school_id IS NOT DISTINCT FROM ${activeSchool}::uuid
      AND session.expires_at>clock_timestamp() AND NOT session.is_public_demo
      AND encode(digest('thatcampus:assistant-policy-session:' || session.token_hash, 'sha256'),'hex')=${scope.sessionKey}
      AND NOT EXISTS(SELECT 1 FROM auth_session_execution_environments world WHERE world.token_hash=session.token_hash)`
    .execute(db)).rows[0];
  if (!session) throw new UnauthorizedException('This Assistant session or campus has changed. Start a new request.');
}

async function currentPreference(db: Kysely<Database>, actorId: string): Promise<PolicyPreference> {
  return (await sql<PolicyPreference>`SELECT read_only,revision FROM agent_execution_preferences
    WHERE actor_id=${actorId}::uuid`.execute(db)).rows[0] ?? { read_only: false, revision: 0 };
}

async function changePreference(tx: Transaction<Database>, actorId: string, previous: PolicyPreference, readOnly: boolean) {
  if (previous.read_only === readOnly) return previous;
  if (previous.revision === COUNTER_MAX) throw new ConflictException('The account mode preference cannot be revised.');
  const preference = { read_only: readOnly, revision: previous.revision + 1 };
  await sql`INSERT INTO agent_execution_preferences(actor_id,read_only,revision)
    VALUES(${actorId}::uuid,${preference.read_only},${preference.revision})
    ON CONFLICT(actor_id) DO UPDATE SET read_only=EXCLUDED.read_only,revision=EXCLUDED.revision`.execute(tx);
  return preference;
}

async function currentPolicy(db: Kysely<Database>, threadId: string) {
  return (await sql<PolicyRow>`SELECT context_id,revision,preference_revision,namespace_id,mode,client_id,session_key,origin,
    view_session,generation,grant_id,grant_expires_at,COALESCE(grant_expires_at>clock_timestamp(),FALSE) AS grant_current
    FROM agent_execution_policies WHERE thread_id=${threadId}::uuid`.execute(db)).rows[0];
}

async function ensurePolicy(tx: Transaction<Database>, scope: PersistedScope, clientId: string, preference: PolicyPreference) {
  let row = await currentPolicy(tx, scope.threadId);
  if (!row) {
    await sql`INSERT INTO agent_execution_policies(thread_id,namespace_id,client_id,session_key,origin,mode,preference_revision)
      VALUES(${scope.threadId}::uuid,${scope.namespaceId},${clientId}::uuid,${scope.sessionKey},${scope.origin},
        ${preference.read_only ? 'read_only' : 'chat'},${preference.revision})`.execute(tx);
    row = await currentPolicy(tx, scope.threadId);
  }
  if (!row) throw new ConflictException('The Assistant policy scope has changed.');
  return row;
}

function matchesClient(row: PolicyRow, scope: PersistedScope, clientId: string) {
  return row.client_id === clientId && row.session_key === scope.sessionKey && row.origin === scope.origin && row.namespace_id === scope.namespaceId;
}

function effectiveMode(row: PolicyRow, preference: PolicyPreference): AssistantBehaviorMode {
  if (preference.read_only) return 'read_only';
  return row.preference_revision === preference.revision ? row.mode : 'chat';
}

function projectPolicy(row: PolicyRow, scope: PersistedScope, clientId: string, preference: PolicyPreference): AssistantExecutionPolicy {
  const mode = row.namespace_id === scope.namespaceId || preference.read_only ? effectiveMode(row, preference) : 'chat';
  const visible = row.preference_revision === preference.revision && matchesClient(row, scope, clientId);
  return {
    version: VERSION, context_id: row.context_id, revision: row.revision, mode,
    route: mode === 'interactive' ? 'workspace' : 'api',
    effect_ceiling: mode === 'read_only' ? 'observe' : 'authorized',
    client_id: clientId, view_session: visible ? row.view_session : null, generation: visible ? row.generation : 0,
    grant: mode === 'interactive' && visible && row.grant_current && row.grant_id && row.grant_expires_at
      ? { id: row.grant_id, expires_at: row.grant_expires_at.toISOString() } : null,
  };
}

function assertReference(row: PolicyRow, scope: PersistedScope, reference: AssistantPolicyReference, preference: PolicyPreference) {
  if (row.preference_revision !== preference.revision || !matchesClient(row, scope, reference.client_id) || !row.view_session ||
      row.context_id !== reference.context_id || row.revision !== reference.revision ||
      row.view_session !== reference.view_session || row.generation !== reference.generation ||
      (row.grant_id ?? undefined) !== reference.grant_id ||
      (row.mode === 'interactive' && !row.grant_current)) {
    throw new ConflictException('The Assistant mode, client, or visible session has changed. Start a new request.');
  }
}

export async function readAssistantPolicy(db: Kysely<Database>, originalScope: AssistantPolicyScope, client: unknown) {
  const scope = persistScope(originalScope), clientId = z.uuid().parse(client);
  assertLive(scope);
  return db.transaction().execute(async tx => {
    await lockAccount(tx, scope.actorId);
    await lockAssistantPolicy(tx, scope.threadId);
    await assertThread(tx, scope);
    await assertSession(tx, scope);
    const preference = await currentPreference(tx, scope.actorId);
    return projectPolicy(await ensurePolicy(tx, scope, clientId, preference), scope, clientId, preference);
  });
}

export async function changeAssistantPolicy(db: Kysely<Database>, originalScope: AssistantPolicyScope, input: unknown, revoke?: PolicyRevocation) {
  const patch = parseAssistantPolicyChange(input), scope = persistScope(originalScope);
  assertLive(scope);
  if (patch.mode === 'interactive' && patch.presentation !== 'compact') {
    throw new ForbiddenException('Enable Interactive from the mini Assistant.');
  }
  return db.transaction().execute(async tx => {
    await lockAccount(tx, scope.actorId, true);
    await lockAssistantPolicy(tx, scope.threadId);
    await assertThread(tx, scope);
    await assertSession(tx, scope);
    const preference = await currentPreference(tx, scope.actorId);
    const row = await ensurePolicy(tx, scope, patch.client_id, preference);
    const hash = createHash('sha256').update(JSON.stringify([scope, patch])).digest('hex');
    const replay = (await sql<{ request_hash: string; revision: number }>`SELECT request_hash,revision
      FROM agent_execution_policy_transitions WHERE thread_id=${scope.threadId}::uuid AND request_id=${patch.request_id}::uuid`.execute(tx)).rows[0];
    if (replay) {
      if (replay.request_hash !== hash || replay.revision !== row.revision || row.preference_revision !== preference.revision) {
        throw new ConflictException('This mode selection has already changed. Check the current Assistant mode.');
      }
      return projectPolicy(row, scope, patch.client_id, preference);
    }
    if (row.revision !== patch.expected_revision) throw new ConflictException('The Assistant mode was changed elsewhere. Check the current selection.');
    if (row.revision === COUNTER_MAX) throw new ConflictException('Start a new conversation to change this Assistant mode.');
    if (matchesClient(row, scope, patch.client_id) && row.view_session === patch.view_session && patch.generation < row.generation) {
      throw new ConflictException('This Assistant view has changed. Use its current mode controls.');
    }
    const nextPreference = await changePreference(tx, scope.actorId, preference, patch.mode === 'read_only');
    const revision = row.revision + 1;
    const grantId = patch.mode === 'interactive' ? randomUUID() : null;
    await sql`UPDATE agent_execution_policies SET revision=${revision},preference_revision=${nextPreference.revision},mode=${patch.mode},client_id=${patch.client_id}::uuid,
      namespace_id=${scope.namespaceId},session_key=${scope.sessionKey},origin=${scope.origin},view_session=${patch.view_session}::uuid,generation=${patch.generation},
      grant_id=${grantId}::uuid,grant_expires_at=CASE WHEN ${grantId}::uuid IS NOT NULL THEN clock_timestamp()+${GRANT_MINUTES} * interval '1 minute' END,
      updated_at=clock_timestamp() WHERE thread_id=${scope.threadId}::uuid`.execute(tx);
    await sql`INSERT INTO agent_execution_policy_transitions(thread_id,request_id,request_hash,revision)
      VALUES(${scope.threadId}::uuid,${patch.request_id}::uuid,${hash},${revision})`.execute(tx);
    const previous = projectPolicy(row, scope, patch.client_id, preference);
    const updated = projectPolicy((await currentPolicy(tx, scope.threadId))!, scope, patch.client_id, nextPreference);
    await revoke?.(tx, previous, updated);
    return updated;
  });
}

function legacyChat(row?: PolicyRow): LegacyChatPolicy {
  return {
    version: VERSION, context_id: row?.context_id ?? null, revision: row?.revision ?? 0,
    mode: 'chat', route: 'api', effect_ceiling: 'authorized', client_id: null, view_session: null, generation: 0, grant: null,
  };
}

export async function admitAssistantPolicy(tx: Transaction<Database>, originalScope: AssistantPolicyScope, input?: unknown): Promise<AssistantPolicyAdmission> {
  const scope = persistScope(originalScope);
  const reference = input === undefined ? null : parseAssistantPolicyReference(input);
  assertLive(scope);
  await lockAccount(tx, scope.actorId);
  await lockAssistantPolicy(tx, scope.threadId);
  const preference = await currentPreference(tx, scope.actorId);
  const row = await currentPolicy(tx, scope.threadId);
  if (!reference) {
    if (preference.read_only || row && effectiveMode(row, preference) !== 'chat') {
      throw new ForbiddenException('This conversation requires a current Assistant mode reference.');
    }
    return { scope, policy: legacyChat(row), reference, preferenceRevision: preference.revision };
  }
  await assertThread(tx, scope);
  await assertSession(tx, scope);
  if (!row) throw new ConflictException('Confirm the Assistant mode before sending a request.');
  assertReference(row, scope, reference, preference);
  return { scope, policy: projectPolicy(row, scope, reference.client_id, preference), reference, preferenceRevision: preference.revision };
}

export async function bindAssistantRunPolicy(tx: Transaction<Database>, runId: string, admission: AssistantPolicyAdmission) {
  await sql`INSERT INTO agent_run_execution_policies(run_id,snapshot) VALUES(${runId}::uuid,${JSON.stringify(admission)}::jsonb)`.execute(tx);
}

export async function assistantRunPolicy(db: Kysely<Database>, runId: string): Promise<AssistantPolicyAdmission | undefined> {
  return (await sql<{ snapshot: AssistantPolicyAdmission }>`SELECT snapshot FROM agent_run_execution_policies WHERE run_id=${runId}::uuid`
    .execute(db)).rows[0]?.snapshot;
}

/** A historical UI receipt may outlive permission to continue its original run. */
export function matchesOriginalInteractiveClient(original: AssistantPolicyAdmission | undefined, scope: AssistantPolicyScope,
  reference: AssistantPolicyReference | undefined) {
  return original?.policy.mode === 'interactive' && !!original.reference?.grant_id && !!reference &&
    sameTransport(original.scope, persistScope(scope)) && sameReference(original.reference, reference);
}

export async function assertAssistantReplayPolicy(tx: Transaction<Database>, runId: string, admitted: AssistantPolicyAdmission) {
  const original = await assistantRunPolicy(tx, runId);
  if (!original) {
    if (!admitted.reference && admitted.policy.mode === 'chat' && admitted.policy.revision === 0 && admitted.preferenceRevision === 0) return;
  } else if (sameTransport(original.scope, admitted.scope) && sameReference(original.reference, admitted.reference)
      && original.policy.mode === admitted.policy.mode && original.policy.revision === admitted.policy.revision
      && original.policy.context_id === admitted.policy.context_id && original.preferenceRevision === admitted.preferenceRevision) return;
  throw new ConflictException('This message key was already used with a different Assistant mode or client.');
}

export async function assertAssistantRunPolicy(
  db: Kysely<Database>, runId: string, operation: AssistantOperation,
  options: { scope?: AssistantPolicyScope; reference?: AssistantPolicyReference | undefined; lock?: boolean } = {},
): Promise<AssistantPolicyAdmission | undefined> {
  const original = await assistantRunPolicy(db, runId);
  if (!original) {
    // Pre-policy runs remain readable. Their execution context was never admitted.
    requireAssistantOperation('read_only', operation);
    return;
  }
  const supplied = options.scope && persistScope(options.scope);
  if (supplied && !sameAuthority(original.scope, supplied)) throw new ForbiddenException('The Assistant request belongs to another scope.');
  if (operation === 'reconcile') return original;
  assertLive(original.scope);
  requireAssistantOperation(original.policy.mode, operation);
  if (supplied && (!sameTransport(original.scope, supplied) || !sameReference(original.reference, options.reference))) {
    throw new ConflictException('This Assistant request belongs to another mode or client session.');
  }
  if (options.lock) {
    await lockAccount(db as Transaction<Database>, original.scope.actorId);
    await lockAssistantPolicy(db as Transaction<Database>, original.scope.threadId);
  }
  const preference = await currentPreference(db, original.scope.actorId);
  if (preference.revision !== original.preferenceRevision) {
    throw new ConflictException('The Assistant mode preference has changed. Start a new request.');
  }
  const row = await currentPolicy(db, original.scope.threadId);
  if (original.reference) {
    if (!row) throw new ConflictException('The Assistant execution policy is unavailable.');
    assertReference(row, original.scope, original.reference, preference);
    await assertSession(db, original.scope);
  } else if (preference.read_only || row && (effectiveMode(row, preference) !== 'chat' || row.revision !== original.policy.revision ||
             (original.policy.context_id !== null && row.context_id !== original.policy.context_id))) {
    throw new ConflictException('The Assistant mode has changed. Start a new request.');
  }
  return original;
}
