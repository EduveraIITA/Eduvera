import { resolveWorkspaceReadActor } from "../campus-model-core/workspace-read-authority.js";
import { resolveActivityCampuses } from '../schedule-planning/activity-campus.js';
import { Inject, Injectable } from "@nestjs/common";
import { sql } from "kysely";
import { DatabaseService } from "../database/database.service.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { ActivityPlanningService } from "../schedule-planning/activity-planning.service.js";
import { ActivityAttendanceService } from "../attendance/activity-attendance.service.js";
import { institutionLocalDate } from "../institution-activation/progressive-setup.contracts.js";
import type { AuthUser } from "../common/request.js";
import type { ResponsibilityAssignmentProjection, WorkspaceRecord, WorkspaceWorkRecord, WorkspaceRepositorySnapshot } from "./workspace.contracts.js";
import { upcomingWorkspaceRecords } from "./upcoming-workspace.projection.js";

const shifted = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/** Application composition over published domain facts, never another editor or grant. */
@Injectable()
export class ActivityWorkspaceProjection {
  constructor(private readonly db: DatabaseService, private readonly planning: ActivityPlanningService,
    private readonly attendance: ActivityAttendanceService,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities: HumanAgentIdentityPort) {}

  async load(user: AuthUser, snapshot: WorkspaceRepositorySnapshot, at: Date, date: string, ...[, campusId]: [navigationOnly?: boolean, campusId?: string]): Promise<{
    assignments: ResponsibilityAssignmentProjection[]; now: WorkspaceRecord[]; next: WorkspaceRecord[]; work: WorkspaceWorkRecord[]; completed?: WorkspaceRecord[];
  }> {
    const schoolId = snapshot.institution.id;
    const actor = await this.db.transaction().execute((tx) => resolveWorkspaceReadActor(this.identities, tx, { school_id: schoolId, user_id: user.id, at: at.toISOString() }));
    if (!actor.acting) return { assignments: [], now: [], next: [], work: [] };
    const reviews = await this.attendance.pendingActivityReviews(user, schoolId);
    const recordings = await this.attendance.pendingActivityRecording(user, schoolId);
    const authorityDate = institutionLocalDate(snapshot.institution.timezone, at);
    const authority = (await sql<{ record: boolean; review: boolean; teach: boolean }>`SELECT
      bool_or(member.role='admin' OR staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,
        'attendance.record','institution',${schoolId}::uuid,${authorityDate}::date)) AS record,
      bool_or(member.role='admin' OR staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,
        'attendance.review','institution',${schoolId}::uuid,${authorityDate}::date)) AS review,
      bool_or(staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,
        'learning.sessions.manage','institution',${schoolId}::uuid,${authorityDate}::date)) AS teach
      FROM school_memberships member JOIN users account ON account.id=member.user_id AND account.is_active
      WHERE member.school_id=${schoolId}::uuid AND member.user_id=${user.id}::uuid AND member.is_active`.execute(this.db)).rows[0];
    // Academic/event/exam Today facts already come from their owning temporal
    // projection. Do not expand and retain campus-wide rosters that this
    // activity contribution immediately discards, especially on a cold fork.
    const from = shifted(date, -2), until = shifted(date, 7);
    const occurrences = await this.planning.projectOccurrences(schoolId, from, until, { source: "activity" });
    const records = await this.db.transaction().execute(async (tx) => {
      const plans = (await sql<{ id: string; activity_title: string; revision: number; published_at: Date; ends_on: string | null; recorder_person_id: string | null; reviewer_person_id: string | null }>`
        SELECT DISTINCT version.id,version.activity_title,version.revision,version.published_at,version.ends_on::text,
          version.recorder_person_id,version.reviewer_person_id FROM schedule_versions version
        WHERE version.school_id=${schoolId}::uuid AND version.planning_origin='activity' AND version.state='published'
          AND (version.ends_on IS NULL OR version.ends_on>=${date}::date)
          AND (version.recorder_person_id=${actor.person_id}::uuid OR version.reviewer_person_id=${actor.person_id}::uuid)
        ORDER BY version.id`.execute(tx)).rows;
      const assignments: ResponsibilityAssignmentProjection[] = [];
      for (const plan of plans) for (const action of [
        ...(plan.recorder_person_id === actor.person_id && authority?.record ? ["attendance.record"] : []),
        ...(plan.reviewer_person_id === actor.person_id && authority?.review ? ["attendance.review"] : []),
        ...(plan.recorder_person_id === actor.person_id && authority?.record || plan.reviewer_person_id === actor.person_id && authority?.review ? ["timetable.view"] : []),
      ]) assignments.push({
        id: `activity:${plan.id}:${action}`, owner_agent_id: actor.agent_id, capability_key: action, action_key: action,
        scope: { kind: "other", id: plan.id, label: plan.activity_title }, effective_from: new Date(plan.published_at).toISOString(),
        effective_until: null, effective_schedule: null, authority_source_kind: "published_activity_appointment",
        authority_source_ref: plan.id, fallback_agent_id: null, source_domain: "timetable", source_record_id: plan.id,
        source_revision: plan.revision, revision: plan.revision, projection_source: "canonical",
      });
      return { plans, assignments };
    });
    // A plan may have ended long ago while its submitted attendance remains open.
    // Keep that exact source responsibility discoverable without treating all
    // administrators as reviewers or deriving ownership from a job title.
    for (const review of reviews) if (!records.assignments.some(item => item.action_key === "attendance.review"
      && item.authority_source_ref === review.plan_version_id)) {
      records.assignments.push({ id: `activity-review:${review.register_id}`, owner_agent_id: actor.agent_id,
        capability_key: "attendance.review", action_key: "attendance.review",
        scope: { kind: "other", id: review.occurrence_id, label: review.title },
        effective_from: new Date(review.submitted_at).toISOString(), effective_until: null, effective_schedule: null,
        authority_source_kind: "published_occurrence_appointment", authority_source_ref: review.plan_version_id,
        fallback_agent_id: null, source_domain: "attendance", source_record_id: review.register_id,
        source_revision: review.revision, revision: review.appointment_revision, projection_source: "canonical" });
    }
    // The branch narrows Work; the appointed review still contributes to
    // Attendance discovery so an exact link stays reachable from either branch.
    const visibleReviews = campusId ? reviews.filter(review => !review.campus_id || review.campus_id === campusId) : reviews;
    const work: WorkspaceWorkRecord[] = visibleReviews.map(review => ({
      id: `activity-attendance-review:${review.register_id}`, kind: "task", urgency: "normal",
      title: `Review attendance · ${review.title}`, detail: review.finalization?.reason === "overdue"
        ? "Automatic finalization is overdue. Review the submitted register." : "Submitted for your review.",
      status_label: "Awaiting review", source_label: "Attendance",
      time_label: new Intl.DateTimeFormat("en", { timeZone: review.timezone, day: "numeric", month: "short", year: "numeric" }).format(new Date(review.starts_at)),
      href: `/areas/attendance/registers?${new URLSearchParams({ date: review.local_date, register_id: review.register_id }).toString()}`,
      action_label: "Review register", tone: "attention",
      source: { domain: "attendance", kind: "activity_attendance_register", id: review.register_id, action: "review", revision: review.revision },
      created_at: new Date(review.submitted_at).toISOString(),
    }));
    for (const item of recordings) {
      if (campusId && item.campus_id && item.campus_id !== campusId) continue;
      work.push({ id: `activity-attendance-record:${item.occurrence_id}`, kind: "task", urgency: "normal",
        title: `Record attendance · ${item.title}`, status_label: "Attendance still to record", source_label: "Attendance",
        starts_at: new Date(item.starts_at).toISOString(), ends_at: new Date(item.ends_at).toISOString(), local_date: item.local_date,
        time_zone: item.timezone, created_at: new Date(item.starts_at).toISOString(),
        href: `/areas/attendance/registers?${new URLSearchParams({ date: item.local_date,
          ...(item.register_id ? { register_id: item.register_id } : { occurrence_id: item.occurrence_id }) }).toString()}`,
        action_label: "Record attendance", tone: "attention",
        source: { domain: "attendance", kind: "activity_attendance_occurrence", id: item.occurrence_id, action: "record", revision: item.revision ?? item.occurrence_revision },
      });
    }
    const relationshipIds = snapshot.relationships.map(relationship => relationship.student_id);
    const relatedPeople = relationshipIds.length ? (await sql<{ id: string; person_id: string }>`SELECT id,person_id FROM students
      WHERE school_id=${schoolId}::uuid AND id=ANY(${sql.val(relationshipIds)}::uuid[])`.execute(this.db)).rows : [];
    const relatedPersonIds = new Set(relatedPeople.map(person => person.person_id));
    const participantOccurrences = occurrences.filter((occurrence) => occurrence.source === "activity" && occurrence.state === "expected"
      && (snapshot.membership_roles.includes("admin") || occurrence.participants.some((person) => person.person_id === actor.person_id)
        || occurrence.participants.some(person => relatedPersonIds.has(person.person_id))
        || occurrence.recorder_person_id === actor.person_id && authority?.record || occurrence.reviewer_person_id === actor.person_id && authority?.review));
    if (participantOccurrences.length && !records.assignments.some((item) => item.action_key === "timetable.view")) {
      records.assignments.push({ id: `activity:participation:${actor.person_id}`, owner_agent_id: actor.agent_id,
        capability_key: "timetable.view", action_key: "timetable.view", scope: { kind: "self", id: actor.person_id, label: "My scheduled activities" },
        effective_from: at.toISOString(), effective_until: null, effective_schedule: null, authority_source_kind: "participation_expectation",
        authority_source_ref: actor.person_id, fallback_agent_id: null, source_domain: "timetable", source_record_id: actor.person_id,
        source_revision: 1, revision: 1, projection_source: "canonical" });
    }
    const now: WorkspaceRecord[] = [], next: WorkspaceRecord[] = [], completed: WorkspaceRecord[] = [];
    const completedRegisters = new Map<string, { register_id: string; submitted_at: Date }>();
    const existingOccurrences = new Map<string, string | null>();
    if (participantOccurrences.length) {
      const ids = participantOccurrences.map(occurrence => occurrence.id);
      const records = (await sql<{ id: string; register_id: string | null; submitted_by: string | null; submitted_at: Date | null; state: string | null }>`SELECT occurrence.id,register.id AS register_id, register.submitted_by, register.submitted_at, register.state
        FROM schedule_activity_occurrences occurrence LEFT JOIN activity_attendance_registers register
          ON register.school_id=occurrence.school_id AND register.occurrence_id=occurrence.id
        WHERE occurrence.school_id=${schoolId}::uuid AND occurrence.id=ANY(${sql.val(ids)}::uuid[])`.execute(this.db)).rows;
      for (const record of records) {
        existingOccurrences.set(record.id, record.register_id);
        if (record.register_id && record.submitted_by === user.id && record.submitted_at && ['submitted', 'locked'].includes(record.state ?? '')) {
          completedRegisters.set(record.id, { register_id: record.register_id, submitted_at: record.submitted_at });
        }
      }
    }
    const campusByOccurrence = campusId ? await resolveActivityCampuses(this.db, schoolId, participantOccurrences) : undefined;
    for (const occurrence of participantOccurrences) {
      const located = campusByOccurrence?.get(occurrence.id);
      if (located && located !== campusId) continue;
      const submitted = completedRegisters.get(occurrence.id);
      if (submitted && (authority?.record || authority?.review)) completed.push({
        id: `activity-attendance-submitted:${submitted.register_id}`, title: `Attendance recorded · ${occurrence.title}`,
        status_label: "Submitted", starts_at: new Date(submitted.submitted_at).toISOString(), source_label: "Attendance", tone: "success",
        href: `/areas/attendance/registers?${new URLSearchParams({ date: occurrence.local_date, register_id: submitted.register_id }).toString()}`,
        action_label: "Open register",
      });
      if (Date.parse(occurrence.ends_at) <= at.getTime()) continue;
      const current = Date.parse(occurrence.starts_at) <= at.getTime();
      const canRecord = occurrence.recorder_person_id === actor.person_id && authority?.record;
      const canOpenRegister = occurrence.attendance_mode !== "none"
        && (canRecord || occurrence.reviewer_person_id === actor.person_id && authority?.review);
      const registerId = !canOpenRegister ? null : existingOccurrences.get(occurrence.id);
      const registerHref = registerId
        ? `/areas/attendance/registers?${new URLSearchParams({ date: occurrence.local_date, register_id: registerId }).toString()}`
        : canOpenRegister && current && existingOccurrences.has(occurrence.id)
          ? `/areas/attendance/registers?${new URLSearchParams({ date: occurrence.local_date, occurrence_id: occurrence.id }).toString()}`
          : null;
      const teachingScope = authority?.teach || occurrence.context_ref && snapshot.assignments.some(assignment =>
        assignment.action_key === "learning.sessions.manage" && assignment.scope.kind === "class" && assignment.scope.id === occurrence.context_ref);
      const canTeach = occurrence.purpose === "teaching" && teachingScope
        && occurrence.participants.some(person => person.person_id === actor.person_id && person.participation_role === "lead");
      const time = new Intl.DateTimeFormat("en", { timeZone: occurrence.timezone, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(occurrence.starts_at));
      const expectsAttendance = occurrence.attendance_mode !== "none";
      const peopleCount = expectsAttendance ? occurrence.participants.filter(person => person.attendance_expected !== false).length : occurrence.participants.length;
      const peopleLabel = expectsAttendance ? `${peopleCount} expected ${peopleCount === 1 ? "participant" : "participants"}`
        : `${peopleCount} scheduled ${peopleCount === 1 ? "person" : "people"}`;
      const relatedNames = relatedPeople.filter(person => occurrence.participants.some(participant => participant.person_id === person.person_id))
        .flatMap(person => snapshot.relationships.filter(relationship => relationship.student_id === person.id && relationship.relationship === "dependent")
          .map(relationship => relationship.student_label));
      const record: WorkspaceRecord = {
        id: `activity-occurrence:${occurrence.id}`, title: occurrence.title,
        detail: [...relatedNames, occurrence.space_label ? `Scheduled at ${occurrence.space_label}` : "Scheduled activity", peopleLabel].join(" · "),
        status_label: current ? "Now" : "Next", time_label: time,
        starts_at: occurrence.starts_at, ends_at: occurrence.ends_at, local_date: occurrence.local_date, time_zone: occurrence.timezone,
        href: canTeach ? `/areas/timetable/session?${new URLSearchParams({ date: occurrence.local_date, occurrence_id: occurrence.id }).toString()}`
          : registerHref ?? `/areas/timetable/schedule?${new URLSearchParams({ date: occurrence.local_date, ...(campusId ? { campus_id: campusId } : {}) }).toString()}`,
        action_label: canTeach ? "Open session" : registerHref ? (current && canRecord && !registerId ? "Take attendance" : "Open register") : "Open timetable", source_label: "Published activity plan", tone: current ? "info" : "neutral",
      };
      (current ? now : next).push(record);
    }
    return { assignments: records.assignments, now, next: upcomingWorkspaceRecords(next), work, completed };
  }
}
