import { assessmentWorkspaceDiscovery } from "./assessment-workspace-discovery.js";
import { resolveWorkspaceReadActor, workspaceReadPermission, workspaceReadIdentity } from "../campus-model-core/workspace-read-authority.js";
import { classTestDayContext, classTestDraftClock, scheduledClassTestClock } from './class-test-clock.js';
import { assessmentOperatingZone, examVenueClock, readAssessmentOperatingZone } from './examination-clock.js';
import { academicGradingWindows, gradingWindowSelection, gradingWindowState, reviewedGradingWindow } from "../common/academic-grading-window.js";
import type { AcademicGradingWindow } from "../../../packages/contracts/src/academic-calendar.js";
import { assessmentReviewerAccounts, classTestTeachingPairs } from './class-test-scope.js';
import { assessmentRooms } from './assessment-rooms.js';
import { assessmentGrading } from "./assessment-grading.js";
import { gradingPolicyConfigurationSchema, policySemanticFingerprint } from "../academic-reports/grading-policy.js";
import { captureAcademicContext, datedAcademicRoster, retainedAcademicContext, datedOfferingRoster, captureOfferingAcademicContext, currentFamilyCourseAccess, currentFamilyCourseAccessPredicate, requireClassTeachingPeriod } from "../academic-reports/academic-record-context.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { assertActiveSchoolStaffMember, hasScopedSchoolPermission, schoolPermission } from "../roles/authorization.js";
import { SchoolEventService } from "../school/school-event.service.js";
import { assessmentResultsHref } from "../workspace/canonical-application-links.js";
import { ExamOperationsService, assertFutureExamStart, isPhysicalAssessment } from "./exam-operations.service.js";
import { activityOccurrenceId } from '../schedule-planning/activity-occurrence.engine.js';
import { lockSchedule } from '../day-plans/schedule.js';
import { DOMAIN_EVENT_JOURNAL_PORT, type DomainEventJournalPort } from "../campus-model-core/domain-event-journal.port.js";
import { DOMAIN_COMMAND_GATEWAY_PORT, type DomainCommandGatewayPort, type PreparedDomainCommand } from "../campus-model-core/domain-command-gateway.port.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { assessmentEvidenceMetadata, putAssessmentEvidenceArtifact, readAssessmentEvidenceArtifact, removeUnacceptedAssessmentEvidenceArtifact } from "./assessment-evidence-artifacts.js";
import { offeringAcademicContext, offeringAcademicReferences } from "../learning/learning-offering-academic.js";
import { ActivityPlanningService } from "../schedule-planning/activity-planning.service.js";
import { primaryClassCampus } from "../common/class-campus-view.js";

interface AssessmentCalendarDate {
  id:string;title:string;date:string;scheduled_at:string;time_zone?:string|null;duration_minutes:number|null;venue:string;subject_name:string;class_name:string;
  context_kind?:"class_term"|"learning_offering";offering_id?:string|null;subject_id?:string;cancelled?:boolean;
}
function calendarAssessmentClock(item:AssessmentCalendarDate):AssessmentCalendarDate {
  const {time_zone,...record}=item;
  return time_zone?{...record,time_zone}:record;
}
export interface AssessmentWorkspaceAction {
  id: string; title: string; detail: string; revision: number; created_at: Date; updated_at: Date;
  surface: "manage" | "assigned"; starts_at: Date | null; due_at: Date | null;
  kind: "assessment" | "exam_sitting"; direction: "needs_me" | "waiting"; owner_label: string | null;
  assessment_id?: string; action: string; label: string; status: string;
}
type Db = Kysely<Database> | Transaction<Database>;
export interface AssessmentUpload { filename: string; mimetype: string; data: Buffer }
const uuid = z.string().uuid();
const date = z.iso.date();

/** Both Calendar queries use these aliases. End times are exclusive.
 * A zero/unknown duration is a dated point, so it remains visible at midnight. */
function calendarAssessmentOverlap(from: string, to: string, viewZone?:string, aggregated=false) {
  const zone=viewZone?sql`${viewZone}`:aggregated?sql`school.timezone`:assessmentOperatingZone();
  const start = sql`(${from}::date::timestamp AT TIME ZONE ${zone})`;
  const end = sql`((${to}::date + 1)::timestamp AT TIME ZONE ${zone})`;
  return sql`assessment.scheduled_at < ${end} AND (
    assessment.scheduled_at >= ${start}
    OR assessment.scheduled_at + COALESCE(assessment.duration_minutes, 0) * interval '1 minute' > ${start}
  )`;
}

function calendarAssessmentVisibility(includeCancellation: boolean) {
  if (!includeCancellation) return sql`assessment.status NOT IN ('draft', 'cancelled')`;
  // Cancelling a dated draft must never make that private draft visible.
  return sql`(assessment.status NOT IN ('draft', 'cancelled') OR (
    assessment.status = 'cancelled' AND EXISTS (
      SELECT 1 FROM assessment_audits audit
      WHERE audit.school_id = assessment.school_id AND audit.assessment_id = assessment.id
        AND audit.action = 'assessment.cancel' AND audit.from_status IN ('scheduled', 'marking')
    )
  ))`;
}
function validateAssessmentCalendarRange(schoolId:string,from:string,to:string,viewTimeZone?:string) {
  uuid.parse(schoolId);date.parse(from);date.parse(to);
  if(from>to||Date.parse(to)-Date.parse(from)>92*86400000)throw new BadRequestException('Choose a calendar range of up to 93 days.');
  if(viewTimeZone!==undefined){try{new Intl.DateTimeFormat('en',{timeZone:viewTimeZone});}catch{throw new BadRequestException('Choose a valid calendar time zone.');}}
}
interface AssessmentCalendarScope {
  schoolId:string;userId:string;from:string;to:string;viewTimeZone?:string|undefined;includeCancellation:boolean;admin:boolean;
}

function legacyAssessmentCalendarRows({schoolId,userId,from,to,viewTimeZone,includeCancellation,admin,studentId}:AssessmentCalendarScope&{studentId?:string|undefined}) {
  return sql<AssessmentCalendarDate>`
      SELECT assessment.id,assessment.title,assessment.scheduled_at,(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date::text AS date,CASE WHEN assessment.assessment_kind IN ('exam','practical','viva','class_test') THEN ${assessmentOperatingZone()} END AS time_zone,COALESCE(space.name,assessment.venue) AS venue,s.name AS subject_name,(CASE WHEN c.grade IS NOT NULL THEN academic_class_label(c.cohort_kind,c.grade,c.section) END) AS class_name,assessment.duration_minutes
        ${includeCancellation ? sql`, assessment.status = 'cancelled' AS cancelled` : sql``}
      FROM assessments assessment JOIN schools school ON school.id=assessment.school_id JOIN subjects s ON s.id=assessment.subject_id JOIN class_sections c ON c.id=assessment.class_section_id JOIN assessment_cycles cycle ON cycle.id=assessment.cycle_id LEFT JOIN assessment_sittings sitting ON sitting.assessment_id=assessment.id LEFT JOIN campus_spaces space ON space.id=sitting.space_id
      WHERE assessment.school_id=${schoolId}::uuid AND ${calendarAssessmentVisibility(includeCancellation)} AND ${calendarAssessmentOverlap(from, to,viewTimeZone,includeCancellation)}
      AND (${admin} OR (${studentId??null}::uuid IS NOT NULL AND EXISTS(SELECT 1 FROM enrollments e WHERE e.student_id=${studentId??null}::uuid AND e.class_section_id=assessment.class_section_id AND e.term_id=cycle.term_id AND e.is_active AND e.enrolled_on<=(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date)) OR (${studentId??null}::uuid IS NULL AND (staff_has_resource_permission(${schoolId}::uuid,${userId}::uuid,'assessments.view','assessment',assessment.id) OR EXISTS(SELECT 1 FROM assessment_sitting_invigilators invigilator JOIN assessment_sittings invigilator_sitting ON invigilator_sitting.id=invigilator.sitting_id WHERE invigilator_sitting.assessment_id=assessment.id AND invigilator.user_id=${userId}::uuid AND invigilator.status IN ('offered','accepted')))))
      ORDER BY assessment.scheduled_at,assessment.title`;
}
function offeringAssessmentCalendarRows({schoolId,userId,from,to,viewTimeZone,includeCancellation,admin,staff,ownPerson}:AssessmentCalendarScope&{staff:boolean;ownPerson:string|null}) {
  return sql<AssessmentCalendarDate>`
      SELECT assessment.id,assessment.title,assessment.scheduled_at,(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date::text AS date,CASE WHEN assessment.assessment_kind IN ('exam','practical','viva') THEN ${assessmentOperatingZone()} END AS time_zone,assessment.venue,
        subject.name AS subject_name,offering.name AS class_name,assessment.duration_minutes,assessment.context_kind,assessment.offering_id,assessment.subject_id
        ${includeCancellation ? sql`, assessment.status = 'cancelled' AS cancelled` : sql``}
      FROM assessments assessment JOIN schools school ON school.id=assessment.school_id
      JOIN subjects subject ON subject.school_id=assessment.school_id AND subject.id=assessment.subject_id
      JOIN learning_offerings offering ON offering.school_id=assessment.school_id AND offering.id=assessment.offering_id
      WHERE assessment.school_id=${schoolId}::uuid AND assessment.context_kind='learning_offering' AND ${calendarAssessmentVisibility(includeCancellation)}
        AND ${calendarAssessmentOverlap(from, to,viewTimeZone,includeCancellation)}
        AND(${admin} OR(${staff} AND staff_has_resource_permission(${schoolId}::uuid,${userId}::uuid,'assessments.view','assessment',assessment.id))
          OR EXISTS(SELECT 1 FROM assessment_sitting_candidates candidate WHERE candidate.school_id=assessment.school_id
            AND candidate.assessment_id=assessment.id AND candidate.person_id=${ownPerson}::uuid)
          OR (assessment.assessment_kind NOT IN ('exam','practical','viva') AND EXISTS(SELECT 1 FROM learning_offering_enrollments enrollment WHERE enrollment.school_id=assessment.school_id AND enrollment.offering_id=assessment.offering_id
            AND enrollment.person_id=${ownPerson}::uuid AND enrollment.starts_on<=(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date
            AND(enrollment.ends_on IS NULL OR enrollment.ends_on>(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date))))
      ORDER BY assessment.scheduled_at,assessment.title`;
}

/** The same exact family relationship predicate is used by results and calendar.
 * Reading a calendar never loads private marks merely to establish access. */
function familyAssessmentAccess(schoolId:string,userId:string,studentId:string) {
  return sql<boolean>`(EXISTS(SELECT 1 FROM students student JOIN school_memberships membership ON membership.user_id=${userId}::uuid AND membership.school_id=student.school_id AND membership.is_active AND membership.role='student' WHERE student.id=${studentId}::uuid AND student.school_id=${schoolId}::uuid AND student.user_id=${userId}::uuid)
    OR EXISTS(SELECT 1 FROM guardian_relationships relationship JOIN parents parent ON parent.id=relationship.guardian_id JOIN school_memberships membership ON membership.user_id=${userId}::uuid AND membership.school_id=relationship.school_id AND membership.is_active AND membership.role='guardian' WHERE relationship.student_id=${studentId}::uuid AND relationship.school_id=${schoolId}::uuid AND parent.user_id=${userId}::uuid))`;
}

const cycleInput = z.object({ term_id: uuid, name: z.string().trim().min(2).max(120), code: z.string().trim().min(2).max(32).transform((v) => v.toUpperCase()), starts_on: date, ends_on: date, result_label: z.string().trim().min(2).max(80).default("Result"), grading_window: gradingWindowSelection.optional() });
const classAssessmentInput = z.object({ cycle_id: uuid, class_section_id: uuid, subject_id: uuid, title: z.string().trim().min(2).max(160), assessment_kind: z.enum(["exam","class_test","quiz","assignment","practical","viva","project","other"]), maximum_marks: z.coerce.number().positive().max(100000).multipleOf(0.01), grading_policy_id: uuid.nullable().default(null), weight_percent: z.coerce.number().positive().max(100).nullable().default(null), scheduled_at: z.iso.datetime().nullable().default(null), duration_minutes: z.coerce.number().int().positive().max(1440).nullable().default(null), venue: z.string().trim().max(160).default(""), instructions: z.string().trim().max(2000).default(""), evidence_requirement: z.enum(["none","optional","required"]).default("optional"), examiner_user_id: uuid, moderator_user_id: uuid.nullable(), pilot_single_reviewer: z.literal(true).optional(), space_id: uuid.nullable().default(null), reviewed_time_zone:z.string().min(1).max(80).optional(), invigilator_user_ids: z.array(uuid).max(20).default([]) });
const offeringAssessmentInput = classAssessmentInput.omit({ class_section_id: true, subject_id: true }).extend({
  context_kind: z.literal("learning_offering"), offering_id: uuid, class_section_id: z.null().optional(), subject_id: uuid.optional(), idempotency_key: uuid,
});
const assessmentInput = z.union([classAssessmentInput.extend({ context_kind: z.literal("class_term").optional(), offering_id: z.null().optional() }), offeringAssessmentInput]);
const offeringSittingReceipt = z.object({
  id: uuid, assessment_id: uuid, school_id: uuid, space_id: uuid, revision: z.number().int().positive(), starts_at: z.iso.datetime(),
});
const offeringAssessmentReceipt = offeringAssessmentInput.extend({ id: uuid, revision: z.number().int().positive(), command_id: uuid,
  action: z.literal("assessment.create"), status: z.literal("draft"), school_id: uuid, class_section_id: z.null(), subject_id: uuid, sitting: offeringSittingReceipt.optional() }).strict();
const resultInput = z.object({ result_id: uuid, outcome: z.enum(["scored","absent","exempt","withheld","not_evaluated"]), marks: z.number().finite().min(0).multipleOf(0.01).nullable().default(null), grade: z.string().trim().max(24).default(""), feedback: z.string().trim().max(1000).default(""), expected_revision: z.coerce.number().int().positive(), reason: z.string().trim().min(3).max(500) });
const resultsInput = z.object({ expected_assessment_revision: z.coerce.number().int().positive(), results: z.array(resultInput).min(1).max(500) });
const actionInput = z.object({ late_marking_reason: z.string().trim().min(3).max(1000).optional(), expected_revision: z.coerce.number().int().positive(), note: z.string().trim().max(1000).default(""), idempotency_key:uuid.optional(), moderator_user_id:uuid.optional(), scheduled_at:z.iso.datetime({offset:true}).optional(), duration_minutes:z.number().int().min(1).max(1440).optional(), reviewed_time_zone:z.string().min(1).max(80).optional(),
  draft_details:z.strictObject({ title:z.string().trim().min(2).max(160), maximum_marks:z.number().positive().max(100000).multipleOf(0.01),
    grading_policy_id:uuid.nullable(), instructions:z.string().trim().max(2000) }).optional() });
export { cycleInput, assessmentInput, resultsInput, actionInput };

interface AssessmentEventContractInput {
  schoolId: string;
  assessmentId: string;
  classSectionId: string | null;
  offeringId?: string | null;
  action: string;
  status: string;
  revision: number;
  audienceUserIds: string[];
}

export function assessmentUpdatedEvent(input: AssessmentEventContractInput) {
  const refresh = ["assessments", "teacher.home", "principal.home"];
  if (["schedule", "cancel", "revise-scheduled-time"].includes(input.action)) refresh.push("calendar","student.home","student.calendar","parent.home","parent.calendar");
  if (input.action === "publish") refresh.push("notifications", "attention");
  return {
    schoolId: input.schoolId,
    eventType: "assessment.updated" as const,
    aggregateType: "assessment",
    aggregateId: input.assessmentId,
    audienceUserIds: input.audienceUserIds,
    payload: {
      assessment_id: input.assessmentId,
      class_section_id: input.classSectionId,
      ...(input.offeringId ? { offering_id: input.offeringId } : {}),
      action: input.action,
      status: input.status,
      revision: input.revision,
      refresh,
    },
    idempotencyKey: `assessment:${input.assessmentId}:${input.action}:${input.revision}`,
  };
}

@Injectable()
export class AssessmentsService {
  constructor(private readonly db: DatabaseService, private readonly events: SchoolEventService, @Optional() private readonly examOperations?: ExamOperationsService,
    @Optional() @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commands?: DomainCommandGatewayPort,
    @Optional() @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities?: HumanAgentIdentityPort,
    @Optional() private readonly planning?: ActivityPlanningService,
    @Optional() @Inject(DOMAIN_EVENT_JOURNAL_PORT) private readonly journal?: DomainEventJournalPort) {}

