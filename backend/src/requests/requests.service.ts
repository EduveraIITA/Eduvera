import { workspaceReadSchoolAccess } from "../campus-model-core/workspace-read-authority.js";
import { staffCoverageHref } from "../staff-operations/staff-coverage-link.js";
import { RestrictedCareService, restrictedCareCaseHref } from "../restricted-care/restricted-care.service.js";
import { eventAttendanceWindowJoin, eventEntryHours, eventStaffHours } from "../operating-rules/campus-event-attendance-window.js";
import { publishedPolicyVersions } from "../governance/published-policy-versions.js";
import { policyFamilyApplicability } from "../governance/policy-applicability.js";
import { eventActorConsentAuthority, eventConsentDecisionAuthorityActive, eventFamilyResponseOpen } from "../campus-events/family-event-response-policy.js";
import { primaryClassCampus } from "../common/class-campus-view.js";
import { effectiveTeacherSchedule } from "../day-plans/schedule.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import { attendanceWorkPlaceJoin, attendanceWorkPlaceLabel } from "../attendance/attendance-work-place.js";
import { attendanceWorkspace, type AttendanceClassWorkspace } from "../attendance/attendance-workspace.js";
import type { AuthUser, InstitutionMembershipRole } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { ExecutionDataPlaneScope } from "../database/execution-data-plane.js";
import {
  GOVERNANCE_DECISION_AUTHORITY_PORT,
  type GovernanceDecisionAuthorityPort,
} from "../governance/decision-authority.port.js";
import { effectiveSchoolAccess } from "../roles/authorization.js";
import { FinanceArrangementsReadService } from "../operations/finance-arrangements.read.js";
import { safeguardingReportAttentionHref } from "../chat/chat-links.js";
import {
  assessmentWorkHref,
  eventSessionAttendanceHref,
  eventWorkHref,
  relationshipEventHref,
} from "../workspace/canonical-application-links.js";
export { safeguardingReportAttentionHref } from "../chat/chat-links.js";
import { WorkspaceProjectionReads } from "../workspace/workspace-projection-reads.js";
import type {
  RequestCategory,
  RequestInboxItem,
  RequestInboxResponse,
  RequestPortal,
  RequestPriority,
} from "./requests.types.js";

const portalSchema = z.enum(["parent", "teacher", "principal"]);
const priorityOrder: Record<RequestPriority, number> = { urgent: 0, high: 1, normal: 2 };

interface Scope {
  school_id: string;
  work_campus_id?: string | undefined;
  coveredKinds?: ReadonlySet<string> | undefined;
  sourcePresence?: Readonly<Record<string, boolean>> | undefined;
  allowedCategories?: ReadonlySet<RequestCategory> | undefined;
  school_name: string;
  timezone: string;
  student_id: string | null;
  student_name: string | null;
}

/** Skip legacy reads only when the current request has successfully obtained
 * the same kind of work from its native domain owner. */
function requestsCategory(scope: Scope, category: RequestCategory): boolean {
  return !scope.allowedCategories || scope.allowedCategories.has(category);
}

function requestsSource(scope: Scope, kind: string, category: RequestCategory): boolean {
  return scope.sourcePresence?.[kind] !== false && !scope.coveredKinds?.has(kind) && requestsCategory(scope, category);
}

function readRequestedRows<Row>(scope: Scope, kind: string, category: RequestCategory, read: () => Promise<{ rows: Row[] }>): Promise<{ rows: Row[] }> {
  return requestsSource(scope, kind, category) ? read() : Promise.resolve({ rows: [] });
}

/**
 * Server-owned context for projecting existing domain obligations into the
 * responsibility-composed Work queue.  This is deliberately structural and
 * contains no portal/persona selector: relationships and effective
 * responsibilities decide which domain contributions may be read.
 */
export interface WorkspaceRequestContext {
  readonly school_id: string;
  readonly environment_namespace_id: string;
  readonly recorded_at: string;
  readonly school_name: string;
  readonly work_campus_id?: string | undefined;
  readonly coveredKinds?: ReadonlySet<string> | undefined;
  readonly sourcePresence?: Readonly<Record<string, boolean>> | undefined;
  readonly timezone: string;
  readonly membership_roles: readonly InstitutionMembershipRole[];
  readonly relationships: readonly {
    relationship: "self" | "dependent";
    student_id: string;
    student_label: string;
  }[];
  readonly assignments: readonly {
    action_key: string;
    capability_key: string;
    scope: { kind: string; id?: string };
  }[];
}

const invigilationPlaceJoin = sql`
  LEFT JOIN institution_campuses campus ON campus.id=sitting.campus_id
    AND campus.school_id=sitting.school_id AND campus.status='active'
  LEFT JOIN campus_spaces room ON room.id=sitting.space_id
    AND room.school_id=sitting.school_id AND room.campus_id=campus.id`;
const invigilationPlaceLabel = sql`NULLIF(concat_ws(' › ',campus.name,room.name),'')`;

export interface InvigilationOfferPlace {
  message_id: string;
  assignment_id: string;
  assessment_id: string;
  title: string;
  revision: number;
  campus_id: string | null;
  location_label: string | null;
}

interface StaffActionRow {
  id: string;
  entity_id?: string | null;
  target_id?: string | null;
  term_id?: string | null;
  day_plan_id?: string | null;
  weekday?: number | null;
  title: string;
  detail: string;
  status_label: string;
  due_at: string | Date | null;
  occurs_at: string | Date | null;
  created_at: string | Date | null;
  urgent: boolean;
  subject_label: string | null;
  priority?: RequestPriority | null;
}

/**
 * Raw counts only screen impossible candidates: off-schedule marks cannot prove
 * a decline. The final score/completeness still uses every instructional date.
 * Planned v2 owns those dates; effective scheduling only adds staffing/cover.
 */
export function attendanceDeclineWorkQuery(schoolId: string, timezone: string) {
  return sql<StaffActionRow>`
  WITH clock AS (SELECT (now() AT TIME ZONE ${timezone})::date AS today),
  current_cohort AS MATERIALIZED (
    SELECT student.id,concat_ws(' ',person.first_name,person.last_name) AS student_name,
      enrollment.class_section_id,enrollment.term_id,enrollment.enrolled_on,
      academic_class_label(section.cohort_kind,section.grade,section.section) AS class_name
    FROM students student
    JOIN school_people person ON person.id=student.person_id
    JOIN LATERAL (
      SELECT current_enrollment.class_section_id,current_enrollment.term_id,current_enrollment.enrolled_on
      FROM enrollments current_enrollment CROSS JOIN clock
      JOIN academic_terms term ON term.id=current_enrollment.term_id AND term.school_id=${schoolId}::uuid
      WHERE current_enrollment.student_id=student.id AND current_enrollment.is_active
        AND current_enrollment.enrolled_on<=clock.today AND clock.today BETWEEN term.starts_on AND term.ends_on
      ORDER BY current_enrollment.enrolled_on DESC,current_enrollment.id DESC LIMIT 1
    ) enrollment ON true
    JOIN class_sections section ON section.id=enrollment.class_section_id AND section.school_id=student.school_id
    WHERE student.school_id=${schoolId}::uuid
  ), recorded_days AS MATERIALIZED (
    SELECT cohort.id AS student_id,record.id AS record_id,record.date,record.status
    FROM current_cohort cohort
    JOIN attendance_records record ON record.student_id=cohort.id AND record.class_section_id=cohort.class_section_id
    CROSS JOIN clock
    WHERE record.date BETWEEN GREATEST(clock.today-55,cohort.enrolled_on) AND clock.today
  ), cohort AS MATERIALIZED (
    SELECT candidate.* FROM current_cohort candidate
    JOIN (
      SELECT record.student_id FROM recorded_days record CROSS JOIN clock
      GROUP BY record.student_id
      HAVING count(record.record_id) FILTER(WHERE record.date>=clock.today-27 AND record.status<>'excused')>=5
        AND count(record.record_id) FILTER(WHERE record.date<clock.today-27 AND record.status<>'excused')>=5
    ) eligible ON eligible.student_id=candidate.id
    WHERE NOT EXISTS(SELECT 1 FROM attendance_followups followup
      WHERE followup.school_id=${schoolId}::uuid AND followup.student_id=candidate.id AND followup.state<>'resolved')
  ), instructional_clock AS MATERIALIZED (
    SELECT clock.today FROM clock WHERE EXISTS(SELECT 1 FROM cohort)
  ), instructional_days AS MATERIALIZED (
    SELECT DISTINCT day::date AS date,schedule.class_section_id,schedule.term_id
    FROM instructional_clock clock
    CROSS JOIN LATERAL generate_series(clock.today-55,clock.today,interval '1 day') day
    CROSS JOIN LATERAL planned_school_schedule_v2(${schoolId}::uuid,day::date) schedule
    WHERE schedule.slot_type IN ('class','activity') AND NOT schedule.cancelled
      AND EXISTS(SELECT 1 FROM cohort
        WHERE cohort.class_section_id=schedule.class_section_id AND cohort.term_id=schedule.term_id)
  ), observations AS MATERIALIZED (
    SELECT cohort.*,days.date,record.record_id,record.status,
      CASE WHEN record.status IN ('present','late') THEN 1.0
        WHEN record.status='half_day' THEN 0.5 ELSE 0 END AS points
    FROM cohort
    JOIN instructional_days days ON days.class_section_id=cohort.class_section_id
      AND days.term_id=cohort.term_id AND days.date>=cohort.enrolled_on
    LEFT JOIN recorded_days record ON record.student_id=cohort.id AND record.date=days.date
  ), stats AS (
    SELECT observations.id,observations.student_name,observations.class_section_id,observations.class_name,clock.today,
      count(*) FILTER(WHERE observations.date>=clock.today-27)::int AS current_expected,
      count(record_id) FILTER(WHERE observations.date>=clock.today-27)::int AS current_recorded,
      count(record_id) FILTER(WHERE observations.date>=clock.today-27 AND status<>'excused')::int AS current_scored,
      COALESCE(sum(points) FILTER(WHERE observations.date>=clock.today-27),0)::numeric AS current_points,
      count(*) FILTER(WHERE observations.date<clock.today-27)::int AS previous_expected,
      count(record_id) FILTER(WHERE observations.date<clock.today-27)::int AS previous_recorded,
      count(record_id) FILTER(WHERE observations.date<clock.today-27 AND status<>'excused')::int AS previous_scored,
      COALESCE(sum(points) FILTER(WHERE observations.date<clock.today-27),0)::numeric AS previous_points
    FROM observations CROSS JOIN clock
    GROUP BY observations.id,observations.student_name,observations.class_section_id,observations.class_name,clock.today
  )
  SELECT stats.id,stats.class_section_id AS target_id,
    concat('Attendance check-in · ',stats.student_name)::text AS title,
    concat(to_char(stats.previous_points*100/stats.previous_scored,'FM990.0'),'% → ',
      to_char(stats.current_points*100/stats.current_scored,'FM990.0'),'% · 28-day comparison')::text AS detail,
    'No open follow-up'::text AS status_label,NULL::timestamptz AS due_at,
    stats.today AS occurs_at,NULL::timestamptz AS created_at,false AS urgent,
    stats.class_name::text AS subject_label,'normal'::text AS priority
  FROM stats
  WHERE stats.current_scored>=5 AND stats.previous_scored>=5
    AND stats.current_expected>0 AND stats.previous_expected>0
    AND stats.current_recorded::numeric/stats.current_expected>=0.8
    AND stats.previous_recorded::numeric/stats.previous_expected>=0.8
    AND stats.previous_points*100/stats.previous_scored-stats.current_points*100/stats.current_scored>=10
    AND NOT EXISTS(SELECT 1 FROM attendance_followups followup
      WHERE followup.school_id=${schoolId}::uuid AND followup.student_id=stats.id AND followup.state<>'resolved')
  ORDER BY (stats.current_points*100/stats.current_scored-stats.previous_points*100/stats.previous_scored),stats.student_name,stats.id
  `;
}

interface EventActionRow {
  event_id: string;
  title: string;
  starts_at: Date | string;
  payment_due_on: string | null;
  payment_due_at: Date | string | null;
  requires_rsvp: boolean;
  requires_guardian_consent: boolean;
  payment_required: boolean;
  participation_requirement: "mandatory" | "optional";
  rsvp_status: "pending" | "accepted" | "declined";
  consent_status: "pending" | "granted" | "denied" | "withdrawn";
  can_consent: boolean;
  fee_invoice_id: string | null;
  invoice_amount_paise: number | string;
  paid_paise: number | string;
  required_items: number | string;
  required_completed: number | string;
}

function iso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value;
  return value.toISOString();
}

export type ParentEventActionFocus = "rsvp" | "consent" | "payment" | "checklist";

export function parentDiaryAttentionHref(studentId: string, itemId: string, itemDate: string | Date): string {
  const date = iso(itemDate)?.slice(0, 10) ?? "";
  return `/areas/messages/diary?scope=dependent&student_id=${encodeURIComponent(studentId)}&date=${encodeURIComponent(date)}&diary_item=${encodeURIComponent(itemId)}`;
}

export function parentEventAttentionHref(eventId: string, studentId: string, focus: ParentEventActionFocus): string {
  return relationshipEventHref("dependent", studentId, eventId, [["focus", focus]]);
}

export function principalNoticeAttentionHref(noticeId: string): string {
  return `/areas/messages/updates/${encodeURIComponent(noticeId)}?focus=attention`;
}

export function eventSessionAttentionHref(
  portal: "teacher" | "principal",
  eventId: string,
  sessionId: string,
): string {
  return eventSessionAttendanceHref(portal === "teacher" ? "assigned" : "manage", eventId, sessionId);
}

export function eventFinanceAttentionHref(portal: "teacher" | "principal", eventId: string): string {
  return eventWorkHref(portal === "teacher" ? "assigned" : "manage", eventId, [["view", "finance"], ["focus", "refunds"]]);
}

export function eventDutyAttentionHref(portal: "teacher" | "principal", eventId: string): string {
  return eventWorkHref(portal === "teacher" ? "assigned" : "manage", eventId, [["focus", "duty"]]);
}

export function journeyAttentionHref(tripId: string): string {
  return `/areas/departure/manage/journeys/${encodeURIComponent(tripId)}?focus=reconciliation`;
}

export function peopleImportAttentionHref(
  _portal: "teacher" | "principal",
  schoolId: string,
  importId: string,
): string {
  return `/more/setup/people/import?school=${encodeURIComponent(schoolId)}&import=${encodeURIComponent(importId)}`;
}

export function governancePolicyAttentionHref(policyFamilyId: string): string {
  return `/more/governance?section=register&policy=${encodeURIComponent(policyFamilyId)}`;
}

export function dayPlanAttentionHref(
  schoolId: string,
  date: string,
  classSectionId: string,
  planId: string,
): string {
  return `/areas/timetable/planning/day?school=${encodeURIComponent(schoolId)}&date=${encodeURIComponent(date)}&class=${encodeURIComponent(classSectionId)}&plan=${encodeURIComponent(planId)}`;
}

export function scheduleDraftAttentionHref(classSectionId: string, termId: string, versionId: string): string {
  return `/areas/timetable/planning/settings?settings=pattern&class=${encodeURIComponent(classSectionId)}&term=${encodeURIComponent(termId)}&version=${encodeURIComponent(versionId)}`;
}

export function teachingAssignmentAttentionHref(input: {
  schoolId: string;
  date: string;
  classSectionId: string;
  termId: string;
  weekday: number;
  periodId: string;
  dayPlanId?: string | null;
}): string {
  if (input.dayPlanId) {
    return `${dayPlanAttentionHref(input.schoolId, input.date, input.classSectionId, input.dayPlanId)}&period=${encodeURIComponent(input.periodId)}`;
  }
  return `/areas/timetable/planning/settings?class=${encodeURIComponent(input.classSectionId)}&term=${encodeURIComponent(input.termId)}&day=${input.weekday}&date=${encodeURIComponent(input.date)}&period=${encodeURIComponent(input.periodId)}`;
}

export function staffAssignmentAttentionHref(staffProfileId: string, assignmentId: string): string {
  return `/more/setup/responsibilities?staff=${encodeURIComponent(staffProfileId)}&assignment=${encodeURIComponent(assignmentId)}`;
}

export function paymentCaptureAttentionHref(invoiceId: string, orderId: string): string {
  return `/areas/fees/ledger?view=review&invoice=${encodeURIComponent(invoiceId)}&order=${encodeURIComponent(orderId)}`;
}

export function collectorDutyAttentionHref(tripId: string): string {
  return `/areas/departure/manage?section=roster&trip=${encodeURIComponent(tripId)}`;
}

export function departurePlanAttentionHref(planId: string, studentId: string, date: string): string {
  return `/areas/departure/manage?section=pickup&date=${encodeURIComponent(date)}&student=${encodeURIComponent(studentId)}&plan=${encodeURIComponent(planId)}`;
}

export function attendanceDeclineAttentionHref(studentId: string, date: string, classSectionId: string): string {
  return `/areas/attendance/coordination?student_id=${encodeURIComponent(studentId)}&date=${encodeURIComponent(date)}&class_section_id=${encodeURIComponent(classSectionId)}&focus=missing_followup`;
}

export function sortRequestItems(items: RequestInboxItem[]): RequestInboxItem[] {
  return [...items].sort((left, right) => {
    const priority = priorityOrder[left.priority] - priorityOrder[right.priority];
    if (priority) return priority;
    const leftTime = Date.parse(left.due_at ?? left.occurs_at ?? left.created_at ?? "9999-12-31T00:00:00.000Z");
    const rightTime = Date.parse(right.due_at ?? right.occurs_at ?? right.created_at ?? "9999-12-31T00:00:00.000Z");
    return leftTime - rightTime || left.id.localeCompare(right.id);
  });
}

