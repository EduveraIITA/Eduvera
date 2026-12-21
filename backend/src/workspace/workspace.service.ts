import { WorkspaceProjectionUnavailable } from "../campus-model-core/workspace-projection-unavailable.js";
import type { WorkspaceCommunityProjectionInput } from "../campus-model-core/workspace-community-projection.js";
import type { WorkspaceWorkSourcePresence } from "../campus-model-core/workspace-operational-discovery.js";
import { runWorkspaceReadAuthority } from "../campus-model-core/workspace-read-authority.js";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import { staffCoverageHref } from "../staff-operations/staff-coverage-link.js";
import { CAMPUS_INSIGHTS_VIEW, isCampusRulePermission } from "../roles/campus-policy-access.js";
import { DepartureCoordinationService } from "../departure-coordination/departure-coordination.service.js";
import { BadRequestException, ForbiddenException, Inject, Injectable, Optional, UnprocessableEntityException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { config } from "../config.js";
import type { ExecutionEnvironment } from "../campus-model-core/execution-environment.contracts.js";
import { EXECUTION_CLOCK_PORT, type ExecutionClockPort } from "../campus-model-core/execution-clock.port.js";
import {
  TEMPORAL_CONTEXT_PORT,
  type CampusOperatingDayOccurrence,
  type TemporalContextPort,
} from "../campus-model-core/temporal-context.port.js";
import type { ExecutionEnvironmentView } from "../auth/session-execution-environment.js";
import type { AuthUser } from "../common/request.js";
import { RequestsService, type InvigilationOfferPlace, type WorkspaceRequestContext } from "../requests/requests.service.js";
import type { RequestInboxItem } from "../requests/requests.types.js";
import {
  allWorkspaceAreaDefinitions,
  relationshipAreaKeys,
  uniqueWorkspaceScopes,
  workspaceAreaForCapability,
} from "./workspace-area.catalogue.js";
import {
  effectiveScheduleSchema,
  type EffectiveSchedule,
  type LegacyAcademicOccurrence,
  type OwnedMessageProjection,
  type RelationshipAreaProjection,
  type ResponsibilityAssignmentProjection,
  type WorkspaceArea,
  type WorkspaceDomainContribution,
  type WorkspaceContributionContext,
  type WorkspaceMoreGroup,
  type WorkspaceRecord,
  type WorkspaceRepositorySnapshot,
  type WorkspaceScope,
  type WorkspaceSetupLink,
  type WorkspaceWorkRecord,
} from "./workspace.contracts.js";
import { WorkspaceRepository } from "./workspace.repository.js";
import { ActivityWorkspaceProjection } from "./activity-workspace.projection.js";
import { StaffLeaveWorkProjection, type StaffLeaveDiscovery, type StaffLeaveWaitingRecord } from "../staff-operations/staff-leave-work.projection.js";
import { LearningAssignmentsService } from "../learning/learning-assignments.service.js";
import { FinanceArrangementsReadService } from "../operations/finance-arrangements.read.js";
import { NativeFeeReviewsService } from "../operations/native-fee-reviews.service.js";
import { accommodationWork, assignmentWork, diningWork, facilitiesVerifiedWork, facilitiesWork, financeArrangementWork, hasNativeWorkflowProjection, nativeFeeReviewWork, resourceLoanWork, visitQuestionWork } from "./workflow-work.projection.js";
import { ResourceLoansService } from "../resource-loans/resource-loans.service.js";
import { GateService } from "../gate/gate.service.js";
import { visitorApprovalWork } from "./gate-approval-work.projection.js";
import { FacilitiesService } from "../facilities/facilities.service.js";
import { AccommodationService } from "../facilities/accommodation/accommodation.service.js";
import { DiningService } from "../dining/dining.service.js";
import { diningTodayRecords } from "./dining-workspace.projection.js";
import { applyWorkDeadline, nextKnownWorkspaceTransition, recentWorkspaceOutcomes, todayPriorityIds, workspaceAgenda, workspaceHorizon } from "./personal-workspace.projection.js";
import { AcademicWorkspaceContribution } from "./academic-workspace.contribution.js";
import { OperationsWorkspaceContribution } from "./operations-workspace.contribution.js";
import { CommunityWorkspaceContribution } from "./community-workspace.contribution.js";
import { FeeAuthorityService } from "../governance/fee-authority.service.js";
import { WorkspaceProjectionReads } from "./workspace-projection-reads.js";
import { VisitSharingService } from "../gate/visit-sharing.service.js";
import { RestrictedCareService, type RestrictedCareDiscovery } from "../restricted-care/restricted-care.service.js";
import { LearningElectiveChangeService, type ElectiveFinanceWorkCandidate, type ElectiveFinanceWorkSource } from "../learning/learning-elective-change.service.js";
import { institutionLocalDate } from "../institution-activation/progressive-setup.contracts.js";
import { AssessmentsService } from "../assessments/assessments.service.js";
import { electiveFinanceHref } from "../learning/learning-elective-model.service.js";

interface AreaAccumulator {
  definition: ReturnType<typeof allWorkspaceAreaDefinitions>[number];
  capabilities: Set<string>;
  scopes: WorkspaceScope[];
  attention: number;
  surfaces: Map<string, SurfaceAccumulator>;
}

interface SurfaceAccumulator {
  key: string;
  label: string;
  description: string;
  href: string;
  capabilities: Set<string>;
  scopes: WorkspaceScope[];
}

interface AssignmentDiscovery {
  can_setup: boolean;
  academic_person_id?: string | null;
  contexts: Array<{ kind: "class" | "offering" | "person"; id: string; label: string; href: string;
    can_manage: boolean; can_publish?: boolean; can_review?: boolean }>;
}
interface FinanceDiscovery {
  can_record_charge: boolean;
  accounts: Array<{ person_id: string; label: string; href: string }>;
}
interface ResourcesDiscovery { can_manage: boolean; can_issue: boolean; borrower: boolean; has_loans: boolean }
interface FacilitiesDiscovery { can_manage: boolean; can_report: boolean; has_repairs: boolean }
interface AccommodationDiscovery { can_manage: boolean; can_offer: boolean; has_stays: boolean }
interface DiningDiscovery { can_manage: boolean; has_services: boolean; has_published_sessions: boolean }
interface VisitsDiscovery { can_manage: boolean; has_shared: boolean; has_questions: boolean; has_registered?: boolean }

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function query(path: string, values: Readonly<Record<string, string | number | null>>): string {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== null) parameters.set(key, String(value));
  const suffix = parameters.toString();
  return suffix ? `${path}?${suffix}` : path;
}

function isConfiguredCoverageOffer(message: Pick<OwnedMessageProjection, "reaction_kind"> & Partial<Pick<OwnedMessageProjection, "source_domain">>): boolean {
  return message.reaction_kind === "staff_coverage_offer" && message.source_domain === "staff_coverage";
}

function coverageResponseRevision(message: Pick<OwnedMessageProjection, "reaction_kind" | "payload"> & Partial<Pick<OwnedMessageProjection, "source_domain">>): number | null {
  const payload = object(message.payload);
  const sourceRevision = integer(payload.source_revision);
  // Older configured offers also advanced the opened task by one revision.
  return isConfiguredCoverageOffer(message) && sourceRevision !== null
    ? integer(payload.offered_task_revision) ?? sourceRevision + 1
    : sourceRevision;
}

const coverageWorkSource = (id: string, revision: number | null) => ({
  domain: "staff_coverage", kind: "staff_coverage_task", id, action: "respond", revision,
});

export function workHref(message: Pick<OwnedMessageProjection, "reaction_kind" | "payload" | "id"> & Partial<Pick<OwnedMessageProjection, "source_domain">>, electiveSource?: ElectiveFinanceWorkSource): string {
  const payload = object(message.payload);
  const kind = message.reaction_kind;
  if (kind === "elective_finance_review") {
    return message.source_domain === "learning_elective" && electiveSource?.message_id === message.id
      && electiveSource.change_id === text(payload.elective_change_id) && electiveSource.source_revision === integer(payload.revision)
      ? electiveFinanceHref(electiveSource.change_id) : query("/work", { item: message.id, unavailable: "source" });
  }
  if (kind === "staff_leave_decision_review") {
    const request = text(payload.request_id);
    return request ? query("/work/staff-leave", { request }) : query("/work", { item: message.id, unavailable: "source" });
  }
  if (kind.includes("coverage") && kind.includes("offer")) {
    const coverage = text(payload.coverage_task_id);
    return coverage
      ? staffCoverageHref(coverage, coverageResponseRevision(message))
      : query("/work", { item: message.id, unavailable: "source" });
  }
  if (kind === "attendance_completion_task") {
    const date = text(payload.date);
    const session = text(payload.session_id);
    const classSection = text(payload.class_section_id);
    return date && (session || classSection)
      ? query("/areas/attendance/registers", { date, session_id: session, class_section_id: session ? null : classSection })
      : query("/work", { item: message.id, unavailable: "source" });
  }
  if (kind === "assessment_invigilation_offer") {
    const assessment = text(payload.assessment_id);
    return assessment
      ? query("/areas/assessments/assigned", { assessment, focus: "invigilation" })
      : query("/work", { item: message.id, unavailable: "source" });
  }
  if (kind === "transport_duty_offer" || kind === "transport_duty_decision_review") {
    const trip = text(payload.requester_trip_id) ?? text(payload.trip_id);
    const swap = text(payload.duty_change_id);
    const revision = integer(payload.source_revision);
    return trip
      ? query(`/areas/departure/operate/${encodeURIComponent(trip)}`, { swap, swap_revision: revision })
      : query("/work", { item: message.id, unavailable: "source" });
  }
  return query("/work", { item: message.id, unavailable: "route" });
}

