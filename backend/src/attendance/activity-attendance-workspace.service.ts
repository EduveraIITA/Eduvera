import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { sql } from "kysely";
import { z } from "zod";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { ActivityPlanningService } from "../schedule-planning/activity-planning.service.js";
import { AttendanceModelService } from "../attendance-model/attendance-model.service.js";
import { ResponsibilityAttendanceRepository } from "./responsibility-attendance.repository.js";
import { ActivityAttendanceService } from "./activity-attendance.service.js";
import { AcademicParticipationBridge } from "./academic-participation-bridge.service.js";
import { attendanceQueueSchema, teachingDraftOpen, type ActivityAttendanceSummary } from "./activity-attendance.contracts.js";
import { composeAttendanceQueue } from "./activity-attendance-queue.js";

const iso = (value: Date | string) => new Date(value).toISOString();

/** Read composition only; accepted participation commands live in the kernel. */
@Injectable()
export class ActivityAttendanceWorkspaceService {
  constructor(private readonly db: DatabaseService, private readonly planning: ActivityPlanningService,
    private readonly attendance: ActivityAttendanceService, private readonly legacyAttendance: AttendanceModelService,
    private readonly legacyRegisters: ResponsibilityAttendanceRepository,
    @Optional() private readonly academic?: AcademicParticipationBridge) {}

  private async member(user: AuthUser, schoolId: string) {
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before opening its attendance.");
    const member = (await sql`SELECT membership.user_id FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${user.id}::uuid AND membership.is_active LIMIT 1`.execute(this.db)).rows[0];
    if (!member) throw new ForbiddenException("An active institution membership is required.");
  }

  async openOccurrence(user: AuthUser, schoolValue: string, occurrenceValue: string): ReturnType<ActivityAttendanceService["detail"]>;
  async openOccurrence(user: AuthUser, schoolValue: string, occurrenceValue: string, recordedOnly: boolean): Promise<
    Awaited<ReturnType<ActivityAttendanceService["detail"]>> | {register:null;roster:never[];counts:{participants:number;recorded:number;unrecorded:number}}
  >;
  async openOccurrence(user: AuthUser, schoolValue: string, occurrenceValue: string, recordedOnly = false) {
    const schoolId = z.string().uuid().parse(schoolValue), occurrenceId = z.string().uuid().parse(occurrenceValue);
    await this.member(user, schoolId);
    const existing = (await sql<{id:string}>`SELECT register.id FROM activity_attendance_registers register
      LEFT JOIN activity_attendance_source_contexts link ON link.register_id=register.id AND link.school_id=register.school_id
      WHERE register.school_id=${schoolId}::uuid AND register.occurrence_id=${occurrenceId}::uuid
        AND (link.state='active' OR (${recordedOnly} AND link.register_id IS NULL))`.execute(this.db)).rows[0];
    if (existing) return this.attendance.detail(user,schoolId,existing.id);
    const actor = await this.attendance.readerContext(user, schoolId);
    const permitted = (await sql<{ allowed: boolean }>`SELECT ${actor.administrator} OR EXISTS(
      SELECT 1 FROM schedule_activity_occurrence_recorders appointment WHERE appointment.school_id=occurrence.school_id
        AND appointment.occurrence_id=occurrence.id AND appointment.person_id=${actor.person_id}::uuid
        AND staff_has_resource_permission(occurrence.school_id,${user.id}::uuid,'attendance.'||appointment.action,
          'institution',occurrence.school_id,campus_permission_date(occurrence.school_id,${executionNow()}::timestamptz))) AS allowed
      FROM schedule_activity_occurrences occurrence WHERE occurrence.school_id=${schoolId}::uuid
        AND occurrence.id=${occurrenceId}::uuid AND occurrence.source='activity' AND occurrence.attendance_mode='roll_call'`.execute(this.db)).rows[0];
    if (!permitted?.allowed) throw new ForbiddenException("This attendance occurrence is outside your current responsibilities.");
    if (recordedOnly) return { register: null, roster: [], counts: { participants: 0, recorded: 0, unrecorded: 0 } };
    const registerId = await this.attendance.ensureRegister(schoolId, occurrenceId);
    return this.attendance.detail(user, schoolId, registerId);
  }

