import { ConflictException } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { GatePickupExitReceipt, GatePickupExitReview } from '../../../packages/contracts/src/wire/features/gate/pickup-exit.js';
import type { Database } from '../database/types.js';
import { outingMovementHash } from './residential-outing-movement.js';

type Tx = Transaction<Database>;

/** The caller holds the school's shared Gate/Departure lock. */
export async function replaceCorrectedPickupPlan(tx: Tx, school: string, actor: string, learner: string,
  event: string, review: GatePickupExitReview, at: Date) {
  const plan = await tx.selectFrom('departure_plans as plan').innerJoin('departure_handovers as handover', join => join
    .onRef('handover.school_id','=','plan.school_id').onRef('handover.plan_id','=','plan.id'))
    .innerJoin('schools as school','school.id','plan.school_id').selectAll('plan')
    .select(sql<boolean>`plan.service_date=(${at}::timestamptz AT TIME ZONE school.timezone)::date`.as('same_day'))
    .where('plan.school_id','=',school).where('plan.student_id','=',learner).where('plan.is_current','=',true)
    .where('plan.state','=','completed').where('plan.revision','=',review.plan_revision)
    .where('handover.id','=',review.handover_id).where('handover.gate_event_id','=',event)
    .forUpdate('plan').executeTakeFirst();
  if (!plan) throw new ConflictException('This pickup has changed or its exact handover is unavailable. Review the current gate history.');

  const outing = (await sql<{id:string;revision:number;guardian_user_id:string;window_open:boolean}>`
    SELECT outing.id, outing.revision, outing.guardian_user_id,
      (outing.pickup_from<=${at} AND outing.pickup_until>${at} AND outing.return_by>${at}
        AND stay.state='accepted' AND stay.actual_move_in_at<=${at} AND stay.actual_move_out_at IS NULL
        AND outing.return_by<=stay.planned_ends_at) AS window_open
    FROM residential_outings outing JOIN accommodation_stays stay ON stay.id=outing.stay_id AND stay.school_id=outing.school_id
    WHERE outing.school_id=${school}::uuid AND outing.student_id=${learner}::uuid
      AND outing.exit_event_id=${event}::uuid AND outing.state='away'
      AND (outing.pickup_plan_id IS NULL OR outing.pickup_plan_id=${plan.id}::uuid)
    FOR UPDATE OF outing, stay`.execute(tx)).rows[0];
  if (outing?.id !== review.outing?.id || outing?.revision !== review.outing?.revision ||
    (plan.source==='residential_outing' && outing?.id!==plan.source_reference_id)) {
    throw new ConflictException('Review the current residential outing before correcting its pickup.');
  }
  if (outing && (await sql`SELECT FROM residential_outings WHERE school_id=${school}::uuid
    AND student_id=${learner}::uuid AND id<>${outing.id}::uuid AND state IN ('approved','away') LIMIT 1`.execute(tx)).rows.length) {
    throw new ConflictException('Resolve the learner’s other approved outing before correcting this pickup.');
  }
  const state:GatePickupExitReceipt['replacement_state'] = plan.same_day && (!outing || outing.window_open) ? 'planned' : 'exception';
  await tx.updateTable('departure_plans').set({is_current:false,updated_at:at}).where('id','=',plan.id).execute();
  const replacement = await tx.insertInto('departure_plans').values({
    school_id:school,student_id:learner,service_date:plan.service_date,revision:plan.revision+1,state,
    mode:plan.mode,authority_id:plan.authority_id,trip_id:plan.trip_id,stop_id:plan.stop_id,
    external_arrangement:plan.external_arrangement,source:plan.source,source_reference_id:plan.source_reference_id,
    supersedes_plan_id:plan.id,approved_by:plan.approved_by,approved_at:plan.approved_at,created_by:actor,
    created_at:at,updated_at:at,
  }).returning('id').executeTakeFirstOrThrow();
  await sql`UPDATE gate_qr_passes SET revoked_at=${at} WHERE plan_id=${plan.id}::uuid AND used_at IS NULL
    AND revoked_at IS NULL`.execute(tx);
  return { id:replacement.id, revision:plan.revision+1, state, outing };
}

export async function restoreOutingBeforePickup(tx: Tx, school: string, actor: string, command: string,
  event: string, replacement: Awaited<ReturnType<typeof replaceCorrectedPickupPlan>>, reason: string, at: Date) {
  const outing=replacement.outing;
  if (!outing) return;
  const changed=(await sql<{revision:number}>`UPDATE residential_outings
    SET state='approved',departed_at=NULL,exit_event_id=NULL,pickup_plan_id=${replacement.id}::uuid,revision=revision+1,updated_at=${at}
    WHERE school_id=${school}::uuid AND id=${outing.id}::uuid AND revision=${outing.revision} AND exit_event_id=${event}::uuid
    RETURNING revision`.execute(tx)).rows[0];
  if (!changed) throw new ConflictException('The outing changed before its pickup correction could be saved.');
  await sql`INSERT INTO residential_outing_receipts
    (school_id,command_id,outing_id,actor_user_id,input_hash,revision,state,recorded_at,gate_correction_id,pickup_plan_id,pickup_plan_revision)
    VALUES(${school}::uuid,${command}::uuid,${outing.id}::uuid,${actor}::uuid,
      ${outingMovementHash(['pickup-exit-correction',event,outing.id,outing.revision,reason])},${changed.revision},'approved',${at},
      ${command}::uuid,${replacement.id}::uuid,${replacement.revision})`.execute(tx);
}