function relativeDue(target: string, at: Date): string {
  const milliseconds = new Date(target).getTime() - at.getTime();
  const minutes = Math.max(1, Math.round(Math.abs(milliseconds) / 60_000));
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const duration = days > 0 ? `${days}d${hours % 24 ? ` ${hours % 24}h` : ''}`
    : hours > 0 ? `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : `${minutes} min`;
  return milliseconds < 0 ? `${duration} overdue` : `Due in ${duration}`;
}

function work(message: OwnedMessageProjection, at: Date, timeZone: string, electiveSource?: ElectiveFinanceWorkSource,
  invigilation?: InvigilationOfferPlace): WorkspaceWorkRecord {
  const deadline = message.response_due_at ?? message.expires_at;
  const remaining = deadline ? new Date(deadline).getTime() - at.getTime() : Number.POSITIVE_INFINITY;
  const urgency = deadline && remaining <= 0
    ? (message.expires_at && new Date(message.expires_at).getTime() <= at.getTime() ? "critical" : "overdue")
    : remaining <= 2 * 60 * 60 * 1000 ? "due_soon" : "normal";
  const href = invigilation
    ? query("/areas/assessments/assigned", { assessment: invigilation.assessment_id, focus: "invigilation" })
    : workHref(message, electiveSource);
  const routeUnavailable = href.includes("unavailable=");
  const coverageId = isConfiguredCoverageOffer(message) ? text(object(message.payload).coverage_task_id) : null;
  const coverageOverdue = coverageId && message.response_due_at && new Date(message.response_due_at).getTime() < at.getTime();
  return {
    id: message.id,
    kind: message.message_kind,
    urgency,
    title: invigilation?.title ?? message.subject,
    ...(!invigilation ? { detail: routeUnavailable
      ? `${message.summary} The linked action is unavailable.`
      : message.summary } : {}),
    ...(invigilation?.location_label ? { subject_label: invigilation.location_label } : {}),
    ...(invigilation ? {
      source: invigilationWorkSource(invigilation.assignment_id, invigilation.revision),
      core_trace: { message_ids: [message.id] },
    } : {}),
    status_label: routeUnavailable ? "Source unavailable" : coverageOverdue ? "Response deadline passed" : message.state === "acknowledged" ? "Seen · response needed" : "Response needed",
    ...(deadline ? { due_label: relativeDue(deadline, at), time_label: relativeDue(deadline, at) } : {}),
    href,
    ...(routeUnavailable ? { direction: "waiting" as const, state: "route_unavailable" as const } : {}),
    action_label: routeUnavailable || coverageOverdue ? "View status" : electiveSource ? "Review financial impact" : message.message_kind === "offer" ? "Review offer" : message.message_kind === "request" ? "Review request" : "Open task",
    source_label: electiveSource ? "Course change" : message.source_domain.replaceAll("_", " "),
    due_at: deadline,
    created_at: message.queued_at,
    ...(coverageId ? {
      source: coverageWorkSource(coverageId, coverageResponseRevision(message)),
      core_trace: { message_ids: [message.id] },
    } : {}),
    ...(message.reaction_kind === "staff_leave_decision_review" && text(object(message.payload).request_id) ? {
      source: { domain: "staff_operations", kind: "staff_leave_request", id: text(object(message.payload).request_id)!, action: "decide", revision: integer(object(message.payload).source_revision) },
      core_trace: { message_ids: [message.id] },
    } : {}),
    ...(!routeUnavailable && electiveSource ? {
      source: { domain: "learning_elective", kind: "elective_change", id: electiveSource.change_id, action: "finance.classify", revision: electiveSource.revision },
      core_trace: { message_ids: [message.id] },
    } : {}),
    source_at: new Intl.DateTimeFormat("en", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(message.queued_at)),
    tone: urgency === "critical" || urgency === "overdue" ? "critical" : routeUnavailable || urgency === "due_soon" ? "attention" : "neutral",
  };
}

const offerKinds = new Set([
  "responsibility_offer",
  "coverage_offer",
  "transport_assignment",
  "assessment_invigilation",
]);

const requestKinds = new Set([
  "attendance_followup",
  "departure_change",
  "event_consent",
  "event_rsvp",
  "leave_signature",
  "notice_response",
  "policy_acknowledgement",
  "staff_leave_review",
  "student_leave_review",
  "teacher_feedback",
  "transport_swap",
  "transport_swap_approval",
]);

const invigilationWorkSource = (id: string, revision: number | null) => ({
  domain: "assessments", kind: "assessment_sitting_invigilator", id, action: "respond", revision,
});

function requestWork(item: RequestInboxItem, at: Date, timeZone: string): WorkspaceWorkRecord {
  // A leave start date is not a reviewer SLA. The Core message, when present,
  // retains the configured response deadline and wins the same-source merge.
  const deadline = item.kind === "staff_leave_review" ? null : item.due_at;
  const remaining = deadline ? Date.parse(deadline) - at.getTime() : Number.POSITIVE_INFINITY;
  const urgency = remaining <= 0
    ? "overdue"
    : item.priority === "urgent"
      ? "critical"
      : item.priority === "high" || remaining <= 2 * 60 * 60 * 1000
        ? "due_soon"
        : "normal";
  const kind = offerKinds.has(item.kind) ? "offer" : requestKinds.has(item.kind) ? "request" : "task";
  const sourceAt = item.occurs_at ?? item.created_at;
  return {
    id: `domain:${item.id}`,
    kind,
    urgency,
    title: item.title,
    detail: item.detail,
    ...(item.subject_label ? { subject_label: item.subject_label } : {}),
    status_label: item.status_label,
    ...(deadline ? { due_label: relativeDue(deadline, at), time_label: relativeDue(deadline, at) } : {}),
    href: item.href,
    action_label: item.action_label,
    source_label: item.kind === "restricted_care_case" ? "Student care" : item.category.replaceAll("_", " "),
    due_at: deadline,
    created_at: item.created_at,
    occurs_at: item.occurs_at,
    ...(item.kind === "coverage_offer" ? { source: coverageWorkSource(item.source_id, item.source_revision ?? null) } : {}),
    ...(item.kind === "staff_leave_review" ? {
      source: { domain: "staff_operations", kind: "staff_leave_request", id: item.source_id, action: "decide", revision: null },
    } : {}),
    ...(item.kind === "restricted_care_case" ? {
      direction: "needs_me",
      state: "action_required",
      source: { domain: "restricted_care", kind: "restricted_care_case", id: item.source_id, action: "review", revision: item.source_revision ?? null },
    } : {}),
    ...(item.kind === "policy_acknowledgement" ? {
      direction: "needs_me",
      state: "action_required",
      source: { domain: "governance", kind: "policy_version", id: item.source_id, action: "acknowledge", revision: item.source_revision ?? null },
    } : {}),
    ...(item.kind === "assessment_invigilation" ? { source: invigilationWorkSource(item.source_id, null) } : {}),
    ...(sourceAt && !Number.isNaN(Date.parse(sourceAt)) ? {
      source_at: new Intl.DateTimeFormat("en", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(sourceAt)),
    } : {}),
    tone: urgency === "critical" || urgency === "overdue" ? "critical" : urgency === "due_soon" ? "attention" : "neutral",
  };
}

export function mergeWorkItems(
  messages: readonly WorkspaceWorkRecord[],
  domain: readonly WorkspaceWorkRecord[],
  namespace = "current",
): WorkspaceWorkRecord[] {
  const seen = new Set<string>();
  const result: WorkspaceWorkRecord[] = [];
  // Typed Model Core messages win an exact collision because they retain the
  // coordination trace. Domain queues fill the still-unmigrated capability
  // gaps without replacing those protocol records.
  for (const item of [...messages, ...domain]) {
    const key = item.source ? JSON.stringify([namespace, item.source.domain, item.source.kind, item.source.id, item.source.action]) : `item:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  const rank = { critical: 0, overdue: 1, due_soon: 2, normal: 3 } as const;
  const deadline = (item: WorkspaceWorkRecord) => item.due_at && Number.isFinite(Date.parse(item.due_at)) ? Date.parse(item.due_at) : Number.POSITIVE_INFINITY;
  return result.sort((left, right) => rank[left.urgency] - rank[right.urgency]
    || deadline(left) - deadline(right) || left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
}

function waitingWork(item: StaffLeaveWaitingRecord, timeZone: string): WorkspaceWorkRecord {
  const status = item.state === "needs_reassignment" ? "Review route changed — needs reassignment"
    : item.state === "route_unavailable" ? "Review route unavailable" : `Waiting for ${item.reviewer?.label ?? "review"}`;
  return { id: `staff-leave-waiting:${item.id}`, kind: "request", direction: "waiting", state: item.state, urgency: "normal",
    title: item.policy_label, detail: `${item.starts_on}${item.ends_on !== item.starts_on ? ` – ${item.ends_on}` : ""} · Leave requested`,
    status_label: status, href: query("/areas/responsibilities/leave", { request: item.id, request_revision: item.revision }), action_label: "View request",
    source_label: "Staff leave", source: { domain: "staff_operations", kind: "staff_leave_request", id: item.id, action: "await_decision", revision: item.revision },
    ...(item.reviewer ? { owner: item.reviewer } : {}), ...(item.message_id ? { core_trace: { message_ids: [item.message_id] } } : {}),
    due_at: item.response_due_at, created_at: item.created_at, occurs_at: `${item.starts_on}T12:00:00.000Z`,
    ...(item.response_due_at ? { due_label: `Response due ${new Intl.DateTimeFormat("en", { timeZone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(item.response_due_at))}` } : {}),
    tone: item.state === "waiting_for_review" ? "neutral" : "attention" };
}

function scheduleLocalParts(at: Date, timeZone: string): { weekday: number; time: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekdays: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return { weekday: weekdays[values.weekday ?? ""] ?? 1, time: `${values.hour}:${values.minute}` };
}

function currentWindow(schedule: EffectiveSchedule, at: Date) {
  const local = scheduleLocalParts(at, schedule.time_zone);
  return schedule.weekly_windows.find((window) => window.days.includes(local.weekday)
    && window.starts_at <= local.time && window.ends_at > local.time) ?? null;
}

function nextWindow(schedule: EffectiveSchedule, at: Date) {
  const local = scheduleLocalParts(at, schedule.time_zone);
  let best: { distance: number; day: number; starts_at: string; ends_at: string } | null = null;
  for (const window of schedule.weekly_windows) {
    for (const day of window.days) {
      let distance = (day - local.weekday + 7) % 7;
      if (distance === 0 && window.starts_at <= local.time) distance = 7;
      if (!best || distance < best.distance || (distance === best.distance && window.starts_at < best.starts_at)) {
        best = { distance, day, starts_at: window.starts_at, ends_at: window.ends_at };
      }
    }
  }
  return best;
}

function dutyRecord(
  assignment: ResponsibilityAssignmentProjection,
  status: "Now" | "Next",
  timeLabel: string,
): WorkspaceRecord | null {
  const area = workspaceAreaForCapability(assignment.action_key) ?? workspaceAreaForCapability(assignment.capability_key);
  if (!area) return null;
  return {
    id: `responsibility:${assignment.id}:${status.toLowerCase()}`,
    title: assignment.scope.label ?? area.label,
    detail: `${area.label} · ${assignment.action_key.replaceAll(".", " ")}`,
    status_label: status,
    time_label: timeLabel,
    href: area.href,
    action_label: `Open ${area.label}`,
    source_label: "Effective responsibility",
    tone: status === "Now" ? "info" : "neutral",
  };
}

function scheduledResponsibilities(assignments: readonly ResponsibilityAssignmentProjection[], at: Date) {
  const now: WorkspaceRecord[] = [];
  const next: WorkspaceRecord[] = [];
  for (const assignment of assignments) {
    const parsed = effectiveScheduleSchema.safeParse(assignment.effective_schedule);
    if (!parsed.success) continue;
    const current = currentWindow(parsed.data, at);
    if (current) {
      const item = dutyRecord(assignment, "Now", `${current.starts_at}–${current.ends_at}`);
      if (item) now.push(item);
      continue;
    }
    const upcoming = nextWindow(parsed.data, at);
    if (upcoming) {
      const day = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][upcoming.day];
      const item = dutyRecord(assignment, "Next", `${day} · ${upcoming.starts_at}`);
      if (item) next.push(item);
    }
  }
  return { now, next };
}

