import { registerNotificationPush, revokeNotificationPush, notificationPushStatus } from "./notification-push.js";
import { notificationChannelStatus, changeNotificationEmail } from "./notification-email.js";
import { subjectAttendanceAttended } from "../attendance/subject-attendance-decision.js";
import { classCampuses, primaryClassCampus } from "../common/class-campus-view.js";
import { sameTeachingCalendar } from "../common/academic-teaching-periods.js";
import { bellPreferenceAdmits, bellPreferencesFor, changeBellPreferences, readBellPreferences } from './bell-preferences.js';
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { assignedWorkOnly } from '../auth/assigned-work-access.js';
import { requireLegacyTimetable } from '../schedule-planning/legacy-guard.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { mkdir, rename, unlink, writeFile, readEnvironmentStoredFile } from "../common/environment-files.js";
import { extname, join } from "node:path";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { sql, type Expression, type Kysely, type Selectable, type Transaction } from "kysely";
import { classLabel } from '../common/class-label.js';
import { timetableCampusChoices, timetablePeriodCampus } from '../common/timetable-period-campus.js';
import { z } from "zod";
import type { AuthenticatedRequest, AuthUser } from "../common/request.js";
import { OBSERVATION_INGRESS_PORT, type ObservationIngressPort } from "../campus-model-core/observation-ingress.port.js";
import { TEMPORAL_CONTEXT_PORT, type TemporalContextPort } from "../campus-model-core/temporal-context.port.js";
import { campusClosureCreate, campusClosureRemove, changeCampusClosure, hasCampusClosureScope } from "./campus-teaching-closures.js";
import {
  STAFF_COVERAGE_RECONCILIATION_PORT,
  type StaffCoverageReconciliationPort,
} from "../staff-operations/staff-coverage-reconciliation.service.js";
import { config } from "../config.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { SchoolEventService } from "./school-event.service.js";
import { classUpdates } from "./class-updates.js";
import { ClassPracticeService } from "./class-practice.service.js";
import {effectiveTeacherSchedule,lockSchedule,protectPublishedPlans} from '../day-plans/schedule.js';
import { assertSpacesNotResidential } from '../common/campus-space-use.js';
import { attendanceDayPolicy, attendanceWorkspace } from '../attendance/attendance-workspace.js';
import { resolveAcademicAttendancePeriod } from '../attendance/academic-attendance-period.js';
import { principalHomeSummaryContract, type PrincipalHomeSummary } from './principal-home-summary.js';
import { findAttendanceStudents, studentAttendanceInput, studentAttendanceSearch } from '../attendance/student-attendance.js';
import { OperatingDayService } from "../operating-day/operating-day.service.js";
import { EXECUTION_CLOCK_PORT, type ExecutionClockPort } from "../campus-model-core/execution-clock.port.js";
import { eventWorkHref, relationshipEventHref } from "../workspace/canonical-application-links.js";
import { completeParticipationCapture, findParticipationAcceptance } from "../attendance/participation-continuity.js";
import { AcademicParticipationBridge, type AcademicParticipationCapture } from "../attendance/academic-participation-bridge.service.js";

type Db = Kysely<Database> | Transaction<Database>;
type DiarySource = Selectable<Database["diary_items"]>;
type DiaryAcknowledgement = Selectable<Database["diary_acknowledgements"]>;

function diaryAcknowledgementRevision(item: DiarySource): string {
  return createHash("sha256").update(JSON.stringify([
    item.id, item.school_id, item.class_section_id, item.term_id, item.date, item.item_type, item.subject_id,
    item.author_id, item.title, item.body, item.due_at, item.published_at, item.created_at, item.requires_acknowledgement,
  ])).digest("hex");
}
function diaryNoteSourceRevision(item: DiarySource, studentId: string, enrollmentId: string): string {
  return createHash("sha256").update(JSON.stringify(["diary-note-source.v1", diaryAcknowledgementRevision(item), studentId, enrollmentId])).digest("hex");
}
const exactDiaryNoteCommand = z.object({ command_id: z.uuid(), note_id: z.uuid() }).strict();
const sourceBoundDiaryNoteCommand = exactDiaryNoteCommand.extend({ expected_note_source_revision: z.string().regex(/^[a-f0-9]{64}$/u) })
  .refine(command => command.command_id === command.note_id);
type NotificationBellRow = Pick<Selectable<Database["notifications"]>,
  "id" | "kind" | "title" | "body" | "link" | "metadata" | "read_at" | "created_at" | "attention_eligible">;
type LeaveStatus = "draft" | "pending_guardian" | "authorized" | "declined" | "school_approved" | "school_rejected" | "withdrawn";

interface StudentContext {
  id: string; person_id: string; user_id: string | null; school_id: string; admission_number: string;
  date_of_birth: string | null; blood_group: string | null; emergency_contact: string | null;
  avatar_url: string; username: string | null; email: string | null; first_name: string; last_name: string;
  school_name: string; school_code: string; school_timezone: string;
}

interface EnrollmentContext {
  id: string; class_section_id: string; term_id: string; roll_number: number; is_active: boolean;
  grade: string; section: string; cohort_kind?: string; board: string; room_number: string;
  school_id: string; school_timezone: string; school_date: string;
  class_timezone: string; class_date: string;
  academic_year: string; term_name: string; starts_on: string; ends_on: string; attendance_threshold: string;
}

interface LegacyTimetableSlotProjectionRow {
  id: string;
  class_section_id: string;
  term_id: string;
  subject_id: string | null;
  weekday: number;
  period_number: number;
  starts_at: string;
  ends_at: string;
  slot_type: "class" | "break" | "activity";
  title: string;
  room: string;
  space_id: string | null;
  teacher_user_id: string | null;
  revision: number;
}

/**
 * Typed informational attention is cleared only from the exact durable target
 * encoded by the producer. The stable notification id is supplied by the
 * client after navigation, while every producer-owned target parameter must
 * match exactly. This deliberately rejects generic module links so a default
 * child/date/item can never clear an unrelated update.
 */
export function notificationAttentionDestinationMatches(
  notificationId: string,
  destinationValue: string,
  openedValue: unknown,
): boolean {
  if (
    typeof openedValue !== "string" ||
    !openedValue.startsWith("/") ||
    openedValue.startsWith("//") ||
    !destinationValue.startsWith("/") ||
    destinationValue.startsWith("//")
  ) return false;

  try {
    const opened = new URL(openedValue, "https://school.local");
    const destination = new URL(destinationValue, "https://school.local");
    if (opened.pathname !== destination.pathname) return false;

    const openedIds = opened.searchParams.getAll("attention_notification_id");
    if (openedIds.length !== 1 || openedIds[0] !== notificationId) return false;

    const targetKeys = [...new Set(
      [...destination.searchParams.keys()].filter((key) => key !== "attention_notification_id"),
    )];
    if (!targetKeys.length) return false;
    return targetKeys.every((key) => {
      const expected = destination.searchParams.getAll(key);
      const actual = opened.searchParams.getAll(key);
      return expected.length === actual.length && expected.every((value, index) => value === actual[index]);
    });
  } catch {
    return false;
  }
}

/**
 * Resolve notification provenance from an authoritative school-owned source.
 * The query intentionally has no active-school or arbitrary metadata fallback:
 * a source-free account notification cannot safely be assigned to one school.
 */
export function notificationSchoolContextQuery(notificationId: string | Expression<string>) {
  return sql<{ school_id: string | null }>`
    SELECT CASE
      WHEN notification.attention_school_id IS NOT NULL
        THEN notification.attention_school_id
      WHEN notification.dedupe_key ~* '^event:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT event.school_id FROM event_outbox event
          WHERE event.id=substring(notification.dedupe_key FROM 7)::uuid)
      WHEN notification.metadata->>'notice_recipient_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT recipient.school_id FROM school_notice_recipients recipient
          WHERE recipient.id=(notification.metadata->>'notice_recipient_id')::uuid)
      WHEN notification.metadata->>'report_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT conversation.school_id FROM chat_message_reports report
          JOIN chat_messages message ON message.id=report.message_id
          JOIN chat_conversations conversation ON conversation.id=message.conversation_id
          WHERE report.id=(notification.metadata->>'report_id')::uuid)
      WHEN notification.metadata->>'conversation_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT conversation.school_id FROM chat_conversations conversation
          WHERE conversation.id=(notification.metadata->>'conversation_id')::uuid)
      WHEN notification.metadata->>'publication_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT publication.school_id FROM assessment_publications publication
          WHERE publication.id=(notification.metadata->>'publication_id')::uuid)
      WHEN notification.metadata->>'report_batch_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT batch.school_id FROM grading_report_batches batch
          WHERE batch.id=(notification.metadata->>'report_batch_id')::uuid)
      WHEN notification.metadata->>'leave_request_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT student.school_id FROM leave_requests request
          JOIN students student ON student.id=request.student_id
          WHERE request.id=(notification.metadata->>'leave_request_id')::uuid)
      WHEN notification.metadata->>'student_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        THEN (SELECT student.school_id FROM students student
          WHERE student.id=(notification.metadata->>'student_id')::uuid)
      ELSE NULL
    END AS school_id
    FROM notifications notification
    WHERE notification.id=${notificationId}::uuid
  `;
}

export type HomeActionPriority = "urgent" | "high" | "normal" | "info";
export type HomeActionKind =
  | "event_rsvp"
  | "event_consent"
  | "event_payment"
  | "event_checklist"
  | "event_upcoming"
  | "leave_signature"
  | "diary_acknowledgement"
  | "attendance_register"
  | "attendance_followup"
  | "event_duty";

export interface HomeAction {
  id: string;
  kind: HomeActionKind;
  priority: HomeActionPriority;
  title: string;
  detail: string;
  status_label: string;
  action_label: string;
  href: string;
  source_id: string;
  occurs_at: string | null;
  due_at: string | null;
}

export type ParentFeeStatusState = "not_configured" | "clear" | "outstanding" | "overdue" | "refund_due" | "mixed";

export interface ParentFeeStatus {
  state: ParentFeeStatusState;
  source: "fee_ledger";
  scope: "current_term_and_carried_balance";
  as_of: string;
  term_id: string;
  invoice_count: number;
  currency: "INR";
  outstanding_paise: number | null;
  overdue_paise: number | null;
  refund_due_paise: number | null;
  next_due_on: string | null;
}

interface ParentFeeLedgerAggregate {
  invoice_count: number;
  outstanding_paise: string | number;
  overdue_paise: string | number;
  refund_due_paise: string | number;
  next_due_on: string | null;
}

function ledgerPaise(value: string | number): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("Fee ledger returned an invalid aggregate amount.");
  return amount;
}

export function parentFeeStatusFromLedger(
  aggregate: ParentFeeLedgerAggregate,
  context: { asOf: string; termId: string },
): ParentFeeStatus {
  const invoiceCount = Number(aggregate.invoice_count);
  if (!Number.isSafeInteger(invoiceCount) || invoiceCount < 0) throw new Error("Fee ledger returned an invalid invoice count.");
  if (invoiceCount === 0) {
    return {
      state: "not_configured",
      source: "fee_ledger",
      scope: "current_term_and_carried_balance",
      as_of: context.asOf,
      term_id: context.termId,
      invoice_count: 0,
      currency: "INR",
      outstanding_paise: null,
      overdue_paise: null,
      refund_due_paise: null,
      next_due_on: null,
    };
  }

  const outstandingPaise = ledgerPaise(aggregate.outstanding_paise);
  const overduePaise = ledgerPaise(aggregate.overdue_paise);
  const refundDuePaise = ledgerPaise(aggregate.refund_due_paise);
  const state: ParentFeeStatusState = outstandingPaise > 0 && refundDuePaise > 0 ? "mixed"
    : overduePaise > 0 ? "overdue"
      : outstandingPaise > 0 ? "outstanding"
        : refundDuePaise > 0 ? "refund_due" : "clear";
  return {
    state,
    source: "fee_ledger",
    scope: "current_term_and_carried_balance",
    as_of: context.asOf,
    term_id: context.termId,
    invoice_count: invoiceCount,
    currency: "INR",
    outstanding_paise: outstandingPaise,
    overdue_paise: overduePaise,
    refund_due_paise: refundDuePaise,
    next_due_on: aggregate.next_due_on,
  };
}

interface FamilyEventActionRow {
  event_id: string;
  title: string;
  starts_at: Date;
  payment_due_on: string | null;
  requires_rsvp: boolean;
  requires_guardian_consent: boolean;
  payment_required: boolean;
  participation_requirement: "mandatory" | "optional";
  rsvp_status: "pending" | "accepted" | "declined";
  consent_status: "pending" | "granted" | "denied" | "withdrawn";
  invoice_amount_paise: number;
  paid_paise: number;
  required_items: number;
  required_completed: number;
}

function actionPriority(action: HomeAction): number {
  return { urgent: 0, high: 1, normal: 2, info: 3 }[action.priority];
}

function sortHomeActions(actions: HomeAction[]): HomeAction[] {
  return actions.sort((left, right) => {
    const priority = actionPriority(left) - actionPriority(right);
    if (priority) return priority;
    const leftTime = Date.parse(left.due_at ?? left.occurs_at ?? "9999-12-31T00:00:00.000Z");
    const rightTime = Date.parse(right.due_at ?? right.occurs_at ?? "9999-12-31T00:00:00.000Z");
    return leftTime - rightTime || left.id.localeCompare(right.id);
  });
}

export function moreAttentionCounts(actions: readonly HomeAction[], viewer: "guardian" | "student" | "staff"): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const action of actions) {
    if (viewer === "student" && (action.kind === "event_consent"
      || (action.kind === "event_rsvp" && action.action_label === "View event"))) continue;
    const tool = ["event_rsvp", "event_consent", "event_payment", "event_checklist"].includes(action.kind) ? "events"
      : action.kind === "leave_signature" ? "leave"
      : action.kind === "diary_acknowledgement" ? "diary"
      : action.kind === "attendance_register" ? "registers" : null;
    if (tool) counts[tool] = (counts[tool] ?? 0) + 1;
  }
  return counts;
}

