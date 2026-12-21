import { publishCampusRuleChange } from "./campus-rule-events.js";
import { ConflictException, PreconditionFailedException } from '@nestjs/common';
import { sql, type RawBuilder, type Transaction } from 'kysely';
import { z } from 'zod';
import type { CampusDailyRegisterDeadline, CampusDailyRegisterDeadlineReceipt } from '../../../packages/contracts/src/wire/features/campusDailyRegisterDeadline.js';
import type { Database } from '../database/types.js';
import { rulesSchema, type RulesDb } from './rules.js';

export const campusDailyDeadlineInput = z.object({
  expected_revision: z.number().int().nonnegative(),
  expected_institution_revision: z.number().int().nonnegative(),
  request_id: z.uuid(),
  expected_institution_time_zone: z.string().min(1).max(80),
  expected_campus_time_zone: z.string().min(1).max(80),
  override: z.object({ cutoff: rulesSchema.shape.attendance_submission_cutoff }).strict().nullable(),
}).strict();

type Revision = Omit<CampusDailyRegisterDeadlineReceipt, 'override'> & { cutoff: string | null };
const revisionColumns = sql`school_id,campus_id,revision,institution_revision,request_id,institution_time_zone,campus_time_zone,to_char(cutoff,'HH24:MI') AS cutoff`;
const receipt = ({ cutoff, ...saved }: Revision): CampusDailyRegisterDeadlineReceipt => ({
  ...saved, override: cutoff === null ? null : { cutoff },
});

export async function readCampusDailyDeadline(db: RulesDb, schoolId: string, campusId: string): Promise<CampusDailyRegisterDeadline> {
  const source = (await sql<{
    revision: number; institution_revision: number; cutoff: string | null; default_cutoff: string;
    institution_time_zone: string; campus_time_zone: string;
  }>`SELECT COALESCE(branch.revision,0) AS revision,COALESCE(rules.revision,0) AS institution_revision,
      to_char(branch.cutoff,'HH24:MI') AS cutoff,to_char(school.attendance_submission_cutoff,'HH24:MI') AS default_cutoff,
      school.timezone AS institution_time_zone,campus.timezone AS campus_time_zone
    FROM schools school
    JOIN institution_campuses campus ON campus.school_id=school.id AND campus.id=${campusId}::uuid
    LEFT JOIN institution_operating_rules rules ON rules.school_id=school.id
    LEFT JOIN LATERAL (SELECT revision,cutoff FROM campus_daily_register_deadline_revisions
      WHERE school_id=school.id AND campus_id=campus.id ORDER BY revision DESC LIMIT 1) branch ON true
    WHERE school.id=${schoolId}::uuid`.execute(db)).rows[0]!;
  const { cutoff, default_cutoff, ...state } = source;
  return { ...state, school_id: schoolId, campus_id: campusId,
    override: cutoff === null ? null : { cutoff }, institution_default: { cutoff: default_cutoff } };
}

/** Policy admission, the branch revision and the institution revision use the existing school lock. */
export async function saveCampusDailyDeadline(db: Transaction<Database>, schoolId: string, campusId: string, actorId: string,
  input: z.infer<typeof campusDailyDeadlineInput>): Promise<CampusDailyRegisterDeadlineReceipt> {
  const cutoff = input.override?.cutoff ?? null;
  const prior = (await sql<Revision>`SELECT ${revisionColumns} FROM campus_daily_register_deadline_revisions
    WHERE school_id=${schoolId}::uuid AND actor_id=${actorId}::uuid AND request_id=${input.request_id}::uuid`.execute(db)).rows[0];
  if (prior) {
    if (prior.campus_id !== campusId || prior.revision !== input.expected_revision + 1 ||
        prior.institution_revision !== input.expected_institution_revision || prior.cutoff !== cutoff ||
        prior.institution_time_zone !== input.expected_institution_time_zone || prior.campus_time_zone !== input.expected_campus_time_zone) {
      throw new ConflictException('This request was already used for a different daily register deadline.');
    }
    return receipt(prior);
  }
  const before = await readCampusDailyDeadline(db, schoolId, campusId);
  if (before.revision !== input.expected_revision || before.institution_revision !== input.expected_institution_revision ||
      before.institution_time_zone !== input.expected_institution_time_zone || before.campus_time_zone !== input.expected_campus_time_zone) {
    throw new PreconditionFailedException('This daily register deadline changed. Refresh before saving.');
  }
  const saved = (await sql<Revision>`INSERT INTO campus_daily_register_deadline_revisions
    (school_id,campus_id,revision,institution_revision,request_id,actor_id,cutoff,institution_time_zone,campus_time_zone)
    VALUES(${schoolId}::uuid,${campusId}::uuid,${before.revision + 1},${before.institution_revision},${input.request_id}::uuid,${actorId}::uuid,${cutoff}::time,
      ${before.institution_time_zone},${before.campus_time_zone})
    RETURNING ${revisionColumns}`.execute(db)).rows[0]!;
  const after = receipt(saved);
  await db.insertInto('audit_events').values({ actor_id: actorId, school_id: schoolId,
    action: 'operating_rules.campus_daily_register_deadline.updated', target_type: 'institution_campus',
    target_id: campusId, request_id: input.request_id, ip_hash: null, metadata: { before, after } }).execute();
  await publishCampusRuleChange(db,schoolId,campusId,"daily_deadline",after.revision,input.request_id);
  return after;
}

/** The class's labelled calendar day is institution-owned. An explicitly overridden cutoff uses the campus zone. */
export const dailyRegisterDeadline = (date: RawBuilder<unknown>, classId: RawBuilder<unknown>) => sql`
  LEFT JOIN class_campus_placements deadline_placement ON deadline_placement.school_id=school.id
    AND deadline_placement.class_section_id=${classId} AND deadline_placement.is_primary
    AND ${date} BETWEEN deadline_placement.effective_from AND COALESCE(deadline_placement.effective_until,'infinity'::date)
  LEFT JOIN institution_campuses deadline_campus ON deadline_campus.school_id=school.id
    AND deadline_campus.id=deadline_placement.campus_id AND deadline_campus.status='active'
  LEFT JOIN LATERAL (
    SELECT revision,cutoff FROM campus_daily_register_deadline_revisions
    WHERE school_id=school.id AND campus_id=deadline_campus.id ORDER BY revision DESC LIMIT 1
  ) deadline_rule ON true
  CROSS JOIN LATERAL (
    SELECT ((${date} + COALESCE(deadline_rule.cutoff,school.attendance_submission_cutoff))
      AT TIME ZONE CASE WHEN deadline_rule.cutoff IS NULL THEN school.timezone ELSE deadline_campus.timezone END) AS due_at,
      CASE WHEN deadline_rule.cutoff IS NOT NULL THEN deadline_campus.id END AS override_campus_id,
      CASE WHEN deadline_rule.cutoff IS NOT NULL THEN deadline_rule.revision END AS override_revision
  ) deadline`;
