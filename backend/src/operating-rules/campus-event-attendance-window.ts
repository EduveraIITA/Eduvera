import { publishCampusRuleChange } from "./campus-rule-events.js";
import { ConflictException, PreconditionFailedException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import type { CampusEventAttendanceWindow, CampusEventAttendanceWindowReceipt, EventAttendanceWindow } from "../../../packages/contracts/src/wire/features/campusEventAttendanceWindow.js";
import type { Database } from "../database/types.js";
import { operatingRules, rulesSchema, type RulesDb } from "./rules.js";

export const eventWindowInput = z.object({
  expected_revision: z.number().int().nonnegative(),
  expected_institution_revision: z.number().int().nonnegative(),
  request_id: z.uuid(),
  override: z.object({ event_entry_hours_before: rulesSchema.shape.event_entry_hours_before, event_staff_hours_after: rulesSchema.shape.event_staff_hours_after }).strict().nullable(),
}).strict();

type Revision = Omit<CampusEventAttendanceWindowReceipt, "override"> & {
  event_entry_hours_before: number | null;
  event_staff_hours_after: number | null;
};

function receipt(row: Revision): CampusEventAttendanceWindowReceipt {
  const { event_entry_hours_before, event_staff_hours_after, ...identity } = row;
  return { ...identity, override: event_entry_hours_before === null || event_staff_hours_after === null
    ? null : { event_entry_hours_before, event_staff_hours_after } };
}
const revisionColumns = sql`school_id,campus_id,revision,institution_revision,request_id,event_entry_hours_before,event_staff_hours_after`;

export async function readCampusEventWindow(db: RulesDb, schoolId: string, campusId: string): Promise<CampusEventAttendanceWindow> {
  const institution = await operatingRules(db, schoolId);
  const latest = (await sql<Revision>`SELECT ${revisionColumns} FROM campus_event_attendance_window_revisions
    WHERE school_id=${schoolId}::uuid AND campus_id=${campusId}::uuid ORDER BY revision DESC LIMIT 1`.execute(db)).rows[0];
  return { school_id: schoolId, campus_id: campusId, revision: latest?.revision ?? 0,
    institution_revision: institution.revision, override: latest ? receipt(latest).override : null,
    institution_default: { event_entry_hours_before: institution.event_entry_hours_before, event_staff_hours_after: institution.event_staff_hours_after } };
}

/** The caller holds the same school row lock as institution-level operating rule saves. */
export async function saveCampusEventWindow(db: Transaction<Database>, schoolId: string, campusId: string, actorId: string,
  input: z.infer<typeof eventWindowInput>): Promise<CampusEventAttendanceWindowReceipt> {
  const beforeHours = input.override?.event_entry_hours_before ?? null;
  const afterHours = input.override?.event_staff_hours_after ?? null;
  const prior = (await sql<Revision>`SELECT ${revisionColumns} FROM campus_event_attendance_window_revisions
    WHERE school_id=${schoolId}::uuid AND actor_id=${actorId}::uuid AND request_id=${input.request_id}::uuid`.execute(db)).rows[0];
  if (prior) {
    if (prior.campus_id !== campusId || prior.revision !== input.expected_revision + 1 ||
        prior.institution_revision !== input.expected_institution_revision ||
        prior.event_entry_hours_before !== beforeHours || prior.event_staff_hours_after !== afterHours) {
      throw new ConflictException("This request was already used for different event attendance rules.");
    }
    return receipt(prior);
  }
  const before = await readCampusEventWindow(db, schoolId, campusId);
  if (before.revision !== input.expected_revision || before.institution_revision !== input.expected_institution_revision) {
    throw new PreconditionFailedException("These event attendance rules changed. Refresh before saving.");
  }
  const saved = (await sql<Revision>`INSERT INTO campus_event_attendance_window_revisions
    (school_id,campus_id,revision,institution_revision,request_id,actor_id,event_entry_hours_before,event_staff_hours_after)
    VALUES(${schoolId}::uuid,${campusId}::uuid,${before.revision + 1},${before.institution_revision},${input.request_id}::uuid,
      ${actorId}::uuid,${beforeHours},${afterHours}) RETURNING ${revisionColumns}`.execute(db)).rows[0]!;
  const after = receipt(saved);
  await db.insertInto("audit_events").values({
    actor_id: actorId, school_id: schoolId, action: "operating_rules.campus_event_attendance.updated",
    target_type: "institution_campus", target_id: campusId, request_id: input.request_id,
    ip_hash: null, metadata: { before, after },
  }).execute();
  await publishCampusRuleChange(db,schoolId,campusId,"event_attendance",after.revision,input.request_id);
  return after;
}

/** Used by both the event owner and the Work projection with the same table aliases. */
export const eventAttendanceWindowJoin = sql`
  LEFT JOIN campus_spaces attendance_place ON attendance_place.school_id=session.school_id
    AND attendance_place.id=CASE WHEN session.use_event_space THEN event.space_id ELSE session.space_id END
  LEFT JOIN institution_campuses attendance_campus ON attendance_campus.school_id=session.school_id
    AND attendance_campus.id=attendance_place.campus_id AND attendance_campus.status='active'
  LEFT JOIN institution_operating_rules attendance_default ON attendance_default.school_id=session.school_id
  LEFT JOIN LATERAL (
    SELECT revision,event_entry_hours_before,event_staff_hours_after
    FROM campus_event_attendance_window_revisions branch
    WHERE branch.school_id=session.school_id AND branch.campus_id=attendance_campus.id
    ORDER BY revision DESC LIMIT 1
  ) attendance_branch ON true`;
export const eventEntryHours = sql`COALESCE(attendance_branch.event_entry_hours_before,attendance_default.event_entry_hours_before,2)`;
export const eventStaffHours = sql`COALESCE(attendance_branch.event_staff_hours_after,attendance_default.event_staff_hours_after,24)`;

type SessionWindow = EventAttendanceWindow & { id: string; time_zone: string; campus_id: string | null; campus_revision: number | null; institution_revision: number };

export async function eventSessionWindows(db: RulesDb, schoolId: string, eventId: string, sessionId?: string) {
  return (await sql<SessionWindow>`
    SELECT session.id,attendance_campus.id AS campus_id,COALESCE(attendance_campus.timezone,school.timezone) AS time_zone,
      CASE WHEN attendance_branch.event_entry_hours_before IS NOT NULL THEN attendance_branch.revision END AS campus_revision,
      COALESCE(attendance_default.revision,0) AS institution_revision,
      ${eventEntryHours} AS event_entry_hours_before,${eventStaffHours} AS event_staff_hours_after
    FROM campus_event_sessions session JOIN campus_events event ON event.id=session.event_id AND event.school_id=session.school_id
    JOIN schools school ON school.id=session.school_id
    ${eventAttendanceWindowJoin}
    WHERE session.school_id=${schoolId}::uuid AND session.event_id=${eventId}::uuid
      ${sessionId ? sql`AND session.id=${sessionId}::uuid` : sql``}
  `.execute(db)).rows;
}

export async function eventSessionWindow(db: RulesDb, schoolId: string, eventId: string, sessionId: string) {
  const [window] = await eventSessionWindows(db, schoolId, eventId, sessionId);
  if (!window) throw new Error("The current event session could not be resolved.");
  return window;
}