  async list(user: AuthUser, schoolValue: string, query: unknown) {
    const schoolId = z.string().uuid().parse(schoolValue), input = attendanceQueueSchema.parse(query);
    await this.member(user, schoolId);
    const date = input.date ?? (await sql<{ date: string }>`SELECT (${executionNow()}::timestamptz AT TIME ZONE timezone)::date::text AS date
      FROM schools WHERE id=${schoolId}::uuid`.execute(this.db)).rows[0]!.date;
    // Include the preceding day so one overnight occurrence remains discoverable
    // after midnight rather than creating another register for the same duty.
    const from = new Date(Date.parse(`${date}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
    if (!input.projection_only) await this.planning.ensureOccurrences(schoolId, from, date);
    const actor = await this.attendance.readerContext(user, schoolId);
    const candidates = (await sql<{
      occurrence_id: string; id: string | null; title: string; kind: string; starts_at: Date; ends_at: Date;
      time_zone: string; local_date: string; place_label: string; state: "draft" | "submitted" | "locked"; revision: number;
      participant_count: number; recorded_count: number; can_record: boolean; can_review: boolean; occurrence_state: string;
    }>`SELECT occurrence.id AS occurrence_id,register.id,occurrence.title,occurrence.purpose AS kind,
      occurrence.starts_at,occurrence.ends_at,occurrence.local_date::text,occurrence.timezone AS time_zone,COALESCE(space.name,'') AS place_label,
      COALESCE(register.state,'draft') AS state,COALESCE(register.revision,0) AS revision,occurrence.state AS occurrence_state,
      CASE WHEN register.id IS NULL THEN (SELECT count(*)::int FROM schedule_activity_occurrence_people expected WHERE expected.occurrence_id=occurrence.id AND expected.attendance_expected)
        ELSE (SELECT count(*)::int FROM activity_attendance_roster expected WHERE expected.register_id=register.id) END AS participant_count,
      (SELECT count(*)::int FROM activity_attendance_entries entry WHERE entry.register_id=register.id AND entry.status IS NOT NULL) AS recorded_count,
      (EXISTS(SELECT 1 FROM schedule_activity_occurrence_recorders mandate WHERE mandate.occurrence_id=occurrence.id
        AND mandate.person_id=${actor.person_id}::uuid AND mandate.action='record') AND (${actor.administrator}
        OR staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,'attendance.record','institution',${schoolId}::uuid,
          campus_permission_date(occurrence.school_id,${executionNow()}::timestamptz)))) AS can_record,
      (EXISTS(SELECT 1 FROM schedule_activity_occurrence_recorders mandate WHERE mandate.occurrence_id=occurrence.id
        AND mandate.person_id=${actor.person_id}::uuid AND mandate.action='review') AND (${actor.administrator}
        OR staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,'attendance.review','institution',${schoolId}::uuid,
          campus_permission_date(occurrence.school_id,${executionNow()}::timestamptz)))) AS can_review
      FROM schedule_activity_occurrences occurrence
      JOIN schedule_versions version ON version.id=occurrence.plan_version_id AND version.school_id=occurrence.school_id
      LEFT JOIN activity_attendance_registers register ON register.occurrence_id=occurrence.id AND register.school_id=occurrence.school_id
      LEFT JOIN campus_spaces space ON space.id=occurrence.space_id AND space.school_id=occurrence.school_id
      WHERE occurrence.school_id=${schoolId}::uuid AND occurrence.source='activity' AND occurrence.attendance_mode='roll_call'
        AND occurrence.ends_at>(${date}::date::timestamp AT TIME ZONE occurrence.timezone)
        AND occurrence.starts_at<((${date}::date+1)::timestamp AT TIME ZONE occurrence.timezone)
        AND (${actor.administrator} OR (occurrence.state='expected'
          AND (version.state='published' OR (version.state='cancelled' AND occurrence.starts_at<version.cancelled_at))
          AND EXISTS(SELECT 1 FROM schedule_activity_occurrence_recorders mandate
            WHERE mandate.school_id=occurrence.school_id AND mandate.occurrence_id=occurrence.id AND mandate.person_id=${actor.person_id}::uuid
              AND staff_has_resource_permission(occurrence.school_id,${user.id}::uuid,'attendance.'||mandate.action,
                'institution',occurrence.school_id,campus_permission_date(occurrence.school_id,${executionNow()}::timestamptz)))))
      ORDER BY occurrence.starts_at,occurrence.id`.execute(this.db)).rows;
    const finalization = await this.attendance.finalizationStates(schoolId,
      candidates.filter(row => row.state === "submitted" && row.id).map(row => row.id!));
    const summaries: ActivityAttendanceSummary[] = candidates.map((row) => {
      const reason = row.occurrence_state !== "expected" ? "This activity was cancelled. Its attendance history is retained."
        : row.state === "locked" ? "This register is final. Its reviewer can reopen it."
          : !teachingDraftOpen({purpose:row.kind,starts_at:row.starts_at,local_date:row.local_date,timezone:row.time_zone},executionNow()) ? "Attendance opens when this activity starts."
            : !row.can_record ? "Recording is assigned to another person." : null;
      return { ...row, id: row.id ?? row.occurrence_id, starts_at: iso(row.starts_at), ends_at: iso(row.ends_at),
        ...(row.id && finalization.has(row.id) ? { finalization: finalization.get(row.id)! } : {}),
        source_kind: "activity",entry_mode:"participation",can_record: reason === null && row.can_record, availability_reason: reason };
    });
    summaries.push(...await this.academicCompatibilityQueue(user, schoolId, date, input.projection_only === "1"));
    const owned=(await sql<{id:string}>`SELECT register.id FROM activity_attendance_registers register
      JOIN schedule_activity_occurrences occurrence ON occurrence.id=register.occurrence_id AND occurrence.school_id=register.school_id
      JOIN activity_attendance_source_contexts link ON link.register_id=register.id AND link.school_id=register.school_id AND link.state='active'
      WHERE register.school_id=${schoolId}::uuid AND occurrence.source IN ('event','examination')
        AND occurrence.starts_at<((${date}::date+1)::timestamp AT TIME ZONE occurrence.timezone)
        AND occurrence.ends_at>(${date}::date::timestamp AT TIME ZONE occurrence.timezone)
      ORDER BY occurrence.starts_at,register.id`.execute(this.db)).rows;
    for(const item of owned){
      const summary=await this.attendance.owningSummary(user,schoolId,item.id);
      if(summary) summaries.push(summary);
    }
    const composed = composeAttendanceQueue(summaries, input, executionNow());
    const total = composed.items.length, totalPages = Math.max(1, Math.ceil(total / input.page_size));
    if (input.page > totalPages) throw new BadRequestException("This attendance page no longer exists. Return to the first page.");
    const page = composed.items.slice((input.page - 1) * input.page_size, input.page * input.page_size);
    // Materialize only the bounded visible page. Loading a queue must not create
    // thousands of empty registers or issue per-person/detail queries off-screen.
    if (input.projection_only) {
      await this.linkRetainedAcademicRegisters(user, schoolId, date, page);
    } else {
      for (const item of page) if (item.source_kind === "activity") {
        const id = await this.attendance.ensureRegister(schoolId, item.occurrence_id);
        item.id = id;
      }
      const ready = this.academic && (await sql<{ready:boolean}>`SELECT to_regclass(format('%I.%I',current_schema(),'activity_attendance_context_receipts')) IS NOT NULL AS ready`.execute(this.db)).rows[0]?.ready;
      if (ready) for (const item of page) if (item.source_kind==='daily_class' || item.source_kind==='scheduled_session') {
        const [classId, termId] = item.source_kind === "daily_class"
          ? item.id.slice("legacy:daily_class:".length).split(":") : [];
        const prepared = item.source_kind==='daily_class'
          ? await this.academic.prepareDaily(user,schoolId,classId!,date,true,termId)
          : await this.db.transaction().execute((tx) => this.academic!.prepareSessionInTransaction(tx,user,schoolId,item.id.slice('legacy:scheduled_session:'.length),true));
        this.setAcademicSummary(item, await this.attendance.detail(user,schoolId,prepared.register_id));
      }
    }
    return { date, page: input.page, page_size: input.page_size, total, total_pages: totalPages, registers: page,
      counts: composed.counts, available_kinds: composed.available_kinds, unfiltered_total: composed.unfiltered_total };
  }

  /** A passive queue may link an existing exact register without migrating or
   * opening an academic occurrence. Match only the already authorized page. */
  private async linkRetainedAcademicRegisters(user: AuthUser, schoolId: string, date: string, page: ActivityAttendanceSummary[]) {
    const academic = new Map(page.filter(item => item.source_kind === 'daily_class' || item.source_kind === 'scheduled_session')
      .map(item => [item.id, item]));
    if (academic.size === 0) return;
    const linked = (await sql<{ id: string; queue_key: string }>`WITH retained AS (
      SELECT link.register_id AS id, 'legacy:'||link.source_kind||':'||link.source_id AS queue_key
      FROM activity_attendance_source_contexts link
      JOIN activity_attendance_registers register ON register.school_id=link.school_id AND register.id=link.register_id
      JOIN schedule_activity_occurrences occurrence ON occurrence.school_id=register.school_id AND occurrence.id=register.occurrence_id
      WHERE link.school_id=${schoolId}::uuid AND link.state='active' AND occurrence.source='academic'
        AND link.source_kind IN ('daily_class','scheduled_session') AND occurrence.local_date=${date}::date
    ) SELECT id,queue_key FROM retained WHERE queue_key=ANY(${[...academic.keys()]}::text[])`.execute(this.db)).rows;
    for (const item of linked) {
      const summary = academic.get(item.queue_key);
      if (!summary || linked.some(other => other.queue_key === item.queue_key && other.id !== item.id)) continue;
      try {
        this.setAcademicSummary(summary, await this.attendance.detail(user, schoolId, item.id));
      } catch (error) {
        if (!(error instanceof ForbiddenException || error instanceof NotFoundException || error instanceof ConflictException)) throw error;
      }
    }
  }

  private setAcademicSummary(item: ActivityAttendanceSummary, detail: Awaited<ReturnType<ActivityAttendanceService['detail']>>) {
    const { register, counts, capabilities, availability_reason } = detail;
    Object.assign(item, { id: register.id, occurrence_id: register.occurrence_id, entry_mode: 'participation',
      title: register.title, starts_at: register.starts_at, ends_at: register.ends_at, time_zone: register.time_zone,
      state: register.state, revision: register.revision, participant_count: counts.participants, recorded_count: counts.recorded,
      can_record: capabilities.can_record, can_review: capabilities.can_review, availability_reason });
  }

  /**
   * Retained academic records are never shadowed by an empty new register.
   * Until the lossless cutover is verified, this common queue links the exact
   * authoritative academic editor. Its historical rules remain intact.
   */
  private async academicCompatibilityQueue(user: AuthUser, schoolId: string, date: string, projectionOnly: boolean): Promise<ActivityAttendanceSummary[]> {
    const memberships = (await sql<{ role: string }>`SELECT role FROM school_memberships
      WHERE school_id=${schoolId}::uuid AND user_id=${user.id}::uuid AND is_active AND role IN ('admin','staff')`.execute(this.db)).rows;
    if (!memberships.length) return [];
    const model = await this.legacyAttendance.workspace(user, date, projectionOnly);
    if (model.mode === "none") return [];
    const administrator = memberships.some((membership) => membership.role === "admin");
    const visible = (await sql<{ id: string; can_record: boolean }>`SELECT section.id,
      staff_has_class_permission(${schoolId}::uuid,${user.id}::uuid,'attendance.record',section.id,${date}::date) AS can_record
      FROM class_sections section WHERE section.school_id=${schoolId}::uuid AND (
        ${administrator} OR staff_has_class_permission(${schoolId}::uuid,${user.id}::uuid,'attendance.view',section.id,${date}::date)
        OR staff_has_class_permission(${schoolId}::uuid,${user.id}::uuid,'attendance.record',section.id,${date}::date))`.execute(this.db)).rows;
    const academicRows = model.mode === "daily_class"
      ? await this.legacyRegisters.dailyRegisters({ school_id: schoolId, date,
        access: { view_all: administrator, record_all: administrator, view_class_ids: visible.map((row) => row.id),
          record_class_ids: visible.filter((row) => row.can_record).map((row) => row.id) } })
      : model.registers;
    const results: ActivityAttendanceSummary[] = [];
    const timesByIndex = new Map((await sql<{index:number;starts_at:Date;ends_at:Date;timezone:string}>`SELECT source.index,
        ((${date}::date+source.starts_at::time) AT TIME ZONE COALESCE(source.timezone,school.timezone)) AS starts_at,
        (((${date}::date+source.end_day_offset)+source.ends_at::time) AT TIME ZONE COALESCE(source.timezone,school.timezone)) AS ends_at,COALESCE(source.timezone,school.timezone) AS timezone
      FROM jsonb_to_recordset(${JSON.stringify(academicRows.map((row,index) => ({index,
        starts_at:model.mode==='daily_class'?'00:00':row.starts_at??'00:00',
        ends_at:model.mode==='daily_class'?'00:00':row.ends_at??'23:59:59',
        timezone: 'operating_timezone' in row ? row.operating_timezone : null,
        end_day_offset:model.mode==='daily_class'?1:0})))}::jsonb)
        AS source(index int,starts_at text,ends_at text,end_day_offset int,timezone text) CROSS JOIN schools school WHERE school.id=${schoolId}::uuid`.execute(this.db)).rows.map((row) => [row.index,row]));
    for (const [index,row] of academicRows.entries()) {
      if (model.mode === "daily_class" && !row.instructional) continue;
      const times = timesByIndex.get(index)!;
      const sessionId = "session_id" in row ? String(row.session_id) : null;
      const sourceKind = sessionId ? "scheduled_session" : "daily_class";
      const sourceId = sessionId ?? `${row.class_section_id}:${row.term_id}:${date}`;
      const href = `/areas/attendance/registers?date=${date}&${sessionId ? `session_id=${sessionId}` : `class_section_id=${row.class_section_id}`}`;
      results.push({ id: `legacy:${sourceKind}:${sourceId}`, occurrence_id: `legacy:${sourceId}`,
        title: sessionId ? "subject_name" in row ? `${String(row.subject_name)} · ${row.class_name}` : row.class_name : `${row.class_name} daily attendance`,
        kind: "teaching", starts_at: iso(times.starts_at), ends_at: iso(times.ends_at), time_zone: times.timezone,
        place_label: row.room_number ?? "", state: ["submitted", "locked"].includes(row.submission_status)
          ? row.submission_status as "submitted" | "locked" : "draft", revision: "revision" in row ? Number(row.revision) : 0,
        participant_count: Number(row.student_count), recorded_count: Number(row.marked_count),
        can_record: Boolean(row.can_mark), can_review: administrator, availability_reason: row.availability_reason,
        source_kind: sourceKind,entry_mode:"legacy",source: { domain: "attendance", href, label: sessionId ? "Lesson attendance" : "Daily attendance" } });
    }
    return results;
  }

}
