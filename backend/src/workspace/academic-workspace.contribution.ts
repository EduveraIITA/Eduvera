import { workspaceReadSchoolAccess } from "../campus-model-core/workspace-read-authority.js";
import { ForbiddenException, Injectable } from "@nestjs/common";
import { AssessmentsService, type AssessmentWorkspaceAction } from "../assessments/assessments.service.js";
import { AcademicReportsService } from "../academic-reports/academic-reports.service.js";
import { TeacherFeedbackService } from "../teacher-feedback/teacher-feedback.service.js";
import { DatabaseService } from "../database/database.service.js";
import { classCampuses, primaryClassCampus } from "../common/class-campus-view.js";
import { effectiveTeacherSchedule } from "../day-plans/schedule.js";
import { sql } from "kysely";
import { assessmentWorkHref } from "./canonical-application-links.js";
import { workspaceCivilDate, workspaceHorizon } from "./personal-workspace.projection.js";
import type { RelationshipAreaProjection, WorkspaceContributionContext, WorkspaceDomainContribution, WorkspaceRecord, WorkspaceWorkRecord } from "./workspace.contracts.js";

type CalendarAssessment = Awaited<ReturnType<AssessmentsService["workspaceCalendar"]>>[number];
type ReportAction = Awaited<ReturnType<AcademicReportsService["workspaceActions"]>>[number];
type FeedbackCampaign = Awaited<ReturnType<TeacherFeedbackService["pending"]>>["campaigns"][number];

function iso(value: Date | string | null) {
  return value == null ? null : new Date(value).toISOString();
}