export function summarizeRequestItems(items: readonly RequestInboxItem[]): RequestInboxResponse["summary"] {
  const categories: Partial<Record<RequestCategory, number>> = {};
  for (const item of items) categories[item.category] = (categories[item.category] ?? 0) + 1;
  return {
    total: items.length,
    urgent: items.filter((item) => item.priority === "urgent").length,
    high: items.filter((item) => item.priority === "high").length,
    normal: items.filter((item) => item.priority === "normal").length,
    categories,
  };
}

const operationalCategoryPrefixes: Readonly<Record<RequestCategory, readonly string[]>> = {
  attendance: ["attendance.", "followups."],
  academics: ["timetable.", "day_plan.", "day-plans.", "assessments.", "reports."],
  events: ["events."],
  leave: ["leave.", "staff_leave.", "staff-leave."],
  staffing: ["staff.", "responsibilities.", "coverage."],
  transport: ["departure.", "transport."],
  finance: ["fees.", "finance."],
  governance: ["governance.", "policies."],
  communication: ["messages.", "notices."],
  care: ["care.", "safeguarding."],
};

function institutionOperationalCategories(context: WorkspaceRequestContext): Set<RequestCategory> {
  const authority = context.assignments.filter((assignment) => assignment.scope.kind === "institution"
    && assignment.scope.id === context.school_id);
  return new Set((Object.keys(operationalCategoryPrefixes) as RequestCategory[]).filter((category) => {
    const prefixes = operationalCategoryPrefixes[category];
    return authority.some((assignment) => [assignment.action_key, assignment.capability_key]
      .some((key) => prefixes.some((prefix) => key === prefix.slice(0, -1) || key.startsWith(prefix))));
  }));
}

/**
 * A register is operational attention only after the school's configured
 * submission cutoff. Before then it remains visible in the attendance
 * workspace as planned work, but it must not light up the global badge.
 */
export function attendanceRegisterRequestItems(
  portal: "teacher" | "principal",
  date: string,
  rows: readonly AttendanceClassWorkspace[],
  now: Date,
): RequestInboxItem[] {
  return rows.filter((row) => {
    const threshold = portal === "principal" ? row.submission_escalates_at : row.submission_due_at;
    return threshold && threshold <= now;
  }).filter((row) => row.can_mark
    && !["submitted", "locked"].includes(row.submission_status)
    && !(portal === "principal" && row.submission_status !== "not_started"
      && (!row.instructional || !row.submission_authorized))).map((row) => ({
    id: `attendance-register:${row.class_section_id}:${date}`,
    kind: "attendance_register",
    category: "attendance",
    priority: row.submission_status === "in_progress" ? "high" : "normal",
    title: `${row.class_name} register is ${row.submission_status === "in_progress" ? "unfinished" : "due"}`,
    detail: `${row.marked_count}/${row.student_count} students marked${row.subjects.length ? ` for ${row.subjects.join(", ")}` : ""}.`,
    status_label: row.submission_status === "in_progress" ? "Finish register" : "Not started",
    action_label: portal === "teacher" ? (row.submission_status === "in_progress" ? "Continue attendance" : "Take attendance") : "Review register",
    href: `/areas/attendance/registers?class_section_id=${encodeURIComponent(row.class_section_id)}&date=${encodeURIComponent(date)}`,
    source_id: row.class_section_id,
    subject_label: row.campus_label ?? row.class_name,
    occurs_at: iso(row.daily_occurs_at ?? null) ?? `${date}T12:00:00.000Z`,
    due_at: iso(row.submission_due_at ?? null),
    created_at: null,
  }));
}

export function principalAttendanceExceptionItems(
  date: string,
  rows: readonly AttendanceClassWorkspace[],
): RequestInboxItem[] {
  return rows
    .filter((row) => row.submission_status !== "not_started" && (!row.instructional || !row.submission_authorized))
    .map((row) => {
      const authorityMismatch = !row.submission_authorized;
      const sourceId = `${row.class_section_id}:${row.term_id}:${date}`;
      return {
        id: `attendance_scope_mismatch:${sourceId}`,
        kind: "attendance_scope_mismatch",
        category: "attendance",
        priority: "urgent",
        title: `Review ${row.class_name} attendance`,
        detail: authorityMismatch
          ? `${row.submitted_by_name ?? "A staff member"} saved this register outside the current teaching assignment.`
          : "Attendance was saved even though this class has no effective lesson on this date.",
        status_label: authorityMismatch ? "Assignment mismatch" : "Schedule mismatch",
        action_label: "Review register",
        href: `/areas/attendance/registers?class_section_id=${encodeURIComponent(row.class_section_id)}&date=${encodeURIComponent(date)}`,
        source_id: sourceId,
        subject_label: row.campus_label ?? row.class_name,
        occurs_at: row.submitted_at ? iso(row.submitted_at) : `${date}T12:00:00.000Z`,
        due_at: `${date}T23:59:59.000Z`,
        created_at: row.submitted_at ? iso(row.submitted_at) : null,
      } satisfies RequestInboxItem;
    });
}

@Injectable()
export class RequestsService {
  private readonly projectionReads = new WorkspaceProjectionReads();
  constructor(
    private readonly db: DatabaseService,
    @Optional()
    @Inject(GOVERNANCE_DECISION_AUTHORITY_PORT)
    private readonly decisionAuthority?: GovernanceDecisionAuthorityPort,
    @Optional() private readonly executionScope?: ExecutionDataPlaneScope,
    @Optional() private readonly feeArrangements?: FinanceArrangementsReadService,
    @Optional() private readonly restrictedCare?: RestrictedCareService,
  ) {}

