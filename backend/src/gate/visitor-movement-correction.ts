import { ConflictException, NotFoundException } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';

type Tx = Transaction<Database>;

export interface VisitorMovementReview {
  direction: 'in' | 'out';
  expected_revision: number;
}

export interface VisitorMovementCorrection {
  id: string;
  movement_id: string;
  kind: 'visitor';
  recorded_at: Date;
  reason: string;
  visitor_movement: { direction: 'in' | 'out'; revision: number; state: 'approved' | 'inside' };
}

export async function findVisitorMovementCorrection(tx: Tx, school: string, actor: string, command: string): Promise<VisitorMovementCorrection | null> {
  const row = (await sql<{
    id: string; visitor_id: string; recorded_at: Date; reason: string; direction: 'in' | 'out';
    resulting_revision: number; resulting_state: 'approved' | 'inside';
  }>`SELECT id,visitor_id,recorded_at,reason,direction,resulting_revision,resulting_state
    FROM gate_visitor_movement_corrections WHERE id=${command}::uuid AND school_id=${school}::uuid
      AND actor_user_id=${actor}::uuid`.execute(tx)).rows[0];
  return row ? {
    id:row.id,movement_id:row.visitor_id,kind:'visitor',recorded_at:row.recorded_at,reason:row.reason,
    visitor_movement:{direction:row.direction,revision:row.resulting_revision,state:row.resulting_state},
  } : null;
}

export async function visitorCorrectionReferenceExists(tx: Tx, command: string) {
  return Boolean((await sql`SELECT 1 FROM gate_visitor_movement_corrections WHERE id=${command}::uuid`.execute(tx)).rows.length);
}

export async function correctVisitorMovement(tx: Tx, school: string, actor: string, visitor: string, command: string,
  reason: string, reviewed: VisitorMovementReview, now: Date) {
  const previous = (await sql<{
    request_id:string|null;revision:number;state:string;
    checked_in_at:Date|null;checked_out_at:Date|null;entry_revision:number|null;exit_revision:number|null;
  }>`SELECT request_id,revision,state,checked_in_at,checked_out_at,entry_revision,exit_revision
    FROM gate_visitors WHERE school_id=${school}::uuid AND id=${visitor}::uuid FOR UPDATE`.execute(tx)).rows[0];
  if (!previous) throw new NotFoundException('This visitor movement is unavailable.');
  const entry = reviewed.direction === 'in';
  const observed = entry ? previous.checked_in_at : previous.checked_out_at;
  const movementRevision = entry ? previous.entry_revision : previous.exit_revision;
  if (previous.revision !== reviewed.expected_revision || previous.state !== (entry ? 'inside' : 'out') ||
      !observed || observed > now || !movementRevision || (entry && previous.checked_out_at)) {
    throw new ConflictException('This visitor movement changed. Review the latest operating record.');
  }

  const state = entry ? 'approved' : 'inside';
  const nextRevision = previous.revision + 1;
  const revertMovement = entry ? sql`checked_in_at=NULL,entry_revision=NULL` : sql`checked_out_at=NULL,exit_revision=NULL`;
  await sql`UPDATE gate_visitors SET state=${state},revision=${nextRevision},${revertMovement},token_hash=NULL,pass_expires_at=NULL
    WHERE school_id=${school}::uuid AND id=${visitor}::uuid`.execute(tx);
  await sql`INSERT INTO gate_visitor_movement_corrections
    (id,school_id,visitor_id,direction,source_revision,movement_revision,occurred_at,recorded_at,
      resulting_revision,resulting_state,actor_user_id,reason)
    VALUES(${command}::uuid,${school}::uuid,${visitor}::uuid,${reviewed.direction},${previous.revision},
      ${movementRevision},${observed},${now},${nextRevision},${state},${actor}::uuid,${reason})`.execute(tx);
  return { sourceRef: previous.request_id ?? visitor, sourceRecordId: `${visitor}:${movementRevision}` };
}
