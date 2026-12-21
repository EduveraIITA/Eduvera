import { publishCampusRuleChange } from "../operating-rules/campus-rule-events.js";
import { BadRequestException, ConflictException, NotFoundException, PreconditionFailedException } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import type { Database } from '../database/types.js';
import { z } from 'zod';
import type { CampusTermWindow, CampusTermWindowReceipt } from '../../../packages/contracts/src/wire/features/campusTermWindows.js';
import type { AuthenticatedRequest } from '../common/request.js';
import type { PlanDb } from '../day-plans/contracts.js';
import { authorizeCampusPolicy, CAMPUS_TERM_MANAGE } from '../roles/campus-policy-access.js';
import { lockSchedule } from '../day-plans/schedule.js';
import { latestCampusTermDates } from './campus-term-window-source.js';

const dateRange = z.object({ starts_on: z.iso.date(), ends_on: z.iso.date() }).strict()
  .refine(range => range.starts_on <= range.ends_on, 'The end date must be on or after the start date.');
const windowInput = z.object({
  request_id: z.uuid(),
  expected_revision: z.number().int().nonnegative(),
  expected_term_revision: z.number().int().positive(),
  override: dateRange.nullable(),
}).strict();

async function scope(db: PlanDb, req: AuthenticatedRequest, schoolId: string, termId: string, campusId: string, writing = false) {
  await authorizeCampusPolicy(db, req.authUser, schoolId, campusId, CAMPUS_TERM_MANAGE, writing);
  const term = await db.selectFrom('academic_terms').select(['starts_on', 'ends_on', 'revision'])
    .where('school_id', '=', schoolId).where('id', '=', termId).where('period_kind', '=', 'teaching')
    .$if(writing, query => query.forShare()).executeTakeFirst();
  if (!term) throw new NotFoundException('Choose a current term and an active campus in this institution.');
  return term;
}

function revisionRows(db: PlanDb, schoolId: string) {
  return db.selectFrom('campus_term_window_revisions')
    .select(['school_id', 'campus_id', 'term_id', 'revision', 'term_revision', 'request_id', 'starts_on', 'ends_on'])
    .where('school_id', '=', schoolId);
}

function receipt(row: Omit<CampusTermWindowReceipt, 'override'> & { starts_on: string | null; ends_on: string | null }): CampusTermWindowReceipt {
  const { starts_on, ends_on, ...identity } = row;
  return { ...identity, override: starts_on === null || ends_on === null ? null : { starts_on, ends_on } };
}

type TermConflict = { name: string; starts_on: string; ends_on: string };

export function campusTermConflictMessage(subject: string, conflict: TermConflict) {
  if (conflict.starts_on > conflict.ends_on) {
    return `${conflict.name} has no dates within the current institution term. Review its campus term window.`;
  }
  return `${subject} at ${conflict.name} must fall within its term window, ${conflict.starts_on} through ${conflict.ends_on}.`;
}

export async function readCampusTermWindow(db: PlanDb, req: AuthenticatedRequest, schoolId: string, termId: string, campusId: string): Promise<CampusTermWindow> {
  const term = await scope(db, req, schoolId, termId, campusId);
  const current = await revisionRows(db, schoolId).where('term_id', '=', termId).where('campus_id', '=', campusId)
    .orderBy('revision', 'desc').limit(1).executeTakeFirst();
  return {
    school_id: schoolId, term_id: termId, campus_id: campusId, term_revision: term.revision,
    revision: current?.revision ?? 0, override: current ? receipt(current).override : null,
    institution_term: { starts_on: term.starts_on, ends_on: term.ends_on },
  };
}

export async function writeCampusTermWindow(db: Kysely<Database>, req: AuthenticatedRequest, schoolId: string, termId: string, campusId: string, body: unknown) {
  const input = windowInput.parse(body);
  return db.transaction().execute(async tx => {
    await lockSchedule(tx, schoolId);
    const term = await scope(tx, req, schoolId, termId, campusId, true);
    const prior = await revisionRows(tx, schoolId).where('actor_id', '=', req.authUser.id).where('request_id', '=', input.request_id).executeTakeFirst();
    if (prior) {
      if (prior.campus_id !== campusId || prior.term_id !== termId || prior.revision !== input.expected_revision + 1 ||
          prior.term_revision !== input.expected_term_revision || prior.starts_on !== (input.override?.starts_on ?? null) ||
          prior.ends_on !== (input.override?.ends_on ?? null)) {
        throw new ConflictException('This request was already used for different campus term dates.');
      }
      return receipt(prior);
    }
    const before = await revisionRows(tx, schoolId).where('term_id', '=', termId).where('campus_id', '=', campusId)
      .orderBy('revision', 'desc').limit(1).executeTakeFirst();
    if ((before?.revision ?? 0) !== input.expected_revision || term.revision !== input.expected_term_revision) {
      throw new PreconditionFailedException('Term dates changed. Refresh before saving.');
    }
    if (input.override && (input.override.starts_on < term.starts_on || input.override.ends_on > term.ends_on)) {
      throw new BadRequestException('Choose dates within the institution term.');
    }
    const saved = await tx.insertInto('campus_term_window_revisions').values({
      school_id: schoolId, campus_id: campusId, term_id: termId, actor_id: req.authUser.id,
      revision: input.expected_revision + 1, term_revision: term.revision, request_id: input.request_id,
      starts_on: input.override?.starts_on ?? null, ends_on: input.override?.ends_on ?? null,
    }).returning(['school_id', 'campus_id', 'term_id', 'revision', 'term_revision', 'request_id', 'starts_on', 'ends_on']).executeTakeFirstOrThrow();
    const after = receipt(saved);
    await tx.insertInto('audit_events').values({ actor_id: req.authUser.id, school_id: schoolId,
      action: 'academic_term.campus_window_updated', target_type: 'academic_term', target_id: termId,
      request_id: input.request_id, ip_hash: null, metadata: { before: before ? receipt(before) : null, after },
    }).execute();
    await publishCampusRuleChange(tx,schoolId,campusId,"term_window",after.revision,input.request_id,termId);
    return after;
  });
}