  private async canReviewStaffLeave(
    user: AuthUser,
    schoolId: string,
    transaction: Transaction<Database>,
  ): Promise<boolean> {
    const decisionAuthority = this.decisionAuthority;
    if (!decisionAuthority) return false;
    try {
      await decisionAuthority.assertDecisionAuthority(
        transaction,
        schoolId,
        "staff_leave_decision",
        user.id,
        executionNow(),
      );
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException
        || error instanceof ConflictException
        || error instanceof NotFoundException) return false;
      throw error;
    }
  }

  private async canReviewTransportDutyChange(
    user: AuthUser,
    schoolId: string,
    transaction: Transaction<Database>,
  ): Promise<boolean> {
    const decisionAuthority = this.decisionAuthority;
    if (!decisionAuthority) return false;
    try {
      await decisionAuthority.assertDecisionAuthority(
        transaction,
        schoolId,
        "transport_duty_change_decision",
        user.id,
        executionNow(),
      );
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException
        || error instanceof ConflictException
        || error instanceof NotFoundException) return false;
      throw error;
    }
  }

  async canReadCommunication(user: AuthUser, schoolId: string): Promise<boolean> {
    const access = await effectiveSchoolAccess(this.db, user.id, schoolId, "messages.view");
    return access.role === "admin" || access.sources.length > 0;
  }

  private async policyAcknowledgementItems(user: AuthUser, schoolId: string, audience?: "admin" | "staff" | "guardian") {
    const rows = await publishedPolicyVersions(this.db, schoolId, user.id, audience)
      .select(["version.id", "version.revision", "version.title", "version.published_at"])
      .where("version.requires_acknowledgement", "=", true)
      .where("acknowledgement.id", "is", null)
      .orderBy("version.published_at", "desc").orderBy("version.id").execute();
    return rows.map(row => ({ ...this.item({
      ...row,
      detail: "Read and acknowledge the published policy.",
      status_label: "Acknowledgement needed",
      due_at: null,
      occurs_at: row.published_at,
      created_at: row.published_at,
      urgent: false,
      subject_label: null,
    }, {
      kind: "policy_acknowledgement",
      category: "governance",
      action_label: "Review policy",
      href: `/more/policies?${new URLSearchParams({policy:row.id,policy_revision:String(row.revision)}).toString()}`,
    }, "normal"), source_revision: row.revision }));
  }

  async inbox(user: AuthUser, query: Record<string, string | undefined>): Promise<RequestInboxResponse> {
    const parsed = portalSchema.safeParse(query.portal);
    if (!parsed.success) throw new BadRequestException("Choose parent, teacher or principal request context.");
    const portal = parsed.data;
    const studentId = query.student_id || undefined;
    const scope = await this.scope(user, portal, studentId);
    const [projected, canonical, policies, care] = await Promise.all([
      portal === "parent"
        ? this.parentItems(user, scope)
        : portal === "teacher"
          ? this.teacherItems(user, scope)
          : this.principalItems(user, scope),
      portal === "parent"
        ? this.parentCanonicalItems(user, scope)
        : portal === "teacher"
          ? this.teacherCanonicalItems(user, scope)
          : this.principalCanonicalItems(user, scope),
      this.policyAcknowledgementItems(user,scope.school_id,portal === "parent" ? "guardian" : portal === "teacher" ? "staff" : "admin"),
      portal === "parent" ? [] : this.restrictedCareItems(user, scope.school_id),
    ]);
    const deduplicated = new Map<string, RequestInboxItem>();
    for (const item of [...projected, ...canonical, ...policies, ...care]) deduplicated.set(item.id, item);
    // Requests is the authoritative attention queue, not a presentation card.
    // Do not silently truncate obligations here; home surfaces may choose their
    // own compact subset without changing what the user can review.
    const items = sortRequestItems([...deduplicated.values()]);
    return {
      portal,
      generated_at: executionNow().toISOString(),
      scope: {
        school_id: scope.school_id,
        school_name: scope.school_name,
        timezone: scope.timezone,
        student_id: scope.student_id,
        student_name: scope.student_name,
      },
      summary: summarizeRequestItems(items),
      items,
    };
  }

  /**
   * Transitional domain contribution bridge for the canonical Work surface.
   *
   * Existing domain-owned queues remain authoritative and continue to execute
   * their own authorization queries. This method removes portal selection from
   * the caller: canonical relationships contribute family/learner work,
   * personally addressed staff records contribute individual work, and broad
   * institution queues contribute only for an explicit institution-scoped
   * operational responsibility. Administrator membership alone is setup
   * authority and never opts a person into campus-wide operational work.
   *
   * Domain queries use the same request-bound DatabaseService as their owning
   * screens. In Simulation its reviewed driver reads only the frozen/COW world
   * and substitutes SQL time. Require that exact binding before contributing
   * native obligations; missing or mismatched scope must never read Live.
   */
  async workspaceItems(user: AuthUser, context: WorkspaceRequestContext): Promise<RequestInboxItem[]> {
    const environment = this.executionScope?.current();
    if (user.active_school_id && user.active_school_id !== context.school_id) {
      throw new ForbiddenException("Work must belong to the selected institution.");
    }
    if (context.environment_namespace_id !== `live:${context.school_id}`) {
      if (!environment || environment.kind !== "simulation"
        || environment.institution_id !== context.school_id
        || environment.namespace_id !== context.environment_namespace_id
        || environment.virtual_clock.nowIso() !== context.recorded_at) {
        throw new ConflictException("This Work projection is not bound to the selected Simulation checkpoint.");
      }
    } else if (environment && (environment.kind !== "live"
      || environment.institution_id !== context.school_id
      || environment.namespace_id !== context.environment_namespace_id)) {
      throw new ConflictException("This Work projection is not bound to the selected Live campus.");
    }
    const batches: RequestInboxItem[][] = [];
    for (const relationship of context.relationships) {
      const scope: Scope = {
        school_id: context.school_id,
        coveredKinds: context.coveredKinds,
        sourcePresence: context.sourcePresence,
        school_name: context.school_name,
        timezone: context.timezone,
        student_id: relationship.student_id,
        student_name: relationship.student_label,
      };
      const items = relationship.relationship === "self"
        ? await this.studentWorkspaceItems(user, scope)
        : (await Promise.all([
          this.parentItems(user, scope),
          this.parentCanonicalItems(user, scope),
        ])).flat();
      batches.push(items.map((item) => ({
        ...item,
        id: `${relationship.relationship}:${relationship.student_id}:${item.id}`,
      })));
    }

    // Personally addressed work belongs to the actor even when their current
    // membership is administrative. These queries apply exact assignment,
    // recipient and current owner checks; institution oversight remains below.
    if (context.membership_roles.some(role => role === "staff" || role === "admin")) {
      const scope: Scope = {
        school_id: context.school_id,
        coveredKinds: context.coveredKinds,
        sourcePresence: context.sourcePresence,
        work_campus_id: context.work_campus_id,
        school_name: context.school_name,
        timezone: context.timezone,
        student_id: null,
        student_name: null,
      };
      batches.push((await Promise.all([
        this.teacherItems(user, scope),
        this.teacherCanonicalItems(user, scope),
      ])).flat());
    }

    const oversightCategories = institutionOperationalCategories(context);
    if (context.membership_roles.includes("admin") && oversightCategories.size > 0) {
      const scope: Scope = {
        school_id: context.school_id,
        coveredKinds: context.coveredKinds,
        sourcePresence: context.sourcePresence,
        allowedCategories: oversightCategories,
        work_campus_id: context.work_campus_id,
        school_name: context.school_name,
        timezone: context.timezone,
        student_id: null,
        student_name: null,
      };
      const oversight = (await Promise.all([
        this.principalItems(user, scope),
        this.principalCanonicalItems(user, scope),
      ])).flat().filter((item) => oversightCategories.has(item.category));
      batches.push(oversight);
    }

    // The policy query verifies explicitly published audiences against current membership.
    batches.push(await this.policyAcknowledgementItems(user,context.school_id));
    if (context.sourcePresence?.restricted_care_case !== false && context.membership_roles.some(role => role === "staff" || role === "admin")) {
      batches.push(await this.restrictedCareItems(user, context.school_id));
    }
    const deduplicated = new Map<string, RequestInboxItem>();
    for (const item of batches.flat()) {
      const key = `${item.kind}:${item.source_id}:${item.href}`;
      if (!deduplicated.has(key)) deduplicated.set(key, item);
    }
    return sortRequestItems([...deduplicated.values()]);
  }

  async invigilationOfferPlaces(user: AuthUser, schoolId: string, messageIds: readonly string[]): Promise<InvigilationOfferPlace[]> {
    if (!messageIds.length || user.active_school_id !== schoolId) return [];
    return (await sql<InvigilationOfferPlace>`
      SELECT offer.message_id,assignment.id AS assignment_id,assignment.revision,
        assessment.id AS assessment_id,assessment.title,
        campus.id AS campus_id,${invigilationPlaceLabel} AS location_label
      FROM assessment_invigilation_offer_bindings offer
      JOIN assessment_sitting_invigilators assignment ON assignment.id=offer.assignment_id
        AND assignment.school_id=offer.school_id AND assignment.sitting_id=offer.sitting_id
        AND assignment.assessment_id=offer.assessment_id AND assignment.revision=offer.source_assignment_revision
      JOIN assessment_sittings sitting ON sitting.id=assignment.sitting_id
        AND sitting.school_id=assignment.school_id AND sitting.assessment_id=assignment.assessment_id
      JOIN assessments assessment ON assessment.id=sitting.assessment_id AND assessment.school_id=sitting.school_id
      ${invigilationPlaceJoin}
      WHERE offer.school_id=${schoolId}::uuid AND offer.message_id=ANY(${messageIds}::uuid[])
        AND offer.selected_user_id=${user.id}::uuid AND assignment.user_id=offer.selected_user_id
        AND offer.status='offered' AND assignment.status='offered'
    `.execute(this.db)).rows;
  }

  private async scope(user: AuthUser, portal: RequestPortal, requestedStudentId?: string): Promise<Scope> {
    if (portal === "parent") {
      const result = await sql<Scope>`
        SELECT student.school_id,school.name AS school_name,school.timezone,student.id AS student_id,
          concat_ws(' ',person.first_name,person.last_name) AS student_name
        FROM parents parent
        JOIN guardian_relationships relationship ON relationship.guardian_id=parent.id
        JOIN students student ON student.id=relationship.student_id AND student.school_id=relationship.school_id
        JOIN school_people person ON person.id=student.person_id
        JOIN schools school ON school.id=student.school_id
        JOIN school_memberships membership ON membership.school_id=student.school_id
          AND membership.user_id=${user.id}::uuid AND membership.role='guardian' AND membership.is_active
        WHERE parent.user_id=${user.id}::uuid
          AND (${requestedStudentId ?? null}::uuid IS NULL OR student.id=${requestedStudentId ?? null}::uuid)
          AND (${user.active_school_id ?? null}::uuid IS NULL OR student.school_id=${user.active_school_id ?? null}::uuid)
        ORDER BY relationship.is_primary DESC,student.id
        LIMIT 1
      `.execute(this.db);
      const scope = result.rows[0];
      if (!scope) throw new ForbiddenException("No accessible student was found for this parent request inbox.");
      return scope;
    }
    const role = portal === "principal" ? "admin" : "staff";
    const result = await sql<Scope>`
      SELECT membership.school_id,school.name AS school_name,school.timezone,
        NULL::uuid AS student_id,NULL::text AS student_name
      FROM school_memberships membership
      JOIN schools school ON school.id=membership.school_id
      WHERE membership.user_id=${user.id}::uuid AND membership.role=${role} AND membership.is_active
        AND (${user.active_school_id ?? null}::uuid IS NULL OR membership.school_id=${user.active_school_id ?? null}::uuid)
      ORDER BY membership.created_at
      LIMIT 1
    `.execute(this.db);
    const scope = result.rows[0];
    if (!scope) throw new ForbiddenException(`This account does not have an active ${role} context.`);
    return scope;
  }

  private item(
    row: StaffActionRow,
    values: Pick<RequestInboxItem, "kind" | "category" | "action_label" | "href">,
    priority: RequestPriority = row.priority ?? (row.urgent ? "urgent" : "high"),
  ): RequestInboxItem {
    return {
      id: `${values.kind}:${row.id}`,
      kind: values.kind,
      category: values.category,
      priority,
      title: row.title,
      detail: row.detail,
      status_label: row.status_label,
      action_label: values.action_label,
      href: values.href,
      source_id: row.id,
      subject_label: row.subject_label,
      occurs_at: iso(row.occurs_at),
      due_at: iso(row.due_at),
      created_at: iso(row.created_at),
    };
  }

  private async schoolAttendanceClock(scope: Scope, now: Date) {
    const result = await sql<{ date: string; academic_mode: "daily_class" | "scheduled_session" | "none" }>`
      SELECT to_char(${now}::timestamptz AT TIME ZONE school.timezone,'YYYY-MM-DD') AS date,
        COALESCE(rule.attendance_academic_mode,'scheduled_session') AS academic_mode
      FROM schools school LEFT JOIN institution_operating_rules rule ON rule.school_id=school.id
      WHERE school.id=${scope.school_id}::uuid
    `.execute(this.db);
    return result.rows[0]!;
  }

  private async subjectAttendanceCompletionItems(
    user: AuthUser,
    scope: Scope,
    portal: "teacher" | "principal",
    now: Date,
  ): Promise<RequestInboxItem[]> {
    const rows = await sql<StaffActionRow & { source_date: string }>`
      WITH dates AS (
        SELECT candidate::date AS date FROM generate_series(
          (${now}::timestamptz AT TIME ZONE 'UTC')::date-1,
          (${now}::timestamptz AT TIME ZONE 'UTC')::date+1,interval '1 day') candidate
      ), policy AS (
        SELECT COALESCE(rule.attendance_academic_mode,'scheduled_session') AS academic_mode,
          COALESCE(rule.attendance_session_close_after_minutes,30)::int AS close_after_minutes,
          COALESCE(rule.attendance_overdue_escalation_minutes,60)::int AS escalation_minutes
        FROM schools school LEFT JOIN institution_operating_rules rule ON rule.school_id=school.id
        WHERE school.id=${scope.school_id}::uuid
      )
      SELECT COALESCE(register.id::text,slot.id::text) AS id,register.id AS entity_id,dates.date::text AS source_date,
        concat_ws(' · ',COALESCE(subject.name,NULLIF(slot.title,''),'Subject'),academic_class_label(section.cohort_kind,section.grade,section.section)) AS title,
        concat(to_char(slot.starts_at,'HH24:MI'),'–',to_char(slot.ends_at,'HH24:MI'),
          CASE WHEN register.id IS NULL OR register.revision=0 THEN ' · not started' ELSE ' · unfinished' END)::text AS detail,
        CASE WHEN ${portal}='principal' THEN 'Escalated register' ELSE 'Register overdue' END::text AS status_label,
        due_window.closes_at AS due_at,
        clock.starts_at AS occurs_at,
        register.created_at,
        (${portal}='principal')::boolean AS urgent,
        COALESCE(CASE WHEN retained_campus.id IS NOT DISTINCT FROM work_campus.id THEN ${attendanceWorkPlaceLabel}
          ELSE retained_campus.name END,academic_class_label(section.cohort_kind,section.grade,section.section)) AS subject_label,
        CASE WHEN ${portal}='principal' THEN 'urgent' ELSE 'high' END::text AS priority
      FROM policy
      JOIN schools school ON school.id=${scope.school_id}::uuid
      CROSS JOIN dates
      CROSS JOIN LATERAL (${effectiveTeacherSchedule(scope.school_id,sql`dates.date`)}) slot
      JOIN class_sections section ON section.id=slot.class_section_id AND section.school_id=${scope.school_id}::uuid
      LEFT JOIN subjects subject ON subject.id=slot.subject_id AND subject.school_id=${scope.school_id}::uuid
      LEFT JOIN attendance_session_registers register ON register.school_id=${scope.school_id}::uuid
        AND register.session_date=dates.date AND register.schedule_slot_id=slot.id
      ${attendanceWorkPlaceJoin(sql`school.id`, sql`section.id`, sql`dates.date`, sql`slot.space_id`)}
      CROSS JOIN LATERAL (SELECT
        CASE WHEN register.id IS NULL THEN slot.effective_starts_at ELSE
          COALESCE((register.operating_clock->>'starts_at')::timestamptz,(dates.date+register.starts_at) AT TIME ZONE school.timezone) END AS starts_at,
        CASE WHEN register.id IS NULL THEN slot.effective_ends_at ELSE
          COALESCE((register.operating_clock->>'ends_at')::timestamptz,(dates.date+register.ends_at) AT TIME ZONE school.timezone) END AS ends_at,
        CASE WHEN register.id IS NULL THEN slot.effective_timezone ELSE
          COALESCE(register.operating_clock->>'timezone',school.timezone) END AS timezone,
        CASE WHEN register.operating_clock IS NOT NULL THEN (register.operating_clock->>'campus_id')::uuid
          WHEN register.id IS NULL AND slot.operating_timezone IS NOT NULL THEN slot.operating_campus_id
          ELSE work_campus.id END AS campus_id) clock
      LEFT JOIN institution_campuses retained_campus ON retained_campus.school_id=school.id AND retained_campus.id=clock.campus_id
      LEFT JOIN LATERAL (SELECT rule.closes_after_minutes FROM campus_qr_attendance_rule_revisions rule
        WHERE rule.school_id=school.id AND rule.campus_id=clock.campus_id ORDER BY rule.revision DESC LIMIT 1) branch ON true
      CROSS JOIN LATERAL (SELECT clock.ends_at + make_interval(mins=>COALESCE(branch.closes_after_minutes,policy.close_after_minutes)) AS closes_at) due_window
      WHERE policy.academic_mode='scheduled_session' AND slot.slot_type='class'
        ${scope.work_campus_id ? sql`AND (clock.campus_id IS NULL OR clock.campus_id=${scope.work_campus_id}::uuid)` : sql``}
        AND slot.subject_id IS NOT NULL AND NOT slot.cancelled
        AND COALESCE(register.state,'draft') NOT IN ('submitted','locked')
        AND dates.date=(${now}::timestamptz AT TIME ZONE clock.timezone)::date
        AND ${now}::timestamptz >= due_window.closes_at
        AND (
          (${portal}='teacher' AND slot.teacher_user_id=${user.id}::uuid)
          OR (${portal}='principal' AND ${now}::timestamptz >= due_window.closes_at + make_interval(mins=>policy.escalation_minutes))
        )
      ORDER BY clock.ends_at,section.grade,section.section,slot.period_number
    `.execute(this.db);
    return rows.rows.map((row) => this.item(row, {
      kind: "attendance_session_register",
      category: "attendance",
      action_label: portal === "teacher" ? "Take attendance" : "Review register",
      href: `/areas/attendance/registers?date=${encodeURIComponent(row.source_date)}${row.entity_id ? `&session_id=${encodeURIComponent(row.entity_id)}` : ""}`,
    }, row.priority ?? (portal === "principal" ? "urgent" : "high")));
  }

  private eventItems(
    rows: readonly EventActionRow[],
    scope: Scope,
    relationship: "self" | "dependent" = "dependent",
  ): RequestInboxItem[] {
    const now = executionNow();
    const studentId = scope.student_id!;
    return rows.flatMap((row): RequestInboxItem[] => {
      const startsAt = iso(row.starts_at)!;
      const responseOpen = eventFamilyResponseOpen("published", startsAt, now);
      const imminent = Date.parse(startsAt) - now.getTime() <= 48 * 3_600_000;
      const accepted = row.participation_requirement === "mandatory" || row.rsvp_status === "accepted";
      const participationReady = accepted && (!row.requires_guardian_consent || row.consent_status === "granted");
      const base = {
        source_id: row.event_id,
        subject_label: scope.student_name,
        occurs_at: startsAt,
        created_at: startsAt,
        category: "events" as const,
        action_label: "Open event",
      };
      const actions: RequestInboxItem[] = [];
      const eventHref = (focus: ParentEventActionFocus) => relationship === "dependent"
        ? parentEventAttentionHref(row.event_id, studentId, focus)
        : relationshipEventHref("self", studentId, row.event_id, [["focus", focus]]);
      if (responseOpen && row.requires_rsvp && row.rsvp_status === "pending"
        && (!row.payment_required || relationship === "dependent" && !row.fee_invoice_id)) {
        actions.push({
          ...base, id: `event-rsvp:${row.event_id}`, kind: "event_rsvp",
          href: eventHref("rsvp"),
          priority: imminent ? "urgent" : "high",
          title: `Respond to ${row.title}`,
          detail: "Accept or decline the invitation so the school can plan the participant roster.",
          status_label: imminent ? "Starts soon" : "RSVP pending",
          action_label: "Respond now",
          due_at: startsAt,
        });
      }
      if (responseOpen && relationship === "dependent" && row.can_consent && accepted
        && row.requires_guardian_consent && row.consent_status === "pending") {
        actions.push({
          ...base, id: `event-consent:${row.event_id}`, kind: "event_consent",
          href: eventHref("consent"),
          priority: imminent ? "urgent" : "high", title: `Guardian consent needed for ${row.title}`,
          detail: "Review the event details and record the guardian decision.",
          status_label: imminent ? "Starts soon" : "Consent pending",
          action_label: "Review consent",
          due_at: startsAt,
        });
      }
      const invoiceAmount = Number(row.invoice_amount_paise);
      const paid = Number(row.paid_paise);
      if (relationship === "dependent" && participationReady && row.payment_required && invoiceAmount > paid) {
        const dueAt = iso(row.payment_due_at) ?? startsAt;
        const overdue = Date.parse(dueAt) < now.getTime();
        actions.push({
          ...base, id: `event-payment:${row.event_id}`, kind: "event_payment",
          href: eventHref("payment"),
          priority: overdue ? "urgent" : "high", title: `Event fee due for ${row.title}`,
          detail: `Review the outstanding school ledger balance of ₹${Math.ceil((invoiceAmount - paid) / 100).toLocaleString("en-IN")}.`,
          status_label: row.payment_due_on ? `Due ${row.payment_due_on}` : "Fee pending", action_label: "View fee",
          due_at: dueAt,
        });
      }
      const required = Number(row.required_items);
      const completed = Number(row.required_completed);
      if (responseOpen && participationReady && required > completed) {
        const remaining = required - completed;
        actions.push({
          ...base, id: `event-checklist:${row.event_id}`, kind: "event_checklist",
          href: eventHref("checklist"),
          priority: imminent ? "urgent" : "normal", title: `Prepare for ${row.title}`,
          detail: `${remaining} required ${remaining === 1 ? "item is" : "items are"} still unchecked.`,
          status_label: `${completed}/${required} ready`, action_label: "Open checklist", due_at: startsAt,
        });
      }
      return actions;
    });
  }

  private async eventSessionRegisterItems(
    user: AuthUser,
    scope: Scope,
    portal: "teacher" | "principal",
  ): Promise<RequestInboxItem[]> {
    const eventDay = sql`campus_permission_date(session.school_id,${executionNow()}::timestamptz)`;
    const result = await sql<StaffActionRow>`
      SELECT session.id,event.id AS target_id,concat(event.title,' · ',session.title)::text AS title,
        concat(counts.recorded,'/',counts.roster_count,' recorded',
          CASE WHEN counts.checkout_pending>0 THEN ' · '||counts.checkout_pending||' awaiting checkout'
            WHEN counts.not_recorded>0 THEN ' · '||counts.not_recorded||' not recorded' ELSE '' END)::text AS detail,
        CASE WHEN session.ends_at<=now() AND counts.incomplete>0 THEN 'Attendance incomplete'
          WHEN session.ends_at<=now() THEN 'Ready to lock' ELSE 'Register open' END::text AS status_label,
        session.ends_at AS due_at,session.starts_at AS occurs_at,session.created_at,
        (session.ends_at<=now())::boolean AS urgent,
        CASE WHEN attendance_campus.id IS NOT NULL THEN concat_ws(' › ',attendance_campus.name,attendance_place.name)
          WHEN session.use_event_space THEN COALESCE(NULLIF(session.venue,''),NULLIF(event.venue,''))
          ELSE NULLIF(session.venue,'') END::text AS subject_label,
        CASE WHEN session.ends_at<=now() THEN 'urgent' ELSE 'high' END::text AS priority
      FROM campus_event_sessions session
      JOIN campus_events event ON event.id=session.event_id AND event.school_id=session.school_id
      JOIN schools school ON school.id=event.school_id
      ${eventAttendanceWindowJoin}
      LEFT JOIN LATERAL (
        SELECT count(roster.student_id)::int AS roster_count,
          count(roster.student_id) FILTER(WHERE record.status IS NOT NULL AND record.status<>'not_recorded')::int AS recorded,
          count(roster.student_id) FILTER(WHERE record.status IS NULL OR record.status='not_recorded')::int AS not_recorded,
          count(roster.student_id) FILTER(WHERE session.attendance_mode='check_in_out' AND record.status IN ('present','late'))::int AS checkout_pending,
          count(roster.student_id) FILTER(WHERE record.status IS NULL OR record.status='not_recorded'
            OR (session.attendance_mode='check_in_out' AND record.status IN ('present','late')))::int AS incomplete
        FROM campus_event_session_participants roster
        LEFT JOIN campus_event_attendance_records record ON record.session_id=roster.session_id AND record.student_id=roster.student_id
        WHERE roster.session_id=session.id
      ) counts ON true
      WHERE session.school_id=${scope.school_id}::uuid AND event.status='published'
        ${scope.work_campus_id ? sql`AND (attendance_campus.id IS NULL OR attendance_campus.id=${scope.work_campus_id}::uuid)` : sql``}
        AND session.attendance_mode<>'none' AND session.state='open'
        AND now()>=session.starts_at-make_interval(hours => ${eventEntryHours})
        AND (now()<=session.ends_at+make_interval(hours => ${eventStaffHours})
          OR counts.checkout_pending>0)
        AND (session.ends_at<=now() OR counts.incomplete>0)
        AND (
          (${portal}='principal' AND (session.ends_at<=now() OR EXISTS(
            SELECT 1 FROM campus_event_staff assigned
            WHERE assigned.school_id=event.school_id AND assigned.event_id=event.id AND assigned.user_id=${user.id}::uuid
          )))
          OR
          (${portal}='teacher' AND now()<=session.ends_at+make_interval(hours => ${eventStaffHours}) AND (
            EXISTS(
              SELECT 1 FROM staff_role_bindings binding
              WHERE binding.school_id=event.school_id AND binding.context_kind='event' AND binding.scope_id=event.id
                AND binding.user_id=${user.id}::uuid AND binding.role_active
                AND binding.source_kind='event_assignment' AND binding.status='active'
                AND binding.starts_on<=${eventDay} AND (binding.ends_on IS NULL OR binding.ends_on>=${eventDay})
                AND 'events.attendance'=ANY(binding.permissions)
            )
            OR (event.event_type='class_test' AND event.subject_id IS NOT NULL AND EXISTS(
              SELECT 1 FROM campus_event_class_sections target
              JOIN staff_role_bindings binding ON binding.school_id=target.school_id
                AND binding.context_kind='class' AND binding.scope_id=target.class_section_id
              WHERE target.school_id=event.school_id AND target.event_id=event.id
                AND binding.user_id=${user.id}::uuid AND binding.status='active' AND binding.role_active
                AND 'events.manage'=ANY(binding.permissions)
                AND ${eventDay} BETWEEN binding.starts_on AND COALESCE(binding.ends_on,'infinity'::date)
                AND (event.starts_at AT TIME ZONE school.timezone)::date
                  BETWEEN binding.starts_on AND COALESCE(binding.ends_on,'infinity'::date)
                AND (binding.subject_id=event.subject_id OR (binding.subject_id IS NULL AND EXISTS(
                  SELECT 1 FROM timetable_slots slot
                  WHERE slot.class_section_id=target.class_section_id AND slot.subject_id=event.subject_id
                )))
            ))
          ))
        )
      ORDER BY session.ends_at,session.id
    `.execute(this.db);
    return result.rows.map((row) => this.item(row, {
      kind: "event_session_register",
      category: "events",
      action_label: row.status_label === "Ready to lock" ? "Lock register" : "Open register",
      href: eventSessionAttentionHref(portal, row.target_id ?? "", row.id),
    }, row.priority ?? (row.urgent ? "urgent" : "high")));
  }

  private async peopleImportItems(
    user: AuthUser,
    scope: Scope,
    portal: "teacher" | "principal",
  ): Promise<RequestInboxItem[]> {
    const access = await workspaceReadSchoolAccess(this.db, user.id, scope.school_id, "sis.manage");
    if (access.role !== "admin" && !access.sources.length) return [];
    const result = await sql<StaffActionRow>`
      SELECT import.id,concat('Finish ',import.filename)::text AS title,
        concat(import.row_count,' rows are staged. Review, commit or cancel this import before it expires.')::text AS detail,
        CASE WHEN import.expires_at<=now()+interval '6 hours' THEN 'Expires soon' ELSE 'Import awaiting review' END::text AS status_label,
        import.expires_at AS due_at,import.updated_at AS occurs_at,import.created_at,
        (import.expires_at<=now()+interval '6 hours')::boolean AS urgent,
        term.name::text AS subject_label,
        CASE WHEN import.expires_at<=now()+interval '6 hours' THEN 'urgent' ELSE 'high' END::text AS priority
      FROM people_imports import
      JOIN academic_terms term ON term.id=import.term_id AND term.school_id=import.school_id
      WHERE import.school_id=${scope.school_id}::uuid AND import.state='draft' AND import.expires_at>now()
        AND (import.updated_at<=now()-interval '1 hour' OR import.expires_at<=now()+interval '6 hours')
        AND (${portal}='principal' OR import.created_by=${user.id}::uuid)
      ORDER BY import.expires_at,import.id
    `.execute(this.db);
    return result.rows.map((row) => this.item(row, {
      kind: "people_import_review",
      category: "academics",
      action_label: "Review import",
      href: peopleImportAttentionHref(portal, scope.school_id, row.id),
    }, row.priority ?? (row.urgent ? "urgent" : "high")));
  }

  private async paymentCaptureItems(scope: Scope): Promise<RequestInboxItem[]> {
    const relation = await sql<{ available: boolean }>`
      SELECT to_regclass('fee_gateway_orders') IS NOT NULL AS available
    `.execute(this.db);
    if (!relation.rows[0]?.available) return [];
    const result = await sql<StaffActionRow>`
      SELECT gateway.id,invoice.id AS target_id,'Reconcile captured payment'::text AS title,
        concat_ws(' · ',concat_ws(' ',person.first_name,person.last_name),invoice.reference,
          NULLIF(gateway.provider_payment_id,''))::text AS detail,
        'Captured funds need review'::text AS status_label,invoice.due_on AS due_at,
        gateway.checked_at AS occurs_at,gateway.created_at,true AS urgent,
        concat('₹',to_char(gateway.amount_paise/100.0,'FM99,99,99,990.00'))::text AS subject_label,
        'urgent'::text AS priority
      FROM fee_gateway_orders gateway
      JOIN fee_effective_invoices invoice ON invoice.id=gateway.invoice_id AND invoice.school_id=gateway.school_id
      JOIN students student ON student.id=invoice.student_id AND student.school_id=invoice.school_id
      JOIN school_people person ON person.id=student.person_id
      WHERE gateway.school_id=${scope.school_id}::uuid AND gateway.state='review_required'
      ORDER BY gateway.checked_at,gateway.id
    `.execute(this.db);
    return result.rows.map((row) => this.item(row, {
      kind: "payment_capture_review", category: "finance", action_label: "Reconcile payment",
      href: paymentCaptureAttentionHref(row.target_id ?? "", row.id),
    }, "urgent"));
  }

  private async principalOperationalItems(scope: Scope): Promise<RequestInboxItem[]> {
    const now = executionNow();
    const [refunds, journeys, governance, dayPlans, schedules, teachingGaps, responsibilityDeclines,
      paymentCaptures, collectorDeclines, departureExceptions] = await Promise.all([
      readRequestedRows(scope, "event_refund_reconciliation", "finance", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT event.id,event.title,concat('₹',to_char(balance.refund_due/100.0,'FM99,99,99,990.00'),
            ' remains to be returned across ',balance.family_count,' ',
            CASE WHEN balance.family_count=1 THEN 'family' ELSE 'families' END,'.')::text AS detail,
          'Refund reconciliation needed'::text AS status_label,NULL::timestamptz AS due_at,
          balance.first_credit_at AS occurs_at,event.created_at,false AS urgent,
          concat(balance.family_count,' ',CASE WHEN balance.family_count=1 THEN 'refund' ELSE 'refunds' END)::text AS subject_label,
          'high'::text AS priority
        FROM campus_events event
        JOIN LATERAL (
          SELECT sum(GREATEST(COALESCE(payment.amount_paise,0)
              -GREATEST(invoice.amount_paise-COALESCE(credit.amount_paise,0),0)
              -COALESCE(refund.amount_paise,0),0))::bigint AS refund_due,
            count(*) FILTER(WHERE COALESCE(payment.amount_paise,0)
              -GREATEST(invoice.amount_paise-COALESCE(credit.amount_paise,0),0)
              -COALESCE(refund.amount_paise,0)>0)::int AS family_count,
            min(credit.first_credit_at) AS first_credit_at
          FROM campus_event_participants participant
          JOIN fee_invoices invoice ON invoice.id=participant.fee_invoice_id AND invoice.school_id=participant.school_id
          LEFT JOIN LATERAL (SELECT sum(entry.amount_paise)::bigint AS amount_paise,min(entry.created_at) AS first_credit_at
            FROM fee_invoice_credits entry WHERE entry.invoice_id=invoice.id) credit ON true
          LEFT JOIN LATERAL (SELECT sum(entry.amount_paise)::bigint AS amount_paise
            FROM fee_payments entry WHERE entry.invoice_id=invoice.id) payment ON true
          LEFT JOIN LATERAL (SELECT sum(entry.amount_paise)::bigint AS amount_paise
            FROM fee_refunds entry WHERE entry.invoice_id=invoice.id) refund ON true
          WHERE participant.school_id=event.school_id AND participant.event_id=event.id
        ) balance ON balance.refund_due>0
        WHERE event.school_id=${scope.school_id}::uuid
        ORDER BY balance.first_credit_at,event.id
      `.execute(this.db))),
      readRequestedRows(scope, "journey_reconciliation", "transport", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT trip.id,route.name::text AS title,
          concat(roster.unresolved_count,' rider ',CASE WHEN roster.unresolved_count=1 THEN 'outcome remains' ELSE 'outcomes remain' END,
            CASE WHEN roster.exception_count>0 THEN ' · '||roster.exception_count||' marked exception' ELSE '' END)::text AS detail,
          CASE WHEN roster.exception_count>0 THEN 'Rider exception'
            WHEN trip.state='planned' THEN 'Journey did not start' ELSE 'Journey overdue' END::text AS status_label,
          ((trip.service_date+trip.scheduled_departure_time) AT TIME ZONE ${scope.timezone}) AS due_at,
          trip.updated_at AS occurs_at,trip.created_at,true AS urgent,route.vehicle_label::text AS subject_label,
          'urgent'::text AS priority
        FROM transport_trips trip
        JOIN transport_routes route ON route.id=trip.route_id AND route.school_id=trip.school_id
        LEFT JOIN LATERAL (
          SELECT count(*) FILTER(WHERE roster.state IN ('expected','boarded','exception'))::int AS unresolved_count,
            count(*) FILTER(WHERE roster.state='exception')::int AS exception_count
          FROM transport_trip_roster roster WHERE roster.trip_id=trip.id
        ) roster ON true
        WHERE trip.school_id=${scope.school_id}::uuid AND trip.state NOT IN ('completed','cancelled')
          AND (roster.exception_count>0 OR
            (trip.collector_assignment_status<>'declined'
              AND trip.service_date+trip.scheduled_departure_time+interval '4 hours'<now() AT TIME ZONE ${scope.timezone}))
        ORDER BY trip.service_date,trip.scheduled_departure_time,trip.id
      `.execute(this.db))),
      readRequestedRows(scope, "policy_lifecycle", "governance", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT family.id,family.title,
          CASE WHEN work.status='draft' AND work.reviewed_at IS NOT NULL AND trim(work.review_note)<>''
            THEN work.review_note
            WHEN current_version.review_due_on<=(now() AT TIME ZONE ${scope.timezone})::date
              THEN 'The published policy review is overdue.'
            ELSE 'The published policy review is due within 30 days.' END::text AS detail,
          CASE WHEN work.status='draft' AND work.reviewed_at IS NOT NULL AND trim(work.review_note)<>'' THEN 'Revision rejected'
            WHEN current_version.review_due_on<=(now() AT TIME ZONE ${scope.timezone})::date THEN 'Policy review overdue'
            ELSE 'Policy review due soon' END::text AS status_label,
          current_version.review_due_on AS due_at,
          COALESCE(work.reviewed_at,current_version.updated_at) AS occurs_at,family.created_at,
          (work.status='draft' AND work.reviewed_at IS NOT NULL AND trim(work.review_note)<>''
            OR current_version.review_due_on<=(now() AT TIME ZONE ${scope.timezone})::date)::boolean AS urgent,
          replace(family.category,'_',' ')::text AS subject_label,
          CASE WHEN work.status='draft' AND work.reviewed_at IS NOT NULL AND trim(work.review_note)<>''
              OR current_version.review_due_on<=(now() AT TIME ZONE ${scope.timezone})::date
            THEN 'urgent' ELSE 'high' END::text AS priority
        FROM institution_policy_families family
        JOIN institution_regulatory_profiles profile ON profile.school_id=family.school_id
        LEFT JOIN LATERAL (SELECT version.* FROM institution_policy_versions version
          WHERE version.family_id=family.id AND version.status='published' ORDER BY version.version DESC LIMIT 1) current_version ON true
        LEFT JOIN LATERAL (SELECT version.* FROM institution_policy_versions version
          WHERE version.family_id=family.id AND version.status IN ('draft','in_review') ORDER BY version.version DESC LIMIT 1) work ON true
        WHERE family.school_id=${scope.school_id}::uuid AND family.is_active
          AND ${policyFamilyApplicability}
          AND work.status IS DISTINCT FROM 'in_review'
          AND ((work.status='draft' AND work.reviewed_at IS NOT NULL AND trim(work.review_note)<>'')
            OR current_version.review_due_on<=((now() AT TIME ZONE ${scope.timezone})::date+30))
        ORDER BY urgent DESC,current_version.review_due_on NULLS LAST,family.id
      `.execute(this.db))),
      readRequestedRows(scope, "day_plan_draft", "academics", () => this.projectionReads.run(() => sql<StaffActionRow>`
        WITH draft_context AS (
          SELECT plan.*,academic_class_label(section.cohort_kind,section.grade,section.section) AS class_label,
            (${now}::timestamptz AT TIME ZONE COALESCE(planned.timezone,home.timezone,${scope.timezone}))::date AS today
          FROM day_plans plan
          JOIN class_sections section ON section.id=plan.class_section_id AND section.school_id=plan.school_id
          LEFT JOIN institution_campuses planned ON planned.id=plan.planning_campus_id AND planned.school_id=plan.school_id
          LEFT JOIN LATERAL (${primaryClassCampus(sql`plan.school_id`,sql`plan.class_section_id`,{date:sql`plan.date`})}) home ON true
          WHERE plan.school_id=${scope.school_id}::uuid AND plan.draft_version IS NOT NULL
            AND (${scope.work_campus_id ?? null}::uuid IS NULL OR COALESCE(planned.id,home.id) IS NULL
              OR COALESCE(planned.id,home.id)=${scope.work_campus_id ?? null}::uuid)
        ), candidates AS (
          SELECT * FROM draft_context WHERE date BETWEEN today AND today+14
        ), candidate_days AS (
          SELECT DISTINCT day::date AS date FROM candidates
          CROSS JOIN LATERAL generate_series(today+1,date,interval '1 day') day
        ), teaching_days AS MATERIALIZED (
          SELECT DISTINCT days.date,slot.class_section_id FROM candidate_days days
          CROSS JOIN LATERAL effective_school_schedule_v4(${scope.school_id}::uuid,days.date) slot
          WHERE NOT slot.cancelled AND slot.slot_type IN ('class','activity')
        )
        SELECT plan.id,plan.class_section_id AS target_id,concat('Publish ',plan.class_label,' day plan')::text AS title,
          concat(to_char(plan.date,'Dy, DD Mon'),' · draft version ',plan.draft_version)::text AS detail,
          CASE WHEN plan.date=plan.today THEN 'Needed today' ELSE 'Next planned day' END::text AS status_label,
          plan.date AS due_at,plan.date AS occurs_at,plan.updated_at AS created_at,
          (plan.date=plan.today)::boolean AS urgent,plan.class_label::text AS subject_label,
          CASE WHEN plan.date=plan.today THEN 'urgent' ELSE 'high' END::text AS priority
        FROM candidates plan
        WHERE plan.date=plan.today OR (
          NOT EXISTS (SELECT 1 FROM teaching_days day WHERE day.class_section_id=plan.class_section_id
            AND day.date>plan.today AND day.date<plan.date)
          AND NOT EXISTS (SELECT 1 FROM candidates earlier WHERE earlier.class_section_id=plan.class_section_id
            AND earlier.date>plan.today AND earlier.date<plan.date)
        )
        ORDER BY plan.date,plan.class_label,plan.id
      `.execute(this.db))),
      readRequestedRows(scope, "schedule_draft", "academics", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT version.id,version.class_section_id AS target_id,version.term_id,
          concat('Publish ',academic_class_label(section.cohort_kind,section.grade,section.section),' timetable')::text AS title,
          concat(term.name,' · ',to_char(version.starts_on,'DD Mon'),'–',to_char(version.ends_on,'DD Mon'))::text AS detail,
          CASE WHEN version.starts_on<=clock.start_today THEN 'Schedule start is due'
            ELSE 'Starts within 7 days' END::text AS status_label,
          version.starts_on AS due_at,version.created_at AS occurs_at,version.created_at,
          (version.starts_on<=clock.start_today)::boolean AS urgent,
          academic_class_label(section.cohort_kind,section.grade,section.section)::text AS subject_label,
          CASE WHEN version.starts_on<=clock.start_today THEN 'urgent' ELSE 'high' END::text AS priority
        FROM schedule_versions version
        JOIN class_sections section ON section.id=version.class_section_id AND section.school_id=version.school_id
        JOIN academic_terms term ON term.id=version.term_id AND term.school_id=version.school_id
        LEFT JOIN LATERAL (${primaryClassCampus(sql`version.school_id`,sql`version.class_section_id`,{date:sql`version.starts_on`})}) start_campus ON true
        LEFT JOIN LATERAL (${primaryClassCampus(sql`version.school_id`,sql`version.class_section_id`,{date:sql`version.ends_on`})}) end_campus ON true
        CROSS JOIN LATERAL (SELECT
          (${now}::timestamptz AT TIME ZONE COALESCE(start_campus.timezone,${scope.timezone}))::date AS start_today,
          (${now}::timestamptz AT TIME ZONE COALESCE(end_campus.timezone,${scope.timezone}))::date AS end_today) clock
        WHERE version.school_id=${scope.school_id}::uuid AND version.state='draft' AND version.planning_origin='academic' AND NOT version.baseline
          AND version.starts_on<=clock.start_today+7 AND version.ends_on>=clock.end_today
          AND (${scope.work_campus_id ?? null}::uuid IS NULL OR start_campus.id IS NULL OR start_campus.id=${scope.work_campus_id ?? null}::uuid)
        ORDER BY version.starts_on,section.grade,section.section,version.id
      `.execute(this.db))),
      readRequestedRows(scope, "teaching_assignment_gap", "staffing", () => this.projectionReads.run(() => sql<StaffActionRow>`
        WITH due_dates AS (
          SELECT candidate::date AS date FROM generate_series(
            (${now}::timestamptz AT TIME ZONE 'UTC')::date-1,
            (${now}::timestamptz AT TIME ZONE 'UTC')::date+7,interval '1 day') candidate
        )
        SELECT concat(slot.id::text,':',dates.date::text) AS id,slot.id AS entity_id,
          slot.class_section_id AS target_id,slot.term_id,slot.day_plan_id,slot.weekday,
          concat('Teacher needed · ',academic_class_label(section.cohort_kind,section.grade,section.section))::text AS title,
          concat(COALESCE(subject.name,NULLIF(slot.title,''),'Teaching period'),' · ',
            to_char(slot.starts_at,'HH24:MI'),'–',to_char(slot.ends_at,'HH24:MI'))::text AS detail,
          CASE WHEN slot.coverage_status='declined' AND dates.date=clock.today THEN 'Cover declined today'
            WHEN slot.coverage_status='declined' THEN 'Cover declined'
            WHEN dates.date=clock.today THEN 'Teacher unassigned today' ELSE 'Teacher unassigned' END::text AS status_label,
          slot.effective_ends_at AS due_at,dates.date AS occurs_at,
          NULL::timestamptz AS created_at,(dates.date=clock.today)::boolean AS urgent,
          academic_class_label(section.cohort_kind,section.grade,section.section)::text AS subject_label,
          CASE WHEN dates.date=clock.today THEN 'urgent' ELSE 'high' END::text AS priority
        FROM due_dates dates
        CROSS JOIN LATERAL (${effectiveTeacherSchedule(scope.school_id,sql`dates.date`)}) slot
        JOIN class_sections section ON section.id=slot.class_section_id AND section.school_id=${scope.school_id}::uuid
        LEFT JOIN subjects subject ON subject.id=slot.subject_id AND subject.school_id=${scope.school_id}::uuid
        LEFT JOIN LATERAL (${primaryClassCampus(sql`${scope.school_id}`,sql`slot.class_section_id`,{date:sql`dates.date`})}) home ON true
        CROSS JOIN LATERAL (SELECT (${now}::timestamptz AT TIME ZONE slot.effective_timezone)::date AS today,
          CASE WHEN slot.operating_timezone IS NOT NULL THEN slot.operating_campus_id ELSE home.id END AS campus_id) clock
        WHERE slot.slot_type='class' AND NOT slot.cancelled
          AND dates.date BETWEEN clock.today AND clock.today+6
          AND (slot.coverage_status='declined' OR (slot.teacher_person_id IS NULL
            AND (slot.teacher_user_id IS NULL OR slot.coverage_status='unassigned')))
          AND (${scope.work_campus_id ?? null}::uuid IS NULL OR clock.campus_id IS NULL OR clock.campus_id=${scope.work_campus_id ?? null}::uuid)
        ORDER BY dates.date,slot.starts_at,section.grade,section.section,slot.id
      `.execute(this.db))),
      readRequestedRows(scope, "responsibility_reassignment", "staffing", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT assignment.id,profile.id AS target_id,concat('Reassign ',type.name)::text AS title,
          concat_ws(' · ',concat_ws(' ',person.first_name,person.last_name),
            COALESCE(NULLIF(assignment.scope_label,''),
              CASE WHEN section.id IS NOT NULL THEN concat('Class ',section.grade,section.section) END,
              event.title,'Institution'),NULLIF(assignment.response_note,''))::text AS detail,
          'Assignment declined'::text AS status_label,assignment.starts_on AS due_at,
          assignment.responded_at AS occurs_at,assignment.created_at,
          (assignment.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          type.name::text AS subject_label,
          CASE WHEN assignment.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1) THEN 'urgent' ELSE 'high' END::text AS priority
        FROM staff_responsibility_assignments assignment
        JOIN staff_responsibility_types type ON type.id=assignment.responsibility_type_id AND type.school_id=assignment.school_id
        JOIN staff_profiles profile ON profile.id=assignment.staff_profile_id AND profile.school_id=assignment.school_id
        JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
        LEFT JOIN class_sections section ON section.id=assignment.class_section_id AND section.school_id=assignment.school_id
        LEFT JOIN campus_events event ON event.id=assignment.event_id AND event.school_id=assignment.school_id
        WHERE assignment.school_id=${scope.school_id}::uuid AND assignment.status='declined'
          AND COALESCE(assignment.ends_on,'infinity'::date)>=(now() AT TIME ZONE ${scope.timezone})::date
          AND NOT EXISTS (
            SELECT 1 FROM staff_responsibility_assignments replacement
            WHERE replacement.school_id=assignment.school_id AND replacement.id<>assignment.id
              AND replacement.responsibility_type_id=assignment.responsibility_type_id
              AND replacement.class_section_id IS NOT DISTINCT FROM assignment.class_section_id
              AND replacement.subject_id IS NOT DISTINCT FROM assignment.subject_id
              AND replacement.event_id IS NOT DISTINCT FROM assignment.event_id
              AND replacement.status IN ('offered','active')
              AND replacement.starts_on<=COALESCE(assignment.ends_on,'infinity'::date)
              AND COALESCE(replacement.ends_on,'infinity'::date)>=assignment.starts_on
          )
        ORDER BY assignment.starts_on,assignment.id
      `.execute(this.db))),
      requestsSource(scope, "payment_capture_review", "finance") ? this.projectionReads.run(() => this.paymentCaptureItems(scope)) : [],
      readRequestedRows(scope, "collector_duty_gap", "transport", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT trip.id,route.name::text AS title,
          concat_ws(' · ',concat_ws(' ',collector.first_name,collector.last_name),route.vehicle_label,
            NULLIF(trip.assignment_note,''))::text AS detail,
          'Collector declined duty'::text AS status_label,
          ((trip.service_date+trip.scheduled_departure_time) AT TIME ZONE ${scope.timezone}) AS due_at,
          trip.assignment_declined_at AS occurs_at,trip.created_at,
          (trip.service_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          route.vehicle_label::text AS subject_label,
          CASE WHEN trip.service_date<=((now() AT TIME ZONE ${scope.timezone})::date+1) THEN 'urgent' ELSE 'high' END::text AS priority
        FROM transport_trips trip
        JOIN transport_routes route ON route.id=trip.route_id AND route.school_id=trip.school_id
        JOIN users collector ON collector.id=trip.assigned_collector_user_id
        WHERE trip.school_id=${scope.school_id}::uuid AND trip.state='planned'
          AND trip.collector_assignment_status='declined'
        ORDER BY trip.service_date,trip.scheduled_departure_time,trip.id
      `.execute(this.db))),
      readRequestedRows(scope, "departure_plan_exception", "transport", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT plan.id,plan.student_id AS target_id,
          concat('Resolve departure exception · ',concat_ws(' ',person.first_name,person.last_name))::text AS title,
          concat(to_char(plan.service_date,'Dy, DD Mon'),' · ',replace(plan.mode,'_',' '))::text AS detail,
          'Departure outcome unresolved'::text AS status_label,plan.service_date AS due_at,
          plan.updated_at AS occurs_at,plan.created_at,
          (plan.service_date<=((now() AT TIME ZONE ${scope.timezone})::date))::boolean AS urgent,
          concat_ws(' ',person.first_name,person.last_name)::text AS subject_label,
          CASE WHEN plan.service_date<=((now() AT TIME ZONE ${scope.timezone})::date) THEN 'urgent' ELSE 'high' END::text AS priority
        FROM departure_plans plan
        JOIN students student ON student.id=plan.student_id AND student.school_id=plan.school_id
        JOIN school_people person ON person.id=student.person_id
        WHERE plan.school_id=${scope.school_id}::uuid AND plan.is_current AND plan.state='exception'
          AND plan.mode<>'school_transport'
        ORDER BY plan.service_date,plan.id
      `.execute(this.db))),
    ]);
    return [
      ...refunds.rows.map((row) => this.item(row, {
        kind: "event_refund_reconciliation", category: "finance", action_label: "Record refunds",
        href: eventFinanceAttentionHref("principal", row.id),
      }, "high")),
      ...journeys.rows.map((row) => this.item(row, {
        kind: "journey_reconciliation", category: "transport", action_label: "Resolve journey",
        href: journeyAttentionHref(row.id),
      }, "urgent")),
      ...governance.rows.map((row) => this.item(row, {
        kind: "policy_lifecycle", category: "governance", action_label: "Review policy",
        href: governancePolicyAttentionHref(row.id),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
      ...dayPlans.rows.map((row) => this.item(row, {
        kind: "day_plan_draft", category: "academics", action_label: "Open day plan",
        href: dayPlanAttentionHref(scope.school_id, iso(row.occurs_at)?.slice(0, 10) ?? "", row.target_id ?? "", row.id),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
      ...schedules.rows.map((row) => this.item(row, {
        kind: "schedule_draft", category: "academics", action_label: "Open timetable",
        href: scheduleDraftAttentionHref(row.target_id ?? "", row.term_id ?? "", row.id),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
      ...teachingGaps.rows.map((row) => this.item(row, {
        kind: "teaching_assignment_gap", category: "staffing", action_label: "Assign teacher",
        href: teachingAssignmentAttentionHref({
          schoolId: scope.school_id,
          date: iso(row.occurs_at)?.slice(0, 10) ?? "",
          classSectionId: row.target_id ?? "",
          termId: row.term_id ?? "",
          weekday: Number(row.weekday ?? 1),
          periodId: row.entity_id ?? row.id,
          dayPlanId: row.day_plan_id ?? null,
        }),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
      ...responsibilityDeclines.rows.map((row) => this.item(row, {
        kind: "responsibility_reassignment", category: "staffing", action_label: "Reassign work",
        href: staffAssignmentAttentionHref(row.target_id ?? "", row.id),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
      ...paymentCaptures,
      ...collectorDeclines.rows.map((row) => this.item(row, {
        kind: "collector_duty_gap", category: "transport", action_label: "Reassign duty",
        href: collectorDutyAttentionHref(row.id),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
      ...departureExceptions.rows.map((row) => this.item(row, {
        kind: "departure_plan_exception", category: "transport", action_label: "Resolve departure",
        href: departurePlanAttentionHref(row.id, row.target_id ?? "", iso(row.due_at)?.slice(0, 10) ?? ""),
      }, row.priority ?? (row.urgent ? "urgent" : "high"))),
    ];
  }

  private async homeworkWorkspaceItems(user: AuthUser, scope: Scope, relationship: "self" | "dependent"): Promise<RequestInboxItem[]> {
    if (!requestsSource(scope, "homework_completion", "academics")) return [];
    const rows = (await sql<StaffActionRow>`SELECT DISTINCT item.id,item.title,
      'Report your practice completion, or open the instructions.'::text AS detail,
      'To do'::text AS status_label,item.due_at,item.date AS occurs_at,item.created_at,
      (item.due_at IS NOT NULL AND item.due_at<now())::boolean AS urgent,${scope.student_name}::text AS subject_label
      FROM students student JOIN enrollments enrollment ON enrollment.student_id=student.id
        AND enrollment.is_active AND enrollment.enrolled_on<=(now() AT TIME ZONE ${scope.timezone})::date
        AND (enrollment.inactive_from IS NULL OR enrollment.inactive_from>(now() AT TIME ZONE ${scope.timezone})::date)
      JOIN academic_terms term ON term.id=enrollment.term_id AND (now() AT TIME ZONE ${scope.timezone})::date BETWEEN term.starts_on AND term.ends_on
      JOIN diary_items item ON item.class_section_id=enrollment.class_section_id AND item.term_id=enrollment.term_id AND item.school_id=student.school_id
      WHERE student.id=${scope.student_id}::uuid AND student.school_id=${scope.school_id}::uuid
        AND item.item_type='homework' AND item.published_at<=now()
        AND (${relationship === "self"} AND student.user_id=${user.id}::uuid OR ${relationship === "dependent"} AND EXISTS(
          SELECT 1 FROM guardian_relationships guardian JOIN parents parent ON parent.id=guardian.guardian_id
          JOIN school_memberships membership ON membership.user_id=parent.user_id AND membership.school_id=guardian.school_id AND membership.is_active AND membership.role='guardian'
          WHERE guardian.school_id=student.school_id AND guardian.student_id=student.id AND parent.user_id=${user.id}::uuid))
        AND NOT EXISTS(SELECT 1 FROM homework_completions completion WHERE completion.item_id=item.id AND completion.student_id=student.id)
      ORDER BY item.due_at NULLS LAST,item.created_at,item.id`.execute(this.db)).rows;
    // The diary date selects its day; it is not a scheduled appointment time.
    // Work falls back to the real creation instant rather than inventing noon.
    return rows.map(row => ({ ...this.item({ ...row, occurs_at: null }, { kind: "homework_completion", category: "academics", action_label: "Open practice",
      href: `/areas/messages/diary?${new URLSearchParams({ scope: relationship, student_id: scope.student_id!, date: iso(row.occurs_at)!.slice(0,10), diary_item: row.id }).toString()}` }, row.urgent ? "urgent" : "normal"),
      id: `homework_completion:${scope.student_id}:${row.id}` }));
  }

  private async parentCanonicalItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    const [followups, diary, leave, events, feedback] = await Promise.all([
      readRequestedRows(scope, "attendance_followup", "attendance", () => sql<StaffActionRow>`
        SELECT followup.id,concat('Reply about ',concat_ws(' ',person.first_name,person.last_name),'''s attendance')::text AS title,
          followup.question AS detail,
          CASE WHEN followup.due_at<now() THEN 'Response overdue' ELSE 'Guardian response needed' END::text AS status_label,
          followup.due_at,followup.attendance_date AS occurs_at,followup.created_at,
          (followup.due_at<now())::boolean AS urgent,concat_ws(' ',person.first_name,person.last_name)::text AS subject_label
        FROM attendance_followups followup
        JOIN students student ON student.id=followup.student_id AND student.school_id=followup.school_id
        JOIN school_people person ON person.id=student.person_id
        WHERE followup.student_id=${scope.student_id}::uuid AND followup.state='awaiting_response'
          AND coordination_actor_authorized(followup.school_id,followup.student_id,${user.id}::uuid,'guardian')
        ORDER BY followup.due_at,followup.id
      `.execute(this.db)),
      readRequestedRows(scope, "diary_acknowledgement", "communication", () => sql<StaffActionRow>`
        SELECT DISTINCT ON (item.id) item.id,item.title,
          'Review and acknowledge this diary item.'::text AS detail,'Acknowledgement needed'::text AS status_label,
          item.due_at,item.date AS occurs_at,item.created_at,(item.due_at IS NOT NULL AND item.due_at<now())::boolean AS urgent,
          ${scope.student_name}::text AS subject_label
        FROM diary_items item
        JOIN enrollments enrollment ON enrollment.class_section_id=item.class_section_id AND enrollment.term_id=item.term_id
          AND enrollment.student_id=${scope.student_id}::uuid AND enrollment.is_active
        WHERE item.school_id=${scope.school_id}::uuid AND item.requires_acknowledgement AND item.published_at<=now()
          AND NOT EXISTS(SELECT 1 FROM diary_acknowledgements acknowledgement
            WHERE acknowledgement.item_id=item.id AND acknowledgement.student_id=${scope.student_id}::uuid)
        ORDER BY item.id,item.due_at NULLS LAST,item.created_at
      `.execute(this.db)),
      readRequestedRows(scope, "leave_signature", "leave", () => sql<StaffActionRow>`
        SELECT request.id,concat_ws(' ',person.first_name,person.last_name)||' · Student leave' AS title,
          concat(to_char(request.starts_on,'DD Mon'),'–',to_char(request.ends_on,'DD Mon'),' · ',request.reason)::text AS detail,
          'Guardian authorization needed'::text AS status_label,request.starts_on AS due_at,
          request.submitted_at AS occurs_at,request.created_at,
          (request.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          ${scope.student_name}::text AS subject_label
        FROM leave_requests request
        JOIN students student ON student.id=request.student_id
        JOIN school_people person ON person.id=student.person_id
        JOIN guardian_relationships guardian_link ON guardian_link.student_id=request.student_id
        JOIN parents parent ON parent.id=guardian_link.guardian_id
        JOIN schools school ON school.id=student.school_id
        WHERE request.student_id=${scope.student_id}::uuid AND request.status='pending_guardian'
          AND parent.user_id=${user.id}::uuid
          AND guardian_may_sign_leave(guardian_link,(now() AT TIME ZONE school.timezone)::date)
        ORDER BY request.starts_on,request.id
      `.execute(this.db)),
      readRequestedRows(scope, "family_event", "events", () => sql<EventActionRow>`
        SELECT event.id AS event_id,event.title,event.starts_at,event.payment_due_on::text,
          ((event.payment_due_on + 1)::timestamp AT TIME ZONE ${scope.timezone}) - interval '1 millisecond' AS payment_due_at,
          event.requires_rsvp,event.requires_guardian_consent,event.payment_required,
          participant.participation_requirement,participant.rsvp_status,
          CASE WHEN decision_authority.id IS NULL THEN 'pending' ELSE consent.status END AS consent_status,
          CASE WHEN event.requires_guardian_consent AND event.starts_at > now() THEN
            ${eventActorConsentAuthority({ userId: user.id, eventId: sql`event.id`, studentId: sql`participant.student_id`, startsAt: sql`event.starts_at` })}
            ELSE false END AS can_consent,
          participant.fee_invoice_id, COALESCE(invoice.amount_paise,0)::int AS invoice_amount_paise,
          COALESCE((SELECT sum(payment.amount_paise)::int FROM fee_payments payment
            WHERE payment.invoice_id=invoice.id),0)::int AS paid_paise,
          (SELECT count(*)::int FROM campus_event_checklist_items item
            WHERE item.event_id=event.id AND item.required) AS required_items,
          (SELECT count(*)::int FROM campus_event_checklist_completions completion
            JOIN campus_event_checklist_items item ON item.id=completion.item_id AND item.required
            WHERE completion.event_id=event.id AND completion.student_id=participant.student_id) AS required_completed
        FROM campus_event_participants participant
        JOIN campus_events event ON event.id=participant.event_id AND event.school_id=participant.school_id
        LEFT JOIN campus_event_consents consent ON consent.event_id=event.id AND consent.student_id=participant.student_id
        LEFT JOIN campus_event_consent_authorities decision_authority ON decision_authority.id=consent.authority_id
          AND ${eventConsentDecisionAuthorityActive(sql`event.starts_at`, sql`${scope.timezone}`)}
        LEFT JOIN fee_invoices invoice ON invoice.id=participant.fee_invoice_id
        WHERE participant.student_id=${scope.student_id}::uuid AND participant.school_id=${scope.school_id}::uuid
          AND event.status='published' AND event.ends_at>=now()
          AND EXISTS(SELECT 1 FROM guardian_relationships relationship JOIN parents parent ON parent.id=relationship.guardian_id
            WHERE relationship.school_id=participant.school_id AND relationship.student_id=participant.student_id
              AND parent.user_id=${user.id}::uuid)
        ORDER BY event.starts_at,event.id
      `.execute(this.db)),
      readRequestedRows(scope, "teacher_feedback", "academics", () => sql<StaffActionRow>`
        SELECT DISTINCT ON (campaign.id) campaign.id,campaign.title,
          concat('Share a short, confidential check-in about ',
            COALESCE(NULLIF(BTRIM(CONCAT_WS(' ',subject.first_name,subject.last_name)),''),
              NULLIF(BTRIM(CONCAT_WS(' ',teacher.first_name,teacher.last_name)),''),'your campus teacher'),'.')::text AS detail,
          'Feedback requested'::text AS status_label,campaign.closes_at AS due_at,
          campaign.created_at AS occurs_at,campaign.created_at,
          (campaign.closes_at<=now()+interval '48 hours')::boolean AS urgent,
          ${scope.student_name}::text AS subject_label
        FROM teacher_feedback_campaigns campaign
        LEFT JOIN users teacher ON teacher.id=campaign.teacher_user_id
        LEFT JOIN school_people subject ON subject.school_id=campaign.school_id AND subject.id=campaign.teacher_person_id
        JOIN enrollments enrollment ON enrollment.class_section_id=campaign.class_section_id
          AND enrollment.student_id=${scope.student_id}::uuid AND enrollment.is_active
        JOIN academic_terms term ON term.id=enrollment.term_id AND term.school_id=campaign.school_id
        JOIN schools school ON school.id=campaign.school_id
        JOIN guardian_relationships relationship ON relationship.student_id=enrollment.student_id
        JOIN parents parent ON parent.id=relationship.guardian_id
        WHERE campaign.school_id=${scope.school_id}::uuid AND campaign.audience='parents'
          AND campaign.closed_at IS NULL AND campaign.closes_at>now() AND NOT teacher_feedback_actor_is_subject(campaign.school_id,campaign.teacher_person_id,campaign.teacher_user_id,${user.id}::uuid)
          AND parent.user_id=${user.id}::uuid
          AND teacher_feedback_enrollment_current(campaign.school_id,campaign.class_section_id,enrollment.term_id,enrollment.enrolled_on,enrollment.inactive_from,${executionNow()}::timestamptz)
          AND NOT EXISTS(SELECT 1 FROM teacher_feedback_responses response
            WHERE response.campaign_id=campaign.id AND response.respondent_user_id=${user.id}::uuid)
        ORDER BY campaign.id,campaign.closes_at
      `.execute(this.db)),
    ]);
    return [
      ...await this.homeworkWorkspaceItems(user, scope, "dependent"),
      ...followups.rows.map((row) => this.item(row, { kind: "attendance_followup", category: "attendance", action_label: "Reply", href: `/areas/attendance/follow-ups?scope=dependent&student_id=${encodeURIComponent(scope.student_id!)}&followup=${encodeURIComponent(row.id)}` })),
      ...diary.rows.map((row) => this.item(row, { kind: "diary_acknowledgement", category: "communication", action_label: "Open diary", href: parentDiaryAttentionHref(scope.student_id!, row.id, row.occurs_at!) }, row.urgent ? "urgent" : "normal")),
      ...leave.rows.map((row) => this.item(row, { kind: "leave_signature", category: "leave", action_label: "Review leave", href: `/areas/attendance/leave?scope=dependent&student_id=${encodeURIComponent(scope.student_id!)}&leave_id=${encodeURIComponent(row.id)}` })),
      ...this.eventItems(events.rows, scope),
      ...feedback.rows.map((row) => this.item(row, { kind: "teacher_feedback", category: "academics", action_label: "Give feedback", href: `/more/feedback?scope=dependent&student_id=${encodeURIComponent(scope.student_id!)}&campaign=${encodeURIComponent(row.id)}` }, row.urgent ? "urgent" : "normal")),
    ];
  }

  /**
   * Actionable learner contributions which previously appeared only on the
   * student home card. Informational notices are intentionally excluded: Work
   * contains requests/tasks/offers, while ordinary notices remain Updates.
   */
  private async studentWorkspaceItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    const [notices, diary, events] = await Promise.all([
      readRequestedRows(scope, "notice_response", "communication", () => sql<StaffActionRow>`
        SELECT notice.id,notice.title,
          CASE notice.response_mode WHEN 'acknowledgement' THEN 'Read and acknowledge.' ELSE 'Choose a response.' END::text AS detail,
          CASE WHEN notice.due_at<now() THEN 'Response deadline passed'
            WHEN notice.response_mode='acknowledgement' THEN 'Acknowledgement needed' ELSE 'Response needed' END::text AS status_label,
          notice.due_at,notice.published_at AS occurs_at,notice.created_at,
          (notice.priority='urgent' OR notice.due_at<now())::boolean AS urgent,
          notice.priority::text AS priority,${scope.student_name}::text AS subject_label
        FROM school_notice_recipients recipient
        JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        JOIN students student ON student.id=${scope.student_id}::uuid
          AND student.school_id=recipient.school_id AND student.user_id=${user.id}::uuid
        WHERE recipient.user_id=${user.id}::uuid AND notice.school_id=${scope.school_id}::uuid
          AND recipient.recipient_role='student' AND recipient.student_id=student.id
          AND notice.status='published' AND notice.response_mode<>'information' AND recipient.responded_at IS NULL
          AND (notice.due_at IS NULL OR notice.due_at>=now())
        ORDER BY notice.due_at,notice.id
      `.execute(this.db)),
      readRequestedRows(scope, "diary_acknowledgement", "communication", () => sql<StaffActionRow>`
        SELECT DISTINCT ON (item.id) item.id,item.title,
          'Review and acknowledge this diary item.'::text AS detail,'Acknowledgement needed'::text AS status_label,
          item.due_at,item.date AS occurs_at,item.created_at,(item.due_at IS NOT NULL AND item.due_at<now())::boolean AS urgent,
          ${scope.student_name}::text AS subject_label
        FROM students student
        JOIN enrollments enrollment ON enrollment.student_id=student.id AND enrollment.is_active
        JOIN diary_items item ON item.class_section_id=enrollment.class_section_id AND item.term_id=enrollment.term_id
        WHERE student.id=${scope.student_id}::uuid AND student.school_id=${scope.school_id}::uuid
          AND student.user_id=${user.id}::uuid AND item.requires_acknowledgement AND item.published_at<=now()
          AND NOT EXISTS(SELECT 1 FROM diary_acknowledgements acknowledgement
            WHERE acknowledgement.item_id=item.id AND acknowledgement.student_id=student.id)
        ORDER BY item.id,item.due_at NULLS LAST,item.created_at
      `.execute(this.db)),
      readRequestedRows(scope, "family_event", "events", () => sql<EventActionRow>`
        SELECT event.id AS event_id,event.title,event.starts_at,event.payment_due_on::text,
          ((event.payment_due_on + 1)::timestamp AT TIME ZONE ${scope.timezone}) - interval '1 millisecond' AS payment_due_at,
          event.requires_rsvp,event.requires_guardian_consent,event.payment_required,
          participant.participation_requirement,participant.rsvp_status,
          CASE WHEN decision_authority.id IS NULL THEN 'pending' ELSE consent.status END AS consent_status,
          false AS can_consent,
          participant.fee_invoice_id, COALESCE(invoice.amount_paise,0)::int AS invoice_amount_paise,
          COALESCE((SELECT sum(payment.amount_paise)::int FROM fee_payments payment
            WHERE payment.invoice_id=invoice.id),0)::int AS paid_paise,
          (SELECT count(*)::int FROM campus_event_checklist_items item
            WHERE item.event_id=event.id AND item.required) AS required_items,
          (SELECT count(*)::int FROM campus_event_checklist_completions completion
            JOIN campus_event_checklist_items item ON item.id=completion.item_id AND item.required
            WHERE completion.event_id=event.id AND completion.student_id=participant.student_id) AS required_completed
        FROM campus_event_participants participant
        JOIN students student ON student.id=participant.student_id AND student.school_id=participant.school_id
          AND student.user_id=${user.id}::uuid
        JOIN campus_events event ON event.id=participant.event_id AND event.school_id=participant.school_id
        LEFT JOIN campus_event_consents consent ON consent.event_id=event.id AND consent.student_id=participant.student_id
        LEFT JOIN campus_event_consent_authorities decision_authority ON decision_authority.id=consent.authority_id
          AND ${eventConsentDecisionAuthorityActive(sql`event.starts_at`, sql`${scope.timezone}`)}
        LEFT JOIN fee_invoices invoice ON invoice.id=participant.fee_invoice_id
        WHERE participant.student_id=${scope.student_id}::uuid AND participant.school_id=${scope.school_id}::uuid
          AND event.status='published' AND event.ends_at>=now()
        ORDER BY event.starts_at,event.id
      `.execute(this.db)),
    ]);
    return [
      ...await this.homeworkWorkspaceItems(user, scope, "self"),
      ...await this.feeDueWorkspaceItems(user, scope, "self"),
      ...notices.rows.map((row) => this.item(row, {
        kind: "notice_response", category: "communication", action_label: "Open update",
        href: `/areas/messages/updates/${encodeURIComponent(row.id)}?scope=self&student_id=${encodeURIComponent(scope.student_id ?? "")}`,
      }, row.priority ?? (row.urgent ? "urgent" : "normal"))),
      ...diary.rows.map((row) => this.item(row, {
        kind: "diary_acknowledgement", category: "communication", action_label: "Open diary",
        href: `/areas/messages/diary?scope=self&student_id=${encodeURIComponent(scope.student_id ?? "")}&diary_item=${encodeURIComponent(row.id)}`,
      }, row.urgent ? "urgent" : "normal")),
      ...this.eventItems(events.rows, scope, "self"),
    ];
  }

  private async restrictedCareItems(user: AuthUser, schoolId: string): Promise<RequestInboxItem[]> {
    const assignments = await this.restrictedCare?.ownerWork(user, schoolId) ?? [];
    return assignments.map(item => ({
      id: `restricted_care_case:${item.id}`,
      kind: "restricted_care_case",
      category: "care",
      priority: item.requires_immediate_attention ? "urgent" : "normal",
      title: "Review assigned care case",
      detail: "",
      status_label: "Assigned to you",
      action_label: "Open protected case",
      href: restrictedCareCaseHref(item.id, item.revision),
      source_id: item.id,
      source_revision: item.revision,
      subject_label: null,
      occurs_at: null,
      due_at: null,
      created_at: null,
    }));
  }

  private async staffCanonicalBase(
    user: AuthUser,
    scope: Scope,
    portal: "teacher" | "principal",
  ): Promise<RequestInboxItem[]> {
    const now = executionNow();
    const clock = requestsCategory(scope, "attendance") ? await this.schoolAttendanceClock(scope, now) : null;
    const role = portal === "principal" ? "admin" : "staff";
    const [classes, subjectAttendance, duties, reports, assignedSafeguardingReports, eventSessions] = await Promise.all([
      clock && (clock.academic_mode === "daily_class" || portal === "principal")
        ? this.projectionReads.run(() => attendanceWorkspace(this.db, scope.school_id, user.id, role, clock.date, clock.academic_mode === "daily_class")) : [],
      clock?.academic_mode === "scheduled_session"
        ? this.projectionReads.run(() => this.subjectAttendanceCompletionItems(user, scope, portal, now)) : [],
      readRequestedRows(scope, "event_duty", "events", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT event.id,event.title,
          concat(replace(staff.role,'_',' '),' duty',CASE WHEN event.venue<>'' THEN ' · '||event.venue ELSE '' END)::text AS detail,
          'Assigned event duty'::text AS status_label,event.starts_at AS due_at,event.starts_at AS occurs_at,event.created_at,
          (event.starts_at<=now()+interval '48 hours')::boolean AS urgent,NULL::text AS subject_label
        FROM campus_event_staff staff
        JOIN campus_events event ON event.id=staff.event_id AND event.school_id=staff.school_id
        WHERE staff.school_id=${scope.school_id}::uuid AND staff.user_id=${user.id}::uuid
          AND event.status='published' AND event.ends_at>=now()
          AND (${portal}='principal' OR EXISTS(
            SELECT 1 FROM staff_role_bindings binding
            WHERE binding.school_id=event.school_id AND binding.context_kind='event' AND binding.scope_id=event.id
              AND binding.user_id=${user.id}::uuid AND binding.source_kind='event_assignment'
              AND binding.status='active' AND binding.role_active AND 'events.view'=ANY(binding.permissions)
              AND binding.starts_on<=current_date AND (binding.ends_on IS NULL OR binding.ends_on>=current_date)
          ))
        ORDER BY event.starts_at,event.id
      `.execute(this.db))),
      readRequestedRows(scope, "report_card_review", "academics", () => this.projectionReads.run(() => portal === "principal" ? sql<StaffActionRow>`
        SELECT batch.id,scheme.name AS title,
          concat('Class ',section.grade,section.section,' · ',term.name,' · Release ',batch.sequence)::text AS detail,
          CASE batch.status WHEN 'reviewed' THEN 'Ready to publish' ELSE 'Report review needed' END::text AS status_label,
          NULL::timestamptz AS due_at,batch.generated_at AS occurs_at,batch.generated_at AS created_at,
          (batch.status='reviewed')::boolean AS urgent,
          concat('Class ',section.grade,section.section)::text AS subject_label,
          CASE batch.status WHEN 'reviewed' THEN 'high' ELSE 'normal' END::text AS priority
        FROM grading_report_batches batch
        JOIN grading_schemes scheme ON scheme.id=batch.scheme_id
        JOIN class_sections section ON section.id=scheme.class_section_id
        JOIN academic_terms term ON term.id=scheme.term_id
        WHERE batch.school_id=${scope.school_id}::uuid AND batch.status IN ('draft','reviewed')
        ORDER BY (batch.status='reviewed') DESC,batch.generated_at,batch.id
      `.execute(this.db) : sql<StaffActionRow>`
        SELECT batch.id,scheme.name AS title,
          concat('Class ',section.grade,section.section,' · ',term.name,' · Release ',batch.sequence)::text AS detail,
          'Report remarks open'::text AS status_label,NULL::timestamptz AS due_at,
          batch.generated_at AS occurs_at,batch.generated_at AS created_at,false AS urgent,
          concat('Class ',section.grade,section.section)::text AS subject_label,'normal'::text AS priority
        FROM grading_report_batches batch
        JOIN grading_schemes scheme ON scheme.id=batch.scheme_id
        JOIN class_sections section ON section.id=scheme.class_section_id
        JOIN academic_terms term ON term.id=scheme.term_id
        WHERE batch.school_id=${scope.school_id}::uuid AND batch.status='draft'
          AND EXISTS(SELECT 1 FROM staff_role_bindings binding
            WHERE binding.school_id=scheme.school_id AND binding.scope_id=scheme.class_section_id
              AND binding.context_kind='class' AND binding.user_id=${user.id}::uuid
              AND binding.role_active AND binding.status='active' AND 'reports.comment'=ANY(binding.permissions)
              AND binding.starts_on<=CURRENT_DATE AND (binding.ends_on IS NULL OR binding.ends_on>=CURRENT_DATE))
        ORDER BY batch.generated_at,batch.id
      `.execute(this.db))),
      this.projectionReads.run(() => portal === "teacher" && requestsSource(scope, "student_concern", "care")
        ? this.teacherSafeguardingReportItems(user, scope)
        : Promise.resolve([])),
      requestsSource(scope, "event_session_register", "events") ? this.projectionReads.run(() => this.eventSessionRegisterItems(user, scope, portal)) : [],
    ]);
    const visibleClasses = scope.work_campus_id ? classes.filter(row => !row.campus_id || row.campus_id === scope.work_campus_id) : classes;
    return [
      ...(clock?.academic_mode === "daily_class"
        ? attendanceRegisterRequestItems(portal, clock.date, visibleClasses, now)
        : []),
      ...subjectAttendance,
      ...(clock && portal === "principal" ? principalAttendanceExceptionItems(clock.date, visibleClasses) : []),
      ...duties.rows.map((row) => this.item(row, { kind: "event_duty", category: "events", action_label: "Open duty", href: eventDutyAttentionHref(portal, row.id) }, row.urgent ? "urgent" : "normal")),
      ...reports.rows.map((row) => this.item(row, { kind: "report_card_review", category: "academics", action_label: portal === "principal" ? "Review reports" : "Open remarks", href: `/areas/reports/remarks?view=releases&batch=${encodeURIComponent(row.id)}` }, row.priority ?? (row.urgent ? "high" : "normal"))),
      ...assignedSafeguardingReports,
      ...eventSessions,
    ];
  }

  private async teacherSafeguardingReportItems(
    user: AuthUser,
    scope: Scope,
  ): Promise<RequestInboxItem[]> {
    const access = await workspaceReadSchoolAccess(
      this.db,
      user.id,
      scope.school_id,
      "safeguarding.review",
    );
    if (access.role !== "admin" && access.sources.length === 0) return [];

    const result = await sql<StaffActionRow>`
      SELECT report.id,'Student concern report'::text AS title,report.reason AS detail,
        CASE report.status WHEN 'open' THEN 'Review needed' ELSE 'Follow-up needed' END::text AS status_label,
        NULL::timestamptz AS due_at,report.updated_at AS occurs_at,report.created_at,
        (report.status='open')::boolean AS urgent,
        concat_ws(' ',sender.first_name,sender.last_name)::text AS subject_label,
        CASE report.status WHEN 'open' THEN 'urgent' ELSE 'high' END::text AS priority
      FROM chat_message_reports report
      JOIN chat_messages message ON message.id=report.message_id
      JOIN chat_conversations conversation ON conversation.id=message.conversation_id
      JOIN users sender ON sender.id=message.sender_id
      JOIN school_memberships membership
        ON membership.school_id=conversation.school_id
        AND membership.user_id=${user.id}::uuid
        AND membership.role='staff' AND membership.is_active
      JOIN users reviewer ON reviewer.id=membership.user_id AND reviewer.is_active
      WHERE conversation.school_id=${scope.school_id}::uuid
        AND report.assigned_to=${user.id}::uuid
        AND report.status IN ('open','under_review')
        AND EXISTS (
          SELECT 1 FROM staff_role_bindings binding
          WHERE binding.school_id=conversation.school_id
            AND binding.user_id=${user.id}::uuid
            AND binding.role_active AND binding.status='active'
            AND 'safeguarding.review'=ANY(binding.permissions)
            AND binding.starts_on<=current_date
            AND (binding.ends_on IS NULL OR binding.ends_on>=current_date)
        )
      ORDER BY (report.status='open') DESC,report.updated_at,report.id
    `.execute(this.db);

    return result.rows.map((row) => this.item(row, {
      kind: "student_concern",
      category: "care",
      action_label: "Review concern",
      href: safeguardingReportAttentionHref("teacher", row.id),
    }, row.priority ?? (row.urgent ? "urgent" : "high")));
  }

  private async teacherCanonicalItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    const [base, followups, peopleImports] = await Promise.all([
      this.staffCanonicalBase(user, scope, "teacher"),
      readRequestedRows(scope, "attendance_followup", "attendance", () => sql<StaffActionRow>`
        SELECT followup.id,concat('Attendance follow-up · ',concat_ws(' ',person.first_name,person.last_name))::text AS title,
          followup.question AS detail,
          CASE WHEN followup.due_at<now() THEN 'Overdue' ELSE 'School review needed' END::text AS status_label,
          followup.due_at,followup.attendance_date AS occurs_at,followup.created_at,
          (followup.due_at<now())::boolean AS urgent,concat_ws(' ',person.first_name,person.last_name)::text AS subject_label
        FROM attendance_followups followup
        JOIN students student ON student.id=followup.student_id
        JOIN school_people person ON person.id=student.person_id
        WHERE followup.school_id=${scope.school_id}::uuid AND followup.state<>'resolved'
          AND followup.owner_user_id=${user.id}::uuid
          AND (followup.state='in_review' OR followup.due_at<now())
          AND coordination_actor_authorized(followup.school_id,followup.student_id,${user.id}::uuid,'staff')
        ORDER BY (followup.due_at<now()) DESC,followup.due_at,followup.id
      `.execute(this.db)),
      requestsSource(scope, "people_import_review", "academics") ? this.peopleImportItems(user, scope, "teacher") : [],
    ]);
    return [
      ...base,
      ...followups.rows.map((row) => this.item(row, { kind: "attendance_followup", category: "attendance", action_label: "Review follow-up", href: `/areas/attendance/follow-ups?followup=${encodeURIComponent(row.id)}` })),
      ...peopleImports,
    ];
  }

  private async principalCanonicalItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    // Aggregate phases never hold a permit while calling limited leaf readers.
    // Nested eager Promise.all previously exhausted the Simulation COW pool.
    const base = await this.staffCanonicalBase(user, scope, "principal");
    const [followups, studentLeave, coverage, assessmentsReady, attendanceDeclines, peopleImports] = await Promise.all([
      readRequestedRows(scope, "attendance_followup", "attendance", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT followup.id,concat('Attendance follow-up · ',concat_ws(' ',person.first_name,person.last_name))::text AS title,
          followup.question AS detail,
          CASE WHEN followup.due_at<now() THEN 'Overdue' ELSE 'School review needed' END::text AS status_label,
          followup.due_at,followup.attendance_date AS occurs_at,followup.created_at,
          (followup.due_at<now())::boolean AS urgent,concat_ws(' ',person.first_name,person.last_name)::text AS subject_label
        FROM attendance_followups followup
        JOIN students student ON student.id=followup.student_id AND student.school_id=followup.school_id
        JOIN school_people person ON person.id=student.person_id
        WHERE followup.school_id=${scope.school_id}::uuid AND followup.state<>'resolved'
          AND (followup.state='in_review' OR followup.due_at<now())
        ORDER BY (followup.due_at<now()) DESC,followup.due_at,followup.id
      `.execute(this.db))),
      readRequestedRows(scope, "student_leave_review", "leave", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT request.id,concat_ws(' ',person.first_name,person.last_name)||' · Student leave' AS title,
          concat(to_char(request.starts_on,'DD Mon'),'–',to_char(request.ends_on,'DD Mon'),' · ',request.reason)::text AS detail,
          'School decision needed'::text AS status_label,request.starts_on AS due_at,
          request.guardian_authorized_at AS occurs_at,request.created_at,
          (request.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          concat_ws(' ',person.first_name,person.last_name)::text AS subject_label
        FROM leave_requests request
        JOIN students student ON student.id=request.student_id AND student.school_id=${scope.school_id}::uuid
        JOIN school_people person ON person.id=student.person_id
        WHERE request.status='authorized'
        ORDER BY request.starts_on,request.id
      `.execute(this.db))),
      readRequestedRows(scope, "coverage_gap", "staffing", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT task.id,task.title,
          concat_ws(' · ',concat_ws(' ',person.first_name,person.last_name),to_char(task.duty_date,'DD Mon'),
            NULLIF(task.location,''))::text AS detail,
          CASE task.status WHEN 'declined' THEN 'Cover declined' ELSE 'Cover needed' END::text AS status_label,
          task.duty_date AS due_at,task.updated_at AS occurs_at,task.created_at,
          (task.duty_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          CASE WHEN section.id IS NOT NULL THEN concat('Class ',section.grade,section.section) END::text AS subject_label
        FROM staff_coverage_tasks task
        JOIN staff_profiles profile ON profile.id=task.absent_staff_profile_id
        JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
        LEFT JOIN class_sections section ON section.id=task.class_section_id
        WHERE task.school_id=${scope.school_id}::uuid AND task.status IN ('open','declined')
        ORDER BY task.duty_date,task.id
      `.execute(this.db))),
      readRequestedRows(scope, "assessment_publish", "academics", () => this.projectionReads.run(() => sql<StaffActionRow>`
        SELECT assessment.id,assessment.title,
          concat('Class ',section.grade,section.section,' · ',subject.name)::text AS detail,
          'Ready to publish'::text AS status_label,NULL::timestamptz AS due_at,
          assessment.moderated_at AS occurs_at,assessment.created_at,false AS urgent,
          subject.name AS subject_label,'normal'::text AS priority
        FROM assessments assessment
        JOIN class_sections section ON section.id=assessment.class_section_id AND section.school_id=assessment.school_id
        JOIN subjects subject ON subject.id=assessment.subject_id AND subject.school_id=assessment.school_id
        WHERE assessment.school_id=${scope.school_id}::uuid AND assessment.status='moderated'
        ORDER BY assessment.moderated_at,assessment.id
      `.execute(this.db))),
      requestsCategory(scope, "attendance") ? this.projectionReads.run(() => attendanceDeclineWorkQuery(scope.school_id, scope.timezone).execute(this.db)) : { rows: [] },
      requestsSource(scope, "people_import_review", "academics") ? this.projectionReads.run(() => this.peopleImportItems(user, scope, "principal")) : [],
    ]);
    const operational = await this.principalOperationalItems(scope);
    return [
      ...base,
      ...followups.rows.map((row) => this.item(row, { kind: "attendance_followup", category: "attendance", action_label: "Review follow-up", href: `/areas/attendance/coordination?followup=${encodeURIComponent(row.id)}` })),
      ...studentLeave.rows.map((row) => this.item(row, { kind: "student_leave_review", category: "leave", action_label: "Review student leave", href: `/areas/attendance/leave?request=${encodeURIComponent(row.id)}` })),
      ...coverage.rows.map((row) => this.item(row, { kind: "coverage_gap", category: "staffing", action_label: "Arrange cover", href: `/areas/responsibilities/coverage?coverage=${encodeURIComponent(row.id)}` })),
      ...assessmentsReady.rows.map((row) => this.item(row, { kind: "assessment_publish", category: "academics", action_label: "Publish results", href: assessmentWorkHref("manage", row.id) }, "normal")),
      ...attendanceDeclines.rows.map((row) => this.item(row, { kind: "attendance_decline_review", category: "attendance", action_label: "Review student", href: attendanceDeclineAttentionHref(row.id, iso(row.occurs_at)?.slice(0, 10) ?? "", row.target_id ?? "") }, "normal")),
      ...peopleImports,
      ...operational,
    ];
  }

  private async feeDueWorkspaceItems(user: AuthUser, scope: Scope, relationship: "self" | "dependent"): Promise<RequestInboxItem[]> {
    if (!scope.student_id) return [];
    if (!this.feeArrangements) throw new ServiceUnavailableException("Current fee obligations could not be loaded. Open Fees or try again.");
    const rows = await this.feeArrangements.dueWork(user, scope.school_id, scope.student_id, relationship);
    return rows.map(row => this.item({ ...row, occurs_at: row.created_at, subject_label: scope.student_name, urgent: row.priority === "urgent" },
      { kind: "fee_due", category: "finance", action_label: "View fees",
        href: `/areas/fees/account?${new URLSearchParams({ scope: relationship, student_id: scope.student_id!, invoice: row.id }).toString()}` }, row.priority));
  }

  private async parentItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    const [notices, invoices] = await Promise.all([
      readRequestedRows(scope, "notice_response", "communication", () => sql<StaffActionRow>`
        SELECT notice.id,notice.title,
          CASE notice.response_mode WHEN 'acknowledgement' THEN 'Read and acknowledge.' ELSE 'Choose a response.' END::text AS detail,
          CASE WHEN notice.due_at<now() THEN 'Response deadline passed'
            WHEN notice.response_mode='acknowledgement' THEN 'Acknowledgement needed' ELSE 'Response needed' END::text AS status_label,
          notice.due_at,notice.published_at AS occurs_at,notice.created_at,
          (notice.priority='urgent' OR notice.due_at<now())::boolean AS urgent,
          notice.priority::text AS priority,${scope.student_name}::text AS subject_label
        FROM school_notice_recipients recipient
        JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        JOIN parents parent ON parent.id=recipient.guardian_id
        WHERE parent.user_id=${user.id}::uuid AND recipient.student_id=${scope.student_id}::uuid
          AND notice.status='published' AND notice.response_mode<>'information' AND recipient.responded_at IS NULL
          AND (notice.due_at IS NULL OR notice.due_at>=now())
        ORDER BY notice.due_at,notice.id
      `.execute(this.db)),
      this.feeDueWorkspaceItems(user, scope, "dependent"),
    ]);
    return [
      ...notices.rows.map((row) => this.item(row, { kind: "notice_response", category: "communication", action_label: "Open update", href: `/areas/messages/updates/${encodeURIComponent(row.id)}?scope=dependent&student_id=${encodeURIComponent(scope.student_id ?? "")}` }, row.priority ?? (row.urgent ? "urgent" : "normal"))),
      ...invoices,
    ];
  }

  private async staffLeaveDecisionItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    return this.db.transaction().execute(async (transaction) => {
      const canReview = await this.canReviewStaffLeave(user, scope.school_id, transaction);
      if (!canReview) return [];
      const result = await sql<StaffActionRow>`
        SELECT request.id,concat(person.first_name,' ',person.last_name,' · ',policy.name)::text AS title,
          concat(to_char(request.starts_on,'DD Mon'),'–',to_char(request.ends_on,'DD Mon'),' · ',request.reason)::text AS detail,
          'Leave decision needed'::text AS status_label,request.starts_on AS due_at,
          request.submitted_at AS occurs_at,request.created_at,
          (request.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          profile.designation AS subject_label
        FROM staff_leave_requests request
        JOIN staff_profiles profile ON profile.id=request.staff_profile_id
        JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
        JOIN staff_leave_policies policy ON policy.id=request.policy_id
        WHERE request.school_id=${scope.school_id}::uuid AND request.status='submitted'
        ORDER BY request.starts_on,request.id
      `.execute(transaction);
      return result.rows.map((row) => this.item(row, {
        kind: "staff_leave_review",
        category: "leave",
        action_label: "Review leave",
        href: `/work/staff-leave?school=${encodeURIComponent(scope.school_id)}&request=${encodeURIComponent(row.id)}`,
      }));
    });
  }

  private async teacherItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    const [profile, canReadCommunication, leave] = await Promise.all([
      (requestsSource(scope, "responsibility_offer", "staffing") || requestsSource(scope, "coverage_offer", "staffing"))
        ? this.db.selectFrom("staff_profiles").select("id").where("school_id", "=", scope.school_id).where("user_id", "=", user.id)
          .where("status", "=", "active").executeTakeFirst() : undefined,
      scope.coveredKinds?.has("notice_response") ? Promise.resolve(false) : this.canReadCommunication(user, scope.school_id),
      requestsSource(scope, "staff_leave_review", "leave") ? this.staffLeaveDecisionItems(user, scope) : [],
    ]);
    const [notices, assignments, coverage, trips, swaps, invigilation, assessments] = await Promise.all([
      canReadCommunication ? readRequestedRows(scope, "notice_response", "communication", () => sql<StaffActionRow>`
        SELECT notice.id,notice.title,
          CASE notice.response_mode WHEN 'acknowledgement' THEN 'Read and acknowledge.' ELSE 'Choose a response.' END::text AS detail,
          CASE WHEN notice.due_at<now() THEN 'Response deadline passed'
            WHEN notice.response_mode='acknowledgement' THEN 'Acknowledgement needed' ELSE 'Response needed' END::text AS status_label,
          notice.due_at,notice.published_at AS occurs_at,notice.created_at,
          (notice.priority='urgent' OR notice.due_at<now())::boolean AS urgent,
          notice.priority::text AS priority,NULL::text AS subject_label
        FROM school_notice_recipients recipient
        JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        WHERE recipient.user_id=${user.id}::uuid AND notice.school_id=${scope.school_id}::uuid
          AND recipient.recipient_role IN ('staff','admin')
          AND notice.status='published' AND notice.response_mode<>'information' AND recipient.responded_at IS NULL
          AND (notice.due_at IS NULL OR notice.due_at>=now())
        ORDER BY notice.due_at,notice.id
      `.execute(this.db)) : Promise.resolve({ rows: [] as StaffActionRow[] }),
      profile && requestsSource(scope, "responsibility_offer", "staffing") ? sql<StaffActionRow>`
        SELECT assignment.id,type.name AS title,
          concat_ws(' · ',NULLIF(assignment.scope_label,''),NULLIF(assignment.location,'')) AS detail,
          'Response requested'::text AS status_label,assignment.starts_on AS due_at,
          assignment.created_at AS occurs_at,assignment.created_at,
          (assignment.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          assignment.scope_label AS subject_label
        FROM staff_responsibility_assignments assignment
        JOIN staff_responsibility_types type ON type.id=assignment.responsibility_type_id
        WHERE assignment.school_id=${scope.school_id}::uuid AND assignment.staff_profile_id=${profile.id}::uuid
          AND assignment.status='offered'
        ORDER BY assignment.starts_on,assignment.id
      `.execute(this.db) : Promise.resolve({ rows: [] as StaffActionRow[] }),
      profile && requestsSource(scope, "coverage_offer", "staffing") ? sql<StaffActionRow & { revision: number }>`
        SELECT task.id,task.revision,task.title,
          concat_ws(' · ',to_char(task.duty_date,'DD Mon'),NULLIF(task.location,'')) AS detail,
          'Cover response needed'::text AS status_label,task.duty_date AS due_at,
          task.created_at AS occurs_at,task.created_at,
          (task.duty_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          NULL::text AS subject_label
        FROM staff_coverage_tasks task
        WHERE task.school_id=${scope.school_id}::uuid AND task.replacement_staff_profile_id=${profile.id}::uuid
          AND task.status='offered'
        ORDER BY task.duty_date,task.id
      `.execute(this.db) : Promise.resolve({ rows: [] }),
      readRequestedRows(scope, "transport_assignment", "transport", () => sql<StaffActionRow>`
        SELECT trip.id,route.name AS title,
          concat_ws(' · ',to_char(trip.service_date,'DD Mon'),to_char(trip.scheduled_departure_time,'HH24:MI'),
            CASE trip.direction WHEN 'to_institution' THEN 'To school' ELSE 'From school' END) AS detail,
          'Accept transport duty'::text AS status_label,trip.service_date AS due_at,
          trip.created_at AS occurs_at,trip.created_at,
          (trip.service_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          route.vehicle_label AS subject_label
        FROM transport_trips trip JOIN transport_routes route ON route.id=trip.route_id
        WHERE trip.school_id=${scope.school_id}::uuid AND trip.assigned_collector_user_id=${user.id}::uuid
          AND trip.collector_assignment_status='pending' AND trip.state='planned'
          AND trip.service_date>=((now() AT TIME ZONE ${scope.timezone})::date)
          AND EXISTS(SELECT 1 FROM staff_role_bindings binding
            WHERE binding.school_id=trip.school_id AND binding.user_id=${user.id}::uuid
              AND binding.source_kind='transport_trip' AND binding.scope_id=trip.id
              AND binding.status='active' AND binding.role_active
              AND current_date BETWEEN binding.starts_on AND COALESCE(binding.ends_on,'infinity'::date)
              AND 'departure.collect'=ANY(binding.permissions))
        ORDER BY trip.service_date,trip.scheduled_departure_time,trip.id
      `.execute(this.db)),
      readRequestedRows(scope, "transport_swap", "transport", () => sql<StaffActionRow>`
        SELECT swap.id,'Transport duty change'::text AS title,
          concat(requester.first_name,' ',requester.last_name,': ',swap.reason)::text AS detail,
          'Your response needed'::text AS status_label,requester_trip.service_date AS due_at,
          swap.created_at AS occurs_at,swap.created_at,
          (requester_trip.service_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          route.name AS subject_label
        FROM transport_duty_swap_requests swap
        JOIN users requester ON requester.id=swap.requester_user_id
        JOIN transport_trips requester_trip ON requester_trip.id=swap.requester_trip_id
        JOIN transport_routes route ON route.id=requester_trip.route_id
        WHERE swap.school_id=${scope.school_id}::uuid AND swap.target_user_id=${user.id}::uuid AND swap.status='submitted'
        ORDER BY requester_trip.service_date,swap.id
      `.execute(this.db)),
      readRequestedRows(scope, "assessment_invigilation", "academics", () => sql<StaffActionRow>`
        SELECT assignment.id,assessment.id AS entity_id,assessment.title,
          concat_ws(' · ',concat('Class ',section.grade,section.section),subject.name)::text AS detail,
          'Invigilation response needed'::text AS status_label,sitting.starts_at AS due_at,
          assignment.assigned_at AS occurs_at,assignment.assigned_at AS created_at,
          (sitting.starts_at<=now()+interval '1 day')::boolean AS urgent,
          COALESCE(${invigilationPlaceLabel},subject.name) AS subject_label
        FROM assessment_sitting_invigilators assignment
        JOIN assessment_sittings sitting ON sitting.id=assignment.sitting_id
          AND sitting.school_id=assignment.school_id AND sitting.assessment_id=assignment.assessment_id
        JOIN assessments assessment ON assessment.id=assignment.assessment_id
          AND assessment.school_id=assignment.school_id
        JOIN class_sections section ON section.id=assessment.class_section_id
          AND section.school_id=assessment.school_id
        JOIN subjects subject ON subject.id=assessment.subject_id
          AND subject.school_id=assessment.school_id
        ${invigilationPlaceJoin}
        WHERE assignment.school_id=${scope.school_id}::uuid AND assignment.user_id=${user.id}::uuid
          ${scope.work_campus_id ? sql`AND (campus.id IS NULL OR campus.id=${scope.work_campus_id}::uuid)` : sql``}
          AND assignment.status='offered' AND sitting.state='planning' AND assessment.status='draft'
          AND EXISTS (
            SELECT 1
            FROM school_memberships membership
            JOIN users account ON account.id=membership.user_id AND account.is_active
            WHERE membership.school_id=assignment.school_id
              AND membership.user_id=assignment.user_id
              AND membership.is_active AND membership.role IN ('staff','admin')
          )
        ORDER BY sitting.starts_at,assignment.id
      `.execute(this.db)),
      readRequestedRows(scope, "assessment_work", "academics", () => sql<StaffActionRow>`
        SELECT assessment.id,assessment.title,
          concat('Class ',section.grade,section.section,' · ',subject.name)::text AS detail,
          CASE assignment.role WHEN 'moderator' THEN 'Moderation needed' ELSE 'Marking needed' END::text AS status_label,
          NULL::timestamptz AS due_at,assignment.assigned_at AS occurs_at,assignment.assigned_at AS created_at,
          false AS urgent,subject.name AS subject_label,'normal'::text AS priority
        FROM assessment_staff_assignments assignment
        JOIN assessments assessment ON assessment.id=assignment.assessment_id AND assessment.school_id=assignment.school_id
        JOIN class_sections section ON section.id=assessment.class_section_id
        JOIN subjects subject ON subject.id=assessment.subject_id
        WHERE assignment.school_id=${scope.school_id}::uuid AND assignment.user_id=${user.id}::uuid
          AND ((assignment.role='examiner' AND assessment.status='marking')
            OR (assignment.role='moderator' AND assessment.status='submitted'))
          AND EXISTS(SELECT 1 FROM staff_role_bindings binding
            WHERE binding.school_id=assignment.school_id AND binding.user_id=${user.id}::uuid
              AND binding.source_kind='assessment_assignment' AND binding.scope_id=assessment.id
              AND binding.status='active' AND binding.role_active
              AND current_date BETWEEN binding.starts_on AND COALESCE(binding.ends_on,'infinity'::date)
              AND ((assignment.role='examiner' AND 'assessments.mark'=ANY(binding.permissions))
                OR (assignment.role='moderator' AND 'assessments.moderate'=ANY(binding.permissions))))
        ORDER BY assessment.scheduled_at NULLS LAST,assessment.id
      `.execute(this.db)),
    ]);
    return [
      ...notices.rows.map((row) => this.item(row, { kind: "notice_response", category: "communication", action_label: "Open update", href: `/areas/messages/updates/${encodeURIComponent(row.id)}` }, row.priority ?? (row.urgent ? "urgent" : "normal"))),
      ...assignments.rows.map((row) => this.item(row, { kind: "responsibility_offer", category: "staffing", action_label: "Review assignment", href: `/areas/responsibilities/mine?assignment=${encodeURIComponent(row.id)}` })),
      ...coverage.rows.map((row) => ({
        ...this.item(row, { kind: "coverage_offer", category: "staffing", action_label: "Review cover", href: staffCoverageHref(row.id, row.revision) }),
        source_revision: row.revision,
      })),
      ...trips.rows.map((row) => this.item(row, { kind: "transport_assignment", category: "transport", action_label: "Review journey", href: `/areas/departure/operate/${encodeURIComponent(row.id)}` })),
      ...swaps.rows.map((row) => this.item(row, { kind: "transport_swap", category: "transport", action_label: "Respond", href: `/areas/departure/operate?swap=${encodeURIComponent(row.id)}` })),
      ...invigilation.rows.map((row) => this.item(row, { kind: "assessment_invigilation", category: "academics", action_label: "Review duty", href: assessmentWorkHref("assigned", row.entity_id ?? row.id) })),
      ...assessments.rows.map((row) => this.item(row, { kind: "assessment_work", category: "academics", action_label: "Open assessment", href: assessmentWorkHref("assigned", row.id) })),
      ...leave,
    ];
  }

  private async principalItems(user: AuthUser, scope: Scope): Promise<RequestInboxItem[]> {
    return this.db.transaction().execute(async (transaction) => {
    const canReviewStaffLeave = requestsSource(scope, "staff_leave_review", "leave") && await this.canReviewStaffLeave(user, scope.school_id, transaction);
    const canReviewTransportDutyChange = requestsSource(scope, "transport_swap_approval", "transport") && await this.canReviewTransportDutyChange(user, scope.school_id, transaction);
    const [notices, noticeExceptions, leave, departure, swaps, fees, policies, assessments, continuity, concerns] = await Promise.all([
      readRequestedRows(scope, "notice_response", "communication", () => sql<StaffActionRow>`
        SELECT notice.id,notice.title,
          CASE notice.response_mode WHEN 'acknowledgement' THEN 'Read and acknowledge.' ELSE 'Choose a response.' END::text AS detail,
          CASE WHEN notice.due_at<now() THEN 'Response deadline passed'
            WHEN notice.response_mode='acknowledgement' THEN 'Acknowledgement needed' ELSE 'Response needed' END::text AS status_label,
          notice.due_at,notice.published_at AS occurs_at,notice.created_at,
          (notice.priority='urgent' OR notice.due_at<now())::boolean AS urgent,
          notice.priority::text AS priority,NULL::text AS subject_label
        FROM school_notice_recipients recipient
        JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        WHERE recipient.user_id=${user.id}::uuid AND notice.school_id=${scope.school_id}::uuid
          AND recipient.recipient_role IN ('staff','admin')
          AND notice.status='published' AND notice.response_mode<>'information' AND recipient.responded_at IS NULL
          AND (notice.due_at IS NULL OR notice.due_at>=now())
        ORDER BY notice.due_at,notice.id
      `.execute(transaction)),
      readRequestedRows(scope, "notice_exception", "communication", () => sql<StaffActionRow>`
        SELECT notice.id,notice.title,
          concat_ws(' · ',
            CASE WHEN count(*) FILTER (WHERE latest.status='failed')>0 THEN count(*) FILTER (WHERE latest.status='failed')||' delivery failed' END,
            CASE WHEN notice.due_at<now() THEN count(*) FILTER (WHERE recipient.responded_at IS NULL)||' responses overdue' END)::text AS detail,
          'Follow-up needed'::text AS status_label,notice.due_at,notice.published_at AS occurs_at,notice.created_at,
          true AS urgent,'urgent'::text AS priority,NULL::text AS subject_label
        FROM school_notices notice
        JOIN school_notice_recipients recipient ON recipient.notice_id=notice.id
        LEFT JOIN LATERAL (SELECT attempt.status FROM school_notice_delivery_attempts attempt
          WHERE attempt.recipient_id=recipient.id ORDER BY attempt.created_at DESC,attempt.id DESC LIMIT 1) latest ON true
        WHERE notice.school_id=${scope.school_id}::uuid AND notice.status='published'
        GROUP BY notice.id
        HAVING count(*) FILTER (WHERE latest.status='failed')>0
          OR (notice.response_mode<>'information' AND notice.due_at<now() AND count(*) FILTER (WHERE recipient.responded_at IS NULL)>0)
        ORDER BY notice.due_at NULLS LAST,notice.id
      `.execute(transaction)),
      readRequestedRows(scope, "staff_leave_review", "leave", () => sql<StaffActionRow>`
        SELECT request.id,concat(person.first_name,' ',person.last_name,' · ',policy.name)::text AS title,
          concat(to_char(request.starts_on,'DD Mon'),'–',to_char(request.ends_on,'DD Mon'),' · ',request.reason)::text AS detail,
          'Leave decision needed'::text AS status_label,request.starts_on AS due_at,
          request.submitted_at AS occurs_at,request.created_at,
          (request.starts_on<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          profile.designation AS subject_label
        FROM staff_leave_requests request
        JOIN staff_profiles profile ON profile.id=request.staff_profile_id
        JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
        JOIN staff_leave_policies policy ON policy.id=request.policy_id
        WHERE request.school_id=${scope.school_id}::uuid AND request.status='submitted'
          AND ${canReviewStaffLeave}
        ORDER BY request.starts_on,request.id
      `.execute(transaction)),
      readRequestedRows(scope, "departure_change", "transport", () => sql<StaffActionRow>`
        SELECT request.id,concat(person.first_name,' ',person.last_name)::text AS title,
          concat('Change to ',replace(request.requested_mode,'_',' '),' · ',request.reason)::text AS detail,
          'Departure change to review'::text AS status_label,request.service_date AS due_at,
          request.created_at AS occurs_at,request.created_at,
          (request.service_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          concat('Class ',section.grade,section.section)::text AS subject_label
        FROM departure_change_requests request
        JOIN students student ON student.id=request.student_id
        JOIN school_people person ON person.id=student.person_id
        LEFT JOIN enrollments enrollment ON enrollment.student_id=student.id AND enrollment.is_active
        LEFT JOIN class_sections section ON section.id=enrollment.class_section_id
        WHERE request.school_id=${scope.school_id}::uuid AND request.status='submitted'
        ORDER BY request.service_date,request.id
      `.execute(transaction)),
      readRequestedRows(scope, "transport_swap_approval", "transport", () => sql<StaffActionRow>`
        SELECT swap.id,'Transport duty change'::text AS title,
          concat(requester.first_name,' ',requester.last_name,' ↔ ',target.first_name,' ',target.last_name,' · ',swap.reason)::text AS detail,
          'School decision needed'::text AS status_label,trip.service_date AS due_at,
          swap.created_at AS occurs_at,swap.created_at,
          (trip.service_date<=((now() AT TIME ZONE ${scope.timezone})::date+1))::boolean AS urgent,
          route.name AS subject_label
        FROM transport_duty_swap_requests swap
        JOIN users requester ON requester.id=swap.requester_user_id
        JOIN users target ON target.id=swap.target_user_id
        JOIN transport_trips trip ON trip.id=swap.requester_trip_id
        JOIN transport_routes route ON route.id=trip.route_id
        WHERE swap.school_id=${scope.school_id}::uuid AND swap.status='accepted'
          AND ${canReviewTransportDutyChange}
        ORDER BY trip.service_date,swap.id
      `.execute(transaction)),
      readRequestedRows(scope, "fee_review", "finance", () => sql<StaffActionRow>`
        SELECT request.id,invoice.id AS target_id,concat('Payment review · ',invoice.reference)::text AS title,
          concat(person.first_name,' ',person.last_name)::text AS detail,
          'Finance review needed'::text AS status_label,NULL::timestamptz AS due_at,
          request.created_at AS occurs_at,request.created_at,
          false AS urgent,'normal'::text AS priority,concat('₹',to_char(request.amount_paise/100.0,'FM99,99,99,990.00'))::text AS subject_label
        FROM fee_native_review_requests request
        JOIN fee_effective_invoices invoice ON invoice.id=request.invoice_id AND invoice.school_id=request.school_id
        JOIN students student ON student.id=invoice.student_id
        JOIN school_people person ON person.id=student.person_id
        LEFT JOIN fee_native_review_decisions decision ON decision.review_id=request.id
        WHERE request.school_id=${scope.school_id}::uuid AND request.route_kind='guardian_queue' AND decision.id IS NULL
          AND NOT EXISTS(SELECT 1 FROM fee_native_review_withdrawals w WHERE w.school_id=request.school_id AND w.review_id=request.id)
        ORDER BY request.created_at,request.id
      `.execute(transaction)),
      readRequestedRows(scope, "policy_review", "governance", () => sql<StaffActionRow>`
        SELECT version.id,family.id AS target_id,version.title,version.summary AS detail,
          CASE WHEN ${policyFamilyApplicability} THEN 'Policy review needed'
            ELSE 'Regulatory profile no longer matches' END::text AS status_label,version.review_due_on AS due_at,
          version.submitted_at AS occurs_at,version.created_at,
          (version.review_due_on IS NOT NULL AND version.review_due_on<=current_date)::boolean AS urgent,
          family.category::text AS subject_label
        FROM institution_policy_versions version
        JOIN institution_policy_families family ON family.id=version.family_id AND family.school_id=version.school_id
        JOIN institution_regulatory_profiles profile ON profile.school_id=version.school_id
        WHERE version.school_id=${scope.school_id}::uuid AND version.status='in_review'
        ORDER BY version.submitted_at,version.id
      `.execute(transaction)),
      readRequestedRows(scope, "assessment_moderation", "academics", () => sql<StaffActionRow>`
        SELECT assessment.id,assessment.title,
          concat('Class ',section.grade,section.section,' · ',subject.name)::text AS detail,
          'Moderation needed'::text AS status_label,NULL::timestamptz AS due_at,
          assessment.submitted_at AS occurs_at,assessment.created_at,
          false AS urgent,subject.name AS subject_label,'normal'::text AS priority
        FROM assessments assessment
        JOIN class_sections section ON section.id=assessment.class_section_id
        JOIN subjects subject ON subject.id=assessment.subject_id
        WHERE assessment.school_id=${scope.school_id}::uuid AND assessment.status='submitted'
        ORDER BY assessment.scheduled_at NULLS LAST,assessment.id
      `.execute(transaction)),
      readRequestedRows(scope, "attendance_reconciliation", "attendance", () => sql<StaffActionRow>`
        SELECT review.id,'Attendance entry needs review'::text AS title,review.reason AS detail,
          'Reconciliation needed'::text AS status_label,batch.date AS due_at,
          review.opened_at AS occurs_at,review.opened_at AS created_at,true AS urgent,
          concat('Class ',section.grade,section.section)::text AS subject_label
        FROM attendance_reconciliation_cases review
        JOIN attendance_capture_batches batch ON batch.id=review.batch_id
        JOIN class_sections section ON section.id=batch.class_section_id
        WHERE review.school_id=${scope.school_id}::uuid AND review.state='open'
        ORDER BY review.opened_at,review.id
      `.execute(transaction)),
      readRequestedRows(scope, "student_concern", "care", () => sql<StaffActionRow>`
        SELECT report.id,'Student concern report'::text AS title,report.reason AS detail,
          CASE report.status WHEN 'open' THEN 'Review needed' ELSE 'Follow-up needed' END::text AS status_label,
          NULL::date AS due_at,report.created_at AS occurs_at,report.created_at,
          (report.status='open')::boolean AS urgent,NULL::text AS subject_label
        FROM chat_message_reports report
        JOIN chat_messages message ON message.id=report.message_id
        JOIN chat_conversations conversation ON conversation.id=message.conversation_id
        WHERE conversation.school_id=${scope.school_id}::uuid AND report.status IN ('open','under_review')
        ORDER BY (report.status='open') DESC,report.created_at,report.id
      `.execute(transaction)),
    ]);
    return [
      ...notices.rows.map((row) => this.item(row, { kind: "notice_response", category: "communication", action_label: "Open update", href: `/areas/messages/updates/${encodeURIComponent(row.id)}` }, row.priority ?? (row.urgent ? "urgent" : "normal"))),
      ...noticeExceptions.rows.map((row) => this.item(row, { kind: "notice_exception", category: "communication", action_label: "Review notice", href: principalNoticeAttentionHref(row.id) }, "urgent")),
      ...leave.rows.map((row) => this.item(row, { kind: "staff_leave_review", category: "leave", action_label: "Review leave", href: `/work/staff-leave?school=${encodeURIComponent(scope.school_id)}&request=${encodeURIComponent(row.id)}` })),
      ...departure.rows.map((row) => this.item(row, { kind: "departure_change", category: "transport", action_label: "Review change", href: `/areas/departure/manage?section=requests&request=${encodeURIComponent(row.id)}` })),
      ...swaps.rows.map((row) => this.item(row, { kind: "transport_swap_approval", category: "transport", action_label: "Review duty change", href: `/areas/departure/manage?section=roster&swap=${encodeURIComponent(row.id)}` })),
      ...fees.rows.map((row) => this.item(row, { kind: "fee_review", category: "finance", action_label: "Review payment", href: `/areas/fees/ledger?view=review&review=${encodeURIComponent(row.id)}` }, "normal")),
      ...policies.rows.map((row) => this.item(row, { kind: "policy_review", category: "governance", action_label: "Review policy", href: `/more/governance?section=register&policy=${encodeURIComponent(row.target_id ?? row.id)}` })),
      ...assessments.rows.map((row) => this.item(row, { kind: "assessment_moderation", category: "academics", action_label: "Review assessment", href: assessmentWorkHref("manage", row.id) })),
      ...continuity.rows.map((row) => this.item(row, { kind: "attendance_reconciliation", category: "attendance", action_label: "Review entry", href: `/areas/attendance/coordination?review_case=${encodeURIComponent(row.id)}` }, "urgent")),
      ...concerns.rows.map((row) => this.item(row, { kind: "student_concern", category: "care", action_label: "Review concern", href: safeguardingReportAttentionHref("principal", row.id) })),
    ];
    });
  }
}