function occurrenceTime(value: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function assignmentCoversClass(
  assignment: ResponsibilityAssignmentProjection,
  schoolId: string,
  classSectionId: string,
) {
  return (assignment.scope.kind === "institution" && assignment.scope.id === schoolId)
    || (assignment.scope.kind === "class" && assignment.scope.id === classSectionId);
}

function operatingDayRecords(
  snapshot: WorkspaceRepositorySnapshot,
  occurrences: readonly (CampusOperatingDayOccurrence | LegacyAcademicOccurrence)[],
  at: Date,
) {
  const representedAssignments = new Set<string>();
  const candidates: { record: WorkspaceRecord; starts: number; ends: number }[] = [];

  for (const occurrence of occurrences) {
    const starts = new Date(occurrence.starts_at).getTime();
    const ends = new Date(occurrence.ends_at).getTime();
    if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends <= starts) continue;
    const timeZone = occurrence.time_zone ?? snapshot.institution.timezone;
    const timeLabel = `${occurrenceTime(occurrence.starts_at, timeZone)}–${occurrenceTime(occurrence.ends_at, timeZone)}`;
    const localDate = occurrence.occurrence_date;
    const legacy = "legacy_period_id" in occurrence ? occurrence : null;
    const owned = legacy ? legacy.viewer_teaches : Boolean(snapshot.acting_agent_id
      && occurrence.responsible_agent_id === snapshot.acting_agent_id);
    if (owned) {
      const recordAssignment = snapshot.assignments.find((assignment) => assignment.action_key === "attendance.record"
        && assignmentCoversClass(assignment, snapshot.institution.id, occurrence.class_domain_id));
      const teachingAssignment = snapshot.assignments.find((assignment) => assignment.action_key === "learning.sessions.manage"
        && assignmentCoversClass(assignment, snapshot.institution.id, occurrence.class_domain_id));
      for (const assignment of snapshot.assignments) {
        const area = workspaceAreaForCapability(assignment.action_key) ?? workspaceAreaForCapability(assignment.capability_key);
        if ((area?.key === "attendance" || area?.key === "timetable")
          && assignmentCoversClass(assignment, snapshot.institution.id, occurrence.class_domain_id)) {
          representedAssignments.add(assignment.id);
        }
      }
      candidates.push({
        starts,
        ends,
        record: {
          id: `schedule:owned:${occurrence.occurrence_id}`,
          title: occurrence.subject_label
            ? `${occurrence.subject_label} · ${occurrence.class_label}`
            : occurrence.title,
          detail: [occurrence.space_label, occurrence.slot_type === "activity" ? "Activity" : null]
            .filter(Boolean).join(" · ") || occurrence.class_label,
          status_label: starts <= at.getTime() && ends > at.getTime() ? "Now" : "Next",
          time_label: timeLabel,
          starts_at: new Date(occurrence.starts_at).toISOString(),
          ends_at: new Date(occurrence.ends_at).toISOString(),
          local_date: localDate,
          time_zone: timeZone,
          href: teachingAssignment
            ? query("/areas/timetable/session", { date: localDate, class_section_id: occurrence.class_domain_id, period_number: String(occurrence.period_number) })
            : recordAssignment
            ? query("/areas/attendance/registers", { date: localDate, class_section_id: occurrence.class_domain_id })
            : query("/areas/timetable/schedule", { date: localDate, class_section_id: occurrence.class_domain_id, source: legacy ? "academic" : null }),
          action_label: teachingAssignment ? "Open session" : recordAssignment ? "Open register" : "Open timetable",
          source_label: occurrence.source_domain === "day_plan" ? "Published day plan" : "Published timetable",
          tone: starts <= at.getTime() && ends > at.getTime() ? "info" : "neutral",
        },
      });
    }

    for (const relationship of snapshot.relationships) {
      if (!relationship.class_section_id || relationship.class_section_id !== occurrence.class_domain_id) continue;
      const subject = relationship.relationship === "self" ? "My" : relationship.student_label;
      candidates.push({
        starts,
        ends,
        record: {
          id: `schedule:${relationship.relationship}:${relationship.student_id}:${occurrence.occurrence_id}`,
          title: occurrence.subject_label ?? occurrence.title,
          detail: [subject, occurrence.class_label, occurrence.space_label, occurrence.responsible_agent_label]
            .filter(Boolean).join(" · "),
          status_label: starts <= at.getTime() && ends > at.getTime() ? "Now" : "Next",
          time_label: timeLabel,
          starts_at: new Date(occurrence.starts_at).toISOString(),
          ends_at: new Date(occurrence.ends_at).toISOString(),
          local_date: localDate,
          time_zone: timeZone,
          href: query("/areas/timetable/schedule", {
            scope: relationship.relationship,
            student_id: relationship.student_id,
            date: localDate,
            period_id: legacy?.legacy_period_id ?? null,
          }),
          action_label: "Open timetable",
          source_label: occurrence.source_domain === "day_plan" ? "Published day plan" : "Published timetable",
          tone: starts <= at.getTime() && ends > at.getTime() ? "info" : "neutral",
        },
      });
    }
  }

  const now = candidates.filter((candidate) => candidate.starts <= at.getTime() && candidate.ends > at.getTime())
    .sort((left, right) => left.starts - right.starts || left.record.title.localeCompare(right.record.title))
    .map((candidate) => candidate.record);
  const upcoming = candidates.filter((candidate) => candidate.starts > at.getTime())
    .sort((left, right) => left.starts - right.starts || left.record.title.localeCompare(right.record.title));
  const next = upcoming.map((candidate) => candidate.record);
  return { now, next, representedAssignments };
}

function relationshipScope(item: RelationshipAreaProjection): WorkspaceScope[] {
  return [
    { kind: item.relationship, id: item.student_id, label: item.student_label },
    ...(item.class_section_id ? [{
      kind: "class" as const,
      id: item.class_section_id,
      ...(item.class_label ? { label: item.class_label } : {}),
    }] : []),
  ];
}

interface WorkspaceAreaDiscovery {
  readonly hasExistingFinanceAuthority: boolean;
  readonly assignmentDiscovery: AssignmentDiscovery;
  readonly financeDiscovery: FinanceDiscovery;
  readonly resourcesDiscovery: ResourcesDiscovery;
  readonly facilitiesDiscovery: FacilitiesDiscovery;
  readonly accommodationDiscovery: AccommodationDiscovery;
  readonly diningDiscovery: DiningDiscovery;
  readonly staffDiscovery: StaffLeaveDiscovery;
  readonly visitsDiscovery: VisitsDiscovery;
  readonly departureDiscovery: { can_manage: boolean };
  readonly careDiscovery: RestrictedCareDiscovery;
  readonly assessmentDiscovery: { has_assigned: boolean; can_plan_class_test: boolean; can_plan_course: boolean };
}

