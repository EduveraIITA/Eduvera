import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';

/** Retire old executable work without deleting recorded outcomes or replaying effects. */
export async function settleRetiredAssistantRequests(tx: Transaction<Database>, threadId: string) {
  await sql`WITH older_reviews AS (
    SELECT run.id FROM agent_runs run WHERE run.thread_id=${threadId}::uuid AND run.status='confirmation'
      AND NOT EXISTS (SELECT 1 FROM agent_run_execution_policies request WHERE request.run_id=run.id
        AND request.snapshot->>'version'='chat.v1')
    ORDER BY run.id FOR UPDATE
  ), retired AS (
    UPDATE agent_actions action SET status='stale',finished_at=now(),
      receipt=jsonb_build_object('message','This earlier review closed during the Assistant update. Ask for a current review.')
    FROM older_reviews review WHERE action.run_id=review.id AND action.status='pending'
      AND action.dispatch_claimed_at IS NULL RETURNING action.run_id,action.receipt
  ) UPDATE agent_runs run SET status='completed',progress='Review closed',answer=retired.receipt->>'message',finished_at=now()
    FROM retired WHERE run.id=retired.run_id`.execute(tx);

  await sql`WITH sessions AS (
    SELECT step.result FROM agent_tool_steps step JOIN agent_runs run ON run.id=step.run_id
    WHERE run.thread_id=${threadId}::uuid AND step.kind='handoff' AND step.capability='assistant_workspace_ui_session'
  ), pending AS (
    SELECT run.id,
      COALESCE((SELECT bool_or(
        (admission.result->>'status' IS NULL OR admission.result->>'status'='uncertain')
      ) FROM agent_tool_steps admission WHERE admission.run_id=run.id AND admission.kind='handoff'
        AND admission.capability='assistant_legacy_ui_receipt'),FALSE)
      OR EXISTS (SELECT 1 FROM agent_tool_steps context WHERE context.run_id=run.id AND context.kind='handoff'
        AND context.capability='assistant_client_ui_context' AND context.result->>'legacy_receipts' IS DISTINCT FROM '1')
      OR EXISTS (SELECT 1 FROM sessions
        CROSS JOIN LATERAL jsonb_array_elements(sessions.result->'entries') entry
        WHERE sessions.result->>'head'=run.id::text AND entry->>'runId'=run.id::text
          AND (entry->>'claimed'='true' OR NOT (sessions.result ? 'stepReceipts')) AND entry->'receipt' IS NULL) AS uncertain
    FROM agent_runs run WHERE run.thread_id=${threadId}::uuid AND run.status='completed'
      AND run.progress IN ('Ready in the app','Choose a building','Waiting for app control','Checking the app result')
  ), outcomes AS (
    SELECT pending.id,CASE WHEN pending.uncertain THEN 'Check the app result' ELSE 'Earlier request closed' END AS progress,
      CASE WHEN pending.uncertain THEN 'The Assistant update closed this request. Check the affected record before retrying because an earlier step might have run.'
        ELSE 'The Assistant update closed this request. You can ask a new question.' END AS answer
    FROM pending
  ) UPDATE agent_runs run SET progress=outcomes.progress,answer=outcomes.answer
    FROM outcomes WHERE run.id=outcomes.id AND (run.progress,run.answer) IS DISTINCT FROM (outcomes.progress,outcomes.answer)`.execute(tx);
}