  private async requireResultActor(db: Transaction<Database>, user: AuthUser, schoolId: string, projection = false) {
    if (!this.identities) throw new ConflictException("Assessment result identity is unavailable. Try again after recovery.");
    const actor = await (projection ? resolveWorkspaceReadActor(this.identities, db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() }) : this.identities.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() }));
    if (!actor.acting) throw new ForbiddenException("Your account is not currently linked to an active person in this institution.");
  }

  private async prepareResultsCommand(db: Transaction<Database>, user: AuthUser,
    current: { id:string;school_id:string;title:string;revision:number;result_policy?:unknown; pilot_single_reviewer?: boolean }, action: string, key: string, requestHash: string, capability: string) {
    if (!this.commands) throw new ConflictException("Assessment result coordination is unavailable. Try again after recovery.");
    const prepared = await this.commands.prepareDomainCommand(db, {
      school_id: current.school_id, actor_user_id: user.id, command_type: `assessment.results.${action}`,
      handler_key: `assessments.results_${action}`, handler_version: 1, source_domain: "assessments",
      target: { kind: "assessment", domain: "assessments", domain_id: current.id, label: current.title,
        lifecycle_state: "active", source_revision: current.revision, metadata: {} },
      current_revision: current.revision, expected_revision: current.revision, capability, purpose: `assessment_results_${action}`,
      requested_at: executionNow().toISOString(), correlation_id: key, causation_id: null,
      idempotency_key: `assessment-results:${user.id}:${key}`, operating_rule_version_ref: null, configuration_refs: current.result_policy ? (() => { const policy = assessmentGrading(current.result_policy, null, 1)!.policy; return [{ kind: "academic_grading_policy", ref: policy.policy_id, version: String(policy.version) }]; })() : [],
      authority_attestation: { evaluator_domain: "assessments", decision: "allowed", reason_codes: [
        action === "publish" || action === "assign-moderator" ? "current_institution_administrator" : "current_assessment_responsibility",
        ...(current.pilot_single_reviewer && ["approve", "return"].includes(action) ? ["sole_active_staff_pilot_review"] : []),
      ],
        authority_source_refs: [{ assessment_id: current.id, user_id: user.id, action: capability }], operating_rule_refs: [], valid_until: null },
      // Marks and correction prose stay in their authorized owning records.
      safe_context: { assessment_id: current.id, action, request_hash: requestHash },
    });
    if (prepared.status !== "ready") throw new ConflictException("The result command receipt needs recovery. Refresh before continuing.");
    return prepared;
  }

  private async completeResultsCommand(db: Transaction<Database>, schoolId: string, command: PreparedDomainCommand,
    action: string, revision: number | null, eventId: string | null, error?: HttpException) {
    await this.commands!.completeDomainCommand(db, { school_id: schoolId, command_id: command.command_id,
      terminal_state: error ? error.getStatus() === 409 ? "conflicted" : "rejected" : "accepted",
      code: error ? "assessment_results_refused" : `assessment_results_${action.replaceAll(".", "_").replaceAll("-", "_")}`,
      explanation: error ? error.message.slice(0,500) : "The authorized assessment result action was accepted by its owning domain.",
      resulting_revision: revision, domain_event_id: eventId, metadata: error ? { http_status: error.getStatus() } : { action }, completed_at: executionNow().toISOString() });
  }

  private async principal(user: AuthUser, schoolId: string, db: Db = this.db) {
    uuid.parse(schoolId);
    if(user.active_school_id&&user.active_school_id!==schoolId)throw new ForbiddenException('Choose this institution before managing its assessments.');
    const member = await db.selectFrom("school_memberships").innerJoin('users','users.id','school_memberships.user_id').select("school_memberships.role")
      .where("school_memberships.school_id","=",schoolId).where("school_memberships.user_id","=",user.id).where("school_memberships.is_active","=",true)
      .where('users.is_active','=',true).where("school_memberships.role","=","admin").forShare().executeTakeFirst();
    if (!member) throw new ForbiddenException("Institution administrator access is required.");
  }

  private async soleStaff(db: Db, schoolId: string, userId: string) {
    const eligible = await db.selectFrom("school_memberships as member").innerJoin("users as account", "account.id", "member.user_id")
      .select("member.user_id").distinct().where("member.school_id", "=", schoolId)
      .where("member.role", "in", ["admin", "staff"]).where("member.is_active", "=", true)
      .where("account.is_active", "=", true).limit(2).execute();
    return eligible.length === 1 && eligible[0]?.user_id === userId;
  }

  private async assessmentReviewers(db: Transaction<Database>, user: AuthUser, schoolId: string, data: {
    examiner_user_id: string; moderator_user_id: string | null; pilot_single_reviewer?: true | undefined;
  }) {
    if (data.pilot_single_reviewer) {
      await this.principal(user, schoolId, db);
      if (data.moderator_user_id !== null || data.examiner_user_id !== user.id || !await this.soleStaff(db, schoolId, user.id)) {
        throw new BadRequestException("Single-reviewer pilot needs you to be the only active staff member with app access.");
      }
    } else if (!data.moderator_user_id || data.examiner_user_id === data.moderator_user_id) {
      throw new BadRequestException("Choose different people as examiner and independent moderator.");
    }
    await assertActiveSchoolStaffMember(db, data.examiner_user_id, schoolId, "internal_examiner");
    if (data.moderator_user_id) await assertActiveSchoolStaffMember(db, data.moderator_user_id, schoolId, "exam_in_charge");
  }

  private async assignAssessmentReviewers(db: Transaction<Database>, schoolId: string, assessmentId: string, actorId: string, examiner: string, moderator: string | null) {
    await db.insertInto("assessment_staff_assignments").values([
      { school_id: schoolId, assessment_id: assessmentId, user_id: examiner, role: "examiner", assigned_by: actorId },
      ...(moderator ? [{ school_id: schoolId, assessment_id: assessmentId, user_id: moderator, role: "moderator" as const, assigned_by: actorId }] : []),
    ]).execute();
  }

  private async assigned(user: AuthUser, schoolId: string, assessmentId: string, role?: "examiner"|"moderator", db: Db = this.db) {
    uuid.parse(assessmentId);
    const admin = await db.selectFrom("school_memberships").select("id").where("school_id","=",schoolId).where("user_id","=",user.id).where("is_active","=",true).where("role","=","admin").executeTakeFirst();
    if (admin) return { role: "admin" as const };
    let query = db.selectFrom("assessment_staff_assignments").select("role").where("school_id","=",schoolId).where("assessment_id","=",assessmentId).where("user_id","=",user.id);
    if (role) query = query.where("role", "=", role);
    if (role) query = query.forShare();
    const assignment = await query.executeTakeFirst();
    if (!assignment&&!role) {
      const invigilator=await db.selectFrom("assessment_sitting_invigilators")
        .innerJoin("assessment_sittings","assessment_sittings.id","assessment_sitting_invigilators.sitting_id")
        .innerJoin("school_memberships",join=>join
          .onRef("school_memberships.school_id","=","assessment_sitting_invigilators.school_id")
          .onRef("school_memberships.user_id","=","assessment_sitting_invigilators.user_id"))
        .innerJoin("users","users.id","assessment_sitting_invigilators.user_id")
        .select("assessment_sitting_invigilators.id")
        .where("assessment_sitting_invigilators.school_id","=",schoolId)
        .where("assessment_sittings.assessment_id","=",assessmentId)
        .where("assessment_sitting_invigilators.user_id","=",user.id)
        .where("assessment_sitting_invigilators.status","in",["offered","accepted"])
        .where("school_memberships.is_active","=",true)
        .where("school_memberships.role","in",["staff","admin"])
        .where("users.is_active","=",true)
        .executeTakeFirst();
      if(invigilator) return {role:"invigilator" as const};
    }
    if (!assignment) throw new ForbiddenException(role ? `Only the assigned ${role} can do this.` : "This assessment is not assigned to you.");
    const action=role==="examiner" ? "assessments.mark" : role==="moderator" ? "assessments.moderate" : "assessments.view";
    if (!await hasScopedSchoolPermission(db,user.id,schoolId,action,"assessment",assessmentId)) throw new ForbiddenException("Your role does not allow this action on this assessment.");
    return assignment;
  }

  /** Exam-day responsibility alone never grants private result or evidence access. */
  private async canReadResults(user: AuthUser, schoolId: string, assessmentId: string, db: Db = this.db) {
    uuid.parse(schoolId); uuid.parse(assessmentId);
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before viewing its results.");
    const member = await db.selectFrom("school_memberships").innerJoin("users", "users.id", "school_memberships.user_id")
      .select("school_memberships.role").where("school_memberships.school_id", "=", schoolId)
      .where("school_memberships.user_id", "=", user.id).where("school_memberships.is_active", "=", true)
      .where("users.is_active", "=", true).where("school_memberships.role", "in", ["admin", "staff"])
      .orderBy(sql`CASE WHEN school_memberships.role='admin' THEN 0 ELSE 1 END`).executeTakeFirst();
    if (!member) return false;
    if (member.role === "admin") return true;
    const assignment = await db.selectFrom("assessment_staff_assignments").select("role")
      .where("school_id", "=", schoolId).where("assessment_id", "=", assessmentId).where("user_id", "=", user.id)
      .where("role", "in", ["examiner", "moderator"]).executeTakeFirst();
    return Boolean(assignment) && await hasScopedSchoolPermission(db, user.id, schoolId, "assessments.view", "assessment", assessmentId);
  }

  private async requireAvailableEvidence(db: Transaction<Database>, user: AuthUser, schoolId: string, assessmentId: string) {
    const results = await db.selectFrom("assessment_results").select("id").where("school_id", "=", schoolId)
      .where("assessment_id", "=", assessmentId).execute();
    const evidence = await db.selectFrom("assessment_evidence").selectAll().where("school_id", "=", schoolId)
      .where("assessment_id", "=", assessmentId).orderBy("uploaded_at", "desc").execute();
    let missing = 0;
    for (const result of results) {
      let available = false;
      for (const record of evidence.filter(file => file.result_id === result.id)) {
        try {
          const file = await readAssessmentEvidenceArtifact(schoolId, assessmentId, record);
          file.stream.destroy();
          if (file.source_content_omitted || file.sha256 === null) continue;
          // Legacy evidence gains only a digest of bytes actually read now, not
          // a fabricated backfill or a claim that an omitted original exists.
          if (record.sha256 === null) {
            await db.updateTable("assessment_evidence").set({ sha256: file.sha256 })
              .where("school_id", "=", schoolId).where("id", "=", record.id).where("sha256", "is", null).execute();
            await this.audit(db,user,schoolId,assessmentId,"assessment.evidence.verified",null,null,
              { result_id:result.id, evidence_id:record.id, sha256:file.sha256, size_bytes:record.size_bytes });
          }
          available = true; break;
        } catch (cause) { if (!(cause instanceof ConflictException)) throw cause; }
      }
      if (!available) missing += 1;
    }
    if (missing) throw new BadRequestException(`${missing} learner results need an available evidence file. Add replacements for missing, damaged or omitted files before submitting.`);
  }

  private async audit(db: Db, user: AuthUser, schoolId: string, assessmentId: string|null, action: string, fromStatus: string|null, toStatus: string|null, metadata: Record<string,unknown> = {}) {
    await db.insertInto("assessment_audits").values({ school_id: schoolId, assessment_id: assessmentId, actor_id: user.id, action, from_status: fromStatus, to_status: toStatus, metadata }).execute();
  }

  private async validateClassTestSchedule(db:Db,input:{school_id:string;class_section_id:string;subject_id:string;cycle_id:string;scheduled_at:Date|string|null;duration_minutes:number|null;operating_timezone?:string|null},excludeAssessmentId?:string){
    if(!input.scheduled_at||!input.duration_minutes) throw new BadRequestException("A class test needs a date, start time and duration.");
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`assessment-class-test:${input.school_id}:${input.class_section_id}`},0))`.execute(db);
    const cycle=await db.selectFrom("assessment_cycles").select(["term_id","starts_on","ends_on"])
      .where("school_id","=",input.school_id).where("id","=",input.cycle_id).executeTakeFirstOrThrow();
    const context=await scheduledClassTestClock(db,{...input,term_id:cycle.term_id,scheduled_at:input.scheduled_at},executionNow(),input.operating_timezone);
    if(context.day<cycle.starts_on||context.day>cycle.ends_on)throw new BadRequestException("Choose a date inside the selected assessment cycle.");
    const clash=(await sql<{id:string}>`
      SELECT candidate.id FROM assessments candidate
      WHERE candidate.school_id=${input.school_id}::uuid AND candidate.class_section_id=${input.class_section_id}::uuid
        AND candidate.status IN ('scheduled','marking','submitted','moderated','published')
        AND candidate.scheduled_at<(${input.scheduled_at}::timestamptz + make_interval(mins=>${input.duration_minutes}))
        AND (candidate.scheduled_at + make_interval(mins=>COALESCE(candidate.duration_minutes,1)))>${input.scheduled_at}::timestamptz
        AND (${excludeAssessmentId??null}::uuid IS NULL OR candidate.id<>${excludeAssessmentId??null}::uuid)
      UNION ALL
      SELECT event.id FROM campus_events event
      WHERE event.school_id=${input.school_id}::uuid AND event.status='published'
        AND (event.audience_mode='school' OR EXISTS(SELECT 1 FROM campus_event_class_sections audience
          WHERE audience.event_id=event.id AND audience.class_section_id=${input.class_section_id}::uuid))
        AND event.starts_at<(${input.scheduled_at}::timestamptz + make_interval(mins=>${input.duration_minutes}))
        AND event.ends_at>${input.scheduled_at}::timestamptz
      LIMIT 1
    `.execute(db)).rows[0];
    if(clash) throw new ConflictException("This class already has another scheduled assessment or published event in that time window.");
    return context;
  }

  private async eventAudience(db: Transaction<Database>, schoolId: string, assessmentId: string, includeFamily: boolean) {
    const staff = (await sql<{ user_id: string }>`
      SELECT membership.user_id FROM school_memberships membership
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=${schoolId}::uuid AND membership.role='admin' AND membership.is_active
      UNION
      SELECT assignment.user_id FROM assessment_staff_assignments assignment
      JOIN school_memberships membership ON membership.school_id=assignment.school_id
        AND membership.user_id=assignment.user_id AND membership.role='staff' AND membership.is_active
      JOIN users account ON account.id=assignment.user_id AND account.is_active
      WHERE assignment.school_id=${schoolId}::uuid AND assignment.assessment_id=${assessmentId}::uuid
        AND staff_has_resource_permission(${schoolId}::uuid,assignment.user_id,'assessments.view','assessment',${assessmentId}::uuid)
      UNION
      SELECT invigilator.user_id FROM assessment_sitting_invigilators invigilator
      JOIN school_memberships membership ON membership.school_id=invigilator.school_id
        AND membership.user_id=invigilator.user_id AND membership.is_active
      JOIN users account ON account.id=invigilator.user_id AND account.is_active
      JOIN assessment_sittings sitting ON sitting.id=invigilator.sitting_id
      WHERE invigilator.school_id=${schoolId}::uuid AND sitting.assessment_id=${assessmentId}::uuid
        AND invigilator.status IN ('offered','accepted')
    `.execute(db)).rows.map((row) => row.user_id);
    if (!includeFamily) return staff;
    const course = await db.selectFrom("assessments").select(["offering_id", "context_kind"]).where("school_id", "=", schoolId).where("id", "=", assessmentId).executeTakeFirst();
    if (course?.context_kind === "learning_offering" && course.offering_id) {
      if (!this.identities) throw new ConflictException("Current course recipient identity is unavailable.");
      const people = (await sql<{ person_id: string }>`SELECT person_id FROM assessment_results WHERE school_id=${schoolId}::uuid AND assessment_id=${assessmentId}::uuid
        UNION SELECT person_id FROM assessment_sitting_candidates WHERE school_id=${schoolId}::uuid AND assessment_id=${assessmentId}::uuid
        UNION SELECT enrollment.person_id FROM assessments assessment JOIN schools school ON school.id=assessment.school_id
        JOIN learning_offering_enrollments enrollment ON enrollment.school_id=assessment.school_id AND enrollment.offering_id=assessment.offering_id
        WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=${assessmentId}::uuid
          AND assessment.assessment_kind NOT IN ('exam','practical','viva')
          AND enrollment.starts_on<=(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date
          AND(enrollment.ends_on IS NULL OR enrollment.ends_on>(assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date)`.execute(db)).rows;
      const expected = new Set(people.map(row => row.person_id));
      const endpoints = await this.identities.listActingPeople(db, { school_id: schoolId, at: executionNow().toISOString() });
      return [...new Set([...staff, ...endpoints.filter(endpoint => expected.has(endpoint.person_id)).map(endpoint => endpoint.user_id)])];
    }
    const family = (await sql<{ user_id: string }>`
      SELECT student.user_id FROM assessment_results result
      JOIN students student ON student.id=result.student_id AND student.user_id IS NOT NULL
      JOIN school_memberships membership ON membership.school_id=result.school_id
        AND membership.user_id=student.user_id AND membership.role='student' AND membership.is_active
      JOIN users account ON account.id=student.user_id AND account.is_active
      WHERE result.school_id=${schoolId}::uuid AND result.assessment_id=${assessmentId}::uuid
      UNION
      SELECT student.user_id FROM assessments assessment JOIN assessment_cycles cycle ON cycle.id=assessment.cycle_id
      JOIN enrollments enrollment ON enrollment.class_section_id=assessment.class_section_id AND enrollment.term_id=cycle.term_id
      JOIN students student ON student.id=enrollment.student_id AND student.user_id IS NOT NULL
      JOIN school_memberships membership ON membership.school_id=assessment.school_id AND membership.user_id=student.user_id AND membership.role='student' AND membership.is_active
      JOIN users account ON account.id=student.user_id AND account.is_active
      WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=${assessmentId}::uuid
        AND enrollment.is_active
        AND enrollment.enrolled_on<=COALESCE((assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone(sql`assessment`,sql`(SELECT timezone FROM schools WHERE id=assessment.school_id)`)})::date,current_date)
        AND (enrollment.inactive_from IS NULL OR enrollment.inactive_from>COALESCE((assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone(sql`assessment`,sql`(SELECT timezone FROM schools WHERE id=assessment.school_id)`)})::date,current_date))
      UNION
      SELECT parent.user_id FROM assessments assessment JOIN assessment_cycles cycle ON cycle.id=assessment.cycle_id
      JOIN enrollments enrollment ON enrollment.class_section_id=assessment.class_section_id AND enrollment.term_id=cycle.term_id
      JOIN guardian_relationships relationship ON relationship.school_id=assessment.school_id AND relationship.student_id=enrollment.student_id
      JOIN parents parent ON parent.id=relationship.guardian_id AND parent.user_id IS NOT NULL
      JOIN school_memberships membership ON membership.school_id=assessment.school_id AND membership.user_id=parent.user_id AND membership.role='guardian' AND membership.is_active
      JOIN users account ON account.id=parent.user_id AND account.is_active
      WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=${assessmentId}::uuid
        AND enrollment.is_active
        AND enrollment.enrolled_on<=COALESCE((assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone(sql`assessment`,sql`(SELECT timezone FROM schools WHERE id=assessment.school_id)`)})::date,current_date)
        AND (enrollment.inactive_from IS NULL OR enrollment.inactive_from>COALESCE((assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone(sql`assessment`,sql`(SELECT timezone FROM schools WHERE id=assessment.school_id)`)})::date,current_date))
      UNION
      SELECT parent.user_id FROM assessment_results result
      JOIN guardian_relationships relationship ON relationship.school_id=result.school_id AND relationship.student_id=result.student_id
      JOIN parents parent ON parent.id=relationship.guardian_id AND parent.user_id IS NOT NULL
      JOIN school_memberships membership ON membership.school_id=result.school_id
        AND membership.user_id=parent.user_id AND membership.role='guardian' AND membership.is_active
      JOIN users account ON account.id=parent.user_id AND account.is_active
      WHERE result.school_id=${schoolId}::uuid AND result.assessment_id=${assessmentId}::uuid
    `.execute(db)).rows.map((row) => row.user_id);
    return [...new Set([...staff, ...family])];
  }

  private async emitUpdated(
    db: Transaction<Database>,
    assessment: { id: string; school_id: string; class_section_id: string | null; offering_id?: string | null; status: string; revision: number },
    action: string,
    includeFamily = false,
  ) {
    const audienceUserIds = await this.eventAudience(db, assessment.school_id, assessment.id, includeFamily);
    await this.events.enqueueUserEvent(db, assessmentUpdatedEvent({
      schoolId: assessment.school_id,
      assessmentId: assessment.id,
      classSectionId: assessment.class_section_id,
      ...(assessment.offering_id ? { offeringId: assessment.offering_id } : {}),
      action,
      status: assessment.status,
      revision: assessment.revision,
      audienceUserIds,
    }));
    return (await sql<{id:string}>`SELECT id FROM event_outbox WHERE school_id=${assessment.school_id}::uuid
      AND idempotency_key=${`assessment:${assessment.id}:${action}:${assessment.revision}`}`.execute(db)).rows[0]!.id;
  }

  /** Navigation metadata only. The owning detail/action rechecks exact authority.
   * Do not load instructions, marks, rosters or full workspace references here. */
  async discovery(user: AuthUser, schoolId: string): Promise<{ has_assigned: boolean; can_plan_class_test: boolean; can_plan_course: boolean }> {
    uuid.parse(schoolId);
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before opening assessment work.");
    return this.db.transaction().execute(async db => {
      let canMark = false;
      try { await workspaceReadPermission(db, user, schoolId, "assessments.mark"); canMark = true; }
      catch (cause) { if (!(cause instanceof ForbiddenException)) throw cause; }
      const at = executionNow();
      const actor = canMark && this.identities ? await resolveWorkspaceReadActor(this.identities, db, {
        school_id: schoolId, user_id: user.id, at: at.toISOString(),
      }) : null;
      return (await assessmentWorkspaceDiscovery(schoolId, user.id, actor?.acting ? actor.person_id : null, canMark, at).execute(db)).rows[0]!;
    });
  }

  async workspace(user: AuthUser, schoolId: string, academicContext?: string) {
    const includeOfferings = z.literal("offering_v1").optional().parse(academicContext) === "offering_v1";
    const membership = await this.db.selectFrom("school_memberships")
      .innerJoin("schools","schools.id","school_memberships.school_id")
      .select(["school_memberships.role","schools.timezone as time_zone"])
      .where("school_memberships.school_id","=",schoolId).where("school_memberships.user_id","=",user.id)
      .where("school_memberships.is_active","=",true).where("school_memberships.role","in",["admin","staff"])
      .orderBy(sql`school_memberships.role='admin'`,"desc").executeTakeFirst();
    if (!membership) throw new ForbiddenException("Active school staff access is required.");
    const admin = membership.role === "admin";
    let offerings = includeOfferings ? await offeringAcademicReferences(this.db, schoolId, true) : [];
    if (!admin) {
      const actor = this.identities ? await this.identities.resolveAccountEndpoint(this.db as unknown as Transaction<Database>, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() }) : null;
      const appointed = actor?.acting ? (await sql<{ offering_id: string }>`SELECT appointment.offering_id FROM learning_offering_teaching_assignments appointment JOIN schools school ON school.id=appointment.school_id
        WHERE appointment.school_id=${schoolId}::uuid AND appointment.person_id=${actor.person_id}::uuid AND appointment.can_publish
          AND appointment.starts_on<=(${executionNow()}::timestamptz AT TIME ZONE school.timezone)::date
          AND(appointment.ends_on IS NULL OR appointment.ends_on>(${executionNow()}::timestamptz AT TIME ZONE school.timezone)::date)`.execute(this.db)).rows : [];
      offerings = offerings.filter(offering => appointed.some(item => item.offering_id === offering.id));
      try { await schoolPermission(this.db, user, schoolId, "assessments.mark"); } catch (cause) { if (!(cause instanceof ForbiddenException)) throw cause; offerings = []; }
    }
    const gradingPolicies = await this.db.selectFrom("academic_grading_policies").selectAll().where("school_id", "=", schoolId).where("status", "=", "active").orderBy("code").orderBy("version", "desc").execute();
    const cycles = await sql`SELECT cycle.*,term.name AS term_name,term.academic_year,term.calendar_id,calendar.name AS calendar_name,term.period_kind,
      count(assessment.id)::int AS assessment_count,
      count(assessment.id) FILTER(WHERE assessment.status='published')::int AS published_count
      FROM assessment_cycles cycle JOIN academic_terms term ON term.school_id=cycle.school_id AND term.id=cycle.term_id
      LEFT JOIN academic_calendars calendar ON calendar.school_id=term.school_id AND calendar.id=term.calendar_id
      LEFT JOIN assessments assessment ON assessment.cycle_id=cycle.id AND (${includeOfferings} OR assessment.context_kind='class_term')
      WHERE cycle.school_id=${schoolId}::uuid GROUP BY cycle.id,term.id,calendar.school_id,calendar.id ORDER BY cycle.starts_on DESC,cycle.id`.execute(this.db);
    const assessments = await sql`SELECT assessment.*,${assessmentOperatingZone(sql`assessment`,sql`(SELECT timezone FROM schools WHERE id=assessment.school_id)`)} AS time_zone,COALESCE(space.name,assessment.venue) AS venue,cycle.name AS cycle_name,subject.name AS subject_name,subject.color,subject.icon,
      COALESCE(offering.name,(CASE WHEN section.grade IS NOT NULL THEN academic_class_label(section.cohort_kind,section.grade,section.section) END)) AS class_name,
      examiner.user_id AS examiner_user_id,COALESCE(NULLIF(BTRIM(examiner_user.first_name||' '||examiner_user.last_name),''),(SELECT NULLIF(BTRIM(concat_ws(' ',person.first_name,person.last_name)),'') FROM staff_profiles staff JOIN school_people person ON person.school_id=staff.school_id AND person.id=staff.person_id WHERE staff.school_id=assessment.school_id AND staff.user_id=examiner.user_id ORDER BY staff.id LIMIT 1),CASE WHEN examiner.user_id IS NULL THEN 'Not assigned' ELSE 'Name not recorded' END) AS examiner_name,
      moderator.user_id AS moderator_user_id,CASE WHEN assessment.pilot_single_reviewer THEN 'Single-reviewer pilot' ELSE COALESCE(NULLIF(BTRIM(moderator_user.first_name||' '||moderator_user.last_name),''),(SELECT NULLIF(BTRIM(concat_ws(' ',person.first_name,person.last_name)),'') FROM staff_profiles staff JOIN school_people person ON person.school_id=staff.school_id AND person.id=staff.person_id WHERE staff.school_id=assessment.school_id AND staff.user_id=moderator.user_id ORDER BY staff.id LIMIT 1),CASE WHEN moderator.user_id IS NULL THEN 'Not assigned' ELSE 'Name not recorded' END) END AS moderator_name,
      count(result.id)::int AS roster_count,count(result.id) FILTER(WHERE result.outcome='unrecorded')::int AS unrecorded_count,
      COALESCE((SELECT max(sequence) FROM assessment_publications publication WHERE publication.assessment_id=assessment.id),0)::int AS publication_sequence,
      (SELECT jsonb_build_object('id',mine.id,'status',mine.status,'revision',mine.revision,'response_note',mine.response_note)
        FROM assessment_sitting_invigilators mine JOIN assessment_sittings mine_sitting ON mine_sitting.id=mine.sitting_id
        WHERE mine_sitting.assessment_id=assessment.id AND mine.user_id=${user.id}::uuid LIMIT 1) AS viewer_invigilation_assignment
      FROM assessments assessment JOIN assessment_cycles cycle ON cycle.id=assessment.cycle_id
      LEFT JOIN class_sections section ON section.id=assessment.class_section_id LEFT JOIN learning_offerings offering ON offering.school_id=assessment.school_id AND offering.id=assessment.offering_id JOIN subjects subject ON subject.id=assessment.subject_id
      LEFT JOIN assessment_staff_assignments examiner ON examiner.assessment_id=assessment.id AND examiner.role='examiner'
      LEFT JOIN users examiner_user ON examiner_user.id=examiner.user_id
      LEFT JOIN assessment_staff_assignments moderator ON moderator.assessment_id=assessment.id AND moderator.role='moderator'
      LEFT JOIN users moderator_user ON moderator_user.id=moderator.user_id
      LEFT JOIN assessment_results result ON result.assessment_id=assessment.id
      LEFT JOIN assessment_sittings sitting ON sitting.assessment_id=assessment.id LEFT JOIN campus_spaces space ON space.id=sitting.space_id
      WHERE assessment.school_id=${schoolId}::uuid AND (${includeOfferings} OR assessment.context_kind='class_term')
        AND (${admin}
          OR EXISTS(SELECT 1 FROM assessment_staff_assignments mine WHERE mine.assessment_id=assessment.id AND mine.user_id=${user.id}::uuid
            AND (assessment.context_kind='class_term' OR staff_has_resource_permission(${schoolId}::uuid,${user.id}::uuid,'assessments.view','assessment',assessment.id)))
          OR EXISTS(SELECT 1 FROM assessment_sitting_invigilators mine WHERE mine.school_id=assessment.school_id AND mine.sitting_id=sitting.id
            AND mine.user_id=${user.id}::uuid AND mine.status IN ('offered','accepted')))
      GROUP BY assessment.id,sitting.id,space.name,cycle.name,subject.name,subject.color,subject.icon,section.cohort_kind,section.grade,section.section,offering.name,examiner.user_id,examiner_user.first_name,examiner_user.last_name,moderator.user_id,moderator_user.first_name,moderator_user.last_name
      ORDER BY assessment.scheduled_at NULLS LAST,assessment.created_at DESC`.execute(this.db);
    if (!admin) {
      const pairs = classTestTeachingPairs(schoolId, user.id);
      const classes = (await sql<{ id:string; name:string; academic_year:string; calendar_id:string|null }>`
        SELECT DISTINCT section.id,academic_class_label(section.cohort_kind,section.grade,section.section) AS name,section.academic_year,section.calendar_id
        FROM class_sections section JOIN (${pairs}) eligible ON eligible.class_section_id=section.id
        ORDER BY section.academic_year DESC,name,section.id
      `.execute(this.db)).rows;
      if (!classes.length && !offerings.length) return { mode: "staff", time_zone: membership.time_zone, can_plan_class_test: false, planner_user_id: user.id, cycles: cycles.rows, assessments: assessments.rows };
      const subjects = (await sql<{ id:string; name:string; color:string; icon:string; class_section_ids:string[] }>`
        SELECT subject.id,subject.name,subject.color,subject.icon,
          array_agg(eligible.class_section_id ORDER BY eligible.class_section_id) AS class_section_ids
        FROM subjects subject JOIN (${pairs}) eligible ON eligible.subject_id=subject.id
        GROUP BY subject.id,subject.name,subject.color,subject.icon
        ORDER BY subject.name,subject.id
      `.execute(this.db)).rows;
      const reviewers = (await sql<{ id:string; first_name:string; last_name:string; designation:string|null }>`
        SELECT DISTINCT account.id,CASE WHEN profile.id IS NOT NULL THEN person.first_name ELSE account.first_name END AS first_name,
          CASE WHEN profile.id IS NOT NULL THEN person.last_name ELSE account.last_name END AS last_name,profile.designation
        FROM (${assessmentReviewerAccounts(schoolId)}) account
        LEFT JOIN staff_profiles profile ON profile.school_id=${schoolId}::uuid AND profile.user_id=account.id
        LEFT JOIN school_people person ON person.school_id=profile.school_id AND person.id=profile.person_id
        ORDER BY first_name,last_name,account.id
      `.execute(this.db)).rows;
      return {
        mode: "staff", time_zone: membership.time_zone, can_plan_class_test: Boolean((subjects.length || offerings.length) && reviewers.length), planner_user_id: user.id,
        cycles: cycles.rows, assessments: assessments.rows,
        references: { classes, subjects, ...(includeOfferings ? { offerings } : {}), staff: reviewers, grading_policies: gradingPolicies },
      };
    }
    const terms = await sql`SELECT term.id,term.name,term.academic_year,term.starts_on,term.ends_on,term.calendar_id,calendar.name AS calendar_name
      FROM academic_terms term LEFT JOIN academic_calendars calendar ON calendar.school_id=term.school_id AND calendar.id=term.calendar_id
      WHERE term.school_id=${schoolId}::uuid AND term.is_active AND term.period_kind='teaching' ORDER BY term.starts_on DESC,term.id`.execute(this.db);
    const gradingWindows = await academicGradingWindows(this.db, schoolId);
    const classes = await sql`SELECT id,academic_class_label(cohort_kind,grade,section) AS name,academic_year,calendar_id FROM class_sections
      WHERE school_id=${schoolId}::uuid ORDER BY academic_year DESC,grade,section,id`.execute(this.db);
    const subjects = await sql`SELECT id,name,color,icon FROM subjects WHERE school_id=${schoolId}::uuid ORDER BY name`.execute(this.db);
    const staff = await sql`SELECT DISTINCT u.id,CASE WHEN profile.id IS NOT NULL THEN person.first_name ELSE u.first_name END AS first_name,
      CASE WHEN profile.id IS NOT NULL THEN person.last_name ELSE u.last_name END AS last_name,profile.designation
      FROM users u JOIN school_memberships membership ON membership.user_id=u.id
      LEFT JOIN staff_profiles profile ON profile.school_id=membership.school_id AND profile.user_id=u.id
      LEFT JOIN school_people person ON person.school_id=profile.school_id AND person.id=profile.person_id
      WHERE membership.school_id=${schoolId}::uuid AND membership.role IN ('staff','admin') AND membership.is_active AND u.is_active
      ORDER BY first_name,last_name`.execute(this.db);
    const spaces = await assessmentRooms(this.db, schoolId).where('space.status', '=', 'active').where('space.is_bookable', '=', true).where('campus.status','=','active')
      .orderBy('campus.name').orderBy('location_label').orderBy('space.code').orderBy('space.id').execute();
    return { mode: "admin", time_zone: membership.time_zone, pilot_single_reviewer_available: await this.soleStaff(this.db, schoolId, user.id), cycles: cycles.rows, assessments: assessments.rows, references: { ...(includeOfferings ? { offerings } : {}), terms: terms.rows, grading_windows: gradingWindows, classes: classes.rows, subjects: subjects.rows, staff: staff.rows, spaces, grading_policies: gradingPolicies } };
  }

  async calendar(user:AuthUser,schoolId:string,from:string,to:string,studentId?:string,academicContext?:string,personId?:string,calendarStatus?:string,viewTimeZone?:string):Promise<{items:AssessmentCalendarDate[]}> {
    validateAssessmentCalendarRange(schoolId,from,to,viewTimeZone);
    const includeOfferings=z.literal('offering_v1').optional().parse(academicContext)==='offering_v1';
    const includeCancellation = z.literal('1').optional().parse(calendarStatus) === '1';
    if(includeOfferings)return this.offeringCalendar(user,schoolId,from,to,studentId,personId,calendarStatus,viewTimeZone);
    if(personId)throw new BadRequestException('A person calendar requires the current course view.');
    let admin=false;
    if(studentId) { uuid.parse(studentId);await this.requireFamilyAssessmentAccess(user,schoolId,studentId); }
    else {
      const access=await this.db.selectFrom("school_memberships").select("role").where("school_id","=",schoolId).where("user_id","=",user.id).where("is_active","=",true).where("role","in",["admin","staff"]).orderBy(sql`role='admin'`,"desc").executeTakeFirst();
      if(!access) throw new ForbiddenException("Active school staff access is required.");
      admin=access.role==='admin';
    }
    const items=await legacyAssessmentCalendarRows({schoolId,userId:user.id,from,to,viewTimeZone,includeCancellation,admin,studentId}).execute(this.db);
    return {items:items.rows.map(calendarAssessmentClock)};
  }

  /** Safe course date projection, composed with the retained legacy calendar.
   * Scope is current canonical self/family or the existing assigned staff floor;
   * a course option or teaching appointment is not a general assessment grant. */
  private async offeringCalendar(user:AuthUser,schoolId:string,from:string,to:string,studentId?:string,personId?:string,calendarStatus?:string,viewTimeZone?:string):Promise<{items:AssessmentCalendarDate[]}>{
    const includeCancellation = calendarStatus === "1";
    if(user.active_school_id!==schoolId)throw new ForbiddenException("Choose this campus before opening its course calendar.");
    if(personId)uuid.parse(personId);if(studentId)uuid.parse(studentId);
    if(personId&&studentId)throw new BadRequestException("Choose your own person calendar or one real learner relationship.");
    const membership=await this.db.selectFrom("school_memberships").innerJoin("users","users.id","school_memberships.user_id").select("school_memberships.role")
      .where("school_memberships.school_id","=",schoolId).where("school_memberships.user_id","=",user.id).where("school_memberships.is_active","=",true).where("users.is_active","=",true)
      .where("school_memberships.role","in",["admin","staff"]).orderBy(sql`CASE WHEN school_memberships.role='admin' THEN 0 ELSE 1 END`).executeTakeFirst();
    let ownPerson:string|null=null;
    const legacy = studentId || membership && !personId
      ? await this.calendar(user, schoolId, from, to, studentId, undefined, undefined, calendarStatus,viewTimeZone) : { items: [] };
    if(studentId){
      if(!await currentFamilyCourseAccess(this.db,schoolId,user.id,studentId))return legacy;
      ownPerson=(await this.db.selectFrom("students").select("person_id").where("school_id","=",schoolId).where("id","=",studentId).executeTakeFirstOrThrow()).person_id;
    }else{
      await this.db.transaction().execute(async tx=>{
        await this.requireResultActor(tx,user,schoolId,true);
        const actor=await resolveWorkspaceReadActor(this.identities!,tx,{school_id:schoolId,user_id:user.id,at:executionNow().toISOString()});
        if(!actor.acting||personId&&personId!==actor.person_id)throw new ForbiddenException("This course calendar does not belong to your current campus person.");
        ownPerson=actor.person_id;
      });
    }
    const admin=!personId&&!studentId&&membership?.role==='admin',staff=!personId&&!studentId&&membership?.role==='staff';
    const courses=(await offeringAssessmentCalendarRows({schoolId,userId:user.id,from,to,viewTimeZone,includeCancellation,admin,staff,ownPerson}).execute(this.db)).rows;
    return{items:[...legacy.items,...courses.map(calendarAssessmentClock)].sort((left,right)=>new Date(left.scheduled_at).getTime()-new Date(right.scheduled_at).getTime()||left.title.localeCompare(right.title))};
  }

  /** Compose the exact owner calendar relations one time for the already
   * fenced workspace actor. The family relationship is checked against its
   * current source even when the encompassing actor is also staff. */
  private async scopedWorkspaceCalendar(user:AuthUser,schoolId:string,from:string,to:string,viewTimeZone:string,
    identity:NonNullable<ReturnType<typeof workspaceReadIdentity>>,studentId?:string,personId?:string) {
    validateAssessmentCalendarRange(schoolId,from,to,viewTimeZone);
    if(!user.is_active||user.active_school_id!==schoolId)throw new ForbiddenException("Choose this campus before opening its course calendar.");
    if(personId&&studentId)throw new BadRequestException("Choose your own person calendar or one real learner relationship.");
    if(studentId)uuid.parse(studentId);
    if(personId)uuid.parse(personId);
    const admin=!studentId&&!personId&&identity.roles.includes("admin");
    const staff=!studentId&&!personId&&!admin&&identity.roles.includes("staff");
    let ownPerson:string|null=identity.actor.person_id;
    let courseAllowed=true;
    if(studentId) {
      const family=(await sql<{person_id:string;allowed:boolean;course_allowed:boolean}>`SELECT student.person_id,
        ${familyAssessmentAccess(schoolId,user.id,studentId)} AS allowed,
        ${currentFamilyCourseAccessPredicate(schoolId,user.id,studentId)} AS course_allowed
        FROM students student WHERE student.school_id=${schoolId}::uuid AND student.id=${studentId}::uuid`.execute(this.db)).rows[0];
      if(!family?.allowed)throw new ForbiddenException("You cannot view this learner's results.");
      ownPerson=family.person_id;courseAllowed=family.course_allowed;
    }else if(personId&&personId!==ownPerson)throw new ForbiddenException("This course calendar does not belong to your current campus person.");
    const scope={schoolId,userId:user.id,from,to,viewTimeZone,includeCancellation:false,admin};
    const aggregate=(rows:ReturnType<typeof legacyAssessmentCalendarRows>)=>sql`(SELECT COALESCE(jsonb_agg(row ORDER BY scheduled_at,title),'[]'::jsonb) FROM (${rows}) row)`;
    const result=(await sql<{legacy:AssessmentCalendarDate[];courses:AssessmentCalendarDate[]}>`SELECT
      ${studentId||admin||staff?aggregate(legacyAssessmentCalendarRows({...scope,studentId})):sql`'[]'::jsonb`} AS legacy,
      ${courseAllowed?aggregate(offeringAssessmentCalendarRows({...scope,staff,ownPerson})):sql`'[]'::jsonb`} AS courses`.execute(this.db)).rows[0]!;
    return [...result.legacy,...result.courses].map(item=>calendarAssessmentClock({...item,scheduled_at:new Date(item.scheduled_at).toISOString()}))
      .sort((left,right)=>new Date(left.scheduled_at).getTime()-new Date(right.scheduled_at).getTime()||left.title.localeCompare(right.title));
  }

  /** The Today calendar reuses the owning family/person/staff access checks and
   * resolves location only for records that already passed those checks. */
  async workspaceCalendar(user: AuthUser, schoolId: string, from: string, to: string,
    timeZone: string, studentId?: string, personId?: string, campusId?: string, connectedOnly = false) {
    const identity = workspaceReadIdentity(user.id,schoolId);
    const items = identity ? await this.scopedWorkspaceCalendar(user,schoolId,from,to,timeZone,identity,studentId,personId)
      : (await this.calendar(user, schoolId, from, to, studentId, "offering_v1", personId, undefined, timeZone)).items;
    if ((!campusId && !connectedOnly) || !items.length) return items;
    const locations = (await sql<{ id: string; campus_id: string | null }>`SELECT assessment.id,
      COALESCE(sitting.campus_id,placement.id) AS campus_id
      FROM assessments assessment LEFT JOIN assessment_sittings sitting ON sitting.school_id=assessment.school_id AND sitting.assessment_id=assessment.id
      LEFT JOIN LATERAL (${primaryClassCampus(sql`assessment.school_id`, sql`assessment.class_section_id`, { instant: sql`assessment.scheduled_at` })}) placement ON true
      WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=ANY(${sql.val(items.map(item => item.id))}::uuid[])
      ${connectedOnly ? sql`AND (assessment.created_by=${user.id}::uuid
        OR EXISTS(SELECT 1 FROM assessment_staff_assignments assignment WHERE assignment.school_id=assessment.school_id AND assignment.assessment_id=assessment.id AND assignment.user_id=${user.id}::uuid)
        OR EXISTS(SELECT 1 FROM assessment_sitting_invigilators duty WHERE duty.school_id=assessment.school_id AND duty.sitting_id=sitting.id AND duty.user_id=${user.id}::uuid AND duty.status='accepted'))` : sql``}`.execute(this.db)).rows;
    const included = new Set(locations.filter(item => !campusId || !item.campus_id || item.campus_id === campusId).map(item => item.id));
    return items.filter(item => included.has(item.id));
  }

  /** Current source-owned assessment and examination obligations. The native
   * actions still enforce the command-specific gates (including roster, evidence
   * and readiness). An administrative permission to view private marks does
   * not turn every examiner's work into an assignment for that administrator. */
  async workspaceActions(user: AuthUser, schoolId: string, options: { campusId?: string; oversee: boolean }) {
    if (!user.is_active || user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before viewing assessment work.");
    const readActions=async(db:Db,admin:boolean)=>{
      const now=executionNow();
      const rows = (await sql<{ id: string; title: string; status: string;
        revision: number; class_label: string; subject_name: string; created_by: string; updated_by: string;
        created_at: Date; updated_at: Date; submitted_by: string | null; pilot_single_reviewer: boolean;
        assessment_kind: string; scheduled_at: Date | null; duration_minutes: number | null;
        examiner: string | null; moderator: string | null; can_mark: boolean; can_moderate: boolean;
        sitting_id: string | null; sitting_state: string | null; sitting_revision: number | null;
        starts_at: Date | null; ends_at: Date | null; campus_id: string | null; invigilator: boolean;
        readiness_minutes_before: number | null; attendance_close_after_minutes: number | null; grading_window: AcademicGradingWindow | null }>`
        SELECT assessment.id,assessment.title,assessment.status,assessment.revision,assessment.created_by,assessment.updated_by,
          assessment.created_at,assessment.updated_at,assessment.submitted_by,assessment.pilot_single_reviewer,
          assessment.assessment_kind,assessment.scheduled_at,assessment.duration_minutes,
          COALESCE(offering.name,academic_class_label(section.cohort_kind,section.grade,section.section)) AS class_label,
          subject.name AS subject_name,examiner.user_id AS examiner,moderator.user_id AS moderator,
          (${admin} OR staff_has_resource_permission(assessment.school_id,${user.id}::uuid,'assessments.mark','assessment',assessment.id)) AS can_mark,
          (${admin} OR staff_has_resource_permission(assessment.school_id,${user.id}::uuid,'assessments.moderate','assessment',assessment.id)) AS can_moderate,
          sitting.id AS sitting_id,sitting.state AS sitting_state,sitting.revision AS sitting_revision,sitting.starts_at,sitting.ends_at,
          COALESCE(sitting.campus_id,placement.id) AS campus_id,cycle.grading_window,
          (sitting.policy_snapshot->>'readiness_minutes_before')::int AS readiness_minutes_before,
          (sitting.policy_snapshot->>'attendance_close_after_minutes')::int AS attendance_close_after_minutes,
          EXISTS(SELECT 1 FROM assessment_sitting_invigilators duty WHERE duty.school_id=assessment.school_id
            AND duty.sitting_id=sitting.id AND duty.user_id=${user.id}::uuid AND duty.status='accepted') AS invigilator
        FROM assessments assessment JOIN assessment_cycles cycle ON cycle.school_id=assessment.school_id AND cycle.id=assessment.cycle_id
        JOIN subjects subject ON subject.school_id=assessment.school_id AND subject.id=assessment.subject_id
        LEFT JOIN class_sections section ON section.school_id=assessment.school_id AND section.id=assessment.class_section_id
        LEFT JOIN learning_offerings offering ON offering.school_id=assessment.school_id AND offering.id=assessment.offering_id
        LEFT JOIN assessment_staff_assignments examiner ON examiner.school_id=assessment.school_id AND examiner.assessment_id=assessment.id AND examiner.role='examiner'
        LEFT JOIN assessment_staff_assignments moderator ON moderator.school_id=assessment.school_id AND moderator.assessment_id=assessment.id AND moderator.role='moderator'
        LEFT JOIN assessment_sittings sitting ON sitting.school_id=assessment.school_id AND sitting.assessment_id=assessment.id
        LEFT JOIN LATERAL (${primaryClassCampus(sql`assessment.school_id`, sql`assessment.class_section_id`, { instant: sql`COALESCE(assessment.scheduled_at,${now}::timestamptz)` })}) placement ON true
        WHERE assessment.school_id=${schoolId}::uuid AND assessment.status NOT IN('published','cancelled')
          AND (${admin && options.oversee} OR (${admin} AND (assessment.created_by=${user.id}::uuid OR assessment.updated_by=${user.id}::uuid))
            OR examiner.user_id=${user.id}::uuid OR moderator.user_id=${user.id}::uuid
            OR EXISTS(SELECT 1 FROM assessment_sitting_invigilators duty WHERE duty.school_id=assessment.school_id
              AND duty.sitting_id=sitting.id AND duty.user_id=${user.id}::uuid AND duty.status='accepted'))
          ${options.campusId ? sql`AND (COALESCE(sitting.campus_id,placement.id) IS NULL OR COALESCE(sitting.campus_id,placement.id)=${options.campusId}::uuid)` : sql``}
        ORDER BY assessment.created_at,assessment.id`.execute(db)).rows;
      const solePilot = rows.some(row => row.pilot_single_reviewer && row.examiner === user.id && row.status === "submitted")
        ? admin && await this.soleStaff(db, schoolId, user.id) : false;
      const actions = rows.flatMap((row): AssessmentWorkspaceAction[] => {
        const coordinate = admin && (options.oversee || row.created_by === user.id || row.updated_by === user.id);
        const ownsMark = row.examiner === user.id && row.can_mark && row.moderator !== user.id;
        const ownsModeration = row.can_moderate && ((row.moderator === user.id && row.examiner !== user.id && row.submitted_by !== user.id)
          || (solePilot && row.pilot_single_reviewer && row.examiner === user.id && row.submitted_by === user.id && !row.moderator));
        const base = { id: row.id, title: row.title, detail: [row.class_label, row.subject_name].filter(Boolean).join(" · "),
          revision: row.revision, created_at: row.created_at, updated_at: row.updated_at,
          surface: admin ? "manage" as const : "assigned" as const, starts_at: row.scheduled_at, due_at: null as Date | null,
          kind: "assessment" as const, direction: "needs_me" as "needs_me" | "waiting", owner_label: null as string | null };
        if (row.status === "marking" && ownsMark) return [{ ...base, action: "mark", label: "Record and submit marks", status: "Marking needed" }];
        if (row.status === "submitted" && ownsModeration) return [{ ...base, action: "moderate", label: "Moderate results", status: "Moderation needed" }];
        if (row.status === "submitted" && row.examiner === user.id && row.can_mark && !ownsModeration) return [{ ...base,
          action: "await_moderation", label: "View submission", status: "Awaiting independent moderation", direction: "waiting" as const, owner_label: "Assigned moderator" }];
        if (row.status === "moderated" && coordinate) return [{ ...base, action: "publish", label: "Publish results", status: "Ready to publish" }];
        if (row.status === "moderated" && row.examiner === user.id && row.can_mark) return [{ ...base,
          action: "await_publication", label: "View assessment", status: "Awaiting publication", direction: "waiting" as const, owner_label: "Assessment administrator" }];
        if (row.status === "draft" && coordinate) return [{ ...base, action: "schedule", label: "Review draft", status: "Schedule assessment" }];
        const start = row.starts_at ? new Date(row.starts_at).getTime() : Number.NaN;
        const end = row.ends_at ? new Date(row.ends_at).getTime() : Number.NaN;
        const canOperate = row.invigilator || coordinate;
        if (canOperate && row.sitting_id && row.sitting_state === "ready" && Number.isFinite(start) && Number.isFinite(end)
          && row.readiness_minutes_before != null && row.attendance_close_after_minutes != null
          && now.getTime() >= start - row.readiness_minutes_before * 60_000 && now.getTime() <= end + row.attendance_close_after_minutes * 60_000) {
          return [{ ...base, id: row.sitting_id, kind: "exam_sitting" as const, revision: row.sitting_revision!, assessment_id: row.id,
            action: "start", label: "Open examination", status: "Examination ready", starts_at: row.starts_at }];
        }
        if (canOperate && row.sitting_id && row.sitting_state === "in_progress") return [{ ...base, id: row.sitting_id,
          kind: "exam_sitting" as const, revision: row.sitting_revision!, assessment_id: row.id,
          action: "complete", label: "Open examination", status: "Record attendance and complete sitting", starts_at: row.starts_at }];
        if (row.status === "scheduled" && coordinate && row.scheduled_at &&
          (row.sitting_id ? row.sitting_state === "completed" : new Date(row.scheduled_at).getTime() + (row.duration_minutes ?? 0) * 60_000 <= now.getTime())
          && (!row.grading_window || gradingWindowState(row.grading_window) !== "upcoming")) {
          return [{ ...base, action: "open_marking", label: "Open marking", status: "Marking to open" }];
        }
        return [];
      });
      return actions;
    };
    const identity=workspaceReadIdentity(user.id,schoolId);
    if(identity) {
      if(!identity.roles.includes("admin")&&!identity.roles.includes("staff"))return [];
      return readActions(this.db,identity.roles.includes("admin"));
    }
    return this.db.transaction().execute(async db => {
      await this.requireResultActor(db, user, schoolId, true);
      const membership = await db.selectFrom("school_memberships as member").innerJoin("users as account", "account.id", "member.user_id")
        .select("member.role").where("member.school_id", "=", schoolId).where("member.user_id", "=", user.id)
        .where("member.is_active", "=", true).where("account.is_active", "=", true).where("member.role", "in", ["admin", "staff"])
        .orderBy(sql`member.role='admin'`, "desc").executeTakeFirst();
      if (!membership) return [];
      return readActions(db,membership.role === "admin");
    });
  }

  async detail(user: AuthUser, schoolId: string, assessmentId: string, projectionOnly = false) {
    const access = await this.assigned(user,schoolId,assessmentId);
    const canReadResults = await this.canReadResults(user, schoolId, assessmentId);
    if (!canReadResults && access.role !== "invigilator") throw new ForbiddenException("You cannot view this assessment's private results.");
    const assessment = (await sql<Record<string, unknown>>`SELECT assessment.*,${assessmentOperatingZone()} AS time_zone,COALESCE(space.name,assessment.venue) AS venue,cycle.name AS cycle_name,cycle.term_id,cycle.grading_window,subject.name AS subject_name,subject.color,subject.icon,COALESCE(offering.name,(CASE WHEN section.grade IS NOT NULL THEN academic_class_label(section.cohort_kind,section.grade,section.section) END)) AS class_name,
      examiner.user_id AS examiner_user_id,COALESCE(NULLIF(BTRIM(examiner_user.first_name||' '||examiner_user.last_name),''),(SELECT NULLIF(BTRIM(concat_ws(' ',person.first_name,person.last_name)),'') FROM staff_profiles staff JOIN school_people person ON person.school_id=staff.school_id AND person.id=staff.person_id WHERE staff.school_id=assessment.school_id AND staff.user_id=examiner.user_id ORDER BY staff.id LIMIT 1),CASE WHEN examiner.user_id IS NULL THEN 'Not assigned' ELSE 'Name not recorded' END) AS examiner_name,
      moderator.user_id AS moderator_user_id,CASE WHEN assessment.pilot_single_reviewer THEN 'Single-reviewer pilot' ELSE COALESCE(NULLIF(BTRIM(moderator_user.first_name||' '||moderator_user.last_name),''),(SELECT NULLIF(BTRIM(concat_ws(' ',person.first_name,person.last_name)),'') FROM staff_profiles staff JOIN school_people person ON person.school_id=staff.school_id AND person.id=staff.person_id WHERE staff.school_id=assessment.school_id AND staff.user_id=moderator.user_id ORDER BY staff.id LIMIT 1),CASE WHEN moderator.user_id IS NULL THEN 'Not assigned' ELSE 'Name not recorded' END) END AS moderator_name
      FROM assessments assessment JOIN schools school ON school.id=assessment.school_id
      JOIN assessment_cycles cycle ON cycle.id=assessment.cycle_id JOIN subjects subject ON subject.id=assessment.subject_id LEFT JOIN class_sections section ON section.id=assessment.class_section_id LEFT JOIN learning_offerings offering ON offering.school_id=assessment.school_id AND offering.id=assessment.offering_id
      LEFT JOIN assessment_staff_assignments examiner ON examiner.assessment_id=assessment.id AND examiner.role='examiner' LEFT JOIN users examiner_user ON examiner_user.id=examiner.user_id
      LEFT JOIN assessment_staff_assignments moderator ON moderator.assessment_id=assessment.id AND moderator.role='moderator' LEFT JOIN users moderator_user ON moderator_user.id=moderator.user_id
      LEFT JOIN assessment_sittings sitting ON sitting.assessment_id=assessment.id LEFT JOIN campus_spaces space ON space.id=sitting.space_id
      WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=${assessmentId}::uuid`.execute(this.db)).rows[0];
    if (!assessment) throw new NotFoundException("Assessment not found.");
    const results = canReadResults ? await sql<Record<string, unknown> & {id:string; revision:number; student_id:string|null; first_name:string; last_name:string; admission_number:string|null; outcome:string; marks:string|null}>`SELECT result.*,person.first_name,person.last_name,student.admission_number,
      (result.academic_roster_source->>'roll_number')::int AS roll_number,
      count(evidence.id) FILTER(WHERE evidence.sha256 IS NOT NULL)::int AS evidence_count,json_agg(json_build_object('id',evidence.id,'original_name',evidence.original_name,'content_type',evidence.content_type,'size_bytes',evidence.size_bytes,'uploaded_at',evidence.uploaded_at,'integrity',CASE WHEN evidence.sha256 IS NULL THEN 'legacy_unverified' ELSE 'verified' END)) FILTER(WHERE evidence.id IS NOT NULL) AS evidence
      FROM assessment_results result LEFT JOIN students student ON student.id=result.student_id JOIN school_people person ON person.id=result.person_id AND person.school_id=result.school_id
      LEFT JOIN assessment_evidence evidence ON evidence.result_id=result.id
      WHERE result.assessment_id=${assessmentId}::uuid GROUP BY result.id,person.first_name,person.last_name,student.admission_number ORDER BY roll_number NULLS LAST,person.first_name,person.last_name`.execute(this.db) : { rows: [] };
    const publications = canReadResults ? await sql`SELECT * FROM assessment_publications WHERE school_id=${schoolId}::uuid AND assessment_id=${assessmentId}::uuid ORDER BY sequence DESC`.execute(this.db) : { rows: [] };
    const canMark=await hasScopedSchoolPermission(this.db,user.id,schoolId,"assessments.mark","assessment",assessmentId);
    const canModerate=await hasScopedSchoolPermission(this.db,user.id,schoolId,"assessments.moderate","assessment",assessmentId);
    const examOperation=this.examOperations?await this.examOperations.projection(schoolId,assessmentId,undefined,user.id,projectionOnly):null;
    let rosterPreview: { count: number; as_of: string; source: "dated_enrollment" | "learning_offering"; frozen: boolean } | undefined;
    if (canReadResults && !examOperation && (typeof assessment.offering_id === "string" || assessment.assessment_kind === "class_test" && typeof assessment.class_section_id === "string")) {
      const context = (await sql<{ date: string; term_id: string }>`SELECT (assessment.scheduled_at AT TIME ZONE ${assessmentOperatingZone()})::date::text AS date,cycle.term_id
        FROM assessments assessment JOIN schools school ON school.id=assessment.school_id JOIN assessment_cycles cycle ON cycle.school_id=assessment.school_id AND cycle.id=assessment.cycle_id
        WHERE assessment.school_id=${schoolId}::uuid AND assessment.id=${assessmentId}::uuid`.execute(this.db)).rows[0];
      if (context?.date) {
        const offeringId = typeof assessment.offering_id === "string" ? assessment.offering_id : null;
        const classId = typeof assessment.class_section_id === "string" ? assessment.class_section_id : null;
        const count = results.rows.length || (offeringId
          ? (await datedOfferingRoster(this.db, schoolId, offeringId, context.term_id, context.date)).length
          : classId ? (await datedAcademicRoster(this.db, schoolId, classId, context.term_id, context.date)).length : 0);
        rosterPreview = { count, as_of: context.date, source: offeringId ? "learning_offering" : "dated_enrollment", frozen: results.rows.length > 0 };
      }
    }
    const pilot = assessment.pilot_single_reviewer === true && access.role === "admin";
    const canPilotReview = pilot && assessment.examiner_user_id === user.id && await this.soleStaff(this.db, schoolId, user.id);
    const { grading_window, ...summary } = assessment;
    const window = canReadResults ? grading_window as AcademicGradingWindow | null : null;
    return { assessment: summary, ...(window ? { grading_window: { ...window, state: gradingWindowState(window) } } : {}), ...(pilot ? { pilot_review_available: canPilotReview } : {}), results: results.rows, publications: publications.rows, ...(rosterPreview ? { roster_preview: rosterPreview } : {}), exam_operation:examOperation, viewer_role: access.role === "admin" ? "admin" : access.role === "examiner" && canMark ? "examiner" : access.role === "moderator" && canModerate ? "moderator" : access.role === "invigilator" ? "invigilator" : "viewer" };
  }

  private async publishedResultsForPerson(db: Db, schoolId: string, personId: string, includeCourse = true) {
    return (await sql`SELECT * FROM (SELECT DISTINCT ON(assessment.id) assessment.id,assessment.title,assessment.assessment_kind,assessment.maximum_marks,assessment.scheduled_at,
      assessment.context_kind,assessment.offering_id,assessment.class_section_id,cycle.term_id,subject.name AS subject_name,subject.color,subject.icon,cycle.name AS cycle_name,
      COALESCE(publication.academic_context->>'term_name',term.name) AS term_name,COALESCE(publication.academic_context->>'academic_year',term.academic_year) AS academic_year,
      COALESCE(publication.academic_context->>'class_name',offering.name,(CASE WHEN section.grade IS NOT NULL THEN academic_class_label(section.cohort_kind,section.grade,section.section) END)) AS class_name,publication.academic_context,
      CASE WHEN publication.academic_context->>'schema_version' IN('1','2') THEN 'publication_snapshot' ELSE 'legacy_assessment_context' END AS academic_context_source,
      publication.id AS publication_id,publication.sequence,publication.published_at,publication.result_policy,published.outcome,published.marks,published.grade,published.percentage,published.grade_points,published.feedback,published.academic_roster_source
      FROM assessment_publication_results published JOIN assessment_publications publication ON publication.school_id=published.school_id AND publication.id=published.publication_id
      JOIN assessments assessment ON assessment.school_id=published.school_id AND assessment.id=published.assessment_id
      JOIN assessment_cycles cycle ON cycle.school_id=assessment.school_id AND cycle.id=assessment.cycle_id JOIN academic_terms term ON term.school_id=cycle.school_id AND term.id=cycle.term_id
      JOIN subjects subject ON subject.school_id=assessment.school_id AND subject.id=assessment.subject_id
      LEFT JOIN class_sections section ON section.school_id=assessment.school_id AND section.id=assessment.class_section_id
      LEFT JOIN learning_offerings offering ON offering.school_id=assessment.school_id AND offering.id=assessment.offering_id
      WHERE published.school_id=${schoolId}::uuid AND published.person_id=${personId}::uuid AND(${includeCourse} OR assessment.context_kind='class_term')
      ORDER BY assessment.id,publication.sequence DESC) latest ORDER BY latest.published_at DESC`.execute(db)).rows;
  }

  async ownResults(user: AuthUser, schoolId: string, personId?: string) {
    uuid.parse(schoolId); if (personId) uuid.parse(personId);
    return this.db.transaction().execute(async db => {
      if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this campus before opening your academic record.");
      await this.requireResultActor(db, user, schoolId);
      const actor = await this.identities!.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
      if (!actor.acting || personId && personId !== actor.person_id) throw new ForbiddenException("These results do not belong to your current campus person.");
      const person = await db.selectFrom("school_people").select(["id", "first_name", "last_name"]).where("school_id", "=", schoolId).where("id", "=", actor.person_id).executeTakeFirstOrThrow();
      const student = await db.selectFrom("students").select(["id", "admission_number"]).where("school_id", "=", schoolId).where("person_id", "=", person.id).executeTakeFirst();
      return { learner: { learner_id: person.id, person_id: person.id, student_id: student?.id ?? null, first_name: person.first_name, last_name: person.last_name,
        admission_number: student?.admission_number ?? null }, results: await this.publishedResultsForPerson(db, schoolId, person.id) };
    });
  }

  async createCycle(user: AuthUser, schoolId: string, body: unknown, requireGradingWindow = false) {
    await this.principal(user,schoolId);
    const data=cycleInput.parse(body);
    if (requireGradingWindow && !data.grading_window) throw new BadRequestException("Review a grading window before saving this cycle.");
    if(data.ends_on<data.starts_on) throw new BadRequestException("End date cannot be before start date.");
    try { return await this.db.transaction().execute(async db => {
      await this.principal(user,schoolId,db);
      const term=await db.selectFrom("academic_terms").select(["starts_on","ends_on","calendar_id","academic_year"]).where("id","=",data.term_id)
        .where("school_id","=",schoolId).where("period_kind","=","teaching").forShare().executeTakeFirst();
      if(!term) throw new BadRequestException("Choose a teaching period in this institution.");
      if(data.starts_on<term.starts_on || data.ends_on>term.ends_on) throw new BadRequestException("Assessment cycle dates must be inside the selected term.");
      const window = data.grading_window ? await reviewedGradingWindow(db, schoolId, term, data.grading_window) : null;
      const cycle=await db.insertInto("assessment_cycles").values({school_id:schoolId,term_id:data.term_id,name:data.name,code:data.code,starts_on:data.starts_on,ends_on:data.ends_on,status:"active",result_label:data.result_label,grading_period_id:window?.period_id ?? null,grading_window:window,created_by:user.id,updated_by:user.id}).returningAll().executeTakeFirstOrThrow();
      await this.audit(db,user,schoolId,null,"assessment.cycle.created",null,"active",{cycle_id:cycle.id,...(window ? { grading_window: window } : {})});
      return cycle;
    }); }
    catch(error){ if((error as {code?:string}).code==="23505") throw new ConflictException("This cycle code is already used in the term."); throw error; }
  }

  async updateCycle(user: AuthUser, schoolId: string, cycleId: string, raw: unknown) {
    uuid.parse(cycleId);
    const input = z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("edit"), expected_revision: z.number().int().positive(), command_id: uuid,
        name: z.string().trim().min(2).max(120), code: z.string().trim().min(2).max(32).transform(v => v.toUpperCase()),
        starts_on: date, ends_on: date, result_label: z.string().trim().min(2).max(80) }),
      z.strictObject({ action: z.literal("archive"), expected_revision: z.number().int().positive(), command_id: uuid,
        reason: z.string().trim().min(3).max(500) }),
    ]).parse(raw);
    const { commands, journal } = this;
    if (!commands || !journal) throw new ConflictException("Assessment cycle coordination is unavailable.");
    const hash = createHash("sha256").update(JSON.stringify({ cycleId, input })).digest("hex");
    return this.db.transaction().execute(async db => {
      await this.principal(user, schoolId, db);
      await this.requireResultActor(db, user, schoolId);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`assessment-cycle:${schoolId}:${user.id}:${input.command_id}`},0))`.execute(db);
      const prior = (await sql<{ request_hash: string; result: Record<string,unknown> }>`SELECT request_hash,result FROM day_plan_commands
        WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND command_key=${input.command_id}::uuid`.execute(db)).rows[0];
      if (prior) {
        if (prior.request_hash !== hash) throw new ConflictException("This cycle command belongs to different work.");
        return prior.result;
      }
      const cycle = await db.selectFrom("assessment_cycles").selectAll().where("school_id","=",schoolId)
        .where("id","=",cycleId).forUpdate().executeTakeFirst();
      if (!cycle || cycle.revision !== input.expected_revision || cycle.status === "archived") throw new ConflictException("Refresh the current assessment cycle.");
      const assessments = await db.selectFrom("assessments").select("status").where("school_id","=",schoolId)
        .where("cycle_id","=",cycleId).execute();
      if (input.action === "edit" && assessments.length) throw new ConflictException("Assessments already use this cycle. Create a separate cycle for changes.");
      if (input.action === "archive" && assessments.some(item => !["published","cancelled"].includes(item.status))) {
        throw new ConflictException("Finish or cancel the open assessments before archiving their cycle.");
      }
      if (input.action === "edit") {
        const duplicate = await db.selectFrom("assessment_cycles").select("id").where("school_id","=",schoolId)
          .where("term_id","=",cycle.term_id).where("code","=",input.code).where("id","!=",cycleId).executeTakeFirst();
        if (duplicate) throw new ConflictException("That cycle code is already used in this term.");
        const term = await db.selectFrom("academic_terms").select(["starts_on","ends_on"]).where("school_id","=",schoolId)
          .where("id","=",cycle.term_id).forShare().executeTakeFirstOrThrow();
        if (input.starts_on > input.ends_on || input.starts_on < term.starts_on || input.ends_on > term.ends_on) {
          throw new BadRequestException("Choose dates inside the cycle's teaching period.");
        }
      }
      const now = executionNow().toISOString();
      const target = { kind: "assessment_cycle", domain: "assessments", domain_id: cycleId,
        label: input.action === "edit" ? input.name : cycle.name, lifecycle_state: input.action === "archive" ? "archived" as const : "active" as const,
        source_revision: cycle.revision + 1, metadata: {} };
      const prepared = await commands.prepareDomainCommand(db, { school_id: schoolId, actor_user_id: user.id,
        command_type: `assessment.cycle.${input.action}`, handler_key: "assessments.cycle_update", handler_version: 1,
        source_domain: "assessments", target, current_revision: cycle.revision, expected_revision: input.expected_revision,
        capability: "assessments.view", purpose: "manage_assessment_cycle", requested_at: now,
        correlation_id: input.command_id, causation_id: null, idempotency_key: `assessment-cycle:${user.id}:${input.command_id}`,
        operating_rule_version_ref: null, configuration_refs: [], authority_attestation: { evaluator_domain: "assessments",
          decision: "allowed", reason_codes: ["current_institution_administrator"], authority_source_refs: [{ role: "admin", school_id: schoolId }],
          operating_rule_refs: [], valid_until: null }, safe_context: { request_hash: hash } });
      if (prepared.status !== "ready") throw new ConflictException("The cycle command needs recovery.");
      const updated = await db.updateTable("assessment_cycles").set({
        ...(input.action === "archive" ? { status: "archived" as const } : { name: input.name, code: input.code,
          starts_on: input.starts_on, ends_on: input.ends_on, result_label: input.result_label }),
        revision: cycle.revision + 1, updated_by: user.id, updated_at: now,
      }).where("id","=",cycleId).returningAll().executeTakeFirstOrThrow();
      await this.audit(db,user,schoolId,null,`assessment.cycle.${input.action}`,cycle.status,updated.status,
        { cycle_id: cycleId, revision: updated.revision, ...(input.action === "archive" ? { reason: input.reason } : {}) });
      const eventKey = `assessment-cycle:${cycleId}:${updated.revision}`;
      await this.events.enqueueUserEvent(db,{ schoolId,eventType:"assessment.updated",aggregateType:"assessment_cycle",aggregateId:cycleId,
        audienceUserIds:[user.id],idempotencyKey:eventKey,payload:{refresh:["assessments","workspace"],revision:updated.revision} });
      const event = await db.selectFrom("event_outbox").select("id").where("idempotency_key","=",eventKey).executeTakeFirstOrThrow();
      const lineage = await journal.recordAcceptedEvent(db,{ school_id:schoolId,source_outbox_event_id:event.id,event_type:"assessment.updated",
        subject:target,context:null,actor_user_id:user.id,audience_user_ids:[],occurred_at:now,effective_from:now,effective_until:null,
        source_domain:"assessments",source_record_id:cycleId,source_revision:updated.revision,correlation_id:input.command_id,
        causation_event_id:null,idempotency_key:eventKey,payload:{action:input.action} });
      await commands.completeDomainCommand(db,{school_id:schoolId,command_id:prepared.command_id,terminal_state:"accepted",
        code:"assessment_cycle_updated",explanation:"Updated assessment cycle.",resulting_revision:updated.revision,
        domain_event_id:event.id,metadata:{model_event_id:lineage.event_id},completed_at:now});
      const result = { ...updated, command_id:input.command_id };
      await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result)
        VALUES(${schoolId}::uuid,${user.id}::uuid,${input.command_id}::uuid,${hash},${JSON.stringify(result)}::jsonb)`.execute(db);
      return result;
    });
  }

  private async createOfferingAssessment(user: AuthUser, schoolId: string, data: z.infer<typeof offeringAssessmentInput>) {
    uuid.parse(schoolId);
    return this.db.transaction().execute(async db => {
      if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this campus before planning its assessment.");
      const membership = await db.selectFrom("school_memberships").innerJoin("users", "users.id", "school_memberships.user_id")
        .select("school_memberships.role").where("school_memberships.school_id", "=", schoolId).where("school_memberships.user_id", "=", user.id)
        .where("school_memberships.is_active", "=", true).where("users.is_active", "=", true).where("school_memberships.role", "in", ["admin", "staff"])
        .orderBy(sql`CASE WHEN school_memberships.role='admin' THEN 0 ELSE 1 END`).executeTakeFirst();
      if (!membership) throw new ForbiddenException("Current assessment planning responsibility is required.");
      await this.requireResultActor(db, user, schoolId);
      const actor = await this.identities!.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
      if (!actor.acting) throw new ForbiddenException("Your current campus person is unavailable.");
      const physical = isPhysicalAssessment(data.assessment_kind);
      if (membership.role !== "admin") {
        if (physical) throw new ForbiddenException("Only an institution administrator can plan a physical examination.");
        await schoolPermission(db, user, schoolId, "assessments.mark", true);
        if (data.examiner_user_id !== user.id) throw new ForbiddenException("An instructor-planned course assessment must keep that instructor as examiner.");
        const appointment = (await sql`SELECT appointment.id FROM learning_offering_teaching_assignments appointment JOIN schools school ON school.id=appointment.school_id
          WHERE appointment.school_id=${schoolId}::uuid AND appointment.offering_id=${data.offering_id}::uuid AND appointment.person_id=${actor.person_id}::uuid
            AND appointment.can_publish AND appointment.starts_on<=(${executionNow()}::timestamptz AT TIME ZONE school.timezone)::date
            AND(appointment.ends_on IS NULL OR appointment.ends_on>(${executionNow()}::timestamptz AT TIME ZONE school.timezone)::date) FOR SHARE OF appointment`.execute(db)).rows[0];
        if (!appointment) throw new ForbiddenException("This course is outside your current teaching appointment.");
      }
      const key = data.idempotency_key, id = activityOccurrenceId(schoolId, "offering_assessment_create", user.id, key);
      const hash = createHash("sha256").update(JSON.stringify({ handler: "assessments.offering_create", schoolId, actor: user.id, data })).digest("hex");
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`assessment-create:${schoolId}:${user.id}:${key}`},0))`.execute(db);
      const prior = (await sql<{ request_hash: string; result: Record<string, unknown> }>`SELECT request_hash,result FROM day_plan_commands
        WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND command_key=${key}::uuid`.execute(db)).rows[0];
      if (prior) { if (prior.request_hash !== hash) throw new ConflictException("This request key belongs to different assessment work."); return { ...offeringAssessmentReceipt.parse(prior.result), replayed: true }; }
      if (!physical && (data.space_id || data.invigilator_user_ids.length || data.reviewed_time_zone))
        throw new BadRequestException("A campus space and invigilators can be assigned only to an exam, practical or viva.");
      if (!data.scheduled_at) throw new BadRequestException("Choose the dated assessment before creating it.");
      let venue = data.venue;
      let operatingTimezone:string|null=null;
      if (physical) {
        if (!data.space_id || !data.invigilator_user_ids.length || !data.duration_minutes)
          throw new BadRequestException("Choose a campus space, duration and at least one invigilator.");
        assertFutureExamStart(data.scheduled_at);
        const room = await db.selectFrom("campus_spaces").select("name").where("school_id", "=", schoolId)
          .where("id", "=", data.space_id).where("status", "=", "active").where("is_bookable", "=", true).forShare().executeTakeFirst();
        if (!room) throw new BadRequestException("Choose an active bookable campus space.");
        venue = room.name;
        operatingTimezone=await examVenueClock(db,schoolId,data.space_id,data.reviewed_time_zone,true);
      }
      const offering = await db.selectFrom("learning_offerings").select(["id", "revision"]).where("school_id", "=", schoolId).where("id", "=", data.offering_id).where("state", "=", "active").forShare().executeTakeFirst();
      const binding = await offeringAcademicContext(db, schoolId, data.offering_id);
      const cycle = await db.selectFrom("assessment_cycles").selectAll().where("school_id", "=", schoolId).where("id", "=", data.cycle_id).forShare().executeTakeFirst();
      if (!offering || !binding || !cycle || cycle.status !== "active" || binding.term_id !== cycle.term_id || data.subject_id && data.subject_id !== binding.subject_id)
        throw new BadRequestException("Choose a configured course and its own subject and assessment term.");
      const on = (await sql<{ date: string }>`SELECT (${data.scheduled_at}::timestamptz AT TIME ZONE COALESCE(${operatingTimezone},timezone))::date::text AS date FROM schools WHERE id=${schoolId}::uuid`.execute(db)).rows[0]!.date;
      if (on < cycle.starts_on || on > cycle.ends_on || on < binding.starts_on || on > binding.ends_on) throw new BadRequestException("Keep the assessment date inside its course term and assessment cycle.");
      await this.assessmentReviewers(db, user, schoolId, data);
      let resultPolicy: unknown = null;
      if (data.grading_policy_id) {
        const policy = await db.selectFrom("academic_grading_policies").selectAll().where("school_id", "=", schoolId).where("id", "=", data.grading_policy_id).where("status", "=", "active").forShare().executeTakeFirst();
        if (!policy) throw new BadRequestException("Choose an active campus grading policy.");
        const configuration = gradingPolicyConfigurationSchema.parse(policy.configuration);
        resultPolicy = { policy_id: policy.id, code: policy.code, name: policy.name, version: policy.version, configuration, semantic_fingerprint: policySemanticFingerprint(configuration) };
      }
      if (!this.commands) throw new ConflictException("Assessment command recovery is unavailable.");
      const prepared = await this.commands.prepareDomainCommand(db, { school_id: schoolId, actor_user_id: user.id,
        command_type: "assessment.offering.create", handler_key: "assessments.offering_create", handler_version: 1, source_domain: "assessments",
        target: { kind: "assessment", domain: "assessments", domain_id: id, label: "Course assessment", lifecycle_state: "planned", source_revision: 1, metadata: {} },
        current_revision: 0, expected_revision: 0, capability: membership.role === "admin" ? "assessments.view" : "assessments.mark", purpose: "assessment_offering_create",
        requested_at: executionNow().toISOString(), correlation_id: key, causation_id: null, idempotency_key: `assessment-offering-create:${user.id}:${key}`,
        operating_rule_version_ref: null, configuration_refs: [], authority_attestation: { evaluator_domain: "assessments", decision: "allowed",
          reason_codes: [membership.role === "admin" ? "current_institution_administrator" : "current_offering_instructor_with_mark_permission"],
          authority_source_refs: [{ school_id: schoolId, user_id: user.id, offering_id: offering.id, offering_revision: offering.revision }], operating_rule_refs: [], valid_until: null },
        safe_context: { assessment_id: id, offering_id: offering.id, request_hash: hash } });
      if (prepared.status !== "ready") throw new ConflictException("The retained course assessment needs exact recovery.");
      const created = await db.insertInto("assessments").values({ id, school_id: schoolId, context_kind: "learning_offering", offering_id: offering.id,
        class_section_id: null, subject_id: binding.subject_id, cycle_id: cycle.id, title: data.title, assessment_kind: data.assessment_kind,
        maximum_marks: String(data.maximum_marks), grading_policy_id: data.grading_policy_id, result_policy: resultPolicy,
        weight_percent: data.weight_percent === null ? null : String(data.weight_percent), scheduled_at: new Date(data.scheduled_at), operating_timezone:operatingTimezone, duration_minutes: data.duration_minutes,
        venue, instructions: data.instructions, evidence_requirement: data.evidence_requirement, pilot_single_reviewer: data.pilot_single_reviewer === true, created_by: user.id, updated_by: user.id }).returningAll().executeTakeFirstOrThrow();
      await this.assignAssessmentReviewers(db, schoolId, id, user.id, data.examiner_user_id, data.moderator_user_id);
      await this.audit(db, user, schoolId, id, "assessment.created", null, "draft", {
        context_kind: "learning_offering", offering_id: offering.id, review_policy: data.pilot_single_reviewer ? "pilot_single_reviewer" : "independent",
      });
      let sittingReceipt: z.infer<typeof offeringSittingReceipt> | undefined;
      if (physical) {
        if (!this.examOperations) throw new ConflictException("Physical examination operations are unavailable.");
        const sitting = await this.examOperations.createForAssessment(db, user, created, {
          space_id: data.space_id!, invigilator_user_ids: data.invigilator_user_ids,reviewed_time_zone:data.reviewed_time_zone,
        });
        sittingReceipt = { id: sitting.id, assessment_id: id, school_id: schoolId, space_id: sitting.space_id,
          revision: sitting.revision, starts_at: new Date(sitting.starts_at).toISOString() };
      }
      const event = await this.emitUpdated(db, created, "created");
      const receipt = { ...data, venue, ...(sittingReceipt ? { sitting: sittingReceipt } : {}), id, revision: created.revision, command_id: key, action: "assessment.create" as const, status: "draft" as const, school_id: schoolId,
        context_kind: "learning_offering" as const, class_section_id: null, offering_id: offering.id, subject_id: binding.subject_id, cycle_id: cycle.id };
      await this.commands.completeDomainCommand(db, { school_id: schoolId, command_id: prepared.command_id, terminal_state: "accepted", code: "assessment_offering_created",
        explanation: physical ? "The course examination draft and invigilation offers were created. Scheduling freezes the dated candidate roster."
          : "The course assessment was created. Opening marking freezes the dated roster.", resulting_revision: created.revision,
        domain_event_id: event, metadata: { assessment_id: id, revision: created.revision, offering_id: offering.id, request_hash: hash }, completed_at: executionNow().toISOString() });
      await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${schoolId}::uuid,${user.id}::uuid,${key}::uuid,${hash},${JSON.stringify(receipt)}::jsonb)`.execute(db);
      return { ...receipt, replayed: false };
    });
  }

  async classTestDay(user:AuthUser,schoolId:string,query:unknown){
    const input=z.object({class_section_id:uuid,subject_id:uuid,cycle_id:uuid,date}).strict().parse(query);
    const membership=await this.db.selectFrom("school_memberships").select("role").where("school_id","=",schoolId)
      .where("user_id","=",user.id).where("is_active","=",true).where("role","in",["admin","staff"])
      .orderBy(sql`CASE WHEN role='admin' THEN 0 ELSE 1 END`).executeTakeFirst();
    if(!membership)throw new ForbiddenException("Active school staff access is required.");
    if(membership.role==="staff"){
      const allowed=(await sql<{allowed:boolean}>`SELECT EXISTS (SELECT 1 FROM (${classTestTeachingPairs(schoolId,user.id)}) pair
        WHERE pair.class_section_id=${input.class_section_id}::uuid AND pair.subject_id=${input.subject_id}::uuid) AS allowed`.execute(this.db)).rows[0]?.allowed;
      if(!allowed)throw new ForbiddenException("This class test is outside your assigned class or subject.");
    }
    const cycle=await this.db.selectFrom("assessment_cycles").select(["term_id","starts_on","ends_on"])
      .where("school_id","=",schoolId).where("id","=",input.cycle_id).executeTakeFirst();
    if(!cycle||input.date<cycle.starts_on||input.date>cycle.ends_on)throw new BadRequestException("Choose a date inside the selected assessment cycle.");
    await requireClassTeachingPeriod(this.db,schoolId,input.class_section_id,cycle.term_id);
    const subject=await this.db.selectFrom("subjects").select("id").where("school_id","=",schoolId).where("id","=",input.subject_id).executeTakeFirst();
    if(!subject)throw new BadRequestException("Choose a subject in this institution.");
    return {...await classTestDayContext(this.db,{school_id:schoolId,class_section_id:input.class_section_id,subject_id:input.subject_id,term_id:cycle.term_id},input.date),cycle_id:input.cycle_id};
  }

  async createAssessment(user: AuthUser, schoolId: string, body: unknown) {
    const data=assessmentInput.parse(body);
    if (data.context_kind === "learning_offering") return this.createOfferingAssessment(user, schoolId, data);
    const physicalAssessment=isPhysicalAssessment(data.assessment_kind);
    const requestsPhysicalSitting=data.space_id!==null||data.invigilator_user_ids.length>0||(data.reviewed_time_zone!==undefined&&data.assessment_kind!=="class_test");
    return this.db.transaction().execute(async(db)=>{
      if(data.assessment_kind==="class_test")await lockSchedule(db,schoolId);
      const membership=await db.selectFrom("school_memberships").select("role").where("school_id","=",schoolId).where("user_id","=",user.id).where("is_active","=",true).where("role","in",["admin","staff"])
        .orderBy(sql`CASE WHEN role='admin' THEN 0 ELSE 1 END`).executeTakeFirst();
      if(!membership) throw new ForbiddenException("Active school staff access is required.");
      await this.assessmentReviewers(db, user, schoolId, data);
      const staffPlan=membership.role==="staff";
      if(staffPlan){
        if(data.assessment_kind!=="class_test") throw new ForbiddenException("Teachers may plan class tests only.");
        if(data.examiner_user_id!==user.id) throw new ForbiddenException("A teacher-planned class test must keep the teacher as examiner.");
        if(!data.scheduled_at) throw new BadRequestException("Choose the class test date and time.");
        const allowed = (await sql<{ allowed: boolean }>`SELECT EXISTS (
          SELECT 1 FROM (
            ${classTestTeachingPairs(schoolId, user.id)}
            INTERSECT
            ${classTestTeachingPairs(schoolId, user.id, data.scheduled_at)}
          ) eligible
          WHERE eligible.class_section_id=${data.class_section_id}::uuid AND eligible.subject_id=${data.subject_id}::uuid
        ) AS allowed`.execute(db)).rows[0]?.allowed;
        if(!allowed) throw new ForbiddenException("This class test is outside your assigned class, subject or dates.");
        const reviewer=await db.selectFrom("school_memberships").select("id").where("school_id","=",schoolId).where("user_id","=",data.moderator_user_id!).where("role","=","admin").where("is_active","=",true).executeTakeFirst();
        if(!reviewer) throw new BadRequestException("Choose an active school administrator as the independent reviewer.");
      }
      if(requestsPhysicalSitting&&!physicalAssessment) throw new BadRequestException("A campus space and invigilators can be assigned only to an exam, practical or viva.");
      if(physicalAssessment&&(!data.space_id||!data.invigilator_user_ids.length)) throw new BadRequestException("A physical exam, practical or viva needs a campus space and at least one invigilator.");
      if(physicalAssessment&&data.scheduled_at&&new Date(data.scheduled_at).getTime()<=executionNow().getTime()) throw new BadRequestException("Choose a future examination time before creating the sitting.");
      const cycle=await db.selectFrom("assessment_cycles").selectAll().where("id","=",data.cycle_id).where("school_id","=",schoolId).forShare().executeTakeFirst();
      if(!cycle || cycle.status !== "active") throw new BadRequestException("Choose an active assessment cycle in this institution.");
      const subject=await db.selectFrom("subjects").select("id").where("id","=",data.subject_id).where("school_id","=",schoolId).executeTakeFirst();
      if(!subject) throw new BadRequestException("Choose a subject in this institution.");
      await requireClassTeachingPeriod(db, schoolId, data.class_section_id, cycle.term_id);
      let resultPolicy: unknown = null;
      if (data.grading_policy_id) {
        const policy = await db.selectFrom("academic_grading_policies").selectAll()
          .where("id", "=", data.grading_policy_id).where("school_id", "=", schoolId).where("status", "=", "active").forShare().executeTakeFirst();
        if (!policy) throw new BadRequestException("Choose an active grading policy in this institution.");
        const configuration = gradingPolicyConfigurationSchema.parse(policy.configuration);
        resultPolicy = { policy_id: policy.id, code: policy.code, name: policy.name, version: policy.version, configuration, semantic_fingerprint: policySemanticFingerprint(configuration) };
      }
      const classClock=data.assessment_kind==="class_test"&&data.scheduled_at
        ? await classTestDraftClock(db,{school_id:schoolId,class_section_id:data.class_section_id,subject_id:data.subject_id,term_id:cycle.term_id,scheduled_at:data.scheduled_at,duration_minutes:data.duration_minutes},data.reviewed_time_zone) : null;
      if(classClock&&(classClock.day<cycle.starts_on||classClock.day>cycle.ends_on))throw new BadRequestException("Choose a date inside the selected assessment cycle.");
      const operatingTimezone=requestsPhysicalSitting?await examVenueClock(db,schoolId,data.space_id!,data.reviewed_time_zone,true):classClock?.timezone??null;
      const assessment=await db.insertInto("assessments").values({school_id:schoolId,cycle_id:data.cycle_id,class_section_id:data.class_section_id,subject_id:data.subject_id,title:data.title,assessment_kind:data.assessment_kind,maximum_marks:String(data.maximum_marks),grading_policy_id:data.grading_policy_id,result_policy:resultPolicy,weight_percent:data.weight_percent===null?null:String(data.weight_percent),scheduled_at:data.scheduled_at?new Date(data.scheduled_at):null,operating_timezone:operatingTimezone,duration_minutes:data.duration_minutes,venue:data.venue,instructions:data.instructions,evidence_requirement:data.evidence_requirement,pilot_single_reviewer:data.pilot_single_reviewer === true,created_by:user.id,updated_by:user.id}).returningAll().executeTakeFirstOrThrow();
      await this.assignAssessmentReviewers(db, schoolId, assessment.id, user.id, data.examiner_user_id, data.moderator_user_id);
      await this.audit(db,user,schoolId,assessment.id,"assessment.created",null,"draft",{
        examiner_user_id:data.examiner_user_id, moderator_user_id:data.moderator_user_id, grading_policy_id:data.grading_policy_id,
        review_policy: data.pilot_single_reviewer ? "pilot_single_reviewer" : "independent",
      });
      if(requestsPhysicalSitting){
        if(!this.examOperations) throw new BadRequestException("Examination operations are temporarily unavailable.");
        const sitting=await this.examOperations.createForAssessment(db,user,assessment,{space_id:data.space_id!,invigilator_user_ids:data.invigilator_user_ids,reviewed_time_zone:data.reviewed_time_zone});
        return {...assessment,sitting};
      }
      return assessment;
    });
  }

  async action(user: AuthUser, schoolId: string, assessmentId: string, action: string, body: unknown) {
    uuid.parse(assessmentId); const data=actionInput.parse(body);
    if(!["schedule","open-marking","submit","approve","return","publish","cancel","assign-moderator","revise-draft-time","revise-draft-details","revise-scheduled-time"].includes(action)) throw new NotFoundException();
    if (action !== "open-marking" && data.late_marking_reason) throw new BadRequestException("Use the marking action for a late opening reason.");
    if (action !== "assign-moderator" && data.moderator_user_id) throw new BadRequestException("Choose the separate moderator assignment action.");
    if (["revise-draft-time","revise-scheduled-time"].includes(action) ? !data.scheduled_at || !data.duration_minutes : data.scheduled_at !== undefined || data.duration_minutes !== undefined || data.reviewed_time_zone !== undefined) {
      throw new BadRequestException("Use the draft time action to provide the start time and duration.");
    }
    if ((action === "revise-draft-details") !== Boolean(data.draft_details)) throw new BadRequestException("Use the exact draft detail action.");
    const key=data.idempotency_key??activityOccurrenceId(schoolId,'assessment_action',`${user.id}:${assessmentId}:${action}`,String(data.expected_revision));
    const requestHash=createHash('sha256').update(JSON.stringify({assessmentId,action,...data,idempotency_key:key})).digest('hex');
    const refused:{error:HttpException|null}={error:null};
    const result=await this.db.transaction().execute(async(db)=>{
      if(action==='schedule'||action==='cancel'||action==='open-marking'||action==='revise-draft-time'||action==='revise-scheduled-time')await lockSchedule(db,schoolId);
      const current=await db.selectFrom("assessments").selectAll().where("id","=",assessmentId).where("school_id","=",schoolId).forUpdate().executeTakeFirst();
      if(!current) throw new NotFoundException("Assessment not found.");
      const adminActions=["schedule","open-marking","publish","cancel","assign-moderator","revise-draft-time","revise-draft-details","revise-scheduled-time"];
      if(adminActions.includes(action)) await this.principal(user,schoolId,db);
      if(action==="submit") { await schoolPermission(db,user,schoolId,"assessments.mark",true); await this.assigned(user,schoolId,assessmentId,"examiner",db); }
      if(action==="submit") {
        const moderator=await db.selectFrom("assessment_staff_assignments").select("user_id").where("school_id","=",schoolId)
          .where("assessment_id","=",assessmentId).where("role","=","moderator").forShare().executeTakeFirst();
        if(moderator?.user_id===user.id)throw new ForbiddenException("The assigned moderator cannot submit their own result register for moderation.");
      }
      const reviewing = action === "approve" || action === "return";
      if (reviewing) {
        await schoolPermission(db,user,schoolId,"assessments.moderate",true);
        const assignments=await db.selectFrom("assessment_staff_assignments").select(["user_id","role"]).where("school_id","=",schoolId)
          .where("assessment_id","=",assessmentId).forShare().execute();
        const examiner = assignments.find(item=>item.role==="examiner")?.user_id;
        const moderator = assignments.find(item=>item.role==="moderator")?.user_id;
        if (current.pilot_single_reviewer) {
          await this.principal(user,schoolId,db);
          if (examiner !== user.id || moderator) {
            throw new ForbiddenException("Only this pilot’s assigned examiner can review their submitted register.");
          }
        } else {
          await this.assigned(user,schoolId,assessmentId,"moderator",db);
          if(examiner===user.id||current.submitted_by===user.id) throw new ForbiddenException("The examiner cannot moderate their own result register, including as an administrator.");
          if(moderator!==user.id) throw new ForbiddenException("Only the assigned independent moderator can approve or return this result register.");
        }
      }
      const sittingLifecycle=isPhysicalAssessment(current.assessment_kind)&&["schedule","cancel"].includes(action);
      const resultsLifecycle=(!sittingLifecycle&&current.context_kind==="learning_offering")||["submit","approve","return","publish","assign-moderator","revise-draft-details","revise-scheduled-time"].includes(action);
      // A retained result is historical. Recheck acting identity before replay.
      if(resultsLifecycle||current.context_kind==="learning_offering")await this.requireResultActor(db,user,schoolId);
      const durable=resultsLifecycle||sittingLifecycle;
      if(durable){
        const prior=(await sql<{request_hash:string;result:Record<string,unknown>}>`SELECT request_hash,result FROM day_plan_commands
          WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND command_key=${key}::uuid`.execute(db)).rows[0];
        if(prior){
          if(prior.request_hash!==requestHash)throw new ConflictException('This request key was already used for a different assessment action.');
          if('assessment_command_refusal' in prior.result){
            const failure=prior.result.assessment_command_refusal as {response:string|Record<string,unknown>;status_code:number};
            refused.error=new HttpException(failure.response,failure.status_code);return undefined;
          }
          return prior.result;
        }
      }
      if(current.revision!==data.expected_revision) throw new ConflictException("This assessment changed. Refresh before continuing.");
      const resultCommand=resultsLifecycle?await this.prepareResultsCommand(db,user,current,action,key,requestHash,
        action==="submit"?"assessments.mark":["approve","return"].includes(action)?"assessments.moderate":"assessments.view"):null;
      if(resultCommand)await sql`SAVEPOINT assessment_result_effects`.execute(db);
      try {
      const allowed:Record<string,string[]>={"revise-draft-time":["draft"],"revise-draft-details":["draft"],"revise-scheduled-time":["scheduled"],schedule:["draft"],"open-marking":["scheduled"],submit:["marking"],approve:["submitted"],return:["submitted"],publish:["moderated"],cancel:["draft","scheduled","marking"],"assign-moderator":["draft","scheduled","marking","submitted"]};
      if(!allowed[action]!.includes(current.status)) throw new ConflictException(`This action is not available while the assessment is ${current.status}.`);
      const needsCurrentClass = action === "schedule" || action === "revise-draft-time" || action === "revise-scheduled-time" ||
        action === "open-marking" && !isPhysicalAssessment(current.assessment_kind);
      if (needsCurrentClass && current.class_section_id) {
        const cycle = await db.selectFrom("assessment_cycles").select("term_id")
          .where("school_id", "=", schoolId).where("id", "=", current.cycle_id).executeTakeFirstOrThrow();
        await requireClassTeachingPeriod(db, schoolId, current.class_section_id, cycle.term_id);
      }
      if (reviewing && current.pilot_single_reviewer) {
        if (current.submitted_by !== user.id) throw new ForbiddenException("Only the pilot examiner who submitted this register can review it.");
        if (!await this.soleStaff(db,schoolId,user.id)) {
          throw new ConflictException("Another staff member now has app access. Assign an independent moderator before reviewing.");
        }
      }
      if (action === "assign-moderator") {
        if (!current.pilot_single_reviewer || !data.moderator_user_id || data.note.length < 3) {
          throw new BadRequestException("Choose an independent moderator for this pilot and add an assignment note.");
        }
        const examiner = await db.selectFrom("assessment_staff_assignments").select("user_id")
          .where("assessment_id", "=", assessmentId).where("role", "=", "examiner").forShare().executeTakeFirstOrThrow();
        if (data.moderator_user_id === examiner.user_id || data.moderator_user_id === current.submitted_by) {
          throw new BadRequestException("Choose a moderator who did not examine or submit these results.");
        }
        await assertActiveSchoolStaffMember(db,data.moderator_user_id,schoolId,"exam_in_charge");
        await db.insertInto("assessment_staff_assignments").values({
          school_id:schoolId, assessment_id:assessmentId, user_id:data.moderator_user_id, role:"moderator", assigned_by:user.id,
        }).execute();
      }
      let acceptedClassClock:string|null=null;
      let newResultPolicy: unknown;
      if (action === "revise-draft-details") {
        const details = data.draft_details!;
        if (await db.selectFrom("assessment_results").select("id").where("assessment_id","=",assessmentId).executeTakeFirst()) {
          throw new ConflictException("A result register already exists. Its grading policy and maximum marks are fixed.");
        }
        if (details.grading_policy_id) {
          const policy = await db.selectFrom("academic_grading_policies").selectAll().where("school_id","=",schoolId)
            .where("id","=",details.grading_policy_id).where("status","=","active").forShare().executeTakeFirst();
          if (!policy) throw new BadRequestException("Choose an active grading policy in this institution.");
          const configuration = gradingPolicyConfigurationSchema.parse(policy.configuration);
          newResultPolicy = { policy_id:policy.id,code:policy.code,name:policy.name,version:policy.version,configuration,
            semantic_fingerprint:policySemanticFingerprint(configuration) };
        } else newResultPolicy = null;
      }
      if (action === "revise-draft-time" || action === "revise-scheduled-time") {
        if (action === "revise-scheduled-time" && (data.note.length < 3 || !current.scheduled_at ||
            new Date(current.scheduled_at).getTime() <= executionNow().getTime() || new Date(data.scheduled_at!).getTime() <= executionNow().getTime())) {
          throw new ConflictException("A future scheduled assessment and a rescheduling reason are required.");
        }
        if (isPhysicalAssessment(current.assessment_kind)) throw new BadRequestException("Use the examination arrangements to change this sitting.");
        if(current.assessment_kind==="class_test"&&current.class_section_id){
          const context=await this.validateClassTestSchedule(db,{...current,class_section_id:current.class_section_id,
            scheduled_at:data.scheduled_at!,duration_minutes:data.duration_minutes!,operating_timezone:data.reviewed_time_zone??null},current.id);
          acceptedClassClock=context.timezone;
        } else {
          if(data.reviewed_time_zone)throw new BadRequestException("Review the class test time zone only for a class test.");
          const cycle = await db.selectFrom("assessment_cycles").select(["starts_on","ends_on","term_id"])
            .where("school_id","=",schoolId).where("id","=",current.cycle_id).executeTakeFirstOrThrow();
          const date = (await sql<{ day: string }>`SELECT (${data.scheduled_at}::timestamptz AT TIME ZONE timezone)::date::text AS day
            FROM schools WHERE id=${schoolId}::uuid`.execute(db)).rows[0]!.day;
          if (date < cycle.starts_on || date > cycle.ends_on) throw new BadRequestException("Choose a date inside this assessment cycle.");
          if (current.context_kind === "learning_offering") {
            const binding = current.offering_id && await offeringAcademicContext(db,schoolId,current.offering_id);
            if (!binding || binding.term_id !== cycle.term_id || binding.subject_id !== current.subject_id || date < binding.starts_on || date > binding.ends_on) {
              throw new BadRequestException("Keep the assessment date inside its course term and assessment cycle.");
            }
          }
        }
      }
      let next=current.status as string;
      if(action==="schedule"){
        if(!current.scheduled_at) throw new BadRequestException("Add the assessment date before scheduling.");
        if(current.assessment_kind==="class_test" && current.class_section_id) {
          const context=await this.validateClassTestSchedule(db,{ ...current, class_section_id: current.class_section_id },current.id);
          acceptedClassClock=context.timezone;
        }
        if(isPhysicalAssessment(current.assessment_kind)){
          if(!this.examOperations) throw new ConflictException("Physical examination operations are unavailable.");
          const scheduled=await this.examOperations.prepareForSchedule(db,user,current,{key,correlation_id:randomUUID()});
          if(scheduled.refused){
            refused.error=scheduled.refused;
            await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${schoolId}::uuid,${user.id}::uuid,
              ${key}::uuid,${requestHash},${JSON.stringify({assessment_command_refusal:{response:scheduled.refused.getResponse(),status_code:scheduled.refused.getStatus()}})}::jsonb)`.execute(db);
            return undefined;
          }
        }
        next="scheduled";
      }
      let markingWindow: AcademicGradingWindow | null = null;
      if(action==="open-marking"){
        const cycle=await db.selectFrom("assessment_cycles").select(["term_id","grading_window"])
          .where("school_id","=",schoolId).where("id","=",current.cycle_id).executeTakeFirstOrThrow();
        markingWindow = cycle.grading_window;
        const state = markingWindow ? gradingWindowState(markingWindow) : null;
        if (state === "upcoming") {
          throw new ConflictException(`Marking opens on ${markingWindow!.starts_on} in ${markingWindow!.time_zone}.`);
        }
        if (state === "past" && !data.late_marking_reason) {
          throw new BadRequestException("The marking window ended. Add a reason to open this register late.");
        }
        if (data.late_marking_reason && state !== "past") {
          throw new ConflictException("The marking window has not ended. Refresh before continuing.");
        }
        if(isPhysicalAssessment(current.assessment_kind)){
          if(!this.examOperations) throw new ConflictException("Physical examination operations are unavailable.");
          await this.examOperations.assertCompletedBeforeMarking(db,current.id);
        }
        if(isPhysicalAssessment(current.assessment_kind)){
          await this.examOperations!.openFrozenResults(db,schoolId,assessmentId);
        }else{
          const assessmentZone=await readAssessmentOperatingZone(db,schoolId,assessmentId);
          const context=(await sql<{ as_of:string }>`SELECT (${current.scheduled_at}::timestamptz AT TIME ZONE ${assessmentZone})::date::text AS as_of`.execute(db)).rows[0];
          if(!context?.as_of) throw new ConflictException("This assessment has no recorded date. Add its date before opening marking.");
          if (current.context_kind === "learning_offering" && current.offering_id) {
            const roster = await datedOfferingRoster(db,schoolId,current.offering_id,cycle.term_id,context.as_of);
            if (roster.length) await db.insertInto("assessment_results").values(roster.map(learner => ({ school_id: schoolId, assessment_id: assessmentId,
              learner_id: learner.learner_id, person_id: learner.person_id, student_id: null, academic_roster_source: sql`${JSON.stringify(learner.academic_roster_source)}::jsonb` })))
              .onConflict(conflict => conflict.columns(["assessment_id","learner_id"]).doNothing()).execute();
          } else {
            if (!current.class_section_id) throw new ConflictException("The assessment's academic class context is unavailable.");
            const roster=await datedAcademicRoster(db,schoolId,current.class_section_id,cycle.term_id,context.as_of);
            if(roster.length) await db.insertInto("assessment_results").values(roster.map(learner=>({school_id:schoolId,assessment_id:assessmentId,
              student_id:learner.student_id,academic_roster_source:sql`${JSON.stringify(learner.academic_roster_source)}::jsonb`})))
              .onConflict(conflict=>conflict.columns(["assessment_id","student_id"]).doNothing()).execute();
          }
        }
        const count=(await sql<{count:number}>`SELECT count(*)::int AS count FROM assessment_results WHERE assessment_id=${assessmentId}::uuid`.execute(db)).rows[0]!.count;
        if(!count) throw new BadRequestException("No learners belong to this assessment's dated roster."); next="marking";
      }
      if(action==="submit"){
        const incomplete=(await sql<{count:number}>`SELECT count(*)::int AS count FROM assessment_results WHERE assessment_id=${assessmentId}::uuid AND outcome='unrecorded'`.execute(db)).rows[0]!.count;
        if(incomplete) throw new BadRequestException(`${incomplete} learner results are still unrecorded.`);
        if(current.evidence_requirement==="required") await this.requireAvailableEvidence(db,user,schoolId,assessmentId);
        next="submitted";
      }
      if(action==="approve"){ if(data.note.length<3) throw new BadRequestException("Add a moderation note."); next="moderated"; }
      if(action==="return"){ if(data.note.length<3) throw new BadRequestException("Explain what the examiner must correct."); next="marking"; }
      if(action==="cancel"){ if(data.note.length<3) throw new BadRequestException("Add a cancellation reason."); next="cancelled"; }
      if(action==="publish"){
        if(data.note.length<3) throw new BadRequestException("Add a publication note.");
        const previousPublication=await db.selectFrom("assessment_publications").select("academic_context").where("assessment_id","=",assessmentId).orderBy("sequence","desc").executeTakeFirst();
        const term=await db.selectFrom("assessment_cycles").select("term_id").where("school_id","=",schoolId).where("id","=",current.cycle_id).executeTakeFirstOrThrow();
        const assessmentZone=await readAssessmentOperatingZone(db,schoolId,assessmentId);
        const assessmentOn=(await sql<{ as_of:string }>`SELECT (${current.scheduled_at}::timestamptz AT TIME ZONE ${assessmentZone})::date::text AS as_of`.execute(db)).rows[0]?.as_of;
        const academicContext=retainedAcademicContext(previousPublication?.academic_context)
          ?? (current.offering_id ? await captureOfferingAcademicContext(db,schoolId,current.offering_id,assessmentOn)
            : { ...await captureAcademicContext(db,schoolId,current.class_section_id!,term.term_id),...(assessmentOn?{assessment_on:assessmentOn}:{}) });
        const publication=(await sql<{id:string;sequence:number}>`INSERT INTO assessment_publications(school_id,assessment_id,sequence,source_revision,reason,published_by,result_policy,academic_context)
          SELECT ${schoolId}::uuid,${assessmentId}::uuid,COALESCE(max(sequence),0)+1,${current.revision},${data.note},${user.id}::uuid,
            ${JSON.stringify(current.result_policy ?? null)}::jsonb,${JSON.stringify(academicContext)}::jsonb
          FROM assessment_publications WHERE assessment_id=${assessmentId}::uuid RETURNING id,sequence`.execute(db)).rows[0]!;
        const resultRows = await db.selectFrom("assessment_results").selectAll().where("school_id", "=", schoolId).where("assessment_id", "=", assessmentId).execute();
        const publishedRows = resultRows.map(row => {
          if (row.outcome === "unrecorded") throw new ConflictException("Record every result before publication.");
          const evaluated = assessmentGrading(current.result_policy, row.outcome === "scored" && row.marks !== null ? Number(row.marks) : null, Number(current.maximum_marks));
          return { school_id: schoolId, publication_id: publication.id, assessment_id: assessmentId, student_id: row.student_id, learner_id: row.learner_id, person_id: row.person_id,
            source_result_id: row.id, source_result_revision: row.revision, outcome: row.outcome, marks: row.marks,academic_roster_source:row.academic_roster_source,
            grade: evaluated ? evaluated.result?.grade ?? "" : row.grade, feedback: row.feedback,
            percentage: evaluated?.result ? String(evaluated.result.percentage) : null,
            grade_points: evaluated?.result?.grade_points != null ? String(evaluated.result.grade_points) : null };
        });
        if (publishedRows.length) await db.insertInto("assessment_publication_results").values(publishedRows).execute();
        const recipients=await sql<{user_id:string;student_id:string;scope:"dependent"|"self"}>`
          SELECT DISTINCT audience.user_id,audience.student_id,audience.scope FROM (
            SELECT student.user_id,student.id AS student_id,'self'::text AS scope
            FROM assessment_results result JOIN students student ON student.id=result.student_id
            WHERE result.assessment_id=${assessmentId}::uuid AND student.user_id IS NOT NULL
            UNION ALL
            SELECT parent.user_id,result.student_id,'dependent'::text AS scope
            FROM assessment_results result
            JOIN guardian_relationships relationship ON relationship.student_id=result.student_id AND relationship.school_id=${schoolId}::uuid
            JOIN parents parent ON parent.id=relationship.guardian_id
            WHERE result.assessment_id=${assessmentId}::uuid AND parent.user_id IS NOT NULL
          ) audience
          JOIN users account ON account.id=audience.user_id AND account.is_active
          JOIN school_memberships membership ON membership.user_id=audience.user_id
            AND membership.school_id=${schoolId}::uuid AND membership.is_active
            AND membership.role=CASE audience.scope WHEN 'dependent' THEN 'guardian' ELSE 'student' END
        `.execute(db);
        for(const recipient of recipients.rows) await db.insertInto("notifications").values({
          recipient_id:recipient.user_id,
          kind:"general",
          title:"A result has been published",
          body:current.title,
          link: assessmentResultsHref(
            recipient.scope,
            recipient.student_id,
            [["assessment_id", assessmentId], ["publication_id", publication.id]],
          ),
          metadata:{assessment_id:assessmentId,publication_id:publication.id,student_id:recipient.student_id},
          dedupe_key:`assessment:${assessmentId}:publication:${publication.sequence}:${recipient.user_id}:${recipient.student_id}`,
          ...(recipient.scope === "dependent" ? {
            attention_eligible:true,
            attention_school_id:schoolId,
            attention_student_id:recipient.student_id,
            attention_class_section_id:current.class_section_id,
            attention_portal:"parent" as const,
            attention_module:"results" as const,
            attention_source_kind:"assessment_publication" as const,
            attention_source_id:publication.id,
            attention_source_revision:publication.sequence,
            attention_topic_key:`assessment:${assessmentId}:student:${recipient.student_id}`,
          } : {}),
        }).onConflict((conflict)=>conflict.doNothing()).execute();
        if (current.context_kind === "learning_offering") {
          const expected = new Set(resultRows.map(row => row.person_id));
          const endpoints = await this.identities!.listActingPeople(db, { school_id: schoolId, at: executionNow().toISOString() });
          const legacy = (await sql<{person_id:string;student_id:string;user_id:string}>`SELECT student.person_id,student.id AS student_id,student.user_id FROM students student
            JOIN school_memberships membership ON membership.school_id=student.school_id AND membership.user_id=student.user_id AND membership.role='student' AND membership.is_active
            WHERE student.school_id=${schoolId}::uuid AND student.person_id=ANY(${[...expected]}::uuid[])`.execute(db)).rows;
          for (const recipient of endpoints.filter(endpoint => expected.has(endpoint.person_id))) {
            const student = legacy.find(row => row.person_id===recipient.person_id && row.user_id===recipient.user_id);
            const selector = student ? {scope:"self",student_id:student.student_id} : {scope:"mine",person_id:recipient.person_id};
            await db.insertInto("notifications").values({
            recipient_id: recipient.user_id, kind: "general", title: "A result has been published", body: current.title,
            link: `/areas/assessments/results?${new URLSearchParams({ ...selector, assessment_id: assessmentId, publication_id: publication.id }).toString()}`,
            metadata: { assessment_id: assessmentId, publication_id: publication.id, person_id: recipient.person_id },
            dedupe_key: `assessment:${assessmentId}:publication:${publication.sequence}:${recipient.user_id}:person:${recipient.person_id}`,
          }).onConflict(conflict => conflict.doNothing()).execute();
          }
        }
        next="published";
      }
      const update:any={status:next,revision:current.revision+1,updated_by:user.id,updated_at:executionNow()};
      if(acceptedClassClock)update.operating_timezone=acceptedClassClock;
      if(action==="assign-moderator") update.pilot_single_reviewer=false;
      if(["revise-draft-time","revise-scheduled-time"].includes(action)) { update.scheduled_at=data.scheduled_at; update.duration_minutes=data.duration_minutes; }
      if(action==="revise-draft-details"){ update.title=data.draft_details!.title; update.maximum_marks=String(data.draft_details!.maximum_marks);
        update.grading_policy_id=data.draft_details!.grading_policy_id; update.result_policy=newResultPolicy; update.instructions=data.draft_details!.instructions; }
      if(action==="submit"){update.submitted_by=user.id;update.submitted_at=executionNow();}
      if(action==="approve"){update.moderated_by=user.id;update.moderated_at=executionNow();update.moderation_note=data.note;}
      if(action==="return"){update.submitted_by=null;update.submitted_at=null;update.moderated_by=null;update.moderated_at=null;update.moderation_note=data.note;}
      if(action==="cancel"){update.cancelled_by=user.id;update.cancelled_at=executionNow();update.cancellation_reason=data.note;}
      if(action==="cancel"&&isPhysicalAssessment(current.assessment_kind)){
        if(!this.examOperations) throw new ConflictException("Physical examination operations are unavailable.");
        await this.examOperations.cancelForAssessment(db,user,schoolId,assessmentId,data.note,{key,correlation_id:randomUUID()});
      }
      const updated=await db.updateTable("assessments").set(update).where("id","=",assessmentId).returningAll().executeTakeFirstOrThrow();
      await this.audit(db,user,schoolId,assessmentId,`assessment.${action}`,current.status,next,{
        note:data.note,
        ...(acceptedClassClock ? { operating_timezone:acceptedClassClock, previous_operating_timezone:current.operating_timezone } : {}),
        ...(markingWindow ? { grading_window: markingWindow, ...(data.late_marking_reason ? { late_marking_reason: data.late_marking_reason } : {}) } : {}),
        ...(["revise-draft-time","revise-scheduled-time"].includes(action) ? { previous_start:current.scheduled_at, previous_duration:current.duration_minutes,
          scheduled_at:data.scheduled_at, duration_minutes:data.duration_minutes } : {}),
        ...(action==="revise-draft-details" ? { previous_title:current.title,previous_maximum_marks:current.maximum_marks,
          previous_grading_policy_id:current.grading_policy_id,grading_policy_id:data.draft_details!.grading_policy_id } : {}),
        ...(reviewing && current.pilot_single_reviewer ? { review_policy:"pilot_single_reviewer" } : {}),
        ...(action==="assign-moderator" ? { previous_review_policy:"pilot_single_reviewer", moderator_user_id:data.moderator_user_id } : {}),
      });
      const eventId=await this.emitUpdated(db,updated,action,["schedule","cancel","publish","revise-scheduled-time"].includes(action));
      if(resultCommand){
        await this.completeResultsCommand(db,schoolId,resultCommand,action,updated.revision,eventId);
        await sql`RELEASE SAVEPOINT assessment_result_effects`.execute(db);
      }
      const receipt = action === "assign-moderator" ? { ...updated, moderator_user_id: data.moderator_user_id } : updated;
      if(durable)await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${schoolId}::uuid,${user.id}::uuid,
        ${key}::uuid,${requestHash},${JSON.stringify(receipt)}::jsonb)`.execute(db);
      return receipt;
      } catch(error) {
        if(!resultCommand||!(error instanceof HttpException)||![400,403,409,422].includes(error.getStatus()))throw error;
        await sql`ROLLBACK TO SAVEPOINT assessment_result_effects`.execute(db);
        await this.completeResultsCommand(db,schoolId,resultCommand,action,null,null,error);
        await sql`RELEASE SAVEPOINT assessment_result_effects`.execute(db);
        await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${schoolId}::uuid,${user.id}::uuid,
          ${key}::uuid,${requestHash},${JSON.stringify({assessment_command_refusal:{response:error.getResponse(),status_code:error.getStatus()}})}::jsonb)`.execute(db);
        refused.error=error;return undefined;
      }
    });
    if(refused.error)throw refused.error;
    return result!;
  }

  async recordResults(user: AuthUser, schoolId: string, assessmentId: string, body: unknown) {
    uuid.parse(schoolId);uuid.parse(assessmentId);
    const data=resultsInput.parse(body);
    if(user.active_school_id&&user.active_school_id!==schoolId)throw new ForbiddenException("Choose this institution before recording its results.");
    const requestHash=createHash("sha256").update(JSON.stringify({assessmentId,...data})).digest("hex");
    const key=activityOccurrenceId(schoolId,"assessment_results",`${user.id}:${assessmentId}`,`${data.expected_assessment_revision}:${requestHash}`);
    const refused:{error:HttpException|null}={error:null};
    const result=await this.db.transaction().execute(async(db)=>{
      await schoolPermission(db,user,schoolId,"assessments.mark",true); await this.assigned(user,schoolId,assessmentId,"examiner",db);
      const moderator=await db.selectFrom("assessment_staff_assignments").select("user_id").where("school_id","=",schoolId)
        .where("assessment_id","=",assessmentId).where("role","=","moderator").forShare().executeTakeFirst();
      if(moderator?.user_id===user.id)throw new ForbiddenException("The assigned moderator cannot record or correct this result register, including as an administrator.");
      const assessment=await db.selectFrom("assessments").selectAll().where("id","=",assessmentId).where("school_id","=",schoolId).forUpdate().executeTakeFirst();
      if(!assessment) throw new NotFoundException();
      await this.requireResultActor(db,user,schoolId);
      const previous=(await sql<{request_hash:string;result:typeof assessment&{assessment_command_refusal?:{response:string|Record<string,unknown>;status_code:number}}}>`SELECT request_hash,result FROM day_plan_commands
        WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND command_key=${key}::uuid`.execute(db)).rows[0];
      if(previous){
        if(previous.request_hash!==requestHash)throw new ConflictException("This result request key was already used for different work.");
        if(previous.result.assessment_command_refusal){const failure=previous.result.assessment_command_refusal;refused.error=new HttpException(failure.response,failure.status_code);return undefined;}
        return previous.result;
      }
      if(assessment.revision!==data.expected_assessment_revision) throw new ConflictException("This assessment changed. Refresh before saving marks.");
      const command=await this.prepareResultsCommand(db,user,assessment,"record",key,requestHash,"assessments.mark");
      await sql`SAVEPOINT assessment_result_effects`.execute(db);
      try {
      if(!["marking","published"].includes(assessment.status)) throw new ConflictException("Results can only be edited while marking or as a published correction.");
      for(const input of data.results){
        const result=await db.selectFrom("assessment_results").selectAll().where("id","=",input.result_id).where("assessment_id","=",assessmentId).forUpdate().executeTakeFirst();
        if(!result) throw new BadRequestException("A result row does not belong to this assessment."); if(result.revision!==input.expected_revision) throw new ConflictException("A learner result changed. Refresh before saving.");
        if(input.outcome==="scored" && (input.marks===null || input.marks>Number(assessment.maximum_marks))) throw new BadRequestException(`Marks must be between 0 and ${assessment.maximum_marks}.`);
        if(input.outcome!=="scored" && input.marks!==null) throw new BadRequestException("Only a scored result can have marks.");
        const evaluated = assessmentGrading(assessment.result_policy, input.outcome === "scored" ? input.marks : null, Number(assessment.maximum_marks));
        const grade = evaluated ? evaluated.result?.grade ?? "" : input.grade;
        const nextRevision=result.revision+1;
        await db.insertInto("assessment_result_revisions").values({school_id:schoolId,assessment_id:assessmentId,result_id:result.id,student_id:result.student_id,learner_id:result.learner_id,person_id:result.person_id,revision:nextRevision,previous_outcome:result.outcome,outcome:input.outcome,previous_marks:result.marks,marks:input.outcome==="scored"?String(input.marks):null,previous_grade:result.grade,grade,previous_feedback:result.feedback,feedback:input.feedback,reason:input.reason,changed_by:user.id}).execute();
        await db.updateTable("assessment_results").set({outcome:input.outcome,marks:input.outcome==="scored"?String(input.marks):null,grade,feedback:input.feedback,revision:nextRevision,recorded_by:user.id,recorded_at:executionNow(),updated_at:executionNow()}).where("id","=",result.id).execute();
      }
      const wasPublished=assessment.status==="published";
      const updated=await db.updateTable("assessments").set({status:"marking",revision:assessment.revision+1,updated_by:user.id,updated_at:executionNow(),submitted_by:null,submitted_at:null,moderated_by:null,moderated_at:null,moderation_note:wasPublished?"Correction requires moderation and republication.":assessment.moderation_note}).where("id","=",assessmentId).returningAll().executeTakeFirstOrThrow();
      await this.audit(db,user,schoolId,assessmentId,wasPublished?"assessment.correction.started":"assessment.results.recorded",assessment.status,"marking",{rows:data.results.length});
      const eventId=await this.emitUpdated(db,updated,wasPublished?"correction-started":"results-recorded");
      await this.completeResultsCommand(db,schoolId,command,"record",updated.revision,eventId);
      await sql`RELEASE SAVEPOINT assessment_result_effects`.execute(db);
      await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${schoolId}::uuid,${user.id}::uuid,
        ${key}::uuid,${requestHash},${JSON.stringify(updated)}::jsonb)`.execute(db);
      return updated;
      } catch(error) {
        if(!(error instanceof HttpException)||![400,403,409,422].includes(error.getStatus()))throw error;
        await sql`ROLLBACK TO SAVEPOINT assessment_result_effects`.execute(db);
        await this.completeResultsCommand(db,schoolId,command,"record",null,null,error);
        await sql`RELEASE SAVEPOINT assessment_result_effects`.execute(db);
        await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${schoolId}::uuid,${user.id}::uuid,
          ${key}::uuid,${requestHash},${JSON.stringify({assessment_command_refusal:{response:error.getResponse(),status_code:error.getStatus()}})}::jsonb)`.execute(db);
        refused.error=error;return undefined;
      }
    });
    if(refused.error)throw refused.error;
    return result!;
  }

  async addEvidence(user: AuthUser, schoolId: string, assessmentId: string, resultId: string, body: Record<string,unknown>, upload: AssessmentUpload) {
    uuid.parse(schoolId); uuid.parse(assessmentId); uuid.parse(resultId);
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before adding evidence.");
    const reason = z.string().trim().min(3).max(500).parse(body.reason), metadata = assessmentEvidenceMetadata(upload);
    const requestHash = createHash("sha256").update(JSON.stringify({ assessmentId, resultId, reason, ...metadata })).digest("hex");
    const namespace = executionEnvironmentStorage.getStore()?.namespace_id ?? `live:${schoolId}`;
    const key = activityOccurrenceId(schoolId,"assessment_evidence",`${namespace}:${user.id}:${assessmentId}:${resultId}`,requestHash);
    let attemptedArtifact = false;
    try {
      return await this.db.transaction().execute(async db => {
        // The same assessment lock serializes marking, uploads and submission.
        const current = await db.selectFrom("assessments").selectAll().where("school_id", "=", schoolId)
          .where("id", "=", assessmentId).forUpdate().executeTakeFirst();
        if (!current) throw new NotFoundException("Assessment not found.");
        await schoolPermission(db,user,schoolId,"assessments.mark",true);
        await this.assigned(user,schoolId,assessmentId,"examiner",db);
        await this.requireResultActor(db,user,schoolId);
        const prior = (await sql<{ request_hash: string; result: Record<string, unknown> }>`SELECT request_hash,result FROM day_plan_commands
          WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND command_key=${key}::uuid`.execute(db)).rows[0];
        if (prior) {
          if (prior.request_hash !== requestHash) throw new ConflictException("This evidence identity was used for different content.");
          return prior.result;
        }
        if (current.status !== "marking") throw new ConflictException("Evidence can only be added while marking. Reopen correction marking before adding a replacement.");
        const result = await db.selectFrom("assessment_results").select(["student_id", "learner_id", "person_id"]).where("school_id", "=", schoolId)
          .where("assessment_id", "=", assessmentId).where("id", "=", resultId).executeTakeFirst();
        if (!result) throw new NotFoundException("Learner result not found.");
        const command = await this.prepareResultsCommand(db,user,current,"evidence.add",key,requestHash,"assessments.mark");
        const artifact = { ...metadata, storage_key: key };
        attemptedArtifact = true;
        await putAssessmentEvidenceArtifact(schoolId,assessmentId,artifact,upload.data);
        const row = await db.insertInto("assessment_evidence").values({ id:key, school_id:schoolId, assessment_id:assessmentId,
          result_id:resultId, student_id:result.student_id, learner_id:result.learner_id, person_id:result.person_id, ...artifact, uploaded_by:user.id, uploaded_at:executionNow() }).returningAll().executeTakeFirstOrThrow();
        const updated = await db.updateTable("assessments").set({ revision:current.revision+1, updated_by:user.id, updated_at:executionNow() })
          .where("school_id", "=", schoolId).where("id", "=", assessmentId).returningAll().executeTakeFirstOrThrow();
        await this.audit(db,user,schoolId,assessmentId,"assessment.evidence.added",current.status,current.status,
          { result_id:resultId, evidence_id:row.id, reason, sha256:metadata.sha256, size_bytes:metadata.size_bytes });
        const eventId = await this.emitUpdated(db,updated,"evidence-added");
        await this.completeResultsCommand(db,schoolId,command,"evidence.add",updated.revision,eventId);
        const receipt = { ...row, assessment_revision:updated.revision };
        await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result)
          VALUES(${schoolId}::uuid,${user.id}::uuid,${key}::uuid,${requestHash},${JSON.stringify(receipt)}::jsonb)`.execute(db);
        return receipt;
      });
    } catch (cause) {
      // A lost commit response is uncertain, not a failed acceptance. Reacquire
      // the upload lock and retain bytes unless absence of metadata is proven.
      if (attemptedArtifact) await this.db.transaction().execute(async db => {
        await db.selectFrom("assessments").select("id").where("school_id", "=", schoolId).where("id", "=", assessmentId).forUpdate().executeTakeFirst();
        const accepted = await db.selectFrom("assessment_evidence").select("id").where("school_id", "=", schoolId)
          .where("assessment_id", "=", assessmentId).where("storage_key", "=", key).executeTakeFirst();
        if (!accepted) await removeUnacceptedAssessmentEvidenceArtifact(schoolId,assessmentId,key);
      }).catch(() => undefined);
      throw cause;
    }
  }

  async evidence(user: AuthUser, schoolId: string, assessmentId: string, evidenceId: string) {
    uuid.parse(evidenceId);
    if (!await this.canReadResults(user,schoolId,assessmentId)) throw new ForbiddenException("You cannot view this assessment's private results or evidence.");
    const record=await this.db.selectFrom("assessment_evidence").selectAll().where("id","=",evidenceId).where("assessment_id","=",assessmentId).where("school_id","=",schoolId).executeTakeFirst(); if(!record) throw new NotFoundException();
    const file=await readAssessmentEvidenceArtifact(schoolId,assessmentId,record);
    return {...file,record:{...record,content_type:file.content_type,original_name:file.original_name,size_bytes:file.size_bytes??record.size_bytes}};
  }

  private async requireFamilyAssessmentAccess(user:AuthUser,schoolId:string,studentId:string) {
    const allowed=(await sql<{ok:boolean}>`SELECT ${familyAssessmentAccess(schoolId,user.id,studentId)} AS ok`.execute(this.db)).rows[0]?.ok;
    if(!allowed) throw new ForbiddenException("You cannot view this learner's results.");
  }

  async familyResults(user: AuthUser, schoolId: string, studentId: string) {
    uuid.parse(schoolId); uuid.parse(studentId);
    await this.requireFamilyAssessmentAccess(user,schoolId,studentId);
    const student=(await sql`SELECT student.id,student.admission_number,person.first_name,person.last_name,(CASE WHEN section.grade IS NOT NULL THEN academic_class_label(section.cohort_kind,section.grade,section.section) END) AS class_name FROM students student JOIN school_people person ON person.id=student.person_id LEFT JOIN enrollments enrollment ON enrollment.student_id=student.id AND enrollment.is_active LEFT JOIN class_sections section ON section.id=enrollment.class_section_id WHERE student.id=${studentId}::uuid AND student.school_id=${schoolId}::uuid ORDER BY enrollment.enrolled_on DESC LIMIT 1`.execute(this.db)).rows[0];
    if(!student) throw new NotFoundException();
    const person = await this.db.selectFrom("students").select("person_id").where("school_id", "=", schoolId).where("id", "=", studentId).executeTakeFirstOrThrow();
    const results = await this.publishedResultsForPerson(this.db, schoolId, person.person_id, await currentFamilyCourseAccess(this.db,schoolId,user.id,studentId));
    return {student,results};
  }
}