function areas(snapshot: WorkspaceRepositorySnapshot, workItems: readonly WorkspaceWorkRecord[], {
  hasExistingFinanceAuthority, assignmentDiscovery, financeDiscovery, resourcesDiscovery, facilitiesDiscovery, accommodationDiscovery,
  diningDiscovery, staffDiscovery, visitsDiscovery, careDiscovery, assessmentDiscovery, departureDiscovery,
}: WorkspaceAreaDiscovery, ownedSurfaces: NonNullable<WorkspaceDomainContribution["surfaces"]> = []): WorkspaceArea[] {
  const definitions = allWorkspaceAreaDefinitions();
  const accumulators = new Map<string, AreaAccumulator>();
  const surfaceContributions = (
    key: string,
    capability: string,
    relationship: RelationshipAreaProjection | null,
    contributedScopes: readonly WorkspaceScope[],
  ) => {
    if (key === "facilities") return [{ key: "repairs", label: "Repairs & maintenance",
      description: "Report a problem, follow its owner and check the result", href: "/areas/facilities" }];
    if (key === "accommodation") return [{ key: "stays", label: "Accommodation",
      description: "Review stays, record moves and settle temporary access", href: "/areas/accommodation" }];
    if (key === "dining") return [{ key: "services", label: "Dining",
      description: "See menus and serving hours, and follow service work", href: "/areas/dining" }];
    if (key === "resources") return [{ key: capability === "resources.view" ? "mine" : "loans",
      label: capability === "resources.view" ? "My borrowing" : "Resources & borrowing",
      description: capability === "resources.view" ? "Your borrowed items, due dates and questions" : "Record issues, inspect returns and answer borrowing questions",
      href: capability === "resources.view" ? "/areas/resources?view=mine" : "/areas/resources" }];
    if (key === "messages" && capability === "learning.assignments.manage") return contributedScopes.filter(scope => scope.kind === "class" && scope.id).map(scope => ({
      key: `assignments:class:${scope.id}`, label: `${scope.label ?? "Class"} assignments`, description: "Publish assignments and review submitted work",
      href: query("/areas/messages/assignments", { scope: "class", class_section_id: scope.id! }),
    }));
    if (key === "messages" && capability === "learning.work.publish") return contributedScopes.filter(scope => scope.kind === "class" && scope.id).map(scope => ({
      key: `diary:class:${scope.id}`, label: `${scope.label ?? "Class"} practice`, description: "Publish practice for this assigned class",
      href: query("/areas/messages/diary", { scope: "class", class_section_id: scope.id! }),
    }));
    if (relationship) {
      const definition = definitions.find((entry) => entry.key === key)!;
      const relationshipKey = `${relationship.relationship}:${relationship.student_id}`;
      if (key === "messages") {
        const scope = {
          scope: relationship.relationship,
          student_id: relationship.student_id,
        } as const;
        const subject = relationship.relationship === "self" ? "My" : relationship.student_label;
        return [
          {
            key: `conversations:${relationshipKey}`,
            label: `${subject} conversations`,
            description: relationship.relationship === "self"
              ? "Secure conversations connected to me"
              : `Secure school conversations about ${relationship.student_label}`,
            href: query("/areas/messages/conversations", scope),
          },
          {
            key: `updates:${relationshipKey}`,
            label: `${subject} updates`,
            description: relationship.relationship === "self"
              ? "School notices, requested responses and delivery history for me"
              : `School notices, responses and delivery history for ${relationship.student_label}`,
            href: query("/areas/messages/updates", scope),
          },
          {
            key: `diary:${relationshipKey}`,
            label: `${subject} diary`,
            description: relationship.relationship === "self"
              ? "Homework, learning notes and class updates for me"
              : `Homework, learning notes and class updates for ${relationship.student_label}`,
            href: query("/areas/messages/diary", scope),
          },
          {
            key: `assignments:${relationshipKey}`,
            label: `${subject} assignments`,
            description: relationship.relationship === "self" ? "Drafts, submitted work and instructor feedback" : `Submitted work and instructor feedback for ${relationship.student_label}`,
            href: query("/areas/messages/assignments", scope),
          },
        ];
      }
      if (key === "attendance") {
        const scope = {
          scope: relationship.relationship,
          student_id: relationship.student_id,
        } as const;
        const self = relationship.relationship === "self";
        const subject = self ? "My" : relationship.student_label;
        return [
          {
            key: `records:${relationshipKey}`,
            label: `${subject} attendance`,
            description: self
              ? "Attendance records connected to me"
              : `Attendance records for ${relationship.student_label}`,
            href: query("/areas/attendance/records", scope),
          },
          {
            key: `leave:${relationshipKey}`,
            label: `${subject} leave`,
            description: self
              ? "Apply for leave and follow each decision"
              : `Apply, authorize and follow leave for ${relationship.student_label}`,
            href: query("/areas/attendance/leave", scope),
          },
          ...(relationship.relationship === "dependent" ? [{
            key: `follow-ups:${relationshipKey}`,
            label: `${subject} attendance questions`,
            description: `Reply to attendance questions and follow each resolution for ${relationship.student_label}`,
            href: query("/areas/attendance/follow-ups", scope),
          }] : []),
        ];
      }
      if (key === "insights") {
        const scope = {
          scope: relationship.relationship,
          student_id: relationship.student_id,
        } as const;
        const self = relationship.relationship === "self";
        return [{
          key: `overview:${relationshipKey}`,
          label: self ? "My insights" : `${relationship.student_label} insights`,
          description: self
            ? "My recorded attendance and published learning trends"
            : `Recorded attendance and published learning trends for ${relationship.student_label}`,
          href: query("/areas/insights", scope),
        }];
      }
      const relationshipSurface = {
        timetable: { key: "schedule", href: "/areas/timetable/schedule" },
        calendar: { key: "calendar", href: "/areas/calendar" },
        assessments: { key: "results", href: "/areas/assessments/results" },
        events: { key: "calendar", href: "/areas/events/calendar" },
        reports: { key: "progress", href: "/areas/reports/progress" },
        fees: { key: "account", href: "/areas/fees/account" },
        departure: { key: "plan", href: "/areas/departure/plan" },
      }[key] ?? { key: "view", href: definition.href };
      const href = query(relationshipSurface.href, {
        scope: relationship.relationship,
        student_id: relationship.student_id,
      });
      const self = relationship.relationship === "self";
      const subject = self ? "My" : relationship.student_label;
      const label = key === "attendance"
        ? `${subject} attendance`
        : key === "timetable"
          ? `${subject} timetable`
          : `${subject} ${definition.label.toLowerCase()}`;
      return [{
        key: `${relationshipSurface.key}:${relationshipKey}`,
        label,
        description: self
          ? `${definition.description} for me`
          : `${definition.description} for ${relationship.student_label}`,
        href,
      }];
    }
    if (key === "attendance") {
      if (capability.startsWith("followups.") || capability.includes("coordination")) {
        return [{ key: "coordination", label: "Attendance follow-up", description: "Resolve attendance questions and exceptions", href: "/areas/attendance/coordination" }];
      }
      return [
        { key: "registers", label: "Registers", description: "Assigned activities and participant registers", href: "/areas/attendance/registers" },
        { key: "thresholds", label: "Attendance patterns", description: "Learners below the configured attendance minimum in your scope", href: "/areas/attendance/thresholds" },
      ];
    }
    if (key === "timetable") {
      if (capability === "learning.sessions.manage") return [{ key: "sessions", label: "Teaching sessions", description: "Prepare, teach and return to your session records", href: "/areas/timetable/session" }];
      if (isCampusRulePermission(capability)) {
        return [{ key: "campus-rules", label: "Campus rules", description: "Term dates and attendance rules for your assigned campuses", href: "/areas/timetable/campus-rules" }];
      }
      if (capability === "schedule.scope.view") return [{ key: "scope-area", label: "Schedules I oversee", description: "Published lessons for your campus, building or department appointments", href: "/areas/timetable/schedule?surface=scope-area" }];
      const canPlan = /(^|\.)(manage|plan|publish|configure)$/.test(capability);
      const schedule = { key: "schedule", label: "My schedule", description: "Current and upcoming sessions", href: "/areas/timetable/schedule" };
      if (!canPlan) return [schedule];
      const planning = { key: "planning", label: "Timetable planning", description: "Plan and publish authorized schedules", href: "/areas/timetable/planning" };
      return capability === "schedule.manage" ? [planning, schedule] : [planning];
    }
    if (key === "calendar") {
      const canPlan = /(^|\.)(manage|plan|publish|configure)$/.test(capability);
      return [canPlan
        ? { key: "manage", label: "Campus dates", description: "Important dates and independently authorized source details", href: "/areas/calendar?surface=manage" }
        : { key: "assigned", label: "Campus dates", description: "Important dates and changes in your current context", href: "/areas/calendar?surface=assigned" }];
    }
    if (key === "in-out" && capability === "gate.visits.registered") return [
      { key: "registered-visits", label: "My registered visits", description: "Visit plans you registered for", href: "/areas/in-out/visits?participant=1" },
    ];
    if (key === "in-out" && capability === "gate.visits.shared") return [
      { key: "visits", label: "Visits", description: "Your shared visit details and questions", href: "/areas/in-out/visits" },
    ];
    if (key === "in-out") return [
      { key: "visits", label: "Visits", description: "Arrange a visit and keep its time, place and contact together", href: "/areas/in-out/visits" },
      { key: "operate", label: "Record movements", description: "Record authorized arrivals, departures and visitors", href: "/areas/in-out/operate" },
      ...(snapshot.membership_roles.includes("admin") ? [{ key: "manage", label: "Manage entry points", description: "Review passes, visitor decisions and operating records", href: "/areas/in-out/manage" }] : []),
    ];
    if (key === "people") {
      if (capability === "members.invite") return [{ key: "invitations", label: "Account invitations", description: "Give an existing campus person login access", href: "/more/setup/people/invitations" }];
      if (capability === "attendance.view" || capability === "attendance.record") return [{
        key: "classes",
        label: "Classes & rosters",
        description: "Assigned classes, enrolled learners, lessons and recent class work",
        href: "/areas/people/classes",
      }];
      return [
        { key: "participants", label: "People & groups", description: "One directory of campus people, their groups and connections", href: "/areas/people/participants" },
        // Authorized compatibility/tool surfaces, not competing people directories.
        { key: "records", label: "Enrollment records", description: "Review academic enrollment and its own recorded history", href: "/areas/people/records" },
        { key: "import", label: "Enroll from file", description: "Review and commit an academic enrollment import", href: "/areas/people/import" },
      ];
    }
    if (key === "fees") return [{ key: "ledger", label: "Fees & receipts", description: "Maintain invoices, payments and reconciliation records", href: "/areas/fees/ledger" }];
    if (key === "assistant") return [{
      key: "conversation",
      label: "ThatCampus AI",
      description: "Ask, understand and act within your current authorized context",
      href: "/areas/assistant/conversation",
    }];
    if (key === "messages") return [
      { key: "conversations", label: "Inbox", description: "Direct and group conversations within your current responsibility", href: "/areas/messages/conversations" },
      { key: "updates", label: "Announcements", description: "Publish notices, review delivery and collect authorized responses", href: "/areas/messages/updates" },
    ];
    if (key === "assessments") {
      const manages = capability.includes("moderate") || capability.includes("manage");
      return [manages
        ? { key: "manage", label: "Assessment coordination", description: "Plan, moderate and coordinate authorized assessments", href: "/areas/assessments/manage" }
        : { key: "assigned", label: "Assessments & marking", description: "Assigned assessments, invigilation and marking", href: "/areas/assessments/assigned" }];
    }
    if (key === "events") {
      const manages = capability.includes("manage");
      return [manages
        ? { key: "manage", label: "Event coordination", description: "Create and coordinate authorized campus events", href: "/areas/events/manage" }
        : { key: "assigned", label: "Assigned events", description: "Activities and event work assigned to you", href: "/areas/events/assigned" }];
    }
    if (key === "reports") return [{ key: "remarks", label: "Reports & remarks", description: "Authorized learning reports and remarks", href: "/areas/reports/remarks" }];
    if (key === "insights" && capability === CAMPUS_INSIGHTS_VIEW) return contributedScopes.flatMap(scope => scope.kind === "campus" && scope.id ? [{
      key: `campus:${scope.id}`, label: `${scope.label ?? 'Campus'} insights`,
      description: "Aggregate attendance, learning and staffing for this campus",
      href: query("/areas/insights", { scope: "campus", campus_id: scope.id }),
    }] : []);
    if (key === "insights") return [capability === "insights.manage"
      ? { key: "institution", label: "Institution insights", description: "Institution, attendance, learning, operations and finance review", href: "/areas/insights?scope=institution" }
      : { key: "assigned", label: "My work insights", description: "Trends within your current attendance and assessment responsibility", href: "/areas/insights?scope=assigned" }];
    if (key === "departure") {
      const manages = capability.includes("manage");
      return [manages
        ? { key: "manage", label: "Departure coordination", description: "Routes, rosters, handover and journey coordination", href: "/areas/departure/manage" }
        : { key: "operate", label: "Assigned journey", description: "Operate your assigned route and rider roster", href: "/areas/departure/operate" }];
    }
    if (key === "responsibilities") return [
      { key: "mine", label: "My responsibilities", description: "Current, scheduled and historical assigned work", href: "/areas/responsibilities/mine" },
      { key: "coverage", label: "Coverage", description: "Cover offers, accepted cover and authorized gaps", href: "/areas/responsibilities/coverage" },
      { key: "leave", label: "Staff leave", description: "Personal leave requests, balances and authorized review", href: "/areas/responsibilities/leave" },
    ];
    if (key === "care") return [{ key: "concerns", label: "Student concerns", description: "Report and review concerns within your responsibility", href: "/areas/care/concerns" }];
    const definition = definitions.find((entry) => entry.key === key)!;
    return [{ key: "workspace", label: definition.label, description: definition.description, href: `${definition.href}/workspace` }];
  };
  const add = (
    key: string,
    capability: string,
    scopes: readonly WorkspaceScope[],
    relationship: RelationshipAreaProjection | null = null,
    nativeContributions?: ReturnType<typeof surfaceContributions>,
  ): void => {
    const definition = definitions.find((entry) => entry.key === key);
    if (!definition) return;
    const entry = accumulators.get(key) ?? {
      definition,
      capabilities: new Set<string>(),
      scopes: [],
      attention: 0,
      surfaces: new Map<string, SurfaceAccumulator>(),
    };
    entry.capabilities.add(capability);
    entry.scopes.push(...scopes);
    for (const contribution of nativeContributions ?? surfaceContributions(key, capability, relationship, scopes)) {
      const selected = entry.surfaces.get(contribution.key) ?? {
        ...contribution,
        capabilities: new Set<string>(),
        scopes: [],
      };
      selected.capabilities.add(capability);
      selected.scopes.push(...scopes);
      entry.surfaces.set(selected.key, selected);
    }
    accumulators.set(key, entry);
    // Keep navigation eligibility identical to the existing schedule/calendar
    // authority. This projects the same evidence; it does not grant Calendar or
    // Timetable actions, infer a role, or consult another execution environment.
    if (key === "timetable" && capability !== "learning.sessions.manage" && capability !== "schedule.scope.view" && !isCampusRulePermission(capability)) add("calendar", capability, scopes, relationship);
  };

  for (const assignment of snapshot.assignments) {
    const definition = workspaceAreaForCapability(assignment.action_key) ?? workspaceAreaForCapability(assignment.capability_key);
    if (definition) add(definition.key, assignment.action_key, [assignment.scope]);
    if (assignment.action_key === "learning.work.publish" && assignment.scope.kind === "class") add("messages", assignment.action_key, [assignment.scope]);
    if (assignment.action_key === "learning.assignments.manage" && assignment.scope.kind === "class") add("messages", assignment.action_key, [assignment.scope]);
    if (assignment.scope.kind === "class"
      && (assignment.action_key === "attendance.view" || assignment.action_key === "attendance.record")) {
      add("people", assignment.action_key, [assignment.scope]);
    }
    if (assignment.action_key === "attendance.view" || assignment.action_key.startsWith("assessments.")) {
      add("insights", assignment.action_key, [assignment.scope]);
    }
  }
  // Administrators have the owning role's institution communication permission
  // even when no communication responsibility has been assigned separately yet.
  // The individual chat and notice endpoints still enforce their current policy.
  if (snapshot.access_scope !== "assigned_work" && snapshot.acting_agent_id && snapshot.membership_roles.includes("admin")) {
    const scope: WorkspaceScope[] = [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }];
    add("messages", "messages.view", scope);
    add("messages", "messages.send", scope);
  }
  for (const relationship of snapshot.relationships) {
    for (const key of relationshipAreaKeys[relationship.relationship]) {
      add(key, `${key}.view`, relationshipScope(relationship), relationship);
    }
  }
  // Discovery follows the holder's current native authority; an administrator
  // title alone never contributes a Finance operating context.
  if (hasExistingFinanceAuthority) add("fees", "fees.manage", [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }]);
  // A leave decision holder needs a way to configure delivery before the first
  // request exists. This contributes only review, never generic staff management.
  if (staffDiscovery.can_review_staff_leave) add("responsibilities", "staff.leave.review",
    [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }], null, [{
      key: "leave", label: "Staff leave", description: "Review requests and arrange cover", href: "/areas/responsibilities/leave",
    }]);
  if (staffDiscovery.has_personal_staff_work) {
    const own: WorkspaceScope[] = [{ kind: "self", label: "My staff work" }];
    add("responsibilities", "staff.responsibilities.view", own, null, [{ key: "mine", label: "My responsibilities",
      description: "Your current assignments and offers", href: "/areas/responsibilities/mine" }]);
    add("responsibilities", "staff.leave.view", own, null, [{ key: "leave", label: "My leave",
      description: "Request time off and follow its approval", href: "/areas/responsibilities/leave" }]);
  }
  if (staffDiscovery.coverage_available) add("responsibilities", "coverage.view", snapshot.membership_roles.includes("admin")
    ? [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }] : [{ kind: "self", label: "My cover records" }], null, [{
    key: "coverage", label: "Cover duties", description: "Your cover offers and arrangements", href: "/areas/responsibilities/coverage",
  }]);
  // Recording an obligation is separate from authority to approve a payment plan.
  if (financeDiscovery.can_record_charge) add("fees", "fees.manage", [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }]);
  if (resourcesDiscovery.can_manage || resourcesDiscovery.can_issue) add("resources", "resources.manage",
    [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }]);
  if (resourcesDiscovery.borrower && resourcesDiscovery.has_loans) add("resources", "resources.view", [{ kind: "self", label: "My borrowing" }]);
  if (facilitiesDiscovery.can_manage || facilitiesDiscovery.can_report || facilitiesDiscovery.has_repairs) add("facilities",
    facilitiesDiscovery.can_manage ? "facilities.manage" : "facilities.view", [{ kind: "self", label: "My repairs" }]);
  if (visitsDiscovery.has_shared || visitsDiscovery.has_questions) add("in-out", "gate.visits.shared",
    [{ kind: "self", label: "My visits" }]);
  if (visitsDiscovery.has_registered) add("in-out", "gate.visits.registered", [{ kind: "self", label: "My registered visits" }]);
  if (visitsDiscovery.can_manage) add("in-out", "gate.manage",
    [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }]);
  if (departureDiscovery.can_manage) add("departure", "departure.manage",
    [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }]);
  // The Care owner contributes entry/receipt/team eligibility only. No child,
  // allegation, case identifier or broad case-reading grant enters the manifest.
  if (careDiscovery.can_report) add("care", "restricted_care.intake", [{ kind: "self", label: "My protected concerns" }]);
  if (careDiscovery.has_assignments) add("care", "restricted_care.assigned.view", [{ kind: "self", label: "My protected assignments" }]);
  if (careDiscovery.can_manage_team) add("care", "restricted_care.team.manage", [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }]);
  if (accommodationDiscovery.can_manage || accommodationDiscovery.can_offer || accommodationDiscovery.has_stays) add("accommodation",
    accommodationDiscovery.can_manage || accommodationDiscovery.can_offer ? "accommodation.manage" : "accommodation.view",
    [{ kind: "self", label: "My accommodation" }]);
  if (diningDiscovery.can_manage || diningDiscovery.has_services || diningDiscovery.has_published_sessions) {
    add("dining", diningDiscovery.can_manage ? "dining.manage" : "dining.view", [{ kind: "self", label: "Dining services" }]);
    add("calendar", "dining.view", [{ kind: "institution", id: snapshot.institution.id, label: "Published dining hours" }], null, [{
      key: "availability", label: "Service changes", description: "Published dated service changes; no venue reservation or diner assignment", href: "/areas/calendar?surface=availability",
    }]);
  }
  for (const account of financeDiscovery.accounts) add("fees", "fees.view",
    [{ kind: "person", id: account.person_id, label: account.label }], null, [{
      key: `account:person:${account.person_id}`, label: "My fees & receipts",
      description: "Charges, agreed payment dates and verified receipts within your current invoice access", href: account.href,
    }]);
  // These contexts are revalidated by Learning for the current actor and world.
  // Their discovery metadata is not a generic member or campus teaching grant.
  for (const context of assignmentDiscovery.contexts) {
    const capability = context.can_manage || context.can_publish ? "learning.assignments.manage"
      : context.can_review ? "learning.assignments.review" : "learning.assignments.view";
    add("messages", capability, [{ kind: context.kind, id: context.id, label: context.label }], null, [{
      key: `assignments:${context.kind}:${context.id}`,
      label: context.kind === "person" ? "My assignments" : `${context.label} assignments`,
      description: context.kind === "person" ? "Your work, submissions and instructor feedback"
        : "Assignments and submitted work within your current teaching responsibility",
      href: context.href,
    }]);
  }
  // Native course membership/history contributes a person-bound read surface,
  // never a school student or a grant to someone else's academic record.
  const academicPerson = assignmentDiscovery.academic_person_id;
  if (academicPerson && !snapshot.relationships.some(relationship => relationship.relationship === "self")) {
    const own: WorkspaceScope[] = [{ kind: "person", id: academicPerson, label: "My academic record" }];
    add("calendar", "campus_dates.published", own, null, [{ key: "assigned", label: "My calendar",
      description: "Campus dates and your current course assessment dates", href: "/areas/calendar?surface=assigned" }]);
    add("assessments", "assessments.view", own, null, [{ key: `results:mine:${academicPerson}`, label: "My results",
      description: "Your published course assessment results", href: query("/areas/assessments/results", { scope: "mine", person_id: academicPerson }) }]);
    add("reports", "reports.view", own, null, [{ key: `progress:mine:${academicPerson}`, label: "My progress",
      description: "Your published course reports and grade points", href: query("/areas/reports/progress", { scope: "mine", person_id: academicPerson }) }]);
  }
  if (assignmentDiscovery.can_setup) add("messages", "learning.assignments.setup",
    [{ kind: "institution", id: snapshot.institution.id, label: snapshot.institution.name }], null, [{
      key: "assignments:setup", label: "Learning groups", description: "Start a learning group and appoint its teaching responsibility",
      href: "/areas/messages/assignments",
    }]);
  if ((assessmentDiscovery.has_assigned || assessmentDiscovery.can_plan_class_test || assessmentDiscovery.can_plan_course) && !snapshot.membership_roles.includes("admin")) add("assessments",
    assessmentDiscovery.can_plan_course ? "assessments.mark" : "assessments.view",
    [{ kind: "self", label: "My assessment assignments" }], null, [{ key: "assigned", label: "Assessments & marking",
      description: "Plan tests for your teaching groups and follow assigned assessment work", href: "/areas/assessments/assigned" }]);
  if (snapshot.membership_roles.includes("admin")) {
    const institutionScope: WorkspaceScope = {
      kind: "institution",
      id: snapshot.institution.id,
      label: snapshot.institution.name,
    };
    // Schedule planning is authorized by the active administrator relationship
    // in the owning service. Reflect that same authority in the manifest so the
    // progressive setup guide never sends an administrator to a hidden route.
    add("timetable", "schedule.manage", [institutionScope]);
    // These services already accept current institution administrators. Expose
    // their setup/read surfaces without inventing recording appointments.
    add("people", "sis.manage", [institutionScope]);
    if (snapshot.is_campus_admin) {
      add("attendance", "attendance.registers.view", [institutionScope], null, [{
        key: "registers", label: "Registers", description: "View campus registers; recording and review follow their assignments",
        href: "/areas/attendance/registers?projection_only=1",
      }]);
      add("attendance", "attendance.thresholds.view", [institutionScope], null, [{
        key: "thresholds", label: "Attendance patterns", description: "Review learners below the configured attendance minimum",
        href: "/areas/attendance/thresholds",
      }]);
    }
    // The assessment/report owners already authorize this active administrator
    // relationship; these surfaces reflect it without appointing an examiner.
    add("assessments", "assessments.moderate", [institutionScope]);
    add("events", "events.manage", [institutionScope]);
    add("reports", "reports.comment", [institutionScope]);
    add("insights", "insights.manage", [institutionScope]);
  }
  // Public dates must also be reachable without another subsystem. Existing
  // exact learner/family/operating contexts already include this member-readable
  // source; do not add a competing context or alter their authority scopes.
  if (snapshot.membership_roles.length && !accumulators.has("calendar")) add("calendar", "campus_dates.published", [], null, [{
    key: "assigned", label: "Campus dates", description: "Published important dates for campus members", href: "/areas/calendar?surface=assigned",
  }]);
  for (const contribution of ownedSurfaces) {
    add(contribution.area, contribution.capability, contribution.scopes, null, [contribution.surface]);
  }
  for (const item of workItems) {
    if (item.direction === "waiting") continue;
    const path = new URL(item.href, "https://thatcampus.invalid").pathname;
    const match = path.match(/^\/areas\/([^/]+)/);
    if (match?.[1]) {
      const area = accumulators.get(match[1]);
      if (area) area.attention += 1;
    }
  }
  return definitions.flatMap((definition) => {
    const item = accumulators.get(definition.key);
    const sharedVisitsOnly = definition.key === "in-out" && (item?.capabilities.has("gate.visits.shared") || item?.capabilities.has("gate.visits.registered"))
      && !item.capabilities.has("gate.manage");
    return item ? [{
      key: definition.key,
      label: sharedVisitsOnly ? "Visits" : definition.label,
      description: sharedVisitsOnly ? item.capabilities.has('gate.visits.shared') ? "Your shared visit plans and questions" : "Your registered visit plans" : definition.description,
      href: definition.href,
      icon: definition.icon,
      attention_count: item.attention,
      capabilities: [...item.capabilities].sort(),
      scopes: uniqueWorkspaceScopes(item.scopes),
      surfaces: [...item.surfaces.values()].map((surface) => ({
        key: surface.key,
        label: surface.label,
        description: surface.description,
        href: surface.href,
        capabilities: [...surface.capabilities].sort(),
        scopes: uniqueWorkspaceScopes(surface.scopes),
      })),
    }] : [];
  });
}

