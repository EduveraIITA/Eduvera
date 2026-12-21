import { campusRoleRunsJobs } from "../campus-runtime-role.js";
import { staffCoverageHref } from "./staff-coverage-link.js";
import type { StaffCsvReceipt, StaffCsvRowLimit } from "../../../packages/contracts/src/wire/features/staff-operations/staffCsv.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { issueInvitationCode } from '../common/invitation-code.js';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { accessRoleCatalogue, staffRoleAssignments, timetableRoleTargets } from "../roles/access-roles.service.js";
import { roleOptions } from "../roles/scoped-role-policy.js";
import { TEMPORAL_CONTEXT_PORT, type TemporalContextPort } from "../campus-model-core/temporal-context.port.js";
import {
  DOMAIN_COMMAND_GATEWAY_PORT,
  type DomainCommandGatewayPort,
} from "../campus-model-core/domain-command-gateway.port.js";
import {
  STAFF_COVERAGE_RECONCILIATION_PORT,
  type CoverageReconciliationInput,
  type StaffCoverageReconciliationPort,
} from "./staff-coverage-reconciliation.service.js";
import { StaffLeaveModelBridgeService } from "./staff-leave-model-bridge.service.js";
import { StaffCoverageOfferBridgeService } from "./staff-coverage-offer-bridge.service.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { DOMAIN_EVENT_JOURNAL_PORT, type DomainEventJournalPort } from "../campus-model-core/domain-event-journal.port.js";
import { existingPersonReferenceSchema, lockAttachmentPerson, preparePersonAttachment, completePersonAttachment, prepareAttachmentBatch, registerCreatedPerson } from "../people/person-attachment.js";
import { linkAcceptedStaffAccount } from '../people/accepted-staff-account.js';
import { staffLeaveAffectedCount, staffLeaveAffectedWork } from "./staff-leave-impact.query.js";
import { coverageTaskClockJoins, staffCoverageConflicts } from "./staff-coverage-availability.query.js";
import { InstitutionSetupService } from "../institution-setup/institution-setup.service.js";
import { readParticipantNameMatches } from "../people/participant-name-check.js";
import { recordOperationalNotification } from "../school/operational-notification.js";
import { organizationDepartmentChoiceSchema } from "../organization/organization.contracts.js";

type Db = Kysely<Database> | Transaction<Database>;
type MembershipRole = "staff" | "admin";
const uuid = z.string().uuid();
const date = z.iso.date();

const profileInput = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().max(100).default(""),
  email: z.email().trim().toLowerCase(),
  phone: z.string().trim().max(30).default(""),
  staff_code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9/_-]{1,39}$/),
  staff_kind: z.enum(["teaching", "non_teaching"]),
  designation: z.string().trim().min(2).max(120),
  department: z.string().trim().max(120).default(""),
  employment_type: z.enum(["full_time", "part_time", "contract", "unspecified"]),
  joined_on: date.nullable(),
});
const intakeFields = profileInput.omit({ first_name: true, last_name: true, email: true, phone: true }).extend({
  idempotency_key: uuid,
  campus_placement: z.strictObject({ campus_id: uuid, effective_from: date }).optional(),
  organization_department: organizationDepartmentChoiceSchema.optional(),
});
const profileIntake = z.union([
  intakeFields.extend({ person: existingPersonReferenceSchema }).strict(),
  intakeFields.extend({
    new_person: z.strictObject({
      first_name: profileInput.shape.first_name, last_name: profileInput.shape.last_name,
      create_distinct: z.literal(true).optional(),
    }),
    campus_placement: intakeFields.shape.campus_placement.unwrap(),
  }).strict(),
]);
const staffBatchLimit: StaffCsvRowLimit = 40;
const staffBatchIntake = z.strictObject({
  idempotency_key: uuid,
  campus_placement: intakeFields.shape.campus_placement.unwrap(),
  rows: z.array(z.strictObject({
    row_number: z.number().int().min(2).max(1000),
    profile: z.record(z.string(), z.unknown()),
  })).min(1).max(staffBatchLimit),
});
const policyInput = z.object({
  academic_year: z.string().trim().min(4).max(20),
  code: z.string().trim().min(2).max(24).transform((value) => value.toUpperCase()),
  name: z.string().trim().min(2).max(100),
  annual_allowance: z.coerce.number().min(0).max(366),
  carry_forward_limit: z.coerce.number().min(0).max(366).default(0),
  requires_document_after_days: z.coerce.number().positive().max(366).nullable().default(null),
  is_paid: z.boolean().default(true),
  is_statutory: z.boolean().default(false),
  is_active: z.boolean().default(true),
  expected_revision: z.number().int().positive().optional(),
});
const assignmentInput = z.object({
  responsibility_type_id: uuid,
  staff_profile_id: uuid,
  class_section_id: uuid.nullable().default(null),
  subject_id: uuid.nullable().default(null),
  event_id: uuid.nullable().default(null),
  scope_label: z.string().trim().max(180).default(""),
  location: z.string().trim().max(120).default(""),
  starts_on: date,
  ends_on: date.nullable().default(null),
  starts_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  ends_at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null),
  notes: z.string().trim().max(1000).default(""),
  backup_staff_profile_id: uuid.nullable().default(null),
});
const coveragePolicyInput = z.object({
  enabled: z.boolean(),
  deadline_minutes_before: z.number().int().min(0).max(1440),
  fallback_kind: z.enum(["independent_study", "physical_activity", "library_period", "merge_class", "cancelled_period"]),
  fallback_label: z.string().trim().min(3).max(120),
  supervisor_staff_profile_id: uuid.nullable().default(null),
  expected_revision: z.number().int().nonnegative(),
});
const requestLeaveInput = z.object({
  policy_id: uuid,
  starts_on: date,
  ends_on: date,
  portion: z.enum(["full_day", "first_half", "second_half"]).default("full_day"),
  reason: z.string().trim().min(8).max(1000),
  handover_note: z.string().trim().max(1000).default(""),
  command_id: uuid,
}).strict();
const leaveImpactInput = requestLeaveInput.pick({ policy_id: true, starts_on: true, ends_on: true, portion: true }).strict();
const decideLeaveInput = z.object({
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(1000).default(""),
  expected_revision: z.number().int().positive(),
  command_id: uuid,
}).strict();
const withdrawLeaveInput = z.object({
  expected_revision: z.number().int().positive(),
  command_id: uuid,
}).strict();
const rerouteLeaveInput = z.object({ expected_revision: z.number().int().positive(), command_id: uuid }).strict();
const respondCoverageInput = z.object({
  decision: z.enum(["accepted", "declined"]),
  note: z.string().trim().max(500).default(""),
  expected_revision: z.number().int().positive(),
  command_id: uuid,
}).strict();

type StaffLeaveCommandType = "submit" | "decide" | "withdraw" | "reroute";
type StaffCoverageCommandType = "respond";
type RetainedOutboxEvent = {
  id: string;
  school_id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload_matches: boolean;
  audience_matches: boolean;
  notification_users_match: boolean;
  notification_payload_matches: boolean;
};
type StaffLeaveCommandEvidence = {
  correlation_id: string;
  causation_event_id: string | null;
  authority_receipt: Record<string, unknown> | null;
  coordination_receipt: Record<string, unknown> | null;
};
type EffectiveCoverageSource = {
  id: string;
  class_section_id: string;
  subject_id: string | null;
  period_number: number;
  starts_at: string;
  ends_at: string;
  teacher_user_id: string | null;
  occurrence_key: string;
  source_kind: "daily_plan" | "published_timetable" | "legacy_timetable";
  source_record_id: string;
  source_revision: number;
  source_version: number | null;
  title: string;
  slot_type: "class" | "break" | "activity";
  room: string;
  timezone: string;
  class_label: string;
  subject_name: string | null;
  subject_code: string | null;
  space_id: string | null;
  space_name: string | null;
  space_revision: number | null;
};

export type StaffProjectionMutation =
  | "profile_created"
  | "onboarding_updated"
  | "leave_policy_created"
  | "leave_policy_updated"
  | "leave_balance_adjusted"
  | "coverage_policy_updated";

const STAFF_PROJECTION_EVENTS = {
  profile_created: {
    eventType: "staff.access.updated",
    aggregateType: "staff_profile",
    refresh: ["staff-operations", "principal.home", "institution-activation", "campus-view"],
  },
  onboarding_updated: {
    eventType: "staff.access.updated",
    aggregateType: "staff_profile",
    refresh: [
      "staff.access",
      "staff-operations",
      "teacher.home",
      "teacher.attendance",
      "principal.home",
      "institution-activation",
      "campus-view",
    ],
  },
  leave_policy_created: {
    eventType: "administration.updated",
    aggregateType: "staff_leave_policy",
    refresh: ["staff-operations"],
  },
  leave_policy_updated: {
    eventType: "administration.updated",
    aggregateType: "staff_leave_policy",
    refresh: ["staff-operations"],
  },
  leave_balance_adjusted: {
    eventType: "administration.updated",
    aggregateType: "staff_leave_balance_adjustment",
    refresh: ["staff-operations"],
  },
  coverage_policy_updated: {
    eventType: "administration.updated",
    aggregateType: "staff_coverage_policy",
    refresh: ["staff-operations"],
  },
} as const satisfies Record<StaffProjectionMutation, {
  eventType: "staff.access.updated" | "administration.updated";
  aggregateType: string;
  refresh: readonly string[];
}>;

export function staffProjectionUpdateEvent(input: {
  mutation: StaffProjectionMutation;
  schoolId: string;
  aggregateId: string;
  revision: number;
  audienceUserIds: string[];
  metadata?: Record<string, unknown>;
  extraRefresh?: string[];
}) {
  const contract = STAFF_PROJECTION_EVENTS[input.mutation];
  return {
    eventType: contract.eventType,
    aggregateType: contract.aggregateType,
    aggregateId: input.aggregateId,
    audienceUserIds: [...new Set(input.audienceUserIds)].sort(),
    idempotencyNamespace: `staff.${input.mutation}`,
    payload: {
      school_id: input.schoolId,
      action: input.mutation,
      revision: input.revision,
      ...(input.metadata ?? {}),
      refresh: [...new Set([...contract.refresh, ...(input.extraRefresh ?? [])])],
    },
  };
}

function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonicalJson(nested)]));
  }
  return value;
}

export function staffLeaveCommandHash(operation: StaffLeaveCommandType, targetRequestId: string | null, input: unknown) {
  return createHash("sha256").update(JSON.stringify(canonicalJson({ operation, target_request_id: targetRequestId, input }))).digest("hex");
}

export function staffCoverageCommandHash(operation: StaffCoverageCommandType, targetTaskId: string, input: unknown) {
  return createHash("sha256").update(JSON.stringify(canonicalJson({ operation, target_task_id: targetTaskId, input }))).digest("hex");
}

export function assertRetainedStaffLeaveOutbox(
  retained: RetainedOutboxEvent | undefined,
  expected: Omit<RetainedOutboxEvent, "id" | "payload_matches" | "audience_matches" | "notification_users_match" | "notification_payload_matches">,
) {
  if (!retained || retained.school_id !== expected.school_id || retained.event_type !== expected.event_type
    || retained.aggregate_type !== expected.aggregate_type || retained.aggregate_id !== expected.aggregate_id
    || !retained.payload_matches || !retained.audience_matches
    || !retained.notification_users_match || !retained.notification_payload_matches) {
    throw new ConflictException("The retained outbox key belongs to different event details.");
  }
  return retained.id;
}

export {
  profileInput, policyInput, assignmentInput, coveragePolicyInput,
  requestLeaveInput, leaveImpactInput, decideLeaveInput, withdrawLeaveInput, rerouteLeaveInput, respondCoverageInput,
};

