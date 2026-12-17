import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import type { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import type { AuthenticatedRequest } from "../common/request.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { teachingCampusAt } from "../campus-model-core/schedule-closure-scope.js";
import type { TemporalContextPort } from "../campus-model-core/temporal-context.port.js";
import { authorize } from "../day-plans/repository.js";
import { effectiveTeacherSchedule, lockSchedule } from "../day-plans/schedule.js";
import type { StaffCoverageReconciliationPort } from "../staff-operations/staff-coverage-reconciliation.service.js";
import type { SchoolEventService } from "./school-event.service.js";

const scope = z.object({
  campus_id: z.uuid(),
  school_id: z.uuid().optional(),
  expected_campus_revision: z.number().int().positive(),
  idempotency_key: z.uuid(),
});
export const campusClosureCreate = scope.extend({
  term_id: z.uuid(),
  starts_on: z.iso.date(),
  ends_on: z.iso.date(),
  kind: z.enum(["public_holiday", "local_holiday", "emergency_closure"]),
  label: z.string().trim().min(3).max(160),
  reason: z.string().trim().min(3).max(500),
}).strict().refine(input => input.starts_on <= input.ends_on
  && Date.parse(input.ends_on) - Date.parse(input.starts_on) <= 30 * 86400000, "Choose a closure range of up to 31 days.");
export const campusClosureRemove = scope.extend({
  closure_id: z.uuid(),
  expected_revision: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
}).strict();
export function hasCampusClosureScope(body: unknown) {
  return !!body && typeof body === "object" && ["campus_id", "expected_campus_revision", "closure_id"]
    .some(field => field in body);
}

type Tx = Transaction<Database>;
type CampusCommand = { action: "created"; input: z.infer<typeof campusClosureCreate> }
  | { action: "removed"; input: z.infer<typeof campusClosureRemove>; date: string };
type ClosureResult = { id: string; date: string; revision: number; campus_id: string; label: string; kind: string; reason: string };
type Effect = { date: string; class_id: string; term_id: string; teacher_id: string | null; original_teacher_id: string | null; starts_at: Date };

async function teachingAffected(tx: Tx, school: string, campus: string, dates: string[]) {
  return (await sql<Effect>`
    SELECT day.date::text AS date,period.class_section_id AS class_id,period.term_id,period.teacher_user_id AS teacher_id,
      period.original_teacher_user_id AS original_teacher_id,period.effective_starts_at AS starts_at
    FROM unnest(${dates}::date[]) AS day(date)
    CROSS JOIN LATERAL (${effectiveTeacherSchedule(school, sql`day.date`)}) period
    WHERE period.slot_type='class' AND NOT period.cancelled
      AND CASE WHEN period.operating_timezone IS NOT NULL THEN period.operating_campus_id
        ELSE ${teachingCampusAt(sql`${school}`, sql`day.date`, sql`period.class_section_id`, sql`period.space_id`, sql`NULL::jsonb`)} END=${campus}::uuid
  `.execute(tx)).rows;
}

async function protectRecordedTeaching(tx: Tx, school: string, campus: string, dates: string[]) {
  const result = await sql<{ blocked: boolean }>`SELECT EXISTS (
    SELECT 1 FROM attendance_registers register
    WHERE register.school_id=${school}::uuid AND register.date=ANY(${dates}::date[])
      AND ${teachingCampusAt(sql`register.school_id`, sql`register.date`, sql`register.class_section_id`, sql`NULL::uuid`, sql`NULL::jsonb`)}=${campus}::uuid
      AND (register.state IN ('submitted','locked') OR EXISTS (SELECT 1 FROM attendance_records entry
        WHERE entry.class_section_id=register.class_section_id AND entry.date=register.date))
    UNION ALL
    SELECT 1 FROM attendance_session_registers register
    LEFT JOIN day_plan_periods daily ON daily.school_id=register.school_id AND daily.id=register.schedule_slot_id
    LEFT JOIN schedule_periods recurring ON recurring.id=register.schedule_slot_id
    LEFT JOIN timetable_slots legacy ON legacy.id=register.schedule_slot_id AND legacy.class_section_id=register.class_section_id
    WHERE register.school_id=${school}::uuid AND register.session_date=ANY(${dates}::date[])
      AND ${teachingCampusAt(sql`register.school_id`, sql`register.session_date`, sql`register.class_section_id`,
        sql`COALESCE(daily.space_id,recurring.space_id,legacy.space_id)`,
        sql`COALESCE(daily.operating_clock,recurring.operating_clocks->register.session_date::text)`)}=${campus}::uuid
      AND (register.state IN ('submitted','locked') OR EXISTS (SELECT 1 FROM attendance_session_entries entry
        WHERE entry.school_id=register.school_id AND entry.session_id=register.id))
    UNION ALL
    SELECT 1 FROM activity_attendance_registers register
    JOIN schedule_activity_occurrences occurrence ON occurrence.school_id=register.school_id AND occurrence.id=register.occurrence_id
    WHERE occurrence.school_id=${school}::uuid AND occurrence.source='academic' AND occurrence.local_date=ANY(${dates}::date[])
      AND ${teachingCampusAt(sql`occurrence.school_id`, sql`occurrence.local_date`, sql`occurrence.context_ref`, sql`occurrence.space_id`, sql`NULL::jsonb`)}=${campus}::uuid
      AND (register.state IN ('submitted','locked') OR EXISTS (SELECT 1 FROM activity_attendance_entries entry
        WHERE entry.school_id=register.school_id AND entry.register_id=register.id))
    UNION ALL
    SELECT 1 FROM teaching_sessions session
    JOIN campus_model_schedule_occurrences occurrence ON occurrence.school_id=session.school_id
      AND occurrence.logical_occurrence_key=session.logical_key AND occurrence.occurrence_date=session.session_date
      AND occurrence.recorded_until IS NULL
    JOIN campus_model_entities period ON period.id=occurrence.period_entity_id
    LEFT JOIN campus_model_entities space ON space.id=occurrence.space_entity_id
    WHERE session.school_id=${school}::uuid AND session.source_kind='academic' AND session.state='reported'
      AND session.session_date=ANY(${dates}::date[])
      AND ${teachingCampusAt(sql`session.school_id`, sql`session.session_date`, sql`session.class_section_id`, sql`space.domain_id`,
        sql`COALESCE(period.metadata->'operating_clock',period.metadata->'operating_clocks'->session.session_date::text)`)}=${campus}::uuid
  ) AS blocked`.execute(tx);
  if (result.rows[0]?.blocked) throw new ConflictException("Attendance or teaching has already been recorded at this campus for the selected dates.");
}

async function recipients(tx: Tx, school: string, periods: Effect[]) {
  if (!periods.length) return [];
  const rows = (await sql<{ user_id: string }>`WITH affected AS (
    SELECT DISTINCT * FROM jsonb_to_recordset(${JSON.stringify(periods)}::jsonb)
      AS period(date date,class_id uuid,term_id uuid,teacher_id uuid,original_teacher_id uuid)
  ), learners AS (
    SELECT DISTINCT student.id,student.user_id FROM affected
    JOIN enrollments enrollment ON enrollment.class_section_id=affected.class_id AND enrollment.term_id=affected.term_id
      AND enrollment.is_active AND enrollment.enrolled_on<=affected.date
    JOIN students student ON student.school_id=${school}::uuid AND student.id=enrollment.student_id
  ), people AS (
    SELECT teacher_id AS user_id,'staff' AS role FROM affected
    UNION SELECT original_teacher_id,'staff' FROM affected
    UNION SELECT user_id,'student' FROM learners
    UNION SELECT parent.user_id,'guardian' FROM learners
      JOIN guardian_relationships relationship ON relationship.school_id=${school}::uuid AND relationship.student_id=learners.id
      JOIN parents parent ON parent.id=relationship.guardian_id
  )
  SELECT DISTINCT account.id AS user_id FROM people JOIN users account ON account.id=people.user_id AND account.is_active
  JOIN school_memberships membership ON membership.school_id=${school}::uuid AND membership.user_id=account.id
    AND membership.role=people.role AND membership.is_active`.execute(tx)).rows;
  return rows.map(row => row.user_id);
}

export async function changeCampusClosure(db: DatabaseService, coverage: StaffCoverageReconciliationPort, temporal: TemporalContextPort,
  events: SchoolEventService, school: string, request: AuthenticatedRequest, command: CampusCommand) {
  const { input, action } = command;
  if (input.school_id && input.school_id !== school) throw new NotFoundException("Choose the active institution before changing a closure.");
  const actor = request.authUser.id;
  const hash = createHash("sha256").update(JSON.stringify(command)).digest("hex");
  return db.transaction().execute(async tx => {
    await lockSchedule(tx, school);
    await authorize(tx, request.authUser, school, "admin", true);
    const previous = (await sql<{ request_hash: string; result: { created: true; results: ClosureResult[] } | { deleted: true; date: string; campus_id: string; id: string; revision: number } }>`
      SELECT metadata->>'request_hash' AS request_hash,metadata->'result' AS result FROM audit_events
      WHERE school_id=${school}::uuid AND actor_id=${actor}::uuid AND target_type='campus_teaching_closure'
        AND metadata->>'idempotency_key'=${input.idempotency_key} LIMIT 1`.execute(tx)).rows[0];
    if (previous) {
      if (previous.request_hash !== hash) throw new ConflictException("This retry key belongs to a different closure action.");
      return previous.result;
    }
    const campus = await tx.selectFrom("institution_campuses").select(["id", "name", "timezone", "revision", "status"])
      .where("school_id", "=", school).where("id", "=", input.campus_id).forShare().executeTakeFirst();
    if (!campus) throw new NotFoundException("Campus not found in this institution.");
    if (campus.revision !== input.expected_campus_revision) throw new ConflictException("The campus changed. Review the closure again.");
    if (action === "created" && campus.status !== "active") throw new BadRequestException("Choose an active campus.");
    const now = executionNow(), dates = action === "created"
      ? (await sql<{ date: string }>`SELECT day::date::text AS date
          FROM generate_series(${command.input.starts_on}::date,${command.input.ends_on}::date,'1 day') day ORDER BY day`.execute(tx)).rows.map(row => row.date)
      : [command.date];
    const first = dates[0]!, last = dates.at(-1)!;
    const today = (await sql<{ date: string }>`SELECT (${now}::timestamptz AT TIME ZONE ${campus.timezone})::date::text AS date`.execute(tx)).rows[0]!.date;
    if (first < today) throw new BadRequestException("Past teaching dates cannot be changed at this campus.");
    if (action === "created") {
      const term = await tx.selectFrom("academic_terms").select("id").where("school_id", "=", school)
        .where("id", "=", command.input.term_id).where("period_kind", "=", "teaching")
        .where("starts_on", "<=", first).where("ends_on", ">=", last).forShare().executeTakeFirst();
      if (!term) throw new BadRequestException("Choose dates inside the selected teaching period.");
      if (await tx.selectFrom("campus_teaching_closures").select("id").where("school_id", "=", school)
        .where("campus_id", "=", campus.id).where("state", "=", "published").where("date", "in", dates).executeTakeFirst()) {
        throw new ConflictException("This campus already has a teaching closure on one of those dates.");
      }
    }
    await protectRecordedTeaching(tx, school, campus.id, dates);
    const before = await teachingAffected(tx, school, campus.id, dates);
    const current = action === "removed" ? await tx.selectFrom("campus_teaching_closures").selectAll()
      .where("school_id", "=", school).where("campus_id", "=", campus.id).where("id", "=", command.input.closure_id)
      .where("date", "=", first).forUpdate().executeTakeFirst() : null;
    if (action === "removed" && (!current || current.state !== "published" || current.revision !== command.input.expected_revision)) {
      throw new ConflictException("The campus closure changed. Review the current record before removing it.");
    }
    const sourceId = current?.id ?? randomUUID(), revision = current ? current.revision + 1 : 1;
    const label = command.action === "created" ? command.input.label : current!.label;
    const kind = command.action === "created" ? command.input.kind : current!.kind;
    const cause = { kind: action === "created" ? "calendar_closure_created" : "calendar_closure_removed",
      source_domain: "calendar", source_record_id: sourceId, source_revision: revision };
    const coverageInputs = new Map([...new Set(before.map(period => period.class_id))].map(classId => [classId,
      { school_id: school, from: first, to: last, class_section_id: classId, actor_user_id: actor, correlation_id: request.requestId, cause },
    ]));
    const preparations = [];
    for (const context of coverageInputs.values()) preparations.push(await coverage.prepareEffectiveCoverageProjection(tx, context));
    let result: { created: true; results: ClosureResult[] } | { deleted: true; date: string; campus_id: string; id: string; revision: number };
    if (action === "created") {
      const rows = await tx.insertInto("campus_teaching_closures").values(dates.map((date, index) => ({
        id: index === 0 ? sourceId : randomUUID(), school_id: school, campus_id: campus.id, date, label, kind,
        reason: input.reason, created_by: actor, updated_by: actor, created_at: now, updated_at: now,
      }))).returning(["id", "date", "revision", "campus_id", "label", "kind", "reason"]).execute();
      result = { created: true, results: rows };
    } else {
      await tx.updateTable("campus_teaching_closures").set({ state: "removed", revision, updated_by: actor, updated_at: now })
        .where("id", "=", sourceId).where("school_id", "=", school).execute();
      result = { deleted: true, date: first, campus_id: campus.id, id: sourceId, revision };
    }
    const affected = action === "created" ? before : await teachingAffected(tx, school, campus.id, dates);
    if (affected.some(period => period.starts_at <= now)) {
      throw new ConflictException("Teaching has already started at this campus on the selected date.");
    }
    const institution = await tx.selectFrom("schools").select("name").where("id", "=", school).executeTakeFirstOrThrow();
    await temporal.recordCalendarClosure(tx, {
      school_id: school, campus_id: campus.id, actor_user_id: actor,
      institution: { kind: "institution", domain: "institutions", domain_id: school, label: institution.name,
        lifecycle_state: "active", source_revision: 1, metadata: {} },
      action, source_record_id: sourceId, source_revision: revision, dates, timezone: campus.timezone,
      label, closure_kind: kind, occurred_at: now.toISOString(), correlation_id: request.requestId,
    });
    for (const classId of new Set(affected.map(period => period.class_id))) {
      if (!coverageInputs.has(classId)) coverageInputs.set(classId, {
        school_id: school, from: first, to: last, class_section_id: classId, actor_user_id: actor, correlation_id: request.requestId, cause,
      });
    }
    const reconciliations = [];
    for (const context of coverageInputs.values()) reconciliations.push(await coverage.reconcileEffectiveCoverage(tx, context));
    const audience = await recipients(tx, school, affected);
    const notify = kind === "emergency_closure" ? audience : [];
    const dateRange = first === last ? first : `${first} to ${last}`;
    await events.enqueueUserEvent(tx, {
      schoolId: school, eventType: "calendar.updated", aggregateType: "campus_teaching_closure", aggregateId: sourceId,
      audienceUserIds: audience, notificationUserIds: notify, idempotencyKey: `campus-closure:${sourceId}:${revision}`,
      payload: { action: `closure_${action}`, campus_id: campus.id, starts_on: first, ends_on: last,
        refresh: ["calendar", "day-plans", "student.timetable", "parent.timetable", "teacher.home", "principal.timetable", "notifications"] },
      notificationPayload: notify.length ? { kind: "general", title: `${campus.name} teaching update`,
        body: action === "created" ? `Teaching is closed at this campus on ${dateRange}.` : `The teaching closure on ${dateRange} was removed. Check your timetable.`,
        link: `/areas/calendar?date=${first}`, campus_id: campus.id } : null,
    });
    await tx.insertInto("audit_events").values({
      school_id: school, actor_id: actor, action: `school_calendar.campus_closure.${action}`,
      target_type: "campus_teaching_closure", target_id: sourceId, request_id: request.requestId, ip_hash: null,
      metadata: { campus_id: campus.id, campus_revision: campus.revision, dates, closure_revision: revision, reason: input.reason,
        idempotency_key: input.idempotency_key, request_hash: hash, result, preparations, reconciliations },
    }).execute();
    return result;
  });
}

export async function campusClosureSettings(db: DatabaseService, school: string, selected?: { starts_on: string; ends_on: string }) {
  const [sites, closures] = await Promise.all([
    sql<{ id: string; name: string; timezone: string; revision: number; local_date: string; active: boolean }>`
      SELECT id,name,timezone,revision,(${executionNow()}::timestamptz AT TIME ZONE timezone)::date::text AS local_date,
        status='active' AS active FROM institution_campuses WHERE school_id=${school}::uuid ORDER BY name,id`.execute(db),
    selected ? db.selectFrom("campus_teaching_closures")
      .select(["id", "campus_id", "date", "label", "kind", "reason", "revision"]).where("school_id", "=", school)
      .where("state", "=", "published").where("date", ">=", selected.starts_on).where("date", "<=", selected.ends_on)
      .orderBy("date").orderBy("campus_id").execute() : [],
  ]);
  return { campus_closure_sites: sites.rows, campus_closures: closures };
}