function hasCapability(snapshot: WorkspaceRepositorySnapshot, ...keys: readonly string[]): boolean {
  return snapshot.assignments.some((assignment) => keys.includes(assignment.action_key)
    || keys.includes(assignment.capability_key));
}

function setupLinks(snapshot: WorkspaceRepositorySnapshot): WorkspaceSetupLink[] {
  const administrator = snapshot.membership_roles.includes("admin");
  const records = administrator || hasCapability(snapshot, "sis.manage");
  const invitations = administrator || hasCapability(snapshot, "members.invite");
  return [
    ...(records ? [{ key: "institution", label: "Campus setup", description: "Spaces, academics, operating rules and administrative history", href: "/more/setup/institution", icon: "building" }] : []),
    ...(records || invitations ? [{ key: "people", label: "People & access", description: "Connect people, records and account access", href: "/more/setup/people", icon: "people" }] : []),
    ...(invitations ? [{ key: "invitations", label: "Invitations", description: "Invite members and review delivery or revocation history", href: "/more/setup/people/invitations", icon: "people" }] : []),
    ...(administrator ? [
      { key: "organization", label: "Organization", description: "Describe departments, teams and reporting lines", href: "/more/setup/organization", icon: "building" },
      { key: "responsibilities", label: "Responsibilities", description: "Assign effective work, scope and fallback", href: "/more/setup/responsibilities", icon: "work" },
    ] : []),
    ...(records ? [{ key: "capabilities", label: "Capabilities", description: "Add campus operations progressively and review readiness", href: "/more/setup/capabilities", icon: "settings" }] : []),
  ];
}