@Injectable()
export class StaffOperationsService implements OnModuleInit, OnModuleDestroy {
  private coverageTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly db: DatabaseService,
    private readonly staffLeaveModel: StaffLeaveModelBridgeService,
    private readonly coverageOffers: StaffCoverageOfferBridgeService,
    @Inject(STAFF_COVERAGE_RECONCILIATION_PORT) private readonly coverage: StaffCoverageReconciliationPort,
    @Inject(TEMPORAL_CONTEXT_PORT) private readonly temporal: TemporalContextPort,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commandGateway: DomainCommandGatewayPort,
    @Optional() @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identity?: HumanAgentIdentityPort,
    @Optional() @Inject(DOMAIN_EVENT_JOURNAL_PORT) private readonly attachmentJournal?: DomainEventJournalPort,
    @Optional() private readonly institutionSetup?: InstitutionSetupService,
  ) {}

  onModuleInit() {
    if (!campusRoleRunsJobs()) return;
    this.coverageTimer = setInterval(() => {
      void this.reconcileCoverageDeadlines().catch(() => undefined);
    }, 60_000);
    this.coverageTimer.unref();
  }

  onModuleDestroy() {
    if (this.coverageTimer) clearInterval(this.coverageTimer);
  }

  private async membership(user: AuthUser, schoolId: string, roles: MembershipRole[], db: Db = this.db) {
    uuid.parse(schoolId);
    const environment = executionEnvironmentStorage.getStore();
    if (!user.is_active || user.active_school_id && user.active_school_id !== schoolId
      || environment?.institution_id && environment.institution_id !== schoolId) throw new ForbiddenException("Use the currently selected campus for staff work.");
    const result = await db.selectFrom("school_memberships").select("role")
      .where("school_id", "=", schoolId).where("user_id", "=", user.id).where("is_active", "=", true)
      .where("role", "in", roles).orderBy(sql`role='admin'`, "desc").executeTakeFirst();
    if (!result) throw new ForbiddenException("Active school staff access is required.");
    return result as { role: MembershipRole };
  }

  private async principal(user: AuthUser, schoolId: string, db: Db = this.db) {
    return this.membership(user, schoolId, ["admin"], db);
  }

  private async canReviewStaffLeave(
    user: AuthUser,
    schoolId: string,
    transaction: Transaction<Database>,
  ) {
    try {
      await this.staffLeaveModel.assertDecisionAuthority(
        transaction,
        schoolId,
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

  private async audit(db: Db, user: AuthUser, schoolId: string, action: string, targetId: string, metadata: Record<string, unknown> = {}) {
    await sql`INSERT INTO school_operations_audit(school_id,actor_id,action,target_id,metadata)
      VALUES (${schoolId}::uuid,${user.id}::uuid,${action},${targetId}::uuid,${JSON.stringify(metadata)}::jsonb)`.execute(db);
  }

  private async activeMemberAudience(
    db: Transaction<Database>,
    schoolId: string,
    roles: MembershipRole[],
  ) {
    const rows = await db.selectFrom("school_memberships as membership")
      .innerJoin("users as account", "account.id", "membership.user_id")
      .select("membership.user_id")
      .where("membership.school_id", "=", schoolId)
      .where("membership.is_active", "=", true)
      .where("membership.role", "in", roles)
      .where("account.is_active", "=", true)
      .execute();
    return rows.map((row) => row.user_id);
  }

  private async enqueueStaffProjectionUpdate(
    db: Transaction<Database>,
    input: Parameters<typeof staffProjectionUpdateEvent>[0],
  ) {
    const event = staffProjectionUpdateEvent(input);
    await this.enqueue(
      db,
      input.schoolId,
      event.aggregateId,
      event.eventType,
      event.audienceUserIds,
      [],
      null,
      event.payload,
      event.aggregateType,
      event.idempotencyNamespace,
    );
  }

  private async enqueue(db: Transaction<Database>, schoolId: string, requestId: string, event: string, audience: string[], notificationUsers: string[], notification: Record<string, unknown> | null, payload: Record<string, unknown>, aggregateType = "staff_leave_request", idempotencyNamespace = event) {
    const revision = typeof payload.revision === "number" ? payload.revision : 1;
    const idempotencyKey = `${idempotencyNamespace}:${requestId}:${revision}`;
    const exactAudience = [...new Set(audience)].sort();
    const exactNotificationUsers = [...new Set(notificationUsers)].sort();
    const inserted = await db.insertInto("event_outbox").values({
      school_id: schoolId, event_type: event, aggregate_type: aggregateType, aggregate_id: requestId,
      audience_user_ids: exactAudience, payload,
      idempotency_key: idempotencyKey,
      notification_user_ids: exactNotificationUsers, notification_payload: notification as any,
    }).onConflict((conflict) => conflict.column("idempotency_key").doNothing())
      .returning("id").executeTakeFirst();
    if (inserted) return inserted.id;
    const retained = (await sql<RetainedOutboxEvent>`SELECT id,school_id,event_type,aggregate_type,aggregate_id,
        payload=${JSON.stringify(payload)}::jsonb AS payload_matches,
        audience_user_ids=${exactAudience}::uuid[] AS audience_matches,
        notification_user_ids=${exactNotificationUsers}::uuid[] AS notification_users_match,
        notification_payload IS NOT DISTINCT FROM ${notification ? JSON.stringify(notification) : null}::jsonb
          AS notification_payload_matches
      FROM event_outbox WHERE idempotency_key=${idempotencyKey} FOR UPDATE`.execute(db)).rows[0];
    return assertRetainedStaffLeaveOutbox(retained, {
      school_id: schoolId,
      event_type: event,
      aggregate_type: aggregateType,
      aggregate_id: requestId,
    });
  }

  private async priorLeaveCommand<T>(
    db: Transaction<Database>,
    schoolId: string,
    actorId: string,
    commandId: string,
    commandType: StaffLeaveCommandType,
    requestHash: string,
  ) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`staff-leave:${schoolId}:${actorId}:${commandId}`},0))`.execute(db);
    const prior = (await sql<{
      command_type: StaffLeaveCommandType;
      request_hash: string;
      result: T;
      target_request_id: string;
      outbox_event_id: string;
      correlation_id: string;
      causation_event_id: string | null;
      authority_receipt: Record<string, unknown> | null;
      coordination_receipt: Record<string, unknown> | null;
    }>`SELECT command_type,request_hash,result,target_request_id,outbox_event_id,
        correlation_id,causation_event_id,authority_receipt,coordination_receipt
      FROM staff_leave_commands
      WHERE school_id=${schoolId}::uuid AND actor_id=${actorId}::uuid AND command_id=${commandId}::uuid`.execute(db)).rows[0];
    if (!prior) return null;
    if (prior.command_type !== commandType || prior.request_hash !== requestHash) {
      throw new ConflictException("This command ID was already used for different leave details.");
    }
    return prior;
  }

  private async saveLeaveCommand(
    db: Transaction<Database>,
    schoolId: string,
    actorId: string,
    commandId: string,
    commandType: StaffLeaveCommandType,
    targetRequestId: string,
    requestHash: string,
    result: unknown,
    outboxEventId: string,
    evidence: StaffLeaveCommandEvidence,
  ) {
    await sql`INSERT INTO staff_leave_commands(
        school_id,actor_id,command_id,command_type,target_request_id,request_hash,result,outbox_event_id,
        correlation_id,causation_event_id,authority_receipt,coordination_receipt
      ) VALUES(
        ${schoolId}::uuid,${actorId}::uuid,${commandId}::uuid,${commandType},${targetRequestId}::uuid,
        ${requestHash},${JSON.stringify(result)}::jsonb,${outboxEventId}::uuid,
        ${evidence.correlation_id}::uuid,${evidence.causation_event_id}::uuid,
        ${evidence.authority_receipt ? JSON.stringify(evidence.authority_receipt) : null}::jsonb,
        ${evidence.coordination_receipt ? JSON.stringify(evidence.coordination_receipt) : null}::jsonb
      )`.execute(db);
  }

  private async priorCoverageCommand<T>(
    db: Transaction<Database>,
    schoolId: string,
    actorId: string,
    commandId: string,
    targetTaskId: string,
    requestHash: string,
  ) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`staff-coverage:${schoolId}:${actorId}:${commandId}`},0))`.execute(db);
    const prior = (await sql<{
      command_type: StaffCoverageCommandType;
      target_task_id: string;
      request_hash: string;
      result: T;
    }>`SELECT command_type,target_task_id,request_hash,result
      FROM staff_coverage_commands
      WHERE school_id=${schoolId}::uuid
        AND actor_id=${actorId}::uuid
        AND command_id=${commandId}::uuid`.execute(db)).rows[0];
    if (!prior) return null;
    if (prior.command_type !== "respond"
      || prior.target_task_id !== targetTaskId
      || prior.request_hash !== requestHash) {
      throw new ConflictException("This command ID was already used for different cover details.");
    }
    return prior.result;
  }

  private async saveCoverageCommand(
    db: Transaction<Database>,
    input: {
      school_id: string;
      actor_id: string;
      command_id: string;
      decision: "accepted" | "declined";
      target_task_id: string;
      request_hash: string;
      source_task_revision: number;
      resulting_task_revision: number;
      result: unknown;
      outbox_event_id: string;
      substitution_id: string | null;
      authority_receipt: Record<string, unknown>;
      schedule_provenance: Record<string, unknown>;
    },
  ) {
    await sql`INSERT INTO staff_coverage_commands(
        school_id,actor_id,command_id,command_type,decision,target_task_id,
        request_hash,source_task_revision,resulting_task_revision,result,
        outbox_event_id,substitution_id,authority_receipt,schedule_provenance
      ) VALUES(
        ${input.school_id}::uuid,${input.actor_id}::uuid,${input.command_id}::uuid,
        'respond',${input.decision},${input.target_task_id}::uuid,${input.request_hash},
        ${input.source_task_revision},${input.resulting_task_revision},
        ${JSON.stringify(input.result)}::jsonb,${input.outbox_event_id}::uuid,
        ${input.substitution_id}::uuid,${JSON.stringify(input.authority_receipt)}::jsonb,
        ${JSON.stringify(input.schedule_provenance)}::jsonb
      )`.execute(db);
  }

  private async leaveSubmissionTrace(
    db: Transaction<Database>,
    schoolId: string,
    requestId: string,
  ) {
    const rows = (await sql<{
      correlation_id: string;
      authority_receipt: Record<string, unknown>;
      coordination_receipt: Record<string, unknown>;
      source_revision: number;
      route_sender_user_id: string;
    }>`SELECT correlation_id,authority_receipt,coordination_receipt,(result->>'revision')::integer AS source_revision,
        actor_id AS route_sender_user_id
      FROM staff_leave_commands
      WHERE school_id=${schoolId}::uuid AND target_request_id=${requestId}::uuid
        AND command_type IN ('submit','reroute')
      ORDER BY (result->>'revision')::integer DESC
      LIMIT 1
      FOR SHARE`.execute(db)).rows;
    if (rows.length !== 1) {
      throw new ConflictException("The staff-leave coordination trace is missing or ambiguous.");
    }
    const eventId = rows[0]!.coordination_receipt?.event_id;
    if (typeof eventId !== "string" || !uuid.safeParse(eventId).success) {
      throw new ConflictException("The staff-leave coordination event is not available.");
    }
    const messageIds = rows[0]!.coordination_receipt?.message_ids;
    const originalOwnerId = rows[0]!.authority_receipt?.user_id;
    const originalPersonId = (rows[0]!.authority_receipt?.person as { id?: unknown } | undefined)?.id;
    if (!Array.isArray(messageIds) || messageIds.length !== 1
      || typeof messageIds[0] !== "string" || !uuid.safeParse(messageIds[0]).success
      || typeof originalOwnerId !== "string" || !uuid.safeParse(originalOwnerId).success
      || typeof originalPersonId !== "string" || !uuid.safeParse(originalPersonId).success
      || rows[0]!.authority_receipt?.school_id !== schoolId || rows[0]!.authority_receipt?.matter_code !== "staff_leave_decision") {
      throw new ConflictException("The staff-leave coordination recipient trace is not available.");
    }
    return {
      correlation_id: rows[0]!.correlation_id,
      causation_event_id: eventId,
      message_id: messageIds[0],
      original_owner_user_id: originalOwnerId,
      original_owner_person_id: originalPersonId,
      expires_at: (rows[0]!.coordination_receipt?.route_snapshot as { expires_at?: string } | undefined)?.expires_at ?? null,
      source_revision: rows[0]!.source_revision,
      route_sender_user_id: rows[0]!.route_sender_user_id,
    };
  }

  private async leaveReviewFacts(db: Transaction<Database>, user: AuthUser, schoolId: string,
    requests: Array<Record<string, unknown>>, projectionOnly: boolean) {
    const at = executionNow();
    let owner: Awaited<ReturnType<StaffLeaveModelBridgeService["resolveDecisionOwner"]>> | null = null;
    let ready = false, reason: string | null = projectionOnly ? "Live leave delivery checks are unavailable in this view." : null;
    try {
      owner = await this.staffLeaveModel.resolveDecisionOwner(db, schoolId, at);
      if (!projectionOnly) {
        ready = await this.staffLeaveModel.deliveryReady(db, schoolId, owner, at.toISOString());
        if (!ready) reason = "The current leave reviewer must confirm delivery of review requests.";
      }
    } catch (error) {
      if (!(error instanceof ForbiddenException || error instanceof ConflictException || error instanceof NotFoundException)) throw error;
      reason = error.message;
    }
    const ids = requests.filter(request => request.status === "submitted").map(request => String(request.id));
    const routes = ids.length ? (await sql<{ target_request_id: string; authority_receipt: Record<string, unknown>;
      coordination_receipt: Record<string, unknown>; source_revision: number }>`SELECT DISTINCT ON (target_request_id)
        target_request_id,authority_receipt,coordination_receipt,(result->>'revision')::integer AS source_revision
      FROM staff_leave_commands WHERE school_id=${schoolId}::uuid AND target_request_id=ANY(${ids}::uuid[])
        AND command_type IN ('submit','reroute') ORDER BY target_request_id,(result->>'revision')::integer DESC`.execute(db)).rows : [];
    const personIds = [...new Set([...(owner ? [owner.person.id] : []), ...routes.map(route => {
      const person = route.authority_receipt?.person as { id?: unknown } | undefined;
      return uuid.safeParse(person?.id).success ? String(person!.id) : null;
    }).filter((value): value is string => value !== null)])];
    const names = personIds.length ? (await db.selectFrom("school_people").select(["id", "first_name", "last_name"])
      .where("school_id", "=", schoolId).where("id", "in", personIds).execute()) : [];
    const personName = (id: string) => { const person = names.find(item => item.id === id); return person ? `${person.first_name} ${person.last_name}`.trim() : "Previous reviewer"; };
    const currentReviewer = owner ? { user_id: owner.user_id, name: personName(owner.person.id) } : null;
    const readiness = { state: ready ? "ready" as const : owner && !projectionOnly ? "needs_configuration" as const : "unavailable" as const,
      reason, reviewer: currentReviewer, can_configure: Boolean(!projectionOnly && owner && owner.user_id === user.id && !ready) };
    const routedRequests = requests.map(request => {
      if (request.status !== "submitted") return request;
      const retained = routes.find(route => route.target_request_id === request.id);
      const authority = retained?.authority_receipt;
      const oldOwner = authority?.user_id;
      const oldPerson = (authority?.person as { id?: string } | undefined)?.id;
      const messages = retained?.coordination_receipt?.message_ids;
      const valid = Boolean(retained && retained.source_revision === request.revision && uuid.safeParse(oldOwner).success
        && uuid.safeParse(oldPerson).success && authority?.school_id === schoolId && authority?.matter_code === "staff_leave_decision"
        && Array.isArray(messages) && messages.length === 1 && uuid.safeParse(messages[0]).success);
      const snapshot = retained?.coordination_receipt?.route_snapshot as { expires_at?: unknown } | undefined;
      const expired = typeof snapshot?.expires_at === "string" && Date.parse(snapshot.expires_at) <= at.getTime();
      const current = valid && owner !== null && owner.user_id === oldOwner && owner.person.id === oldPerson && !expired;
      return { ...request, review_route: { state: !valid || !owner ? "unavailable" as const : current ? "current" as const : "needs_reassignment" as const,
        reviewer: uuid.safeParse(oldOwner).success && oldPerson ? { user_id: String(oldOwner), name: personName(oldPerson) } : null,
        current_reviewer: currentReviewer, can_reroute: valid && ready && !current && (request.user_id === user.id || owner?.user_id === user.id) } };
    });
    return { readiness, requests: routedRequests };
  }

  async reconcileCoverageDeadlines(schoolId?: string) {
    if (schoolId) uuid.parse(schoolId);
    const reconciledAt = executionNow();
    return this.db.transaction().execute(async (db) => {
      const candidates = await sql<{
        id: string;
        school_id: string;
        title: string;
        duty_date: string;
        status: "open" | "offered" | "declined";
        period_ended: boolean;
        fallback_due: boolean;
        offer_expired: boolean;
        offered_user_id: string | null;
        policy_enabled: boolean;
        deadline_minutes_before: number;
        fallback_kind: "independent_study" | "physical_activity" | "library_period" | "merge_class" | "cancelled_period";
        fallback_label: string;
        supervisor_staff_profile_id: string | null;
        policy_revision: number;
        policy_actor_id: string;
      }>`
        SELECT task.id,task.school_id,task.title,task.duty_date::text,task.status,
          ${reconciledAt}::timestamptz >= task_clock.ends_at AS period_ended,
          COALESCE(policy.enabled AND ${reconciledAt}::timestamptz >=
            task_clock.starts_at - make_interval(mins=>policy.deadline_minutes_before),false) AS fallback_due,
          COALESCE(route.expires_at<=${reconciledAt}::timestamptz,false) AS offer_expired,
          route.selected_user_id AS offered_user_id,
          COALESCE(policy.enabled,false) AS policy_enabled,
          COALESCE(policy.deadline_minutes_before,30)::int AS deadline_minutes_before,
          COALESCE(policy.fallback_kind,'independent_study') AS fallback_kind,
          COALESCE(policy.fallback_label,'Independent study') AS fallback_label,
          policy.supervisor_staff_profile_id,
          COALESCE(policy.revision,0)::int AS policy_revision,
          COALESCE(policy.updated_by,administrator.user_id) AS policy_actor_id
        FROM staff_coverage_tasks task
        JOIN schools school ON school.id=task.school_id
        JOIN LATERAL (
          SELECT membership.user_id FROM school_memberships membership
          WHERE membership.school_id=task.school_id AND membership.role='admin' AND membership.is_active
          ORDER BY membership.created_at,membership.id LIMIT 1
        ) administrator ON true
        LEFT JOIN staff_coverage_policies policy ON policy.school_id=task.school_id
        LEFT JOIN staff_coverage_offer_routes route ON route.school_id=task.school_id AND route.coverage_task_id=task.id
          AND route.status='offered' AND task.status='offered' AND route.offered_task_revision=task.revision
        ${coverageTaskClockJoins("task")}
        WHERE task.status IN ('open','offered','declined')
          AND (${schoolId ?? null}::uuid IS NULL OR task.school_id=${schoolId ?? null}::uuid)
          -- A fallback can lead by at most 24 hours, and a site can be a
          -- civil day ahead of UTC when that lead interval ends.
          AND (route.expires_at<=${reconciledAt}::timestamptz OR (
            task.duty_date<=(${reconciledAt}::timestamptz AT TIME ZONE 'UTC')::date+2
            AND (${reconciledAt}::timestamptz >= task_clock.ends_at
              OR (COALESCE(policy.enabled,false) AND ${reconciledAt}::timestamptz >=
                task_clock.starts_at - make_interval(mins=>policy.deadline_minutes_before)))
          ))
        ORDER BY task.duty_date,task.starts_at NULLS LAST,task.id
        FOR UPDATE OF task SKIP LOCKED
        LIMIT 250`.execute(db);

      let resolved = 0;
      for (const item of candidates.rows) {
        const expired = item.period_ended;
        if (item.offer_expired && !item.period_ended && !item.fallback_due) {
          const updated = await db.updateTable("staff_coverage_tasks").set({
            status: "open", responded_at: null, response_note: "", updated_at: reconciledAt,
          }).where("id", "=", item.id).where("school_id", "=", item.school_id)
            .where("status", "=", "offered").returningAll().executeTakeFirstOrThrow();
          const explanation = "The cover offer expired without a response. Review the duty and choose a replacement.";
          const administrators = await this.coverageAdministrators(db, item.school_id);
          const event = await this.enqueue(db, item.school_id, item.id, "staff.coverage.offer_expired", [...administrators, ...(item.offered_user_id ? [item.offered_user_id] : [])], administrators, {
            kind: "general", title: "Cover offer expired", body: `${item.title} needs a new cover decision.`,
            admin_link: staffCoverageHref(item.id, updated.revision),
          }, { school_id: item.school_id, status: "open", revision: updated.revision,
            refresh: ["staff-operations", "requests", "notifications", "attention"] }, "staff_coverage_task");
          await this.coverageOffers.closeCurrentOffer(db, { school_id: item.school_id, task_id: item.id,
            state: "expired", source_outbox_event_id: event, occurred_at: reconciledAt.toISOString(), explanation });
          await db.insertInto("staff_coverage_task_audits").values({ school_id: item.school_id, task_id: item.id,
            actor_id: item.policy_actor_id, action: "reopened", from_status: "offered", to_status: "open", note: explanation, automated: true }).execute();
          resolved += 1;
          continue;
        }
        // A configured fallback is the school's administrative decision. It is
        // safe to record even when reconciliation runs late, provided we never
        // describe it as proof that a teacher or activity actually took place.
        const fallbackDecided = item.policy_enabled;
        const nextStatus = fallbackDecided ? "fallback_applied" : "expired_unconfirmed";
        const label = fallbackDecided
          ? item.fallback_label
          : "Period ended without a recorded cover decision";
        const updated = await db.updateTable("staff_coverage_tasks").set({
          status: nextStatus,
          fallback_kind: fallbackDecided ? item.fallback_kind : "unconfirmed",
          fallback_label: label,
          fallback_supervisor_staff_profile_id: fallbackDecided ? item.supervisor_staff_profile_id : null,
          resolution_policy_revision: fallbackDecided ? item.policy_revision : null,
          resolved_at: executionNow(),
          updated_at: executionNow(),
        }).where("id", "=", item.id)
          .where("status", "in", ["open", "offered", "declined"])
          .returningAll().executeTakeFirst();
        if (!updated) continue;
        resolved += 1;
        await db.insertInto("staff_coverage_task_audits").values({
          school_id: item.school_id,
          task_id: item.id,
          actor_id: item.policy_actor_id,
          action: nextStatus,
          from_status: item.status,
          to_status: nextStatus,
          note: label,
          automated: true,
        }).execute();
        const recipients = await sql<{ user_id: string }>`
          SELECT membership.user_id FROM school_memberships membership
          WHERE membership.school_id=${item.school_id}::uuid AND membership.role='admin' AND membership.is_active
          UNION
          SELECT profile.user_id FROM staff_profiles profile
          WHERE profile.id=${fallbackDecided ? item.supervisor_staff_profile_id : null}::uuid
            AND profile.status='active' AND profile.user_id IS NOT NULL`.execute(db);
        const userIds = recipients.rows.map((row) => row.user_id);
        const terminalEvent = await this.enqueue(db, item.school_id, item.id, `staff.coverage.${nextStatus}`, [...userIds, ...(item.offered_user_id ? [item.offered_user_id] : [])], expired ? [] : userIds, expired ? null : {
          kind: "general",
          title: "Cover fallback decided",
          body: `${item.title} will use ${label}.`,
          admin_link: `/areas/responsibilities/coverage?section=leave&coverage=${item.id}&coverage_revision=${updated.revision}`,
        }, {
          school_id: item.school_id,
          status: nextStatus,
          revision: updated.revision,
          fallback_kind: updated.fallback_kind,
          refresh: ["staff-operations", "requests", "notifications", "attention"],
        }, "staff_coverage_task");
        if (item.status === "offered") await this.coverageOffers.closeCurrentOffer(db, {
          school_id: item.school_id, task_id: item.id, state: item.offer_expired ? "expired" : "cancelled",
          source_outbox_event_id: terminalEvent, occurred_at: reconciledAt.toISOString(),
          explanation: "The unresolved cover duty reached its configured fallback or ended.",
        });
        await sql`INSERT INTO school_operations_audit(school_id,actor_id,action,target_id,metadata)
          VALUES(${item.school_id}::uuid,${item.policy_actor_id}::uuid,${`staff.coverage.${nextStatus}`},${item.id}::uuid,
          ${JSON.stringify({ automated: true, from_status: item.status, fallback_kind: updated.fallback_kind, policy_revision: updated.resolution_policy_revision })}::jsonb)`.execute(db);
      }
      await this.notifyOverdueCoverageOffers(db, schoolId, reconciledAt);
      return { resolved };
    });
  }

  private async coverageAdministrators(db: Transaction<Database>, schoolId: string) {
    return (await sql<{ user_id: string }>`SELECT membership.user_id FROM school_memberships membership
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=${schoolId}::uuid AND membership.role='admin' AND membership.is_active`.execute(db))
      .rows.map(row => row.user_id);
  }

  private async notifyOverdueCoverageOffers(db: Transaction<Database>, schoolId: string | undefined, at: Date) {
    const overdue = await sql<{ id: string; school_id: string; revision: number; title: string; selected_user_id: string }>`SELECT task.id,task.school_id,task.revision,task.title,route.selected_user_id
      FROM staff_coverage_offer_routes route JOIN staff_coverage_tasks task
        ON task.id=route.coverage_task_id AND task.school_id=route.school_id
        AND task.status='offered' AND task.revision=route.offered_task_revision
      WHERE route.status='offered' AND route.response_due_at<${at}::timestamptz AND route.expires_at>${at}::timestamptz
        AND (${schoolId ?? null}::uuid IS NULL OR route.school_id=${schoolId ?? null}::uuid)
        AND NOT EXISTS (SELECT 1 FROM event_outbox event WHERE event.idempotency_key='staff.coverage.offer_overdue:'||task.id||':'||task.revision)
      ORDER BY route.response_due_at,task.id FOR UPDATE OF task SKIP LOCKED LIMIT 250`.execute(db);
    for (const item of overdue.rows) {
      const administrators = await this.coverageAdministrators(db, item.school_id);
      if (!administrators.length) continue;
      await this.enqueue(db, item.school_id, item.id, "staff.coverage.offer_overdue", [...administrators,item.selected_user_id], administrators, {
        kind: "general", title: "Cover response overdue", body: `${item.title} still needs a cover decision.`,
        admin_link: staffCoverageHref(item.id, item.revision),
      }, { school_id: item.school_id, revision: item.revision, status: "offered",
        refresh: ["staff-operations", "requests", "notifications", "attention"] }, "staff_coverage_task");
    }
  }

  async saveCoveragePolicy(user: AuthUser, schoolId: string, body: unknown) {
    const data = coveragePolicyInput.parse(body);
    const saved = await this.db.transaction().execute(async (db) => {
      await this.principal(user, schoolId, db);
      const current = await db.selectFrom("staff_coverage_policies").selectAll()
        .where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
      if ((current?.revision ?? 0) !== data.expected_revision) {
        throw new ConflictException("The cover fallback policy changed. Refresh before saving.");
      }
      if (data.supervisor_staff_profile_id) {
        const supervisor = await db.selectFrom("staff_profiles").select(["id", "user_id"])
          .where("id", "=", data.supervisor_staff_profile_id).where("school_id", "=", schoolId)
          .where("status", "=", "active").executeTakeFirst();
        if (!supervisor?.user_id) throw new BadRequestException("Choose an active fallback supervisor with account access.");
      }
      const values = {
        enabled: data.enabled,
        deadline_minutes_before: data.deadline_minutes_before,
        fallback_kind: data.fallback_kind,
        // Administrators can give the configured outcome the language their
        // staff use (for example, "Games period" rather than a generic label).
        fallback_label: data.fallback_label,
        supervisor_staff_profile_id: data.supervisor_staff_profile_id,
        updated_by: user.id,
        updated_at: executionNow(),
      };
      const policy = current
        ? await db.updateTable("staff_coverage_policies").set(values).where("school_id", "=", schoolId).returningAll().executeTakeFirstOrThrow()
        : await db.insertInto("staff_coverage_policies").values({ school_id: schoolId, ...values }).returningAll().executeTakeFirstOrThrow();
      await this.audit(db, user, schoolId, "staff.coverage.policy.updated", schoolId, {
        enabled: policy.enabled,
        deadline_minutes_before: policy.deadline_minutes_before,
        fallback_kind: policy.fallback_kind,
        supervisor_staff_profile_id: policy.supervisor_staff_profile_id,
        revision: policy.revision,
      });
      const audience = await this.activeMemberAudience(db, schoolId, ["admin", "staff"]);
      await this.enqueueStaffProjectionUpdate(db, {
        mutation: "coverage_policy_updated",
        schoolId,
        aggregateId: schoolId,
        revision: policy.revision,
        audienceUserIds: audience,
        metadata: { enabled: policy.enabled },
      });
      return policy;
    });
    await this.reconcileCoverageDeadlines(schoolId);
    return saved;
  }

  private async createCoverageTasks(db: Transaction<Database>, actorId: string, schoolId: string, request: { id: string; staff_profile_id: string; starts_on: string; ends_on: string; portion: string; handover_note: string }, profile: { user_id: string | null }) {
    const ids = await this.coverage.createTasksForApprovedLeave(db, {
      school_id: schoolId,
      actor_user_id: actorId,
      request,
      absent_teacher_user_id: profile.user_id,
    });
    return ids.length;
  }

  async workspace(user: AuthUser, schoolId: string, focusedRequestId?: string, { projectionOnly = false }: { projectionOnly?: boolean } = {}) {
    if (focusedRequestId) uuid.parse(focusedRequestId);
    // Projection callers read retained coverage and review records without advancing their workflow.
    if (!projectionOnly) {
      await this.membership(user, schoolId, ["admin", "staff"]);
      await this.reconcileCoverageDeadlines(schoolId);
    }
    return this.db.transaction().execute(async (db) => {
    const member = await this.membership(user, schoolId, ["admin", "staff"], db);
    const canReviewStaffLeave = await this.canReviewStaffLeave(user, schoolId, db);
    const [accessRoles, roleAssignments, timetableTargets] = await Promise.all([
      member.role === "admin" ? accessRoleCatalogue(db, schoolId) : Promise.resolve([]),
      staffRoleAssignments(db, schoolId, member.role === "staff" ? user.id : undefined),
      member.role === "admin" ? timetableRoleTargets(db, schoolId) : Promise.resolve([]),
    ]);
    const access = { access_roles: accessRoles, role_assignments: roleAssignments,
      ...(member.role === "admin" ? { role_options: roleOptions(), timetable_role_targets: timetableTargets } : {}) };
    const yearResult = await sql<{ academic_year: string; institution_year: boolean; active: boolean; current: boolean; institution_current: boolean }>`
      SELECT academic_year,bool_or(calendar_id IS NULL AND is_active) AS institution_year,
        bool_or(is_active) AS active,
        bool_or(is_active AND campus_permission_date(${schoolId}::uuid,${executionNow()}::timestamptz) BETWEEN starts_on AND ends_on) AS current,
        bool_or(calendar_id IS NULL AND is_active AND campus_permission_date(${schoolId}::uuid,${executionNow()}::timestamptz) BETWEEN starts_on AND ends_on) AS institution_current
      FROM academic_terms WHERE school_id=${schoolId}::uuid AND period_kind='teaching'
      GROUP BY academic_year ORDER BY academic_year DESC`.execute(db);
    // A teaching calendar only suggests a default; the exact leave policy is
    // selected independently. Prefer the institution calendar when it exists.
    const institutionCurrent = yearResult.rows.filter(year => year.institution_current);
    const current = yearResult.rows.filter(year => year.current);
    const institutionYears = yearResult.rows.filter(year => year.institution_year);
    const activeYears = yearResult.rows.filter(year => year.active);
    const suggested = institutionCurrent.length ? institutionCurrent : institutionYears.length ? institutionYears
      : current.length ? current : activeYears.length ? activeYears : yearResult.rows;
    const academicYear = suggested.length === 1 ? suggested[0]!.academic_year : "";
    const coveragePolicyResult = await sql`SELECT policy.*,
        supervisor_person.first_name AS supervisor_first_name,
        supervisor_person.last_name AS supervisor_last_name
      FROM staff_coverage_policies policy
      LEFT JOIN staff_profiles supervisor ON supervisor.id=policy.supervisor_staff_profile_id
      LEFT JOIN school_people supervisor_person ON supervisor_person.id=supervisor.person_id AND supervisor_person.school_id=policy.school_id
      WHERE policy.school_id=${schoolId}::uuid`.execute(db);
    const coveragePolicy = coveragePolicyResult.rows[0] ?? {
      school_id: schoolId,
      enabled: false,
      deadline_minutes_before: 30,
      fallback_kind: "independent_study",
      fallback_label: "Independent study",
      supervisor_staff_profile_id: null,
      supervisor_first_name: null,
      supervisor_last_name: null,
      revision: 0,
    };
    const policies = await sql<{academic_year: string}>`SELECT * FROM staff_leave_policies WHERE school_id=${schoolId}::uuid
      ORDER BY is_active DESC,(academic_year=${academicYear}) DESC,academic_year DESC,name,id`.execute(db);
    const leavePolicyYears = [...new Set([...yearResult.rows.map(year => year.academic_year), ...policies.rows.map(policy => policy.academic_year)])].sort().reverse();
    const requests = await sql`SELECT r.*,p.name AS policy_name,p.code AS policy_code,
        person.first_name AS first_name,person.last_name AS last_name,
        profile.staff_code,profile.designation,profile.user_id,
        profile.revision AS staff_profile_revision,p.revision AS policy_revision,
        (${staffLeaveAffectedCount({ school_id: sql.ref("r.school_id"), staff_profile_id: sql.ref("r.staff_profile_id"),
          teacher_user_id: sql.ref("profile.user_id"), starts_on: sql.ref("r.starts_on"), ends_on: sql.ref("r.ends_on"), portion: sql.ref("r.portion") })}) AS affected_periods,
        COALESCE((SELECT count(*)::int FROM staff_coverage_tasks task WHERE task.leave_request_id=r.id),0) AS coverage_tasks,
        COALESCE((SELECT count(*)::int FROM staff_coverage_tasks task WHERE task.leave_request_id=r.id AND task.status IN ('open','offered','declined')),0) AS coverage_open,
        COALESCE((SELECT count(*)::int FROM staff_coverage_tasks task WHERE task.leave_request_id=r.id AND task.status='fallback_applied'),0) AS coverage_fallback,
        COALESCE((SELECT count(*)::int FROM staff_coverage_tasks task WHERE task.leave_request_id=r.id AND task.status IN ('accepted','completed')),0) AS coverage_filled,
        COALESCE((SELECT count(*)::int FROM staff_coverage_tasks task WHERE task.leave_request_id=r.id AND task.status='expired_unconfirmed'),0) AS coverage_expired,
        COALESCE((SELECT string_agg(DISTINCT task.fallback_label, ', ' ORDER BY task.fallback_label)
          FROM staff_coverage_tasks task WHERE task.leave_request_id=r.id AND task.status='fallback_applied' AND task.fallback_label<>''),'') AS coverage_fallback_labels
      FROM staff_leave_requests r JOIN staff_profiles profile ON profile.id=r.staff_profile_id
      LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=r.school_id
      JOIN staff_leave_policies p ON p.id=r.policy_id
      WHERE r.school_id=${schoolId}::uuid
        AND (${canReviewStaffLeave} OR profile.user_id=${user.id}::uuid)
      ORDER BY (r.id=${focusedRequestId ?? null}::uuid) DESC,(r.status='submitted') DESC,r.starts_on DESC,r.created_at DESC LIMIT 100`.execute(db);
    const leaveReview = await this.leaveReviewFacts(db, user, schoolId, requests.rows as Array<Record<string, unknown>>, projectionOnly);
    // Only expand a request already visible through native owner/reviewer access.
    // No caller-selected person/dates, campus-wide N+1 reads or new cover rights.
    const focusedRequest = leaveReview.requests.find(request => request.id === focusedRequestId && request.status === "submitted");
    if (focusedRequest) {
      const startsOn = date.safeParse(focusedRequest.starts_on), endsOn = date.safeParse(focusedRequest.ends_on);
      const portion = requestLeaveInput.shape.portion.safeParse(focusedRequest.portion);
      if (startsOn.success && endsOn.success && portion.success && endsOn.data >= startsOn.data
        && (Date.parse(`${endsOn.data}T00:00:00.000Z`) - Date.parse(`${startsOn.data}T00:00:00.000Z`)) / 86_400_000 < 93) {
        focusedRequest.affected_work = await this.readLeaveAffectedWork(db, { school_id: schoolId,
          staff_profile_id: String(focusedRequest.staff_profile_id), teacher_user_id: typeof focusedRequest.user_id === "string" ? focusedRequest.user_id : null,
          starts_on: startsOn.data, ends_on: endsOn.data, portion: portion.data }, {
          staff_profile_revision: Number(focusedRequest.staff_profile_revision), policy_revision: Number(focusedRequest.policy_revision),
        });
      }
    }

    const responsibilityTypes = await sql`SELECT type.*,
        COALESCE((SELECT count(*)::int FROM staff_responsibility_assignments assignment
          WHERE assignment.responsibility_type_id=type.id AND assignment.status IN ('offered','active')),0) AS active_assignment_count
      FROM staff_responsibility_types type
      WHERE type.school_id=${schoolId}::uuid AND (${member.role}='admin' OR type.is_active)
      ORDER BY type.is_active DESC,type.category,type.name`.execute(db);
    const assignments = await sql<any>`SELECT assignment.*,type.code AS type_code,type.name AS type_name,type.category,type.scope_kind,
        type.description,type.access_summary,type.requires_acceptance,type.restricted,
        person.first_name AS first_name,person.last_name AS last_name,
        profile.staff_code,profile.designation,profile.user_id,profile_user.avatar_url,
        backup_person.first_name AS backup_first_name,backup_person.last_name AS backup_last_name,
        CASE WHEN section.id IS NULL THEN NULL ELSE 'Class ' || section.grade || section.section END AS class_name,
        subject.name AS subject_name,event.title AS event_title
      FROM staff_responsibility_assignments assignment
      JOIN staff_responsibility_types type ON type.id=assignment.responsibility_type_id
      JOIN staff_profiles profile ON profile.id=assignment.staff_profile_id
      LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=assignment.school_id
      LEFT JOIN users profile_user ON profile_user.id=profile.user_id
      LEFT JOIN staff_profiles backup ON backup.id=assignment.backup_staff_profile_id
      LEFT JOIN school_people backup_person ON backup_person.id=backup.person_id AND backup_person.school_id=assignment.school_id
      LEFT JOIN class_sections section ON section.id=assignment.class_section_id
      LEFT JOIN subjects subject ON subject.id=assignment.subject_id
      LEFT JOIN campus_events event ON event.id=assignment.event_id
      WHERE assignment.school_id=${schoolId}::uuid
        AND (${member.role}='admin' OR (
          profile.user_id=${user.id}::uuid
          AND (assignment.status<>'offered' OR profile.status='active')
        ))
      ORDER BY (assignment.status='offered') DESC,(assignment.status='active') DESC,assignment.starts_on,assignment.created_at DESC`.execute(db);
    const coverageTasks = await sql`SELECT
        task.id,task.school_id,task.leave_request_id,task.absent_staff_profile_id,
        task.replacement_staff_profile_id,task.responsibility_assignment_id,
        task.source_schedule_id,task.class_section_id,task.subject_id,task.duty_date,
        task.period_number,task.starts_at,task.ends_at,task.title,task.location,task.status,
        COALESCE(task_source.clock->>'timezone',school.timezone) AS time_zone,
        CASE WHEN ${canReviewStaffLeave} OR absent.user_id=${user.id}::uuid
            OR replacement.user_id=${user.id}::uuid
          THEN task.handover_note ELSE '' END AS handover_note,
        task.assigned_by,task.offered_at,task.responded_at,task.response_note,task.revision,
        task.fallback_kind,task.fallback_label,task.fallback_supervisor_staff_profile_id,
        task.resolution_policy_revision,task.resolved_at,task.created_at,task.updated_at,
        absent_person.first_name AS absent_first_name,absent_person.last_name AS absent_last_name,absent.designation AS absent_designation,
        replacement_person.first_name AS replacement_first_name,replacement_person.last_name AS replacement_last_name,replacement.user_id AS replacement_user_id,
        fallback_person.first_name AS fallback_supervisor_first_name,fallback_person.last_name AS fallback_supervisor_last_name,
        CASE WHEN section.id IS NULL THEN '' ELSE 'Class ' || section.grade || section.section END AS class_name,
        subject.name AS subject_name,
        offer_route.status AS offer_route_status,
        offer_route.route_kind AS offer_route_kind,
        offer_route.explanation AS offer_route_explanation,
        offer_route.response_due_at AS offer_response_due_at,
        offer_route.expires_at AS offer_expires_at,
        COALESCE(task.status='offered' AND offer_route.status='offered' AND offer_route.offered_task_revision=task.revision
          AND offer_route.response_due_at<${executionNow()}::timestamptz,false) AS offer_response_overdue,
        CASE WHEN ${canReviewStaffLeave} OR absent.user_id=${user.id}::uuid
          THEN leave_request.reason ELSE NULL END AS leave_reason
      FROM staff_coverage_tasks task
      JOIN schools school ON school.id=task.school_id
      ${coverageTaskClockJoins("task")}
      JOIN staff_profiles absent ON absent.id=task.absent_staff_profile_id
      LEFT JOIN staff_profiles replacement ON replacement.id=task.replacement_staff_profile_id
      LEFT JOIN staff_profiles fallback_supervisor ON fallback_supervisor.id=task.fallback_supervisor_staff_profile_id
      LEFT JOIN school_people absent_person ON absent_person.id=absent.person_id AND absent_person.school_id=task.school_id
      LEFT JOIN school_people replacement_person ON replacement_person.id=replacement.person_id AND replacement_person.school_id=task.school_id
      LEFT JOIN school_people fallback_person ON fallback_person.id=fallback_supervisor.person_id AND fallback_person.school_id=task.school_id
      LEFT JOIN class_sections section ON section.id=task.class_section_id
      LEFT JOIN subjects subject ON subject.id=task.subject_id
      LEFT JOIN LATERAL (
        SELECT route.status,route.route_kind,route.explanation,route.offered_task_revision,
          route.response_due_at,route.expires_at
        FROM staff_coverage_offer_routes route
        WHERE route.school_id=task.school_id AND route.coverage_task_id=task.id
        ORDER BY route.route_round DESC
        LIMIT 1
      ) offer_route ON true
      JOIN staff_leave_requests leave_request ON leave_request.id=task.leave_request_id
      WHERE task.school_id=${schoolId}::uuid
        AND (${member.role}='admin' OR absent.user_id=${user.id}::uuid OR (
          replacement.user_id=${user.id}::uuid
          AND (task.status<>'offered' OR replacement.status='active')
        ))
      ORDER BY task.duty_date,task.starts_at NULLS LAST,task.period_number NULLS LAST`.execute(db);
    if (member.role === "staff") {
      const profile = await sql`SELECT profile.*,u.avatar_url,person.contact_email AS email,person.contact_phone AS phone,person.first_name AS first_name,
          person.last_name AS last_name FROM staff_profiles profile LEFT JOIN users u ON u.id=profile.user_id
        LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
        WHERE profile.school_id=${schoolId}::uuid AND profile.user_id=${user.id}::uuid`.execute(db);
      if (!profile.rows[0]) throw new NotFoundException("Your staff profile is not ready. Ask the school office to complete onboarding.");
      const balances = await sql`SELECT p.id AS policy_id,p.code,p.name,p.annual_allowance,p.carry_forward_limit,p.requires_document_after_days,
          p.is_paid,p.is_statutory,p.academic_year,
          COALESCE((SELECT sum(a.days) FROM staff_leave_balance_adjustments a WHERE a.staff_profile_id=${(profile.rows[0] as { id: string }).id}::uuid AND a.policy_id=p.id),0) AS adjustments,
          COALESCE((SELECT sum(r.requested_days) FROM staff_leave_requests r WHERE r.staff_profile_id=${(profile.rows[0] as { id: string }).id}::uuid AND r.policy_id=p.id AND r.status='approved'),0) AS used,
          COALESCE((SELECT sum(r.requested_days) FROM staff_leave_requests r WHERE r.staff_profile_id=${(profile.rows[0] as { id: string }).id}::uuid AND r.policy_id=p.id AND r.status='submitted'),0) AS pending
        FROM staff_leave_policies p WHERE p.school_id=${schoolId}::uuid AND p.is_active ORDER BY (p.academic_year=${academicYear}) DESC,p.academic_year DESC,p.name,p.id`.execute(db);
      return { ...access, mode: "staff", can_review_staff_leave: canReviewStaffLeave, leave_review_readiness: leaveReview.readiness, academic_year: academicYear, leave_policy_years: leavePolicyYears, profile: profile.rows[0], policies: policies.rows, balances: balances.rows, requests: leaveReview.requests, coverage_policy: coveragePolicy, work_types: responsibilityTypes.rows, responsibility_types: responsibilityTypes.rows, assignments: assignments.rows, coverage_tasks: coverageTasks.rows };
    }

    const profiles = await sql`SELECT profile.*,u.avatar_url,person.contact_email AS email,person.contact_phone AS phone,person.first_name AS first_name,
        person.last_name AS last_name,
        count(item.id)::int AS onboarding_total,count(item.completed_at)::int AS onboarding_complete,
        CASE WHEN ${canReviewStaffLeave} THEN
          COALESCE((SELECT count(*)::int FROM staff_leave_requests r WHERE r.staff_profile_id=profile.id AND r.status='submitted'),0)
        ELSE 0 END AS pending_requests
      FROM staff_profiles profile LEFT JOIN users u ON u.id=profile.user_id
      LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
      LEFT JOIN staff_onboarding_items item ON item.staff_profile_id=profile.id
      WHERE profile.school_id=${schoolId}::uuid GROUP BY profile.id,u.avatar_url,person.id
      ORDER BY profile.status,person.first_name,person.last_name`.execute(db);
    const items = await sql`SELECT item.* FROM staff_onboarding_items item JOIN staff_profiles profile ON profile.id=item.staff_profile_id
      WHERE profile.school_id=${schoolId}::uuid ORDER BY item.staff_profile_id,item.label`.execute(db);
    const balances = await sql`SELECT profile.id AS staff_profile_id,p.id AS policy_id,p.name,p.code,p.annual_allowance,p.academic_year,
        COALESCE((SELECT sum(a.days) FROM staff_leave_balance_adjustments a WHERE a.staff_profile_id=profile.id AND a.policy_id=p.id),0) AS adjustments,
        COALESCE((SELECT sum(r.requested_days) FROM staff_leave_requests r WHERE r.staff_profile_id=profile.id AND r.policy_id=p.id AND r.status='approved'),0) AS used,
        COALESCE((SELECT sum(r.requested_days) FROM staff_leave_requests r WHERE r.staff_profile_id=profile.id AND r.policy_id=p.id AND r.status='submitted'),0) AS pending
      FROM staff_profiles profile CROSS JOIN staff_leave_policies p
      WHERE profile.school_id=${schoolId}::uuid AND p.school_id=${schoolId}::uuid AND p.is_active ORDER BY (p.academic_year=${academicYear}) DESC,p.academic_year DESC,p.name,p.id,profile.id`.execute(db);
    const classes = await sql`WITH choices AS (
        SELECT section.id,academic_class_label(section.cohort_kind,section.grade,section.section) AS label,
          section.academic_year,calendar.name AS calendar_name,
          count(*) OVER(PARTITION BY academic_class_label(section.cohort_kind,section.grade,section.section)) AS same_label
        FROM class_sections section LEFT JOIN academic_calendars calendar ON calendar.school_id=section.school_id AND calendar.id=section.calendar_id
        WHERE section.school_id=${schoolId}::uuid
      ) SELECT id,CASE WHEN same_label>1 THEN concat_ws(' · ',label,academic_year,calendar_name) ELSE label END AS name
      FROM choices ORDER BY label,academic_year DESC,calendar_name,id`.execute(db);
    const subjects = await sql`SELECT id,name FROM subjects WHERE school_id=${schoolId}::uuid ORDER BY name`.execute(db);
    const events = await sql`SELECT id,title,starts_at,ends_at FROM campus_events WHERE school_id=${schoolId}::uuid AND status IN ('draft','published') AND ends_at >= now() - interval '1 day' ORDER BY starts_at LIMIT 100`.execute(db);
    const campusToday = (await sql<{ day: string }>`SELECT campus_permission_date(${schoolId}::uuid,${executionNow()}::timestamptz)::text AS day`.execute(db)).rows[0]?.day;
    return { ...access, campus_today: campusToday, mode: "admin", can_review_staff_leave: canReviewStaffLeave, leave_review_readiness: leaveReview.readiness, academic_year: academicYear, leave_policy_years: leavePolicyYears, profiles: profiles.rows, onboarding_items: items.rows, policies: policies.rows, balances: balances.rows, requests: leaveReview.requests, coverage_policy: coveragePolicy, work_types: responsibilityTypes.rows, responsibility_types: responsibilityTypes.rows, assignments: assignments.rows, coverage_tasks: coverageTasks.rows, references: { classes: classes.rows, subjects: subjects.rows, events: events.rows } };
    });
  }


  async createProfile(user: AuthUser, schoolId: string, body: unknown) {
    if (body && typeof body === 'object' && ('person' in body || 'new_person' in body)) return this.attachProfile(user, schoolId, body);
    if (executionEnvironmentStorage.getStore()?.kind === 'simulation') throw new ConflictException('Use an existing person to add a work record in Simulation. Account-coupled staff invitations are managed in Live.');
    await this.principal(user, schoolId);
    const data = profileInput.parse(body);
    if (!this.identity || !this.attachmentJournal) throw new ConflictException('The reviewed People employment intake path is unavailable.');
    try {
      return await this.db.transaction().execute(async (db) => {
        await sql`SELECT pg_advisory_xact_lock(hashtextextended(${schoolId},0))`.execute(db);
        await this.principal(user, schoolId, db);
        const ports = { identity:this.identity!,journal:this.attachmentJournal!,gateway:this.commandGateway };
        const profileId = randomUUID();
        const prepared = await prepareAttachmentBatch(db,ports,{school_id:schoolId,actor_id:user.id,target_id:profileId,target_kind:'staff_profile',
          label:'Reviewed employment intake',revision:0,command_type:'people.employment.intake',source_domain:'staff_operations',key:`employment-intake:${profileId}`,
          correlation_id:profileId,request_hash:createHash('sha256').update(JSON.stringify(data)).digest('hex'),permission:'institution_admin'});
        const account = await sql<{ id: string }>`SELECT u.id FROM users u JOIN school_memberships m ON m.user_id=u.id
          WHERE m.school_id=${schoolId}::uuid AND m.role='staff' AND m.is_active AND u.is_active AND lower(u.email)=${data.email} LIMIT 1`.execute(db);
        // Account-coupled intake may reuse only an exact existing account/person
        // binding. A contact match itself never merges campus people.
        const exactPeople = account.rows[0] ? (await sql<{ person_id: string }>`SELECT id AS person_id FROM school_people
          WHERE school_id=${schoolId}::uuid AND account_user_id=${account.rows[0].id}::uuid
          UNION SELECT person_id FROM students WHERE school_id=${schoolId}::uuid AND user_id=${account.rows[0].id}::uuid
          UNION SELECT profile.person_id FROM guardian_school_profiles profile JOIN parents guardian ON guardian.id=profile.guardian_id
            WHERE profile.school_id=${schoolId}::uuid AND guardian.user_id=${account.rows[0].id}::uuid
          UNION SELECT person_id FROM institution_governance_appointments WHERE school_id=${schoolId}::uuid AND linked_user_id=${account.rows[0].id}::uuid
          UNION SELECT person_id FROM staff_profiles WHERE school_id=${schoolId}::uuid AND user_id=${account.rows[0].id}::uuid`.execute(db)).rows : [];
        if (exactPeople.length > 1) throw new ConflictException('This account has conflicting campus person bindings. Review its People profile.');
        const currentIdentity=account.rows[0] ? await ports.identity.resolveAccountEndpoint(db,{school_id:schoolId,user_id:account.rows[0].id,at:executionNow().toISOString()}) : null;
        if(currentIdentity?.acting && (exactPeople.length!==1 || exactPeople[0]!.person_id!==currentIdentity.person_id))
          throw new ConflictException('The current account endpoint and canonical campus person need review before adding work.');
        if(currentIdentity && !currentIdentity.acting && (exactPeople.length || currentIdentity.reason!=='account_not_linked'))
          throw new ConflictException('This account has a retained campus identity. Open that exact person in People to add the work record.');
        const linkedAccountId=currentIdentity?.acting ? account.rows[0]!.id : null;
        const person = exactPeople[0] ? await db.selectFrom('school_people').select(['id','first_name','last_name','revision','contact_email','contact_phone'])
          .where('school_id','=',schoolId).where('id','=',exactPeople[0].person_id).where(sql<boolean>`retired_at IS NULL`).forUpdate().executeTakeFirstOrThrow()
          : await db.insertInto('school_people').values({ school_id:schoolId,first_name:data.first_name,last_name:data.last_name,
            contact_email:data.email,contact_phone:data.phone }).returning(['id','first_name','last_name','revision','contact_email','contact_phone']).executeTakeFirstOrThrow();
        const profile = await db.insertInto("staff_profiles").values({
          id:profileId, school_id: schoolId, person_id: person.id, user_id: linkedAccountId, staff_code: data.staff_code,
          staff_kind: data.staff_kind, designation: data.designation, department: data.department,
          employment_type: data.employment_type, joined_on: data.joined_on,
          status: "onboarding", created_by: user.id, updated_by: user.id,
        }).returningAll().executeTakeFirstOrThrow();
        {
          await registerCreatedPerson(db,ports,{school_id:schoolId,actor_id:user.id,person,correlation_id:profileId,command_id:prepared.command_id,key:`employment-intake:${profileId}:person`});
          const outbox=await db.insertInto('event_outbox').values({school_id:schoolId,event_type:'people.updated',aggregate_type:'staff_profile',aggregate_id:profileId,
            audience_user_ids:[user.id],payload:{action:'employment_intake',person_id:person.id,refresh:['people.participants']},idempotency_key:`employment-intake:${profileId}:accepted`}).returning('id').executeTakeFirstOrThrow();
          await completePersonAttachment(db,ports,{school_id:schoolId,actor_id:user.id,person,prepared,outbox_event_id:outbox.id,source_domain:'staff_operations',
            source_record_id:profileId,correlation_id:profileId,idempotency_key:`employment-intake:${profileId}:accepted`});
        }
        const labels = [
          ["identity", "Identity verified"], ["service_contract", "Service contract recorded"],
          ["qualifications", "Qualifications checked"], ["emergency_contact", "Emergency contact recorded"],
          ["account_access", "School account active"],
        ] as const;
        await db.insertInto("staff_onboarding_items").values(labels.map(([item_key, label]) => ({
          school_id: schoolId, staff_profile_id: profile.id, item_key, label,
          ...(item_key === "account_access" && linkedAccountId ? { completed_at: executionNow(), completed_by: user.id } : {}),
        }))).execute();
        let invitation: { token: string; expires_at: Date; id: string } | null = null;
        if (!linkedAccountId) {
          const {token,tokenHash}=await issueInvitationCode(db,data.email);
          await sql`UPDATE school_invitations SET revoked_at=now() WHERE school_id=${schoolId}::uuid AND lower(email)=${data.email} AND accepted_at IS NULL AND revoked_at IS NULL`.execute(db);
          const invite = await sql<{ id: string; expires_at: Date }>`INSERT INTO school_invitations(school_id,email,role,person_id,token_hash,created_by,expires_at)
            VALUES (${schoolId}::uuid,${data.email},'staff',${person.id}::uuid,${tokenHash},${user.id}::uuid,now()+interval '30 minutes') RETURNING id,expires_at`.execute(db);
          invitation = { ...invite.rows[0]!, token };
        }
        const placement = await this.institutionSetup?.placeNewStaffIn(db, user, schoolId, profile.id, undefined, profileId);
        await this.audit(db, user, schoolId, "staff.profile.created", profile.id, { campus_id: placement?.campus_id, staff_kind: profile.staff_kind, position: profile.designation, invitation_created: Boolean(invitation) });
        const audience = await this.activeMemberAudience(db, schoolId, ["admin"]);
        await this.enqueueStaffProjectionUpdate(db, {
          mutation: "profile_created",
          schoolId,
          aggregateId: profile.id,
          revision: profile.revision,
          audienceUserIds: [...audience, ...(profile.user_id ? [profile.user_id] : [])],
          metadata: { status: profile.status },
          extraRefresh: invitation ? ["principal.administration"] : [],
        });
        return { profile: { ...profile, first_name:person.first_name,last_name:person.last_name,email:person.contact_email,phone:person.contact_phone }, invitation };
      });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new ConflictException("This person or staff code already has a work record.");
      throw error;
    }
  }

  async intakeReceipt(user: AuthUser, schoolId: string, commandId: string) {
    uuid.parse(commandId);
    return this.db.transaction().execute(async db => {
      await this.principal(user, schoolId, db);
      const actor = await this.identity?.resolveAccountEndpoint(db, {
        school_id: schoolId, user_id: user.id, at: executionNow().toISOString(),
      });
      if (!actor?.acting) throw new ForbiddenException('Current campus app access is required.');
      const receipt = await sql<{ result: unknown }>`SELECT result FROM people_participation_commands
        WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND idempotency_key=${commandId}::uuid
          AND result->>'command_id'=${commandId} AND result ? 'campus_placement'`.execute(db);
      if (!receipt.rows[0]) throw new NotFoundException('This staff intake receipt is unavailable.');
      return receipt.rows[0].result;
    });
  }

  async createProfileBatch(user: AuthUser, schoolId: string, body: unknown): Promise<StaffCsvReceipt> {
    await this.principal(user, schoolId);
    const { idempotency_key: commandId, campus_placement: placement, rows } = staffBatchIntake.parse(body);
    const parsed = rows.map(({ row_number, profile }) => ({
      row_number, input: profileIntake.parse({ ...profile, idempotency_key: commandId, campus_placement: placement }),
    }));
    const codes = new Set(parsed.map(row => row.input.staff_code.toLowerCase()));
    const people = parsed.flatMap(row => "person" in row.input ? [row.input.person.id.toLowerCase()] : []);
    if (codes.size !== parsed.length || new Set(people).size !== people.length ||
        new Set(parsed.map(row => row.row_number)).size !== parsed.length) {
      throw new UnprocessableEntityException("Use one row per staff code and existing person.");
    }
    const namespace = this.staffIntakeNamespace(schoolId);
    const hash = createHash("sha256").update(JSON.stringify({ action: "staff_batch", namespace, parsed })).digest("hex");
    return this.db.transaction().execute(async db => {
      await this.lockStaffIntake(db, user, schoolId);
      const retained = (await sql<{ request_hash: string; result: StaffCsvReceipt }>`SELECT request_hash,result
        FROM people_participation_commands WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND idempotency_key=${commandId}::uuid`.execute(db)).rows[0];
      if (retained) {
        if (retained.request_hash !== hash) throw new ConflictException("This retry key belongs to different staff import details.");
        return retained.result;
      }
      const profiles: StaffCsvReceipt["profiles"] = [];
      for (const { row_number, input } of parsed) {
        try {
          const existingCode = await db.selectFrom("staff_profiles").select("id").where("school_id", "=", schoolId)
            .where(sql<boolean>`lower(staff_code) = ${input.staff_code.toLowerCase()}`).executeTakeFirst();
          if (existingCode) throw new UnprocessableEntityException("This staff code is already in use.");
          const accepted = await this.attachProfileIn(db, user, schoolId, { ...input, idempotency_key: randomUUID() });
          profiles.push({ row_number, profile_id: accepted.profile.id, person_id: accepted.person_id, staff_code: accepted.profile.staff_code });
        } catch (error) {
          if (error instanceof UnprocessableEntityException || error instanceof ConflictException || (error as { code?: string }).code === "23505") {
            const reason = error instanceof Error && (error instanceof UnprocessableEntityException || error instanceof ConflictException)
              ? error.message : "This person or staff code already has a work record.";
            throw new UnprocessableEntityException({
              code: "staff_batch_rolled_back",
              message: `Row ${row_number}: ${reason} No staff were imported.`,
              fields: { command_id: commandId, row_number },
            });
          }
          throw error;
        }
      }
      const result: StaffCsvReceipt = {
        command_id: commandId, school_id: schoolId, namespace_id: namespace,
        campus_id: placement.campus_id, effective_from: placement.effective_from, profiles,
      };
      await sql`INSERT INTO people_participation_commands(school_id,actor_id,idempotency_key,request_hash,result)
        VALUES(${schoolId}::uuid,${user.id}::uuid,${commandId}::uuid,${hash},${JSON.stringify(result)}::jsonb)`.execute(db);
      return result;
    });
  }

  async profileBatchReceipt(user: AuthUser, schoolId: string, commandId: string) {
    uuid.parse(commandId);
    return this.db.transaction().execute(async db => {
      await this.authorizeStaffSetup(db, user, schoolId);
      const receipt = (await sql<{ result: StaffCsvReceipt }>`SELECT result FROM people_participation_commands
        WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND idempotency_key=${commandId}::uuid
          AND result->>'command_id'=${commandId} AND result->>'namespace_id'=${this.staffIntakeNamespace(schoolId)}
          AND jsonb_typeof(result->'profiles')='array'`.execute(db)).rows[0];
      if (!receipt) throw new NotFoundException("This staff import receipt is unavailable.");
      return receipt.result;
    });
  }

  private staffIntakeNamespace(schoolId: string) {
    return executionEnvironmentStorage.getStore()?.namespace_id ?? `live:${schoolId}`;
  }

  private async lockStaffIntake(db: Transaction<Database>, user: AuthUser, schoolId: string) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${schoolId},0))`.execute(db);
    await this.authorizeStaffSetup(db, user, schoolId);
  }

  async authorizeStaffSetup(db: Transaction<Database>, user: AuthUser, schoolId: string) {
    await this.principal(user, schoolId, db);
    if (!this.identity) throw new ConflictException("The reviewed person employment path is unavailable.");
    const actor = await this.identity.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
    if (!actor.acting) throw new ForbiddenException("Current campus app access is required.");
  }

  private async attachProfile(user: AuthUser, schoolId: string, raw: unknown) {
    const input = profileIntake.parse(raw);
    return this.db.transaction().execute(async db => {
      await this.lockStaffIntake(db, user, schoolId);
      return this.attachProfileIn(db, user, schoolId, input);
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === "23505") {
        const message = "This person or staff code already has a work record.";
        throw input.campus_placement ? new UnprocessableEntityException(message) : new ConflictException(message);
      }
      throw error;
    });
  }

  private async attachProfileIn(db: Transaction<Database>, user: AuthUser, schoolId: string, input: z.infer<typeof profileIntake>) {
    if (input.campus_placement && !this.institutionSetup) throw new ConflictException('Campus placement is temporarily unavailable.');
    if (!this.identity || !this.attachmentJournal) throw new ConflictException('The reviewed person employment path is unavailable.');
    const ports = { identity: this.identity, journal: this.attachmentJournal, gateway: this.commandGateway };
    const { idempotency_key, campus_placement, ...fields } = input;
    // Preserve the serialized field order for retained legacy attachment requests.
    const hash = createHash('sha256').update(JSON.stringify({ action: 'staff_attach', ...fields,
      idempotency_key, ...(campus_placement ? { campus_placement } : {}),
    })).digest('hex');
    const retained = (await sql<{ request_hash: string; result: { profile: { id: string; staff_code: string }; invitation: null; person_id: string } }>`SELECT request_hash,result
      FROM people_participation_commands WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND idempotency_key=${input.idempotency_key}::uuid`.execute(db)).rows[0];
    if (retained) { if (retained.request_hash !== hash) throw new ConflictException('This retry key belongs to different employment details.'); return retained.result; }
    if (input.organization_department) {
      const choice = input.organization_department;
      // Organization writes take the exclusive lock on this structure before
      // replacing its nodes. Hold the shared lock through the intake commit.
      await sql`SELECT school_id FROM organization_structures WHERE school_id=${schoolId}::uuid FOR SHARE`.execute(db);
      const department = (await sql<{ name: string; ancestors: Array<{ id: string; name: string }>; complete: boolean }>`
        WITH RECURSIVE path AS (
          SELECT id,parent_id,name,1 AS depth FROM organization_nodes
          WHERE school_id=${schoolId}::uuid AND id=${choice.id}::uuid AND kind='department'
          UNION ALL
          SELECT parent.id,parent.parent_id,parent.name,path.depth+1 FROM path
          JOIN organization_nodes parent ON parent.id=path.parent_id AND parent.school_id=${schoolId}::uuid
          WHERE path.depth<12
        )
        SELECT max(name) FILTER (WHERE depth=1) AS name, bool_or(parent_id IS NULL) AS complete,
          COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY depth DESC) FILTER (WHERE depth>1),'[]'::jsonb) AS ancestors
        FROM path HAVING count(*)>0`.execute(db)).rows[0];
      const reviewedPath = choice.expected_ancestors;
      if (!department || department.name !== choice.expected_name || department.name !== input.department ||
        reviewedPath && (!department.complete || department.ancestors.length !== reviewedPath.length ||
          reviewedPath.some((node, index) => node.id.toLowerCase() !== department.ancestors[index]?.id || node.name !== department.ancestors[index]?.name))) {
        throw new UnprocessableEntityException('The selected department no longer matches the organization. Choose it again before saving.');
      }
    }
    const newPerson = 'new_person' in input ? input.new_person : null;
    const profileId = randomUUID();
    const correlationId = input.idempotency_key;
    let person;
    let prepared;
    let linkedUserId: string | null = null;
    if ('person' in input) {
      try {
        person = await lockAttachmentPerson(db, schoolId, input.person);
      } catch (error) {
        if (input.campus_placement && error instanceof ConflictException) throw new UnprocessableEntityException(error.message);
        throw error;
      }
      const existingProfile = await db.selectFrom('staff_profiles').select('id')
        .where('school_id', '=', schoolId).where('person_id', '=', person.id).executeTakeFirst();
      if (existingProfile) {
        const message = 'This person already has a work record. Open the existing record.';
        throw input.campus_placement ? new UnprocessableEntityException(message) : new ConflictException(message);
      }
      prepared = await preparePersonAttachment(db, ports, { school_id: schoolId, actor_id: user.id, person,
        command_type: 'people.employment.attach', source_domain: 'staff_operations', idempotency_key: `employment-attach:${user.id}:${correlationId}`,
        correlation_id: correlationId, permission: 'institution_admin', request_hash: hash, source_ref: person.id, source_revision: person.revision });
      const account = await ports.identity.resolvePersonAgent(db, { school_id: schoolId, person_id: person.id, at: executionNow().toISOString() });
      linkedUserId = account.acting ? account.user_id : null;
    } else {
      if (!input.new_person.create_distinct) {
        const result = await readParticipantNameMatches(db, schoolId, input.campus_placement.effective_from, {
          names: [{ row_id: 'staff', name: `${input.new_person.first_name} ${input.new_person.last_name}`.trim() }],
        });
        if (result.results[0]?.total) throw new UnprocessableEntityException({ code: 'staff_name_exists',
          message: 'A campus person with this name already exists. Check existing people or confirm this is a different person.' });
      }
      prepared = await prepareAttachmentBatch(db, ports, {
        school_id: schoolId, actor_id: user.id, target_id: profileId, target_kind: 'staff_profile',
        label: 'Reviewed employment intake', revision: 0, command_type: 'people.employment.intake', source_domain: 'staff_operations',
        key: `employment-intake:${user.id}:${correlationId}`, correlation_id: correlationId, request_hash: hash, permission: 'institution_admin',
      });
      person = await db.insertInto('school_people').values({
        school_id: schoolId, first_name: input.new_person.first_name, last_name: input.new_person.last_name,
      }).returning(['id', 'first_name', 'last_name', 'revision', 'contact_email', 'contact_phone']).executeTakeFirstOrThrow();
      await registerCreatedPerson(db, ports, { school_id: schoolId, actor_id: user.id, person,
        correlation_id: correlationId, command_id: prepared.command_id, key: `employment-intake:${profileId}:person` });
    }
    const profile = await db.insertInto('staff_profiles').values({
      id: profileId, school_id: schoolId, person_id: person.id, user_id: linkedUserId, staff_code: input.staff_code,
      staff_kind: input.staff_kind, designation: input.designation, department: input.department, employment_type: input.employment_type,
      joined_on: input.joined_on, status: 'onboarding', created_by: user.id, updated_by: user.id,
    }).returningAll().executeTakeFirstOrThrow();
    const placement = await this.institutionSetup?.placeNewStaffIn(db, user, schoolId, profile.id, input.campus_placement, correlationId);
    const labels = [['identity', 'Identity verified'], ['service_contract', 'Service contract recorded'], ['qualifications', 'Qualifications checked'],
      ['emergency_contact', 'Emergency contact recorded'], ['account_access', 'App access (optional)']] as const;
    await db.insertInto('staff_onboarding_items').values(labels.map(([item_key, label]) => ({ school_id: schoolId,
      staff_profile_id: profile.id, item_key, label, required: item_key !== 'account_access' }))).execute();
    await sql`UPDATE school_people SET revision=revision+1 WHERE school_id=${schoolId}::uuid AND id=${person.id}::uuid`.execute(db);
    const eventKey = `employment-attach:${profile.id}:accepted`;
    const event = await db.insertInto('event_outbox').values({ school_id: schoolId, event_type: 'people.updated', aggregate_type: 'staff_profile',
      aggregate_id: profile.id, audience_user_ids: [user.id], payload: { action: newPerson ? 'employment_intake' : 'employment_attached', person_id: person.id,
        refresh: ['people.participants', 'staff.profiles'] }, idempotency_key: eventKey }).returning('id').executeTakeFirstOrThrow();
    await completePersonAttachment(db, ports, { school_id: schoolId, actor_id: user.id, person: { ...person, revision: person.revision + 1 },
      prepared, outbox_event_id: event.id, source_domain: 'staff_operations', source_record_id: profile.id,
      correlation_id: correlationId, idempotency_key: eventKey, created_person: !!newPerson });
    await this.audit(db, user, schoolId, newPerson ? 'staff.profile.created' : 'staff.profile.attached', profile.id, {
      person_id: person.id, campus_id: placement?.campus_id, account_created: false, invitation_created: false });
    await this.enqueueStaffProjectionUpdate(db, { mutation: 'profile_created', schoolId, aggregateId: profile.id, revision: profile.revision,
      audienceUserIds: await this.activeMemberAudience(db, schoolId, ['admin']), metadata: { status: profile.status } });
    const result = { profile: { ...profile, first_name:person.first_name,last_name:person.last_name,
      email:person.contact_email,phone:person.contact_phone }, invitation: null, person_id: person.id,
      ...(placement ? { campus_placement: placement, command_id: correlationId } : {}) };
    await sql`INSERT INTO people_participation_commands(school_id,actor_id,idempotency_key,request_hash,result)
      VALUES(${schoolId}::uuid,${user.id}::uuid,${input.idempotency_key}::uuid,${hash},${JSON.stringify(result)}::jsonb)`.execute(db);
    return result;
  }

  async updateOnboarding(user: AuthUser, schoolId: string, profileId: string, body: unknown) {
    return this.db.transaction().execute(db => this.updateOnboardingIn(db, user, schoolId, profileId, body));
  }

  async lockOnboardingScope(db: Transaction<Database>, schoolId: string) {
    // Eligibility and cover decisions acquire the schedule lock before profile rows.
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${schoolId}`},0))`.execute(db);
  }

  async updateOnboardingIn(db: Transaction<Database>, user: AuthUser, schoolId: string, profileId: string, body: unknown) {
    uuid.parse(profileId);
    const change = z.object({ item_id: uuid, completed: z.boolean(), note: z.string().trim().max(500).default("") }).strict();
    const basis = { expected_revision: z.number().int().positive() };
    const data = z.union([
      change.extend(basis), z.object({ ...basis, items: z.array(change).min(1).max(5) }).strict(),
    ]).parse(body);
    const changes = "items" in data ? data.items : [data];
    if (new Set(changes.map(item => item.item_id)).size !== changes.length) {
      throw new BadRequestException("Each check may only be submitted once.");
    }
    await this.principal(user, schoolId, db);
    await this.lockOnboardingScope(db, schoolId);
    const profile = await db.selectFrom("staff_profiles").selectAll().where("id", "=", profileId).where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
    if (!profile) throw new NotFoundException();
    if (profile.revision !== data.expected_revision) throw new ConflictException("This staff record changed. Refresh before continuing.");
    const items = await db.selectFrom("staff_onboarding_items").selectAll()
      .where("staff_profile_id", "=", profileId)
      .where("id", "in", changes.map(item => item.item_id)).execute();
    const byId = new Map(items.map(item => [item.id, item]));
    if (items.length !== changes.length) throw new NotFoundException();
    if (changes.some(item => item.completed && byId.get(item.item_id)?.item_key === "account_access")) {
      if (!this.identity) throw new ConflictException('Current app access could not be verified. Leave this optional item incomplete.');
      const states = await this.identity.listPersonAccountStates(db, { school_id: schoolId, person_ids: [profile.person_id],
        at: executionNow().toISOString(), viewer_user_id: user.id });
      const account = states.find(state => state.person_id === profile.person_id);
      if (!account?.has_account || account.account_state !== 'active')
        throw new ConflictException('This person does not have active app access. Leave this optional item incomplete until their account access is active.');
    }
    const at = executionNow();
    for (const item of changes) {
      const current = byId.get(item.item_id)!;
      await db.updateTable("staff_onboarding_items").set({
        completed_at: item.completed ? current.completed_at ?? at : null,
        completed_by: item.completed ? current.completed_by ?? user.id : null,
        note: item.note, updated_at: at,
      }).where("id", "=", current.id).execute();
    }
    const remaining = await sql<{ count: number }>`SELECT count(*)::int AS count FROM staff_onboarding_items WHERE staff_profile_id=${profileId}::uuid AND required AND completed_at IS NULL`.execute(db);
    const accountItem = await db.selectFrom('staff_onboarding_items').select('required').where('staff_profile_id', '=', profile.id)
      .where('item_key', '=', 'account_access').executeTakeFirst();
    const nextStatus = remaining.rows[0]!.count === 0 && (profile.user_id || accountItem?.required === false) ? "active" : "onboarding";
    const losesCoverageEligibility = profile.status === "active" && nextStatus !== "active";
    const correlationId = losesCoverageEligibility ? randomUUID() : null;
    let coverageInput: CoverageReconciliationInput | null = null;
    let coveragePreparation: { model_event_ids: string[] } | null = null;
    if (losesCoverageEligibility) {
      // Profile eligibility and timetable substitution truth share the same
      // school schedule lock. Bootstrap retained accepted evidence while the
      // actor endpoint is still eligible, then let the prospective reconciler
      // close only future accepted cover after the authoritative status write.
      const range = (await sql<{ today: string; last_date: string }>`SELECT
          (now() AT TIME ZONE school.timezone)::date::text AS today,
          GREATEST(
            (now() AT TIME ZONE school.timezone)::date,
            COALESCE((SELECT max(substitution.duty_date)
              FROM staff_timetable_substitutions substitution
              WHERE substitution.school_id=school.id
                AND substitution.replacement_staff_profile_id=${profileId}::uuid
                AND substitution.state='effective'
                AND substitution.duty_date>=(now() AT TIME ZONE school.timezone)::date),
              (now() AT TIME ZONE school.timezone)::date)
          )::text AS last_date
        FROM schools school WHERE school.id=${schoolId}::uuid`.execute(db)).rows[0]!;
      coverageInput = {
        school_id: schoolId,
        from: range.today,
        to: range.last_date,
        actor_user_id: user.id,
        correlation_id: correlationId!,
        cause: {
          kind: "staff_profile_eligibility_changed",
          source_domain: "staff_operations",
          source_record_id: profileId,
          source_revision: profile.revision + 1,
        },
      };
      coveragePreparation = await this.coverage.prepareEffectiveCoverageProjection(
        db,
        coverageInput,
      );
    }
    const updated = await db.updateTable("staff_profiles").set({ status: nextStatus, updated_by: user.id, updated_at: executionNow() }).where("id", "=", profileId).returningAll().executeTakeFirstOrThrow();
    if(nextStatus==='active' && updated.user_id) {
      if(!this.identity) throw new ConflictException('The reviewed app identity path is unavailable.');
      await linkAcceptedStaffAccount(db,this.identity,{school_id:schoolId,person_id:updated.person_id,user_id:updated.user_id,
        actor_user_id:user.id,at:executionNow().toISOString()});
    }
    if (coverageInput && updated.revision !== coverageInput.cause.source_revision) {
      throw new ConflictException("The staff eligibility revision changed while coverage was being prepared.");
    }
    const coverageReceipt = coverageInput
      ? await this.coverage.reconcileEffectiveCoverage(db, coverageInput)
      : null;
    await this.audit(db, user, schoolId, "staff.onboarding.updated", profileId, {
      ...("items" in data
        ? { items: changes.map(item => ({ item_key: byId.get(item.item_id)!.item_key, completed: item.completed })) }
        : { item_key: byId.get(data.item_id)!.item_key, completed: data.completed }),
      revision: updated.revision,
      previous_status: profile.status,
      status: updated.status,
      correlation_id: correlationId,
      coverage_preparation: coveragePreparation,
      coverage_reconciliation: coverageReceipt,
    });
    const audience = await this.activeMemberAudience(db, schoolId, ["admin"]);
    await this.enqueueStaffProjectionUpdate(db, {
      mutation: "onboarding_updated",
      schoolId,
      aggregateId: profileId,
      revision: updated.revision,
      audienceUserIds: [...audience, ...(profile.user_id ? [profile.user_id] : [])],
      metadata: { status: updated.status },
    });
    const person = await db.selectFrom('school_people').select(['first_name','last_name','contact_email','contact_phone'])
      .where('school_id','=',schoolId).where('id','=',updated.person_id).executeTakeFirstOrThrow();
    return { ...updated,first_name:person.first_name,last_name:person.last_name,email:person.contact_email,phone:person.contact_phone,
      coverage_reconciliation: coverageReceipt };
  }

  async createResponsibility(user: AuthUser, schoolId: string, body: unknown) {
    const data = assignmentInput.parse(body);
    if (data.ends_on && data.ends_on < data.starts_on) throw new BadRequestException("End date cannot be before the start date.");
    if (Boolean(data.starts_at) !== Boolean(data.ends_at) || (data.starts_at && data.ends_at && data.ends_at <= data.starts_at)) throw new BadRequestException("Add a valid start and end time together.");
    return this.db.transaction().execute(async (db) => {
      await this.principal(user, schoolId, db);
      const type = await db.selectFrom("staff_responsibility_types").selectAll().where("id", "=", data.responsibility_type_id).where("school_id", "=", schoolId).where("is_active", "=", true).executeTakeFirst();
      if (!type) throw new NotFoundException("This work type is not available.");
      if(["assessment","trip","restricted_care"].includes(type.context_kind))throw new BadRequestException("Assign this person in the assessment, journey or restricted-care planning screen. A free-text duty cannot grant that access.");
      const profile = await db.selectFrom("staff_profiles").selectAll().where("id", "=", data.staff_profile_id).where("school_id", "=", schoolId).where("status", "=", "active").executeTakeFirst();
      if (!profile) throw new BadRequestException("Choose an active staff member.");
      if (!profile.user_id) throw new BadRequestException("Complete account onboarding before assigning work.");
      if (data.backup_staff_profile_id) {
        const backup = await db.selectFrom("staff_profiles").select(["id", "user_id"]).where("id", "=", data.backup_staff_profile_id).where("school_id", "=", schoolId).where("status", "=", "active").executeTakeFirst();
        if (!backup?.user_id) throw new BadRequestException("Choose an active backup staff member.");
      }
      if (type.scope_kind === "class_section" && (!data.class_section_id || data.event_id)) throw new BadRequestException("Choose only a class scope for this work.");
      if (type.scope_kind === "event" && (!data.event_id || data.class_section_id || data.subject_id)) throw new BadRequestException("Choose only an event scope for this work.");
      if (["school", "scheduled_duty"].includes(type.scope_kind) && (data.class_section_id || data.event_id)) throw new BadRequestException("This work does not use a class or event scope.");
      if (type.scope_kind === "scheduled_duty" && (!data.ends_on || !data.starts_at || !data.ends_at)) throw new BadRequestException("Dated duties need an end date and time window.");
      if (data.class_section_id && !(await db.selectFrom("class_sections").select("id").where("id", "=", data.class_section_id).where("school_id", "=", schoolId).executeTakeFirst())) throw new BadRequestException("Choose a class in this school.");
      if (data.subject_id && !(await db.selectFrom("subjects").select("id").where("id", "=", data.subject_id).where("school_id", "=", schoolId).executeTakeFirst())) throw new BadRequestException("Choose a subject in this school.");
      if (data.event_id && !(await db.selectFrom("campus_events").select("id").where("id", "=", data.event_id).where("school_id", "=", schoolId).executeTakeFirst())) throw new BadRequestException("Choose an event in this school.");
      const duplicate = await sql`SELECT 1 FROM staff_responsibility_assignments WHERE school_id=${schoolId}::uuid
        AND responsibility_type_id=${type.id}::uuid AND staff_profile_id=${profile.id}::uuid AND status IN ('offered','active')
        AND class_section_id IS NOT DISTINCT FROM ${data.class_section_id}::uuid AND subject_id IS NOT DISTINCT FROM ${data.subject_id}::uuid
        AND event_id IS NOT DISTINCT FROM ${data.event_id}::uuid
        AND daterange(starts_on,COALESCE(ends_on,'infinity'::date),'[]') && daterange(${data.starts_on}::date,COALESCE(${data.ends_on}::date,'infinity'::date),'[]') LIMIT 1`.execute(db);
      if (duplicate.rows.length) throw new ConflictException("This work is already assigned for the selected dates.");
      const status = type.requires_acceptance ? "offered" : "active";
      const assignment = await db.insertInto("staff_responsibility_assignments").values({
        school_id: schoolId, responsibility_type_id: type.id, staff_profile_id: profile.id,
        class_section_id: data.class_section_id, subject_id: data.subject_id, event_id: data.event_id,
        scope_label: data.scope_label, location: data.location, starts_on: data.starts_on, ends_on: data.ends_on,
        starts_at: data.starts_at, ends_at: data.ends_at, status, notes: data.notes, assigned_by: user.id,
        backup_staff_profile_id: data.backup_staff_profile_id, responded_at: status === "active" ? executionNow() : null,
        revoked_by: null, revoked_at: null,
      }).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_responsibility_audits").values({ school_id: schoolId, assignment_id: assignment.id, actor_id: user.id, action: status === "active" ? "activated" : "offered", from_status: null, to_status: status }).execute();
      const admins = await sql<{ user_id: string }>`SELECT user_id FROM school_memberships WHERE school_id=${schoolId}::uuid AND role='admin' AND is_active`.execute(db);
      const audience = [...admins.rows.map((row) => row.user_id), ...(profile.user_id ? [profile.user_id] : [])];
      const eventId = await this.enqueue(db, schoolId, assignment.id, `staff.responsibility.${status}`, audience, status === "offered" && profile.user_id ? [profile.user_id] : [], status === "offered" ? {
        kind: "general",
        title: "New work assignment",
        body: `${type.name} needs your response.`,
        staff_link: `/areas/responsibilities/mine?assignment=${assignment.id}&assignment_revision=${assignment.revision}`,
        attention_eligible: true,
        attention_portal: "teacher",
        attention_module: "responsibilities",
        attention_source_kind: "responsibility_offer",
        attention_source_id: assignment.id,
        attention_source_revision: assignment.revision,
        attention_topic_key: `staff-responsibility:${assignment.id}`,
        attention_subject_label: type.name,
      } : null, { school_id: schoolId, status, revision: assignment.revision, responsibility_type: type.code }, "staff_responsibility");
      if (status === "active" && profile.user_id !== user.id) {
        await recordOperationalNotification(db, eventId, [profile.user_id], {
          title: "New work assignment",
          body: "Open My assignments to see your new responsibility.",
          link: `/areas/responsibilities/mine?assignment=${assignment.id}&assignment_revision=${assignment.revision}`,
        });
      }
      await this.audit(db, user, schoolId, `staff.responsibility.${status}`, assignment.id, { responsibility_type: type.code, staff_profile_id: profile.id });
      return assignment;
    });
  }

  async respondResponsibility(user: AuthUser, schoolId: string, assignmentId: string, body: unknown) {
    uuid.parse(assignmentId);
    const data = z.object({ decision: z.enum(["accepted", "declined"]), note: z.string().trim().max(500).default(""), expected_revision: z.number().int().positive() }).parse(body);
    return this.db.transaction().execute(async (db) => {
      await this.membership(user, schoolId, ["staff"], db);
      const result = await sql<any>`SELECT assignment.*,type.name AS type_name,type.code AS type_code,profile.user_id
        FROM staff_responsibility_assignments assignment JOIN staff_responsibility_types type ON type.id=assignment.responsibility_type_id
        JOIN staff_profiles profile ON profile.id=assignment.staff_profile_id
        WHERE assignment.id=${assignmentId}::uuid AND assignment.school_id=${schoolId}::uuid
          AND profile.user_id=${user.id}::uuid AND profile.status='active' FOR UPDATE`.execute(db);
      const assignment = result.rows[0];
      if (!assignment) throw new NotFoundException();
      if (assignment.status !== "offered" || assignment.revision !== data.expected_revision) throw new ConflictException("This offer changed. Refresh before responding.");
      if (data.decision === "declined" && data.note.length < 4) throw new BadRequestException("Add a short reason when declining.");
      const status = data.decision === "accepted" ? "active" : "declined";
      const updated = await db.updateTable("staff_responsibility_assignments").set({ status, responded_at: executionNow(), response_note: data.note, updated_at: executionNow() }).where("id", "=", assignmentId).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_responsibility_audits").values({ school_id: schoolId, assignment_id: assignmentId, actor_id: user.id, action: data.decision, from_status: "offered", to_status: status, note: data.note }).execute();
      const admins = await sql<{ user_id: string }>`SELECT user_id FROM school_memberships WHERE school_id=${schoolId}::uuid AND role='admin' AND is_active`.execute(db);
      await this.enqueue(db, schoolId, assignmentId, `staff.responsibility.${data.decision}`, [user.id, ...admins.rows.map((row) => row.user_id)], admins.rows.map((row) => row.user_id), {
        kind: "general",
        title: `Work assignment ${data.decision}`,
        body: `${assignment.type_name} was ${data.decision}.`,
        admin_link: `/more/setup/responsibilities/${assignment.staff_profile_id}?assignment=${assignmentId}&assignment_revision=${updated.revision}`,
        attention_eligible: true,
        attention_portal: "principal",
        attention_module: "staff",
        attention_source_kind: "responsibility_response",
        attention_source_id: assignmentId,
        attention_source_revision: updated.revision,
        attention_topic_key: `staff-responsibility:${assignmentId}`,
        attention_subject_label: assignment.type_name,
      }, { school_id: schoolId, status, revision: updated.revision }, "staff_responsibility");
      await this.audit(db, user, schoolId, `staff.responsibility.${data.decision}`, assignmentId, { note: data.note });
      return updated;
    });
  }

  async revokeResponsibility(user: AuthUser, schoolId: string, assignmentId: string, body: unknown) {
    uuid.parse(assignmentId);
    const data = z.object({ reason: z.string().trim().min(4).max(500), expected_revision: z.number().int().positive() }).parse(body);
    return this.db.transaction().execute(async (db) => {
      await this.principal(user, schoolId, db);
      const assignment = await db.selectFrom("staff_responsibility_assignments").selectAll().where("id", "=", assignmentId).where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
      if (!assignment) throw new NotFoundException();
      if (!["offered", "active"].includes(assignment.status) || assignment.revision !== data.expected_revision) throw new ConflictException("This work assignment changed. Refresh before ending it.");
      const updated = await db.updateTable("staff_responsibility_assignments").set({ status: "revoked", revoked_by: user.id, revoked_at: executionNow(), revocation_reason: data.reason, updated_at: executionNow() }).where("id", "=", assignmentId).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_responsibility_audits").values({ school_id: schoolId, assignment_id: assignmentId, actor_id: user.id, action: "revoked", from_status: assignment.status, to_status: "revoked", note: data.reason }).execute();
      await this.audit(db, user, schoolId, "staff.responsibility.revoked", assignmentId, { reason: data.reason });
      const holder=(await sql<{user_id:string|null;first_name:string;last_name:string}>`SELECT profile.user_id,
        person.first_name AS first_name,person.last_name AS last_name
        FROM staff_profiles profile LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
        WHERE profile.id=${assignment.staff_profile_id}::uuid AND profile.school_id=${schoolId}::uuid`.execute(db)).rows[0];
      await this.enqueue(db,schoolId,assignmentId,"staff.access.updated",[user.id,...(holder?.user_id?[holder.user_id]:[])],holder?.user_id?[holder.user_id]:[],holder?.user_id?{
        kind:"general",
        title:"Work assignment ended",
        body:data.reason,
        staff_link:`/areas/responsibilities/mine?assignment=${assignmentId}&assignment_revision=${updated.revision}`,
        attention_eligible:true,
        attention_portal:"teacher",
        attention_module:"responsibilities",
        attention_source_kind:"responsibility_revocation",
        attention_source_id:assignmentId,
        attention_source_revision:updated.revision,
        attention_topic_key:`staff-responsibility:${assignmentId}`,
        attention_subject_label:`${holder.first_name} ${holder.last_name}`.trim(),
      }:null,{school_id:schoolId,revision:updated.revision,status:updated.status},"staff_responsibility");
      return updated;
    });
  }

  async savePolicy(user: AuthUser, schoolId: string, body: unknown, policyId?: string) {
    if (policyId) uuid.parse(policyId);
    await this.principal(user, schoolId);
    const data = policyInput.parse(body);
    return this.db.transaction().execute(async (db) => {
      await this.principal(user, schoolId, db);
      if (!policyId) {
        const created = await db.insertInto("staff_leave_policies").values({
          school_id: schoolId, academic_year: data.academic_year, code: data.code, name: data.name,
          annual_allowance: data.annual_allowance.toFixed(2), carry_forward_limit: data.carry_forward_limit.toFixed(2),
          requires_document_after_days: data.requires_document_after_days?.toFixed(2) ?? null,
          is_paid: data.is_paid, is_statutory: data.is_statutory, is_active: data.is_active, updated_by: user.id,
        }).returningAll().executeTakeFirstOrThrow();
        await this.audit(db, user, schoolId, "staff.leave_policy.created", created.id);
        const audience = await this.activeMemberAudience(db, schoolId, ["admin", "staff"]);
        await this.enqueueStaffProjectionUpdate(db, {
          mutation: "leave_policy_created",
          schoolId,
          aggregateId: created.id,
          revision: created.revision,
          audienceUserIds: audience,
          metadata: { academic_year: created.academic_year, active: created.is_active },
        });
        return created;
      }
      if (!data.expected_revision) throw new BadRequestException("Refresh this policy before editing it.");
      const updated = await db.updateTable("staff_leave_policies").set({
        name: data.name, annual_allowance: data.annual_allowance.toFixed(2), carry_forward_limit: data.carry_forward_limit.toFixed(2),
        requires_document_after_days: data.requires_document_after_days?.toFixed(2) ?? null,
        is_paid: data.is_paid, is_statutory: data.is_statutory, is_active: data.is_active, updated_by: user.id, updated_at: executionNow(),
      }).where("id", "=", policyId).where("school_id", "=", schoolId).where("revision", "=", data.expected_revision).returningAll().executeTakeFirst();
      if (!updated) throw new ConflictException("This policy changed. Refresh and review the latest values.");
      await this.audit(db, user, schoolId, "staff.leave_policy.updated", updated.id, { revision: updated.revision });
      const audience = await this.activeMemberAudience(db, schoolId, ["admin", "staff"]);
      await this.enqueueStaffProjectionUpdate(db, {
        mutation: "leave_policy_updated",
        schoolId,
        aggregateId: updated.id,
        revision: updated.revision,
        audienceUserIds: audience,
        metadata: { academic_year: updated.academic_year, active: updated.is_active },
      });
      return updated;
    });
  }

  async adjustBalance(user: AuthUser, schoolId: string, body: unknown) {
    await this.principal(user, schoolId);
    const data = z.object({ staff_profile_id: uuid, policy_id: uuid, days: z.coerce.number().min(-366).max(366).refine((value) => value !== 0), reason: z.string().trim().min(8).max(500) }).parse(body);
    return this.db.transaction().execute(async (db) => {
      await this.principal(user, schoolId, db);
      const profile = await db.selectFrom("staff_profiles").select(["id", "user_id"])
        .where("id", "=", data.staff_profile_id).where("school_id", "=", schoolId).executeTakeFirst();
      const policy = await db.selectFrom("staff_leave_policies").select("id")
        .where("id", "=", data.policy_id).where("school_id", "=", schoolId).executeTakeFirst();
      if (!profile || !policy) throw new BadRequestException("Choose a staff member and leave policy from this school.");
      const adjustment = await db.insertInto("staff_leave_balance_adjustments").values({ school_id: schoolId, staff_profile_id: data.staff_profile_id, policy_id: data.policy_id, days: data.days.toFixed(2), reason: data.reason, recorded_by: user.id }).returningAll().executeTakeFirstOrThrow();
      await this.audit(db, user, schoolId, "staff.leave_balance.adjusted", adjustment.id, { staff_profile_id: data.staff_profile_id, policy_id: data.policy_id, days: data.days, reason: data.reason });
      const audience = await this.activeMemberAudience(db, schoolId, ["admin"]);
      await this.enqueueStaffProjectionUpdate(db, {
        mutation: "leave_balance_adjusted",
        schoolId,
        aggregateId: adjustment.id,
        revision: 1,
        audienceUserIds: [...audience, ...(profile.user_id ? [profile.user_id] : [])],
        metadata: { staff_profile_id: profile.id, policy_id: policy.id },
      });
      return adjustment;
    });
  }

  private async readLeaveAffectedWork(db: Transaction<Database>, window: {
    school_id: string; staff_profile_id: string; teacher_user_id: string | null;
    starts_on: string; ends_on: string; portion: "full_day" | "first_half" | "second_half";
  }, revisions: { staff_profile_revision: number; policy_revision: number }) {
    const school = await db.selectFrom("schools").select("timezone").where("id", "=", window.school_id).executeTakeFirstOrThrow();
    const result = await staffLeaveAffectedWork(window).execute(db);
    const total = result.rows[0]?.total ?? 0;
    return { state: total ? "ready" as const : "empty" as const, as_of: executionNow().toISOString(), time_zone: school.timezone,
      starts_on: window.starts_on, ends_on: window.ends_on, portion: window.portion, ...revisions,
      scope: "published_timetable_and_dated_responsibilities" as const,
      items: result.rows.map(row => ({ id: row.id, kind: row.kind, date: row.date, starts_at: row.starts_at, ends_at: row.ends_at,
        title: row.title, location: row.location, class_label: row.class_label,
        ...(row.time_zone ? { time_zone: row.time_zone } : {}),
        source: { kind: row.source_kind, id: row.source_id, revision: row.source_revision, version: row.source_version } })),
      total, truncated: total > result.rows.length,
      limitations: ["Only published timetable classes and active dated duties used by leave cover are included.",
        "This is a preview, not approval or a cover assignment. Work is checked again when leave is approved."] };
  }

  async leaveImpact(user: AuthUser, schoolId: string, body: unknown) {
    const data = leaveImpactInput.parse(body);
    if (data.ends_on < data.starts_on) throw new BadRequestException("Leave end date cannot be before the start date.");
    if (data.portion !== "full_day" && data.starts_on !== data.ends_on) throw new BadRequestException("Half-day leave must use one date.");
    const span = (Date.parse(`${data.ends_on}T00:00:00.000Z`) - Date.parse(`${data.starts_on}T00:00:00.000Z`)) / 86_400_000 + 1;
    if (span > 93) throw new BadRequestException("Preview up to 93 calendar days at a time. This does not change the leave policy.");
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async db => {
      await this.membership(user, schoolId, ["staff"], db);
      const profile = await db.selectFrom("staff_profiles").select(["id", "person_id", "revision"]).where("school_id", "=", schoolId)
        .where("user_id", "=", user.id).where("status", "!=", "inactive").executeTakeFirst();
      if (!profile) throw new NotFoundException("Your active staff profile is not ready.");
      const identity = await this.identity?.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
      if (!identity?.acting || identity.person_id !== profile.person_id) throw new ForbiddenException("A current linked campus person is required to preview your work.");
      const policy = await db.selectFrom("staff_leave_policies").select(["id", "academic_year", "revision"]).where("school_id", "=", schoolId)
        .where("id", "=", data.policy_id).where("is_active", "=", true).executeTakeFirst();
      if (!policy) throw new NotFoundException("This leave policy is not available.");
      const term = await sql`SELECT 1 FROM academic_terms WHERE school_id=${schoolId}::uuid AND academic_year=${policy.academic_year} AND period_kind='teaching'
        AND ${data.starts_on}::date BETWEEN starts_on AND ends_on AND ${data.ends_on}::date BETWEEN starts_on AND ends_on LIMIT 1`.execute(db);
      if (!term.rows.length) throw new BadRequestException("Choose dates within the policy academic year.");
      return this.readLeaveAffectedWork(db, { school_id: schoolId, staff_profile_id: profile.id, teacher_user_id: user.id, ...data }, {
        staff_profile_revision: profile.revision, policy_revision: policy.revision,
      });
    });
  }

  async requestLeave(user: AuthUser, schoolId: string, body: unknown) {
    const data = requestLeaveInput.parse(body);
    const { command_id: commandId, ...commandInput } = data;
    const requestHash = staffLeaveCommandHash("submit", null, commandInput);
    return this.db.transaction().execute(async (db) => {
      await this.membership(user, schoolId, ["staff"], db);
      const prior = await this.priorLeaveCommand<Record<string, unknown>>(db, schoolId, user.id, commandId, "submit", requestHash);
      if (prior) return prior.result;
      if (data.ends_on < data.starts_on) throw new BadRequestException("Leave end date cannot be before the start date.");
      if (data.portion !== "full_day" && data.starts_on !== data.ends_on) throw new BadRequestException("Half-day leave must use one date.");
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${schoolId}:${user.id}`},0))`.execute(db);
      const profile = await db.selectFrom("staff_profiles as profile")
        .leftJoin("school_people as person", join => join.onRef("person.id", "=", "profile.person_id").onRef("person.school_id", "=", "profile.school_id"))
        .selectAll("profile").select([sql<string>`person.first_name`.as("first_name"),sql<string>`person.last_name`.as("last_name")])
        .where("profile.school_id", "=", schoolId).where("profile.user_id", "=", user.id).where("profile.status", "!=", "inactive").executeTakeFirst();
      if (!profile) throw new NotFoundException("Your active staff profile is not ready.");
      const policy = await db.selectFrom("staff_leave_policies").selectAll().where("id", "=", data.policy_id).where("school_id", "=", schoolId).where("is_active", "=", true).executeTakeFirst();
      if (!policy) throw new NotFoundException("This leave policy is not available.");
      const term = await sql`SELECT 1 FROM academic_terms WHERE school_id=${schoolId}::uuid AND academic_year=${policy.academic_year} AND period_kind='teaching'
        AND ${data.starts_on}::date BETWEEN starts_on AND ends_on AND ${data.ends_on}::date BETWEEN starts_on AND ends_on LIMIT 1`.execute(db);
      if (!term.rows.length) throw new BadRequestException("Choose dates within the policy academic year.");
      const overlap = await sql`SELECT 1 FROM staff_leave_requests WHERE staff_profile_id=${profile.id}::uuid AND status IN ('submitted','approved')
        AND daterange(starts_on,ends_on,'[]') && daterange(${data.starts_on}::date,${data.ends_on}::date,'[]') LIMIT 1`.execute(db);
      if (overlap.rows.length) throw new ConflictException("A pending or approved leave request already covers these dates.");
      const counted = await sql<{ days: string }>`SELECT CASE WHEN ${data.portion} <> 'full_day' THEN 0.5::numeric ELSE count(*)::numeric END AS days
        FROM generate_series(${data.starts_on}::date,${data.ends_on}::date,interval '1 day') day
        WHERE extract(isodow FROM day) <> 7 AND NOT EXISTS (
          SELECT 1 FROM school_calendar_days calendar WHERE calendar.school_id=${schoolId}::uuid AND calendar.date=day::date AND NOT calendar.is_instructional
        )`.execute(db);
      const requestedDays = Number(counted.rows[0]?.days ?? 0);
      if (requestedDays <= 0) throw new BadRequestException("The selected dates contain no working days.");
      if (requestedDays > 62) throw new BadRequestException("One request cannot exceed 62 working days. Contact the school office for extended leave.");
      const totals = await sql<{ used: string; pending: string; adjustments: string }>`SELECT
        COALESCE((SELECT sum(requested_days) FROM staff_leave_requests WHERE staff_profile_id=${profile.id}::uuid AND policy_id=${policy.id}::uuid AND status='approved'),0) AS used,
        COALESCE((SELECT sum(requested_days) FROM staff_leave_requests WHERE staff_profile_id=${profile.id}::uuid AND policy_id=${policy.id}::uuid AND status='submitted'),0) AS pending,
        COALESCE((SELECT sum(days) FROM staff_leave_balance_adjustments WHERE staff_profile_id=${profile.id}::uuid AND policy_id=${policy.id}::uuid),0) AS adjustments`.execute(db);
      const available = Number(policy.annual_allowance) + Number(totals.rows[0]!.adjustments) - Number(totals.rows[0]!.used) - Number(totals.rows[0]!.pending);
      if (requestedDays > available) throw new BadRequestException(`Only ${available.toFixed(1)} days are available under ${policy.name}.`);
      const occurredAt = executionNow();
      const decisionOwner = await this.staffLeaveModel.resolveDecisionOwner(
        db,
        schoolId,
        occurredAt,
      );
      const request = await db.insertInto("staff_leave_requests").values({ school_id: schoolId, staff_profile_id: profile.id, policy_id: policy.id, starts_on: data.starts_on, ends_on: data.ends_on, portion: data.portion, requested_days: requestedDays.toFixed(2), reason: data.reason, handover_note: data.handover_note }).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_leave_request_audits").values({ school_id: schoolId, request_id: request.id, actor_id: user.id, action: "submitted", from_status: null, to_status: "submitted" }).execute();
      const outboxEventId = await this.enqueue(db, schoolId, request.id, "staff.leave.submitted", [user.id, decisionOwner.user_id], [decisionOwner.user_id], {
        kind: "leave",
        title: "Staff leave needs review",
        body: `${profile.first_name} ${profile.last_name} requested ${requestedDays} day${requestedDays === 1 ? "" : "s"}.`,
        link: `/work/staff-leave?school=${schoolId}&request=${request.id}&request_revision=${request.revision}`,
        attention_eligible: true,
        attention_portal: "principal",
        attention_module: "staff",
        attention_source_kind: "staff_leave_review",
        attention_source_id: request.id,
        attention_source_revision: request.revision,
        attention_topic_key: `staff-leave-review:${request.id}`,
        attention_subject_label: `${profile.first_name} ${profile.last_name}`.trim(),
      }, { school_id: schoolId, status: request.status, revision: request.revision });
      const coordination = await this.staffLeaveModel.publishSubmitted(db, {
        school_id: schoolId,
        actor_user_id: user.id,
        request: { ...request, staff_profile_revision: profile.revision },
        source_outbox_event_id: outboxEventId,
        command_id: commandId,
        occurred_at: occurredAt.toISOString(),
        decision_owner: decisionOwner,
      });
      await this.audit(db, user, schoolId, "staff.leave.submitted", request.id, {
        requested_days: requestedDays,
        policy_id: policy.id,
        command_id: commandId,
        source_outbox_event_id: outboxEventId,
        correlation_id: commandId,
        coordination_event_id: coordination.event_id,
        behaviour_version_id: coordination.behaviour_version_id,
        subscription_id: coordination.subscription_id,
        decision_rule_id: decisionOwner.rule.id,
        decision_appointment_id: decisionOwner.appointment.id,
      });
      await this.saveLeaveCommand(db, schoolId, user.id, commandId, "submit", request.id, requestHash, request, outboxEventId, {
        correlation_id: commandId,
        causation_event_id: null,
        authority_receipt: decisionOwner as unknown as Record<string, unknown>,
        coordination_receipt: coordination as unknown as Record<string, unknown>,
      });
      return request;
    });
  }

  async rerouteLeave(user: AuthUser, schoolId: string, requestId: string, body: unknown) {
    uuid.parse(requestId);
    const data = rerouteLeaveInput.parse(body), { command_id: commandId, ...material } = data;
    const hash = staffLeaveCommandHash("reroute", requestId, material);
    return this.db.transaction().execute(async db => {
      await this.membership(user, schoolId, ["admin", "staff"], db);
      const prior = await this.priorLeaveCommand<Record<string, unknown>>(db, schoolId, user.id, commandId, "reroute", hash);
      if (prior) return prior.result;
      const request = await db.selectFrom("staff_leave_requests").selectAll().where("school_id", "=", schoolId).where("id", "=", requestId).forUpdate().executeTakeFirst();
      if (!request) throw new NotFoundException();
      const profile = await db.selectFrom("staff_profiles").select(["user_id", "revision"]).where("school_id", "=", schoolId)
        .where("id", "=", request.staff_profile_id).executeTakeFirstOrThrow();
      const at = executionNow(), owner = await this.staffLeaveModel.resolveDecisionOwner(db, schoolId, at);
      if (profile.user_id !== user.id && owner.user_id !== user.id) throw new ForbiddenException("Only the requester or current leave reviewer may send this request to its current reviewer.");
      if (request.status !== "submitted" || request.revision !== data.expected_revision) throw new ConflictException("Only the latest pending leave request can be sent for review.");
      const previous = await this.leaveSubmissionTrace(db, schoolId, requestId);
      if (previous.source_revision !== request.revision) throw new ConflictException("The retained leave-review revision needs review before it can be transferred.");
      if (previous.original_owner_user_id === owner.user_id && previous.original_owner_person_id === owner.person.id
        && (!previous.expires_at || Date.parse(previous.expires_at) > at.getTime())) throw new ConflictException("This leave request is already with its current reviewer.");
      if (!await this.staffLeaveModel.deliveryReady(db, schoolId, owner, at.toISOString())) throw new ConflictException("The current leave reviewer must confirm delivery before this request can be sent.");
      const capability = "staff_leave:reroute";
      const command = await this.commandGateway.prepareDomainCommand(db, { school_id: schoolId, actor_user_id: user.id,
        command_type: "staff.leave.reroute", handler_key: "staff_operations.leave_reroute", handler_version: 1, source_domain: "staff_operations",
        target: { kind: "staff_leave_request", domain: "staff_operations", domain_id: request.id, label: "Staff leave request",
          lifecycle_state: "active", source_revision: request.revision, metadata: {} }, current_revision: request.revision, expected_revision: data.expected_revision,
        capability, purpose: "explicitly_transfer_pending_leave_review", requested_at: at.toISOString(), correlation_id: previous.correlation_id,
        causation_id: previous.causation_event_id, idempotency_key: `staff-leave-reroute:${user.id}:${commandId}`,
        operating_rule_version_ref: `governance-decision:${owner.rule.id}:${owner.rule.revision}`,
        configuration_refs: [{ kind: "governance_rule", ref: owner.rule.id, version: String(owner.rule.revision) },
          { kind: "appointment", ref: owner.appointment.id, version: String(owner.appointment.revision) }],
        authority_attestation: { evaluator_domain: "staff_operations", decision: "allowed",
          reason_codes: [profile.user_id === user.id ? "native_leave_requester" : "current_governance_leave_reviewer", "explicit_review_transfer"],
          authority_source_refs: [{ requester_user_id: profile.user_id, staff_profile_id: request.staff_profile_id,
            current_reviewer_user_id: owner.user_id, governance_rule_id: owner.rule.id, appointment_id: owner.appointment.id }],
          operating_rule_refs: [{ rule_id: owner.rule.id, revision: owner.rule.revision }], valid_until: null },
        safe_context: { request_id: request.id, previous_message_id: previous.message_id, reviewer_user_id: owner.user_id, payload_hash: hash } });
      if (command.status !== "ready") throw new ConflictException("This leave-review transfer already completed. Refresh its latest status.");
      const updated = await db.updateTable("staff_leave_requests").set({ revision: request.revision + 1, updated_at: at })
        .where("school_id", "=", schoolId).where("id", "=", request.id).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_leave_request_audits").values({ school_id: schoolId, request_id: request.id, actor_id: user.id,
        action: "rerouted", from_status: "submitted", to_status: "submitted", note: "Explicitly sent to the current authorized leave reviewer." }).execute();
      const audience = [...new Set([user.id, owner.user_id, previous.original_owner_user_id, ...(profile.user_id ? [profile.user_id] : [])])];
      const outboxId = await this.enqueue(db, schoolId, request.id, "staff.leave.submitted", audience, [owner.user_id], {
        kind: "leave", title: "Staff leave needs review", body: "A pending leave request was sent to its current reviewer.",
        link: `/work/staff-leave?school=${schoolId}&request=${request.id}&request_revision=${updated.revision}`,
        attention_eligible: true, attention_portal: "principal", attention_module: "staff", attention_source_kind: "staff_leave_review",
        attention_source_id: request.id, attention_source_revision: updated.revision, attention_topic_key: `staff-leave-review:${request.id}`,
      }, { school_id: schoolId, status: "submitted", revision: updated.revision, action: "review_rerouted", source_command_id: command.command_id,
        refresh: ["staff-operations", "workspace", "requests", "attention"] });
      const coordination = await this.staffLeaveModel.publishSubmitted(db, { school_id: schoolId, actor_user_id: user.id,
        request: { ...updated, staff_profile_revision: profile.revision }, source_outbox_event_id: outboxId, command_id: commandId,
        occurred_at: at.toISOString(), decision_owner: owner, reroute: { correlation_id: previous.correlation_id,
          previous_event_id: previous.causation_event_id, previous_message_id: previous.message_id, source_command_id: command.command_id } });
      const supersession = await this.staffLeaveModel.supersedeReview(db, { school_id: schoolId, command_id: command.command_id,
        request_id: request.id, previous_revision: previous.source_revision, previous_event_id: previous.causation_event_id,
        previous_message_id: previous.message_id, resulting_event_id: coordination.event_id, correlation_id: previous.correlation_id,
        occurred_at: at.toISOString(), capability });
      const outcome = await this.commandGateway.completeDomainCommand(db, { school_id: schoolId, command_id: command.command_id,
        terminal_state: "accepted", code: "staff_leave_review_rerouted", explanation: "The pending leave request was explicitly transferred to its current authorized reviewer.",
        resulting_revision: updated.revision, domain_event_id: outboxId, metadata: { reviewer_user_id: owner.user_id, previous_message_id: previous.message_id,
          message_id: coordination.message_ids[0], supersession_outcome_id: supersession?.outcome_id ?? null }, completed_at: at.toISOString() });
      await this.audit(db, user, schoolId, "staff.leave.rerouted", request.id, { command_id: commandId, model_command_id: command.command_id,
        model_command_outcome_id: outcome.outcome_id, previous_reviewer_user_id: previous.original_owner_user_id, reviewer_user_id: owner.user_id,
        correlation_id: previous.correlation_id, causation_event_id: previous.causation_event_id, source_outbox_event_id: outboxId });
      await this.saveLeaveCommand(db, schoolId, user.id, commandId, "reroute", request.id, hash, updated, outboxId, {
        correlation_id: previous.correlation_id, causation_event_id: previous.causation_event_id,
        authority_receipt: owner as unknown as Record<string, unknown>, coordination_receipt: coordination as unknown as Record<string, unknown> });
      return updated;
    });
  }

  async decideLeave(user: AuthUser, schoolId: string, requestId: string, body: unknown) {
    uuid.parse(requestId);
    const data = decideLeaveInput.parse(body);
    const { command_id: commandId, ...commandInput } = data;
    const requestHash = staffLeaveCommandHash("decide", requestId, commandInput);
    return this.db.transaction().execute(async (db) => {
      await this.membership(user, schoolId, ["admin", "staff"], db);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${schoolId}`},0))`.execute(db);
      const prior = await this.priorLeaveCommand<Record<string, unknown>>(db, schoolId, user.id, commandId, "decide", requestHash);
      if (prior) return prior.result;
      const occurredAt = executionNow();
      const decisionAuthority = await this.staffLeaveModel.assertDecisionAuthority(
        db,
        schoolId,
        user.id,
        occurredAt,
      );
      if (!await this.staffLeaveModel.deliveryReady(db, schoolId, decisionAuthority, occurredAt.toISOString()))
        throw new ConflictException("The current leave reviewer must confirm review-request delivery before deciding.");
      const request = await db.selectFrom("staff_leave_requests").selectAll().where("id", "=", requestId).where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
      if (!request) throw new NotFoundException();
      if (request.status !== "submitted") throw new ConflictException("This leave request has already been decided.");
      if (request.revision !== data.expected_revision) throw new ConflictException("This request changed. Refresh before deciding.");
      if (data.decision === "rejected" && data.note.length < 4) throw new BadRequestException("Add a short reason when declining leave.");
      const submissionTrace = await this.leaveSubmissionTrace(db, schoolId, request.id);
      if (submissionTrace.original_owner_user_id !== decisionAuthority.user_id || submissionTrace.original_owner_person_id !== decisionAuthority.person.id
        || submissionTrace.source_revision !== request.revision) {
        throw new ConflictException(
          "The staff-leave decision owner changed after submission. Send this request to its current reviewer before deciding.",
        );
      }
      const preparedCommand = await this.commandGateway.prepareDomainCommand(db, {
        school_id: schoolId,
        actor_user_id: user.id,
        command_type: "staff.leave.decide",
        handler_key: "staff_operations.leave_decide",
        handler_version: 1,
        source_domain: "staff_operations",
        target: {
          kind: "staff_leave_request",
          domain: "staff_operations",
          domain_id: request.id,
          label: "Staff leave request",
          lifecycle_state: "active",
          source_revision: request.revision,
          metadata: {},
        },
        current_revision: request.revision,
        expected_revision: data.expected_revision,
        capability: "staff_leave:decide",
        purpose: "decide_staff_leave",
        requested_at: occurredAt.toISOString(),
        correlation_id: submissionTrace.correlation_id,
        causation_id: submissionTrace.causation_event_id,
        idempotency_key: `staff-leave-decide:${commandId}`,
        operating_rule_version_ref: `governance-decision:${decisionAuthority.rule.id}:${decisionAuthority.rule.revision}`,
        configuration_refs: [
          { kind: "governance_rule", ref: decisionAuthority.rule.id, version: String(decisionAuthority.rule.revision) },
          { kind: "appointment", ref: decisionAuthority.appointment.id, version: String(decisionAuthority.appointment.revision) },
        ],
        authority_attestation: {
          evaluator_domain: "governance",
          decision: "allowed",
          reason_codes: ["current_governance_officeholder"],
          authority_source_refs: decisionAuthority.sources.map((source) => ({
            source_id: source.id,
            revision: source.revision,
            verification_state: source.verification_state,
          })),
          operating_rule_refs: [{
            rule_id: decisionAuthority.rule.id,
            revision: decisionAuthority.rule.revision,
            appointment_id: decisionAuthority.appointment.id,
            appointment_revision: decisionAuthority.appointment.revision,
          }],
          valid_until: null,
        },
        safe_context: { decision: data.decision, request_id: request.id },
      });
      if (preparedCommand.status !== "ready") {
        throw new ConflictException("This leave decision was already completed through the campus command gateway.");
      }
      const profile = await db.selectFrom("staff_profiles").selectAll().where("id", "=", request.staff_profile_id).executeTakeFirstOrThrow();
      if (data.decision === "approved") {
        const policy = await db.selectFrom("staff_leave_policies").selectAll().where("id", "=", request.policy_id).executeTakeFirstOrThrow();
        const totals = await sql<{ used: string; adjustments: string }>`SELECT
          COALESCE((SELECT sum(requested_days) FROM staff_leave_requests WHERE staff_profile_id=${profile.id}::uuid AND policy_id=${policy.id}::uuid AND status='approved'),0) AS used,
          COALESCE((SELECT sum(days) FROM staff_leave_balance_adjustments WHERE staff_profile_id=${profile.id}::uuid AND policy_id=${policy.id}::uuid),0) AS adjustments`.execute(db);
        const available = Number(policy.annual_allowance) + Number(totals.rows[0]!.adjustments) - Number(totals.rows[0]!.used);
        if (Number(request.requested_days) > available) throw new ConflictException("The leave balance changed and is no longer sufficient.");
      }
      const updated = await db.updateTable("staff_leave_requests").set({ status: data.decision, revision: request.revision + 1, decided_by: user.id, decided_at: executionNow(), decision_note: data.note, updated_at: executionNow() }).where("id", "=", request.id).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_leave_request_audits").values({ school_id: schoolId, request_id: request.id, actor_id: user.id, action: data.decision, from_status: request.status, to_status: data.decision, note: data.note }).execute();
      if (data.decision === "approved") await this.createCoverageTasks(db, user.id, schoolId, request, profile);
      const coverage = data.decision === "approved"
        ? await sql<{ affected: number }>`SELECT count(*)::int AS affected FROM staff_coverage_tasks WHERE leave_request_id=${request.id}::uuid`.execute(db)
        : await staffLeaveAffectedCount({ school_id: schoolId, staff_profile_id: profile.id, teacher_user_id: profile.user_id,
          starts_on: request.starts_on, ends_on: request.ends_on, portion: request.portion }).execute(db);
      const coverageCount = coverage.rows[0]?.affected ?? 0;
      const audience = [decisionAuthority.user_id, ...(profile.user_id ? [profile.user_id] : [])];
      const outboxEventId = await this.enqueue(db, schoolId, request.id, `staff.leave.${data.decision}`, audience, profile.user_id ? [profile.user_id] : [], {
        kind: "leave",
        title: `Leave ${data.decision}`,
        body: data.decision === "approved" ? `${request.requested_days} day(s) approved. ${coverageCount} ${coverageCount === 1 ? "activity needs" : "activities need"} coverage.` : data.note,
        staff_link: `/areas/responsibilities/leave?request=${request.id}`,
        attention_eligible: true,
        attention_school_id: schoolId,
        attention_portal: "teacher",
        attention_module: "leave",
        attention_source_kind: "staff_leave_decision",
        attention_source_id: request.id,
        attention_source_revision: updated.revision,
        attention_topic_key: `staff-leave:${request.id}`,
      }, {
        school_id: schoolId,
        status: updated.status,
        revision: updated.revision,
        affected_periods: coverageCount,
        refresh: ["principal.staff", "teacher.leave", "principal.timetable", "notifications", "attention"],
      });
      const coordination = await this.staffLeaveModel.recordDecisionResponse(db, {
        school_id: schoolId,
        actor_user_id: user.id,
        decision: data.decision,
        message_id: submissionTrace.message_id,
        request_id: request.id,
        source_revision: request.revision,
        resulting_revision: updated.revision,
        affected_periods: coverageCount,
        source_outbox_event_id: outboxEventId,
        correlation_id: submissionTrace.correlation_id,
        command_id: commandId,
        occurred_at: occurredAt.toISOString(),
        decision_authority: decisionAuthority,
      });
      const gatewayOutcome = await this.commandGateway.completeDomainCommand(db, {
        school_id: schoolId,
        command_id: preparedCommand.command_id,
        terminal_state: "accepted",
        code: `staff_leave_${data.decision}`,
        explanation: data.decision === "approved"
          ? "The Staff domain approved the current leave-request revision."
          : "The Staff domain rejected the current leave-request revision.",
        resulting_revision: updated.revision,
        domain_event_id: outboxEventId,
        metadata: {
          affected_periods: coverageCount,
          message_outcome_id: coordination.outcome_id,
        },
        completed_at: executionNow().toISOString(),
      });
      const result = { ...updated, affected_periods: coverageCount };
      await this.audit(db, user, schoolId, `staff.leave.${data.decision}`, request.id, {
        requested_days: request.requested_days,
        affected_periods: coverageCount,
        note: data.note,
        command_id: commandId,
        source_outbox_event_id: outboxEventId,
        correlation_id: submissionTrace.correlation_id,
        causation_event_id: submissionTrace.causation_event_id,
        message_id: coordination.message_id,
        message_outcome_id: coordination.outcome_id,
        decision_rule_id: decisionAuthority.rule.id,
        decision_appointment_id: decisionAuthority.appointment.id,
        model_command_id: preparedCommand.command_id,
        model_command_outcome_id: gatewayOutcome.outcome_id,
        authority_receipt_id: preparedCommand.authority_receipt_id,
      });
      await this.saveLeaveCommand(db, schoolId, user.id, commandId, "decide", request.id, requestHash, result, outboxEventId, {
        correlation_id: submissionTrace.correlation_id,
        causation_event_id: submissionTrace.causation_event_id,
        authority_receipt: decisionAuthority as unknown as Record<string, unknown>,
        coordination_receipt: coordination as unknown as Record<string, unknown>,
      });
      return result;
    });
  }

  async assignCoverage(user: AuthUser, schoolId: string, taskId: string, body: unknown) {
    uuid.parse(taskId);
    const data = z.object({ replacement_staff_profile_id: uuid, note: z.string().trim().max(500).default(""), expected_revision: z.number().int().positive() }).parse(body);
    return this.db.transaction().execute(async (db) => {
      await this.principal(user, schoolId, db);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${schoolId}`},0))`.execute(db);
      const task = await db.selectFrom("staff_coverage_tasks").selectAll().where("id", "=", taskId).where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
      if (!task) throw new NotFoundException();
      if (!["open", "declined", "offered"].includes(task.status) || task.revision !== data.expected_revision) throw new ConflictException("This cover task changed. Refresh before assigning it.");
      const replacement = await db.selectFrom("staff_profiles").selectAll().where("id", "=", data.replacement_staff_profile_id).where("school_id", "=", schoolId).where("status", "=", "active").executeTakeFirst();
      if (!replacement?.user_id) throw new BadRequestException("Choose an active staff member with account access.");
      if (replacement.id === task.absent_staff_profile_id) throw new BadRequestException("The absent staff member cannot cover their own duty.");
      const availability = (await staffCoverageConflicts(schoolId,task.id,replacement.id,true).execute(db)).rows[0];
      if (!availability) throw new ConflictException("The cover task or replacement changed. Refresh before assigning it.");
      if (availability.leave) throw new ConflictException("This staff member has approved leave at that time.");
      if (availability.schedule || availability.cover) throw new ConflictException("This staff member already has a class or cover duty at that time.");
      const busyPeople = await this.coverageOffers.requiredActivityPeople(db, schoolId, task.id);
      if (busyPeople.includes(replacement.person_id)) throw new ConflictException("This staff member is required at another scheduled activity.");
      const action = task.replacement_staff_profile_id ? "reassigned" : "offered";
      const previousRecipient = task.status === "offered" && task.replacement_staff_profile_id
        ? await db.selectFrom("staff_profiles").select("user_id").where("school_id", "=", schoolId)
          .where("id", "=", task.replacement_staff_profile_id).executeTakeFirst() : null;
      const updated = await db.updateTable("staff_coverage_tasks").set({ replacement_staff_profile_id: replacement.id, status: "offered", assigned_by: user.id, offered_at: executionNow(), responded_at: null, response_note: data.note, updated_at: executionNow() }).where("id", "=", task.id).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_coverage_task_audits").values({ school_id: schoolId, task_id: task.id, actor_id: user.id, action, from_status: task.status, to_status: "offered", note: data.note }).execute();
      const offeredEvent = await this.enqueue(db, schoolId, task.id, "staff.coverage.offered", [user.id, replacement.user_id, ...(previousRecipient?.user_id ? [previousRecipient.user_id] : [])], [replacement.user_id], {
        kind: "general",
        title: "Cover duty offered",
        body: `${task.title} on ${task.duty_date} needs your response.`,
        staff_link: staffCoverageHref(task.id, updated.revision),
        attention_eligible: true,
        attention_portal: "teacher",
        attention_module: "responsibilities",
        attention_source_kind: "coverage_offer",
        attention_source_id: task.id,
        attention_source_revision: updated.revision,
        attention_topic_key: `staff-coverage:${task.id}`,
        attention_subject_label: task.title,
      }, { school_id: schoolId, status: "offered", revision: updated.revision, duty_date: task.duty_date }, "staff_coverage_task");
      if (task.status === "offered") await this.coverageOffers.closeCurrentOffer(db, {
        school_id: schoolId, task_id: task.id, state: "cancelled", source_outbox_event_id: offeredEvent,
        occurred_at: executionNow().toISOString(), explanation: "An administrator replaced this offer with a new reviewed assignment.",
      });
      await this.audit(db, user, schoolId, `staff.coverage.${action}`, task.id, { replacement_staff_profile_id: replacement.id });
      return updated;
    });
  }

  async respondCoverage(user: AuthUser, schoolId: string, taskId: string, body: unknown) {
    uuid.parse(taskId);
    const data = respondCoverageInput.parse(body);
    const { command_id: commandId, ...commandInput } = data;
    const requestHash = staffCoverageCommandHash("respond", taskId, commandInput);
    return this.db.transaction().execute(async (db) => {
      await this.membership(user, schoolId, ["staff"], db);
      // Serialize acceptance with timetable publication, dated plans, closures,
      // and membership deactivation so exact-source validation cannot race.
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${schoolId}`},0))`.execute(db);
      const prior = await this.priorCoverageCommand<Record<string, unknown>>(
        db, schoolId, user.id, commandId, taskId, requestHash,
      );
      if (prior) return prior;
      const result = await sql<any>`SELECT task.*,profile.user_id,profile.person_id AS replacement_person_id,person.first_name AS first_name,
          person.last_name AS last_name,
          absent.user_id AS absent_user_id
        FROM staff_coverage_tasks task
        JOIN staff_profiles profile ON profile.id=task.replacement_staff_profile_id
        JOIN staff_profiles absent ON absent.id=task.absent_staff_profile_id
        LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=task.school_id
        WHERE task.id=${taskId}::uuid AND task.school_id=${schoolId}::uuid
          AND profile.user_id=${user.id}::uuid AND profile.status='active' FOR UPDATE OF task,profile,absent`.execute(db);
      const task = result.rows[0];
      if (!task) throw new NotFoundException();
      if (task.status !== "offered" || task.revision !== data.expected_revision) throw new ConflictException("This cover offer changed. Refresh before responding.");
      if (data.decision === "declined" && data.note.length < 4) throw new BadRequestException("Add a short reason when declining cover.");
      const offerBinding = await this.coverageOffers.currentResponseBinding(db, {
        school_id: schoolId,
        task_id: task.id,
        task_revision: task.revision,
        selected_staff_profile_id: task.replacement_staff_profile_id,
        selected_user_id: task.user_id,
      });

      let substitutionId: string | null = null;
      let scheduleProvenance: Record<string, unknown> = {
        effective_timetable: false,
        reason: "non_schedule_duty",
      };
      let sourceSchedule: EffectiveCoverageSource | null = null;

      if (data.decision === "accepted" && task.source_schedule_id) {
        if (!task.class_section_id || !task.period_number || !task.starts_at || !task.ends_at) {
          throw new ConflictException("This cover offer has incomplete timetable provenance.");
        }
        sourceSchedule = (await sql<EffectiveCoverageSource>`SELECT
            schedule.id,schedule.class_section_id,schedule.subject_id,schedule.period_number,
            schedule.starts_at::text,schedule.ends_at::text,schedule.teacher_user_id,
            schedule.occurrence_key,schedule.source_kind,schedule.source_record_id,
            schedule.source_revision,schedule.source_version,schedule.title,
            schedule.slot_type,schedule.room,school.timezone,
            concat('Class ',section.grade,section.section) AS class_label,
            subject.name AS subject_name,subject.code AS subject_code,
            space.id AS space_id,space.name AS space_name,space.revision AS space_revision
          FROM planned_school_schedule_v2(${schoolId}::uuid,${task.duty_date}::date) schedule
          JOIN schools school ON school.id=${schoolId}::uuid
          JOIN class_sections section ON section.id=schedule.class_section_id
            AND section.school_id=${schoolId}::uuid
          LEFT JOIN subjects subject ON subject.id=schedule.subject_id
          LEFT JOIN schedule_periods recurring_period
            ON schedule.source_kind='published_timetable' AND recurring_period.id=schedule.id
            AND recurring_period.version_id=schedule.source_record_id
          LEFT JOIN day_plan_periods dated_period
            ON schedule.source_kind='daily_plan' AND dated_period.id=schedule.id
              AND dated_period.school_id=${schoolId}::uuid AND dated_period.plan_id=schedule.source_record_id
              AND dated_period.version=schedule.source_version
          LEFT JOIN timetable_slots legacy_period
            ON schedule.source_kind='legacy_timetable' AND legacy_period.id=schedule.id
          LEFT JOIN campus_spaces space ON space.school_id=${schoolId}::uuid
            AND space.id=COALESCE(dated_period.space_id,recurring_period.space_id,legacy_period.space_id)
          WHERE schedule.id=${task.source_schedule_id}::uuid
            AND schedule.class_section_id=${task.class_section_id}::uuid
            AND schedule.period_number=${task.period_number}
            AND schedule.starts_at=${task.starts_at}::time
            AND schedule.ends_at=${task.ends_at}::time
            AND NOT schedule.cancelled
          LIMIT 1`.execute(db)).rows[0] ?? null;
        if (!sourceSchedule || sourceSchedule.teacher_user_id !== task.absent_user_id
          || sourceSchedule.subject_id !== task.subject_id) {
          throw new ConflictException("The timetable occurrence changed after this cover was offered. Ask the coordinator to review it again.");
        }

        substitutionId = randomUUID();
        scheduleProvenance = {
          effective_timetable: true,
          occurrence_key: sourceSchedule.occurrence_key,
          source_kind: sourceSchedule.source_kind,
          source_record_id: sourceSchedule.source_record_id,
          source_revision: sourceSchedule.source_revision,
          source_version: sourceSchedule.source_version,
          source_schedule_id: sourceSchedule.id,
          original_teacher_user_id: sourceSchedule.teacher_user_id,
          replacement_teacher_user_id: task.user_id,
        };
      }

      if (data.decision === "accepted") {
        const availability = (await staffCoverageConflicts(schoolId,task.id,task.replacement_staff_profile_id,false).execute(db)).rows[0];
        if (!availability || availability.leave || availability.schedule || availability.cover) {
          throw new ConflictException("This cover can no longer be accepted because the replacement is unavailable at that time.");
        }
        const busyPeople = await this.coverageOffers.requiredActivityPeople(db, schoolId, task.id);
        if (busyPeople.includes(task.replacement_person_id)) {
          throw new ConflictException("This cover can no longer be accepted because the replacement is required at another scheduled activity.");
        }
      }

      const updated = await db.updateTable("staff_coverage_tasks").set({ status: data.decision, responded_at: executionNow(), response_note: data.note, updated_at: executionNow() }).where("id", "=", task.id).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_coverage_task_audits").values({ school_id: schoolId, task_id: task.id, actor_id: user.id, action: data.decision, from_status: "offered", to_status: data.decision, note: data.note }).execute();

      if (substitutionId && sourceSchedule) {
        await sql`INSERT INTO staff_timetable_substitutions(
            id,school_id,coverage_task_id,class_section_id,subject_id,duty_date,
            period_number,starts_at,ends_at,source_schedule_id,source_occurrence_key,
            source_kind,source_record_id,source_revision,source_version,
            original_teacher_user_id,replacement_staff_profile_id,
            replacement_teacher_user_id,coverage_task_revision,accepted_by,accepted_at
          ) VALUES(
            ${substitutionId}::uuid,${schoolId}::uuid,${task.id}::uuid,
            ${sourceSchedule.class_section_id}::uuid,${sourceSchedule.subject_id}::uuid,
            ${task.duty_date}::date,${sourceSchedule.period_number},
            ${sourceSchedule.starts_at}::time,${sourceSchedule.ends_at}::time,
            ${sourceSchedule.id}::uuid,${sourceSchedule.occurrence_key},
            ${sourceSchedule.source_kind},${sourceSchedule.source_record_id}::uuid,
            ${sourceSchedule.source_revision},${sourceSchedule.source_version},
            ${sourceSchedule.teacher_user_id}::uuid,
            ${task.replacement_staff_profile_id}::uuid,${task.user_id}::uuid,
            ${updated.revision},${user.id}::uuid,${updated.responded_at}
          )`.execute(db);
      }

      const admins = await sql<{ user_id: string }>`SELECT user_id FROM school_memberships WHERE school_id=${schoolId}::uuid AND role='admin' AND is_active`.execute(db);
      const outboxEventId = await this.enqueue(db, schoolId, task.id, `staff.coverage.${data.decision}`, [user.id, ...admins.rows.map((row) => row.user_id)], admins.rows.map((row) => row.user_id), {
        kind: "general",
        title: `Cover duty ${data.decision}`,
        body: `${task.first_name} ${task.last_name} ${data.decision} ${task.title}.`,
        admin_link: `/areas/responsibilities/coverage?section=leave&coverage=${task.id}&coverage_revision=${updated.revision}`,
        attention_eligible: true,
        attention_portal: "principal",
        attention_module: "staff",
        attention_source_kind: "coverage_response",
        attention_source_id: task.id,
        attention_source_revision: updated.revision,
        attention_topic_key: `staff-coverage:${task.id}`,
        attention_subject_label: `${task.first_name} ${task.last_name}`.trim(),
      }, {
        school_id: schoolId,
        status: data.decision,
        revision: updated.revision,
        substitution_id: substitutionId,
        effective_timetable: Boolean(substitutionId),
        ...(substitutionId ? scheduleProvenance : {}),
        refresh: substitutionId ? [
          "staff-operations", "requests", "attention", "teacher.home",
          "teacher.attendance", "principal.home", "principal.timetable",
          "student.home", "student.timetable", "parent.home", "parent.timetable",
          "calendar", "campus-view",
        ] : ["staff-operations", "requests", "attention", "teacher.home", "principal.home"],
      }, "staff_coverage_task");
      if (substitutionId) {
        await sql`UPDATE staff_timetable_substitutions
          SET effective_event_id=${outboxEventId}::uuid
          WHERE id=${substitutionId}::uuid AND school_id=${schoolId}::uuid`.execute(db);
      }
      if (substitutionId && sourceSchedule) {
        const dailyPlan = sourceSchedule.source_kind === "daily_plan";
        const scheduleDomain = dailyPlan ? "day_plan" : "timetable";
        const scheduleDomainId = dailyPlan
          ? `${sourceSchedule.source_record_id}:${sourceSchedule.source_version}`
          : sourceSchedule.source_kind === "published_timetable"
            ? sourceSchedule.source_record_id
            : `legacy:${sourceSchedule.source_record_id}`;
        const periodDomainId = dailyPlan
          ? `${sourceSchedule.id}:${sourceSchedule.source_version}`
          : sourceSchedule.id;
        const projection = await this.temporal.recordAcceptedScheduleSubstitution(db, {
          school_id: schoolId,
          actor_user_id: user.id,
          substitution_id: substitutionId,
          coverage_task_id: task.id,
          coverage_task_revision: updated.revision,
          source_outbox_event_id: outboxEventId,
          occurrence_key: sourceSchedule.occurrence_key,
          source_kind: sourceSchedule.source_kind,
          source_schedule_id: sourceSchedule.id,
          source_record_id: sourceSchedule.source_record_id,
          source_revision: sourceSchedule.source_revision,
          source_version: sourceSchedule.source_version,
          schedule: {
            kind: "schedule",
            domain: scheduleDomain,
            domain_id: scheduleDomainId,
            label: dailyPlan
              ? `${sourceSchedule.class_label} plan for ${task.duty_date}`
              : `${sourceSchedule.class_label} timetable`,
            lifecycle_state: "active",
            source_revision: sourceSchedule.source_revision,
            metadata: { source_kind: sourceSchedule.source_kind },
          },
          period: {
            kind: "schedule_period",
            domain: scheduleDomain,
            domain_id: periodDomainId,
            label: sourceSchedule.title,
            lifecycle_state: "active",
            source_revision: sourceSchedule.source_revision,
            metadata: { period_number: sourceSchedule.period_number },
          },
          class_section: {
            kind: "class",
            domain: "academic_structure",
            domain_id: sourceSchedule.class_section_id,
            label: sourceSchedule.class_label,
            lifecycle_state: "active",
            source_revision: 1,
            metadata: {},
          },
          subject: sourceSchedule.subject_id ? {
            kind: "subject",
            domain: "academic_structure",
            domain_id: sourceSchedule.subject_id,
            label: sourceSchedule.subject_name ?? sourceSchedule.subject_code ?? sourceSchedule.title,
            lifecycle_state: "active",
            source_revision: 1,
            metadata: { code: sourceSchedule.subject_code },
          } : null,
          space: sourceSchedule.space_id ? {
            kind: "space",
            domain: "campus_topology",
            domain_id: sourceSchedule.space_id,
            label: sourceSchedule.space_name ?? sourceSchedule.room,
            lifecycle_state: "active",
            source_revision: sourceSchedule.space_revision ?? 1,
            metadata: {},
          } : null,
          duty_date: String(task.duty_date),
          period_number: sourceSchedule.period_number,
          starts_at: sourceSchedule.starts_at,
          ends_at: sourceSchedule.ends_at,
          title: sourceSchedule.title,
          slot_type: sourceSchedule.slot_type,
          room_snapshot: sourceSchedule.room,
          original_teacher_user_id: sourceSchedule.teacher_user_id!,
          replacement_teacher_user_id: task.user_id,
          accepted_at: new Date(updated.responded_at!).toISOString(),
          correlation_id: commandId,
        });
        if (projection.projection_status !== "applied") {
          throw new ConflictException(
            "The timetable changed while this cover was being accepted. Refresh and ask the coordinator to offer it again.",
          );
        }
        scheduleProvenance = {
          ...scheduleProvenance,
          campus_model_event_id: projection.event_id,
          campus_model_projection_status: projection.projection_status,
          campus_model_replayed: projection.replayed,
        };
      }
      const coordinationOutcome = offerBinding
        ? await this.coverageOffers.recordResponse(db, {
          school_id: schoolId,
          actor_user_id: user.id,
          task_id: task.id,
          decision: data.decision,
          source_task_revision: task.revision,
          resulting_task_revision: updated.revision,
          source_outbox_event_id: outboxEventId,
          command_id: commandId,
          occurred_at: new Date(updated.responded_at!).toISOString(),
          binding: offerBinding,
        })
        : null;
      const response = {
        ...updated,
        effective_substitution: substitutionId ? {
          id: substitutionId,
          ...scheduleProvenance,
        } : null,
      };
      const authorityReceipt = {
        authority_kind: offerBinding
          ? "exact_configured_coverage_offer_recipient"
          : "exact_manual_coverage_task_recipient",
        task_id: task.id,
        offered_revision: task.revision,
        replacement_staff_profile_id: task.replacement_staff_profile_id,
        recipient_user_id: user.id,
        ...(offerBinding ? {
          route_id: offerBinding.route_id,
          message_id: offerBinding.message_id,
          behaviour_version_id: offerBinding.behaviour_version_id,
          subscription_id: offerBinding.subscription_id,
          response_due_at: offerBinding.response_due_at,
          expires_at: offerBinding.expires_at,
          message_outcome_id: coordinationOutcome!.outcome_id,
        } : {}),
      };
      await this.audit(db, user, schoolId, `staff.coverage.${data.decision}`, task.id, {
        command_id: commandId,
        source_task_revision: task.revision,
        resulting_task_revision: updated.revision,
        source_outbox_event_id: outboxEventId,
        substitution_id: substitutionId,
        authority: authorityReceipt,
        schedule_provenance: scheduleProvenance,
      });
      await this.saveCoverageCommand(db, {
        school_id: schoolId,
        actor_id: user.id,
        command_id: commandId,
        decision: data.decision,
        target_task_id: task.id,
        request_hash: requestHash,
        source_task_revision: task.revision,
        resulting_task_revision: updated.revision,
        result: response,
        outbox_event_id: outboxEventId,
        substitution_id: substitutionId,
        authority_receipt: authorityReceipt,
        schedule_provenance: scheduleProvenance,
      });
      return response;
    });
  }

  async withdrawLeave(user: AuthUser, schoolId: string, requestId: string, body: unknown) {
    uuid.parse(requestId);
    const data = withdrawLeaveInput.parse(body);
    const { command_id: commandId, ...commandInput } = data;
    const requestHash = staffLeaveCommandHash("withdraw", requestId, commandInput);
    return this.db.transaction().execute(async (db) => {
      await this.membership(user, schoolId, ["staff"], db);
      const prior = await this.priorLeaveCommand<Record<string, unknown>>(db, schoolId, user.id, commandId, "withdraw", requestHash);
      if (prior) return prior.result;
      const request = await sql<{ id: string; revision: number; status: string; staff_profile_id: string }>`SELECT r.id,r.revision,r.status,r.staff_profile_id FROM staff_leave_requests r JOIN staff_profiles profile ON profile.id=r.staff_profile_id
        WHERE r.id=${requestId}::uuid AND r.school_id=${schoolId}::uuid AND profile.user_id=${user.id}::uuid FOR UPDATE`.execute(db);
      const current = request.rows[0];
      if (!current) throw new NotFoundException();
      if (current.status !== "submitted" || current.revision !== data.expected_revision) throw new ConflictException("Only the latest pending request can be withdrawn.");
      const occurredAt = executionNow();
      const submissionTrace = await this.leaveSubmissionTrace(db, schoolId, requestId);
      // A successor may have explicitly taken over review, so the native
      // requester need not be the latest protocol sender. Never impersonate it.
      const needsDomainClosure = submissionTrace.route_sender_user_id !== user.id;
      const withdrawalCommand = needsDomainClosure ? await this.commandGateway.prepareDomainCommand(db, {
        school_id: schoolId, actor_user_id: user.id, command_type: "staff.leave.withdraw", handler_key: "staff_operations.leave_withdraw",
        handler_version: 1, source_domain: "staff_operations", target: { kind: "staff_leave_request", domain: "staff_operations",
          domain_id: current.id, label: "Staff leave request", lifecycle_state: "active", source_revision: current.revision, metadata: {} },
        current_revision: current.revision, expected_revision: data.expected_revision, capability: "staff_leave:withdraw",
        purpose: "withdraw_own_pending_leave", requested_at: occurredAt.toISOString(), correlation_id: submissionTrace.correlation_id,
        causation_id: submissionTrace.causation_event_id, idempotency_key: `staff-leave-withdraw:${user.id}:${commandId}`,
        operating_rule_version_ref: "staff-leave:pending-requester-withdrawal:v1", configuration_refs: [],
        authority_attestation: { evaluator_domain: "staff_operations", decision: "allowed", reason_codes: ["native_pending_leave_requester"],
          authority_source_refs: [{ requester_user_id: user.id, staff_profile_id: current.staff_profile_id, request_id: current.id }],
          operating_rule_refs: [], valid_until: null }, safe_context: { request_id: current.id, payload_hash: requestHash } }) : null;
      if (withdrawalCommand && withdrawalCommand.status !== "ready") throw new ConflictException("This withdrawal already completed. Refresh the leave request.");
      if (needsDomainClosure && !this.attachmentJournal) throw new ConflictException("The leave withdrawal evidence service is unavailable.");
      const updated = await db.updateTable("staff_leave_requests").set({ status: "withdrawn", updated_at: executionNow() }).where("id", "=", requestId).returningAll().executeTakeFirstOrThrow();
      await db.insertInto("staff_leave_request_audits").values({ school_id: schoolId, request_id: requestId, actor_id: user.id, action: "withdrawn", from_status: "submitted", to_status: "withdrawn" }).execute();
      const outboxEventId = await this.enqueue(
        db,
        schoolId,
        requestId,
        "staff.leave.withdrawn",
        [user.id, submissionTrace.original_owner_user_id],
        [submissionTrace.original_owner_user_id],
        {
          kind: "leave",
          title: "Leave request withdrawn",
          body: "A pending staff leave request was withdrawn by its requester.",
          attention_eligible: false,
        },
        { school_id: schoolId, status: "withdrawn", revision: updated.revision,
          ...(withdrawalCommand ? { source_command_id: withdrawalCommand.command_id } : {}) },
      );
      let coordination;
      if (withdrawalCommand?.status === "ready") {
        const event = await this.attachmentJournal!.recordAcceptedEvent(db, { school_id: schoolId, source_outbox_event_id: outboxEventId,
          event_type: "staff.leave.withdrawn", subject: { kind: "staff_leave_request", domain: "staff_operations", domain_id: current.id,
            label: "Staff leave request", lifecycle_state: "active", source_revision: updated.revision, metadata: {} }, context: null,
          actor_user_id: user.id, occurred_at: occurredAt.toISOString(), effective_from: occurredAt.toISOString(), effective_until: null,
          source_domain: "staff_operations", source_record_id: current.id, source_revision: updated.revision,
          correlation_id: submissionTrace.correlation_id, causation_event_id: submissionTrace.causation_event_id,
          idempotency_key: `staff-leave-withdrawal-event:${withdrawalCommand.command_id}`, audience_user_ids: [user.id],
          payload: { request_id: current.id, status: "withdrawn", revision: updated.revision, source_command_id: withdrawalCommand.command_id } });
        const closed = await this.staffLeaveModel.supersedeReview(db, { school_id: schoolId, command_id: withdrawalCommand.command_id,
          request_id: current.id, previous_revision: submissionTrace.source_revision, previous_event_id: submissionTrace.causation_event_id,
          previous_message_id: submissionTrace.message_id, resulting_event_id: event.event_id, correlation_id: submissionTrace.correlation_id,
          occurred_at: occurredAt.toISOString(), capability: "staff_leave:withdraw" });
        await this.commandGateway.completeDomainCommand(db, { school_id: schoolId, command_id: withdrawalCommand.command_id,
          terminal_state: "accepted", code: "staff_leave_withdrawn", explanation: "The requester withdrew their own pending leave after an explicit review transfer.",
          resulting_revision: updated.revision, domain_event_id: outboxEventId, metadata: { message_id: submissionTrace.message_id }, completed_at: occurredAt.toISOString() });
        coordination = { event_id: event.event_id, message_id: submissionTrace.message_id, outcome_id: closed?.outcome_id ?? null };
      } else coordination = await this.staffLeaveModel.cancelSubmittedRequest(db, {
        school_id: schoolId,
        actor_user_id: user.id,
        message_id: submissionTrace.message_id,
        source_outbox_event_id: outboxEventId,
        command_id: commandId,
        occurred_at: occurredAt.toISOString(),
      });
      await this.audit(db, user, schoolId, "staff.leave.withdrawn", requestId, {
        command_id: commandId,
        source_outbox_event_id: outboxEventId,
        correlation_id: submissionTrace.correlation_id,
        causation_event_id: submissionTrace.causation_event_id,
        message_id: coordination.message_id,
        message_outcome_id: coordination.outcome_id,
        cancellation_authority: needsDomainClosure ? "native_pending_leave_requester" : "original_message_sender",
        original_recipient_user_id: submissionTrace.original_owner_user_id,
      });
      await this.saveLeaveCommand(db, schoolId, user.id, commandId, "withdraw", requestId, requestHash, updated, outboxEventId, {
        correlation_id: submissionTrace.correlation_id,
        causation_event_id: submissionTrace.causation_event_id,
        authority_receipt: {
          cancellation_authority: needsDomainClosure ? "native_pending_leave_requester" : "original_message_sender",
          requester_user_id: user.id,
          original_recipient_user_id: submissionTrace.original_owner_user_id,
          message_id: submissionTrace.message_id,
        },
        coordination_receipt: coordination as unknown as Record<string, unknown>,
      });
      return updated;
    });
  }
}