/** A class can move campus mid-plan. Check just the dates covered by each
 * intersecting placement and leave dates without a placement on the institution term. */
export async function assertClassCampusTermWindow(db: PlanDb, school: string, term: string, classId: string, from: string, until: string) {
  const outside = (await sql<TermConflict>`
    SELECT campus.name, GREATEST(term.starts_on,bounds.starts_on)::text AS starts_on,
      LEAST(term.ends_on,bounds.ends_on)::text AS ends_on
    FROM class_campus_placements placement
    JOIN institution_campuses campus ON campus.id=placement.campus_id AND campus.school_id=placement.school_id AND campus.status='active'
    JOIN academic_terms term ON term.school_id=placement.school_id AND term.id=${term}::uuid
    JOIN LATERAL (${latestCampusTermDates(sql`placement.school_id`, sql`term.id`, sql`placement.campus_id`)}) bounds ON true
    WHERE placement.school_id=${school}::uuid AND placement.class_section_id=${classId}::uuid AND placement.is_primary
      AND placement.effective_from<=${until}::date AND COALESCE(placement.effective_until,${until}::date)>=${from}::date
      AND bounds.starts_on IS NOT NULL
      AND (GREATEST(${from}::date,placement.effective_from)<GREATEST(term.starts_on,bounds.starts_on)
        OR LEAST(${until}::date,placement.effective_until)>LEAST(term.ends_on,bounds.ends_on))
    ORDER BY placement.effective_from, campus.id LIMIT 1`.execute(db)).rows[0];
  if (outside) throw new BadRequestException(campusTermConflictMessage('Dates', outside));
}

/** Course schedules use their explicit place. An unlocated course keeps its institution term. */
export async function campusTermConflict(db: PlanDb, school: string, term: string, campus: string, from: string, until: string) {
  return (await sql<TermConflict>`
    SELECT campus.name,GREATEST(bounds.starts_on,term.starts_on)::text AS starts_on,
      LEAST(bounds.ends_on,term.ends_on)::text AS ends_on
    FROM institution_campuses campus
    JOIN academic_terms term ON term.school_id=campus.school_id AND term.id=${term}::uuid
    JOIN LATERAL (${latestCampusTermDates(sql`campus.school_id`, sql`term.id`, sql`campus.id`)}) bounds ON true
    WHERE campus.school_id=${school}::uuid AND campus.id=${campus}::uuid AND campus.status='active'
      AND bounds.starts_on IS NOT NULL
      AND (${from}::date<GREATEST(bounds.starts_on,term.starts_on) OR ${until}::date>LEAST(bounds.ends_on,term.ends_on))
  `.execute(db)).rows[0];
}

/** Admin timetable readers display the current window for each campus. Keep
 * reset revisions in the inner query so an inherited window does not look custom. */
export async function activeCampusTermWindows(db: PlanDb, schoolId: string, termId: string) {
  return (await sql<{ campus_id: string; starts_on: string; ends_on: string }>`
    SELECT latest.campus_id, GREATEST(latest.starts_on, term.starts_on)::text AS starts_on,
      LEAST(latest.ends_on, term.ends_on)::text AS ends_on
    FROM (
      SELECT DISTINCT ON (campus_id) campus_id, starts_on, ends_on
      FROM campus_term_window_revisions
      WHERE school_id=${schoolId}::uuid AND term_id=${termId}::uuid
      ORDER BY campus_id, revision DESC
    ) latest
    JOIN academic_terms term ON term.id=${termId}::uuid AND term.school_id=${schoolId}::uuid
    JOIN institution_campuses campus ON campus.id=latest.campus_id AND campus.school_id=term.school_id AND campus.status='active'
    WHERE latest.starts_on IS NOT NULL`.execute(db)).rows;
}
