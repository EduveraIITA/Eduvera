import { publishCampusRuleChange } from "./campus-rule-events.js";
import { ConflictException, PreconditionFailedException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import type { Database } from "../database/types.js";
import type { CampusQrAttendanceRuleReceipt, CampusQrAttendanceRules } from "../../../packages/contracts/src/wire/features/campusQrAttendanceRules.js";
import { operatingRules, rulesSchema, type RulesDb } from "./rules.js";

export const campusQrRuleInput = z.object({
  expected_revision: z.number().int().nonnegative(),
  expected_institution_revision: z.number().int().nonnegative(),
  request_id: z.uuid(),
  override: z.object({
    opens_before_minutes: rulesSchema.shape.attendance_session_open_before_minutes,
    closes_after_minutes: rulesSchema.shape.attendance_session_close_after_minutes,
  }).strict().nullable(),
}).strict();

type Revision = Pick<CampusQrAttendanceRuleReceipt, "school_id" | "campus_id" | "revision" | "institution_revision" | "request_id"> &
  { opens_before_minutes: number | null; closes_after_minutes: number | null };

function receipt(row: Revision): CampusQrAttendanceRuleReceipt {
  const { opens_before_minutes, closes_after_minutes, ...identity } = row;
  return { ...identity, override: opens_before_minutes === null || closes_after_minutes === null
    ? null : { opens_before_minutes, closes_after_minutes } };
}

async function latestCampusRule(db: RulesDb, schoolId: string, campusId: string) {
  return db.selectFrom("campus_qr_attendance_rule_revisions")
    .select(["school_id", "campus_id", "revision", "institution_revision", "request_id", "opens_before_minutes", "closes_after_minutes"])
    .where("school_id", "=", schoolId).where("campus_id", "=", campusId)
    .orderBy("revision", "desc").limit(1).executeTakeFirst();
}

export async function campusQrAttendanceRules(db: RulesDb, schoolId: string, campusId: string): Promise<CampusQrAttendanceRules> {
  const institution = await operatingRules(db, schoolId);
  const latest = await latestCampusRule(db, schoolId, campusId);
  return {
    school_id: schoolId, campus_id: campusId, revision: latest?.revision ?? 0,
    institution_revision: institution.revision,
    override: latest ? receipt(latest).override : null,
    institution_default: {
      opens_before_minutes: institution.attendance_session_open_before_minutes,
      closes_after_minutes: institution.attendance_session_close_after_minutes,
    },
  };
}

/** The caller holds the school row lock shared with institution rule saves. */
export async function saveCampusQrRule(db: Transaction<Database>, schoolId: string, campusId: string,
  actorId: string, input: z.infer<typeof campusQrRuleInput>) {
  const prior = await db.selectFrom("campus_qr_attendance_rule_revisions")
    .select(["school_id", "campus_id", "revision", "institution_revision", "request_id", "opens_before_minutes", "closes_after_minutes"])
    .where("school_id", "=", schoolId).where("actor_id", "=", actorId).where("request_id", "=", input.request_id)
    .executeTakeFirst();
  if (prior) {
    if (prior.campus_id !== campusId || prior.revision !== input.expected_revision + 1 ||
        prior.institution_revision !== input.expected_institution_revision ||
        prior.opens_before_minutes !== (input.override?.opens_before_minutes ?? null) ||
        prior.closes_after_minutes !== (input.override?.closes_after_minutes ?? null)) {
      throw new ConflictException("This request was already used for different check-in rules.");
    }
    return receipt(prior);
  }
  const before = await campusQrAttendanceRules(db, schoolId, campusId);
  if (before.revision !== input.expected_revision || before.institution_revision !== input.expected_institution_revision) {
    throw new PreconditionFailedException("These check-in rules changed. Refresh before saving.");
  }
  const saved = await db.insertInto("campus_qr_attendance_rule_revisions").values({
    school_id: schoolId, campus_id: campusId, actor_id: actorId, revision: before.revision + 1,
    institution_revision: before.institution_revision, request_id: input.request_id,
    opens_before_minutes: input.override?.opens_before_minutes ?? null,
    closes_after_minutes: input.override?.closes_after_minutes ?? null,
  }).returning(["school_id", "campus_id", "revision", "institution_revision", "request_id", "opens_before_minutes", "closes_after_minutes"])
    .executeTakeFirstOrThrow();
  const after = receipt(saved);
  await db.insertInto("audit_events").values({
    actor_id: actorId, school_id: schoolId, action: "operating_rules.campus_qr.updated",
    target_type: "institution_campus", target_id: campusId, request_id: input.request_id,
    ip_hash: null, metadata: { before, after },
  }).execute();
  await publishCampusRuleChange(db,schoolId,campusId,"qr",after.revision,input.request_id);
  return after;
}

/** Retain the published session clock and campus. Older registers use their
 * institution wall times and the established room/placement rule lookup. */
export async function sessionQrAttendanceWindow(db: RulesDb, schoolId: string, sessionId: string, date: string) {
  return (await sql<{
    opens_at: Date; closes_at: Date; campus_id: string | null; campus_rule_revision: number | null;
  }>`SELECT
    COALESCE((session.operating_clock->>'starts_at')::timestamptz,(session.session_date + session.starts_at) AT TIME ZONE school.timezone)
      - make_interval(mins => COALESCE(branch.opens_before_minutes, policy.attendance_session_open_before_minutes, 10)) AS opens_at,
    COALESCE((session.operating_clock->>'ends_at')::timestamptz,(session.session_date + session.ends_at) AT TIME ZONE school.timezone)
      + make_interval(mins => COALESCE(branch.closes_after_minutes, policy.attendance_session_close_after_minutes, 30)) AS closes_at,
    campus.id AS campus_id,
    CASE WHEN branch.opens_before_minutes IS NOT NULL THEN branch.revision END AS campus_rule_revision
    FROM attendance_session_registers session
    JOIN schools school ON school.id=session.school_id
    LEFT JOIN institution_operating_rules policy ON policy.school_id=session.school_id
    LEFT JOIN LATERAL (
      SELECT period.space_id FROM effective_school_schedule_v4(${schoolId}::uuid,${date}::date) period
      WHERE period.id=session.schedule_slot_id AND period.class_section_id=session.class_section_id
        AND period.term_id=session.term_id AND NOT period.cancelled
    ) period ON true
    LEFT JOIN campus_spaces room ON room.school_id=session.school_id AND room.id=period.space_id
    LEFT JOIN class_campus_placements placement ON room.id IS NULL AND placement.school_id=session.school_id
      AND placement.class_section_id=session.class_section_id AND placement.is_primary
      AND placement.effective_from<=session.session_date
      AND (placement.effective_until IS NULL OR placement.effective_until>=session.session_date)
    LEFT JOIN institution_campuses campus ON campus.school_id=session.school_id AND campus.status='active'
      AND campus.id=CASE WHEN session.operating_clock IS NOT NULL THEN (session.operating_clock->>'campus_id')::uuid
        ELSE COALESCE(room.campus_id,placement.campus_id) END
    LEFT JOIN LATERAL (
      SELECT rule.revision,rule.opens_before_minutes,rule.closes_after_minutes
      FROM campus_qr_attendance_rule_revisions rule
      WHERE rule.school_id=session.school_id AND rule.campus_id=campus.id
      ORDER BY rule.revision DESC LIMIT 1
    ) branch ON true
    WHERE session.school_id=${schoolId}::uuid AND session.id=${sessionId}::uuid AND session.session_date=${date}::date`.execute(db)).rows[0];
}