function timeLabel(value: Date | string, zone: string) {
  return new Intl.DateTimeFormat("en", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

export function assessmentAgendaRecord(item: CalendarAssessment, context: WorkspaceContributionContext,
  relationship?: RelationshipAreaProjection, assigned = false): WorkspaceRecord | null {
  const starts = new Date(item.scheduled_at);
  if (!Number.isFinite(starts.getTime())) return null;
  const ends = item.duration_minutes && item.duration_minutes > 0
    ? new Date(starts.getTime() + item.duration_minutes * 60_000) : null;
  if (ends ? ends.getTime() <= context.at.getTime() : starts.getTime() < context.at.getTime()) return null;
  const day = workspaceCivilDate(starts.toISOString(), context.timeZone)!;
  const current = starts.getTime() <= context.at.getTime();
  const zone = item.time_zone ?? context.timeZone;
  const calendar = new URLSearchParams({ date: day, entry: `assessments:${item.id}` });
  if (relationship) {
    calendar.set("scope", relationship.relationship);
    calendar.set("student_id", relationship.student_id);
  }
  const href = assigned
    ? assessmentWorkHref(context.snapshot.membership_roles.includes("admin") ? "manage" : "assigned", item.id)
    : `/areas/calendar?${calendar.toString()}`;
  return { id: `assessment-calendar:${item.id}${relationship ? `:${relationship.student_id}` : ""}`, title: item.title,
    detail: [relationship?.student_label, item.class_name, item.subject_name, item.venue].filter(Boolean).join(" · "),
    starts_at: starts.toISOString(), ...(ends ? { ends_at: ends.toISOString() } : {}), local_date: day, time_zone: zone,
    time_label: ends ? `${timeLabel(starts, zone)}–${timeLabel(ends, zone)}` : timeLabel(starts, zone),
    status_label: current ? "Now" : "Scheduled", href, action_label: "Open assessment", source_label: "Assessments",
    tone: current ? "info" : "neutral" };
}

export function assessmentWorkRecord(item: AssessmentWorkspaceAction): WorkspaceWorkRecord {
  return { id: `assessment:${item.kind}:${item.id}:${item.action}`, kind: "task", direction: item.direction,
    state: item.direction === "waiting" ? "waiting_for_review" : "action_required", urgency: "normal",
    title: item.title, detail: item.detail, status_label: item.status,
    href: assessmentWorkHref(item.surface, item.assessment_id ?? item.id, item.kind === "exam_sitting" ? [["focus", "exam-day"]] : []),
    action_label: item.label, source_label: "Assessments",
    source: { domain: "assessments", kind: item.kind, id: item.id, action: item.action, revision: item.revision },
    ...(item.owner_label ? { owner: { user_id: null, label: item.owner_label } } : {}),
    due_at: iso(item.due_at), created_at: iso(item.created_at), occurs_at: iso(item.starts_at), source_at: new Date(item.updated_at).toISOString() };
}

export function reportWorkRecord(item: ReportAction): WorkspaceWorkRecord {
  return { id: `report:${item.id}:${item.action}`, kind: "task", direction: item.direction,
    state: item.direction === "waiting" ? "waiting_for_review" : "action_required", urgency: "normal",
    title: item.title, detail: item.detail, status_label: item.status,
    href: `/areas/reports/remarks?view=releases&batch=${encodeURIComponent(item.id)}`, action_label: item.label,
    source_label: "Reports", source: { domain: "academic_reports", kind: "report_batch", id: item.id, action: item.action, revision: item.revision },
    ...(item.direction === "waiting" ? { owner: { user_id: null, label: "Independent administrator" } } : {}),
    due_at: null, created_at: iso(item.created_at), source_at: new Date(item.updated_at).toISOString() };
}

export function feedbackWorkRecord(item: FeedbackCampaign, context: WorkspaceContributionContext): WorkspaceWorkRecord | null {
  const due = new Date(item.closes_at).getTime();
  if (item.submitted || item.is_closed || !Number.isFinite(due) || due <= context.at.getTime()) return null;
  const urgent = due - context.at.getTime() <= 2 * 60 * 60_000;
  return { id: `feedback:${item.id}:respond`, kind: "request", urgency: urgent ? "due_soon" : "normal",
    direction: "needs_me", state: "action_required", title: item.title, detail: [item.teacher_name, item.class_label].filter(Boolean).join(" · "),
    status_label: "Feedback requested", href: `/more/feedback?view=respond&campaign=${encodeURIComponent(item.id)}`, action_label: "Give feedback",
    source_label: "Teaching feedback", source: { domain: "teacher_feedback", kind: "campaign", id: item.id, action: "respond", revision: null },
    due_at: new Date(due).toISOString(), tone: urgent ? "attention" : "neutral" };
}

@Injectable()
export class AcademicWorkspaceContribution {
  constructor(private readonly db: DatabaseService, private readonly assessments: AssessmentsService,
    private readonly reports: AcademicReportsService, private readonly feedback: TeacherFeedbackService) {}

  /** Institution-level timetable authority permits a campus summary without
   * equating every class or learner with the viewer's personal commitments. */
  private async timetableOverview(context: WorkspaceContributionContext): Promise<WorkspaceRecord | null> {
    const { snapshot, user, campusId, localDate, timeZone, at } = context;
    const schoolId = snapshot.institution.id;
    const access = await workspaceReadSchoolAccess(this.db, user.id, schoolId, "timetable.view");
    if (!access.sources.some(source => source.scope_kind === "institution")) return null;
    const summary = (await sql<{ total: number; active: number; upcoming: number; next_start: Date | null }>`
      WITH bounds AS (SELECT (${localDate}::date::timestamp AT TIME ZONE ${timeZone}) AS starts_at,
        ((${localDate}::date+1)::timestamp AT TIME ZONE ${timeZone}) AS ends_at),
        days AS (SELECT day::date AS day FROM bounds,
          LATERAL generate_series((bounds.starts_at AT TIME ZONE ${snapshot.institution.timezone})::date::timestamp,
            ((bounds.ends_at-interval '1 microsecond') AT TIME ZONE ${snapshot.institution.timezone})::date::timestamp,
            interval '1 day') AS day),
        periods AS (SELECT period.effective_starts_at AS starts_at,period.effective_ends_at AS ends_at
          FROM days CROSS JOIN LATERAL (${effectiveTeacherSchedule(schoolId, sql`days.day`)}) period
          CROSS JOIN bounds
          LEFT JOIN campus_spaces room ON room.school_id=${schoolId}::uuid AND room.id=period.space_id
          LEFT JOIN LATERAL (${primaryClassCampus(sql`${schoolId}::uuid`, sql`period.class_section_id`, {instant: sql`period.effective_starts_at`})}) placement ON true
          WHERE NOT period.cancelled AND period.slot_type='class'
            AND period.effective_starts_at<bounds.ends_at AND period.effective_ends_at>bounds.starts_at
            ${campusId ? sql`AND COALESCE(period.operating_campus_id,room.campus_id,placement.id)=${campusId}::uuid` : sql``})
        SELECT count(*)::int AS total,
          count(*) FILTER(WHERE starts_at<=${at}::timestamptz AND ends_at>${at}::timestamptz)::int AS active,
          count(*) FILTER(WHERE starts_at>${at}::timestamptz)::int AS upcoming,
          min(starts_at) FILTER(WHERE starts_at>${at}::timestamptz) AS next_start FROM periods`.execute(this.db)).rows[0];
    if (!summary?.total) return null;
    const query = new URLSearchParams({ date: localDate, ...(campusId ? { campus_id: campusId } : {}) });
    const campus = campusId ? snapshot.campuses?.find(item => item.id === campusId)?.name : undefined;
    const scopeLabel = campus ?? "Campus timetable";
    return { id: `academic-overview:${campusId ?? schoolId}:${localDate}`, title: scopeLabel,
      detail: [`${summary.total} scheduled ${summary.total === 1 ? "class" : "classes"}`,
        `${summary.active} in progress`, `${summary.upcoming} upcoming`].join(" · "),
      status_label: "Today", ...(summary.next_start ? { time_label: `Next class at ${timeLabel(summary.next_start, timeZone)}` } : {}),
      local_date: localDate, time_zone: timeZone, href: `/areas/timetable?${query.toString()}`,
      action_label: "Open timetable", source_label: "Timetable", tone: "info" };
  }

  async load(context: WorkspaceContributionContext): Promise<WorkspaceDomainContribution> {
    const { user, snapshot, campusId, localDate, timeZone } = context;
    const schoolId = snapshot.institution.id;
    const work: WorkspaceWorkRecord[] = [], now: WorkspaceRecord[] = [], next: WorkspaceRecord[] = [];
    const coveredLegacyKinds = ["assessment_work", "assessment_moderation", "assessment_publish", "report_card_review", "teacher_feedback"] as const;
    if (context.navigationOnly || !user.is_active || user.active_school_id !== schoolId || snapshot.access_scope === "assigned_work") {
      return { work, now, next, coveredLegacyKinds };
    }
    const presence = await context.contributionPresence;
    const staff = snapshot.membership_roles.some(role => role === "admin" || role === "staff");
    const admin = snapshot.membership_roles.includes("admin");
    const oversight = (domain: string) => snapshot.assignments.some(assignment => assignment.scope.kind === "institution"
      && assignment.scope.id === schoolId && assignment.action_key.startsWith(domain + "."));
    const read = async <T>(operation: () => Promise<T>, fallback: T): Promise<T> => {
      try { return await operation(); }
      catch (cause) { if (cause instanceof ForbiddenException) return fallback; throw cause; }
    };
    const agendaIds = new Set<string>();
    const addAgenda = (items: CalendarAssessment[], relationship?: RelationshipAreaProjection, assigned = false) => {
      for (const item of items) {
        const record = assessmentAgendaRecord(item, context, relationship, assigned);
        if (!record || agendaIds.has(record.id)) continue;
        agendaIds.add(record.id);
        (record.status_label === "Now" ? now : next).push(record);
      }
    };
    const until = workspaceHorizon(localDate);
    // Native owner reads run serially within the workspace's shared read budget.
    // An administrative membership alone does not make all exams personally assigned.
    if (staff && snapshot.acting_agent_id) {
      if (presence?.assessmentActions !== false) work.push(...(await read(() => this.assessments.workspaceActions(user, schoolId, { ...(campusId ? { campusId } : {}), oversee: admin && oversight("assessments") }), [])).map(assessmentWorkRecord));
      if (presence?.reportActions !== false) work.push(...(await read(() => this.reports.workspaceActions(user, schoolId, { ...(campusId ? { campusId } : {}), oversee: admin && oversight("reports") }), [])).map(reportWorkRecord));
      if (context.includeAgenda !== false) {
        const overview = await read(() => this.timetableOverview(context), null);
        if (overview) now.push(overview);
        if (presence?.assessmentAgenda !== false) addAgenda(await read(() => this.assessments.workspaceCalendar(user, schoolId, localDate, until,
          timeZone, undefined, undefined, campusId, admin && !oversight("assessments")), []), undefined, true);
      }
    } else if (context.includeAgenda !== false && presence?.assessmentAgenda !== false && snapshot.acting_agent_id && !snapshot.relationships.length) {
      addAgenda(await read(() => this.assessments.workspaceCalendar(user, schoolId, localDate, until,
        timeZone, undefined, undefined, campusId), []));
    }
    for (const relationship of context.includeAgenda === false || presence?.assessmentAgenda === false ? [] : snapshot.relationships) {
      const items = await read(() => this.assessments.workspaceCalendar(user, schoolId, localDate, until,
        timeZone, relationship.student_id, undefined, campusId), []);
      // Preserve the exact family context. A person who is both staff and a
      // guardian has two legitimate contexts, not two tasks for the same child.
      addAgenda(items, relationship);
    }
    if (presence?.feedback !== false && snapshot.membership_roles.some(role => role === "student" || role === "guardian")) {
      const pending = (await read(() => this.feedback.pending(user, schoolId), { campaigns: [] })).campaigns;
      const campuses = campusId
        ? await classCampuses(this.db, schoolId, localDate, pending.map(item => item.class_section_id)) : null;
      for (const campaign of pending) {
        const classCampus = campuses?.get(campaign.class_section_id);
        if (campusId && classCampus && classCampus !== campusId) continue;
        const record = feedbackWorkRecord(campaign, context);
        if (record) work.push(record);
      }
    }
    return { work, now, next, coveredLegacyKinds };
  }
}