function moreGroups(
  snapshot: WorkspaceRepositorySnapshot,
  environmentView: ExecutionEnvironmentView,
): WorkspaceMoreGroup[] {
  const administrator = snapshot.membership_roles.includes("admin");
  const hasLearnerRelationship = snapshot.relationships.length > 0;
  const feedbackCapabilities = [
    ...(administrator ? ["teacher_feedback.coordinate"] : []),
    ...(hasLearnerRelationship ? ["teacher_feedback.respond"] : []),
  ];
  const feedbackScopes: WorkspaceScope[] = [
    ...(administrator ? [{
      kind: "institution" as const,
      id: snapshot.institution.id,
      label: snapshot.institution.name,
    }] : []),
    ...snapshot.relationships.map((relationship) => ({
      kind: relationship.relationship,
      id: relationship.student_id,
      label: relationship.student_label,
    })),
  ];
  const setup = setupLinks(snapshot);
  // Connections stay authority-scoped in every environment. Simulation routes
  // use the contained effect sinks and authenticated run-local previews; their
  // presence here never grants access to Live provider credentials or delivery.
  const hasConnectionScope = administrator || snapshot.assignments.length > 0 || snapshot.relationships.length > 0;
  const groups: WorkspaceMoreGroup[] = [
    ...(snapshot.institution ? [{
      key: "campus" as const,
      label: "Your campus",
      items: [{ key: "virtual-campus", label: "Virtual campus", description: administrator ? "Explore campus places, expected activity and recorded evidence" : "Explore your campus, buildings and shared places", href: "/more/virtual-campus", icon: "building" }],
    }] : []),
    {
      key: "account",
      label: "Account",
      items: [
        { key: "account", label: "Profile & appearance", description: "Personal preferences, assistant settings and this device's appearance", href: "/more/account", icon: "settings" },
        { key: "security", label: "Account security", description: "Email verification and two-step protection", href: "/more/account/security", icon: "settings" },
      ],
    },
    ...(hasConnectionScope ? [{
      key: "connections" as const,
      label: "Connections",
      items: [{
        key: "connections",
        label: environmentView.mode === "simulation" ? "Contained connections" : "Connected apps",
        description: environmentView.mode === "simulation"
          ? "Run-local previews and contained integration evidence; nothing is delivered to Live providers"
          : "Calendar sync and supported assistant messaging apps",
        href: "/more/connections",
        icon: "calendar",
      }],
    }] : []),
    ...(snapshot.assignments.length ? [{
      key: "work" as const,
      label: "My work record",
      items: [{ key: "responsibilities", label: "My responsibilities", description: "Current, upcoming and previous effective assignments", href: "/areas/responsibilities/mine", icon: "work" }],
    }] : []),
    {
      key: "participation" as const,
      label: "Policies & feedback",
      items: [
        { key: "policies", label: "Policies & acknowledgements", description: "Read the versions published to your current institution relationship", href: "/more/policies", icon: "work" },
        ...(feedbackCapabilities.length
          ? [{
            key: "feedback",
            label: "Teaching feedback",
            description: feedbackCapabilities.length > 1
              ? "Coordinate check-ins and answer requests available through your learner relationships"
              : administrator
                ? "Coordinate teaching check-ins and review protected results"
                : "Answer teaching check-ins available through your learner relationships",
            href: "/more/feedback",
            icon: "messages",
            capabilities: feedbackCapabilities,
            scopes: uniqueWorkspaceScopes(feedbackScopes),
          }]
          : []),
        ...(administrator ? [{ key: "governance", label: "Policies & governance", description: "Institution authority, policy register, profile and history", href: "/more/governance", icon: "work" }] : []),
      ],
    },
    ...(administrator ? [{
      key: "oversight" as const,
      label: "Campus oversight",
      items: [
        {
          key: "simulation",
          label: "Simulation",
          description: "Explore a temporary, isolated copy of your campus without changing Live records",
          href: "/more/simulation",
          icon: "simulation",
        },
        { key: "verification", label: "Organization verification", description: "Review or update the institution's non-blocking verification", href: "/more/verification", icon: "settings" },
      ],
    }] : []),
    ...(setup.length ? [{
      key: "setup" as const,
      label: "Campus setup",
      items: [{
        key: "setup",
        label: "Campus setup",
        description: "Choose the next campus outcome, then connect only the people, places and rules it needs",
        href: "/more/setup",
        icon: "settings",
      }],
    }] : []),
  ];
  return groups.filter((group) => group.items.length > 0);
}

function manifestRevision(snapshot: WorkspaceRepositorySnapshot, items: readonly WorkspaceWorkRecord[], nativeSources: readonly string[] = []): string {
  const sources = [
    snapshot.realm_id,
    snapshot.environment_namespace_id,
    ...nativeSources,
    ...snapshot.assignments.map((item) => `${item.id}:${item.revision}:${item.source_revision}`).sort(),
    ...snapshot.relationships.map((item) => JSON.stringify([
      item.relationship, item.student_id, item.enrollment_revision ?? 0, item.class_section_id, item.class_label,
    ])).sort(),
    ...items.map((item) => `${item.id}:${item.status_label ?? ""}:${item.urgency}:${item.direction ?? "needs_me"}:${item.source?.revision ?? ""}`).sort(),
  ];
  return `workspace-${createHash("sha256").update(sources.join("|")).digest("hex").slice(0, 20)}`;
}

@Injectable()
export class WorkspaceService {
  // Shared across manifests, not one budget per request: concurrent tabs must
  // not multiply native transactions until the Simulation pool is all waiters.
  // Keep capacity available for session authorization, the bell and owning
  // commands when the hosted pool has only four clients. Local and larger
  // installations retain the existing three-operation upper bound.
  private readonly projectionReads = new WorkspaceProjectionReads(Math.min(3, Math.max(1, config().DATABASE_POOL_MAX - 2)));

  constructor(
    private readonly repository: WorkspaceRepository,
    @Inject(EXECUTION_CLOCK_PORT) private readonly clock: ExecutionClockPort,
    @Optional() private readonly requests?: RequestsService,
    @Optional() @Inject(TEMPORAL_CONTEXT_PORT) private readonly temporal?: TemporalContextPort,
    @Optional() private readonly activities?: ActivityWorkspaceProjection,
    @Optional() private readonly staffLeave?: StaffLeaveWorkProjection,
    @Optional() private readonly learning?: LearningAssignmentsService,
    @Optional() private readonly financeArrangements?: FinanceArrangementsReadService,
    @Optional() private readonly feeAuthority?: FeeAuthorityService,
    @Optional() private readonly nativeFeeReviews?: NativeFeeReviewsService,
    @Optional() private readonly resources?: ResourceLoansService,
    @Optional() private readonly facilities?: FacilitiesService,
    @Optional() private readonly accommodation?: AccommodationService,
    @Optional() private readonly dining?: DiningService,
    @Optional() private readonly visits?: VisitSharingService,
    @Optional() private readonly care?: RestrictedCareService,
    @Optional() private readonly electives?: LearningElectiveChangeService,
    @Optional() private readonly assessments?: AssessmentsService,
    @Optional() private readonly gate?: GateService,
    @Optional() private readonly departure?: DepartureCoordinationService,
    @Optional() private readonly academicContribution?: AcademicWorkspaceContribution,
    @Optional() private readonly operationsContribution?: OperationsWorkspaceContribution,
    @Optional() private readonly communityContribution?: CommunityWorkspaceContribution,
  ) {}

  private operationPresence(user: AuthUser, snapshot: WorkspaceRepositorySnapshot, at: Date, community:WorkspaceCommunityProjectionInput|null, campusId?:string) {
    const includeManagement = Boolean(snapshot.acting_agent_id && snapshot.membership_roles.includes("admin")) ||
      snapshot.assignments.some(assignment => assignment.scope.kind === "institution" && assignment.scope.id === snapshot.institution.id
        && assignment.action_key === "messages.send");
    return snapshot.read_authority
      ? this.projectionReads.run(() => this.repository.operationalDiscovery(user,snapshot,at,community ? {...community,includeManagement} : null,campusId)) : Promise.resolve(null);
  }

  /** Reuse the domain owners' current capability projections without loading operational queues. */
  private async workspaceDiscovery(user: AuthUser, snapshot: WorkspaceRepositorySnapshot, at: Date, operationPresence: ReturnType<WorkspaceService["operationPresence"]>): Promise<{ discovery: WorkspaceAreaDiscovery; nativeSources: string[] }> {
    const schoolId = snapshot.institution.id, limited = snapshot.access_scope === 'assigned_work';
    let hasExistingFinanceAuthority = false;
    const nativeSources: string[] = [];
    if (!limited && this.feeAuthority && snapshot.membership_roles.includes("admin")
      && (await operationPresence)?.feeAuthorityPossible !== false) {
      try {
        const authority = await this.projectionReads.run(() => this.feeAuthority!.workspace(user, schoolId));
        hasExistingFinanceAuthority = authority.candidates.some(candidate => candidate.can_confirm)
          || authority.route.state === "ready" && authority.route.reviewer?.user_id === user.id;
        if (hasExistingFinanceAuthority) nativeSources.push(`fee-authority:${JSON.stringify({ route: authority.route, candidates: authority.candidates.map(candidate => ({ id: candidate.mandate_id, expected: candidate.expected })) })}`);
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
      }
    }
    const [assignmentReadiness, financeDiscovery, resourcesDiscovery, facilitiesDiscovery, accommodationDiscovery,
      diningDiscovery, visitsDiscovery, careDiscovery, assessmentDiscovery, staffDiscovery, departureDiscovery] = await Promise.all([
      operationPresence.then(presence => this.projectionReads.run(() => !limited && this.learning ? this.learning.readiness(user, presence?.assignments) : null)),
      operationPresence.then(presence => !limited && presence ? presence.finance : this.projectionReads.run(() => !limited && this.financeArrangements?.discovery ? this.financeArrangements.discovery(user, schoolId) : { can_record_charge: false, accounts: [] })),
      operationPresence.then(presence => presence?.resources ?? this.projectionReads.run(() => !limited && this.resources ? this.resources.discovery(user, schoolId) : { can_manage: false, can_issue: false, borrower: false, has_loans: false })),
      operationPresence.then(presence => presence?.facilities ?? this.projectionReads.run(() => this.facilities ? this.facilities.discovery(user, schoolId) : { can_manage: false, can_report: false, has_repairs: false })),
      operationPresence.then(presence => presence?.accommodation ?? this.projectionReads.run(() => !limited && this.accommodation ? this.accommodation.discovery(user, schoolId) : { can_manage: false, can_offer: false, has_stays: false })),
      operationPresence.then(presence => presence?.dining ?? this.projectionReads.run(() => !limited && this.dining ? this.dining.discovery(user, schoolId) : { can_manage: false, has_services: false, has_published_sessions: false })),
      operationPresence.then(presence => presence?.visits ?? this.projectionReads.run(() => this.visits ? this.visits.discovery(user, schoolId) : { can_manage: false, has_shared: false, has_questions: false })),
      operationPresence.then(presence => !limited && presence ? presence.care : this.projectionReads.run(() => !limited && this.care ? this.care.discovery(user, schoolId) : { can_report: false, can_manage_team: false, has_assignments: false })),
      operationPresence.then(presence => this.projectionReads.run(() => !limited && snapshot.membership_roles.includes("staff") && !snapshot.membership_roles.includes("admin") && this.assessments ? presence?.assessment ?? this.assessments.discovery(user, schoolId) : { has_assigned: false, can_plan_class_test: false, can_plan_course: false })),
      operationPresence.then(presence => this.projectionReads.run(() => !limited && this.staffLeave ? this.staffLeave.discovery(user, schoolId, at, presence?.staff) : {
        has_personal_staff_work: false, can_review_staff_leave: false, coverage_available: false, source_revisions: [],
      } satisfies StaffLeaveDiscovery)),
      operationPresence.then(presence => !limited && presence ? presence.departure : this.projectionReads.run(() => !limited && this.departure ? this.departure.discovery(user, schoolId) : { can_manage: false })),
    ]);
    nativeSources.push(...Object.entries({ finance: financeDiscovery, resources: resourcesDiscovery, facilities: facilitiesDiscovery,
      accommodation: accommodationDiscovery, dining: diningDiscovery, visits: visitsDiscovery, care: careDiscovery,
      assessment: assessmentDiscovery, staff: staffDiscovery, departure: departureDiscovery }).map(([domain, discovery]) => `${domain}-discovery:${JSON.stringify(discovery)}`));
    const assignmentDiscovery: AssignmentDiscovery = assignmentReadiness
      ? { can_setup: assignmentReadiness.can_setup, contexts: assignmentReadiness.contexts, academic_person_id: assignmentReadiness.academic_person_id }
      : { can_setup: false, contexts: [] };
    if (assignmentReadiness) nativeSources.push(`assignments:${JSON.stringify({ ...assignmentDiscovery,
      operation: { state: assignmentReadiness.operation.state, action: assignmentReadiness.operation.action,
        scope: assignmentReadiness.operation.scope, source_revision: assignmentReadiness.operation.source_revision } })}`);
    return { nativeSources, discovery: { hasExistingFinanceAuthority, assignmentDiscovery, financeDiscovery, resourcesDiscovery,
      facilitiesDiscovery, accommodationDiscovery, diningDiscovery, staffDiscovery, visitsDiscovery, careDiscovery, assessmentDiscovery, departureDiscovery } };
  }

