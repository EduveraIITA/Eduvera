import { publishCampusRuleChange } from "./campus-rule-events.js";
import { ConflictException, PreconditionFailedException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import type { CampusEventObservationWindow, CampusEventObservationWindowReceipt, EventObservationWindow } from "../../../packages/contracts/src/wire/features/campusEventObservationWindow.js";
import type { Database } from "../database/types.js";
import type { RulesDb } from "./rules.js";

export const observationWindowSchema = z.object({
  observation_hours_before: z.number().int().min(0).max(168),
  observation_hours_after: z.number().int().min(0).max(168),
}).strict();
export const observationWindowInput = z.object({
  expected_revision: z.number().int().nonnegative(),
  expected_institution_revision: z.number().int().nonnegative(),
  request_id: z.uuid(),
  override: observationWindowSchema.nullable(),
}).strict();

type Revision = Omit<CampusEventObservationWindowReceipt, "override"> & {
  observation_hours_before: number | null;
  observation_hours_after: number | null;
};
const columns = sql`school_id,campus_id,revision,institution_revision,request_id,observation_hours_before,observation_hours_after`;
function receipt(row: Revision): CampusEventObservationWindowReceipt {
  const { observation_hours_before, observation_hours_after, ...identity } = row;
  return { ...identity, override: observation_hours_before === null || observation_hours_after === null
    ? null : { observation_hours_before, observation_hours_after } };
}

export async function institutionEventObservationPolicy(db: RulesDb, schoolId: string) {
  return (await sql<EventObservationWindow & {revision: number}>`
    SELECT observation_hours_before,observation_hours_after,revision
    FROM campus_event_attendance_policies WHERE school_id=${schoolId}::uuid
  `.execute(db)).rows[0] ?? { observation_hours_before: 2, observation_hours_after: 4, revision: 0 };
}

export async function readCampusObservationWindow(db: RulesDb, schoolId: string, campusId: string): Promise<CampusEventObservationWindow> {
  const { revision, ...institution_default } = await institutionEventObservationPolicy(db, schoolId);
  const latest = (await sql<Revision>`SELECT ${columns} FROM campus_event_observation_window_revisions
    WHERE school_id=${schoolId}::uuid AND campus_id=${campusId}::uuid ORDER BY revision DESC LIMIT 1`.execute(db)).rows[0];
  return { school_id: schoolId, campus_id: campusId, revision: latest?.revision ?? 0, institution_revision: revision,
    override: latest ? receipt(latest).override : null, institution_default };
}

export async function resolveEventObservationPolicy(db: RulesDb, schoolId: string, campusId: string | null) {
  if (!campusId) return { ...await institutionEventObservationPolicy(db, schoolId), campus_id: null, campus_revision: null };
  const state = await readCampusObservationWindow(db, schoolId, campusId);
  return { ...(state.override ?? state.institution_default), revision: state.institution_revision,
    campus_id: campusId, campus_revision: state.override ? state.revision : null };
}

/** Caller holds the school row lock shared by both institution rule writers and attendance saves. */
export async function saveCampusObservationWindow(db: Transaction<Database>, schoolId: string, campusId: string, actorId: string,
  input: z.infer<typeof observationWindowInput>): Promise<CampusEventObservationWindowReceipt> {
  const beforeHours = input.override?.observation_hours_before ?? null;
  const afterHours = input.override?.observation_hours_after ?? null;
  const prior = (await sql<Revision>`SELECT ${columns} FROM campus_event_observation_window_revisions
    WHERE school_id=${schoolId}::uuid AND actor_id=${actorId}::uuid AND request_id=${input.request_id}::uuid`.execute(db)).rows[0];
  if (prior) {
    if (prior.campus_id !== campusId || prior.revision !== input.expected_revision + 1 ||
        prior.institution_revision !== input.expected_institution_revision ||
        prior.observation_hours_before !== beforeHours || prior.observation_hours_after !== afterHours) {
      throw new ConflictException("This request was already used for different observation rules.");
    }
    return receipt(prior);
  }
  const before = await readCampusObservationWindow(db, schoolId, campusId);
  if (before.revision !== input.expected_revision || before.institution_revision !== input.expected_institution_revision) {
    throw new PreconditionFailedException("These observation rules changed. Refresh before saving.");
  }
  const saved = (await sql<Revision>`INSERT INTO campus_event_observation_window_revisions
    (school_id,campus_id,revision,institution_revision,request_id,actor_id,observation_hours_before,observation_hours_after)
    VALUES(${schoolId}::uuid,${campusId}::uuid,${before.revision + 1},${before.institution_revision},${input.request_id}::uuid,
      ${actorId}::uuid,${beforeHours},${afterHours}) RETURNING ${columns}`.execute(db)).rows[0]!;
  const after = receipt(saved);
  await db.insertInto("audit_events").values({
    school_id: schoolId, actor_id: actorId, target_type: "institution_campus", target_id: campusId,
    request_id: input.request_id, ip_hash: null, action: "operating_rules.campus_event_observation.updated", metadata: { before, after },
  }).execute();
  await publishCampusRuleChange(db,schoolId,campusId,"event_observation",after.revision,input.request_id);
  return after;
}
