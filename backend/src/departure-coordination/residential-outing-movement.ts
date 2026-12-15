import { ConflictException, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { ResidentialOutingGateReference, ResidentialOutingReceipt } from '../../../packages/contracts/src/wire/features/departure/residential-outings.js';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import type { Database } from '../database/types.js';

export type OutingMovement = { id: string; expected_revision: number };
type Tx = Transaction<Database>;
type Source = Omit<ResidentialOutingGateReference, 'return_by'> & { return_by: Date };

export async function gateResidentialOuting(db: Tx, school: string, learner: string, planId: string | null,
  planRevision: number | null, locking = false): Promise<ResidentialOutingGateReference | null> {
  const now = executionNow();
  const rows = (await sql<Source>`SELECT o.id, o.revision, o.state, o.return_by, school.timezone
    FROM residential_outings o
    JOIN accommodation_stays stay ON stay.school_id=o.school_id AND stay.id=o.stay_id
    JOIN schools school ON school.id=o.school_id
    WHERE o.school_id=${school}::uuid AND o.student_id=${learner}::uuid AND (
      o.state='away' OR
      (o.state='approved' AND o.pickup_from<=${now} AND o.pickup_until>${now} AND o.return_by>${now}
        AND stay.state='accepted' AND stay.actual_move_in_at<=${now} AND stay.actual_move_out_at IS NULL
        AND o.return_by<=stay.planned_ends_at
        AND EXISTS(SELECT FROM departure_plans plan
          WHERE plan.school_id=o.school_id AND plan.student_id=o.student_id AND plan.authority_id=o.authority_id
            AND plan.id=${planId}::uuid AND plan.revision=${planRevision}
            AND (o.pickup_plan_id=plan.id OR o.pickup_plan_id IS NULL AND NOT EXISTS (
              SELECT FROM residential_outings linked WHERE linked.school_id=o.school_id AND linked.pickup_plan_id=plan.id
                AND linked.state IN ('approved','away')
            )) AND
            guardian_pickup_pass_current(o.school_id,o.student_id,plan.id,plan.revision,o.guardian_user_id,${now})))
    ) LIMIT 2 ${locking ? sql`FOR UPDATE OF o, stay` : sql``}`.execute(db)).rows;
  if (rows.length > 1) throw new ConflictException('More than one outing matches this learner. The residential team must resolve it.');
  const row = rows[0];
  return row ? { ...row, return_by: row.return_by.toISOString() } : null;
}

export function assertOutingMovement(current: ResidentialOutingGateReference | null, direction: 'in' | 'out', requested?: OutingMovement) {
  const expected = direction === 'out' ? 'approved' : 'away';
  if (!requested && current?.state !== expected) return null;
  if (!current || current.state !== expected || !requested ||
      requested.id !== current.id || requested.expected_revision !== current.revision) {
    throw new ConflictException('Review the current residential outing before recording this movement.');
  }
  return current;
}

export function outingMovementHash(input: unknown) {
  return createHash('sha256').update(JSON.stringify(['gate-residential-movement', input])).digest('hex');
}

export async function priorOutingMovement(tx: Tx, school: string, actor: string, command: string, hash: string, linked: boolean) {
  const row = (await sql<ResidentialOutingReceipt & { actor_user_id: string; input_hash: string }>`
    SELECT outing_id id, state, revision, actor_user_id, input_hash FROM residential_outing_receipts
    WHERE school_id=${school}::uuid AND command_id=${command}::uuid`.execute(tx)).rows[0];
  if (!row && !linked) return undefined;
  if (!row || row.actor_user_id !== actor || row.input_hash !== hash) {
    throw new ConflictException('This movement reference already belongs to another action.');
  }
  return { id: row.id, revision: row.revision, state: row.state };
}

export async function recordOutingMovement(tx: Tx, school: string, actor: string, command: string, hash: string,
  current: ResidentialOutingGateReference, event: string, at: Date) {
  const changes = current.state === 'approved'
    ? sql`state='away', departed_at=${at}, exit_event_id=${event}::uuid`
    : sql`state='returned', returned_at=${at}, return_event_id=${event}::uuid`;
  const updated = (await sql<ResidentialOutingReceipt>`UPDATE residential_outings
    SET ${changes}, revision=revision+1, updated_at=${at}
    WHERE school_id=${school}::uuid AND id=${current.id}::uuid AND revision=${current.revision} AND state=${current.state}
    RETURNING id,revision,state`.execute(tx)).rows[0];
  if (!updated) throw new ForbiddenException('The outing changed before movement could be saved.');
  await sql`INSERT INTO residential_outing_receipts (school_id,command_id,outing_id,actor_user_id,input_hash,revision,state,recorded_at)
    VALUES(${school}::uuid,${command}::uuid,${updated.id}::uuid,${actor}::uuid,${hash},${updated.revision},${updated.state},${at})`.execute(tx);
  return updated;
}

export async function matchesOutingPickup(tx: Tx, school: string, learner: string, plan: string | null) {
  if (!plan) return false;
  const rows = await sql`SELECT 1 FROM departure_plans plan
    JOIN schools school ON school.id=plan.school_id
    WHERE plan.school_id=${school}::uuid AND plan.student_id=${learner}::uuid AND plan.id=${plan}::uuid
      AND (plan.source='residential_outing' OR EXISTS (
        SELECT FROM residential_outings o WHERE o.school_id=plan.school_id AND o.student_id=plan.student_id
          AND o.authority_id=plan.authority_id AND (o.pickup_from AT TIME ZONE school.timezone)::date=plan.service_date
          AND o.state IN ('submitted','approved')
      ))`.execute(tx);
  return rows.rows.length > 0;
}

export async function assertNoUnreadyOutingPickup(tx: Tx, school: string, learner: string, plan: string | null) {
  if (await matchesOutingPickup(tx,school,learner,plan)) {
    throw new ConflictException('The residential outing requires current approval and an open pickup window.');
  }
}