export interface UploadInput { filename: string; mimetype: string; data: Buffer }

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const leaveSchema = z.object({
  student_id: z.string().uuid().optional(),
  category: z.enum(["medical", "family", "travel", "personal"]),
  starts_on: z.string().regex(datePattern),
  ends_on: z.string().regex(datePattern),
  reason: z.string().trim().min(5).max(2000),
});
export const attendanceBulkSchema = z.object({
  class_section_id: z.string().uuid(),
  date: z.string().regex(datePattern),
  expected_revision: z.number().int().min(0),
  photo_session_id: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(500).optional(),
  records: z.array(z.object({
    student_id: z.string().uuid(),
    status: z.enum(["present", "absent", "late", "excused", "half_day"]),
    remarks: z.string().trim().max(500).optional().default(""),
  })).min(1).max(2000),
}).strict();
const attendanceCaptureSourceSchema = z.enum(["live_app", "offline_device", "paper", "office"]);
const attendanceContinuityBatchSchema = attendanceBulkSchema.extend({
  source: attendanceCaptureSourceSchema,
  source_reference: z.string().trim().max(160).optional().default(""),
  device_id: z.string().trim().min(8).max(128).nullable().optional(),
  observed_at: z.string().datetime({ offset: true }),
  roster_fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  roster_captured_at: z.string().datetime({ offset: true }),
  roster_expires_at: z.string().datetime({ offset: true }),
  snapshot_token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).superRefine((value, context) => {
  if (value.source === "offline_device" && !value.device_id) {
    context.addIssue({ code: "custom", path: ["device_id"], message: "Offline attendance requires a registered device identifier." });
  }
  if ((value.source === "paper" || value.source === "office") && value.source_reference.length < 3) {
    context.addIssue({ code: "custom", path: ["source_reference"], message: "Paper and office captures require a source reference." });
  }
});
const attendanceReconciliationDecisionSchema = z.object({
  decision: z.enum(["accept", "reject"]),
  reason: z.string().trim().min(3).max(500),
  expected_revision: z.number().int().min(0),
});
const attendanceLockSchema = z.object({
  date: z.string().regex(datePattern),
  reason: z.string().trim().min(3).max(500).optional(),
});

export function attendanceRosterFingerprint(input: {
  schoolId: string;
  classSectionId: string;
  termId: string;
  date: string;
  studentIds: string[];
}) {
  return createHash("sha256").update(JSON.stringify({
    school_id: input.schoolId,
    class_section_id: input.classSectionId,
    term_id: input.termId,
    date: input.date,
    student_ids: [...input.studentIds].sort(),
  })).digest("hex");
}

function attendanceSnapshotToken(input: {
  userId: string;
  schoolId: string;
  classSectionId: string;
  termId: string;
  date: string;
  rosterFingerprint: string;
  rosterCount: number;
  capturedAt: string;
  expiresAt: string;
}) {
  return createHmac("sha256", config().COOKIE_SECRET)
    .update(JSON.stringify(input))
    .digest("base64url");
}

function validAttendanceSnapshotToken(token: string, input: Parameters<typeof attendanceSnapshotToken>[0]) {
  const expected = attendanceSnapshotToken(input);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}
const timetableSlotSchema = z.object({
  term_id: z.string().uuid().optional(),
  class_section_id: z.string().uuid(),
  subject_id: z.string().uuid().nullable().optional(),
  weekday: z.number().int().min(1).max(7),
  period_number: z.number().int().min(1).max(20),
  starts_at: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/),
  ends_at: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/),
  slot_type: z.enum(["class", "break", "activity"]),
  title: z.string().trim().max(120).optional().default(""),
  room: z.string().trim().max(80).optional().default(""),
  teacher_user_id: z.string().uuid().nullable().optional(),
  teacher_designation: z.string().trim().max(120).optional().default("Subject Teacher"),
});
const timetableCopyDaySchema = z.object({
  term_id: z.string().uuid(),
  class_section_id: z.string().uuid(),
  source_weekday: z.number().int().min(1).max(7),
  target_weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(6),
  replace: z.boolean().default(false),
  reason: z.string().trim().min(3).max(500),
}).superRefine((value, context) => {
  if (new Set(value.target_weekdays).size !== value.target_weekdays.length) {
    context.addIssue({ code: "custom", message: "Choose each target day once.", path: ["target_weekdays"] });
  }
  if (value.target_weekdays.includes(value.source_weekday)) {
    context.addIssue({ code: "custom", message: "The source day cannot also be a target day.", path: ["target_weekdays"] });
  }
});
const curriculumTargetSchema = z.object({
  term_id: z.string().uuid(),
  class_section_id: z.string().uuid(),
  subject_id: z.string().uuid(),
  target_minutes: z.number().int().min(30).max(120000),
  expected_revision: z.number().int().min(0),
  reason: z.string().trim().min(3).max(500),
});
const schoolClosureSchema = z.object({
  term_id: z.string().uuid(),
  starts_on: z.string().regex(datePattern),
  ends_on: z.string().regex(datePattern),
  kind: z.enum(["public_holiday", "local_holiday", "emergency_closure"]),
  label: z.string().trim().min(3).max(160),
  reason: z.string().trim().min(3).max(500),
}).superRefine((value, context) => {
  if (value.ends_on < value.starts_on) {
    context.addIssue({ code: "custom", message: "The closure end cannot be before its start.", path: ["ends_on"] });
  } else if (daysInclusive(value.starts_on, value.ends_on) > 31) {
    context.addIssue({ code: "custom", message: "A closure range cannot exceed 31 days.", path: ["ends_on"] });
  }
});
const schoolClosureDeleteSchema = z.object({
  expected_revision: z.number().int().min(1),
  reason: z.string().trim().min(3).max(500),
});
const notificationPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().trim().min(1).max(512).optional(),
  trail: z.literal("1").optional(),
});
const actionLabels: Record<string, string> = {
  submitted: "Submitted", document_added: "Document added", clarification_requested: "Clarification requested",
  authorized: "Guardian authorized", declined: "Guardian declined", approved: "School approved",
  rejected: "School rejected", withdrawn: "Withdrawn",
};
const categoryLabels: Record<string, string> = { medical: "Medical", family: "Family commitment", travel: "Travel", personal: "Personal / domestic" };
const statusLabels: Record<string, string> = {
  draft: "Draft", pending_guardian: "Pending guardian authorization", authorized: "Guardian authorized",
  declined: "Guardian declined", school_approved: "School approved", school_rejected: "School rejected", withdrawn: "Withdrawn",
};
const weekdayLabels = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function isoWeekday(value: string): number {
  const day = new Date(`${value}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const match = String(value).match(/^\d{4}-\d{2}-\d{2}/);
  if (!match) throw new Error("Database returned an invalid calendar date.");
  return match[0];
}

function daysInclusive(start: string | Date, end: string | Date): number {
  const startTime = Date.parse(`${dateOnly(start)}T00:00:00Z`);
  const endTime = Date.parse(`${dateOnly(end)}T00:00:00Z`);
  return Math.round((endTime - startTime) / 86_400_000) + 1;
}

function notificationCursor(value?: string): { createdAt: Date; id: string } | null {
  if (!value) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as unknown;
    const parsed = z.object({ created_at: z.string().datetime(), id: z.string().uuid() }).parse(decoded);
    return { createdAt: new Date(parsed.created_at), id: parsed.id };
  } catch {
    throw new BadRequestException("The notification cursor is invalid or expired.");
  }
}

function encodeNotificationCursor(row: { created_at: Date | string; id: string }): string {
  const createdAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
  return Buffer.from(JSON.stringify({ created_at: createdAt.toISOString(), id: row.id }), "utf8").toString("base64url");
}

@Injectable()
export class SchoolService {
  constructor(
    private readonly db: DatabaseService,
    private readonly events: SchoolEventService,
    @Inject(STAFF_COVERAGE_RECONCILIATION_PORT) private readonly coverage: StaffCoverageReconciliationPort,
    @Optional() @Inject(OBSERVATION_INGRESS_PORT) private readonly observationIngress?: ObservationIngressPort,
    @Optional() @Inject(TEMPORAL_CONTEXT_PORT) private readonly temporal?: TemporalContextPort,
    @Optional() private readonly operatingDay?: OperatingDayService,
    @Optional() @Inject(EXECUTION_CLOCK_PORT) private readonly executionClock?: ExecutionClockPort,
    @Optional() private readonly participation?: AcademicParticipationBridge,
    @Optional() private readonly classPractice?: ClassPracticeService,
  ) {}

  private async parentFeeLedgerStatus(studentId: string, enrollment: EnrollmentContext): Promise<ParentFeeStatus> {
    const aggregate = (await sql<ParentFeeLedgerAggregate>`
      WITH invoice_ledger AS (
        SELECT invoice.id,invoice.due_on,
          GREATEST(invoice.amount_paise-
            COALESCE((SELECT sum(credit.amount_paise) FROM fee_invoice_credits credit
              WHERE credit.school_id=invoice.school_id AND credit.invoice_id=invoice.id),0),0)::bigint AS adjusted_paise,
          GREATEST(
            COALESCE((SELECT sum(payment.amount_paise) FROM fee_effective_payments payment
              WHERE payment.school_id=invoice.school_id AND payment.invoice_id=invoice.id),0)-
            COALESCE((SELECT sum(refund.amount_paise) FROM fee_refunds refund
              WHERE refund.school_id=invoice.school_id AND refund.invoice_id=invoice.id),0),0)::bigint AS net_paid_paise
        FROM fee_effective_invoices invoice
        WHERE invoice.school_id=${enrollment.school_id}::uuid AND invoice.student_id=${studentId}::uuid
      ), invoice_balances AS (
        SELECT id,due_on,
          GREATEST(adjusted_paise-net_paid_paise,0)::bigint AS balance_paise,
          GREATEST(net_paid_paise-adjusted_paise,0)::bigint AS refund_due_paise
        FROM invoice_ledger
      ), applicable_invoices AS (
        SELECT * FROM invoice_balances
        WHERE due_on BETWEEN ${enrollment.starts_on}::date AND ${enrollment.ends_on}::date
          OR ((balance_paise>0 OR refund_due_paise>0) AND due_on<=${enrollment.ends_on}::date)
      )
      SELECT count(*)::int AS invoice_count,
        COALESCE(sum(balance_paise),0)::text AS outstanding_paise,
        COALESCE(sum(balance_paise) FILTER (WHERE due_on<${enrollment.school_date}::date),0)::text AS overdue_paise,
        COALESCE(sum(refund_due_paise),0)::text AS refund_due_paise,
        min(due_on) FILTER (WHERE balance_paise>0 AND due_on>=${enrollment.school_date}::date)::text AS next_due_on
      FROM applicable_invoices
    `.execute(this.db)).rows[0] ?? {
      invoice_count: 0,
      outstanding_paise: "0",
      overdue_paise: "0",
      refund_due_paise: "0",
      next_due_on: null,
    };
    return parentFeeStatusFromLedger(aggregate, { asOf: enrollment.school_date, termId: enrollment.term_id });
  }

  private async familyHomeActions(
    user: AuthUser,
    student: StudentContext,
    audience: "guardian" | "student",
  ): Promise<HomeAction[]> {
    const rows = (await sql<FamilyEventActionRow>`
      SELECT event.id AS event_id,event.title,event.starts_at,event.payment_due_on,
        event.requires_rsvp,event.requires_guardian_consent,event.payment_required,
        participant.participation_requirement,participant.rsvp_status,
        COALESCE(consent.status,'pending') AS consent_status,
        COALESCE(invoice.amount_paise,0)::int AS invoice_amount_paise,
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
      LEFT JOIN fee_invoices invoice ON invoice.id=participant.fee_invoice_id
      WHERE participant.student_id=${student.id}::uuid
        AND participant.school_id=${student.school_id}::uuid
        AND event.status='published' AND event.ends_at>=now()
        AND (
          (${audience}='student' AND EXISTS(SELECT 1 FROM students scoped_student
            WHERE scoped_student.id=participant.student_id AND scoped_student.user_id=${user.id}::uuid))
          OR (${audience}='guardian' AND EXISTS(
            SELECT 1 FROM guardian_relationships relationship
            JOIN parents parent ON parent.id=relationship.guardian_id
            WHERE relationship.school_id=participant.school_id
              AND relationship.student_id=participant.student_id AND parent.user_id=${user.id}::uuid
          ))
        )
      ORDER BY event.starts_at,event.id
      LIMIT 8
    `.execute(this.db)).rows;
    const now = executionNow().getTime();
    const href = (eventId: string) => relationshipEventHref(
      audience === "guardian" ? "dependent" : "self",
      student.id,
      eventId,
    );
    const actions = rows.map<HomeAction | null>((row) => {
      const startsAt = new Date(row.starts_at).toISOString();
      const hoursUntil = (Date.parse(startsAt) - now) / 3_600_000;
      const accepted = row.participation_requirement === "mandatory" || row.rsvp_status === "accepted";
      const participationReady = accepted && (!row.requires_guardian_consent || row.consent_status === "granted");
      const imminent = hoursUntil <= 48;
      if (row.requires_rsvp && row.rsvp_status === "pending") {
        const guardianDecision = audience === "student" && row.payment_required;
        return {
          id: `event-rsvp:${row.event_id}`,
          kind: "event_rsvp",
          priority: imminent ? "urgent" : "high",
          title: guardianDecision ? `Guardian response needed for ${row.title}` : `Respond to ${row.title}`,
          detail: guardianDecision
            ? "A linked guardian must accept or decline this paid activity."
            : "Accept or decline the invitation so the school can plan the participant roster.",
          status_label: imminent ? "Starts soon" : "RSVP pending",
          action_label: guardianDecision ? "View event" : "Respond now",
          href: href(row.event_id), source_id: row.event_id, occurs_at: startsAt, due_at: startsAt,
        };
      }
      if (accepted && row.requires_guardian_consent && row.consent_status === "pending") {
        return {
          id: `event-consent:${row.event_id}`,
          kind: "event_consent",
          priority: imminent ? "urgent" : "high",
          title: `Guardian consent needed for ${row.title}`,
          detail: audience === "guardian"
            ? "Review the event details and record the guardian decision."
            : "A linked guardian needs to review and record the consent decision.",
          status_label: imminent ? "Starts soon" : "Consent pending",
          action_label: audience === "guardian" ? "Review consent" : "View details",
          href: href(row.event_id), source_id: row.event_id, occurs_at: startsAt, due_at: startsAt,
        };
      }
      if (participationReady && audience === "guardian" && row.payment_required
          && row.invoice_amount_paise > row.paid_paise) {
        return {
          id: `event-payment:${row.event_id}`,
          kind: "event_payment",
          priority: row.payment_due_on && row.payment_due_on < executionNow().toISOString().slice(0, 10) ? "urgent" : "high",
          title: `Event fee due for ${row.title}`,
          detail: `Review the outstanding school ledger balance of ₹${Math.ceil((row.invoice_amount_paise - row.paid_paise) / 100).toLocaleString("en-IN")}.`,
          status_label: row.payment_due_on ? `Due ${row.payment_due_on}` : "Fee pending",
          action_label: "View fee",
          href: href(row.event_id), source_id: row.event_id, occurs_at: startsAt,
          due_at: row.payment_due_on ? `${row.payment_due_on}T18:29:59.000Z` : startsAt,
        };
      }
      if (participationReady && row.required_items > row.required_completed) {
        const remaining = row.required_items - row.required_completed;
        return {
          id: `event-checklist:${row.event_id}`,
          kind: "event_checklist",
          priority: imminent ? "urgent" : "normal",
          title: `Prepare for ${row.title}`,
          detail: `${remaining} required ${remaining === 1 ? "item is" : "items are"} still unchecked.`,
          status_label: `${row.required_completed}/${row.required_items} ready`,
          action_label: "Open checklist",
          href: href(row.event_id), source_id: row.event_id, occurs_at: startsAt, due_at: startsAt,
        };
      }
      if (row.rsvp_status === "declined" || ["denied", "withdrawn"].includes(row.consent_status)) return null;
      return {
        id: `event-upcoming:${row.event_id}`,
        kind: "event_upcoming",
        priority: "info",
        title: row.title,
        detail: "A school event has been published for this student.",
        status_label: imminent ? "Coming up" : "Upcoming event",
        action_label: "View event",
        href: href(row.event_id), source_id: row.event_id, occurs_at: startsAt, due_at: null,
      };
    });
    return sortHomeActions(actions.filter((action): action is HomeAction => action !== null)).slice(0, 4);
  }

  private async followupHomeActions(user: AuthUser, context: "staff" | "guardian", studentId?: string): Promise<HomeAction[]> {
    const rows = (await sql<{
      id: string; student_id: string; student_name: string; attendance_date: string;
      question: string; due_at: Date; state: "awaiting_response" | "in_review";
      class_section_id: string;
    }>`
      SELECT followup.id,followup.student_id,concat_ws(' ',person.first_name,person.last_name) AS student_name,
        followup.attendance_date,followup.question,followup.due_at,followup.state,
        COALESCE((link.context_snapshot->'context'->>'class_id')::uuid,record.class_section_id) AS class_section_id
      FROM attendance_followups followup
      JOIN students student ON student.id=followup.student_id
      JOIN school_people person ON person.id=student.person_id
      LEFT JOIN attendance_records record ON record.id=followup.attendance_record_id
      LEFT JOIN activity_attendance_entries participation
        ON participation.id=COALESCE(followup.participation_entry_id,followup.attendance_record_id)
          AND participation.school_id=followup.school_id
      LEFT JOIN activity_attendance_source_contexts link ON link.register_id=participation.register_id
        AND link.school_id=followup.school_id AND link.state='active'
      WHERE followup.state<>'resolved'
        AND coordination_actor_authorized(followup.school_id,followup.student_id,${user.id}::uuid,${context})
        AND (${studentId ?? null}::uuid IS NULL OR followup.student_id=${studentId ?? null}::uuid)
        AND (${context}='guardian' OR followup.owner_user_id=${user.id}::uuid)
      ORDER BY (followup.due_at<now()) DESC,followup.due_at,followup.id
      LIMIT 4
    `.execute(this.db)).rows;
    const now = executionNow().getTime();
    return rows.map((row) => {
      const dueAt = new Date(row.due_at).toISOString();
      const guardianTurn = context === "guardian" && row.state === "awaiting_response";
      const staffTurn = context === "staff" && row.state === "in_review";
      return {
        id: `attendance-followup:${row.id}`,
        kind: "attendance_followup",
        priority: Date.parse(dueAt) < now ? "urgent" : guardianTurn || staffTurn ? "high" : "normal",
        title: guardianTurn ? `Reply about ${row.student_name}'s attendance` : staffTurn ? `Review ${row.student_name}'s response` : `Attendance follow-up for ${row.student_name}`,
        detail: row.question,
        status_label: Date.parse(dueAt) < now ? "Overdue" : row.state === "in_review" ? "School review" : "Awaiting response",
        action_label: guardianTurn ? "Reply" : staffTurn ? "Review response" : "Open follow-up",
        href: context === "guardian" ? "#attendance-followups" : "#attendance-followups",
        source_id: row.id, occurs_at: `${row.attendance_date}T12:00:00.000Z`, due_at: dueAt,
      } satisfies HomeAction;
    });
  }

  private async staffEventHomeActions(user: AuthUser, schoolId: string, portal: "teacher" | "principal"): Promise<HomeAction[]> {
    const rows = (await sql<{ id: string; title: string; starts_at: Date; venue: string; role: string | null }>`
      SELECT event.id,event.title,event.starts_at,event.venue,staff.role
      FROM campus_events event
      LEFT JOIN campus_event_staff staff ON staff.event_id=event.id AND staff.user_id=${user.id}::uuid
      WHERE event.school_id=${schoolId}::uuid AND event.status='published' AND event.ends_at>=now()
        AND (${portal}='principal' OR staff.user_id IS NOT NULL)
      ORDER BY event.starts_at,event.id LIMIT 3
    `.execute(this.db)).rows;
    return rows.map((row) => ({
      id: `event-duty:${row.id}`,
      kind: "event_duty",
      priority: row.role ? "normal" : "info",
      title: row.title,
      detail: row.role
        ? `${row.role.replace("_", " ")} duty${row.venue ? ` at ${row.venue}` : ""}.`
        : `Upcoming school event${row.venue ? ` at ${row.venue}` : ""}.`,
      status_label: row.role ? "Assigned event duty" : "Upcoming event",
      action_label: row.role ? "Open duty" : "Review event",
      href: eventWorkHref(portal === "principal" ? "manage" : "assigned", row.id),
      source_id: row.id, occurs_at: new Date(row.starts_at).toISOString(), due_at: null,
    }));
  }

  async studentForUser(user: AuthUser, requestedId?: string, database: Db = this.db): Promise<StudentContext> {
    const result = await sql<StudentContext>`
      SELECT st.id, st.person_id, st.user_id, st.school_id, st.admission_number, st.date_of_birth,
        st.blood_group, st.emergency_contact, st.avatar_url, account.username, account.email,
        u.first_name, u.last_name, sc.name AS school_name, sc.code AS school_code,
        sc.timezone AS school_timezone
      FROM students st
      JOIN school_people u ON u.id = st.person_id
      LEFT JOIN users account ON account.id = st.user_id
      JOIN schools sc ON sc.id = st.school_id
      WHERE (${requestedId ?? null}::uuid IS NULL OR st.id = ${requestedId ?? null}::uuid)
        AND (${user.active_school_id ?? null}::uuid IS NULL OR st.school_id=${user.active_school_id ?? null}::uuid)
        AND (
          (st.user_id = ${user.id}::uuid AND EXISTS (
            SELECT 1 FROM school_memberships m WHERE m.user_id = ${user.id}::uuid
              AND m.school_id = st.school_id AND m.role = 'student' AND m.is_active
          ))
          OR EXISTS (
            SELECT 1 FROM parents p JOIN guardian_relationships gr ON gr.guardian_id = p.id
            JOIN school_memberships m ON m.user_id = p.user_id AND m.school_id = st.school_id
            WHERE p.user_id = ${user.id}::uuid AND gr.student_id = st.id
              AND m.role = 'guardian' AND m.is_active
          )
          OR EXISTS (
            SELECT 1 FROM school_memberships m WHERE m.user_id = ${user.id}::uuid
              AND m.school_id = st.school_id AND m.role = 'admin' AND m.is_active
          )
          OR EXISTS (
            SELECT 1
            FROM school_memberships m
            JOIN enrollments assigned_enrollment
              ON assigned_enrollment.student_id = st.id AND assigned_enrollment.is_active
            WHERE m.user_id = ${user.id}::uuid
              AND m.school_id = st.school_id AND m.role = 'staff' AND m.is_active
              AND (staff_has_class_permission(st.school_id,m.user_id,'attendance.view',assigned_enrollment.class_section_id)
                OR staff_has_class_permission(st.school_id,m.user_id,'followups.manage',assigned_enrollment.class_section_id))
          )
        )
      ORDER BY CASE WHEN st.user_id = ${user.id}::uuid THEN 0 ELSE 1 END,
        st.admission_number DESC, st.id
      LIMIT 1
    `.execute(database);
    const student = result.rows[0];
    if (!student) throw new NotFoundException("No accessible student matches this request.");
    return student;
  }

  async accessibleStudentDtos(user: AuthUser) {
    const ids = await sql<{ id: string }>`
      SELECT DISTINCT st.id FROM students st WHERE (${user.active_school_id ?? null}::uuid IS NULL OR st.school_id=${user.active_school_id ?? null}::uuid) AND (
        (st.user_id = ${user.id}::uuid AND EXISTS (SELECT 1 FROM school_memberships m WHERE m.user_id=${user.id}::uuid AND m.school_id=st.school_id AND m.role='student' AND m.is_active))
        OR EXISTS (SELECT 1 FROM parents p JOIN guardian_relationships gr ON gr.guardian_id=p.id JOIN school_memberships m ON m.user_id=p.user_id AND m.school_id=st.school_id AND m.role='guardian' AND m.is_active WHERE p.user_id=${user.id}::uuid AND gr.student_id=st.id)
        OR EXISTS (SELECT 1 FROM school_memberships m WHERE m.user_id=${user.id}::uuid AND m.school_id=st.school_id AND m.role='admin' AND m.is_active)
        OR EXISTS (
          SELECT 1
          FROM school_memberships m
          JOIN enrollments assigned_enrollment ON assigned_enrollment.student_id=st.id AND assigned_enrollment.is_active
          WHERE m.user_id=${user.id}::uuid AND m.school_id=st.school_id
            AND m.role='staff' AND m.is_active
            AND (staff_has_class_permission(st.school_id,m.user_id,'attendance.view',assigned_enrollment.class_section_id)
              OR staff_has_class_permission(st.school_id,m.user_id,'followups.manage',assigned_enrollment.class_section_id))
        )
      )
      ORDER BY st.id
    `.execute(this.db);
    return Promise.all(ids.rows.map(async (row) => this.studentDto(await this.studentForUser(user, row.id))));
  }

  async enrollment(studentId: string, onDate?: string): Promise<EnrollmentContext> {
    const now = executionNow();
    const result = await sql<EnrollmentContext>`
      SELECT e.id, e.class_section_id, e.term_id, e.roll_number, e.is_active,
        cs.grade, cs.section, cs.cohort_kind, cs.board, cs.room_number, t.academic_year, t.name AS term_name,
        cs.school_id, school.timezone AS school_timezone,
        (${now}::timestamptz AT TIME ZONE school.timezone)::date::text AS school_date,
        COALESCE(home.timezone,school.timezone) AS class_timezone,
        clock.today::text AS class_date,
        t.starts_on, t.ends_on, t.attendance_threshold
      FROM enrollments e JOIN class_sections cs ON cs.id=e.class_section_id
      JOIN academic_terms t ON t.id=e.term_id AND ${sameTeachingCalendar('cs','t')}
      JOIN schools school ON school.id=cs.school_id
      LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`cs.id`,{instant:sql`${now}`})}) home ON true
      CROSS JOIN LATERAL (SELECT (${now}::timestamptz AT TIME ZONE COALESCE(home.timezone,school.timezone))::date AS today) clock
      WHERE e.student_id=${studentId}::uuid AND e.is_active
      ORDER BY CASE WHEN COALESCE(${onDate ?? null}::date, clock.today)
        BETWEEN GREATEST(t.starts_on,e.enrolled_on) AND t.ends_on THEN 0 ELSE 1 END,
        t.starts_on DESC LIMIT 1
    `.execute(this.db);
    const enrollment = result.rows[0];
    if (!enrollment) throw new NotFoundException("The student has no active enrollment.");
    return enrollment;
  }

  async studentDto(student: StudentContext, knownEnrollment?: EnrollmentContext) {
    const enrollment = knownEnrollment ?? await this.enrollment(student.id);
    return {
      id: student.id,
      person: {id:student.person_id,first_name:student.first_name,last_name:student.last_name,display_name:`${student.first_name} ${student.last_name}`.trim()},
      account: student.user_id ? {id:student.user_id,username:student.username,email:student.email} : null,
      // Backwards-compatible display container. A null id means no login exists.
      user: {
        id: student.user_id, username: student.username, email: student.email,
        first_name: student.first_name, last_name: student.last_name,
        display_name: `${student.first_name} ${student.last_name}`.trim(), role: "student",
      },
      school: { id: student.school_id, name: student.school_name, code: student.school_code },
      admission_number: student.admission_number,
      date_of_birth: student.date_of_birth,
      blood_group: student.blood_group,
      emergency_contact: student.emergency_contact,
      avatar_url: student.avatar_url,
      current_enrollment: {
        id: enrollment.id, class_name: classLabel(enrollment),
        grade: enrollment.grade, section: enrollment.section, board: enrollment.board,
        room_number: enrollment.room_number, roll_number: enrollment.roll_number,
        is_active: enrollment.is_active,
        term: {
          id: enrollment.term_id, academic_year: enrollment.academic_year, name: enrollment.term_name,
          starts_on: enrollment.starts_on, ends_on: enrollment.ends_on,
          attendance_threshold: enrollment.attendance_threshold, is_active: true,
        },
      },
    };
  }

  async requireRole(user: AuthUser, student: StudentContext, role: "student" | "guardian" | "staff"): Promise<void> {
    let allowed = false;
    if (role === "student") {
      allowed = student.user_id === user.id && Boolean(await this.db.selectFrom("school_memberships").select("id")
        .where("user_id", "=", user.id).where("school_id", "=", student.school_id).where("role", "=", "student").where("is_active", "=", true).executeTakeFirst());
    } else if (role === "guardian") {
      const found = await sql<{ ok: boolean }>`SELECT true AS ok FROM parents p JOIN guardian_relationships gr ON gr.guardian_id=p.id JOIN school_memberships m ON m.user_id=p.user_id AND m.school_id=${student.school_id}::uuid WHERE p.user_id=${user.id}::uuid AND gr.student_id=${student.id}::uuid AND m.role='guardian' AND m.is_active LIMIT 1`.execute(this.db);
      allowed = Boolean(found.rows[0]?.ok);
    } else {
      allowed = Boolean(await this.db.selectFrom("school_memberships").select("id")
        .where("user_id", "=", user.id).where("school_id", "=", student.school_id)
        .where("role", "in", ["staff", "admin"]).where("is_active", "=", true).executeTakeFirst());
    }
    if (!allowed) throw new ForbiddenException(`An active ${role} membership is required for this operation.`);
  }

  async calendarDays(user: AuthUser, query: Record<string, string>) {
    const input = z.object({
      school_id: z.string().uuid(),
      from: z.string().date(),
      to: z.string().date(),
    }).refine((value) => value.from <= value.to, { message: "Calendar start must not follow its end." })
      .refine((value) => (new Date(`${value.to}T00:00:00`).getTime() - new Date(`${value.from}T00:00:00`).getTime()) / 86_400_000 <= 92, { message: "Calendar ranges cannot exceed 92 days." })
      .parse(query);
    const membership = await this.db.selectFrom("school_memberships").select("id")
      .where("user_id", "=", user.id).where("school_id", "=", input.school_id)
      .where("is_active", "=", true).executeTakeFirst();
    if (!membership) throw new ForbiddenException("An active school membership is required for this calendar.");
    return this.db.selectFrom("school_calendar_days").select([
      "id", "date", "is_instructional", "label", "kind", "reason", "revision",
    ])
      .where("school_id", "=", input.school_id).where("date", ">=", input.from).where("date", "<=", input.to)
      .orderBy("date").execute();
  }

  private async requireSchoolRole(user: AuthUser, roles: Array<"staff" | "admin">, schoolId?: string, database: Db = this.db) {
    let query = database.selectFrom("school_memberships").select(["id", "school_id", "role"])
      .where("user_id", "=", user.id).where("role", "in", roles).where("is_active", "=", true);
    const scopedSchoolId = schoolId ?? user.active_school_id;
    if (scopedSchoolId) query = query.where("school_id", "=", scopedSchoolId);
    const memberships = await query.orderBy("role").execute();
    if (!scopedSchoolId && new Set(memberships.map((m) => m.school_id)).size > 1) {
      throw new BadRequestException("Select an active school before opening this workspace.");
    }
    const membership = memberships[0];
    if (!membership) throw new ForbiddenException(`An active ${roles.join(" or ")} membership is required.`);
    return membership;
  }

  private async schoolLocalDate(schoolId: string,database:Db=this.db): Promise<string> {
    const school = await database.selectFrom("schools").select(["id", "timezone"])
      .where("id", "=", schoolId).executeTakeFirst();
    if (!school) throw new NotFoundException("School not found.");
    if (this.executionClock) {
      return this.executionClock.institutionDate({ institution_id: school.id, time_zone: school.timezone });
    }
    const result = await sql<{ date: string }>`SELECT (${executionNow()}::timestamptz AT TIME ZONE ${school.timezone})::date::text AS date`.execute(database);
    return result.rows[0]!.date;
  }

  async attendanceSummary(studentId: string, term: EnrollmentContext): Promise<{ total: number; present: number; absent: number; late: number; excused: number; half_day: number; percentage: number }> {
    const result = await sql<{ total: string; present: string; absent: string; late: string; excused: string; half_day: string }>`
      SELECT count(*) FILTER (WHERE status <> 'excused')::text AS total,
        count(*) FILTER (WHERE status='present')::text AS present,
        count(*) FILTER (WHERE status='absent')::text AS absent,
        count(*) FILTER (WHERE status='late')::text AS late,
        count(*) FILTER (WHERE status='excused')::text AS excused,
        count(*) FILTER (WHERE status='half_day')::text AS half_day
      FROM attendance_records WHERE student_id=${studentId}::uuid
        AND date BETWEEN ${term.starts_on}::date AND LEAST(${term.ends_on}::date, ${term.class_date}::date)
    `.execute(this.db);
    const row = result.rows[0] ?? { total: "0", present: "0", absent: "0", late: "0", excused: "0", half_day: "0" };
    const values = { total: Number(row.total), present: Number(row.present), absent: Number(row.absent), late: Number(row.late), excused: Number(row.excused), half_day: Number(row.half_day) };
    const attended = values.present + values.late + values.half_day * 0.5;
    return { ...values, percentage: values.total ? Math.round(attended * 10_000 / values.total) / 100 : 0 };
  }

  async attendanceRecords(studentId: string, term?: EnrollmentContext) {
    let query = this.db.selectFrom("attendance_records").selectAll().where("student_id", "=", studentId);
    if (term) query = query.where("date", ">=", term.starts_on)
      .where("date", "<=", term.ends_on).where("date", "<=", term.class_date);
    const rows = await query.orderBy("date", "desc").execute();
    return rows.map((row) => ({ ...row, status_label: row.status.replace("_", " ").replace(/^./, (value) => value.toUpperCase()) }));
  }

  async latestGate(studentId: string, date?: string) {
    let query = this.db.selectFrom("gate_events").selectAll()
      .where("student_id", "=", studentId)
      .where("occurred_at", "<=", executionNow())
      .where(sql<boolean>`gate_movement_is_effective(id,NULL,${executionNow()})`);
    if (date) query = query.where(sql<boolean>`occurred_at::date = ${date}::date`);
    const row = await query.orderBy("occurred_at", "desc").executeTakeFirst();
    return row ? { ...row, direction_label: row.direction === "in" ? "Entry" : "Exit" } : null;
  }

  async dbGateEvents(studentId: string) {
    const asOf = executionNow();
    const rows = await this.db.selectFrom("gate_events as event").selectAll("event")
      .leftJoin("gate_movement_corrections as correction", join => join.onRef("correction.student_event_id", "=", "event.id")
        .on("correction.recorded_at", "<=", asOf))
      .select("correction.recorded_at as corrected_at").where("event.student_id", "=", studentId)
      .where("event.occurred_at", "<=", asOf).orderBy("event.occurred_at", "desc").limit(100).execute();
    return rows.map((row) => ({ ...row, direction_label: row.corrected_at ? "Entry corrected" : row.direction === "in" ? "Entry" : "Exit" }));
  }

  async subjectAttendance(studentId: string, termId: string) {
    const result = await sql<any>`
      SELECT sa.id, sa.classes_held, sa.classes_attended, sa.classes_excused,
        CASE WHEN sa.classes_held-sa.classes_excused=0 THEN 0 ELSE round(sa.classes_attended*100.0/(sa.classes_held-sa.classes_excused), 2) END AS percentage,
        s.id AS subject_id, s.code, s.name, s.short_name, s.color, s.icon,
        next_slot.room, next_slot.weekday AS next_weekday, next_slot.starts_at AS next_starts_at,
        next_slot.teacher_user_id, next_slot.teacher_first_name, next_slot.teacher_last_name,
        next_slot.teacher_designation
      FROM subject_attendance sa
      JOIN subjects s ON s.id=sa.subject_id
      JOIN students subject_student ON subject_student.id=sa.student_id
      JOIN schools subject_school ON subject_school.id=subject_student.school_id
      LEFT JOIN LATERAL (
        SELECT ts.room, ts.weekday, ts.starts_at, ts.teacher_user_id, ts.teacher_designation,
          u.first_name AS teacher_first_name, u.last_name AS teacher_last_name
        FROM enrollments e
        JOIN timetable_slots ts ON ts.class_section_id=e.class_section_id
          AND ts.term_id=e.term_id AND ts.subject_id=sa.subject_id
        LEFT JOIN users u ON u.id=ts.teacher_user_id
        WHERE e.student_id=sa.student_id AND e.term_id=sa.term_id AND e.is_active
        ORDER BY CASE
          WHEN ts.weekday=extract(isodow FROM current_timestamp AT TIME ZONE subject_school.timezone)::int
            AND ts.starts_at > (current_timestamp AT TIME ZONE subject_school.timezone)::time THEN 0
          WHEN ts.weekday > extract(isodow FROM current_timestamp AT TIME ZONE subject_school.timezone)::int
            THEN ts.weekday-extract(isodow FROM current_timestamp AT TIME ZONE subject_school.timezone)::int
          ELSE 7-extract(isodow FROM current_timestamp AT TIME ZONE subject_school.timezone)::int+ts.weekday
        END, ts.starts_at
        LIMIT 1
      ) next_slot ON true
      WHERE sa.student_id=${studentId}::uuid AND sa.term_id=${termId}::uuid ORDER BY s.name
    `.execute(this.db);
    return result.rows.map((row) => ({
      id: row.id,
      subject: { id: row.subject_id, code: row.code, name: row.name, short_name: row.short_name, color: row.color, icon: row.icon },
      classes_held: row.classes_held, classes_attended: row.classes_attended,
      classes_excused: row.classes_excused, percentage: row.percentage,
      room: row.room || null,
      teacher: row.teacher_user_id ? {
        id: row.teacher_user_id,
        name: `${row.teacher_first_name} ${row.teacher_last_name}`.trim(),
        designation: row.teacher_designation,
      } : null,
      next_class: row.next_weekday ? {
        weekday: Number(row.next_weekday),
        weekday_label: weekdayLabels[Number(row.next_weekday)],
        starts_at: row.next_starts_at,
      } : null,
    }));
  }

  async classAttendanceRanking(studentId: string, enrollment: EnrollmentContext) {
    const result = await sql<any>`
      WITH attendance_scores AS (
        SELECT st.id AS student_id, st.avatar_url, e.roll_number, u.first_name, u.last_name,
          count(ar.id) FILTER (WHERE ar.status <> 'excused')::int AS recorded_days,
          array_agg(ar.status ORDER BY ar.date DESC) FILTER (WHERE ar.id IS NOT NULL AND ar.status <> 'excused') AS recent_statuses,
          COALESCE(sum(CASE
            WHEN ar.status IN ('present','late') THEN 1.0
            WHEN ar.status='half_day' THEN 0.5
            ELSE 0.0
          END), 0)::numeric AS attendance_points
        FROM enrollments e
        JOIN students st ON st.id=e.student_id
        JOIN school_people u ON u.id=st.person_id
        LEFT JOIN attendance_records ar ON ar.student_id=st.id
          AND ar.date BETWEEN ${enrollment.starts_on}::date AND LEAST(${enrollment.ends_on}::date, ${enrollment.class_date}::date)
        WHERE e.class_section_id=${enrollment.class_section_id}::uuid
          AND e.term_id=${enrollment.term_id}::uuid AND e.is_active
        GROUP BY st.id, st.avatar_url, e.roll_number, u.first_name, u.last_name
      ), eligible_scores AS (
        SELECT *, round(attendance_points * 100.0 / NULLIF(recorded_days, 0), 2) AS percentage
        FROM attendance_scores WHERE recorded_days >= 5
      ), ranked AS (
        SELECT *, dense_rank() OVER (
          ORDER BY percentage DESC, attendance_points DESC, recorded_days DESC
        )::int AS rank
        FROM eligible_scores
      )
      SELECT attendance_scores.*,
        round(attendance_scores.attendance_points * 100.0 / NULLIF(attendance_scores.recorded_days, 0), 2) AS percentage,
        ranked.rank
      FROM attendance_scores LEFT JOIN ranked ON ranked.student_id=attendance_scores.student_id
      ORDER BY ranked.rank NULLS LAST, attendance_scores.roll_number
    `.execute(this.db);
    const rows = result.rows.map((row) => {
      const recentStatuses = (row.recent_statuses ?? []) as string[];
      const firstMissedDay = recentStatuses.findIndex((status) => !["present", "late"].includes(status));
      return {
        student_id: row.student_id,
        avatar_url: row.avatar_url || null,
        rank: row.rank == null ? null : Number(row.rank),
        name: row.student_id === studentId
          ? `${row.first_name} ${row.last_name}`.trim()
          : `${row.first_name} ${String(row.last_name ?? "").slice(0, 1)}.`.trim(),
        attended: Number(row.attendance_points),
        held: Number(row.recorded_days),
        streak: firstMissedDay === -1 ? recentStatuses.length : firstMissedDay,
        percentage: row.percentage == null ? null : Number(row.percentage),
      };
    });
    const eligible = rows.filter((row) => row.rank !== null);
    const current = eligible.find((row) => row.student_id === studentId);
    const published = eligible.length > 1 && Boolean(current);
    return {
      published,
      as_of: enrollment.class_date,
      cohort_size: eligible.length,
      minimum_recorded_days: 5,
      methodology: "Daily attendance points: present or late = 1, half day = 0.5, absent = 0, and excused leave is excluded; ranked by percentage, then attendance points and recorded days.",
      current_rank: current?.rank ?? null,
      current_streak: current?.streak ?? 0,
      leaders: eligible.slice(0, 3).map((row) => ({
        rank: row.rank,
        name: row.name,
        avatar_url: row.avatar_url,
        attended: row.attended,
        held: row.held,
        streak: row.streak,
        percentage: row.percentage,
      })),
      students: published ? rows.map((row) => ({
        rank: row.rank,
        name: row.name,
        avatar_url: row.avatar_url,
        attended: row.attended,
        held: row.held,
        streak: row.streak,
        percentage: row.percentage,
        is_current: row.student_id === studentId,
      })) : [],
    };
  }

  async timetable(enrollment: Pick<EnrollmentContext, "class_section_id" | "term_id">, weekday?: number, date?: string,database:Db=this.db, locationSchool?: string) {
    const includeCampus = locationSchool && date;
    const result = await sql<any>`
      SELECT ts.*, s.code, s.name AS subject_name, s.short_name, s.color AS subject_color, s.icon AS subject_icon,
        u.first_name AS teacher_first_name, u.last_name AS teacher_last_name
        ${includeCampus ? sql`,period_campus.id AS campus_id,period_campus.name AS campus_name` : sql``}
      FROM ${date?sql`effective_school_schedule((SELECT school_id FROM class_sections WHERE id=${enrollment.class_section_id}::uuid),${date}::date)`:sql`timetable_slots`} ts LEFT JOIN subjects s ON s.id=ts.subject_id
      LEFT JOIN users u ON u.id=ts.teacher_user_id
      ${locationSchool && date ? timetablePeriodCampus(locationSchool, sql`${date}::date`, 'ts') : sql``}
      WHERE ts.class_section_id=${enrollment.class_section_id}::uuid AND ts.term_id=${enrollment.term_id}::uuid
        AND (${weekday ?? null}::smallint IS NULL OR ts.weekday=${weekday ?? null}::smallint)
      ORDER BY ts.weekday, ts.period_number
    `.execute(database);
    return result.rows.map((row) => ({
      id: row.id, weekday: row.weekday, weekday_label: weekdayLabels[row.weekday],
      period_number: row.period_number, starts_at: row.starts_at, ends_at: row.ends_at,
      slot_type: row.slot_type, slot_type_label: String(row.slot_type).replace(/^./, (v: string) => v.toUpperCase()),
      display_title: row.day_plan_id?row.title:row.subject_name ?? row.title, title: row.title, room: row.room,
      subject: row.subject_id ? { id: row.subject_id, code: row.code, name: row.subject_name, short_name: row.short_name, color: row.subject_color, icon: row.subject_icon } : null,
      teacher: row.teacher_user_id ? { id: row.teacher_user_id, name: `${row.teacher_first_name} ${row.teacher_last_name}`.trim(), designation: row.teacher_designation } : null,
      cancelled: row.cancelled ?? false, materials: row.materials ?? [], day_plan_id: row.day_plan_id ?? null,
      plan_version: row.plan_version ?? null, notice: row.notice ?? '', date: date ?? null,
      ...(includeCampus ? { campus_id: row.campus_id as string | null, campus_name: row.campus_name as string | null } : {}),
    }));
  }

  async dayPlanSummary(classId:string,date:string){
    return (await sql`SELECT d.id,d.date,d.published_version AS version,v.notice,v.published_at,
      (SELECT count(*)::int FROM day_plan_periods p WHERE p.plan_id=d.id AND p.version=d.published_version AND p.cancelled) AS cancelled_periods
      FROM day_plans d JOIN day_plan_versions v ON v.plan_id=d.id AND v.version=d.published_version
      WHERE d.class_section_id=${classId}::uuid AND d.date=${date}::date`.execute(this.db)).rows[0]??null;
  }

  async scheduleSource(classId:string,termId:string,date:string){
    return (await sql<{id:string;revision:number;starts_on:string;ends_on:string}>`
      SELECT version.id,version.revision,version.starts_on,version.ends_on
      FROM schedule_versions version
      WHERE version.class_section_id=${classId}::uuid AND version.term_id=${termId}::uuid
        AND version.state='published' AND version.planning_origin='academic'
        AND ${date}::date BETWEEN version.starts_on AND version.ends_on
      ORDER BY version.baseline ASC,version.starts_on DESC LIMIT 1
    `.execute(this.db)).rows[0]??null;
  }

  async diaryItems(studentId: string, enrollment: Pick<EnrollmentContext,"class_section_id"|"term_id">, dateFrom?: string, dateTo?: string, itemId?: string, database:Db=this.db) {
    const result = await sql<any>`
      SELECT di.*, s.id AS subject_join_id, s.name AS subject_name, s.short_name,
        completion.completed_at,
        au.first_name AS author_first_name, au.last_name AS author_last_name,
        EXISTS(SELECT 1 FROM diary_acknowledgements da WHERE da.item_id=di.id AND da.student_id=${studentId}::uuid) AS acknowledged
      FROM diary_items di
      LEFT JOIN subjects s ON s.id=di.subject_id
      LEFT JOIN homework_completions completion ON completion.item_id=di.id AND completion.student_id=${studentId}::uuid
      JOIN users au ON au.id=di.author_id
      WHERE di.class_section_id=${enrollment.class_section_id}::uuid AND di.term_id=${enrollment.term_id}::uuid
        AND di.published_at <= ${executionNow()}
        AND (${itemId ?? null}::uuid IS NULL OR di.id=${itemId ?? null}::uuid)
        AND (${dateFrom ?? null}::date IS NULL OR di.date >= ${dateFrom ?? null}::date)
        AND (${dateTo ?? null}::date IS NULL OR di.date <= ${dateTo ?? null}::date)
      ORDER BY di.date DESC, di.created_at DESC LIMIT 200
    `.execute(database);
    const items = [];
    for (const row of result.rows) {
      const notes = await sql<any>`
        SELECT dn.id, dn.body, dn.created_at, u.first_name, u.last_name
        FROM diary_notes dn JOIN users u ON u.id=dn.author_id
        WHERE dn.item_id=${row.id}::uuid AND dn.student_id=${studentId}::uuid ORDER BY dn.created_at DESC,dn.id DESC LIMIT 100
      `.execute(database);
      items.push({
        id: row.id, date: row.date, item_type: row.item_type,
        item_type_label: String(row.item_type).replace(/^./, (value: string) => value.toUpperCase()),
        subject: row.subject_join_id ? { id: row.subject_join_id, name: row.subject_name, short_name: row.short_name } : null,
        title: row.title, body: row.body,
        author_name: `${row.author_first_name} ${row.author_last_name}`.trim(), due_at: row.due_at,
        requires_acknowledgement: row.requires_acknowledgement, acknowledged: row.acknowledged,
        published_at: row.published_at,
        completed: row.item_type === 'homework' ? Boolean(row.completed_at) : null,
        completed_at: row.item_type === 'homework' ? row.completed_at ?? null : null,
        notes: notes.rows.reverse().map((note) => ({ id: note.id, author_name: `${note.first_name} ${note.last_name}`.trim(), body: note.body, created_at: note.created_at })),
      });
    }
    return items;
  }

  async exactDiaryItem(user: AuthUser, itemId: string, studentId?: string) {
    z.string().uuid().parse(itemId);
    const student = await this.studentForUser(user, studentId);
    const practice=this.classPractice;
    if(!practice)throw new ConflictException("The current Diary authorization adapter is unavailable.");
    return this.db.transaction().execute(async tx=>{
      const { item: source, enrollmentId } = await practice.authorizeLearnerDiaryContext(tx, user, itemId, student.id);
      const items = await this.diaryItems(student.id, source, undefined, undefined, itemId, tx);
      if (!items[0]) throw new NotFoundException("This diary item is unavailable in your current class.");
      const acknowledgement = source.requires_acknowledgement
        ? { acknowledgement_source_revision: diaryAcknowledgementRevision(source) } : {};
      const noteSource = { note_source_revision: diaryNoteSourceRevision(source, student.id, enrollmentId) };
      return source.item_type === "homework"
        ? { ...items[0], ...acknowledgement, ...noteSource, ...await practice.completionBasis(tx, source.school_id, itemId, student.id) }
        : { ...items[0], ...acknowledgement, ...noteSource, completion_revision: undefined };
    });
  }

  async contacts(schoolId: string) {
    return this.db.selectFrom("school_contacts").select(["id", "label", "name", "phone", "email", "availability"])
      .where("school_id", "=", schoolId).orderBy("priority").limit(5).execute();
  }

  async leaveDto(leaveId: string, request?: FastifyRequest) {
    const result = await sql<any>`
      SELECT lr.*, ru.first_name AS requester_first, ru.last_name AS requester_last,
        gu.first_name AS guardian_first, gu.last_name AS guardian_last,
        du.first_name AS decider_first, du.last_name AS decider_last,
        COALESCE(su.first_name, sp.first_name, '') AS student_first, COALESCE(su.last_name, sp.last_name, '') AS student_last,
        st.admission_number, st.avatar_url AS student_avatar,
        CASE WHEN cs.id IS NOT NULL THEN academic_class_label(cs.cohort_kind,cs.grade,cs.section) END AS class_name
      FROM leave_requests lr JOIN users ru ON ru.id=lr.requested_by
      JOIN students st ON st.id=lr.student_id
      LEFT JOIN users su ON su.id=st.user_id
      LEFT JOIN school_people sp ON sp.id=st.id
      LEFT JOIN enrollments e ON e.student_id=st.id AND e.term_id=lr.term_id AND e.is_active
      LEFT JOIN class_sections cs ON cs.id=e.class_section_id
      LEFT JOIN users gu ON gu.id=lr.guardian_authorized_by
      LEFT JOIN users du ON du.id=lr.decided_by WHERE lr.id=${leaveId}::uuid
    `.execute(this.db);
    const row = result.rows[0];
    if (!row) throw new NotFoundException("Leave request not found.");
    const [documents, audits] = await Promise.all([
      this.db.selectFrom("leave_documents").selectAll()
        .where("leave_request_id", "=", leaveId).orderBy("created_at").execute(),
      sql<any>`
        SELECT la.*, u.first_name, u.last_name FROM leave_audits la JOIN users u ON u.id=la.actor_id
        WHERE la.leave_request_id=${leaveId}::uuid ORDER BY la.created_at,
          CASE la.action WHEN 'submitted' THEN 0 WHEN 'document_added' THEN 1 WHEN 'clarification_requested' THEN 2 WHEN 'authorized' THEN 3 WHEN 'declined' THEN 3 WHEN 'approved' THEN 4 WHEN 'rejected' THEN 4 WHEN 'withdrawn' THEN 5 ELSE 9 END,
          la.id
      `.execute(this.db),
    ]);
    const origin = request ? `${request.protocol}://${request.headers.host}` : "";
    return {
      id: row.id, student_id: row.student_id, term_id: row.term_id,
      student: {
        id: row.student_id, name: `${row.student_first} ${row.student_last}`.trim(), display_name: `${row.student_first} ${row.student_last}`.trim(),
        admission_number: row.admission_number, avatar_url: row.student_avatar,
        class_name: row.class_name,
      },
      class_name: row.class_name,
      category: row.category, category_label: categoryLabels[row.category] ?? row.category,
      starts_on: dateOnly(row.starts_on), ends_on: dateOnly(row.ends_on),
      duration_days: daysInclusive(row.starts_on, row.ends_on), reason: row.reason,
      status: row.status, status_label: statusLabels[row.status] ?? row.status,
      requested_by_name: `${row.requester_first} ${row.requester_last}`.trim(), submitted_at: row.submitted_at,
      guardian_authorized_by_name: row.guardian_authorized_by ? `${row.guardian_first} ${row.guardian_last}`.trim() : null,
      guardian_authorized_at: row.guardian_authorized_at,
      decided_by_name: row.decided_by ? `${row.decider_first} ${row.decider_last}`.trim() : null,
      decided_at: row.decided_at,
      documents: documents.map((document) => ({
        id: document.id, original_name: document.original_name, content_type: document.content_type,
        size_bytes: document.size_bytes,
        file_url: `${origin}/api/v1/leave-requests/${leaveId}/documents/${document.id}/download/`,
        created_at: document.created_at,
      })),
      audit_log: audits.rows.map((audit) => ({
        id: audit.id, action: audit.action, action_label: actionLabels[audit.action] ?? audit.action,
        from_status: audit.from_status, to_status: audit.to_status, note: audit.note,
        actor_name: `${audit.first_name} ${audit.last_name}`.trim(), created_at: audit.created_at,
      })),
      created_at: row.created_at, updated_at: row.updated_at,
    };
  }

  async leaveForUser(user: AuthUser, leaveId: string) {
    const row = await this.db.selectFrom("leave_requests").select(["id", "student_id", "status", "requested_by"])
      .where("id", "=", leaveId).executeTakeFirst();
    if (!row) throw new NotFoundException("Leave request not found.");
    const student = await this.studentForUser(user, row.student_id);
    return { leave: row, student };
  }

  async leaveList(user: AuthUser, studentId?: string, status?: string, request?: FastifyRequest) {
    const valid = ["draft", "pending_guardian", "authorized", "declined", "school_approved", "school_rejected", "withdrawn"];
    if (status && !valid.includes(status)) throw new BadRequestException("Unknown leave status.");
    let query = this.db.selectFrom("leave_requests").select("id");
    // Staff and leadership see the whole school's queue unless they ask for one student;
    // students and guardians are always scoped to a student they may see.
    const staff = studentId ? null : await this.db.selectFrom("school_memberships").select("school_id")
      .where("user_id", "=", user.id).where("role", "in", ["staff", "admin"]).where("is_active", "=", true).executeTakeFirst();
    if (staff) {
      query = query.where("student_id", "in", this.db.selectFrom("students").select("id").where("school_id", "=", staff.school_id));
    } else {
      const student = await this.studentForUser(user, studentId);
      query = query.where("student_id", "=", student.id);
    }
    if (status) query = query.where("status", "=", status as LeaveStatus);
    const rows = await query.orderBy("created_at", "desc").limit(200).execute();
    return Promise.all(rows.map((row) => this.leaveDto(row.id, request)));
  }

  private validateUpload(upload: UploadInput): void {
    if (!["application/pdf", "image/jpeg", "image/png"].includes(upload.mimetype)) {
      throw new BadRequestException("Only PDF, JPEG, and PNG documents are accepted.");
    }
    if (upload.data.byteLength > 10 * 1024 * 1024) throw new BadRequestException("File must not exceed 10 MB.");
    if (!upload.data.byteLength) throw new BadRequestException("The uploaded document is empty.");
  }

  private async guardianRelationship(db: Db, userId: string, studentId: string, lock = false) {
    const result = await sql<{ id: string; can_authorize_leave: boolean; relationship: string }>`
      SELECT gr.id, guardian_may_sign_leave(gr,(clock_timestamp() AT TIME ZONE sc.timezone)::date) AS can_authorize_leave, gr.relationship FROM guardian_relationships gr
      JOIN parents p ON p.id=gr.guardian_id JOIN students st ON st.id=gr.student_id
      JOIN school_memberships m ON m.user_id=p.user_id AND m.school_id=st.school_id
      JOIN schools sc ON sc.id=st.school_id JOIN users u ON u.id=p.user_id AND u.is_active
      WHERE p.user_id=${userId}::uuid AND gr.student_id=${studentId}::uuid
        AND m.role='guardian' AND m.is_active LIMIT 1 ${lock ? sql`FOR SHARE OF gr,m,u` : sql``}
    `.execute(db);
    return result.rows[0] ?? null;
  }

  private async addLeaveAudit(db: Db, leaveId: string, actorId: string, action: any, fromStatus: string, toStatus: string, note = "") {
    await db.insertInto("leave_audits").values({ leave_request_id: leaveId, actor_id: actorId, action, from_status: fromStatus, to_status: toStatus, note: note.slice(0, 500) }).execute();
  }

  private async notify(db: Db, recipientId: string | null, input: {
    title: string;
    body: string;
    link: string;
    metadata: Record<string, unknown>;
    attention?: {
      schoolId: string;
      studentId: string;
      sourceId: string;
      sourceRevision: number;
      topicKey: string;
      portal: "parent";
    };
  }) {
    if (!recipientId) return; // A school person without an account cannot receive an app notification.
    await db.insertInto("notifications").values({
      recipient_id: recipientId,
      kind: "leave",
      title: input.title,
      body: input.body.slice(0, 500),
      link: input.link,
      metadata: input.metadata,
      read_at: null,
      ...(input.attention ? {
        attention_eligible: true,
        attention_school_id: input.attention.schoolId,
        attention_student_id: input.attention.studentId,
        attention_portal: input.attention.portal,
        attention_module: "leave" as const,
        attention_source_kind: "student_leave_decision" as const,
        attention_source_id: input.attention.sourceId,
        attention_source_revision: input.attention.sourceRevision,
        attention_topic_key: input.attention.topicKey,
      } : {}),
    }).execute();
  }

  private async leaveEventAudience(db: Db, student: StudentContext): Promise<string[]> {
    const result = await sql<{ user_id: string }>`
      SELECT DISTINCT audience.user_id FROM (
        SELECT ${student.user_id}::uuid AS user_id
        UNION
        SELECT p.user_id
        FROM guardian_relationships gr
        JOIN parents p ON p.id=gr.guardian_id
        JOIN users u ON u.id=p.user_id AND u.is_active
        JOIN school_memberships m ON m.user_id=p.user_id
          AND m.school_id=${student.school_id}::uuid AND m.role='guardian' AND m.is_active
        WHERE gr.student_id=${student.id}::uuid
        UNION
        SELECT m.user_id
        FROM school_memberships m
        JOIN users u ON u.id=m.user_id AND u.is_active
        WHERE m.school_id=${student.school_id}::uuid AND m.is_active
          AND (m.role='admin' OR (m.role='staff' AND EXISTS (
            SELECT 1
            FROM enrollments e
            JOIN timetable_slots slot ON slot.class_section_id=e.class_section_id
              AND slot.term_id=e.term_id AND slot.teacher_user_id=m.user_id
            WHERE e.student_id=${student.id}::uuid AND e.is_active
          )))
      ) audience WHERE audience.user_id IS NOT NULL
    `.execute(db);
    return result.rows.map((row) => row.user_id);
  }

  private async enqueueLeaveUpdate(db: Db, input: {
    student: StudentContext;
    leaveId: string;
    requestId: string;
    action: string;
    status: LeaveStatus;
    changedAttendanceDates?: string[];
  }): Promise<void> {
    const changedAttendanceDates = input.changedAttendanceDates ?? [];
    const refresh = [
      "student.leave", "student.home", "parent.leave", "parent.home",
      "notifications", "attention", "teacher.home", "principal.home",
      ...(changedAttendanceDates.length
        ? ["student.attendance", "parent.attendance", "teacher.attendance", "principal.attendance"]
        : []),
    ];
    await this.events.enqueueUserEvent(db, {
      schoolId: input.student.school_id,
      eventType: "leave.updated",
      aggregateType: "leave_request",
      aggregateId: input.leaveId,
      audienceUserIds: await this.leaveEventAudience(db, input.student),
      payload: {
        leave_request_id: input.leaveId,
        student_id: input.student.id,
        action: input.action,
        status: input.status,
        changed_attendance_dates: changedAttendanceDates,
        refresh,
      },
      idempotencyKey: `leave:${input.requestId}:${input.leaveId}:${input.action}:${input.status}`,
    });
  }

  private async leaveConstraints(termId: string) {
    const policy = await this.db.selectFrom("attendance_policies")
      .select("medical_document_after_days")
      .where("term_id", "=", termId)
      .executeTakeFirst();
    return {
      max_duration_days: 31,
      medical_document_after_days: policy?.medical_document_after_days ?? null,
      accepted_documents: ["application/pdf", "image/jpeg", "image/png"],
      max_document_size_bytes: 10 * 1024 * 1024,
    };
  }

  async createLeave(user: AuthUser, body: unknown, upload: UploadInput | undefined, request: FastifyRequest) {
    const data = leaveSchema.parse(body);
    const duration = daysInclusive(data.starts_on, data.ends_on);
    if (duration < 1) throw new BadRequestException("Leave must end on or after its start date.");
    if (duration > 31) throw new BadRequestException("A single leave request cannot exceed 31 calendar days.");
    if (upload) this.validateUpload(upload);
    const student = await this.studentForUser(user, data.student_id);
    const self = student.user_id === user.id;
    const guardian = await this.guardianRelationship(this.db, user.id, student.id);
    if (!self && !guardian) throw new ForbiddenException("Only the student or a linked guardian may submit this leave request.");
    const termResult = await sql<{ id: string }>`
      SELECT term.id
      FROM academic_terms term
      JOIN enrollments enrollment ON enrollment.term_id=term.id
        AND enrollment.student_id=${student.id}::uuid AND enrollment.is_active
      WHERE term.school_id=${student.school_id}::uuid
        AND term.starts_on <= ${data.starts_on}::date
        AND term.ends_on >= ${data.ends_on}::date
      ORDER BY term.is_active DESC, term.starts_on DESC
      LIMIT 1
    `.execute(this.db);
    const termId = termResult.rows[0]?.id;
    if (!termId) throw new BadRequestException("The full leave range must fall inside an active enrollment term.");
    const constraints = await this.leaveConstraints(termId);
    const medicalDocumentAfterDays = constraints.medical_document_after_days;
    if (data.category === "medical" && medicalDocumentAfterDays !== null && duration > medicalDocumentAfterDays && !upload) {
      throw new BadRequestException(
        `A supporting document is required for medical leave longer than ${medicalDocumentAfterDays} calendar days.`,
      );
    }

    let temporaryPath: string | undefined;
    let finalPath: string | undefined;
    let storageKey: string | undefined;
    if (upload) {
      await mkdir(config().uploadDir, { recursive: true, mode: 0o750 });
      const extension = [".pdf", ".jpg", ".jpeg", ".png"].includes(extname(upload.filename).toLowerCase()) ? extname(upload.filename).toLowerCase() : "";
      storageKey = `${randomUUID()}${extension}`;
      temporaryPath = join(config().uploadDir, `.${storageKey}.pending`);
      finalPath = join(config().uploadDir, storageKey);
      await writeFile(temporaryPath, upload.data, { flag: "wx", mode: 0o640 });
    }
    const requestId = (request as AuthenticatedRequest).requestId ?? randomUUID();
    try {
      const leaveId = await this.db.transaction().execute(async (trx) => {
        const currentGuardian = await this.guardianRelationship(trx, user.id, student.id, true);
        if (!self && !currentGuardian) throw new ForbiddenException("Your guardian access is no longer active.");
        const leave = await trx.insertInto("leave_requests").values({
          student_id: student.id, term_id: termId, requested_by: user.id, category: data.category,
          starts_on: data.starts_on, ends_on: data.ends_on, reason: data.reason,
          status: "pending_guardian", submitted_at: executionNow(), guardian_authorized_by: null,
          guardian_authorized_at: null, decided_by: null, decided_at: null,
        }).returning("id").executeTakeFirstOrThrow();
        await this.addLeaveAudit(trx, leave.id, user.id, "submitted", "draft", "pending_guardian", guardian ? "Leave request submitted by a guardian." : "Leave request submitted for guardian authorization.");
        let status: LeaveStatus = "pending_guardian";
        if (currentGuardian?.can_authorize_leave) {
          status = "authorized";
          await trx.updateTable("leave_requests").set({ status, guardian_authorized_by: user.id, guardian_authorized_at: executionNow(), updated_at: executionNow() }).where("id", "=", leave.id).execute();
          await this.addLeaveAudit(trx, leave.id, user.id, "authorized", "pending_guardian", status, "Guardian submitted and authorized the leave request.");
          await this.notify(trx, student.user_id, { title: "Leave request ready for school review", body: `${user.first_name} ${user.last_name} submitted and authorized the request; it is ready for school review.`, link: `/areas/attendance/leave?scope=self&student_id=${student.id}&leave_id=${leave.id}`, metadata: { leave_request_id: leave.id, student_id: student.id } });
        } else {
          const guardians = await sql<{ user_id: string }>`
            SELECT DISTINCT p.user_id
            FROM parents p
            JOIN guardian_relationships gr ON gr.guardian_id=p.id
            JOIN users u ON u.id=p.user_id AND u.is_active
            JOIN school_memberships m ON m.user_id=p.user_id
              AND m.school_id=${student.school_id}::uuid
              AND m.role='guardian' AND m.is_active
            JOIN schools sc ON sc.id=gr.school_id
            WHERE gr.student_id=${student.id}::uuid AND guardian_may_sign_leave(gr,(clock_timestamp() AT TIME ZONE sc.timezone)::date)
          `.execute(trx);
          for (const recipient of guardians.rows) await this.notify(trx, recipient.user_id, {
            title: "Leave authorization required",
            body: `${student.first_name} ${student.last_name} submitted a ${duration}-day leave request.`,
            link: `/areas/attendance/leave?scope=dependent&student_id=${student.id}&leave_id=${leave.id}`,
            metadata: { leave_request_id: leave.id, student_id: student.id },
          });
        }
        if (upload && storageKey && temporaryPath && finalPath) {
          await rename(temporaryPath, finalPath);
          temporaryPath = undefined;
          await trx.insertInto("leave_documents").values({ leave_request_id: leave.id, storage_key: storageKey, original_name: upload.filename.slice(0, 255), content_type: upload.mimetype, size_bytes: upload.data.byteLength, uploaded_by: user.id }).execute();
          await this.addLeaveAudit(trx, leave.id, user.id, "document_added", status, status, `Added ${upload.filename}`);
        }
        await this.enqueueLeaveUpdate(trx, {
          student, leaveId: leave.id, requestId, action: "created", status,
        });
        return leave.id;
      });
      return await this.leaveDto(leaveId, request);
    } catch (error) {
      if (temporaryPath) await unlink(temporaryPath).catch(() => undefined);
      if (finalPath) await unlink(finalPath).catch(() => undefined);
      throw error;
    }
  }

  async addLeaveDocument(user: AuthUser, leaveId: string, upload: UploadInput, request: FastifyRequest) {
    this.validateUpload(upload);
    const scoped = await this.leaveForUser(user, leaveId);
    const self = scoped.student.user_id === user.id;
    const guardian = await this.guardianRelationship(this.db, user.id, scoped.student.id);
    if (!self && !guardian) throw new ForbiddenException("Only the student or a linked guardian may add leave documents.");
    if (!["draft", "pending_guardian", "authorized"].includes(scoped.leave.status)) throw new BadRequestException("Documents cannot be added to a closed leave request.");
    await mkdir(config().uploadDir, { recursive: true, mode: 0o750 });
    const extension = [".pdf", ".jpg", ".jpeg", ".png"].includes(extname(upload.filename).toLowerCase()) ? extname(upload.filename).toLowerCase() : "";
    const storageKey = `${randomUUID()}${extension}`;
    const temporaryPath = join(config().uploadDir, `.${storageKey}.pending`);
    const finalPath = join(config().uploadDir, storageKey);
    await writeFile(temporaryPath, upload.data, { flag: "wx", mode: 0o640 });
    let moved = false;
    try {
      const document = await this.db.transaction().execute(async (trx) => {
        const locked = await sql<{ student_id: string; status: LeaveStatus }>`
          SELECT student_id, status FROM leave_requests WHERE id=${leaveId}::uuid FOR UPDATE
        `.execute(trx);
        const current = locked.rows[0];
        if (!current || current.student_id !== scoped.student.id) throw new NotFoundException("Leave request not found.");
        const currentGuardian = await this.guardianRelationship(trx, user.id, current.student_id);
        if (scoped.student.user_id !== user.id && !currentGuardian) {
          throw new ForbiddenException("Your authority to add a leave document has changed.");
        }
        if (!["draft", "pending_guardian", "authorized"].includes(current.status)) {
          throw new BadRequestException("Documents cannot be added to a closed leave request.");
        }
        await rename(temporaryPath, finalPath); moved = true;
        const row = await trx.insertInto("leave_documents").values({ leave_request_id: leaveId, storage_key: storageKey, original_name: upload.filename.slice(0, 255), content_type: upload.mimetype, size_bytes: upload.data.byteLength, uploaded_by: user.id }).returningAll().executeTakeFirstOrThrow();
        await this.addLeaveAudit(trx, leaveId, user.id, "document_added", current.status, current.status, `Added ${upload.filename}`);
        await this.enqueueLeaveUpdate(trx, {
          student: scoped.student,
          leaveId,
          requestId: (request as AuthenticatedRequest).requestId ?? randomUUID(),
          action: "document_added",
          status: current.status,
        });
        return row;
      });
      const origin = `${request.protocol}://${request.headers.host}`;
      return { id: document.id, original_name: document.original_name, content_type: document.content_type, size_bytes: document.size_bytes, file_url: `${origin}/api/v1/leave-requests/${leaveId}/documents/${document.id}/download/`, created_at: document.created_at };
    } catch (error) {
      await unlink(moved ? finalPath : temporaryPath).catch(() => undefined);
      throw error;
    }
  }

  async leaveDocument(user: AuthUser, leaveId: string, documentId: string) {
    const scoped = await this.leaveForUser(user, leaveId);
    const self = scoped.student.user_id === user.id;
    const guardian = await this.guardianRelationship(this.db, user.id, scoped.student.id);
    const administrator = await this.db.selectFrom("school_memberships").select("id")
      .where("user_id", "=", user.id).where("school_id", "=", scoped.student.school_id)
      .where("role", "=", "admin").where("is_active", "=", true).executeTakeFirst();
    if (!self && !guardian && !administrator) throw new ForbiddenException("Leave documents are limited to the family and authorized school administrators.");
    const document = await this.db.selectFrom("leave_documents").selectAll()
      .where("id", "=", documentId).where("leave_request_id", "=", leaveId).executeTakeFirst();
    if (!document) throw new NotFoundException("Leave document not found.");
    const file = await readEnvironmentStoredFile(join(config().uploadDir, document.storage_key), document.content_type, document.original_name);
    return { ...file, document: { ...document, content_type: file.content_type, original_name: file.original_name,
      size_bytes: file.size_bytes ?? document.size_bytes } };
  }

  async performLeaveAction(user: AuthUser, leaveId: string, action: string, noteValue: unknown, request: FastifyRequest) {
    const note = z.string().max(500).optional().default("").parse(noteValue).trim();
    const requestId = (request as AuthenticatedRequest).requestId ?? randomUUID();
    const scoped = await this.leaveForUser(user, leaveId);
    const validActions = ["authorize", "clarify", "decline", "withdraw", "approve", "reject"];
    if (!validActions.includes(action)) throw new NotFoundException();

    await this.db.transaction().execute(async (trx) => {
      const lockedResult = await sql<{ status: LeaveStatus; requested_by: string; term_id: string; starts_on: string; ends_on: string }>`SELECT status, requested_by, term_id, starts_on::text, ends_on::text FROM leave_requests WHERE id=${leaveId}::uuid FOR UPDATE`.execute(trx);
      const locked = lockedResult.rows[0];
      if (!locked) throw new NotFoundException("Leave request not found.");
      const guardian = await this.guardianRelationship(trx, user.id, scoped.student.id, true);
      const isSchoolApprover = Boolean(await trx.selectFrom("school_memberships").select("id")
        .where("user_id", "=", user.id).where("school_id", "=", scoped.student.school_id)
        .where("role", "=", "admin").where("is_active", "=", true).executeTakeFirst());
      if (["authorize", "clarify", "decline"].includes(action)) {
        if (!guardian?.can_authorize_leave) throw new ForbiddenException("You are not authorized to review leave for this student.");
        if (locked.status !== "pending_guardian") throw new BadRequestException("Only requests awaiting guardian authorization can be reviewed.");
      }
      if (action === "clarify") {
        if (!note) throw new BadRequestException("Explain what clarification the student should provide.");
        await this.addLeaveAudit(trx, leaveId, user.id, "clarification_requested", locked.status, locked.status, note);
        await this.notify(trx, scoped.student.user_id, { title: "Clarification requested for leave", body: `${user.first_name} ${user.last_name} requested clarification: ${note}`, link: `/areas/attendance/leave?scope=self&student_id=${scoped.student.id}&leave_id=${leaveId}`, metadata: { action: "clarify", leave_request_id: leaveId, student_id: scoped.student.id } });
        await this.enqueueLeaveUpdate(trx, {
          student: scoped.student, leaveId, requestId,
          action: "clarification_requested", status: locked.status,
        });
        return;
      }
      if (action === "withdraw") {
        if (user.id !== locked.requested_by && !guardian) throw new ForbiddenException("Only the requester or a linked guardian may withdraw this request.");
        if (!["draft", "pending_guardian", "authorized"].includes(locked.status)) throw new BadRequestException("This leave request can no longer be withdrawn.");
        await trx.updateTable("leave_requests").set({ status: "withdrawn", updated_at: executionNow() }).where("id", "=", leaveId).execute();
        await this.addLeaveAudit(trx, leaveId, user.id, "withdrawn", locked.status, "withdrawn", note);
        await this.notify(trx, scoped.student.user_id, { title: "Leave request withdrawn", body: "The leave request has been withdrawn.", link: `/areas/attendance/leave?scope=self&student_id=${scoped.student.id}&leave_id=${leaveId}`, metadata: { leave_request_id: leaveId, student_id: scoped.student.id } });
        await this.enqueueLeaveUpdate(trx, {
          student: scoped.student, leaveId, requestId,
          action: "withdrawn", status: "withdrawn",
        });
        return;
      }
      if (["approve", "reject"].includes(action)) {
        if (!isSchoolApprover) throw new ForbiddenException("An active school administrator must decide a leave request.");
        if (locked.status !== "authorized") throw new BadRequestException("Guardian authorization is required before a school decision.");
        const next = action === "approve" ? "school_approved" : "school_rejected";
        await trx.updateTable("leave_requests").set({ status: next, decided_by: user.id, decided_at: executionNow(), updated_at: executionNow() }).where("id", "=", leaveId).execute();
        await this.addLeaveAudit(trx, leaveId, user.id, action === "approve" ? "approved" : "rejected", locked.status, next, note);
        if (action === "approve" && !this.participation) throw new ConflictException("The shared academic attendance service is unavailable.");
        const changedAttendanceDates = action === "approve"
          ? await this.participation!.applyApprovedLeaveInTransaction(trx,user,scoped.student.school_id,leaveId,request as AuthenticatedRequest) : [];
        const guardianUsers = await sql<{ user_id: string }>`
          SELECT DISTINCT p.user_id FROM guardian_relationships gr
          JOIN parents p ON p.id=gr.guardian_id
          JOIN users u ON u.id=p.user_id AND u.is_active
          JOIN school_memberships m ON m.user_id=p.user_id AND m.school_id=${scoped.student.school_id}::uuid
            AND m.role='guardian' AND m.is_active
          WHERE gr.student_id=${scoped.student.id}::uuid
        `.execute(trx);
        const recipients = [scoped.student.user_id, ...guardianUsers.rows.map((row) => row.user_id)];
        const notification = {
          title: action === "approve" ? "Leave request approved" : "Leave request not approved",
          body: action === "approve"
            ? `The school approved the leave request${changedAttendanceDates.length ? ` and excused ${changedAttendanceDates.length} instructional day${changedAttendanceDates.length === 1 ? "" : "s"}` : ""}.`
            : "The school did not approve the leave request. Review the decision note or contact the office.",
        };
        for (const recipientId of recipients) await this.notify(trx, recipientId, {
          ...notification,
          link: recipientId === scoped.student.user_id
            ? `/areas/attendance/leave?scope=self&student_id=${scoped.student.id}&leave_id=${leaveId}`
            : `/areas/attendance/leave?scope=dependent&student_id=${scoped.student.id}&leave_id=${leaveId}&tab=history`,
          metadata: { leave_request_id: leaveId, student_id: scoped.student.id, status: next, changed_attendance_dates: changedAttendanceDates },
          ...(recipientId === scoped.student.user_id ? {} : { attention: {
            schoolId: scoped.student.school_id,
            studentId: scoped.student.id,
            sourceId: leaveId,
            sourceRevision: 1,
            topicKey: `student-leave:${leaveId}`,
            portal: "parent" as const,
          } }),
        });
        await this.enqueueLeaveUpdate(trx, {
          student: scoped.student, leaveId, requestId,
          action: action === "approve" ? "approved" : "rejected",
          status: next,
          changedAttendanceDates,
        });
        return;
      }
      const next = action === "authorize" ? "authorized" : "declined";
      await trx.updateTable("leave_requests").set({ status: next, guardian_authorized_by: user.id, guardian_authorized_at: executionNow(), updated_at: executionNow() }).where("id", "=", leaveId).execute();
      await this.addLeaveAudit(trx, leaveId, user.id, action === "authorize" ? "authorized" : "declined", locked.status, next, note);
      await this.notify(trx, scoped.student.user_id, { title: action === "authorize" ? "Leave request authorized" : "Leave request declined", body: action === "authorize" ? `${user.first_name} ${user.last_name} authorized the request; it is ready for school review.` : `${user.first_name} ${user.last_name} declined the leave authorization request.`, link: `/areas/attendance/leave?scope=self&student_id=${scoped.student.id}&leave_id=${leaveId}`, metadata: { leave_request_id: leaveId, student_id: scoped.student.id } });
      await this.enqueueLeaveUpdate(trx, {
        student: scoped.student, leaveId, requestId,
        action: action === "authorize" ? "authorized" : "declined",
        status: next,
      });
    });
    return this.leaveDto(leaveId, request);
  }

  async acknowledgeDiary(user: AuthUser, itemId: string, studentId?: string) {
    const student = await this.studentForUser(user, studentId);
    const self = student.user_id === user.id;
    const guardian = await this.guardianRelationship(this.db, user.id, student.id);
    if (!self && !guardian) throw new ForbiddenException("Only the student or a linked guardian may acknowledge this item.");
    const enrollment = await this.enrollment(student.id);
    const item = await this.db.selectFrom("diary_items").selectAll().where("id", "=", itemId)
      .where("class_section_id", "=", enrollment.class_section_id).where("term_id", "=", enrollment.term_id).executeTakeFirst();
    if (!item) throw new NotFoundException("Diary item not found.");
    if (!item.requires_acknowledgement) throw new BadRequestException("This diary item does not require acknowledgement.");
    return this.db.transaction().execute(async (tx) => {
      await this.lockDiaryAcknowledgement(tx, student.school_id, itemId, student.id);
      const existing = await tx.selectFrom("diary_acknowledgements").selectAll().where("item_id", "=", itemId).where("student_id", "=", student.id).executeTakeFirst();
      if (existing) return this.diaryAcknowledgementResult(user, existing, false);
      const created = await this.recordDiaryAcknowledgement(tx, user, student.school_id, itemId, student.id);
      return this.diaryAcknowledgementResult(user, created, true);
    });
  }

  private async lockDiaryAcknowledgement(tx: Transaction<Database>, schoolId: string, itemId: string, studentId: string) {
    const namespace = executionEnvironmentStorage.getStore()?.namespace_id ?? `live:${schoolId}`;
    const key = `diary-acknowledgement:${namespace}:${itemId}:${studentId}`;
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`.execute(tx);
  }

  private diaryAcknowledgementResult(user: AuthUser, row: DiaryAcknowledgement, created: boolean) {
    return { data: { id: row.id, acknowledged_by_name: `${user.first_name} ${user.last_name}`.trim(), acknowledged_at: row.acknowledged_at }, created };
  }

  private async recordDiaryAcknowledgement(tx: Transaction<Database>, user: AuthUser, schoolId: string, itemId: string, studentId: string) {
    const created = await tx.insertInto("diary_acknowledgements").values({ item_id: itemId, student_id: studentId, acknowledged_by: user.id }).returningAll().executeTakeFirstOrThrow();
    const audience = (await sql<{ user_id: string }>`
      SELECT audience.user_id FROM (
        SELECT scoped_student.user_id FROM students scoped_student WHERE scoped_student.id=${studentId}::uuid
        UNION
        SELECT parent.user_id FROM guardian_relationships relationship
        JOIN parents parent ON parent.id=relationship.guardian_id
        WHERE relationship.student_id=${studentId}::uuid AND relationship.school_id=${schoolId}::uuid
      ) audience WHERE audience.user_id IS NOT NULL
    `.execute(tx)).rows.map((row) => row.user_id);
    await this.events.enqueueUserEvent(tx, {
      schoolId,
      eventType: "diary.updated",
      aggregateType: "diary_acknowledgement",
      aggregateId: created.id,
      audienceUserIds: audience,
      payload: { diary_item_id: itemId, student_id: studentId, refresh: ["student.home", "student.diary", "parent.home", "parent.diary"] },
      idempotencyKey: `diary-acknowledgement:${created.id}`,
    });
    return created;
  }

  private async diaryEventAudience(db: Db, student: Pick<StudentContext, "id" | "school_id">): Promise<string[]> {
    const audience = await sql<{ user_id: string }>`
      SELECT DISTINCT scoped.user_id FROM (
        SELECT learner.user_id
        FROM students learner
        WHERE learner.id=${student.id}::uuid AND learner.school_id=${student.school_id}::uuid
        UNION
        SELECT guardian.user_id
        FROM guardian_relationships relationship
        JOIN parents guardian ON guardian.id=relationship.guardian_id
        WHERE relationship.student_id=${student.id}::uuid
          AND relationship.school_id=${student.school_id}::uuid
      ) scoped
      JOIN users account ON account.id=scoped.user_id AND account.is_active
      JOIN school_memberships membership ON membership.user_id=scoped.user_id
        AND membership.school_id=${student.school_id}::uuid AND membership.is_active
      WHERE scoped.user_id IS NOT NULL
    `.execute(db);
    return audience.rows.map((row) => row.user_id);
  }

  async setHomeworkCompleted(user: AuthUser, itemId: string, studentId: string | undefined, completed: boolean, command?: unknown) {
    const student = await this.studentForUser(user, studentId);
    const self = student.user_id === user.id;
    const guardian = await this.guardianRelationship(this.db, user.id, student.id);
    if (!self && !guardian) throw new ForbiddenException("Only the student or a linked guardian may update homework.");
    const enrollment = await this.enrollment(student.id);
    const item = await this.db.selectFrom("diary_items").select("id").where("id", "=", itemId)
      .where("class_section_id", "=", enrollment.class_section_id).where("term_id", "=", enrollment.term_id)
      .where("item_type", "=", "homework").where("published_at", "<=", executionNow()).executeTakeFirst();
    if (!item) throw new NotFoundException("Homework not found.");
    const practice = this.classPractice;
    if (!practice) throw new ConflictException("The class practice command adapter is unavailable.");
    const result = await practice.complete(user, itemId, { ...practice.legacyCommand(command), student_id: student.id, completed });
    return { item_id: result.item_id, student_id: result.student_id, completed: result.completed };
  }

  async addDiaryNote(user: AuthUser, itemId: string, studentId: string | undefined, bodyValue: unknown, command?: unknown) {
    const body = z.string().trim().min(2).max(2000).parse(bodyValue);
    const student = await this.studentForUser(user, studentId);
    const self = student.user_id === user.id;
    const guardian = await this.guardianRelationship(this.db, user.id, student.id);
    if (!self && !guardian) throw new ForbiddenException("Only the student or a linked guardian may add a diary note.");
    if (command && typeof command === "object" && Object.hasOwn(command, "expected_note_source_revision")) {
      const exact = sourceBoundDiaryNoteCommand.parse(command);
      const practice = this.classPractice;
      if (!practice) throw new ConflictException("The current Diary authorization adapter is unavailable.");
      return this.db.transaction().execute(async tx => {
        const source = await this.lockDiaryNoteSource(tx, user, itemId, student.id, exact.expected_note_source_revision);
        if (source.item_type === "homework") {
          return practice.reviewedLearnerNote(tx, user, itemId, { command_id: exact.command_id, note_id: exact.note_id, student_id: student.id, body });
        }
        const note = await this.recordPublishedDiaryNote(tx, user, itemId, student, body, exact.note_id);
        return { id: note.id, author_name: `${user.first_name} ${user.last_name}`.trim(), body: note.body, created_at: note.created_at };
      });
    }
    const enrollment = await this.enrollment(student.id);
    const item = await this.db.selectFrom("diary_items").select(["id", "item_type"]).where("id", "=", itemId)
      .where("class_section_id", "=", enrollment.class_section_id).where("term_id", "=", enrollment.term_id).where("published_at", "<=", executionNow()).executeTakeFirst();
    if (!item) throw new NotFoundException("Diary item not found.");
    if (item.item_type === "homework") {
      const practice = this.classPractice;
      if (!practice) throw new ConflictException("The class practice command adapter is unavailable.");
      const input = command as { note_id?: string } | undefined;
      return practice.note(user, itemId, { ...practice.legacyCommand(command), note_id: input?.note_id ?? randomUUID(), student_id: student.id, body });
    }
    const supplied = exactDiaryNoteCommand.safeParse(command);
    const noteId = supplied.success && supplied.data.command_id === supplied.data.note_id ? supplied.data.note_id : undefined;
    return this.db.transaction().execute(async tx => {
      const note = await this.recordPublishedDiaryNote(tx, user, itemId, student, body, noteId);
      return { id: note.id, author_name: `${user.first_name} ${user.last_name}`.trim(), body: note.body, created_at: note.created_at };
    });
  }

  private async lockDiaryNoteSource(tx: Transaction<Database>, user: AuthUser, itemId: string, studentId: string, revision: string) {
    if (!this.classPractice) throw new ConflictException("The current Diary authorization adapter is unavailable.");
    const { item, enrollmentId } = await this.classPractice.authorizeLearnerDiaryContext(tx, user, itemId, studentId, true);
    if (diaryNoteSourceRevision(item, studentId, enrollmentId) !== revision) {
      throw new ConflictException("This Diary item changed after review. Open the current item before sending the private note.");
    }
    return item;
  }

  private async recordPublishedDiaryNote(tx: Transaction<Database>, user: AuthUser, itemId: string,
    student: Pick<StudentContext, "id" | "school_id">, body: string, noteId?: string) {
    const insert = tx.insertInto("diary_notes")
      .values({ ...(noteId ? { id: noteId } : {}), item_id: itemId, student_id: student.id, author_id: user.id, body }).returningAll();
    const note = noteId ? await insert.onConflict(conflict => conflict.column("id").doNothing()).executeTakeFirst()
      : await insert.executeTakeFirstOrThrow();
    if (!note) {
      const retained = await tx.selectFrom("diary_notes").selectAll().where("id", "=", noteId!)
        .where("item_id", "=", itemId).where("student_id", "=", student.id).where("author_id", "=", user.id)
        .where("body", "=", body).executeTakeFirst();
      if (!retained) throw new ConflictException("This private Diary note command belongs to another request.");
      return retained;
    }
    await this.events.enqueueUserEvent(tx, {
      schoolId: student.school_id,
      eventType: "diary.updated",
      aggregateType: "diary_note",
      aggregateId: note.id,
      audienceUserIds: await this.diaryEventAudience(tx, student),
      payload: {
        diary_item_id: itemId,
        student_id: student.id,
        action: "note_added",
        refresh: ["student.home", "student.diary", "parent.home", "parent.diary"],
      },
      idempotencyKey: `diary-note:${note.id}`,
    });
    return note;
  }

  notificationPushStatus(user:AuthUser,input:unknown) { return notificationPushStatus(this.db,user.id,input); }
  registerNotificationPush(user:AuthUser,input:unknown) { return registerNotificationPush(this.db,user.id,input); }
  revokeNotificationPush(user:AuthUser,input:unknown) { return revokeNotificationPush(this.db,user.id,input); }

  notificationChannels(user: AuthUser) {
    return notificationChannelStatus(this.db,user.id);
  }

  changeNotificationEmail(user: AuthUser,input:unknown) {
    return changeNotificationEmail(this.db,user.id,input);
  }

  notificationPreferences(user: AuthUser) {
    return readBellPreferences(this.db,user.id);
  }

  changeNotificationPreferences(user: AuthUser, input: unknown) {
    return changeBellPreferences(this.db,user.id,input);
  }

  async notifications(user: AuthUser, rawPage: { limit?: string | undefined; cursor?: string | undefined; trail?: string | undefined } = {}) {
    const page = notificationPageSchema.parse(rawPage);
    const trailRequested = page.trail === "1";
    const emptyTrail = { school_id: user.active_school_id ?? null, targets: [] };
    if (user.active_school_id && await assignedWorkOnly(this.db, user.active_school_id, user.id))
      return { results: [], unread_count: 0, unread_update_count: 0, next_cursor: null,
        ...(trailRequested ? { unread_trail: emptyTrail } : {}) };
    const after = notificationCursor(page.cursor);
    // Unread authorization is needed for the exact count regardless of page.
    // Evaluate it once in this statement, then reuse those IDs in the page.
    // Read history still uses the same current predicate before its page limit.
    // One client/snapshot avoids parallel page/count fanout and duplicate checks.
    const selected = (await sql<NotificationBellRow & { unread_count: string; unread_update_count: string; trail_targets?: Array<{ id: string; link: string; title: string; attention_eligible: boolean; student_id: string | null; count: number }> }>`
      WITH ${bellPreferencesFor(user.id)}, visible_unread AS MATERIALIZED (
        SELECT id,attention_eligible${trailRequested ? sql`,link,title,created_at,metadata->>'student_id' AS student_id` : sql``} FROM notifications
        WHERE recipient_id=${user.id}::uuid AND read_at IS NULL
          AND ${bellPreferenceAdmits}
          AND notification_is_currently_visible(id,${user.id}::uuid)
      ), visible_page AS (
        SELECT id,kind,title,body,link,metadata,read_at,created_at,attention_eligible
        FROM notifications
        WHERE recipient_id=${user.id}::uuid
          ${after ? sql`AND (created_at,id)<(${after.createdAt}::timestamptz,${after.id}::uuid)` : sql``}
          AND CASE WHEN read_at IS NULL THEN id IN (SELECT id FROM visible_unread)
            ELSE ${bellPreferenceAdmits} AND notification_is_currently_visible(id,${user.id}::uuid) END
        ORDER BY created_at DESC,id DESC LIMIT ${page.limit + 1}
      ), unread_total AS (
        SELECT count(*)::text AS unread_count,
          count(*) FILTER (WHERE NOT attention_eligible)::text AS unread_update_count
        FROM visible_unread
      )${trailRequested ? sql`, trail_targets AS (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', target.id, 'link', target.link, 'title', target.title,
          'attention_eligible', target.attention_eligible, 'student_id', target.student_id,
          'count', target.target_count
        ) ORDER BY target.created_at DESC, target.id DESC),'[]'::jsonb) AS targets
        FROM (
          SELECT DISTINCT ON (unread.link,unread.student_id,unread.attention_eligible)
            unread.*,count(*) OVER (PARTITION BY unread.link,unread.student_id,unread.attention_eligible)::int AS target_count
          FROM visible_unread unread
          JOIN LATERAL (${notificationSchoolContextQuery(sql<string>`unread.id`)}) context ON
            context.school_id=${user.active_school_id ?? null}::uuid
          WHERE unread.link IS NOT NULL AND unread.link LIKE '/%'
          ORDER BY unread.link,unread.student_id,unread.attention_eligible,unread.created_at DESC,unread.id DESC
        ) target
      )` : sql``} SELECT visible_page.*,unread_total.unread_count,unread_total.unread_update_count
        ${trailRequested ? sql`,trail_targets.targets AS trail_targets` : sql``}
        FROM unread_total LEFT JOIN visible_page ON true
        ${trailRequested ? sql`CROSS JOIN trail_targets` : sql``}
        ORDER BY visible_page.created_at DESC,visible_page.id DESC
    `.execute(this.db)).rows;
    const rows = selected.filter(row => row.id !== null).map(row => ({
      id: row.id, kind: row.kind, title: row.title, body: row.body, link: row.link,
      metadata: row.metadata, read_at: row.read_at, created_at: row.created_at, attention_eligible: row.attention_eligible,
    }));
    const results = rows.slice(0, page.limit);
    return {
      results,
      unread_count: Number(selected[0]?.unread_count ?? 0),
      unread_update_count: Number(selected[0]?.unread_update_count ?? 0),
      ...(trailRequested ? { unread_trail: { school_id: user.active_school_id ?? null, targets: selected[0]?.trail_targets ?? [] } } : {}),
      next_cursor: rows.length > page.limit && results.length
        ? encodeNotificationCursor(results[results.length - 1]!)
        : null,
    };
  }

  /**
   * Resolve only school context that is anchored to the same authoritative
   * source used by notification_is_currently_visible. Legacy source-free
   * account alerts deliberately return null: selecting one of a user's school
   * memberships would invent provenance and could route a cross-device event
   * into the wrong institution.
   */
  private async notificationSchoolId(db: Db, notificationId: string): Promise<string | null> {
    const result = await notificationSchoolContextQuery(notificationId).execute(db);
    return result.rows[0]?.school_id ?? null;
  }

  async markInformationalNotificationsRead(user: AuthUser) {
    return this.db.transaction().execute(async (tx) => {
      if (user.active_school_id && await assignedWorkOnly(tx, user.active_school_id, user.id)) return { marked_read: 0 };
      const result = (await sql<{ marked_read: number; school_ids: string[] }>`
        WITH ${bellPreferencesFor(user.id)}, marked AS (
          UPDATE notifications SET read_at=clock_timestamp()
          WHERE recipient_id=${user.id}::uuid AND read_at IS NULL AND NOT attention_eligible
            AND ${bellPreferenceAdmits}
            AND notification_is_currently_visible(id,${user.id}::uuid)
          RETURNING id
        )
        SELECT count(*)::int AS marked_read,COALESCE(
          array_agg(DISTINCT context.school_id) FILTER (WHERE context.school_id IS NOT NULL),ARRAY[]::uuid[]
        ) AS school_ids
        FROM marked LEFT JOIN LATERAL (${notificationSchoolContextQuery(sql<string>`marked.id`)}) context ON true
      `.execute(tx)).rows[0]!;
      const operation = randomUUID();
      for (const schoolId of result.school_ids) {
        await this.events.enqueueUserEvent(tx, {
          schoolId, eventType: "notification.created", aggregateType: "notification_read",
          aggregateId: operation, audienceUserIds: [user.id],
          payload: { action: "read_information", refresh: ["notifications"] },
          idempotencyKey: `notification-information-read:${schoolId}:${operation}`,
        });
      }
      return { marked_read: result.marked_read };
    });
  }

  async markNotificationRead(user: AuthUser, id: string, openedTargetValue?: unknown) {
    return this.db.transaction().execute(async (tx) => {
      const target = await tx.selectFrom("notifications")
        .select(["id", "link", "attention_eligible", "attention_school_id"])
        .where("id", "=", id)
        .where("recipient_id", "=", user.id)
        .forUpdate()
        .executeTakeFirst();
      if (!target) throw new NotFoundException("Notification not found.");

      // A frozen recipient id is never sufficient authorization. Re-check the
      // producer's current source relationship for typed and legacy rows.
      const currentAuthorization = await sql<{ allowed: boolean }>`
        SELECT notification_is_currently_visible(
          ${target.id}::uuid,
          ${user.id}::uuid
        ) AS allowed
      `.execute(tx);
      if (!currentAuthorization.rows[0]?.allowed) {
        throw new NotFoundException("Notification not found.");
      }

      // Typed attention clears only after its owning screen has mounted. The
      // full target proof prevents a copied notification id, wrong child/date,
      // or default module screen from clearing an unrelated update. Legacy bell
      // notifications retain their existing one-click read behaviour.
      if (target.attention_eligible) {
        if (!notificationAttentionDestinationMatches(target.id, target.link, openedTargetValue)) {
          throw new BadRequestException("This update can only be cleared from its linked school screen.");
        }
      }

      // Read acknowledgement is deliberately idempotent: retries retain the
      // first viewed timestamp and the outbox key prevents duplicate refreshes.
      const row = await tx.updateTable("notifications")
        .set({ read_at: sql<Date>`COALESCE(read_at,clock_timestamp())` })
        .where("id", "=", target.id)
        .returning(["id", "read_at"])
        .executeTakeFirstOrThrow();
      const schoolId = await this.notificationSchoolId(tx, target.id);
      if (schoolId) {
        await this.events.enqueueUserEvent(tx, {
          schoolId,
          eventType: "notification.created",
          aggregateType: "notification_read",
          aggregateId: row.id,
          audienceUserIds: [user.id],
          payload: {
            notification_id: row.id,
            action: "read",
            refresh: ["notifications", "attention"],
          },
          idempotencyKey: `notification-read:${row.id}:${user.id}`,
        });
      }
      return { id: row.id, read_at: row.read_at };
    });
  }

  async parentHome(user: AuthUser, studentId?: string) {
    const student = await this.studentForUser(user, studentId);
    const [, enrollment] = await Promise.all([this.requireRole(user, student, "guardian"), this.enrollment(student.id)]);
    const schoolDate = enrollment.class_date;
    const [summary, campus, schedule, diary, contacts, siblings, unread, pending, homework, recentAttendance, ranking, homeworkItems, eventActions, followupActions, feeStatus] = await Promise.all([
      this.attendanceSummary(student.id, enrollment),
      this.latestGate(student.id, enrollment.school_date),
      this.timetable(enrollment, isoWeekday(schoolDate),schoolDate),
      this.diaryItems(student.id, enrollment, schoolDate, schoolDate),
      this.contacts(student.school_id),
      this.accessibleStudentDtos(user),
      this.db.selectFrom("notifications").select(sql<string>`count(*)::text`.as("count"))
        .where("recipient_id", "=", user.id).where("read_at", "is", null)
        .where(sql<boolean>`notification_is_currently_visible(id,${user.id}::uuid)`).executeTakeFirst(),
      this.db.selectFrom("leave_requests").select("id").where("student_id", "=", student.id).where("status", "=", "pending_guardian").orderBy("created_at", "desc").executeTakeFirst(),
      this.db.selectFrom("diary_items").select([
        sql<string>`count(*) FILTER (WHERE published_at >= now() - interval '30 days')::text`.as("recent"),
        sql<string>`count(*) FILTER (WHERE published_at >= now() - interval '60 days' AND published_at < now() - interval '30 days')::text`.as("previous"),
      ])
        .where("class_section_id", "=", enrollment.class_section_id).where("term_id", "=", enrollment.term_id)
        .where("item_type", "=", "homework").where("published_at", "<=", executionNow()).executeTakeFirst(),
      this.db.selectFrom("attendance_records").select("status")
        .where("student_id", "=", student.id).where("date", ">=", enrollment.starts_on)
        .where("date", "<=", enrollment.ends_on).where("date", "<=", schoolDate)
        .where("status", "!=", "excused")
        .orderBy("date", "desc").limit(20).execute(),
      this.classAttendanceRanking(student.id, enrollment),
      this.db.selectFrom("diary_items as item")
        .leftJoin("homework_completions as completion", (join) => join.onRef("completion.item_id", "=", "item.id").on("completion.student_id", "=", student.id))
        .leftJoin("subjects as subject", "subject.id", "item.subject_id")
        .select(["item.id", "item.title", "item.body", "item.due_at", "item.published_at", "subject.name as subject_name", "completion.completed_at"])
        .where("item.class_section_id", "=", enrollment.class_section_id).where("item.term_id", "=", enrollment.term_id)
        .where("item.item_type", "=", "homework").where("item.published_at", "<=", executionNow())
        .orderBy("item.published_at", "desc").execute(),
      this.familyHomeActions(user, student, "guardian"),
      this.followupHomeActions(user, "guardian", student.id),
      this.parentFeeLedgerStatus(student.id, enrollment),
    ]);
    const sampleSize = Math.min(10, Math.floor(recentAttendance.length / 2));
    const attendanceScore = (statuses: typeof recentAttendance) => statuses.reduce((score, item) =>
      score + (item.status === "present" || item.status === "late" ? 1 : item.status === "half_day" ? 0.5 : 0), 0) * 100 / statuses.length;
    const attendanceTrend = sampleSize >= 3 ? Math.round((
      attendanceScore(recentAttendance.slice(0, sampleSize)) - attendanceScore(recentAttendance.slice(sampleSize, sampleSize * 2))
    ) * 10) / 10 : null;
    const recentHomework = Number(homework?.recent ?? 0);
    const previousHomework = Number(homework?.previous ?? 0);
    const actionRequired = pending ? await this.leaveDto(pending.id) : null;
    const diaryAcknowledgements = diary.filter((item) => item.requires_acknowledgement && !item.acknowledged);
    const localActions: HomeAction[] = [
      ...(actionRequired ? [{
        id: `leave-signature:${actionRequired.id}`,
        kind: "leave_signature" as const,
        priority: "urgent" as const,
        title: "Review and sign the leave request",
        detail: `${actionRequired.category_label} leave for ${daysInclusive(actionRequired.starts_on, actionRequired.ends_on)} ${daysInclusive(actionRequired.starts_on, actionRequired.ends_on) === 1 ? "day" : "days"}.`,
        status_label: "Guardian decision needed",
        action_label: "Review request",
        href: `/areas/attendance/leave?scope=dependent&student_id=${encodeURIComponent(student.id)}&leave_id=${encodeURIComponent(actionRequired.id)}`,
        source_id: actionRequired.id,
        occurs_at: actionRequired.submitted_at ? new Date(actionRequired.submitted_at).toISOString() : null,
        due_at: `${dateOnly(actionRequired.starts_on)}T00:00:00.000Z`,
      }] : []),
      ...(diaryAcknowledgements.length ? [{
        id: `diary-acknowledgement:${diaryAcknowledgements[0]!.id}`,
        kind: "diary_acknowledgement" as const,
        priority: "normal" as const,
        title: diaryAcknowledgements.length === 1 ? "A diary note needs acknowledgement" : `${diaryAcknowledgements.length} diary notes need acknowledgement`,
        detail: diaryAcknowledgements[0]!.title,
        status_label: "Unread school note",
        action_label: "Open diary",
        href: `/areas/messages/diary?scope=dependent&student_id=${encodeURIComponent(student.id)}&diary_item=${encodeURIComponent(diaryAcknowledgements[0]!.id)}`,
        source_id: diaryAcknowledgements[0]!.id,
        occurs_at: new Date(diaryAcknowledgements[0]!.published_at).toISOString(),
        due_at: diaryAcknowledgements[0]!.due_at ? new Date(diaryAcknowledgements[0]!.due_at).toISOString() : null,
      }] : []),
    ];
    const allHomeActions = [...localActions, ...followupActions, ...eventActions];
    return {
      student: await this.studentDto(student, enrollment), siblings: siblings.filter((item) => item.id !== student.id),
      campus_presence: campus, attendance: summary,
      ranking,
      action_required: actionRequired,
      home_actions: sortHomeActions(allHomeActions).slice(0, 6),
      more_attention: moreAttentionCounts(allHomeActions, "guardian"),
      today_schedule: schedule, day_plan:await this.dayPlanSummary(enrollment.class_section_id,schoolDate), diary_preview: diary.slice(0, 3), unread_notifications: Number(unread?.count ?? 0),
      homework_items: homeworkItems,
      semester_metrics: {
        attendance_percentage: summary.percentage,
        attendance_threshold: Number(enrollment.attendance_threshold),
        attendance_trend_percent: attendanceTrend,
        attendance_rank: ranking.published ? ranking.current_rank : null,
        attendance_cohort_size: ranking.published ? ranking.cohort_size : null,
        periods_today: schedule.length,
        homework_due: homeworkItems.filter((item) => !item.completed_at).length,
        homework_total: homeworkItems.length,
        homework_recent: recentHomework,
        homework_previous: previousHomework,
        fee_status: feeStatus,
      },
      contacts,
    };
  }

  async parentAttendance(user: AuthUser, studentId?: string) {
    const student = await this.studentForUser(user, studentId);
    const [, enrollment] = await Promise.all([this.requireRole(user, student, "guardian"), this.enrollment(student.id)]);
    const schoolDate = enrollment.class_date;
    const [records, schedule, summary, latestGate, contacts, ranking] = await Promise.all([
      this.attendanceRecords(student.id, enrollment),
      this.timetable(enrollment, isoWeekday(schoolDate),schoolDate),
      this.attendanceSummary(student.id, enrollment),
      this.latestGate(student.id, enrollment.school_date),
      this.contacts(student.school_id),
      this.classAttendanceRanking(student.id, enrollment),
    ]);
    return {
      student: await this.studentDto(student, enrollment),
      term: { id: enrollment.term_id, name: enrollment.term_name, academic_year: enrollment.academic_year, threshold: enrollment.attendance_threshold },
      summary,
      ranking,
      today: records.find((row) => row.date === schoolDate) ?? null,
      latest_gate_event: latestGate,
      expected_dismissal_at: schedule.filter(p=>!p.cancelled).at(-1)?.ends_at ?? null,
      calendar: records,
      contacts,
    };
  }

  async parentDiary(user: AuthUser, studentId?: string, selectedDateValue?: string) {
    const student = await this.studentForUser(user, studentId);
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(student.school_id);
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    await this.requireRole(user, student, "guardian");
    const enrollment = await this.enrollment(student.id, selectedDate);
    const guardian = await this.guardianRelationship(this.db, user.id, student.id);
    return {
      student: await this.studentDto(student), date: selectedDate,
      items: await this.diaryItems(student.id, enrollment, selectedDate, selectedDate),
      schedule: (await this.timetable(enrollment, isoWeekday(selectedDate),selectedDate)).filter(p=>!p.cancelled),
      guardian: {
        name: `${user.first_name} ${user.last_name}`.trim() || user.username,
        relationship: guardian?.relationship ?? "guardian",
        verified_id: user.username,
      },
    };
  }

  async parentLeave(user: AuthUser, leaveId: string, studentId?: string, request?: FastifyRequest) {
    const student = await this.studentForUser(user, studentId);
    await this.requireRole(user, student, "guardian");
    const leave = await this.db.selectFrom("leave_requests").select(["id", "status", "term_id"]).where("id", "=", leaveId).where("student_id", "=", student.id).executeTakeFirst();
    if (!leave) throw new NotFoundException("Leave request not found.");
    const guardian = await this.guardianRelationship(this.db, user.id, student.id);
    return {
      student: await this.studentDto(student),
      request: await this.leaveDto(leave.id, request),
      can_authorize: Boolean(guardian?.can_authorize_leave && leave.status === "pending_guardian"),
      constraints: await this.leaveConstraints(leave.term_id),
    };
  }

  async parentLeaveAuthority(user: AuthUser, studentId?: string) {
    const student = await this.studentForUser(user, studentId);
    await this.requireRole(user, student, "guardian");
    const authority = (await sql<{
      relationship_id: string; revision: number; enabled: boolean; effective: boolean;
      valid_from: string | null; valid_until: string | null; latest_change_id: string | null;
    }>`
      SELECT gr.id AS relationship_id,gr.authority_revision AS revision,
        gr.can_authorize_leave AS enabled,
        guardian_may_sign_leave(gr,(clock_timestamp() AT TIME ZONE school.timezone)::date) AS effective,
        gr.leave_valid_from::text AS valid_from,gr.leave_valid_until::text AS valid_until,
        latest.id AS latest_change_id
      FROM guardian_relationships gr
      JOIN parents guardian ON guardian.id=gr.guardian_id
      JOIN schools school ON school.id=gr.school_id
      LEFT JOIN LATERAL (
        SELECT command.id FROM guardian_leave_authority_commands command
        WHERE command.school_id=gr.school_id AND command.relationship_id=gr.id
        ORDER BY command.recorded_at DESC,command.id DESC LIMIT 1
      ) latest ON true
      WHERE gr.school_id=${student.school_id}::uuid
        AND gr.student_id=${student.id}::uuid
        AND guardian.user_id=${user.id}::uuid
    `.execute(this.db)).rows[0];
    if (!authority) throw new NotFoundException("Guardian relationship not found.");
    return { student_id: student.id, ...authority };
  }

  async studentAttendanceScreen(user: AuthUser, studentId?: string) {
    const student = await this.studentForUser(user, studentId);
    const [, enrollment] = await Promise.all([this.requireRole(user, student, "student"), this.enrollment(student.id)]);
    const [summary, subjects, ranking, records] = await Promise.all([
      this.attendanceSummary(student.id, enrollment),
      this.subjectAttendance(student.id, enrollment.term_id),
      this.classAttendanceRanking(student.id, enrollment),
      this.attendanceRecords(student.id, enrollment),
    ]);
    return {
      student: await this.studentDto(student, enrollment),
      term: { id: enrollment.term_id, name: enrollment.term_name, academic_year: enrollment.academic_year, threshold: enrollment.attendance_threshold },
      summary,
      subjects,
      ranking,
      calendar: records,
    };
  }

  async studentHomeScreen(user: AuthUser, studentId?: string) {
    const student = await this.studentForUser(user, studentId);
    const [, enrollment] = await Promise.all([this.requireRole(user, student, "student"), this.enrollment(student.id)]);
    const schoolDate = enrollment.class_date;
    const [attendance, records, campus, schedule, diary, activeLeaves, unread, homeActions] = await Promise.all([
      this.attendanceSummary(student.id, enrollment),
      this.attendanceRecords(student.id, enrollment),
      this.latestGate(student.id, enrollment.school_date),
      this.timetable(enrollment, isoWeekday(schoolDate),schoolDate),
      this.diaryItems(student.id, enrollment, schoolDate, schoolDate),
      this.db.selectFrom("leave_requests").select(sql<string>`count(*)::text`.as("count"))
        .where("student_id", "=", student.id).where("status", "in", ["pending_guardian", "authorized"]).executeTakeFirst(),
      this.db.selectFrom("notifications").select(sql<string>`count(*)::text`.as("count"))
        .where("recipient_id", "=", user.id).where("read_at", "is", null)
        .where(sql<boolean>`notification_is_currently_visible(id,${user.id}::uuid)`).executeTakeFirst(),
      this.familyHomeActions(user, student, "student"),
    ]);
    const allHomeActions: HomeAction[] = [
      ...diary.filter((item) => item.requires_acknowledgement && !item.acknowledged).slice(0, 1).map((item) => ({
        id: `diary-acknowledgement:${item.id}`,
        kind: "diary_acknowledgement" as const,
        priority: "normal" as const,
        title: "A diary note needs acknowledgement",
        detail: item.title,
        status_label: "Unread school note",
        action_label: "Open diary",
        href: `/areas/messages/diary?scope=self&student_id=${encodeURIComponent(student.id)}&diary_item=${encodeURIComponent(item.id)}`,
        source_id: item.id,
        occurs_at: new Date(item.published_at).toISOString(),
        due_at: item.due_at ? new Date(item.due_at).toISOString() : null,
      })),
      ...homeActions,
    ];
    return {
      student: await this.studentDto(student, enrollment),
      term: {
        id: enrollment.term_id,
        name: enrollment.term_name,
        academic_year: enrollment.academic_year,
        threshold: enrollment.attendance_threshold,
      },
      date: schoolDate,
      attendance,
      today_attendance: records.find((record) => record.date === schoolDate) ?? null,
      campus_presence: campus,
      today_schedule: schedule,
      day_plan: await this.dayPlanSummary(enrollment.class_section_id,schoolDate),
      diary_preview: diary.slice(0, 4),
      active_leave_count: Number(activeLeaves?.count ?? 0),
      unread_notifications: Number(unread?.count ?? 0),
      home_actions: sortHomeActions(allHomeActions).slice(0, 5),
      more_attention: moreAttentionCounts(allHomeActions, "student"),
    };
  }

  async eligibilityScreen(user: AuthUser, studentId?: string, subjectId?: string, additionalMissedValue = "1") {
    const student = await this.studentForUser(user, studentId);
    await this.requireRole(user, student, "student");
    const enrollment = await this.enrollment(student.id);
    const additionalMissed = Number(additionalMissedValue);
    if (!Number.isInteger(additionalMissed) || additionalMissed < 0 || additionalMissed > 30) throw new BadRequestException("additional_missed must be an integer from 0 to 30.");
    const subjects = await this.subjectAttendance(student.id, enrollment.term_id);
    const subject = subjectId ? subjects.find((item) => item.subject.id === subjectId) : [...subjects].sort((a, b) => Number(a.percentage) - Number(b.percentage))[0];
    if (!subject) throw new NotFoundException("No subject attendance has been recorded.");
    const policy = await this.db.selectFrom("attendance_policies").selectAll().where("term_id", "=", enrollment.term_id).executeTakeFirst();
    const threshold = Number(policy?.minimum_percentage ?? enrollment.attendance_threshold);
    const projected = subject.classes_held + additionalMissed ? Math.round(subject.classes_attended * 10_000 / (subject.classes_held + additionalMissed)) / 100 : 0;
    return {
      student: await this.studentDto(student), subject,
      projection: { additional_missed: additionalMissed, projected_percentage: projected, eligible: projected >= threshold, threshold, is_advisory: true },
      policy: { name: policy?.name ?? "Term attendance requirement", minimum_percentage: threshold, medical_document_after_days: policy?.medical_document_after_days ?? null, text: policy?.policy_text ?? "" },
    };
  }

  async timetableScreen(user: AuthUser, mode: string, studentId?: string, selectedDateValue?: string, portal: "student" | "guardian" = "student") {
    if (!['day', 'week'].includes(mode)) throw new NotFoundException();
    const student = await this.studentForUser(user, studentId);
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(student.school_id);
    z.iso.date().parse(selectedDate);
    await this.requireRole(user, student, portal);
    const enrollment = await this.enrollment(student.id, selectedDate);
    const monday=new Date(`${selectedDate}T00:00:00Z`);monday.setUTCDate(monday.getUTCDate()-((monday.getUTCDay()+6)%7));
    const dates=mode==='day'?[selectedDate]:Array.from({length:7},(_,i)=>{const d=new Date(monday);d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10);});
    const [slotsByDate,dayPlan,scheduleSource]=await Promise.all([
      Promise.all(dates.map(d=>this.timetable(enrollment,undefined,d,this.db,student.school_id))),
      this.dayPlanSummary(enrollment.class_section_id,selectedDate),
      this.scheduleSource(enrollment.class_section_id,enrollment.term_id,selectedDate),
    ]);
    const slots=slotsByDate.flat();
    const grouped = new Map<number, any[]>();
    for (const slot of slots) grouped.set(slot.weekday, [...(grouped.get(slot.weekday) ?? []), slot]);
    return {
      student: await this.studentDto(student,enrollment), mode, selected_date: selectedDate,
      class_name: classLabel(enrollment),
      campuses: timetableCampusChoices(slots),
      day_plan: dayPlan,
      schedule_source: scheduleSource,
      days: [...grouped.entries()].sort(([left], [right]) => left - right).map(([weekday, periods]) => ({ weekday, weekday_label: weekdayLabels[weekday], periods })),
    };
  }

  async timetableSummaryScreen(
    user: AuthUser,
    startValue: string,
    endValue: string,
    selectedDateValue?: string,
    studentId?: string,
    portal: "student" | "guardian" = "student",
  ) {
    if (!datePattern.test(startValue) || !datePattern.test(endValue))
      throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const startMs = Date.parse(`${startValue}T00:00:00Z`);
    const endMs = Date.parse(`${endValue}T00:00:00Z`);
    const dayCount = Math.round((endMs - startMs) / 86_400_000) + 1;
    if (dayCount < 1) throw new BadRequestException("End date must follow start date.");
    if (dayCount > 370) throw new BadRequestException("Timetable summary ranges are limited to 370 days.");
    const student = await this.studentForUser(user, studentId);
    await this.requireRole(user, student, portal);
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(student.school_id);
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const enrollment = await this.enrollment(student.id, selectedDate);
    const days = (
      await sql<{
        date: string;
        periods: number;
        classes: number;
        pending: number;
        accepted: number;
        declined: number;
        cancelled: number;
      }>`WITH days AS (
        SELECT generate_series(${startValue}::date,${endValue}::date,'1 day')::date AS day
      )
      SELECT d.day::text AS date,
        count(e.id) FILTER (WHERE NOT e.cancelled)::int AS periods,
        CASE WHEN count(e.id) FILTER (WHERE NOT e.cancelled)>0 THEN 1 ELSE 0 END::int AS classes,
        0::int AS pending,
        0::int AS accepted,
        0::int AS declined,
        count(e.id) FILTER (WHERE e.cancelled)::int AS cancelled
      FROM days d
      LEFT JOIN LATERAL (
        SELECT * FROM effective_school_schedule(${student.school_id}::uuid,d.day)
        WHERE class_section_id=${enrollment.class_section_id}::uuid
      ) e ON true
      GROUP BY d.day
      ORDER BY d.day`.execute(this.db)
    ).rows;
    const totals = days.reduce(
      (sum, day) => ({
        periods: sum.periods + day.periods,
        classes: sum.classes + day.classes,
        pending: 0,
        accepted: 0,
        declined: 0,
        cancelled: sum.cancelled + day.cancelled,
      }),
      { periods: 0, classes: 0, pending: 0, accepted: 0, declined: 0, cancelled: 0 },
    );
    return { start: startValue, end: endValue, days, totals };
  }

  async leaveApplyScreen(user: AuthUser, studentId?: string, request?: FastifyRequest) {
    const student = await this.studentForUser(user, studentId);
    await this.requireRole(user, student, "student");
    const enrollment = await this.enrollment(student.id);
    const guardians = await sql<any>`SELECT gr.id, gr.relationship, gr.is_primary,
      guardian_may_sign_leave(gr,(clock_timestamp() AT TIME ZONE sc.timezone)::date) AS can_authorize_leave,
      p.id AS parent_id, u.contact_phone AS phone, p.user_id, u.first_name, u.last_name, u.contact_email AS email
      FROM guardian_relationships gr JOIN parents p ON p.id=gr.guardian_id
      JOIN schools sc ON sc.id=gr.school_id
      JOIN guardian_school_profiles gp ON gp.guardian_id=p.id AND gp.school_id=${student.school_id}::uuid
      JOIN school_people u ON u.id=gp.person_id WHERE gr.student_id=${student.id}::uuid ORDER BY gr.is_primary DESC`.execute(this.db);
    const recent = (await this.leaveList(user, student.id, undefined, request)).slice(0, 3);
    return {
      student: await this.studentDto(student),
      categories: Object.entries(categoryLabels).map(([value, label]) => ({ value, label })),
      guardians: guardians.rows.map((row) => ({ id: row.id, relationship: row.relationship, is_primary: row.is_primary, can_authorize_leave: row.can_authorize_leave, guardian: { id: row.parent_id, user_id: row.user_id, name: `${row.first_name} ${row.last_name}`.trim(), email: row.email, phone: row.phone } })),
      recent_requests: recent,
      constraints: await this.leaveConstraints(enrollment.term_id),
    };
  }

  async leaveStatusScreen(user: AuthUser, studentId?: string, request?: FastifyRequest) {
    const student = await this.studentForUser(user, studentId);
    await this.requireRole(user, student, "student");
    const leaves = await this.leaveList(user, student.id, undefined, request);
    return { student: await this.studentDto(student), active: leaves.filter((item) => ["pending_guardian", "authorized"].includes(item.status)), history: leaves.filter((item) => !["pending_guardian", "authorized"].includes(item.status)) };
  }

  async teacherClassUpdates(user: AuthUser, selectedDateValue?: string) {
    const membership = await this.requireSchoolRole(user, ["staff", "admin"]);
    const date = z.iso.date().parse(selectedDateValue ?? await this.schoolLocalDate(membership.school_id));
    const classes = await attendanceWorkspace(this.db, membership.school_id, user.id, membership.role, date);
    return classUpdates(this.db, classes.map(item => item.class_section_id), user.id, date, membership.school_id);
  }

  async assignedClassesScreen(
    user: AuthUser,
    classSectionIds: readonly string[],
    selectedDateValue?: string,
    recordableClassSectionIds: readonly string[] = classSectionIds,
  ) {
    const membership = await this.requireSchoolRole(user, ["staff", "admin"]);
    const date = z.iso.date().parse(selectedDateValue ?? await this.schoolLocalDate(membership.school_id));
    const classes = await attendanceWorkspace(this.db, membership.school_id, user.id, membership.role, date);
    const allowed = new Set(classSectionIds);
    const recordable = new Set(recordableClassSectionIds);
    const visible = classes.filter((item) => allowed.has(item.class_section_id));
    const campuses = await classCampuses(this.db, membership.school_id, date, visible.map(item => item.class_section_id));
    return {
      date,
      classes: visible.map((item) => ({
        ...item,
        campus_id: campuses.get(item.class_section_id) ?? null,
        ...(recordable.has(item.class_section_id) ? {} : {
          can_mark: false,
          availability_reason: "Your current class responsibility allows viewing this register, but not recording attendance.",
        }),
      })),
    };
  }

  async assignedClassUpdates(user: AuthUser, classSectionIds: readonly string[], selectedDateValue?: string) {
    const membership = await this.requireSchoolRole(user, ["staff", "admin"]);
    const date = z.iso.date().parse(selectedDateValue ?? await this.schoolLocalDate(membership.school_id));
    return classUpdates(this.db, [...new Set(classSectionIds)], user.id, date, membership.school_id);
  }

  async teacherHomeScreen(user: AuthUser, selectedDateValue?: string) {
    const membership = await this.requireSchoolRole(user, ["staff", "admin"]);
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(membership.school_id);
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const classes = await attendanceWorkspace(this.db, membership.school_id, user.id, membership.role, selectedDate);
    const weekly = await sql<any>`
      SELECT ts.id, ts.weekday, ts.period_number, ts.starts_at, ts.ends_at, ts.room,
        COALESCE(s.name, ts.title) AS subject_name, cs.id AS class_section_id, cs.grade, cs.section, cs.cohort_kind
      FROM generate_series(date_trunc('week',${selectedDate}::date),date_trunc('week',${selectedDate}::date)+interval '6 days',interval '1 day') day
      CROSS JOIN LATERAL effective_school_schedule(${membership.school_id}::uuid,day::date) ts JOIN class_sections cs ON cs.id=ts.class_section_id
      JOIN academic_terms t ON t.id=ts.term_id AND ${selectedDate}::date BETWEEN t.starts_on AND t.ends_on
      LEFT JOIN subjects s ON s.id=ts.subject_id
      WHERE cs.school_id=${membership.school_id}::uuid AND NOT ts.cancelled
        AND (${membership.role}='admin' OR ts.teacher_user_id=${user.id}::uuid)
      ORDER BY ts.weekday, ts.period_number, cs.grade, cs.section
    `.execute(this.db);
    const [followupActions, eventActions, operatingDay] = await Promise.all([
      this.followupHomeActions(user, "staff"),
      this.staffEventHomeActions(user, membership.school_id, "teacher"),
      this.operatingDay?.project(user, membership.school_id, selectedDate) ?? Promise.resolve(null),
    ]);
    const registerActions: HomeAction[] = classes
      .filter((item) => item.can_mark !== false && !["submitted", "locked"].includes(item.submission_status))
      .map((item) => ({
        id: `attendance-register:${item.class_section_id}:${selectedDate}`,
        kind: "attendance_register",
        priority: item.submission_status === "in_progress" ? "high" : "normal",
        title: `${item.class_name} attendance is ${item.submission_status === "in_progress" ? "unfinished" : "due"}`,
        detail: `${item.marked_count}/${item.student_count} students marked${item.subjects?.length ? ` for ${item.subjects.join(", ")}` : ""}.`,
        status_label: item.submission_status === "in_progress" ? "Finish register" : "Not started",
        action_label: item.submission_status === "in_progress" ? "Continue attendance" : "Take attendance",
        href: `/areas/attendance/registers?class_section_id=${encodeURIComponent(item.class_section_id)}&date=${selectedDate}`,
        source_id: item.class_section_id,
        occurs_at: item.starts_at ? `${selectedDate}T${String(item.starts_at).slice(0, 8)}` : null,
        due_at: item.ends_at ? `${selectedDate}T${String(item.ends_at).slice(0, 8)}` : null,
      }));
    const allHomeActions = [...followupActions, ...registerActions, ...eventActions];
    return {
      date: selectedDate,
      teacher: { id: user.id, name: `${user.first_name} ${user.last_name}`.trim(), role: membership.role },
      classes,
      weekly_timetable: weekly.rows.map((row) => ({ ...row, class_name: classLabel(row), weekday_label: weekdayLabels[row.weekday] })),
      home_actions: sortHomeActions(allHomeActions).slice(0, 6),
      more_attention: moreAttentionCounts(allHomeActions, "staff"),
      operating_day: operatingDay,
    };
  }

  async teacherAttendanceScreen(user: AuthUser, classSectionId: string | undefined, selectedDateValue?: string,database:Db=this.db, retainedTermId?: string) {
    if (!classSectionId) throw new BadRequestException("class_section_id is required.");
    const target = await database.selectFrom("class_sections").select("school_id").where("id", "=", classSectionId).executeTakeFirst();
    if (!target) throw new NotFoundException("Class section not found.");
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(target.school_id,database);
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const membership = await this.requireSchoolRole(user, ["staff", "admin"], target.school_id,database);
    const termId = await resolveAcademicAttendancePeriod(database, target.school_id, classSectionId, selectedDate, retainedTermId);
    const section = await database.selectFrom("class_sections as cs")
      .innerJoin("academic_terms as t", (join) => join
        .onRef("t.school_id", "=", "cs.school_id")
        .on("t.id", "=", termId))
      .select(["cs.id", "cs.school_id", "cs.grade", "cs.section", "cs.cohort_kind", "cs.room_number", "cs.board", "t.id as term_id", "t.name as term_name", "t.academic_year", "t.starts_on", "t.ends_on"])
      .where("cs.id", "=", classSectionId)
      .executeTakeFirst();
    if (!section) throw new NotFoundException("Class section not found.");
    if (membership.role !== "admin") {
      const substitute=(await sql`SELECT id FROM effective_school_schedule(${section.school_id}::uuid,${selectedDate}::date) WHERE class_section_id=${classSectionId}::uuid AND term_id=${section.term_id}::uuid AND teacher_user_id=${user.id}::uuid AND NOT cancelled AND coverage_status='accepted' LIMIT 1`.execute(database)).rows[0];
      const scoped=(await sql<{allowed:boolean}>`SELECT staff_has_class_permission(${section.school_id}::uuid,${user.id}::uuid,'attendance.view',${classSectionId}::uuid,${selectedDate}::date) AS allowed`.execute(database)).rows[0]?.allowed;
      if (!substitute&&!scoped) throw new ForbiddenException("This class is not assigned with attendance access to the signed-in teacher.");
    }
    const [roster, register] = await Promise.all([sql<any>`
      SELECT st.id AS student_id, st.admission_number, st.avatar_url, e.roll_number,
        u.first_name, u.last_name, ar.id AS attendance_id, ar.status, ar.remarks,
        ar.revision AS attendance_revision, ar.updated_at
      FROM enrollments e JOIN students st ON st.id=e.student_id JOIN school_people u ON u.id=st.person_id
      LEFT JOIN attendance_records ar ON ar.student_id=st.id AND ar.class_section_id=e.class_section_id AND ar.date=${selectedDate}::date
      WHERE e.class_section_id=${classSectionId}::uuid AND e.term_id=${section.term_id}::uuid AND e.is_active
        AND e.enrolled_on<=${selectedDate}::date
      ORDER BY e.roll_number
    `.execute(database), database.selectFrom("attendance_registers")
      .selectAll().where("class_section_id", "=", classSectionId)
      .where("term_id", "=", section.term_id).where("date", "=", selectedDate).executeTakeFirst()]);
    const periods = await this.timetable({
      class_section_id: classSectionId,
      term_id: section.term_id,
    }, isoWeekday(selectedDate),selectedDate,database);
    const dayPolicy = await attendanceDayPolicy(
      database,
      section.school_id,
      classSectionId,
      section.term_id,
      selectedDate,
      { userId: user.id, role: membership.role },
    );
    const hasRoster = roster.rows.length > 0;
    const canMark = Boolean(
      dayPolicy?.completed
      && dayPolicy?.instructional
      && dayPolicy?.actor_scheduled
      && hasRoster,
    );
    const rosterFingerprint = attendanceRosterFingerprint({
      schoolId: section.school_id,
      classSectionId,
      termId: section.term_id,
      date: selectedDate,
      studentIds: roster.rows.map((row) => row.student_id),
    });
    const rosterCapturedAt = executionNow();
    const rosterExpiresAt = new Date(rosterCapturedAt.getTime() + 18 * 60 * 60 * 1000);
    const capturedAt = rosterCapturedAt.toISOString();
    const expiresAt = rosterExpiresAt.toISOString();
    const snapshotToken = attendanceSnapshotToken({
      userId: user.id,
      schoolId: section.school_id,
      classSectionId,
      termId: section.term_id,
      date: selectedDate,
      rosterFingerprint,
      rosterCount: roster.rows.length,
      capturedAt,
      expiresAt,
    });
    const latestCapture = await database.selectFrom("attendance_capture_batches")
      .select(["id", "source", "status", "received_at", "roster_expires_at"])
      .where("class_section_id", "=", classSectionId)
      .where("term_id", "=", section.term_id)
      .where("date", "=", selectedDate)
      .where("recorded_by", "=", user.id)
      .orderBy("received_at", "desc")
      .executeTakeFirst();
    return {
      date: selectedDate,
      availability: {
        can_mark: canMark,
        reason: !dayPolicy?.instructional
          ? "No attendance is required because this class has no scheduled lesson."
          : !dayPolicy.completed
            ? "Attendance opens on the selected date."
            : !hasRoster
              ? "No enrolled students require attendance for this date."
              : !dayPolicy?.actor_scheduled
                ? "You have no scheduled or accepted cover period for this class on this date."
                : null,
      },
      class: { id: section.id, school_id: section.school_id, term_id: section.term_id, name: classLabel(section), grade: section.grade, section: section.section, room: section.room_number, board: section.board, term: `${section.term_name} • ${section.academic_year}`, term_starts_on: section.starts_on, term_ends_on: section.ends_on },
      register: register ? {
        id: register.id, state: register.state, revision: register.revision,
        submitted_by: register.submitted_by, submitted_at: register.submitted_at,
        submitted_by_name: dayPolicy?.submitted_by_name ?? null,
        locked_by: register.locked_by, locked_at: register.locked_at,
        reopened_by: register.reopened_by, reopened_at: register.reopened_at,
        reopen_reason: register.reopen_reason,
        auto_finalize_at: register.auto_finalize_at,
        finalization_policy_revision: register.finalization_policy_revision,
        finalization_source: register.finalization_source,
      } : {
        id: null, state: "draft" as const, revision: 0, submitted_by: null,
        submitted_at: null, locked_by: null, locked_at: null,
        reopened_by: null, reopened_at: null, reopen_reason: null,
        auto_finalize_at: null, finalization_policy_revision: null,
        finalization_source: null,
      },
      periods,
      continuity_snapshot: {
        roster_fingerprint: rosterFingerprint,
        roster_count: roster.rows.length,
        captured_at: capturedAt,
        expires_at: expiresAt,
        token: snapshotToken,
      },
      latest_capture: latestCapture ? {
        id: latestCapture.id,
        source: latestCapture.source,
        status: latestCapture.status,
        received_at: latestCapture.received_at,
        roster_expires_at: latestCapture.roster_expires_at,
      } : null,
      roster: roster.rows.map((row) => ({
        id: row.student_id, admission_number: row.admission_number, avatar_url: row.avatar_url,
        roll_number: row.roll_number, name: `${row.first_name} ${row.last_name}`.trim(),
        status: row.status ?? null, remarks: row.remarks ?? "", attendance_id: row.attendance_id,
        attendance_revision: Number(row.attendance_revision ?? 0), updated_at: row.updated_at,
      })),
    };
  }

  async classAttendanceReport(user: AuthUser, classSectionId: string, from: string, to: string, scope: "daily" | "session" = "daily") {
    z.uuid().parse(classSectionId); z.iso.date().parse(from); z.iso.date().parse(to);
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (days < 0 || days > 366) throw new BadRequestException("Choose an attendance range of up to one year.");
    const screen = await this.teacherAttendanceScreen(user, classSectionId, to);
    const schoolId = screen.class.school_id;
    if (user.active_school_id && user.active_school_id !== schoolId) throw new ForbiddenException("Choose the institution before viewing attendance.");
    const membership = await this.requireSchoolRole(user, ["staff", "admin"], schoolId);
    const rows = await sql<{ student_id: string; name: string; admission_number: string; total: number; present: number; absent: number;
      late: number; excused: number; half_day: number }>`
      WITH record AS (${scope === "session" ? sql`SELECT register.class_section_id, register.session_date AS date, entry.student_id, entry.status
        FROM attendance_session_registers register JOIN attendance_session_entries entry ON entry.session_id=register.id
        WHERE register.school_id=${schoolId}::uuid AND register.class_section_id=${classSectionId}::uuid
          AND register.session_date BETWEEN ${from}::date AND ${to}::date AND register.state IN ('submitted','locked')
        UNION ALL
        SELECT occurrence.context_ref,occurrence.local_date,student.id,entry.status
        FROM activity_attendance_registers register
        JOIN schedule_activity_occurrences occurrence ON occurrence.id=register.occurrence_id AND occurrence.school_id=register.school_id
        JOIN activity_attendance_entries entry ON entry.register_id=register.id AND entry.school_id=register.school_id
        JOIN students student ON student.person_id=entry.person_id AND student.school_id=register.school_id
        WHERE register.school_id=${schoolId}::uuid AND occurrence.source='activity' AND occurrence.purpose='teaching'
          AND occurrence.context_kind='academic_class' AND occurrence.context_ref=${classSectionId}::uuid
          AND occurrence.local_date BETWEEN ${from}::date AND ${to}::date AND register.state IN ('submitted','locked')
          AND entry.status IS NOT NULL`
        : sql`SELECT class_section_id,date,student_id,status FROM attendance_records WHERE class_section_id=${classSectionId}::uuid AND date BETWEEN ${from}::date AND ${to}::date`})
      SELECT student.id AS student_id,trim(concat_ws(' ',person.first_name,person.last_name)) AS name,student.admission_number,
        count(*) FILTER(WHERE record.status<>'excused')::int AS total,
        count(*) FILTER(WHERE record.status='present')::int AS present,
        count(*) FILTER(WHERE record.status='absent')::int AS absent,
        count(*) FILTER(WHERE record.status='late')::int AS late,
        count(*) FILTER(WHERE record.status='excused')::int AS excused,
        count(*) FILTER(WHERE record.status='half_day')::int AS half_day
      FROM record JOIN students student ON student.id=record.student_id AND student.school_id=${schoolId}::uuid
      JOIN school_people person ON person.id=student.person_id AND person.school_id=student.school_id
      WHERE record.class_section_id=${classSectionId}::uuid AND record.date BETWEEN ${from}::date AND ${to}::date
        AND (${membership.role === "admin"} OR staff_has_class_permission(${schoolId}::uuid,${user.id}::uuid,'attendance.view',${classSectionId}::uuid,record.date)
          OR EXISTS(SELECT 1 FROM effective_school_schedule(${schoolId}::uuid,record.date) schedule
            WHERE schedule.class_section_id=${classSectionId}::uuid AND schedule.teacher_user_id=${user.id}::uuid
              AND NOT schedule.cancelled AND schedule.coverage_status='accepted'))
      GROUP BY student.id,person.first_name,person.last_name,student.admission_number
      ORDER BY lower(person.first_name),lower(person.last_name),student.id`.execute(this.db);
    const byStudent = new Map(rows.rows.map(row => [row.student_id, row]));
    for (const learner of screen.roster) if (!byStudent.has(learner.id)) byStudent.set(learner.id, {
      student_id: learner.id, name: learner.name, admission_number: learner.admission_number, total: 0, present: 0,
      absent: 0, late: 0, excused: 0, half_day: 0,
    });
    const percentage = (row: { total: number; present: number; late: number; half_day: number }) =>
      row.total ? Math.round((row.present + row.late + row.half_day * 0.5) * 10_000 / row.total) / 100 : null;
    const learners = [...byStudent.values()].map(row => ({ ...row, percentage: percentage(row) }));
    const totals = learners.reduce((sum, row) => ({
      total: sum.total + row.total, present: sum.present + row.present, absent: sum.absent + row.absent,
      late: sum.late + row.late, excused: sum.excused + row.excused, half_day: sum.half_day + row.half_day,
    }), { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0 });
    return { school_id: schoolId, class_section_id: classSectionId, class_name: screen.class.name, from, to, scope,
      summary: { ...totals, percentage: percentage(totals) }, learners };
  }

  async refreshSubjectAttendance(db: Db, studentIds: string[]): Promise<void> {
    if (!studentIds.length) return;
    await sql`
      DELETE FROM subject_attendance sa
      USING enrollments e
      WHERE sa.student_id=e.student_id AND sa.term_id=e.term_id AND e.is_active
        AND e.student_id=ANY(${studentIds}::uuid[])
    `.execute(db);
    await sql`
      WITH recorded_days AS (
        SELECT DISTINCT student.school_id,ar.date FROM attendance_records ar JOIN students student ON student.id=ar.student_id
        WHERE ar.student_id=ANY(${studentIds}::uuid[])
      ), scheduled_slots AS (
        SELECT slot.*,days.date,
          row_number() OVER (
            PARTITION BY slot.class_section_id, slot.term_id, days.date
            ORDER BY slot.period_number, slot.starts_at, slot.id
          )::int AS instructional_index,
          count(*) OVER (
            PARTITION BY slot.class_section_id, slot.term_id, days.date
          )::int AS instructional_count
        FROM recorded_days days CROSS JOIN LATERAL (${effectiveTeacherSchedule(sql`days.school_id`,sql`days.date`)}) slot
        WHERE slot.slot_type='class' AND slot.subject_id IS NOT NULL AND NOT slot.cancelled
      )
      INSERT INTO subject_attendance (student_id, subject_id, term_id, classes_held, classes_attended, classes_excused)
      SELECT e.student_id, ts.subject_id, e.term_id,
        count(*)::int AS classes_held,
        count(*) FILTER (WHERE ${subjectAttendanceAttended('ar','ts',sql`school.timezone`,sql`COALESCE(home.timezone,school.timezone)`)})::int AS classes_attended,
        count(*) FILTER (WHERE ar.status='excused')::int AS classes_excused
      FROM enrollments e
      JOIN academic_terms term ON term.id=e.term_id
      JOIN class_sections section ON section.id=e.class_section_id
      JOIN schools school ON school.id=section.school_id
      JOIN attendance_records ar ON ar.student_id=e.student_id
        AND ar.class_section_id=e.class_section_id
        AND ar.date BETWEEN term.starts_on AND term.ends_on
      LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`section.id`,{date:sql`ar.date`})}) home ON true
      JOIN scheduled_slots ts ON ts.class_section_id=e.class_section_id AND ts.term_id=e.term_id
        AND ts.date=ar.date AND ar.date>=e.enrolled_on
      WHERE e.is_active AND e.student_id=ANY(${studentIds}::uuid[])
        AND ar.date <= (${executionNow()}::timestamptz AT TIME ZONE COALESCE(home.timezone,school.timezone))::date
      GROUP BY e.student_id, ts.subject_id, e.term_id
      ON CONFLICT (student_id, subject_id, term_id) DO UPDATE SET
        classes_held=EXCLUDED.classes_held,
        classes_attended=EXCLUDED.classes_attended,
        classes_excused=EXCLUDED.classes_excused
    `.execute(db);
    await sql`
      INSERT INTO subject_attendance (
        student_id, subject_id, term_id,
        classes_held, classes_attended, classes_excused
      )
      SELECT DISTINCT enrollment.student_id, slot.subject_id, enrollment.term_id, 0, 0, 0
      FROM enrollments enrollment
      JOIN timetable_slots slot ON slot.class_section_id=enrollment.class_section_id
        AND slot.term_id=enrollment.term_id
        AND slot.slot_type='class' AND slot.subject_id IS NOT NULL
      WHERE enrollment.is_active
        AND enrollment.student_id=ANY(${studentIds}::uuid[])
      ON CONFLICT (student_id, subject_id, term_id) DO NOTHING
    `.execute(db);
  }

  async saveTeacherAttendance(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    await this.requireSchoolRole(user, ["staff", "admin"]);
    return this.saveAttendanceRecords(user, attendanceBulkSchema.parse(body), request, false);
  }

  /** Shared accepted writer + caller's durable capture receipt commit together. */
  async saveTeacherAttendanceInTransaction(tx: Transaction<Database>, user: AuthUser, body: unknown,
    request: AuthenticatedRequest, capture?: AcademicParticipationCapture, single = false, expectedTermId?: string) {
    if (!this.participation) throw new ConflictException("The shared attendance adapter is unavailable.");
    const input = single ? attendanceBulkSchema.extend({records: z.array(z.object({student_id: z.string().uuid(),
      status: z.enum(["present","absent","late","excused","half_day"]),remarks: z.string().trim().max(500).optional()})).min(1).max(2000)}).parse(body)
      : attendanceBulkSchema.parse(body);
    const target = await tx.selectFrom("class_sections").select("school_id").where("id", "=", input.class_section_id).executeTakeFirst();
    if (!target) throw new NotFoundException("Class section not found.");
    await lockSchedule(tx, target.school_id);
    const screen = await this.teacherAttendanceScreen(user, input.class_section_id, input.date,tx);
    if (expectedTermId && screen.class.term_id !== expectedTermId)
      throw new ConflictException("The register teaching period changed. Review the retained attendance capture.");
    const accepted = await this.participation.saveDailyRecordsInTransaction(tx, user, screen.class.school_id,
      input.class_section_id, input.date, input, request, single, capture, screen.class.term_id);
    if ("legacy_result" in accepted) return accepted.legacy_result as typeof screen;
    const register = (await sql<{ id: string; state: "draft" | "submitted" | "locked"; revision: number; submitted_by: string | null;
      submitted_at: Date | null; locked_by: string | null; locked_at: Date | null; reopened_by: string | null; reopened_at: Date | null;
      reopen_reason: string | null; auto_finalize_at: Date | null; policy_revision: number; finalization_source: "manual" | "automatic" | null }>`
      SELECT id,state,revision,submitted_by,submitted_at,locked_by,locked_at,reopened_by,reopened_at,reopen_reason,
        auto_finalize_at,policy_revision,finalization_source FROM activity_attendance_registers WHERE id=${accepted.register_id}::uuid`.execute(tx)).rows[0]!;
    const entries = (await sql<{ student_id: string; id: string; status: "present" | "absent" | "late" | "excused" | "half_day" | null;
      remarks: string; revision: number; updated_at: Date }>`SELECT person.student_id,entry.id,entry.status,entry.remarks,entry.revision,entry.updated_at
      FROM activity_attendance_entries entry JOIN activity_attendance_academic_roster person
        ON person.register_id=entry.register_id AND person.person_id=entry.person_id
      WHERE entry.register_id=${accepted.register_id}::uuid`.execute(tx)).rows;
    const byStudent = new Map(entries.map((entry) => [entry.student_id,entry]));
    const result = { ...screen, register: { ...screen.register, ...register, id: accepted.context.legacy_register_id ?? accepted.register_id,
      finalization_policy_revision: register.policy_revision }, roster: screen.roster.map((person) => {
      const entry = byStudent.get(person.id);
      return entry ? { ...person, status: entry.status, remarks: entry.remarks, attendance_id: entry.id,
        attendance_revision: entry.revision, updated_at: entry.updated_at } : person;
    }) };
    await this.participation.retainLegacyResult(tx,{command_id: accepted.command_id,school_id: screen.class.school_id,
      source_kind: "daily_class",source_id: accepted.context.source_id,request_hash: accepted.request_hash,
      result_body: result,records_count: input.records.length,capture,photo_session_id: input.photo_session_id});
    return result;
  }

  async studentAttendanceLookup(user: AuthUser, query: unknown) {
    const input = studentAttendanceSearch.parse(query);
    const membership = await this.requireSchoolRole(user, ["staff", "admin"]);
    const date = input.date ?? await this.schoolLocalDate(membership.school_id);
    const matches = await findAttendanceStudents(this.db, membership.school_id, user.id, membership.role, date, input.student, input.class_name);
    if (matches.length !== 1) return { date, matches: matches.slice(0,20), has_more: matches.length > 20, selected: null };
    const match = matches[0]!;
    const screen = await this.teacherAttendanceScreen(user, match.class_section_id, date);
    const student = screen.roster.find(row => row.id === match.id);
    if (!student) throw new ConflictException("The enrollment changed. Search for the student again.");
    return { date, matches, has_more: false, selected: {
      student: { id: student.id, name: student.name, admission_number: student.admission_number, status: student.status, remarks: student.remarks },
      class: { id: screen.class.id, name: screen.class.name }, register: screen.register,
      availability: screen.availability, roster_fingerprint: screen.continuity_snapshot.roster_fingerprint,
    } };
  }

  async saveStudentAttendance(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    await this.requireSchoolRole(user, ["staff", "admin"]);
    const { student_id, status, remarks, ...input } = studentAttendanceInput.parse(body);
    // Omitted remarks are preserved, not replaced by the bulk contract's default.
    return this.saveAttendanceRecords(user, { ...input, records: [{ student_id, status, ...(remarks !== undefined ? { remarks } : {}) }] }, request, true);
  }

  private async saveAttendanceRecords(user: AuthUser,
    data: Omit<z.infer<typeof attendanceBulkSchema>, 'records'> & { records: { student_id: string; status: z.infer<typeof studentAttendanceInput>['status']; remarks?: string }[] },
    request: AuthenticatedRequest, single: boolean) {
    if (!this.participation) throw new ConflictException("The shared attendance adapter is unavailable.");
    return this.db.transaction().execute(tx => this.saveTeacherAttendanceInTransaction(tx,user,data,request,undefined,single));
  }

  private async attendanceCaptureResult(batchId: string, db: Db = this.db) {
    const batch = await db.selectFrom("attendance_capture_batches").selectAll().where("id", "=", batchId).executeTakeFirstOrThrow();
    const review = await db.selectFrom("attendance_reconciliation_cases").selectAll().where("batch_id", "=", batchId).executeTakeFirst();
    if (batch.status === "accepted" && batch.accepted_participation_command_id) {
      const command = (await sql<{ result_body: unknown }>`SELECT result_body FROM activity_attendance_commands
        WHERE id=${batch.accepted_participation_command_id}::uuid AND school_id=${batch.school_id}::uuid`.execute(db)).rows[0];
      return { status: "accepted" as const, batch, review: review ?? null,
        register: batch.accepted_result_body ?? command?.result_body ?? null };
    }
    if (batch.status === "accepted" && batch.accepted_submission_id) {
      const submission = await db.selectFrom("attendance_submissions")
        .select("result_body").where("id", "=", batch.accepted_submission_id).executeTakeFirst();
      return { status: "accepted" as const, batch, review: review ?? null, register: submission?.result_body ?? null };
    }
    return { status: batch.status, batch, review: review ?? null, register: null };
  }

  private async quarantineAttendanceCapture(
    user: AuthUser,
    batchId: string,
    code: "snapshot_expired" | "roster_changed" | "register_changed" | "permission_revoked" | "assignment_changed" | "invalid_observation_time" | "source_requires_review" | "write_conflict",
    reason: string,
    details: Record<string, unknown>,
    request: AuthenticatedRequest,
  ) {
    await this.db.transaction().execute(async (tx) => {
      const batch = await tx.selectFrom("attendance_capture_batches").selectAll().where("id", "=", batchId).forUpdate().executeTakeFirstOrThrow();
      if (batch.status === "accepted" || batch.status === "rejected") return;
      const now = executionNow();
      await tx.updateTable("attendance_capture_batches").set({ status: "quarantined", updated_at: now }).where("id", "=", batchId).execute();
      await this.observationIngress?.transitionObservations(tx, {
        school_id: batch.school_id,
        source_type: "attendance.capture",
        source_ref: batch.id,
        state: "quarantined",
      });
      await tx.insertInto("attendance_reconciliation_cases").values({
        school_id: batch.school_id,
        batch_id: batch.id,
        reason_code: code,
        reason,
        details: details as any,
        state: "open",
        decided_by: null,
        decided_at: null,
        decision_note: null,
        updated_at: now,
      }).onConflict((conflict) => conflict.column("batch_id").doUpdateSet({
        reason_code: code,
        reason,
        details,
        updated_at: now,
      })).execute();
      await tx.insertInto("audit_events").values({
        action: "attendance.capture.quarantined",
        actor_id: user.id,
        school_id: batch.school_id,
        target_type: "attendance_capture_batch",
        target_id: batch.id,
        request_id: request.requestId,
        ip_hash: null,
        metadata: { reason_code: code, reason, details, source: batch.source, date: batch.date },
      }).execute();
    });
    return this.attendanceCaptureResult(batchId);
  }

  async saveAttendanceContinuityBatch(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    const data = attendanceContinuityBatchSchema.parse(body);
    const rawKey = request.headers["idempotency-key"];
    const idempotencyKey = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (!idempotencyKey || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      throw new BadRequestException("A valid Idempotency-Key header (8–128 safe characters) is required.");
    }
    const section = await this.db.selectFrom("class_sections").select("school_id")
      .where("id", "=", data.class_section_id).executeTakeFirst();
    if (!section) throw new NotFoundException("Class section and term were not found for this attendance date.");
    const membership = await this.db.selectFrom("school_memberships")
      .select(["role", "is_active"])
      .where("school_id", "=", section.school_id)
      .where("user_id", "=", user.id)
      .where("role", "in", ["staff", "admin"])
      .orderBy("is_active", "desc")
      .orderBy(sql<number>`CASE WHEN role='admin' THEN 0 ELSE 1 END`)
      .orderBy("created_at", "desc")
      .executeTakeFirst();
    if (!membership) {
      throw new ForbiddenException("Only current or previously assigned school staff can upload this captured register.");
    }
    if ((data.source === "paper" || data.source === "office") && (!membership.is_active || membership.role !== "admin")) {
      throw new ForbiddenException("Only an active school administrator can record paper or office attendance.");
    }
    const canonical = {
      class_section_id: data.class_section_id,
      date: data.date,
      expected_revision: data.expected_revision,
      source: data.source,
      source_reference: data.source_reference,
      device_id: data.device_id ?? null,
      observed_at: data.observed_at,
      roster_fingerprint: data.roster_fingerprint,
      roster_captured_at: data.roster_captured_at,
      roster_expires_at: data.roster_expires_at,
      snapshot_token: data.snapshot_token,
      photo_session_id: data.photo_session_id ?? null,
      reason: data.reason ?? "",
      records: [...data.records].sort((left, right) => left.student_id.localeCompare(right.student_id)),
    };
    const requestHash = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
    const now = executionNow();
    const batch = await this.db.transaction().execute(async (tx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${section.school_id}:${user.id}:attendance-capture:${idempotencyKey}`}, 0))`.execute(tx);
      const duplicate = await tx.selectFrom("attendance_capture_batches").selectAll()
        .where("school_id", "=", section.school_id)
        .where("recorded_by", "=", user.id)
        .where("idempotency_key", "=", idempotencyKey)
        .executeTakeFirst();
      if (duplicate) {
        if (duplicate.request_hash !== requestHash) {
          throw new ConflictException({ message: "This Idempotency-Key was already used for a different attendance capture.", code: "idempotency_conflict" });
        }
        return duplicate;
      }
      if (new Set(data.records.map((record) => record.student_id)).size !== data.records.length) {
        throw new BadRequestException("A student may only appear once in an attendance capture.");
      }
      await lockSchedule(tx, section.school_id);
      const termId = await resolveAcademicAttendancePeriod(tx, section.school_id, data.class_section_id, data.date);
      const created = await tx.insertInto("attendance_capture_batches").values({
        school_id: section.school_id,
        class_section_id: data.class_section_id,
        term_id: termId,
        date: data.date,
        source: data.source,
        source_reference: data.source_reference,
        recorded_by: user.id,
        device_id: data.device_id ?? null,
        idempotency_key: idempotencyKey,
        request_hash: requestHash,
        roster_fingerprint: data.roster_fingerprint,
        roster_count: data.records.length,
        expected_register_revision: data.expected_revision,
        observed_at: data.observed_at,
        roster_captured_at: data.roster_captured_at,
        roster_expires_at: data.roster_expires_at,
        received_at: now,
        status: "pending",
        accepted_submission_id: null,
        accepted_at: null,
        resolved_by: null,
        resolved_at: null,
        resolution_note: null,
        created_at: now,
        updated_at: now,
      }).returningAll().executeTakeFirstOrThrow();
      const observations = await tx.insertInto("attendance_observations").values(data.records.map((record) => ({
        batch_id: created.id,
        school_id: section.school_id,
        student_id: record.student_id,
        class_section_id: data.class_section_id,
        term_id: termId,
        date: data.date,
        observed_status: record.status,
        remarks: record.remarks,
        observed_at: data.observed_at,
        recorded_at: now,
        recorded_by: user.id,
        source: data.source,
      }))).returning(["id", "student_id", "observed_status", "observed_at"]).execute();
      if (this.observationIngress) {
        const [studentRows, classRow] = await Promise.all([
          tx.selectFrom("students as student")
            .innerJoin("school_people as person", "person.id", "student.person_id")
            .select([
              "student.id", "student.admission_number", "person.first_name", "person.last_name",
              "person.revision as person_revision",
            ])
            .where("student.school_id", "=", section.school_id)
            .where("student.id", "in", data.records.map((record) => record.student_id))
            .execute(),
          tx.selectFrom("class_sections")
            .select(["id", "grade", "section", "cohort_kind", "revision"])
            .where("id", "=", data.class_section_id)
            .executeTakeFirstOrThrow(),
        ]);
        const students = new Map(studentRows.map((student) => [student.id, student]));
        await this.observationIngress.recordObservations(tx, observations.map((observation) => {
          const student = students.get(observation.student_id);
          if (!student) throw new ConflictException("The attendance student could not be connected to the campus model.");
          return {
            school_id: section.school_id,
            actor_user_id: user.id,
            kind: "attendance.status_observed",
            subject: {
              kind: "student",
              domain: "people",
              domain_id: student.id,
              label: `${student.first_name} ${student.last_name}`.trim() || student.admission_number,
              lifecycle_state: "active" as const,
              source_revision: student.person_revision,
              metadata: { admission_number: student.admission_number },
            },
            context: {
              kind: "class",
              domain: "academic_structure",
              domain_id: classRow.id,
              label: classLabel(classRow),
              lifecycle_state: "active" as const,
              source_revision: classRow.revision,
              metadata: {},
            },
            source_type: "attendance.capture",
            source_ref: created.id,
            source_record_id: observation.id,
            observed_at: new Date(observation.observed_at).toISOString(),
            received_at: now.toISOString(),
            evidence_refs: [`attendance_capture_batch:${created.id}`],
            payload: {
              attendance_status: observation.observed_status,
              attendance_date: data.date,
              capture_source: data.source,
            },
            schema_version: 1,
            state: "pending" as const,
            idempotency_key: `attendance-observation:${observation.id}`,
            domain_event_id: null,
          };
        }));
      }
      return created;
    });
    if (batch.status !== "pending") {
      // A retained receipt is not a lasting access grant after responsibility
      // or institution membership changes.
      if (batch.status === "accepted") await this.teacherAttendanceScreen(user, data.class_section_id, data.date, this.db, batch.term_id);
      return this.attendanceCaptureResult(batch.id);
    }

    const observedAt = new Date(data.observed_at);
    const expiresAt = new Date(data.roster_expires_at);
    if (observedAt.getTime() > now.getTime() + 5 * 60 * 1000 || observedAt.getTime() < now.getTime() - 48 * 60 * 60 * 1000) {
      return this.quarantineAttendanceCapture(user, batch.id, "invalid_observation_time", "The recorded observation time is outside the allowed attendance capture window.", { observed_at: data.observed_at }, request);
    }
    if (expiresAt.getTime() < now.getTime()) {
      return this.quarantineAttendanceCapture(user, batch.id, "snapshot_expired", "The downloaded roster expired before this capture reached the school server.", { roster_expires_at: data.roster_expires_at }, request);
    }
    const snapshotIsValid = validAttendanceSnapshotToken(data.snapshot_token, {
      userId: user.id,
      schoolId: section.school_id,
      classSectionId: data.class_section_id,
      termId: batch.term_id,
      date: data.date,
      rosterFingerprint: data.roster_fingerprint,
      rosterCount: data.records.length,
      capturedAt: data.roster_captured_at,
      expiresAt: data.roster_expires_at,
    });
    if (!snapshotIsValid) {
      return this.quarantineAttendanceCapture(user, batch.id, "roster_changed", "The roster snapshot signature is invalid or its offline window was changed.", { snapshot_signature_valid: false }, request);
    }
    const currentMembership = await this.db.selectFrom("school_memberships")
      .select(["role", "is_active"])
      .where("school_id", "=", section.school_id)
      .where("user_id", "=", user.id)
      .where("role", "in", ["staff", "admin"])
      .orderBy("is_active", "desc")
      .orderBy(sql<number>`CASE WHEN role='admin' THEN 0 ELSE 1 END`)
      .orderBy("created_at", "desc")
      .executeTakeFirst();
    if (!currentMembership?.is_active) {
      return this.quarantineAttendanceCapture(user, batch.id, "permission_revoked", "The recorder no longer has an active school role. The observation was retained but not published.", {}, request);
    }
    if (currentMembership.role !== "admin") {
      const assignment = await sql<{ assigned: boolean }>`SELECT EXISTS(
        SELECT 1 FROM effective_school_schedule(${section.school_id}::uuid,${data.date}::date) slot
        WHERE slot.class_section_id=${data.class_section_id}::uuid
          AND slot.term_id=${batch.term_id}::uuid
          AND slot.teacher_user_id=${user.id}::uuid
          AND NOT slot.cancelled AND slot.coverage_status IN ('not_required','accepted')
      ) AS assigned`.execute(this.db);
      if (!assignment.rows[0]?.assigned) {
        return this.quarantineAttendanceCapture(user, batch.id, "assignment_changed", "The recorder is no longer assigned to this class for the selected date.", {}, request);
      }
    }
    const currentRoster = await this.db.selectFrom("enrollments as enrollment")
      .innerJoin("students as student", "student.id", "enrollment.student_id")
      .select("enrollment.student_id")
      .where("student.school_id", "=", section.school_id)
      .where("enrollment.class_section_id", "=", data.class_section_id)
      .where("enrollment.term_id", "=", batch.term_id)
      .where("enrollment.is_active", "=", true)
      .where("enrollment.enrolled_on", "<=", data.date)
      .orderBy("enrollment.student_id")
      .execute();
    const currentFingerprint = attendanceRosterFingerprint({
      schoolId: section.school_id,
      classSectionId: data.class_section_id,
      termId: batch.term_id,
      date: data.date,
      studentIds: currentRoster.map((row) => row.student_id),
    });
    if (currentFingerprint !== data.roster_fingerprint || currentRoster.length !== data.records.length) {
      return this.quarantineAttendanceCapture(user, batch.id, "roster_changed", "The class roster changed after this attendance snapshot was downloaded.", { captured_count: data.records.length, current_count: currentRoster.length }, request);
    }
    const register = await this.db.selectFrom("attendance_registers").select("revision")
      .where("class_section_id", "=", data.class_section_id)
      .where("term_id", "=", batch.term_id)
      .where("date", "=", data.date)
      .executeTakeFirst();
    const currentRevision = Number(register?.revision ?? 0);
    if (currentRevision !== data.expected_revision) {
      return this.quarantineAttendanceCapture(user, batch.id, "register_changed", "The attendance register changed after this capture began.", { expected_revision: data.expected_revision, current_revision: currentRevision }, request);
    }
    if (data.source === "paper" || data.source === "office") {
      return this.quarantineAttendanceCapture(user, batch.id, "source_requires_review", "Paper and office observations require an explicit attendance-desk review before publication.", { source_reference: data.source_reference }, request);
    }

    try {
      return await this.db.transaction().execute(async (tx) => {
        const currentBatch = await tx.selectFrom("attendance_capture_batches").select(["id", "status"])
          .where("id", "=", batch.id).forUpdate().executeTakeFirstOrThrow();
        if (currentBatch.status === "accepted") {
          await this.teacherAttendanceScreen(user, data.class_section_id, data.date, tx, batch.term_id);
          return this.attendanceCaptureResult(batch.id, tx);
        }
        if (currentBatch.status === "rejected") throw new ConflictException("This capture was rejected. Review its latest decision.");
        const result = await this.saveTeacherAttendanceInTransaction(tx, user, {
          class_section_id: data.class_section_id, date: data.date, expected_revision: data.expected_revision,
          photo_session_id: data.photo_session_id, reason: data.reason, records: data.records,
        }, request, { capture_channel: data.source === "live_app" ? "human_roll_call" : "offline_paper",
          observed_at: new Date(batch.observed_at), evidence_refs: [`attendance_capture_batch:${batch.id}`] }, false, batch.term_id);
        const participation = await findParticipationAcceptance(tx, section.school_id, user.id, idempotencyKey);
        if (!participation) throw new ConflictException("The capture's accepted attendance command could not be resolved. No decision was committed.");
        const acceptedResult = { ...result, latest_capture: { id: batch.id, source: data.source,
          status: "accepted" as const, received_at: batch.received_at, roster_expires_at: batch.roster_expires_at } };
        await completeParticipationCapture(tx, { batch_id: batch.id, command_id: participation.id,
          register_id: participation.register_id, result_body: acceptedResult });
        await this.observationIngress?.transitionObservations(tx, {
          school_id: section.school_id, source_type: "attendance.capture", source_ref: batch.id, state: "accepted",
        });
        await tx.insertInto("audit_events").values({
          action: "attendance.capture.accepted", actor_id: user.id, school_id: section.school_id,
          target_type: "attendance_capture_batch", target_id: batch.id, request_id: request.requestId, ip_hash: null,
          metadata: { source: data.source, date: data.date, participation_command_id: participation.id,
            participation_register_id: participation.register_id, observed_at: data.observed_at },
        }).execute();
        return this.attendanceCaptureResult(batch.id, tx);
      });
    } catch (error) {
      const status = typeof (error as { getStatus?: unknown })?.getStatus === "function"
        ? (error as { getStatus: () => number }).getStatus()
        : 500;
      if ([400, 403, 409, 423].includes(status)) {
        const response = typeof (error as { getResponse?: unknown })?.getResponse === "function"
          ? (error as { getResponse: () => unknown }).getResponse()
          : null;
        const message = typeof response === "string" ? response : typeof response === "object" && response && "message" in response
          ? String(response.message)
          : error instanceof Error ? error.message : "The attendance capture conflicted with the current register.";
        return this.quarantineAttendanceCapture(user, batch.id, "write_conflict", message, { status }, request);
      }
      throw error;
    }
  }

  async attendanceContinuityWorkspace(user: AuthUser, selectedDateValue?: string, selectedCaseValue?: string) {
    const membership = await this.requireSchoolRole(user, ["admin"]);
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(membership.school_id);
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const selectedCaseId = selectedCaseValue
      ? z.string().uuid("case_id must be a valid UUID.").parse(selectedCaseValue)
      : null;
    const [summary, cases] = await Promise.all([
      sql<{ pending: number; quarantined: number; accepted: number; rejected: number }>`
        SELECT count(*) FILTER (WHERE status='pending')::int AS pending,
          count(*) FILTER (WHERE status='quarantined')::int AS quarantined,
          count(*) FILTER (WHERE status='accepted' AND date=${selectedDate}::date)::int AS accepted,
          count(*) FILTER (WHERE status='rejected' AND date=${selectedDate}::date)::int AS rejected
        FROM attendance_capture_batches
        WHERE school_id=${membership.school_id}::uuid
      `.execute(this.db),
      sql<any>`
        SELECT review.id, review.reason_code, review.reason, review.details, review.state, review.opened_at,
          batch.id AS batch_id, batch.date, batch.source, batch.source_reference, batch.observed_at,
          batch.received_at, batch.roster_count, batch.expected_register_revision,
          section.id AS class_section_id, academic_class_label(section.cohort_kind,section.grade,section.section) AS class_name,
          trim(concat_ws(' ', actor.first_name, actor.last_name)) AS recorded_by_name,
          COALESCE(register.revision,0)::int AS current_revision,
          register.state AS register_state
        FROM attendance_reconciliation_cases review
        JOIN attendance_capture_batches batch ON batch.id=review.batch_id
        JOIN class_sections section ON section.id=batch.class_section_id
        JOIN users actor ON actor.id=batch.recorded_by
        LEFT JOIN attendance_registers register ON register.class_section_id=batch.class_section_id
          AND register.term_id=batch.term_id AND register.date=batch.date
        WHERE review.school_id=${membership.school_id}::uuid AND review.state='open'
        ORDER BY (review.id=${selectedCaseId}::uuid) DESC, review.opened_at, section.grade, section.section
        LIMIT 50
      `.execute(this.db),
    ]);
    return { date: selectedDate, summary: summary.rows[0] ?? { pending: 0, quarantined: 0, accepted: 0, rejected: 0 }, cases: cases.rows };
  }

  async decideAttendanceReconciliation(user: AuthUser, caseId: string, body: unknown, request: AuthenticatedRequest) {
    const data = attendanceReconciliationDecisionSchema.parse(body);
    const review = await this.db.selectFrom("attendance_reconciliation_cases as review")
      .innerJoin("attendance_capture_batches as batch", "batch.id", "review.batch_id")
      .select([
        "review.id", "review.school_id", "review.state", "review.batch_id",
        "batch.class_section_id", "batch.term_id", "batch.date", "batch.source", "batch.source_reference",
        "batch.recorded_by", "batch.observed_at", "batch.received_at", "batch.roster_expires_at", "batch.expected_register_revision",
      ])
      .where("review.id", "=", caseId)
      .executeTakeFirst();
    if (!review) throw new NotFoundException("Attendance reconciliation case not found.");
    const membership = await this.requireSchoolRole(user, ["admin"], review.school_id);
    if (review.state !== "open") return this.attendanceContinuityWorkspace(user, review.date);
    if (data.decision === "reject") {
      const rejected = await this.db.transaction().execute(async (tx) => {
        const now = executionNow();
        const claimed = await tx.updateTable("attendance_reconciliation_cases").set({
          state: "rejected", decided_by: user.id, decided_at: now,
          decision_note: data.reason, updated_at: now,
        }).where("id", "=", review.id).where("state", "=", "open").returning("id").executeTakeFirst();
        if (!claimed) return false;
        await tx.updateTable("attendance_capture_batches").set({
          status: "rejected", resolved_by: user.id, resolved_at: now,
          resolution_note: data.reason, updated_at: now,
        }).where("id", "=", review.batch_id).where("status", "=", "quarantined").execute();
        await this.observationIngress?.transitionObservations(tx, {
          school_id: membership.school_id,
          source_type: "attendance.capture",
          source_ref: review.batch_id,
          state: "rejected",
        });
        await tx.insertInto("audit_events").values({
          action: "attendance.capture.rejected", actor_id: user.id, school_id: membership.school_id,
          target_type: "attendance_capture_batch", target_id: review.batch_id,
          request_id: request.requestId, ip_hash: null,
          metadata: { case_id: review.id, reason: data.reason, source: review.source, date: review.date },
        }).execute();
        return true;
      });
      if (!rejected) return this.attendanceContinuityWorkspace(user, review.date);
      return this.attendanceContinuityWorkspace(user, review.date);
    }

    const screen = await this.teacherAttendanceScreen(user, review.class_section_id, review.date);
    if (screen.class.term_id !== review.term_id)
      throw new ConflictException("The register teaching period changed. Review the retained attendance capture.");
    if (screen.register.revision !== data.expected_revision) {
      throw new ConflictException({ message: "The register changed after this review opened. Reload the queue before applying the observation.", code: "revision_conflict", current_revision: screen.register.revision });
    }
    if (screen.register.state === "locked") throw new ForbiddenException("Unlock the register before applying a reconciled observation.");
    const observations = await this.db.selectFrom("attendance_observations")
      .select(["student_id", "observed_status", "remarks"])
      .where("batch_id", "=", review.batch_id)
      .orderBy("student_id")
      .execute();
    const currentIds = [...screen.roster.map((student) => student.id)].sort();
    const observedIds = observations.map((item) => item.student_id).sort();
    if (currentIds.length !== observedIds.length || currentIds.some((id, index) => id !== observedIds[index])) {
      throw new ConflictException({ message: "The current class roster differs from this observation. Reject the batch and correct the live register manually.", code: "roster_changed" });
    }
    const reconciliationKey = `reconcile:${review.id}:${data.expected_revision}`;
    const previousKey = request.headers["idempotency-key"];
    request.headers["idempotency-key"] = reconciliationKey;
    let acceptedResult: unknown;
    try {
      acceptedResult = await this.db.transaction().execute(async (tx) => {
        const currentCase = await tx.selectFrom("attendance_reconciliation_cases").select(["id", "state"])
          .where("id", "=", review.id).forUpdate().executeTakeFirstOrThrow();
        if (currentCase.state !== "open") return null;
        const currentBatch = await tx.selectFrom("attendance_capture_batches").select(["id", "status"])
          .where("id", "=", review.batch_id).forUpdate().executeTakeFirstOrThrow();
        if (currentBatch.status !== "quarantined") throw new ConflictException("This capture already has a decision. Refresh the review queue.");
        const result = await this.saveTeacherAttendanceInTransaction(tx, user, {
          class_section_id: review.class_section_id, date: review.date, expected_revision: data.expected_revision,
          reason: `Reconciled ${review.source.replace("_", " ")} observation: ${data.reason}`,
          records: observations.map((item) => ({ student_id: item.student_id, status: item.observed_status, remarks: item.remarks })),
        }, request, { capture_channel: review.source === "live_app" ? "human_roll_call" : "offline_paper",
          observed_at: new Date(review.observed_at), evidence_refs: [`attendance_capture_batch:${review.batch_id}`] }, false, review.term_id);
        const participation = await findParticipationAcceptance(tx, review.school_id, user.id, reconciliationKey);
        if (!participation) throw new ConflictException("The reviewed attendance command could not be resolved. No decision was committed.");
        const accepted = { ...result, latest_capture: { id: review.batch_id, source: review.source,
          status: "accepted" as const, received_at: review.received_at, roster_expires_at: review.roster_expires_at } };
        await completeParticipationCapture(tx, { batch_id: review.batch_id, command_id: participation.id,
          register_id: participation.register_id, result_body: accepted, resolved_by: user.id, resolution_note: data.reason });
        await this.observationIngress?.transitionObservations(tx, {
          school_id: membership.school_id, source_type: "attendance.capture", source_ref: review.batch_id, state: "accepted",
        });
        const now = executionNow();
        await tx.updateTable("attendance_reconciliation_cases").set({ state: "accepted", decided_by: user.id,
          decided_at: now, decision_note: data.reason, updated_at: now }).where("id", "=", review.id).execute();
        await tx.insertInto("audit_events").values({
          action: "attendance.capture.reconciled", actor_id: user.id, school_id: membership.school_id,
          target_type: "attendance_capture_batch", target_id: review.batch_id, request_id: request.requestId, ip_hash: null,
          metadata: { case_id: review.id, reason: data.reason, source: review.source, date: review.date,
            participation_command_id: participation.id, participation_register_id: participation.register_id },
        }).execute();
        return accepted;
      });
    } finally {
      if (previousKey === undefined) delete request.headers["idempotency-key"];
      else request.headers["idempotency-key"] = previousKey;
    }
    return { ...(await this.attendanceContinuityWorkspace(user, review.date)), applied_register: acceptedResult };
  }

  async setAttendanceRegisterLock(user: AuthUser, classSectionId: string, locked: boolean, body: unknown, request: AuthenticatedRequest) {
    const data = attendanceLockSchema.parse(body);
    const target = await this.db.selectFrom("class_sections").select("school_id").where("id", "=", classSectionId).executeTakeFirst();
    if (!target) throw new NotFoundException("Class section not found.");
    await this.requireSchoolRole(user, ["admin"], target.school_id);
    if (!locked && !data.reason) throw new BadRequestException("A reason is required to reopen a locked register.");
    if (!this.participation) throw new ConflictException("The shared attendance adapter is unavailable.");
    const changed = await this.db.transaction().execute(async (tx) => {
        const prepared = await this.participation!.prepareDailyInTransaction(tx,user,target.school_id,classSectionId,data.date,true);
        const current = (await sql<{ state: string; revision: number }>`SELECT state,revision FROM activity_attendance_registers
          WHERE id=${prepared.register_id}::uuid FOR UPDATE`.execute(tx)).rows[0]!;
        if ((locked && current.state==='locked') || (!locked && current.state!=='locked')) return false;
        const commandRequest = {...request,headers:{...request.headers,"idempotency-key":request.headers["idempotency-key"] ?? `legacy-lifecycle:${request.requestId}`}} as AuthenticatedRequest;
        await this.participation!.transitionInTransaction(tx,user,target.school_id,prepared.register_id,locked ? "finalize" : "reopen",
          {expected_revision: current.revision,...(data.reason ? {reason:data.reason} : {})},commandRequest);
        return true;
      });
    return {...await this.teacherAttendanceScreen(user,classSectionId,data.date),lifecycle_changed:changed};
  }

  async attendanceRegisterHistory(user: AuthUser, classSectionId: string, selectedDate: string) {
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const target = await this.db.selectFrom("class_sections").select("school_id").where("id", "=", classSectionId).executeTakeFirst();
    if (!target) throw new NotFoundException("Class section not found.");
    await this.requireSchoolRole(user, ["admin"], target.school_id);
    const screen = await this.teacherAttendanceScreen(user, classSectionId, selectedDate);
    const [revisions, submissions] = await Promise.all([
      sql<any>`
        SELECT history.id, history.student_id, history.previous_status, history.new_status,
          history.previous_remarks, history.new_remarks, history.reason,
          history.register_revision, history.created_at,
          trim(concat_ws(' ', student_user.first_name, student_user.last_name)) AS student_name,
          trim(concat_ws(' ', actor.first_name, actor.last_name)) AS changed_by_name
        FROM attendance_record_revisions history
        JOIN students student ON student.id=history.student_id
        JOIN school_people student_user ON student_user.id=student.person_id
        JOIN users actor ON actor.id=history.changed_by
        WHERE history.class_section_id=${classSectionId}::uuid AND history.date=${selectedDate}::date
        ORDER BY history.register_revision DESC, student_name, history.id DESC
      `.execute(this.db),
      sql<any>`
        SELECT submission.id, submission.register_revision, submission.records_count,
          submission.changed_count, submission.created_at, submission.capture_source,
          submission.observed_at, batch.source_reference,
          trim(concat_ws(' ', actor.first_name, actor.last_name)) AS submitted_by_name
        FROM attendance_submissions submission JOIN users actor ON actor.id=submission.submitted_by
        LEFT JOIN attendance_capture_batches batch ON batch.id=submission.capture_batch_id
        WHERE submission.class_section_id=${classSectionId}::uuid AND submission.date=${selectedDate}::date
        ORDER BY submission.register_revision DESC, submission.created_at DESC
      `.execute(this.db),
    ]);
    return { date: selectedDate, class: screen.class, register: screen.register, submissions: submissions.rows, revisions: revisions.rows };
  }

  private async principalHomeAttendance(user: AuthUser, selectedDateValue?: string) {
    const membership = await this.requireSchoolRole(user, ["admin"]);
    const selectedDate = selectedDateValue ?? await this.schoolLocalDate(membership.school_id);
    if (!datePattern.test(selectedDate)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const workspace = await attendanceWorkspace(this.db, membership.school_id, user.id, membership.role, selectedDate);
    const classContext = new Map(workspace.map((item) => [item.class_section_id, item]));
    const classes = await sql<any>`
      WITH attendance_rollup AS (
        SELECT e.class_section_id, e.term_id,
          count(*)::int AS student_count,
          count(ar.id)::int AS marked_count,
          count(ar.id) FILTER (WHERE ar.status <> 'excused')::int AS scored_count,
          COALESCE(sum(CASE
            WHEN ar.status IN ('present','late') THEN 1.0
            WHEN ar.status='half_day' THEN 0.5
            ELSE 0
          END), 0)::numeric AS attending_count,
          count(ar.id) FILTER (WHERE ar.status='absent')::int AS absent_count,
          count(ar.id) FILTER (WHERE ar.status='late')::int AS late_count,
          count(ar.id) FILTER (WHERE ar.status='excused')::int AS excused_count
        FROM enrollments e
        JOIN class_sections section ON section.id=e.class_section_id
        LEFT JOIN attendance_records ar ON ar.student_id=e.student_id
          AND ar.class_section_id=e.class_section_id AND ar.date=${selectedDate}::date
        WHERE e.is_active AND section.school_id=${membership.school_id}::uuid AND e.enrolled_on<=${selectedDate}::date
        GROUP BY e.class_section_id, e.term_id
      ), timetable_rollup AS (
        SELECT ts.class_section_id, ts.term_id,
          count(*)::int AS timetable_slots,
          count(*) FILTER (WHERE ts.teacher_user_id IS NULL AND ts.slot_type='class')::int AS unassigned_slots
        FROM effective_school_schedule(${membership.school_id}::uuid,${selectedDate}::date) ts
        JOIN class_sections section ON section.id=ts.class_section_id
        WHERE section.school_id=${membership.school_id}::uuid
          AND ts.weekday=${isoWeekday(selectedDate)} AND NOT ts.cancelled
        GROUP BY ts.class_section_id, ts.term_id
      )
      SELECT cs.id, cs.grade, cs.section, cs.cohort_kind, cs.room_number,
        t.id AS term_id, t.name AS term_name, t.academic_year,
        reg.state AS register_state, reg.revision AS register_revision,
        COALESCE(attendance.student_count, 0)::int AS student_count,
        COALESCE(attendance.marked_count, 0)::int AS marked_count,
        COALESCE(attendance.scored_count, 0)::int AS scored_count,
        COALESCE(attendance.attending_count, 0)::numeric AS attending_count,
        COALESCE(attendance.absent_count, 0)::int AS absent_count,
        COALESCE(attendance.late_count, 0)::int AS late_count,
        COALESCE(attendance.excused_count, 0)::int AS excused_count,
        COALESCE(timetable.timetable_slots, 0)::int AS timetable_slots,
        COALESCE(timetable.unassigned_slots, 0)::int AS unassigned_slots
      FROM class_sections cs
      JOIN academic_terms t ON ${sameTeachingCalendar('cs','t')}
        AND ${selectedDate}::date BETWEEN t.starts_on AND t.ends_on
      LEFT JOIN attendance_rollup attendance
        ON attendance.class_section_id=cs.id AND attendance.term_id=t.id
      LEFT JOIN attendance_registers reg
        ON reg.class_section_id=cs.id AND reg.term_id=t.id AND reg.date=${selectedDate}::date
      LEFT JOIN timetable_rollup timetable
        ON timetable.class_section_id=cs.id AND timetable.term_id=t.id
      WHERE cs.school_id=${membership.school_id}::uuid
      ORDER BY cs.grade, cs.section
    `.execute(this.db);
    const operationalRows = classes.rows.filter((row) => classContext.get(row.id)?.term_id === row.term_id);
    const dueRows = operationalRows.filter((row) => classContext.get(row.id)?.can_mark);
    const totals = dueRows.reduce((result, row) => ({
      students: result.students + Number(row.student_count), marked: result.marked + Number(row.marked_count),
      scored: result.scored + Number(row.scored_count), attending: result.attending + Number(row.attending_count),
      absent: result.absent + Number(row.absent_count), late: result.late + Number(row.late_count),
      excused: result.excused + Number(row.excused_count),
    }), { students: 0, marked: 0, scored: 0, attending: 0, absent: 0, late: 0, excused: 0 });
    const summary = {
      ...totals,
      attendance_percentage: totals.scored ? Math.round(totals.attending * 10_000 / totals.scored) / 100 : 0,
      classes_total: dueRows.length,
      classes_submitted: dueRows.filter((row) => ["submitted", "locked"].includes(row.register_state) && classContext.get(row.id)?.submission_authorized !== false).length,
    };
    return { membership, selectedDate, classContext, operationalRows, dueRows, summary, classRows: classes.rows };
  }

  async principalHomeSummary(user: AuthUser, date?: string): Promise<PrincipalHomeSummary> {
    const { membership, selectedDate, classRows, summary } = await this.principalHomeAttendance(user, date);
    return {
      contract: principalHomeSummaryContract,
      school_id: membership.school_id,
      date: selectedDate,
      attendance: summary,
      timetable: {
        scheduled_slots: classRows.reduce((sum, row) => sum + Number(row.timetable_slots), 0),
        unassigned_class_slots: classRows.reduce((sum, row) => sum + Number(row.unassigned_slots), 0),
      },
    };
  }

  async principalHomeScreen(user: AuthUser, selectedDateValue?: string) {
    const { membership, selectedDate, classContext, operationalRows, dueRows, summary } = await this.principalHomeAttendance(user, selectedDateValue);
    const exceptions = await sql<any>`
      WITH scores AS (
        SELECT st.id, st.admission_number, u.first_name, u.last_name, cs.id AS class_section_id, cs.grade, cs.section, cs.cohort_kind,
          t.attendance_threshold, count(ar.id) FILTER (WHERE ar.status <> 'excused')::int AS recorded_days,
          COALESCE(sum(CASE WHEN ar.status IN ('present','late') THEN 1.0 WHEN ar.status='half_day' THEN 0.5 ELSE 0 END),0)::numeric AS points
        FROM students st JOIN school_people u ON u.id=st.person_id JOIN enrollments e ON e.student_id=st.id AND e.is_active
        JOIN class_sections cs ON cs.id=e.class_section_id JOIN academic_terms t ON t.id=e.term_id AND t.is_active
        LEFT JOIN attendance_records ar ON ar.student_id=st.id
          AND ar.date BETWEEN t.starts_on AND LEAST(t.ends_on, ${selectedDate}::date)
        WHERE st.school_id=${membership.school_id}::uuid
        GROUP BY st.id, st.admission_number, u.first_name, u.last_name, cs.id, cs.grade, cs.section, cs.cohort_kind, t.attendance_threshold
      ) SELECT *, round(points*100.0/NULLIF(recorded_days,0),2) AS percentage FROM scores
      WHERE recorded_days >= 5 AND points*100.0/NULLIF(recorded_days,0) < attendance_threshold
      ORDER BY percentage, grade, section LIMIT 20
    `.execute(this.db);
    const [followupActions, eventActions, operatingDay] = await Promise.all([
      this.followupHomeActions(user, "staff"),
      this.staffEventHomeActions(user, membership.school_id, "principal"),
      this.operatingDay?.project(user, membership.school_id, selectedDate) ?? Promise.resolve(null),
    ]);
    const pendingRegisters = dueRows
      .filter((row) => !["submitted", "locked"].includes(classContext.get(row.id)?.submission_status ?? "not_started"))
      .map((row) => {
        const context = classContext.get(row.id)!;
        const status = context.submission_status ?? "not_started";
        return {
          id: `attendance-register:${row.id}:${selectedDate}`,
          kind: "attendance_register",
          priority: status === "in_progress" ? "high" : "normal",
          title: `${classLabel(row)} register is ${status === "in_progress" ? "unfinished" : "due"}`,
          detail: `${Number(row.marked_count)}/${Number(row.student_count)} students marked.`,
          status_label: status === "in_progress" ? "Partly marked" : "Not started",
          action_label: "Review register",
          href: `/areas/attendance/coordination?class_section_id=${encodeURIComponent(row.id)}&date=${selectedDate}`,
          source_id: row.id,
          occurs_at: context.starts_at ? `${selectedDate}T${String(context.starts_at).slice(0, 8)}` : null,
          due_at: context.ends_at ? `${selectedDate}T${String(context.ends_at).slice(0, 8)}` : null,
        } satisfies HomeAction;
      });
    const unfinishedRegisterCount = pendingRegisters.filter((action) => action.priority === "high").length;
    const registerActions: HomeAction[] = pendingRegisters.length === 0 ? [] : pendingRegisters.length === 1
      ? pendingRegisters
      : [{
          id: `attendance-registers:${membership.school_id}:${selectedDate}`,
          kind: "attendance_register",
          priority: unfinishedRegisterCount > 0 ? "high" : "normal",
          title: `${pendingRegisters.length} attendance registers need attention`,
          detail: unfinishedRegisterCount > 0
            ? `${unfinishedRegisterCount} partly marked, ${pendingRegisters.length - unfinishedRegisterCount} not started.`
            : `${pendingRegisters.length} registers have not been started.`,
          status_label: unfinishedRegisterCount > 0 ? "Attendance in progress" : "Attendance due",
          action_label: "Review registers",
          href: `/areas/attendance/coordination?date=${selectedDate}`,
          source_id: membership.school_id,
          occurs_at: null,
          due_at: `${selectedDate}T23:59:59`,
        }];
    const allHomeActions = [...followupActions, ...registerActions, ...eventActions];
    return {
      date: selectedDate,
      principal: { id: user.id, name: `${user.first_name} ${user.last_name}`.trim() },
      summary,
      classes: operationalRows.map((row) => ({ ...classContext.get(row.id), ...row, name: classLabel(row), submission_status: classContext.get(row.id)?.submission_status ?? "not_started", attendance_percentage: Number(row.scored_count) ? Math.round(Number(row.attending_count) * 10_000 / Number(row.scored_count)) / 100 : 0 })),
      exceptions: exceptions.rows.map((row) => ({ ...row, name: `${row.first_name} ${row.last_name}`.trim(), class_name: classLabel(row), percentage: Number(row.percentage), threshold: Number(row.attendance_threshold) })),
      home_actions: sortHomeActions(allHomeActions).slice(0, 6),
      more_attention: moreAttentionCounts(allHomeActions, "staff"),
      operating_day: operatingDay,
    };
  }

  async principalTimetableScreen(user: AuthUser, requestedTermId?: string, includeNamedCalendars = false) {
    const membership = await this.requireSchoolRole(user, ["admin"]);
    const terms = (await sql<{
      id: string; academic_year: string; name: string; starts_on: string; ends_on: string; is_active: boolean;
      calendar_id: string | null; calendar_name: string | null;
    }>`
      SELECT term.id,term.academic_year,term.name,term.starts_on::text,term.ends_on::text,term.is_active,
        term.calendar_id,calendar.name AS calendar_name
      FROM academic_terms term LEFT JOIN academic_calendars calendar
        ON calendar.school_id=term.school_id AND calendar.id=term.calendar_id
      WHERE term.school_id=${membership.school_id}::uuid AND term.period_kind='teaching'
        AND (${includeNamedCalendars} OR term.calendar_id IS NULL)
      ORDER BY term.starts_on DESC,term.id`.execute(this.db)).rows;
    const institutionTerms = terms.filter(term => term.calendar_id === null);
    const namedActive = terms.filter(term => term.calendar_id !== null && term.is_active);
    const defaultTerm = institutionTerms.find(term => term.is_active) ?? institutionTerms[0]
      ?? (namedActive.length === 1 ? namedActive[0] : terms.length === 1 ? terms[0] : undefined);
    const selectedTerm = requestedTermId ? terms.find(term => term.id === requestedTermId) : defaultTerm;
    if (requestedTermId && !selectedTerm) throw new BadRequestException("Choose a teaching period available in this institution.");
    if (!selectedTerm) {
      return {
        terms, selected_term_id: null, classes: [], subjects: [], teachers: [], slots: [], conflicts: [],
        calendar_exceptions: [], coverage: [], school_date: await this.schoolLocalDate(membership.school_id),
      };
    }
    const [classes, subjects, teachers, slots, calendarExceptions, coverage, schoolDate] = await Promise.all([
      this.db.selectFrom("class_sections").selectAll().where("school_id", "=", membership.school_id).where("academic_year", "=", selectedTerm.academic_year)
        .where(sql<boolean>`calendar_id IS NOT DISTINCT FROM ${selectedTerm.calendar_id}::uuid`).orderBy("grade").orderBy("section").orderBy("id").execute(),
      this.db.selectFrom("subjects").select(["id", "code", "name", "short_name", "color"]).where("school_id", "=", membership.school_id).orderBy("name").execute(),
      this.db.selectFrom("school_memberships as m").innerJoin("users as u", "u.id", "m.user_id").select(["u.id", "u.first_name", "u.last_name"]).where("m.school_id", "=", membership.school_id).where("m.role", "=", "staff").where("m.is_active", "=", true).execute(),
      sql<any>`SELECT ts.*, cs.grade, cs.section, cs.cohort_kind, s.name AS subject_name, u.first_name, u.last_name FROM timetable_slots ts JOIN class_sections cs ON cs.id=ts.class_section_id LEFT JOIN subjects s ON s.id=ts.subject_id LEFT JOIN users u ON u.id=ts.teacher_user_id WHERE cs.school_id=${membership.school_id}::uuid AND ts.term_id=${selectedTerm.id}::uuid AND cs.academic_year=${selectedTerm.academic_year}
        AND cs.calendar_id IS NOT DISTINCT FROM ${selectedTerm.calendar_id}::uuid ORDER BY ts.weekday,ts.period_number,cs.grade,cs.section`.execute(this.db),
      this.db.selectFrom("school_calendar_days")
        .select(["id", "date", "is_instructional", "label", "kind", "reason", "revision"])
        .where("school_id", "=", membership.school_id)
        .where("date", ">=", dateOnly(selectedTerm.starts_on)).where("date", "<=", dateOnly(selectedTerm.ends_on))
        .orderBy("date").execute(),
      sql<{
        class_section_id: string; subject_id: string; weekly_periods: number; weekly_minutes: number;
        projected_periods: number; projected_minutes: number; target_minutes: number | null; revision: number | null;
      }>`
        WITH baseline AS (
          SELECT slot.class_section_id,slot.subject_id,
            count(*)::int AS weekly_periods,
            round(sum(extract(epoch FROM (slot.ends_at-slot.starts_at))/60))::int AS weekly_minutes
          FROM timetable_slots slot
          JOIN class_sections class ON class.id=slot.class_section_id
          WHERE class.school_id=${membership.school_id}::uuid
            AND slot.term_id=${selectedTerm.id}::uuid
            AND slot.slot_type='class' AND slot.subject_id IS NOT NULL
          GROUP BY slot.class_section_id,slot.subject_id
        ), effective AS (
          SELECT schedule.class_section_id,schedule.subject_id,
            count(*)::int AS projected_periods,
            round(sum(extract(epoch FROM (schedule.ends_at-schedule.starts_at))/60))::int AS projected_minutes
          FROM generate_series(${dateOnly(selectedTerm.starts_on)}::date,${dateOnly(selectedTerm.ends_on)}::date,'1 day') day
          CROSS JOIN LATERAL effective_school_schedule(${membership.school_id}::uuid,day::date) schedule
          WHERE schedule.term_id=${selectedTerm.id}::uuid
            AND schedule.slot_type='class' AND schedule.subject_id IS NOT NULL AND NOT schedule.cancelled
          GROUP BY schedule.class_section_id,schedule.subject_id
        )
        SELECT class.id AS class_section_id,subject.id AS subject_id,
          COALESCE(baseline.weekly_periods,0)::int AS weekly_periods,
          COALESCE(baseline.weekly_minutes,0)::int AS weekly_minutes,
          COALESCE(effective.projected_periods,0)::int AS projected_periods,
          COALESCE(effective.projected_minutes,0)::int AS projected_minutes,
          target.target_minutes,target.revision
        FROM class_sections class CROSS JOIN subjects subject
        LEFT JOIN baseline ON baseline.class_section_id=class.id AND baseline.subject_id=subject.id
        LEFT JOIN effective ON effective.class_section_id=class.id AND effective.subject_id=subject.id
        LEFT JOIN curriculum_subject_targets target ON target.term_id=${selectedTerm.id}::uuid
          AND target.class_section_id=class.id AND target.subject_id=subject.id
        WHERE class.school_id=${membership.school_id}::uuid
          AND class.academic_year=${selectedTerm.academic_year}
          AND class.calendar_id IS NOT DISTINCT FROM ${selectedTerm.calendar_id}::uuid
          AND subject.school_id=${membership.school_id}::uuid
        ORDER BY class.grade,class.section,subject.name
      `.execute(this.db),
      this.schoolLocalDate(membership.school_id),
    ]);
    const conflicts = await sql<any>`
      SELECT a.id AS first_slot_id, b.id AS second_slot_id, a.weekday, a.starts_at, a.ends_at,
        CASE WHEN a.teacher_user_id=b.teacher_user_id AND a.teacher_user_id IS NOT NULL THEN 'teacher' ELSE 'room' END AS type
      FROM timetable_slots a JOIN timetable_slots b ON a.id < b.id AND a.weekday=b.weekday
        AND a.starts_at < b.ends_at AND b.starts_at < a.ends_at
        AND ((a.teacher_user_id=b.teacher_user_id AND a.teacher_user_id IS NOT NULL) OR (a.room=b.room AND a.room<>''))
      JOIN class_sections cs ON cs.id=a.class_section_id WHERE cs.school_id=${membership.school_id}::uuid AND a.term_id=${selectedTerm.id}::uuid AND b.term_id=${selectedTerm.id}::uuid
        AND cs.academic_year=${selectedTerm.academic_year} AND cs.calendar_id IS NOT DISTINCT FROM ${selectedTerm.calendar_id}::uuid
        AND EXISTS(SELECT 1 FROM class_sections peer WHERE peer.id=b.class_section_id AND peer.school_id=cs.school_id
          AND peer.academic_year=cs.academic_year AND peer.calendar_id IS NOT DISTINCT FROM cs.calendar_id)
      ORDER BY a.weekday,a.starts_at
    `.execute(this.db);
    return {
      terms,
      selected_term_id: selectedTerm.id,
      classes: classes.map((row) => ({ ...row, name: classLabel(row) })), subjects,
      teachers: teachers.map((row) => ({ id: row.id, name: `${row.first_name} ${row.last_name}`.trim() })),
      slots: slots.rows.map((row) => ({ ...row, class_name: classLabel(row), display_title: row.subject_name ?? row.title, teacher_name: row.teacher_user_id ? `${row.first_name} ${row.last_name}`.trim() : null, weekday_label: weekdayLabels[row.weekday] })),
      conflicts: conflicts.rows,
      calendar_exceptions: calendarExceptions,
      coverage: coverage.rows.map((row) => ({
        ...row,
        weekly_periods: Number(row.weekly_periods), weekly_minutes: Number(row.weekly_minutes),
        projected_periods: Number(row.projected_periods), projected_minutes: Number(row.projected_minutes),
        target_minutes: row.target_minutes === null ? null : Number(row.target_minutes),
        revision: row.revision === null ? null : Number(row.revision),
      })),
      school_date: schoolDate,
    };
  }

  async setCurriculumSubjectTarget(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    const data = curriculumTargetSchema.parse(body);
    const membership = await this.requireSchoolRole(user, ["admin"]);
    return this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx, membership.school_id);
      const scope = await sql`SELECT 1 FROM class_sections section
        JOIN academic_terms period ON ${sameTeachingCalendar("section", "period")}
        JOIN subjects subject ON subject.school_id=section.school_id AND subject.id=${data.subject_id}::uuid
        WHERE section.school_id=${membership.school_id}::uuid AND section.id=${data.class_section_id}::uuid
          AND period.id=${data.term_id}::uuid FOR SHARE OF section,period,subject`.execute(tx);
      if (!scope.rows.length) {
        throw new BadRequestException("Choose a class and teaching period from the same academic calendar and year, and an institution subject.");
      }
      const current = await tx.selectFrom("curriculum_subject_targets").selectAll()
        .where("term_id", "=", data.term_id).where("class_section_id", "=", data.class_section_id)
        .where("subject_id", "=", data.subject_id).forUpdate().executeTakeFirst();
      if ((current?.revision ?? 0) !== data.expected_revision) {
        throw new ConflictException("This subject target changed in another session. Refresh and try again.");
      }
      const target = current
        ? await tx.updateTable("curriculum_subject_targets").set({
            target_minutes: data.target_minutes,
            revision: current.revision + 1,
            updated_by: user.id,
            updated_at: executionNow(),
          }).where("term_id", "=", data.term_id).where("class_section_id", "=", data.class_section_id)
            .where("subject_id", "=", data.subject_id).returningAll().executeTakeFirstOrThrow()
        : await tx.insertInto("curriculum_subject_targets").values({
            school_id: membership.school_id,
            term_id: data.term_id,
            class_section_id: data.class_section_id,
            subject_id: data.subject_id,
            target_minutes: data.target_minutes,
            updated_by: user.id,
          }).returningAll().executeTakeFirstOrThrow();
      await tx.insertInto("audit_events").values({
        action: current ? "timetable.curriculum_target.updated" : "timetable.curriculum_target.created",
        actor_id: user.id, school_id: membership.school_id,
        target_type: "curriculum_subject_target", target_id: data.class_section_id,
        request_id: request.requestId, ip_hash: null,
        metadata: {
          term_id: data.term_id, class_section_id: data.class_section_id, subject_id: data.subject_id,
          previous_minutes: current?.target_minutes ?? null, target_minutes: data.target_minutes, reason: data.reason,
        },
      }).execute();
      await this.events.enqueueTimetableUpdate(tx, {
        schoolId: membership.school_id, classSectionId: data.class_section_id,
        slotId: data.class_section_id, requestId: request.requestId, action: "updated",
      });
      return target;
    });
  }

  async createSchoolClosure(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    if (hasCampusClosureScope(body)) {
      const input = campusClosureCreate.parse(body);
      const membership = await this.requireSchoolRole(user, ["admin"]);
      if (!this.temporal) throw new ConflictException("Closure history is unavailable. Try again shortly.");
      return changeCampusClosure(this.db, this.coverage, this.temporal, this.events, membership.school_id, request, { action: "created", input });
    }
    const data = schoolClosureSchema.parse(body);
    const membership = await this.requireSchoolRole(user, ["admin"]);
    const [term, schoolDate] = await Promise.all([
      this.db.selectFrom("academic_terms").select(["id", "starts_on", "ends_on"])
        .where("id", "=", data.term_id).where("school_id", "=", membership.school_id).where("period_kind", "=", "teaching").executeTakeFirst(),
      this.schoolLocalDate(membership.school_id),
    ]);
    if (!term || data.starts_on < dateOnly(term.starts_on) || data.ends_on > dateOnly(term.ends_on)) {
      throw new BadRequestException("The closure dates must fall inside the selected academic term.");
    }
    if (data.starts_on < schoolDate) throw new BadRequestException("Past school-calendar dates cannot be changed here.");
    const dates = (await sql<{ date: string }>`
      SELECT day::date::text AS date
      FROM generate_series(${data.starts_on}::date,${data.ends_on}::date,'1 day') day
      ORDER BY day
    `.execute(this.db)).rows.map((row) => row.date);
    return this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx, membership.school_id);
      const existing = await tx.selectFrom("school_calendar_days").select(["date", "label"])
        .where("school_id", "=", membership.school_id).where("date", "in", dates).executeTakeFirst();
      if (existing) throw new ConflictException(`${dateOnly(existing.date)} already has a school-calendar override: ${existing.label || "Calendar override"}.`);
      const attendanceConflict = await sql<{ date: string }>`
        SELECT register.date::text AS date
        FROM attendance_registers register
        WHERE register.school_id=${membership.school_id}::uuid AND register.date=ANY(${dates}::date[])
          AND (register.state IN ('submitted','locked') OR EXISTS (
            SELECT 1 FROM attendance_records record
            WHERE record.class_section_id=register.class_section_id AND record.date=register.date
          ))
        ORDER BY register.date LIMIT 1
      `.execute(tx);
      if (attendanceConflict.rows[0]) {
        throw new ConflictException(`Attendance has already been recorded for ${attendanceConflict.rows[0].date}. Resolve the register before closing this date.`);
      }
      const pendingRows = dates.map((date) => ({
        id: randomUUID(), school_id: membership.school_id, date, is_instructional: false,
        label: data.label, kind: data.kind, reason: data.reason,
        created_by: user.id, updated_by: user.id,
      }));
      const coverageReconciliationInput = {
        school_id: membership.school_id,
        from: data.starts_on,
        to: data.ends_on,
        actor_user_id: user.id,
        correlation_id: request.requestId,
        cause: {
          kind: "calendar_closure_created",
          source_domain: "calendar",
          source_record_id: pendingRows[0]!.id,
          source_revision: 1,
        },
      };
      // A closure hides the planned occurrence. Import retained accepted cover
      // before the calendar write so its exact source remains resolvable.
      const coveragePreparation =
        await this.coverage.prepareEffectiveCoverageProjection(
          tx,
          coverageReconciliationInput,
        );
      const rows = await tx.insertInto("school_calendar_days").values(pendingRows)
        .returning(["id", "date", "is_instructional", "label", "kind", "reason", "revision"]).execute();
      const school = await tx.selectFrom("schools").select(["name", "timezone"]).where("id", "=", membership.school_id).executeTakeFirstOrThrow();
      await this.temporal?.recordCalendarClosure(tx, {
        school_id: membership.school_id,
        actor_user_id: user.id,
        institution: {
          kind: "institution", domain: "institutions", domain_id: membership.school_id,
          label: school.name, lifecycle_state: "active", source_revision: 1, metadata: {},
        },
        action: "created",
        source_record_id: rows[0]!.id,
        source_revision: rows[0]!.revision,
        dates,
        timezone: school.timezone,
        label: data.label,
        closure_kind: data.kind,
        occurred_at: executionNow().toISOString(),
        correlation_id: request.requestId,
      });
      const coverageReceipt = await this.coverage.reconcileEffectiveCoverage(
        tx,
        coverageReconciliationInput,
      );
      await tx.insertInto("audit_events").values({
        action: "school_calendar.closure.created", actor_id: user.id, school_id: membership.school_id,
        target_type: "school_calendar_range", target_id: rows[0]!.id,
        request_id: request.requestId, ip_hash: null,
        metadata: { term_id: data.term_id, starts_on: data.starts_on, ends_on: data.ends_on, kind: data.kind, label: data.label, reason: data.reason, coverage_projection_preparation: coveragePreparation, coverage_reconciliation: coverageReceipt },
      }).execute();
      const audience = (await sql<{ user_id: string }>`
        SELECT DISTINCT membership.user_id
        FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
        WHERE membership.school_id=${membership.school_id}::uuid AND membership.is_active
      `.execute(tx)).rows.map((row) => row.user_id);
      const notify = data.kind === "emergency_closure" ? audience : [];
      const attentionRevision = (await sql<{ revision: number }>`
        INSERT INTO calendar_attention_topics (
          school_id,date,revision,source_id,change_kind,record_revision,updated_at
        ) VALUES (
          ${membership.school_id}::uuid,${data.starts_on}::date,1,
          ${rows[0]!.id}::uuid,'created',${rows[0]!.revision},clock_timestamp()
        )
        ON CONFLICT (school_id,date) DO UPDATE SET
          revision=calendar_attention_topics.revision + 1,
          source_id=EXCLUDED.source_id,
          change_kind=EXCLUDED.change_kind,
          record_revision=EXCLUDED.record_revision,
          updated_at=clock_timestamp()
        RETURNING revision
      `.execute(tx)).rows[0]!.revision;
      await this.events.enqueueUserEvent(tx, {
        schoolId: membership.school_id, eventType: "calendar.updated",
        aggregateType: "school_calendar_range", aggregateId: rows[0]!.id,
        audienceUserIds: audience,
        payload: {
          action: "closure_created", starts_on: data.starts_on, ends_on: data.ends_on,
          refresh: ["calendar", "day-plans", "student.home", "student.timetable", "parent.home", "parent.timetable", "teacher.home", "principal.home", "principal.timetable", "notifications", "attention", "workspace"],
        },
        idempotencyKey: `calendar:${request.requestId}:created:${rows[0]!.id}`,
        notificationUserIds: notify,
        notificationPayload: notify.length ? {
          kind: "general", title: data.label,
          body: data.starts_on === data.ends_on ? `${data.reason} School is closed on ${data.starts_on}.` : `${data.reason} School is closed from ${data.starts_on} to ${data.ends_on}.`,
          parent_link: `/areas/calendar?scope=dependent&date=${data.starts_on}&calendar_change_id=${encodeURIComponent(rows[0]!.id)}&calendar_change_kind=created&calendar_revision=${attentionRevision}&calendar_record_revision=${rows[0]!.revision}`,
          student_link: `/areas/calendar?scope=self&date=${data.starts_on}&calendar_change_id=${encodeURIComponent(rows[0]!.id)}&calendar_change_kind=created&calendar_revision=${attentionRevision}&calendar_record_revision=${rows[0]!.revision}`,
          staff_link: `/areas/calendar?surface=assigned&date=${data.starts_on}&calendar_change_id=${encodeURIComponent(rows[0]!.id)}&calendar_change_kind=created&calendar_revision=${attentionRevision}&calendar_record_revision=${rows[0]!.revision}`,
          admin_link: `/areas/calendar?surface=manage&date=${data.starts_on}&calendar_change_id=${encodeURIComponent(rows[0]!.id)}&calendar_change_kind=created&calendar_revision=${attentionRevision}&calendar_record_revision=${rows[0]!.revision}`,
          attention_eligible: true,
          attention_module: "calendar",
          attention_source_kind: "calendar_change",
          attention_source_id: rows[0]!.id,
          attention_source_revision: attentionRevision,
          attention_topic_key: `calendar:${membership.school_id}:${data.starts_on}`,
          calendar_change_kind: "created",
          calendar_record_revision: rows[0]!.revision,
          starts_on: data.starts_on,
          ends_on: data.ends_on,
        } : null,
      });
      return { created: true as const, results: rows };
    });
  }

  async deleteSchoolClosure(user: AuthUser, date: string, body: unknown, request: AuthenticatedRequest) {
    if (hasCampusClosureScope(body)) {
      const input = campusClosureRemove.parse(body);
      const membership = await this.requireSchoolRole(user, ["admin"]);
      if (!this.temporal) throw new ConflictException("Closure history is unavailable. Try again shortly.");
      return changeCampusClosure(this.db, this.coverage, this.temporal, this.events, membership.school_id, request, { action: "removed", input, date: z.iso.date().parse(date) });
    }
    if (!datePattern.test(date)) throw new BadRequestException("Use ISO date format YYYY-MM-DD.");
    const data = schoolClosureDeleteSchema.parse(body);
    const membership = await this.requireSchoolRole(user, ["admin"]);
    const schoolDate = await this.schoolLocalDate(membership.school_id);
    if (date < schoolDate) throw new BadRequestException("Past school-calendar dates cannot be changed here.");
    return this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx, membership.school_id);
      const current = await tx.selectFrom("school_calendar_days").selectAll()
        .where("school_id", "=", membership.school_id).where("date", "=", date).forUpdate().executeTakeFirst();
      if (!current || current.is_instructional || current.kind === "instructional_override") throw new NotFoundException("School closure not found.");
      if (current.revision !== data.expected_revision) throw new ConflictException("This school-calendar date changed in another session. Refresh and try again.");
      const attendanceConflict = await sql<{ found: boolean }>`
        SELECT EXISTS (
          SELECT 1 FROM attendance_registers register
          WHERE register.school_id=${membership.school_id}::uuid AND register.date=${date}::date
            AND (register.state IN ('submitted','locked') OR EXISTS (
              SELECT 1 FROM attendance_records record
              WHERE record.class_section_id=register.class_section_id AND record.date=register.date
            ))
        ) AS found
      `.execute(tx);
      if (attendanceConflict.rows[0]?.found) throw new ConflictException("Attendance exists for this date, so the closure cannot be removed here.");
      const coverageReconciliationInput = {
        school_id: membership.school_id,
        from: date,
        to: date,
        actor_user_id: user.id,
        correlation_id: request.requestId,
        cause: {
          kind: "calendar_closure_removed",
          source_domain: "calendar",
          source_record_id: current.id,
          source_revision: current.revision,
        },
      };
      const coveragePreparation =
        await this.coverage.prepareEffectiveCoverageProjection(
          tx,
          coverageReconciliationInput,
        );
      await tx.deleteFrom("school_calendar_days").where("id", "=", current.id).execute();
      const school = await tx.selectFrom("schools").select(["name", "timezone"]).where("id", "=", membership.school_id).executeTakeFirstOrThrow();
      await this.temporal?.recordCalendarClosure(tx, {
        school_id: membership.school_id,
        actor_user_id: user.id,
        institution: {
          kind: "institution", domain: "institutions", domain_id: membership.school_id,
          label: school.name, lifecycle_state: "active", source_revision: 1, metadata: {},
        },
        action: "removed",
        source_record_id: current.id,
        source_revision: current.revision,
        dates: [date],
        timezone: school.timezone,
        label: current.label || "School closure",
        closure_kind: current.kind,
        occurred_at: executionNow().toISOString(),
        correlation_id: request.requestId,
      });
      const coverageReceipt = await this.coverage.reconcileEffectiveCoverage(
        tx,
        coverageReconciliationInput,
      );
      await tx.insertInto("audit_events").values({
        action: "school_calendar.closure.removed", actor_id: user.id, school_id: membership.school_id,
        target_type: "school_calendar_day", target_id: current.id,
        request_id: request.requestId, ip_hash: null,
        metadata: { date, label: current.label, kind: current.kind, reason: data.reason, coverage_projection_preparation: coveragePreparation, coverage_reconciliation: coverageReceipt },
      }).execute();
      const audience = (await sql<{ user_id: string }>`
        SELECT DISTINCT membership.user_id
        FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
        WHERE membership.school_id=${membership.school_id}::uuid AND membership.is_active
      `.execute(tx)).rows.map((row) => row.user_id);
      const notify = current.kind === "emergency_closure" ? audience : [];
      const attentionRevision = (await sql<{ revision: number }>`
        INSERT INTO calendar_attention_topics (
          school_id,date,revision,source_id,change_kind,record_revision,updated_at
        ) VALUES (
          ${membership.school_id}::uuid,${date}::date,1,
          ${current.id}::uuid,'removed',${current.revision},clock_timestamp()
        )
        ON CONFLICT (school_id,date) DO UPDATE SET
          revision=calendar_attention_topics.revision + 1,
          source_id=EXCLUDED.source_id,
          change_kind=EXCLUDED.change_kind,
          record_revision=EXCLUDED.record_revision,
          updated_at=clock_timestamp()
        RETURNING revision
      `.execute(tx)).rows[0]!.revision;
      await this.events.enqueueUserEvent(tx, {
        schoolId: membership.school_id, eventType: "calendar.updated",
        aggregateType: "school_calendar_day", aggregateId: current.id,
        audienceUserIds: audience,
        payload: {
          action: "closure_removed", date,
          refresh: ["calendar", "day-plans", "student.home", "student.timetable", "parent.home", "parent.timetable", "teacher.home", "principal.home", "principal.timetable", "notifications", "attention", "workspace"],
        },
        idempotencyKey: `calendar:${request.requestId}:removed:${current.id}`,
        notificationUserIds: notify,
        notificationPayload: notify.length ? {
          kind: "general", title: `${current.label} cancelled`,
          body: `The closure on ${date} was removed. Check the timetable for the restored school day.`,
          parent_link: `/areas/calendar?scope=dependent&date=${date}&calendar_change_id=${encodeURIComponent(current.id)}&calendar_change_kind=removed&calendar_revision=${attentionRevision}&calendar_record_revision=${current.revision}`,
          student_link: `/areas/calendar?scope=self&date=${date}&calendar_change_id=${encodeURIComponent(current.id)}&calendar_change_kind=removed&calendar_revision=${attentionRevision}&calendar_record_revision=${current.revision}`,
          staff_link: `/areas/calendar?surface=assigned&date=${date}&calendar_change_id=${encodeURIComponent(current.id)}&calendar_change_kind=removed&calendar_revision=${attentionRevision}&calendar_record_revision=${current.revision}`,
          admin_link: `/areas/calendar?surface=manage&date=${date}&calendar_change_id=${encodeURIComponent(current.id)}&calendar_change_kind=removed&calendar_revision=${attentionRevision}&calendar_record_revision=${current.revision}`,
          attention_eligible: true,
          attention_module: "calendar",
          attention_source_kind: "calendar_change",
          attention_source_id: current.id,
          attention_source_revision: attentionRevision,
          attention_topic_key: `calendar:${membership.school_id}:${date}`,
          calendar_change_kind: "removed",
          calendar_record_revision: current.revision,
          date,
        } : null,
      });
      return { deleted: true as const, date };
    });
  }

  private async reconcileLegacyTimetableSubstitutions(
    tx: Transaction<Database>,
    schoolId: string,
    termId: string,
    classSectionIds: string[],
    actorUserId: string,
    correlationId: string,
    cause: { kind: string; sourceRecordId: string; sourceRevision: number },
  ) {
    const term = await tx.selectFrom("academic_terms").select(["starts_on", "ends_on"])
      .where("id", "=", termId).where("school_id", "=", schoolId).executeTakeFirstOrThrow();
    const receipt = {
      superseded_substitution_ids: [] as string[],
      cancelled_task_ids: [] as string[],
      reopened_task_ids: [] as string[],
      model_event_ids: [] as string[],
    };
    for (const classSectionId of [...new Set(classSectionIds)]) {
      const reconciled = await this.coverage.reconcileEffectiveCoverage(tx, {
        school_id: schoolId,
        from: String(term.starts_on),
        to: String(term.ends_on),
        class_section_id: classSectionId,
        actor_user_id: actorUserId,
        correlation_id: correlationId,
        cause: {
          kind: cause.kind,
          source_domain: "timetable",
          source_record_id: cause.sourceRecordId,
          source_revision: cause.sourceRevision,
        },
      });
      receipt.superseded_substitution_ids.push(...reconciled.superseded_substitution_ids);
      receipt.cancelled_task_ids.push(...reconciled.cancelled_task_ids);
      receipt.reopened_task_ids.push(...reconciled.reopened_task_ids);
      receipt.model_event_ids.push(...reconciled.model_event_ids);
    }
    return receipt;
  }

  private async prepareLegacyTimetableSubstitutions(
    tx: Transaction<Database>,
    schoolId: string,
    termId: string,
    classSectionIds: string[],
    actorUserId: string,
    correlationId: string,
    cause: { kind: string; sourceRecordId: string; sourceRevision: number },
  ) {
    const term = await tx.selectFrom("academic_terms").select(["starts_on", "ends_on"])
      .where("id", "=", termId).where("school_id", "=", schoolId).executeTakeFirstOrThrow();
    const receipt = { model_event_ids: [] as string[] };
    for (const classSectionId of [...new Set(classSectionIds)]) {
      const prepared = await this.coverage.prepareEffectiveCoverageProjection(tx, {
        school_id: schoolId,
        from: String(term.starts_on),
        to: String(term.ends_on),
        class_section_id: classSectionId,
        actor_user_id: actorUserId,
        correlation_id: correlationId,
        cause: {
          kind: cause.kind,
          source_domain: "timetable",
          source_record_id: cause.sourceRecordId,
          source_revision: cause.sourceRevision,
        },
      });
      receipt.model_event_ids.push(...prepared.model_event_ids);
    }
    return receipt;
  }

  private async projectLegacyTimetableSlotChange(
    tx: Transaction<Database>,
    schoolId: string,
    actorUserId: string,
    correlationId: string,
    action: "created" | "updated" | "deleted",
    slot: LegacyTimetableSlotProjectionRow,
    sourceRevision = slot.revision,
  ) {
    if (!this.temporal) {
      throw new ConflictException("Timetable temporal coordination is unavailable.");
    }
    const context = (await sql<{
      timezone: string;
      starts_on: string;
      ends_on: string;
      class_label: string;
      class_revision: number;
      subject_name: string | null;
      subject_code: string | null;
      subject_revision: number | null;
      space_name: string | null;
      space_revision: number | null;
      space_status: "active" | "inactive" | null;
    }>`SELECT school.timezone,term.starts_on::text,term.ends_on::text,
        academic_class_label(section.cohort_kind,section.grade,section.section) AS class_label,
        section.revision AS class_revision,
        subject.name AS subject_name,subject.code AS subject_code,
        subject.revision AS subject_revision,
        space.name AS space_name,space.revision AS space_revision,space.status AS space_status
      FROM class_sections section
      JOIN schools school ON school.id=section.school_id
      JOIN academic_terms term ON term.id=${slot.term_id}::uuid
        AND ${sameTeachingCalendar('section','term')}
      LEFT JOIN subjects subject ON subject.id=${slot.subject_id}::uuid
        AND subject.school_id=section.school_id
      LEFT JOIN campus_spaces space ON space.id=${slot.space_id}::uuid
        AND space.school_id=section.school_id
      WHERE section.id=${slot.class_section_id}::uuid
        AND section.school_id=${schoolId}::uuid`.execute(tx)).rows[0];
    if (!context) {
      throw new ConflictException("The legacy timetable source context no longer exists.");
    }
    const title = context.subject_name || slot.title.trim() || "Period";
    return this.temporal.recordLegacyTimetableSlotChange(tx, {
      school_id: schoolId,
      actor_user_id: actorUserId,
      action,
      source_record_id: slot.id,
      source_revision: sourceRevision,
      previous_source_revision: action === "created" ? null : sourceRevision - 1,
      term_id: slot.term_id,
      starts_on: context.starts_on,
      ends_on: context.ends_on,
      timezone: context.timezone,
      occurred_at: executionNow().toISOString(),
      class_section: {
        kind: "class",
        domain: "academic_structure",
        domain_id: slot.class_section_id,
        label: context.class_label,
        lifecycle_state: "active",
        source_revision: context.class_revision,
        metadata: {},
      },
      slot: {
        weekday: slot.weekday,
        period_number: slot.period_number,
        starts_at: slot.starts_at,
        ends_at: slot.ends_at,
        title,
        slot_type: slot.slot_type,
        teacher_user_id: slot.teacher_user_id,
        subject: slot.subject_id ? {
          kind: "subject",
          domain: "academic_structure",
          domain_id: slot.subject_id,
          label: context.subject_name || context.subject_code || title,
          lifecycle_state: "active",
          source_revision: context.subject_revision ?? 1,
          metadata: { code: context.subject_code },
        } : null,
        space: slot.space_id ? {
          kind: "space",
          domain: "campus_topology",
          domain_id: slot.space_id,
          label: context.space_name || slot.room || "Timetable space",
          lifecycle_state: context.space_status === "inactive" ? "inactive" : "active",
          source_revision: context.space_revision ?? 1,
          metadata: {},
        } : null,
        room_snapshot: slot.room,
      },
      correlation_id: correlationId,
    });
  }

  async createTimetableSlot(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    const data = timetableSlotSchema.parse(body);
    if (data.ends_at <= data.starts_at) throw new BadRequestException("End time must be after start time.");
    const section = await this.db.selectFrom("class_sections").selectAll().where("id", "=", data.class_section_id).executeTakeFirst();
    if (!section) throw new NotFoundException("Class section not found.");
    const membership = await this.requireSchoolRole(user, ["admin"], section.school_id);
    const candidates = await this.db.selectFrom("academic_terms").select(["id"])
      .where("school_id", "=", membership.school_id)
      .where("calendar_id", section.calendar_id === null ? "is" : "=", section.calendar_id)
      .where("academic_year", "=", section.academic_year).where("period_kind", "=", "teaching")
      .$if(Boolean(data.term_id), query => query.where("id", "=", data.term_id!))
      .$if(!data.term_id, query => query.where("is_active", "=", true))
      .$if(!data.term_id && !!section.planning_term_id, query => query.where("id", "=", section.planning_term_id!))
      .limit(2).execute();
    if (candidates.length > 1) throw new ConflictException("Choose the teaching period for this timetable slot.");
    const term = candidates[0];
    if (!term) throw new NotFoundException("The selected term is not available for this class.");
    if (data.subject_id) {
      const subject = await this.db.selectFrom("subjects").select("id")
        .where("id", "=", data.subject_id).where("school_id", "=", membership.school_id)
        .executeTakeFirst();
      if (!subject) throw new BadRequestException("Selected subject does not belong to this school.");
    }
    if (data.teacher_user_id) {
      const teacher = await this.db.selectFrom("school_memberships").select("id").where("school_id", "=", membership.school_id).where("user_id", "=", data.teacher_user_id).where("role", "=", "staff").where("is_active", "=", true).executeTakeFirst();
      if (!teacher) throw new BadRequestException("Selected teacher is not active in this school.");
    }
    return this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx,membership.school_id);
      await requireLegacyTimetable(tx,data.class_section_id,term.id);
      const conflict = data.teacher_user_id || data.room ? await tx.selectFrom("timetable_slots").select("id").where("term_id", "=", term.id).where("weekday", "=", data.weekday)
        .where("starts_at", "<", data.ends_at).where("ends_at", ">", data.starts_at)
        .where((eb) => eb.or([
          ...(data.teacher_user_id ? [eb("teacher_user_id", "=", data.teacher_user_id)] : []),
          ...(data.room ? [eb("room", "=", data.room)] : []),
        ])).executeTakeFirst() : undefined;
      if (conflict) throw new BadRequestException("The selected teacher or room already has an overlapping timetable slot.");
      const slotId = randomUUID();
      const preparedCoverage = await this.prepareLegacyTimetableSubstitutions(
        tx,membership.school_id,term.id,[data.class_section_id],user.id,request.requestId,
        { kind: "legacy_timetable_slot_create_prepared", sourceRecordId: slotId, sourceRevision: 1 },
      );
      const slot = await tx.insertInto("timetable_slots").values({
        id: slotId,
        class_section_id: data.class_section_id, term_id: term.id, subject_id: data.subject_id ?? null,
        weekday: data.weekday, period_number: data.period_number, starts_at: data.starts_at, ends_at: data.ends_at,
        slot_type: data.slot_type, title: data.title, room: data.room, teacher_user_id: data.teacher_user_id ?? null,
        teacher_designation: data.teacher_designation, updated_by: user.id,
      }).returningAll().executeTakeFirstOrThrow();
      await protectPublishedPlans(tx,membership.school_id);
      const temporalReceipt = await this.projectLegacyTimetableSlotChange(
        tx,membership.school_id,user.id,request.requestId,"created",slot,
      );
      const coverageReceipt = await this.reconcileLegacyTimetableSubstitutions(
        tx,membership.school_id,term.id,[data.class_section_id],user.id,request.requestId,
        { kind: "legacy_timetable_slot_created", sourceRecordId: slot.id, sourceRevision: slot.revision },
      );
      await tx.insertInto("audit_events").values({ action: "timetable.slot.created", actor_id: user.id, school_id: membership.school_id, target_type: "timetable_slot", target_id: slot.id, request_id: request.requestId, ip_hash: null, metadata: { class_section_id: data.class_section_id, source_revision: slot.revision, coverage_projection_preparation: preparedCoverage, temporal_projection: temporalReceipt, coverage_reconciliation: coverageReceipt } }).execute();
      await this.events.enqueueTimetableUpdate(tx, { schoolId: membership.school_id, classSectionId: data.class_section_id, slotId: slot.id, requestId: request.requestId, action: "created" });
      return slot;
    });
  }

  async updateTimetableSlot(user: AuthUser, slotId: string, body: unknown, request: AuthenticatedRequest) {
    const data = timetableSlotSchema.parse(body);
    if (data.ends_at <= data.starts_at) throw new BadRequestException("End time must be after start time.");
    const current = await this.db.selectFrom("timetable_slots as ts").innerJoin("class_sections as cs", "cs.id", "ts.class_section_id").selectAll("ts").select("cs.school_id").where("ts.id", "=", slotId).executeTakeFirst();
    if (!current) throw new NotFoundException("Timetable slot not found.");
    const membership = await this.requireSchoolRole(user, ["admin"], current.school_id);
    if (data.term_id && data.term_id !== current.term_id) throw new BadRequestException("Move periods between terms by copying the timetable into the selected term.");
    const section = await this.db.selectFrom("class_sections as section").innerJoin("academic_terms as period", join => join
      .onRef("period.school_id", "=", "section.school_id").onRef("period.academic_year", "=", "section.academic_year")
      .on(sql<boolean>`period.calendar_id IS NOT DISTINCT FROM section.calendar_id`))
      .select("section.id").where("section.id", "=", data.class_section_id).where("section.school_id", "=", membership.school_id)
      .where("period.id", "=", current.term_id).where("period.period_kind", "=", "teaching").executeTakeFirst();
    if (!section) throw new BadRequestException("Choose a class in the same academic calendar and year as this teaching period.");
    if (data.subject_id) {
      const subject = await this.db.selectFrom("subjects").select("id")
        .where("id", "=", data.subject_id).where("school_id", "=", membership.school_id)
        .executeTakeFirst();
      if (!subject) throw new BadRequestException("Selected subject does not belong to this school.");
    }
    if (data.teacher_user_id) {
      const teacher = await this.db.selectFrom("school_memberships").select("id").where("school_id", "=", membership.school_id).where("user_id", "=", data.teacher_user_id).where("role", "=", "staff").where("is_active", "=", true).executeTakeFirst();
      if (!teacher) throw new BadRequestException("Selected teacher is not active in this school.");
    }
    return this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx,membership.school_id);
      const lockedCurrent = await tx.selectFrom("timetable_slots as ts")
        .innerJoin("class_sections as cs", "cs.id", "ts.class_section_id")
        .selectAll("ts").select("cs.school_id").where("ts.id", "=", slotId)
        .forUpdate().executeTakeFirst();
      if (!lockedCurrent || lockedCurrent.school_id !== membership.school_id
        || lockedCurrent.revision !== current.revision) {
        throw new ConflictException("The timetable slot changed. Review it before saving again.");
      }
      await requireLegacyTimetable(tx,lockedCurrent.class_section_id,lockedCurrent.term_id);
      await requireLegacyTimetable(tx,data.class_section_id,lockedCurrent.term_id);
      await assertSpacesNotResidential(tx,membership.school_id,lockedCurrent.space_id?[lockedCurrent.space_id]:[]);
      const conflict = data.teacher_user_id || data.room ? await tx.selectFrom("timetable_slots").select("id").where("term_id", "=", lockedCurrent.term_id).where("id", "!=", slotId).where("weekday", "=", data.weekday).where("starts_at", "<", data.ends_at).where("ends_at", ">", data.starts_at).where((eb) => eb.or([...(data.teacher_user_id ? [eb("teacher_user_id", "=", data.teacher_user_id)] : []), ...(data.room ? [eb("room", "=", data.room)] : [])])).executeTakeFirst() : undefined;
      if (conflict) throw new BadRequestException("The selected teacher or room already has an overlapping timetable slot.");
      const preparedCoverage = await this.prepareLegacyTimetableSubstitutions(
        tx,membership.school_id,lockedCurrent.term_id,[lockedCurrent.class_section_id,data.class_section_id],user.id,request.requestId,
        { kind: "legacy_timetable_slot_update_prepared", sourceRecordId: slotId, sourceRevision: lockedCurrent.revision + 1 },
      );
      const slot = await tx.updateTable("timetable_slots").set({ class_section_id: data.class_section_id, subject_id: data.subject_id ?? null, teacher_user_id: data.teacher_user_id ?? null, weekday: data.weekday, period_number: data.period_number, starts_at: data.starts_at, ends_at: data.ends_at, slot_type: data.slot_type, title: data.title, room: data.room, teacher_designation: data.teacher_designation, updated_by: user.id }).where("id", "=", slotId).returningAll().executeTakeFirstOrThrow();
      await protectPublishedPlans(tx,membership.school_id);
      const temporalReceipt = await this.projectLegacyTimetableSlotChange(
        tx,membership.school_id,user.id,request.requestId,"updated",slot,
      );
      const coverageReceipt = await this.reconcileLegacyTimetableSubstitutions(
        tx,membership.school_id,lockedCurrent.term_id,[lockedCurrent.class_section_id,data.class_section_id],user.id,request.requestId,
        { kind: "legacy_timetable_slot_updated", sourceRecordId: slot.id, sourceRevision: slot.revision },
      );
      await tx.insertInto("audit_events").values({ action: "timetable.slot.updated", actor_id: user.id, school_id: membership.school_id, target_type: "timetable_slot", target_id: slot.id, request_id: request.requestId, ip_hash: null, metadata: { class_section_id: data.class_section_id, source_revision: slot.revision, coverage_projection_preparation: preparedCoverage, temporal_projection: temporalReceipt, coverage_reconciliation: coverageReceipt } }).execute();
      await this.events.enqueueTimetableUpdate(tx, { schoolId: membership.school_id, classSectionId: data.class_section_id, slotId: slot.id, requestId: request.requestId, action: "updated" });
      if (lockedCurrent.class_section_id !== data.class_section_id) await this.events.enqueueTimetableUpdate(tx, { schoolId: membership.school_id, classSectionId: lockedCurrent.class_section_id, slotId: slot.id, requestId: request.requestId, action: "updated" });
      return slot;
    });
  }

  async deleteTimetableSlot(user: AuthUser, slotId: string, request: AuthenticatedRequest) {
    const current = await this.db.selectFrom("timetable_slots as ts").innerJoin("class_sections as cs", "cs.id", "ts.class_section_id").selectAll("ts").select("cs.school_id").where("ts.id", "=", slotId).executeTakeFirst();
    if (!current) throw new NotFoundException("Timetable slot not found.");
    const membership = await this.requireSchoolRole(user, ["admin"], current.school_id);
    await this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx,membership.school_id);
      const lockedCurrent = await tx.selectFrom("timetable_slots as ts")
        .innerJoin("class_sections as cs", "cs.id", "ts.class_section_id")
        .selectAll("ts").select("cs.school_id").where("ts.id", "=", slotId)
        .forUpdate().executeTakeFirst();
      if (!lockedCurrent || lockedCurrent.school_id !== membership.school_id
        || lockedCurrent.revision !== current.revision) {
        throw new ConflictException("The timetable slot changed. Review it before deleting.");
      }
      await requireLegacyTimetable(tx,lockedCurrent.class_section_id);
      const deletionRevision = lockedCurrent.revision + 1;
      const preparedCoverage = await this.prepareLegacyTimetableSubstitutions(
        tx,membership.school_id,lockedCurrent.term_id,[lockedCurrent.class_section_id],user.id,request.requestId,
        { kind: "legacy_timetable_slot_delete_prepared", sourceRecordId: slotId, sourceRevision: deletionRevision },
      );
      await tx.deleteFrom("timetable_slots").where("id", "=", slotId).execute();
      await protectPublishedPlans(tx,membership.school_id);
      const temporalReceipt = await this.projectLegacyTimetableSlotChange(
        tx,membership.school_id,user.id,request.requestId,"deleted",lockedCurrent,deletionRevision,
      );
      const coverageReceipt = await this.reconcileLegacyTimetableSubstitutions(
        tx,membership.school_id,lockedCurrent.term_id,[lockedCurrent.class_section_id],user.id,request.requestId,
        { kind: "legacy_timetable_slot_deleted", sourceRecordId: slotId, sourceRevision: deletionRevision },
      );
      await tx.insertInto("audit_events").values({ action: "timetable.slot.deleted", actor_id: user.id, school_id: membership.school_id, target_type: "timetable_slot", target_id: slotId, request_id: request.requestId, ip_hash: null, metadata: { class_section_id: lockedCurrent.class_section_id, source_revision: deletionRevision, coverage_projection_preparation: preparedCoverage, temporal_projection: temporalReceipt, coverage_reconciliation: coverageReceipt } }).execute();
      await this.events.enqueueTimetableUpdate(tx, { schoolId: membership.school_id, classSectionId: lockedCurrent.class_section_id, slotId, requestId: request.requestId, action: "deleted" });
    });
    return { deleted: true, id: slotId };
  }

  async copyTimetableDay(user: AuthUser, body: unknown, request: AuthenticatedRequest) {
    const data = timetableCopyDaySchema.parse(body);
    const membership = await this.requireSchoolRole(user, ["admin"]);
    const [term, section] = await Promise.all([
      this.db.selectFrom("academic_terms").select(["id", "academic_year", "calendar_id", "period_kind"]).where("id", "=", data.term_id).where("school_id", "=", membership.school_id).executeTakeFirst(),
      this.db.selectFrom("class_sections").select(["id", "academic_year", "calendar_id"]).where("id", "=", data.class_section_id).where("school_id", "=", membership.school_id).executeTakeFirst(),
    ]);
    if (!term || !section || term.academic_year !== section.academic_year
      || term.calendar_id !== section.calendar_id || term.period_kind !== "teaching") throw new BadRequestException("The selected class and term do not match.");
    return this.db.transaction().execute(async (tx) => {
      await lockSchedule(tx, membership.school_id);
      await requireLegacyTimetable(tx,section.id,term.id);
      const source = await tx.selectFrom("timetable_slots").selectAll()
        .where("term_id", "=", term.id).where("class_section_id", "=", section.id).where("weekday", "=", data.source_weekday)
        .orderBy("period_number").execute();
      if (!source.length) throw new BadRequestException("The source day has no periods to copy.");
      await assertSpacesNotResidential(tx,membership.school_id,source.flatMap(slot=>slot.space_id?[slot.space_id]:[]));
      const existingTargets = await tx.selectFrom("timetable_slots").selectAll()
        .where("term_id", "=", term.id).where("class_section_id", "=", section.id).where("weekday", "in", data.target_weekdays).execute();
      if (existingTargets.length && !data.replace) throw new BadRequestException("One or more target days already contain periods. Choose Replace existing days to continue.");
      const otherSlots = await tx.selectFrom("timetable_slots").select(["id", "class_section_id", "teacher_user_id", "weekday", "starts_at", "ends_at", "room"])
        .where("term_id", "=", term.id).where("weekday", "in", data.target_weekdays)
        .$if(data.replace, (query) => query.where("class_section_id", "!=", section.id))
        .execute();
      const planned = data.target_weekdays.flatMap((weekday) => source.map((slot) => ({
        ...slot,
        id: randomUUID(),
        weekday,
      })));
      const conflict = planned.find((candidate) => otherSlots.some((other) =>
        other.weekday === candidate.weekday && other.starts_at < candidate.ends_at && other.ends_at > candidate.starts_at
        && ((candidate.teacher_user_id && candidate.teacher_user_id === other.teacher_user_id) || (candidate.room && candidate.room === other.room)),
      ));
      if (conflict) throw new BadRequestException(`The copied ${weekdayLabels[conflict.weekday]} schedule conflicts with another teacher or room allocation.`);
      const firstMutation = existingTargets[0] ?? planned[0]!;
      const preparedCoverage = await this.prepareLegacyTimetableSubstitutions(
        tx,membership.school_id,term.id,[section.id],user.id,request.requestId,
        {
          kind: "legacy_timetable_day_copy_prepared",
          sourceRecordId: firstMutation.id,
          sourceRevision: existingTargets[0] ? existingTargets[0].revision + 1 : 1,
        },
      );
      if (data.replace) {
        await tx.deleteFrom("timetable_slots").where("term_id", "=", term.id).where("class_section_id", "=", section.id).where("weekday", "in", data.target_weekdays).execute();
      }
      const inserted = await tx.insertInto("timetable_slots").values(planned.map((slot) => ({
        id: slot.id,
        class_section_id: slot.class_section_id,
        term_id: slot.term_id,
        subject_id: slot.subject_id,
        weekday: slot.weekday,
        period_number: slot.period_number,
        starts_at: slot.starts_at,
        ends_at: slot.ends_at,
        slot_type: slot.slot_type,
        title: slot.title,
        room: slot.room,
        teacher_user_id: slot.teacher_user_id,
        teacher_designation: slot.teacher_designation,
        updated_by: user.id,
      }))).returningAll().execute();
      await protectPublishedPlans(tx, membership.school_id);
      const removedTemporalReceipts = [];
      for (const removed of data.replace ? existingTargets : []) {
        removedTemporalReceipts.push(await this.projectLegacyTimetableSlotChange(
          tx,membership.school_id,user.id,request.requestId,"deleted",removed,removed.revision + 1,
        ));
      }
      const createdTemporalReceipts = [];
      for (const created of inserted) {
        createdTemporalReceipts.push(await this.projectLegacyTimetableSlotChange(
          tx,membership.school_id,user.id,request.requestId,"created",created,
        ));
      }
      const first = inserted[0]!;
      const coverageReceipt = await this.reconcileLegacyTimetableSubstitutions(
        tx,membership.school_id,term.id,[section.id],user.id,request.requestId,
        { kind: "legacy_timetable_day_copied", sourceRecordId: first.id, sourceRevision: first.revision },
      );
      await tx.insertInto("audit_events").values({
        action: "timetable.day.copied", actor_id: user.id, school_id: membership.school_id,
        target_type: "timetable_slot", target_id: first.id, request_id: request.requestId, ip_hash: null,
        metadata: { class_section_id: section.id, term_id: term.id, source_weekday: data.source_weekday, target_weekdays: data.target_weekdays, replace: data.replace, reason: data.reason, periods_created: inserted.length, coverage_projection_preparation: preparedCoverage, temporal_projection: { removed: removedTemporalReceipts, created: createdTemporalReceipts }, coverage_reconciliation: coverageReceipt },
      }).execute();
      await this.events.enqueueTimetableUpdate(tx, { schoolId: membership.school_id, classSectionId: section.id, slotId: first.id, requestId: request.requestId, action: "updated" });
      return { copied: true as const, periods_created: inserted.length, target_weekdays: data.target_weekdays };
    });
  }

}