  private async workspaceSnapshot(
    user: AuthUser,
    executionEnvironment: ExecutionEnvironment | null,
    environmentView: ExecutionEnvironmentView,
  ) {
    const schoolId = user.active_school_id;
    if (!schoolId) throw new BadRequestException("Choose an institution before opening your workspace.");
    if (environmentView.institution_id !== schoolId) {
      throw new BadRequestException("The selected execution environment does not match this institution.");
    }

    // Read the school first through a minimal repository snapshot at the
    // server-owned execution clock. The request cannot choose its environment.
    const snapshot = await this.repository.load({
      user_id: user.id,
      school_id: schoolId,
      at: this.clock.now(),
      execution_environment: executionEnvironment,
    });
    return { schoolId, snapshot };
  }

  async manifest(
    user: AuthUser,
    executionEnvironment: ExecutionEnvironment | null,
    environmentView: ExecutionEnvironmentView,
    options: { navigationOnly?: boolean; campusId?: string; includeAgenda?: boolean } = {},
  ) {
    if (executionEnvironment?.kind === "live") {
      const at = this.clock.now();
      const fixed = { ...executionEnvironment, clock: { now: () => new Date(at), nowIso: () => at.toISOString() } };
      return executionEnvironmentStorage.run(fixed, () => this.composeManifest(user, fixed, environmentView, options));
    }
    return this.composeManifest(user, executionEnvironment, environmentView, options);
  }

  private async composeManifest(
    user: AuthUser, executionEnvironment: ExecutionEnvironment | null, environmentView: ExecutionEnvironmentView,
    options: { navigationOnly?: boolean; campusId?: string; includeAgenda?: boolean },
  ) {
    const { schoolId, snapshot: sourceSnapshot } = await this.workspaceSnapshot(user, executionEnvironment, environmentView);
    const result = await runWorkspaceReadAuthority(sourceSnapshot.read_authority, () => this.composeFromSnapshot(user, schoolId, sourceSnapshot, environmentView, options));
    if (sourceSnapshot.read_authority) await this.repository.assertReadAuthority(sourceSnapshot.read_authority);
    return result;
  }

