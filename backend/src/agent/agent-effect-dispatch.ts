import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { DatabaseService } from '../database/database.service.js';
import type { Database } from '../database/types.js';

type ActiveRunStatus = 'running' | 'confirmation';
type StopReceipt =
  | { cancelled: true; outcome: 'prevented' }
  | { cancelled: false; outcome: 'dispatch_committed' | 'settled'; action_status?: string };

export async function stopAgentRunBeforeDispatch(
  tx: Transaction<Database>, threadId: string, runId: string, answer: string, approvalAnswer?: string,
): Promise<StopReceipt> {
  const run = (await sql<{ status: string }>`SELECT status FROM agent_runs
    WHERE id=${runId}::uuid AND thread_id=${threadId}::uuid FOR UPDATE`.execute(tx)).rows[0];
  if (!run) throw new NotFoundException('Request not found.');

  const action = (await sql<{ status: string; dispatch_claimed_at: Date | null }>`SELECT status,dispatch_claimed_at
    FROM agent_actions WHERE run_id=${runId}::uuid FOR UPDATE`.execute(tx)).rows[0];
  if (action?.status==='executing' && action.dispatch_claimed_at) {
    return { cancelled:false, outcome:'dispatch_committed', action_status:action.status };
  }
  if (run.status==='cancelled' && action?.status!=='succeeded' && action?.status!=='uncertain') {
    return { cancelled:true, outcome:'prevented' };
  }
  if (run.status!=='running' && run.status!=='confirmation') {
    return { cancelled:false, outcome:'settled', ...(action ? { action_status:action.status } : {}) };
  }

  const dismissed = run.status==='confirmation' && approvalAnswer!==undefined;
  const message = dismissed ? approvalAnswer : answer;
  if (action && (action.status==='pending' || action.status==='executing')) {
    await sql`UPDATE agent_actions SET status='rejected',receipt=${JSON.stringify({message})}::jsonb,
      finished_at=now() WHERE run_id=${runId}::uuid`.execute(tx);
  }
  await sql`UPDATE agent_runs SET status=${dismissed ? 'completed' : 'cancelled'},answer=${message},progress=${dismissed ? 'Dismissed' : 'Cancelled'},
    finished_at=now() WHERE id=${runId}::uuid`.execute(tx);
  return { cancelled:true, outcome:'prevented' };
}

/** Commits the single decision to send. After commit the owning API and its
 * idempotency key decide the outcome. The claim is never replayed on recovery. */
export function claimAgentEffectDispatch(
  db: DatabaseService,
  input: { runId: string; actionId: string; userId: string; runStatus: ActiveRunStatus; signal?: AbortSignal; admit?: (tx: Transaction<Database>) => Promise<unknown> },
): Promise<boolean> {
  return db.transaction().execute(async tx => {
    if (input.signal?.aborted) return false;
    // Account and session changes acquire the user row before the run.
    const user = (await sql<{ enabled: boolean }>`SELECT pro_features_enabled AS enabled FROM users
      WHERE id=${input.userId}::uuid AND is_active FOR SHARE`.execute(tx)).rows[0];
    if (!user?.enabled) throw new ForbiddenException('Turn on Pro features in your profile to use this assistant feature.');
    await input.admit?.(tx);
    const run = (await sql<{ id: string }>`SELECT id FROM agent_runs WHERE id=${input.runId}::uuid
      AND status=${input.runStatus}
      AND (${input.runStatus}<>'running' OR lease_expires_at>clock_timestamp()) FOR UPDATE`.execute(tx)).rows[0];
    if (!run || input.signal?.aborted) return false;
    const action = (await sql<{ id: string }>`UPDATE agent_actions SET dispatch_claimed_at=clock_timestamp()
      WHERE id=${input.actionId}::uuid AND run_id=${input.runId}::uuid
      AND status='executing' AND dispatch_claimed_at IS NULL RETURNING id`.execute(tx)).rows[0];
    if (!action) return false;
    await sql`UPDATE agent_runs SET progress='Waiting for application result' WHERE id=${input.runId}::uuid`.execute(tx);
    return true;
  });
}
