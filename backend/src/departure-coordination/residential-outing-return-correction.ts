import { ConflictException } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { outingMovementHash, type OutingMovement } from './residential-outing-movement.js';

type Tx = Transaction<Database>;
type ReturnSource = { id: string; revision: number; exit_event_id: string; guardian_user_id: string };

export async function reviewOutingReturnCorrection(
  tx: Tx, school: string, learner: string, event: string, at: Date, requested?: OutingMovement,
) {
  const source = (await sql<ReturnSource>`
    SELECT id,revision,exit_event_id,guardian_user_id FROM residential_outings
    WHERE school_id=${school}::uuid AND student_id=${learner}::uuid AND return_event_id=${event}::uuid AND state='returned'
    FOR UPDATE
  `.execute(tx)).rows[0];
  if (!source && !requested) return null;
  if (!source || !requested || source.id !== requested.id || source.revision !== requested.expected_revision) {
    throw new ConflictException('Review the current residential outing before correcting its return.');
  }
  const prior = await tx.selectFrom('gate_events').select('id')
    .where('student_id','=',learner).where('id','!=',event).where('occurred_at','<=',at)
    .where(sql<boolean>`gate_movement_is_effective(id,NULL,${at})`)
    .orderBy('occurred_at','desc').orderBy('id','desc').executeTakeFirst();
  if (prior?.id !== source.exit_event_id) {
    throw new ConflictException('The recorded outing exit is no longer the preceding effective gate movement.');
  }
  const newerOuting = await sql`SELECT FROM residential_outings
    WHERE school_id=${school}::uuid AND student_id=${learner}::uuid AND id<>${source.id}::uuid
      AND state IN ('approved','away') LIMIT 1`.execute(tx);
  if (newerOuting.rows.length) {
    throw new ConflictException('Resolve the learner’s other approved outing before correcting this return.');
  }
  return source;
}

/** The caller holds the shared departure lock and writes the Gate correction in the same transaction. */
export async function reopenCorrectedOutingReturn(
  tx: Tx, school: string, actor: string, command: string, source: ReturnSource, event: string, reason: string, at: Date,
) {
  const changed = (await sql<{id:string;revision:number;state:'away'}>`UPDATE residential_outings
    SET state='away',returned_at=NULL,return_event_id=NULL,revision=revision+1,updated_at=${at}
    WHERE school_id=${school}::uuid AND id=${source.id}::uuid AND state='returned'
      AND revision=${source.revision} AND return_event_id=${event}::uuid
    RETURNING id,revision,state`.execute(tx)).rows[0];
  if (!changed) throw new ConflictException('This residential outing return changed before the correction was saved.');
  const duplicate = await sql`SELECT FROM residential_outing_receipts WHERE school_id=${school}::uuid AND command_id=${command}::uuid`.execute(tx);
  if (duplicate.rows.length) throw new ConflictException('This command reference belongs to another outing action.');
  const hash = outingMovementHash(['return-correction',event,source.id,source.revision,reason]);
  await sql`INSERT INTO residential_outing_receipts
    (school_id,command_id,outing_id,actor_user_id,input_hash,revision,state,recorded_at,gate_correction_id)
    VALUES(${school}::uuid,${command}::uuid,${changed.id}::uuid,${actor}::uuid,${hash},${changed.revision},${changed.state},${at},${command}::uuid)`.execute(tx);
  return changed;
}