  private async composeFromSnapshot(user: AuthUser, schoolId: string, sourceSnapshot: WorkspaceRepositorySnapshot,
    environmentView: ExecutionEnvironmentView, options: { navigationOnly?: boolean; campusId?: string; includeAgenda?: boolean }) {
    const reading = this.clock.read({ institution_id: schoolId, time_zone: sourceSnapshot.institution.timezone });
    const at = reading.instant;
    const limited = sourceSnapshot.access_scope === 'assigned_work';
    const campusId = options.campusId;
    const campusView = sourceSnapshot.campuses;
    if (campusId && !campusView?.some(campus => campus.id === campusId)) {
      throw new UnprocessableEntityException("Choose a current campus from this workspace.");
    }
    const operatingTimeZone = campusId ? await this.repository.campusTimeZone(schoolId, campusId) : sourceSnapshot.institution.timezone;
    if (!operatingTimeZone) throw new UnprocessableEntityException("This campus clock is no longer available. Refresh the workspace.");
    const localDate = institutionLocalDate(operatingTimeZone, at);
    const includeAgenda = options.includeAgenda !== false;
    const campusScope = campusId ? { campus_id: campusId } : undefined;
    const operationPresence = this.operationPresence(user, sourceSnapshot, at, limited ? null : {localDate,through:workspaceHorizon(localDate),timeZone:operatingTimeZone,includeAgenda},campusId);
    const activity = !limited && this.activities && (await operationPresence)?.workSources.activity!==false
      ? await this.activities.load(user, sourceSnapshot, at, localDate, options.navigationOnly, campusId)
      : { assignments: [], now: [], next: [], work: [], completed: [] };
    const snapshot = { ...sourceSnapshot, assignments: [...sourceSnapshot.assignments, ...activity.assignments] };
    const discoveryRead = this.workspaceDiscovery(user, sourceSnapshot, at, operationPresence);
    // A false flag is a negative source-existence proof, never a grant of
    // access. Positive flags retain the exact owning service checks. Legacy
    // and other execution worlds retain their previous independent reads.
    const limitations: string[] = [];
    const readWork = async <T>(source: keyof WorkspaceWorkSourcePresence, empty: T, operation: () => Promise<T> | T): Promise<T> => {
      const presence = await operationPresence;
      if (presence?.workSources[source] === false) return empty;
      try { return await this.projectionReads.run(operation); }
      catch (error) {
        if (!(error instanceof WorkspaceProjectionUnavailable)) throw error;
        limitations.push(error.message);
        return empty;
      }
    };
    const contributionContext: WorkspaceContributionContext = {
      user, snapshot, at, localDate, timeZone: operatingTimeZone, includeAgenda,
      contributionPresence: operationPresence.then(presence => presence?.contributionSources ?? null),
      resourceReturnFacts: operationPresence.then(presence => presence?.resourceReturnFacts),
      accommodationFacts:operationPresence.then(presence=>presence?.accommodationFacts),
      careRecoveryCount:operationPresence.then(presence=>presence?.careRecoveryCount),
      ...(!limited&&this.communityContribution?{communityProjection:operationPresence.then(presence=>presence?.community??null)}:{}),
      ...(campusId ? { campusId } : {}), ...(options.navigationOnly === undefined ? {} : { navigationOnly: options.navigationOnly }),
    };
    const contributors = [
      { name: "Academic activity", owner: limited ? undefined : this.academicContribution },
      // The operations owner has an explicit assigned-work visitor path and
      // rejects other sources for a limited account.
      { name: "Campus operations", owner: this.operationsContribution },
      { name: "Campus updates and events", owner: limited ? undefined : this.communityContribution },
    ].filter(entry => entry.owner !== undefined);
    // These services own their current authorization and source state. A failed
    // supplementary read makes the composition explicitly partial, never a false
    // empty/complete queue. Keep the shared leaf transaction budget intact.
    const contributionsRead = Promise.allSettled(contributors.map(entry => this.projectionReads.run(() => entry.owner!.load(contributionContext))));
    const electiveCandidates: ElectiveFinanceWorkCandidate[] = snapshot.messages.flatMap(message => {
      if (message.source_domain !== "learning_elective" || message.reaction_kind !== "elective_finance_review") return [];
      const payload = object(message.payload), id = text(payload.elective_change_id), revision = integer(payload.revision);
      return id && revision !== null ? [{ message_id: message.id, change_id: id, source_revision: revision }] : [];
    });
    const invigilationMessageIds = snapshot.messages.filter(message =>
      message.source_domain === "assessments" && message.reaction_kind === "assessment_invigilation_offer").map(message => message.id);
    const attendanceMessages = snapshot.messages.filter(message =>
      message.source_domain === "attendance" && message.reaction_kind === "attendance_completion_task");
    const [electiveSources, invigilationPlaces, registerPlaces] = await Promise.all([
      !limited && this.electives && electiveCandidates.length
        ? this.projectionReads.run(() => this.electives!.financeWorkSources(user, schoolId, electiveCandidates)) : [],
      this.requests && invigilationMessageIds.length
        ? this.projectionReads.run(() => this.requests!.invigilationOfferPlaces(user, schoolId, invigilationMessageIds)) : [],
      campusId && attendanceMessages.length
        ? this.projectionReads.run(() => this.repository.attendanceTaskPlaces(schoolId, attendanceMessages)) : [],
    ]);
    const electiveByMessage = new Map(electiveSources.map(source => [source.message_id, source]));
    const invigilationByMessage = new Map(invigilationPlaces.map(place => [place.message_id, place]));
    const registerByMessage = new Map(registerPlaces.map(place => [place.message_id, place]));
    const messageWork = snapshot.messages.filter(message => !hasNativeWorkflowProjection(message)).flatMap(message => {
      const place = invigilationByMessage.get(message.id);
      const register = registerByMessage.get(message.id);
      const locatedCampus = place?.campus_id ?? register?.campus_id;
      if (campusId && locatedCampus && locatedCampus !== campusId) return [];
      const item = work(message, at, snapshot.institution.timezone, electiveByMessage.get(message.id), place);
      return [register?.location_label ? { ...item, subject_label: register.location_label } : item];
    });
    const [{ discovery, nativeSources }, assignments, arrangements, nativeReviews, resourcesWork, repairWork, staysWork, diningItems, visitQuestions, gateApprovals, recentRepairs] = await Promise.all([
      discoveryRead,
      readWork("assignments", [], () => !limited && this.learning ? this.learning.projectWork(user, campusId ? { campusId, localDate } : undefined) : []),
      readWork("arrangements", { needs_me: [], waiting: [] }, () => !limited && this.financeArrangements ? this.financeArrangements.work(user, schoolId) : { needs_me: [], waiting: [] }),
      readWork("nativeReviews", { needs_me: [], waiting: [] }, () => !limited && this.nativeFeeReviews ? this.nativeFeeReviews.work(user, schoolId) : { needs_me: [], waiting: [] }),
      readWork("resources", { needs_me: [], waiting: [] }, () => !limited && this.resources ? this.resources.work(user, schoolId, campusScope) : { needs_me: [], waiting: [] }),
      readWork("facilities", { needs_me: [], waiting: [] }, async () => this.facilities ? this.facilities.work(user, schoolId, campusScope, (await operationPresence)?.repairFacts) : { needs_me: [], waiting: [] }),
      readWork("accommodation", { needs_me: [], waiting: [] }, async () => {
        if(limited||!this.accommodation)return {needs_me:[],waiting:[]};
        const facts=(await operationPresence)?.accommodationFacts;
        return facts ? this.accommodation.work(user,schoolId,campusScope,facts) : this.accommodation.work(user,schoolId,campusScope);
      }),
      readWork("dining", { needs_me: [], waiting: [] }, () => !limited && this.dining ? this.dining.work(user, schoolId, campusScope) : { needs_me: [], waiting: [] }),
      readWork("visits", { needs_me: [], waiting: [] }, () => this.visits ? this.visits.work(user, schoolId, campusScope) : { needs_me: [], waiting: [] }),
      readWork("gate", { needs_me: [], waiting: [] }, () => this.gate ? this.gate.approvalWork(user, schoolId) : { needs_me: [], waiting: [] }),
      readWork("recentRepairs", [], async () => this.facilities?.recentVerifiedWork ? this.facilities.recentVerifiedWork(user, schoolId, campusScope,(await operationPresence)?.recentRepairFacts) : []),
    ]);
    const diningAvailability = includeAgenda && !limited && this.dining && (await operationPresence)?.contributionSources.diningAgenda !== false
      ? await this.dining.ownedAvailability(user, schoolId, { from: localDate, until: workspaceHorizon(localDate) }, operatingTimeZone)
      : { items: [], warnings: [] };
    nativeSources.push(`dining-availability:${JSON.stringify({ items: diningAvailability.items.map(item => ({
      id: item.id, source_id: item.source_id, source_revision: item.source_revision,
      state: item.state, starts_at: item.starts_at, ends_at: item.ends_at, updated_at: item.updated_at,
    })), warnings: diningAvailability.warnings ?? [] })}`);
    const [visibleDining, visibleDiningWarnings] = campusId
      ? await Promise.all([
        this.repository.campusSchedule(schoolId, campusId, diningAvailability.items, item => ({
          id: item.id, space_id: item.space_id, context_kind: "activity", context_ref: null, local_date: item.local_date,
        })),
        this.repository.campusSchedule(schoolId, campusId, diningAvailability.warnings, warning => ({
          id: `${warning.plan_version_id}:${warning.local_date}`,
          space_id: warning.space_id ?? null, context_kind: "activity", context_ref: null, local_date: warning.local_date,
        })),
      ]) : [diningAvailability.items, diningAvailability.warnings];
    const diningSchedule = diningTodayRecords({ items: visibleDining, warnings: visibleDiningWarnings }, at);
    const contributionsResults = await contributionsRead;
    const contributions: WorkspaceDomainContribution[] = [];
    contributionsResults.forEach((result, index) => {
      if (result.status === "fulfilled") {
        contributions.push(result.value);
        limitations.push(...(result.value.limitations ?? []));
      } else limitations.push(`${contributors[index]!.name} could not be refreshed.`);
    });
    const additionalWork = contributions.flatMap(contribution => contribution.work);
    // Resolve ownership before the transitional bridge executes its queries.
    // A failed native source retains its legacy fallback rather than silently
    // removing a person's tasks. The same coverage controls the final merge.
    const coveredKinds = new Set(contributions.flatMap(contribution => contribution.coveredLegacyKinds ?? []));
    if (this.nativeFeeReviews) coveredKinds.add("fee_review");
    const domainRequests = !limited && this.requests
      ? await this.requests.workspaceItems(user, {
        school_id: schoolId,
        work_campus_id: campusId,
        coveredKinds,
        sourcePresence: (await operationPresence)?.legacySources,
        pendingPolicies: (await operationPresence)?.community?.pendingPolicies,
        careOwnerWork:(await operationPresence)?.careOwnerWork,
        attendanceFacts: (await operationPresence)?.attendanceFacts,
        eventFacts:(await operationPresence)?.eventFacts,
        environment_namespace_id: snapshot.environment_namespace_id,
        recorded_at: reading.iso_instant,
        school_name: snapshot.institution.name,
        timezone: snapshot.institution.timezone,
        membership_roles: snapshot.membership_roles,
        relationships: snapshot.relationships,
        assignments: snapshot.assignments,
      } satisfies WorkspaceRequestContext)
      : [];
    const sourceRequests = domainRequests.filter(item => !coveredKinds.has(item.kind));
    const incoming = [...messageWork, ...sourceRequests.map((item) => requestWork(item, at, snapshot.institution.timezone)), ...activity.work,
      ...additionalWork.filter(item => item.direction !== "waiting"),
      ...assignments.filter(item => item.stream === "needs_me").map(item => assignmentWork(item, at, snapshot.institution.timezone)),
      ...arrangements.needs_me.map(item => financeArrangementWork(item, "needs_me", at, snapshot.institution.timezone)),
      ...nativeReviews.needs_me.map(item => nativeFeeReviewWork(item, "needs_me")),
      ...resourcesWork.needs_me.map(item => resourceLoanWork(item, "needs_me")),
      ...repairWork.needs_me.map(item => facilitiesWork(item, "needs_me")),
      ...staysWork.needs_me.map(item => accommodationWork(item, "needs_me")),
      ...diningItems.needs_me.map(item => diningWork(item, "needs_me")),
      ...visitQuestions.needs_me.map(item => visitQuestionWork(item, "needs_me")),
      ...gateApprovals.needs_me.map(item => visitorApprovalWork(item, "needs_me"))];
    const leaveIds = incoming.filter(item => item.source?.kind === "staff_leave_request" && item.source.action === "decide").map(item => item.source!.id);
    const reviewable = !limited && this.staffLeave ? await this.staffLeave.reviewable(user, schoolId, leaveIds, at) : null;
    const permittedIncoming = incoming.filter(item => {
      if (!reviewable || item.source?.kind !== "staff_leave_request" || item.source.action !== "decide") return true;
      const retained = reviewable.get(item.source.id);
      return retained && (!item.core_trace || item.core_trace.message_ids.includes(retained.message_id));
    }).map(item => item.source?.kind === "staff_leave_request" && reviewable?.has(item.source.id)
      ? { ...item, source: { ...item.source, revision: reviewable.get(item.source.id)!.revision } } : item);
    const waiting = await readWork("staffLeave", [], () => !limited && this.staffLeave ? this.staffLeave.waiting(user, schoolId, at) : []);
    const workItems = mergeWorkItems(
      permittedIncoming.map(item => applyWorkDeadline(item, at)),
      [...additionalWork.filter(item => item.direction === "waiting"), ...waiting.map(item => waitingWork(item, snapshot.institution.timezone)),
        ...assignments.filter(item => item.stream === "waiting").map(item => assignmentWork(item, at, snapshot.institution.timezone)),
        ...arrangements.waiting.map(item => financeArrangementWork(item, "waiting", at, snapshot.institution.timezone)),
        ...nativeReviews.waiting.map(item => nativeFeeReviewWork(item, "waiting")),
        ...resourcesWork.waiting.map(item => resourceLoanWork(item, "waiting")),
        ...repairWork.waiting.map(item => facilitiesWork(item, "waiting")),
        ...staysWork.waiting.map(item => accommodationWork(item, "waiting")),
        ...diningItems.waiting.map(item => diningWork(item, "waiting")),
        ...visitQuestions.waiting.map(item => visitQuestionWork(item, "waiting")),
        ...gateApprovals.waiting.map(item => visitorApprovalWork(item, "waiting"))],
      snapshot.environment_namespace_id,
    );
    const needsMe = workItems.filter(item => item.direction !== "waiting");
    const academicTimeline = limited || !includeAgenda ? { retainedDay: [], legacyDay: [], limitations: [] }
      : await this.repository.academicTimeline(snapshot, user.id, localDate, operatingTimeZone, at, this.temporal,
        operation => this.projectionReads.run(operation));
    limitations.push(...academicTimeline.limitations);
    const { retainedDay, legacyDay } = academicTimeline;
    const academicPeriod = (row: CampusOperatingDayOccurrence | LegacyAcademicOccurrence) =>
      `${row.occurrence_date}:${row.class_domain_id}:${row.period_number}`;
    const retainedAcademic = new Set(retainedDay.filter(row => row.source_domain === "timetable" || row.source_domain === "day_plan").map(academicPeriod));
    const compatibilityPeriods = legacyDay.filter(row => !retainedAcademic.has(academicPeriod(row)));
    nativeSources.push(JSON.stringify(compatibilityPeriods.map(row => [row.id,row.source_revision,row.starts_at,row.ends_at])));
    const operatingDay = [...retainedDay, ...compatibilityPeriods];
    const visibleOperatingDay = campusId
      ? (await this.repository.campusSchedule(schoolId, campusId, operatingDay, occurrence => ({
        id: occurrence.id, space_id: occurrence.space_domain_id ?? null, context_kind: "academic_class",
        context_ref: occurrence.class_domain_id, local_date: occurrence.occurrence_date,
        ...("campus_id" in occurrence ? { retained_campus_id: occurrence.campus_id } : {}),
      }))) : operatingDay;
    const domainSchedule = operatingDayRecords(snapshot, visibleOperatingDay, at);
    const represented = campusId ? operatingDayRecords(snapshot, operatingDay, at).representedAssignments
      : domainSchedule.representedAssignments;
    const scheduled = scheduledResponsibilities(
      snapshot.assignments.filter(assignment => !represented.has(assignment.id)
        && (!campusId || assignment.scope.kind !== "campus" || assignment.scope.id === campusId)),
      at,
    );
    const overdue = needsMe.filter((item) => item.urgency === "overdue").length;
    const dueSoon = needsMe.filter((item) => item.urgency === "due_soon").length;
    const newestSource = snapshot.messages.reduce<string | null>((latest, item) => !latest || item.updated_at > latest ? item.updated_at : latest, null);
    const asOf = new Intl.DateTimeFormat("en", {
      timeZone: operatingTimeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(at);
    const dateLabel = new Intl.DateTimeFormat("en-IN", {
      timeZone: operatingTimeZone,
      weekday: "long",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(at);
    const relatedClasses = new Map(snapshot.relationships.flatMap(item => item.class_section_id && item.class_label
      ? [[item.class_section_id, item.class_label] as const] : []));
    const completed = recentWorkspaceOutcomes([...recentRepairs.map(facilitiesVerifiedWork), ...(activity.completed ?? []), ...contributions.flatMap(contribution => contribution.completed ?? [])]);
    const now = !includeAgenda ? [] : workspaceAgenda([...domainSchedule.now, ...activity.now, ...diningSchedule.now, ...scheduled.now,
      ...contributions.flatMap(contribution => contribution.now)], operatingTimeZone);
    const ongoingIds = new Set(now.map(item => item.id));
    const next = !includeAgenda ? [] : workspaceAgenda([...domainSchedule.next, ...activity.next, ...diningSchedule.next, ...scheduled.next,
      ...contributions.flatMap(contribution => contribution.next)].filter(item => !ongoingIds.has(item.id)), operatingTimeZone);
    const priorityIds = includeAgenda ? todayPriorityIds(workItems, localDate, operatingTimeZone) : [];
    const sourceSurfaces = contributions.flatMap(contribution => contribution.surfaces ?? []);
    const coverage = limitations.length ? "partial" as const : "complete" as const;
    const nextSourceTransition = [(await operationPresence)?.nextTransition, ...assignments.map(item=>item.next_transition_at)].filter((value):value is string=>Boolean(value)).sort()[0];
    const revision = manifestRevision(snapshot, workItems, [...nativeSources, JSON.stringify([now, next, completed, sourceSurfaces, limitations]), ...(campusView ? [JSON.stringify([campusId, campusView, operatingTimeZone, localDate])] : [])]);

    const more = moreGroups(snapshot, environmentView).filter(group => !limited || group.key === 'account');
    // Older clients still consume the detailed setup catalogue. The grouped
    // experience intentionally exposes one Campus setup entry that opens the
    // composed setup journey rather than six competing shortcuts.
    const setup = limited ? [] : setupLinks(snapshot);
    const other = more.filter((group) => group.key !== "setup").flatMap((group) => group.items);

    return {
      revision,
      generated_at: reading.iso_instant,
      ...(environmentView.mode === "live" && limitations.length === 0 ? { next_known_transition_at: nextKnownWorkspaceTransition(at, operatingTimeZone, [...now, ...next], workItems, snapshot.assignments, snapshot.messages, nextSourceTransition) } : {}),
      ...(snapshot.read_cursor && limitations.length === 0 ? { read_cursor: snapshot.read_cursor } : {}),
      context: {
        actor_user_id: user.id,
        institution_id: schoolId,
        institution_label: snapshot.institution.name,
        time_zone: snapshot.institution.timezone,
        operating_time_zone: operatingTimeZone,
        local_date: localDate,
        access_scope: limited ? 'assigned_work' : 'campus',
        scope_label: relatedClasses.size === 1 ? relatedClasses.values().next().value ?? null : null,
        date_label: dateLabel,
        ...(campusView ? { campus_id: campusId ?? null, campuses: campusView } : {}),
        environment: environmentView.mode === "simulation" && !environmentView.unavailable
          ? {
            kind: "simulation" as const,
            namespace_id: environmentView.namespace_id,
            virtual_now: environmentView.virtual_clock.now,
            expires_at: environmentView.expires_at,
          }
          : { kind: "live" as const, namespace_id: environmentView.namespace_id },
      },
      today: {
        ...(options.includeAgenda === undefined ? {} : { agenda_included: includeAgenda }),
        now,
        // Kept as the legacy all-open-work summary for installed clients. The
        // current daily view uses exact priority_ids and the full agenda below.
        attention: { total: needsMe.length, overdue, due_soon: dueSoon },
        priority_ids: priorityIds,
        next,
        horizon_until: workspaceHorizon(localDate),
        limitations,
        completed_automatically: completed,
      },
      work: { total: workItems.length, counts: { needs_me: needsMe.length, waiting: workItems.length - needsMe.length }, coverage, limitations, items: workItems, completed },
      areas: areas(snapshot, workItems, discovery, sourceSurfaces).filter(area => !limited || area.key === 'facilities' || area.key === 'in-out'),
      more: {
        groups: more,
        // Compatibility fields remain until every deployed client reads grouped
        // contributions. They are a transport bridge, not a second catalogue.
        setup,
        other,
      },
      freshness: {
        state: "current" as const,
        as_of: asOf,
        source_revision: revision,
        source_updated_at: newestSource,
      },
    };
  }
}
