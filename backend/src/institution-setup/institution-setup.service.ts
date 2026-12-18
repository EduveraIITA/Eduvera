import { assertCountryChange } from "../common/institution-country.js";
import { namedAcademicCalendarOptions, validateNamedCalendarDefault } from "../common/academic-teaching-periods.js";
import { academicCalendarDefaultChange, calendarDefaultsOn, calendarDefaultWrite } from "../common/academic-calendar-default.js";
import { classLabel } from '../common/class-label.js';
import { setupCsvSchema, type SetupCsv } from './topology-csv.contracts.js';
import { resourceTypeCreate, resourceTypeUpdate, type ResourceTypeCreate } from './resource-type.contracts.js';
import { campusSpaceKinds, isCampusHomeRoomKind } from './campus-space-kinds.js';
import { hostelEligibility } from '../facilities/accommodation/hostel-eligibility.js';
import { preventDiscardedWrite, recordRetainedWrite, retainedWriteState } from "./retained-write.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import { scopedInstitutionTerminology, presentationFormatLocale } from "../common/institution-presentation.contracts.js";
import { AuditService } from "../common/audit.service.js";
import type { AuthUser } from "../common/request.js";
import { CAMPUS_MODEL_CORE_PORT, type CampusModelCorePort } from "../campus-model-core/campus-model-core.port.js";
import { OBSERVATION_SOURCE_REGISTRY_PORT, type ObservationSource, type ObservationSourceRegistryPort } from "../campus-model-core/observation-source-registry.port.js";
import { DOMAIN_COMMAND_GATEWAY_PORT, type DomainCommandGatewayPort, type PreparedDomainCommand } from "../campus-model-core/domain-command-gateway.port.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { acceptedChangeProjectionHash } from "../campus-model-core/accepted-change-command.binding.js";
import type { AcceptedCampusModelChange, CampusModelEntitySnapshot, CampusModelRelationshipSnapshot } from "../campus-model-core/contracts.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { DOMAIN_COMMAND_RECEIPT_READ_PORT, type DomainCommandReceiptReadPort } from "../campus-model-core/domain-command-receipt-read.port.js";
import { institutionSchoolPermission } from "../roles/authorization.js";
import { lockCampusSpaceUse } from "../common/campus-space-use.js";
import { lendingItemInput,lendingItemPayloadHash,lendingCopyIds,lendingCopyTags,type LendingItemInput } from './lending-item.contracts.js';
import { approvedInstitutionTerminology, readInstitutionPresentation } from './institution-presentation.js';

type Db = DatabaseService | Transaction<Database>;
type Request = FastifyRequest & { requestId?: string };
type WriteContext = Pick<Request, "headers" | "requestId">;
type SourceReceipt = ObservationSource & { school_id: string; command_id?: string };
type ModelRef = { domain: string; domain_id: string };
interface ModelChange {
  target: ModelRef;
  entities: CampusModelEntitySnapshot[];
  relationships?: CampusModelRelationshipSnapshot[];
  expectedRevision?: number | null;
  resultingRevision?: number | null;
  safeContext?: Record<string, unknown>;
}
interface SetupEventInput {
  schoolId: string; actorId: string; action: string; targetType: string; targetId: string;
  metadata?: Record<string, unknown>; auditMetadata?: Record<string, unknown>; requestId?: string | undefined;
  model: ModelChange; eventId?: string; prepared?: PreparedDomainCommand; commandKey?: string;
  outcomeCode?: string;
  authorityEvidence?: string[];
  outcomeMetadata?: Record<string,unknown>;
}
const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max).default("");
const campusFields = {
  parent_campus_id: uuid.nullable().default(null), name: z.string().trim().min(2).max(160),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/),
  campus_type: z.enum(["main", "branch", "learning_centre", "virtual"]),
  status: z.enum(["active", "inactive"]).default("active"), is_primary: z.boolean().default(false),
  address_line: text(240), city: text(100), state: text(100), postal_code: text(16),
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Choose a valid country or territory.').nullable().optional(),
  format_locale: presentationFormatLocale.nullable().optional(),
  terminology: scopedInstitutionTerminology.optional(),
  default_calendar_id: uuid.nullable().optional(),
  calendar_default_change: academicCalendarDefaultChange,
  timezone: z.string().trim().min(3).max(80).refine(value => {
    try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
  }, "Choose a valid campus time zone."),
};
const campusCreate = z.object({ ...campusFields, timezone: campusFields.timezone.optional() }).strict();
const campusUpdate = z.object({ ...campusFields, timezone: campusFields.timezone.optional(), expected_revision: z.number().int().positive() }).strict();
const spaceFields = {
  campus_id: uuid, parent_space_id: uuid.nullable().default(null), name: z.string().trim().min(2).max(160),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
  kind: z.enum(campusSpaceKinds),
  capacity: z.number().int().positive().max(100000).nullable().default(null),
  exam_capacity: z.number().int().positive().max(100000).nullable().optional(),
  av_notes: z.string().trim().max(500).refine(value => !value.includes(String.fromCharCode(0))).nullable().optional(),
  hostel_eligibility: hostelEligibility.nullable().optional(),
  is_accessible: z.boolean().default(false), is_bookable: z.boolean().default(true),
  status: z.enum(["active", "inactive"]).default("active"),
};
const examCapacityFits = (data: { capacity: number | null; exam_capacity?: number | null | undefined }) =>
  data.exam_capacity == null || data.capacity == null || data.exam_capacity <= data.capacity;
const examCapacityMessage = "Exam seating cannot exceed the general room capacity.";
const hasHostelRulesOnlyOnHostel = (data: { kind: string; hostel_eligibility?: unknown }) => !data.hostel_eligibility || data.kind === 'hostel';
const hostelRuleMessage = { message: 'Eligibility rules belong to a hostel.', path: ['hostel_eligibility'] };
const spaceCreate = z.object(spaceFields).strict().refine(examCapacityFits, { message: examCapacityMessage, path: ["exam_capacity"] }).refine(hasHostelRulesOnlyOnHostel, hostelRuleMessage);
const quickSpaceCreate = z.object({ ...spaceFields, campus_id: uuid.optional(),
  create_campus_if_missing: z.literal(true), idempotency_key: uuid }).strict()
  .refine(examCapacityFits, { message: examCapacityMessage, path: ["exam_capacity"] }).refine(hasHostelRulesOnlyOnHostel, hostelRuleMessage);
const spaceUpdate = z.object({ ...spaceFields, expected_revision: z.number().int().positive() }).strict()
  .refine(examCapacityFits, { message: examCapacityMessage, path: ["exam_capacity"] }).refine(hasHostelRulesOnlyOnHostel, hostelRuleMessage);
const equipmentText = z.string().trim().min(1).max(120).refine(value => !value.includes(String.fromCharCode(0))).nullable().optional();
const equipmentDate = z.iso.date().refine(value => !value.startsWith('0000-')).nullable().optional();
const holdingFields = {
  campus_id: uuid, space_id: uuid.nullable().default(null), resource_type_id: uuid,
  name: z.string().trim().min(2).max(160), quantity: z.number().int().positive().max(1000000).default(1),
  asset_tag: z.string().trim().max(80).nullable().default(null), state: z.enum(["available", "unavailable", "retired"]).default("available"), notes: text(500),
  serial_number: equipmentText, manufacturer: equipmentText, model_name: equipmentText,
  next_inspection_on: equipmentDate, expires_on: equipmentDate, warranty_ends_on: equipmentDate, maintenance_contract_ends_on: equipmentDate,
};
const holdingCreate = z.object(holdingFields).strict();
const holdingUpdate = z.object({ ...holdingFields, expected_revision: z.number().int().positive() }).strict();
const placement = z.object({ campus_id: uuid, home_space_id: uuid.nullable().optional(), effective_from: z.string().date(), expected_current_revision: z.number().int().positive().nullable() }).strict();
const staffPlacement = placement.omit({ home_space_id: true });
const sourceCreate = z.object({
  kind: z.enum(["device", "integration"]), external_ref: z.string().trim().min(3).max(160),
  label: z.string().trim().min(2).max(200),
  capabilities: z.array(z.enum(["observe:attendance.capture", "observe:gate.movement"])).min(1).max(2),
  scope_type: z.enum(["institution", "campus", "space"]), scope_id: uuid.nullable().default(null), command_id: uuid.optional(),
}).strict().superRefine((value, context) => {
  if (value.scope_type !== "institution" && !value.scope_id) context.addIssue({ code: "custom", path: ["scope_id"], message: "Choose the campus or space this source can observe." });
});
const sourceState = z.object({ command_id: uuid.optional(), status: z.enum(["active", "suspended", "revoked"]), expected_revision: z.number().int().positive() }).strict();

@Injectable()
export class InstitutionSetupService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Inject(CAMPUS_MODEL_CORE_PORT) private readonly campusModel: CampusModelCorePort,
    @Inject(OBSERVATION_SOURCE_REGISTRY_PORT) private readonly observationSources: ObservationSourceRegistryPort,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commands: DomainCommandGatewayPort,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities: HumanAgentIdentityPort,
    @Optional() @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT) private readonly commandReceipts?: DomainCommandReceiptReadPort,
  ) {}

  private async requireAdmin(user: AuthUser, schoolId: string, db: Db = this.db) {
    const member = await db.selectFrom("school_memberships").select("id").where("school_id", "=", schoolId)
      .where("user_id", "=", user.id).where("role", "=", "admin").where("is_active", "=", true).executeTakeFirst();
    if (!member) throw new ForbiddenException("An active institution administrator membership is required.");
  }
  async discardSetupWrite(user: AuthUser, schoolId: string, rawId: string) {
    const id = uuid.parse(rawId);
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before discarding its request.");
    return this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      const scope = { schoolId, actorId: user.id, domain: "setup" as const, id };
      const state = await retainedWriteState(db, scope);
      if (state) return { id, status: state };
      await recordRetainedWrite(db, scope, "discarded");
      return { id, status: "discarded" as const };
    });
  }

  private async admitSetupWrite(db: Transaction<Database>, user: AuthUser, schoolId: string, request: WriteContext, replayable = false) {
    const header = request.headers?.["x-thatcampus-retained-action"];
    if (header === undefined) return;
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this institution before changing its setup.");
    const scope = { schoolId, actorId: user.id, domain: "setup" as const, id: uuid.parse(header) };
    const state = await retainedWriteState(db, scope);
    if (state === "committed" && replayable) return;
    if (state) throw new ConflictException({
      code: state === "discarded" ? "retained_write_discarded" : "retained_write_committed",
      message: state === "discarded" ? "This exact setup request was discarded." : "This exact setup request already saved. Refresh the current record.",
    });
    // The marker and the domain write commit or roll back together.
    await recordRetainedWrite(db, scope, "committed");
  }

  private async campus(schoolId: string, id: string, db: Db = this.db) {
    const row = await db.selectFrom("institution_campuses").selectAll().where("school_id", "=", schoolId).where("id", "=", id).executeTakeFirst();
    if (!row) throw new NotFoundException("Campus not found in this institution."); return row;
  }
  private async space(schoolId: string, campusId: string, id: string, db: Db = this.db) {
    const row = await db.selectFrom("campus_spaces").selectAll().where("school_id", "=", schoolId).where("campus_id", "=", campusId).where("id", "=", id).executeTakeFirst();
    if (!row) throw new NotFoundException("Space not found in the selected campus."); return row;
  }
  private acceptedChange(input: SetupEventInput, eventId: string): AcceptedCampusModelChange {
    return {
      ...(input.prepared ? { prepared_command_id: input.prepared.command_id, prepared_request_hash: input.prepared.request_hash } : {}),
      school_id: input.schoolId, actor_user_id: input.actorId, command_type: input.action,
      target: input.model.target, idempotency_key: input.commandKey ?? `campus-model:${eventId}`,
      correlation_id: input.requestId ?? randomUUID(), causation_id: null,
      expected_revision: input.model.expectedRevision ?? null, authority_evidence: input.authorityEvidence ?? ["active_institution_administrator"],
      operating_rule_version_ref: null, source_domain: "campus_topology", safe_context: input.model.safeContext ?? {},
      entities: input.model.entities, relationships: input.model.relationships ?? [],
      outcome: { code: input.outcomeCode ?? input.action, explanation: "The institution setup change was accepted.",
        resulting_revision: input.model.resultingRevision ?? null, metadata: input.outcomeMetadata ?? {} }, domain_event_id: eventId,
    };
  }
  private async setupEvent(db: Transaction<Database>, input: SetupEventInput) {
    await db.insertInto("institution_setup_audits").values({ school_id: input.schoolId, actor_id: input.actorId, action: input.action, target_type: input.targetType, target_id: input.targetId, metadata: { ...input.metadata, ...input.auditMetadata } }).execute();
    const audience = await db.selectFrom("school_memberships").select("user_id").where("school_id", "=", input.schoolId).where("role", "=", "admin").where("is_active", "=", true).execute();
    const event = await db.insertInto("event_outbox").values({ ...(input.eventId ? { id: input.eventId } : {}), school_id: input.schoolId, event_type: "institution.setup.updated", aggregate_type: input.targetType, aggregate_id: input.targetId,
      audience_user_ids: audience.map((item) => item.user_id), payload: { refresh: ["principal.administration"], action: input.action, ...input.metadata },
      idempotency_key: `institution-setup:${input.requestId ?? randomUUID()}:${input.action}:${input.targetId}` }).returning("id").executeTakeFirstOrThrow();
    await this.campusModel.recordAcceptedChange(db, this.acceptedChange(input, event.id));
  }

  private entity(input: CampusModelEntitySnapshot): CampusModelEntitySnapshot { return input; }
  private ref(domain: string, domainId: string): ModelRef { return { domain, domain_id: domainId }; }
  private relationship(input: CampusModelRelationshipSnapshot): CampusModelRelationshipSnapshot { return input; }
  private time(value: Date | string | null | undefined = executionNow()): string {
    return new Date(value ?? executionNow().getTime()).toISOString();
  }
  private async placementInstant(db: Db, date: string, timezone: string): Promise<string> {
    const boundary = (await sql<{ instant: Date }>`SELECT ${date}::date::timestamp AT TIME ZONE ${timezone} AS instant`.execute(db)).rows[0]!;
    return boundary.instant.toISOString();
  }
  private institutionEntity(row: { id: string; name: string }) {
    return this.entity({ kind: "institution", domain: "institutions", domain_id: row.id, label: row.name, lifecycle_state: "active", source_revision: 1, metadata: {} });
  }
  private campusEntity(row: { id: string; name: string; status: "active" | "inactive"; revision: number }) {
    return this.entity({ kind: "campus", domain: "campus_topology", domain_id: row.id, label: row.name, lifecycle_state: row.status, source_revision: row.revision, metadata: {} });
  }
  private spaceEntity(row: { id: string; name: string; status: "active" | "inactive"; revision: number; kind: string }) {
    return this.entity({ kind: "space", domain: "campus_topology", domain_id: row.id, label: row.name, lifecycle_state: row.status, source_revision: row.revision, metadata: { space_kind: row.kind } });
  }
  private resourceTypeEntity(row: { id: string; name: string; is_active: boolean; revision: number; category: string }) {
    return this.entity({ kind: "resource_type", domain: "campus_topology", domain_id: row.id, label: row.name, lifecycle_state: row.is_active ? "active" : "inactive", source_revision: row.revision, metadata: { category: row.category } });
  }
  private holdingEntity(row: { id: string; name: string; state: "available" | "unavailable" | "retired"; revision: number }) {
    return this.entity({ kind: "resource", domain: "campus_topology", domain_id: row.id, label: row.name, lifecycle_state: row.state === "retired" ? "retired" : "active", source_revision: row.revision, metadata: { availability: row.state } });
  }
  private classEntity(row: { id: string; grade: string; section: string; cohort_kind: string; revision: number }) {
    return this.entity({ kind: "class", domain: "academic_structure", domain_id: row.id, label: classLabel(row), lifecycle_state: "active", source_revision: row.revision, metadata: {} });
  }
  private staffEntity(row: { id: string; first_name: string; last_name: string; status: "onboarding" | "active" | "inactive"; revision: number }) {
    return this.entity({ kind: "staff", domain: "people", domain_id: row.id, label: `${row.first_name} ${row.last_name}`.trim(), lifecycle_state: row.status === "inactive" ? "inactive" : "active", source_revision: row.revision, metadata: {} });
  }
  private setRelationship(input: {
    type: string; source: ModelRef; target: ModelRef; effectiveFrom: string;
    sourceRecordId: string; sourceRevision: number; metadata?: Record<string, unknown>;
  }) {
    return this.relationship({ relation_type: input.type, source: input.source, target: input.target,
      operation: "set", effective_from: input.effectiveFrom, effective_until: null,
      source_domain: "campus_topology", source_record_id: input.sourceRecordId,
      source_revision: input.sourceRevision, replace_current: true, metadata: input.metadata ?? {} });
  }
  private clearRelationship(input: {
    type: string; source: ModelRef; effectiveFrom: string; sourceRecordId: string; sourceRevision: number;
  }) {
    return this.relationship({ relation_type: input.type, source: input.source, target: null,
      operation: "clear", effective_from: input.effectiveFrom, effective_until: null,
      source_domain: "campus_topology", source_record_id: input.sourceRecordId,
      source_revision: input.sourceRevision, replace_current: true, metadata: {} });
  }
  private async externalAudit(action: string, request: Request, user: AuthUser, schoolId: string, targetType: string, targetId: string) {
    await this.audit.record({ action, request, actorId: user.id, schoolId, targetType, targetId });
  }

  async memberPresentation(user: AuthUser, schoolId: string, campusId?: string) {
    uuid.parse(schoolId);
    if (campusId !== undefined) uuid.parse(campusId);
    if (!user.is_active || user.active_school_id !== schoolId) {
      throw new ForbiddenException("Open this institution to read its preferences.");
    }
    const result = await readInstitutionPresentation(this.db, schoolId, user.id, campusId);
    if (!result) throw new ForbiddenException("An active membership in this institution is required.");
    if (campusId && !result.preferences.campus_format) throw new NotFoundException("Campus preferences are unavailable.");
    return result.preferences;
  }

  async workspace(user: AuthUser, schoolId: string) {
    await this.requireAdmin(user, schoolId);
    const school = await this.db.selectFrom("schools").select(["id", "name", "code", "timezone", "institution_kind"]).where("id", "=", schoolId).executeTakeFirst();
    if (!school) throw new NotFoundException("Institution not found.");
    const [campuses, spaces, resourceTypes, holdings, classes, staff, history, activity, signals, observationSources, defaults, namedCalendars] = await Promise.all([
      this.db.selectFrom("institution_campuses").selectAll().where("school_id", "=", schoolId).orderBy("is_primary", "desc").orderBy("name").execute(),
      this.db.selectFrom("campus_spaces").selectAll().where("school_id", "=", schoolId).orderBy("name").execute(),
      this.db.selectFrom("campus_resource_types").selectAll().where("school_id", "=", schoolId).orderBy("name").execute(),
      this.db.selectFrom("campus_resource_holdings as holding").innerJoin("campus_resource_types as type", "type.id", "holding.resource_type_id")
        .select(["holding.id", "holding.school_id", "holding.campus_id", "holding.space_id", "holding.resource_type_id", "holding.name", "holding.quantity", "holding.asset_tag", "holding.state", "holding.notes", "holding.revision",
          "holding.serial_number", "holding.manufacturer", "holding.model_name", "holding.next_inspection_on",
          "holding.expires_on", "holding.warranty_ends_on", "holding.maintenance_contract_ends_on", "type.name as resource_type_name", "type.category", "type.icon_code", "type.tracking_mode", "type.unit_label"])
        .where("holding.school_id", "=", schoolId).orderBy("holding.name").execute(),
      sql<any>`SELECT section.id,section.grade,section.section,section.cohort_kind,section.academic_year,section.revision AS class_revision,
          placement.id AS placement_id,placement.campus_id,placement.home_space_id,placement.revision AS placement_revision,
          placement.effective_from,placement.effective_until,space.name AS home_space_name
        FROM class_sections section LEFT JOIN LATERAL (
          SELECT placement.* FROM class_campus_placements placement JOIN institution_campuses campus ON campus.id=placement.campus_id AND campus.school_id=placement.school_id
          WHERE placement.class_section_id=section.id AND placement.school_id=section.school_id AND placement.is_primary
            AND placement.effective_from<=(${executionNow()}::timestamptz AT TIME ZONE campus.timezone)::date
            AND (placement.effective_until IS NULL OR placement.effective_until>=(${executionNow()}::timestamptz AT TIME ZONE campus.timezone)::date)
          ORDER BY placement.effective_from DESC,placement.id LIMIT 1
        ) placement ON true
        LEFT JOIN campus_spaces space ON space.id=placement.home_space_id
        WHERE section.school_id=${schoolId}::uuid ORDER BY section.grade,section.section`.execute(this.db).then((result) => result.rows),
      sql<any>`SELECT profile.id,person.first_name,person.last_name,profile.staff_code,profile.designation,profile.status,
          assignment.id AS assignment_id,assignment.campus_id,assignment.revision AS assignment_revision,
          assignment.effective_from,assignment.effective_until
        FROM staff_profiles profile JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id LEFT JOIN LATERAL (
          SELECT assignment.* FROM staff_campus_assignments assignment JOIN institution_campuses campus ON campus.id=assignment.campus_id AND campus.school_id=assignment.school_id
          WHERE assignment.staff_profile_id=profile.id AND assignment.school_id=profile.school_id AND assignment.is_primary
            AND assignment.effective_from<=(${executionNow()}::timestamptz AT TIME ZONE campus.timezone)::date
            AND (assignment.effective_until IS NULL OR assignment.effective_until>=(${executionNow()}::timestamptz AT TIME ZONE campus.timezone)::date)
          ORDER BY assignment.effective_from DESC,assignment.id LIMIT 1
        ) assignment ON true
        WHERE profile.school_id=${schoolId}::uuid ORDER BY person.first_name,person.last_name`.execute(this.db).then((result) => result.rows),
      this.db.selectFrom("institution_setup_audits").selectAll().where("school_id", "=", schoolId).where("target_type", "not in", ["retained_setup_write", "retained_loan_write", "retained_item_write", "setup_source_receipt"]).orderBy("created_at", "desc").limit(20).execute(),
      this.campusModel.recentActivity(schoolId),
      this.campusModel.operationalSignals(schoolId),
      this.observationSources.listObservationSources(schoolId),
      readInstitutionPresentation(this.db, schoolId),
      namedAcademicCalendarOptions(this.db, schoolId),
    ]);
    const activeCampuses = campuses.filter((item) => item.status === "active");
    const activeCampusIds = new Set(activeCampuses.map(campus => campus.id));
    const campusById = new Map(activeCampuses.map(campus => [campus.id, campus]));
    const spaceById = new Map(spaces.map(space => [space.id, space]));
    const classLocations = classes.map(item => {
      if (!item.home_space_id) return item;
      const campus = campusById.get(item.campus_id), space = spaceById.get(item.home_space_id);
      return { ...item, home_space_available: !!campus && campus.campus_type !== "virtual"
        && !!space && space.campus_id === campus.id && space.status === "active" && isCampusHomeRoomKind(space.kind) };
    });
    const locatedClasses = classLocations.filter(item => item.home_space_available).length;
    const assignedClasses = classes.filter(item => activeCampusIds.has(item.campus_id)).length;
    const currentStaff = staff.filter(person => person.status !== "inactive");
    const locatedStaff = currentStaff.filter(person => activeCampusIds.has(person.campus_id)).length;
    const readiness = [
      { key: "campus", label: "Campus", complete: activeCampuses.length > 0, detail: `${activeCampuses.length} active` },
      { key: "spaces", label: "Spaces", complete: spaces.some((item) => item.status === "active"), detail: `${spaces.filter((item) => item.status === "active").length} mapped` },
      { key: "classes", label: "Class campuses", complete: classes.length === 0 || assignedClasses === classes.length, detail: `${assignedClasses}/${classes.length} assigned` },
      { key: "staff", label: "Staff campuses", complete: locatedStaff === currentStaff.length, detail: `${locatedStaff}/${currentStaff.length} assigned` },
    ];
    return { school: { ...school, operating_locale: defaults?.preferences.locale ?? null, starting_country_code: defaults?.startingCountry ?? null,
        education_modes: defaults?.preferences.education_modes ?? [], terminology: approvedInstitutionTerminology(defaults?.preferences) },
      campuses: campuses.map(campus => calendarDefaultsOn(campus)),
      spaces, named_calendars: namedCalendars, supports_scheduled_calendar_defaults: true, supports_campus_format_locale: true, supports_campus_terminology: true, supports_class_creation_placement: true, supports_setup_csv: true, supports_resource_type_csv: true, supports_resource_type_icons: true, supports_source_receipts: true, supports_equipment_details: true, supports_room_exam_setup: true, supports_hostel_eligibility: true, resource_types: resourceTypes,
      holdings: holdings.map(holding => holding.quantity === 1 && holding.unit_label === "items"
        ? { ...holding, unit_label: "item" } : holding), classes: classLocations, staff, history, activity, signals, observation_sources: observationSources, readiness,
      summary: { campuses: activeCampuses.length, spaces: spaces.filter((item) => item.status === "active").length,
        resources: holdings.filter((item) => item.state !== "retired").reduce((sum, item) => sum + item.quantity, 0),
        classes: classes.length, classes_with_home_space: locatedClasses, staff: staff.length, complete: readiness.every((item) => item.complete) } };
  }

  async registerObservationSource(user: AuthUser, schoolId: string, body: unknown, request: Request) {
    const data = sourceCreate.parse(body);
    return this.writeSource(user, schoolId, request, "registered", data, async db => {
      let scope: { domain: string; domain_id: string } | null = null;
      if (data.scope_type === "campus") { await this.campus(schoolId, data.scope_id!, db); scope = { domain: "campus_topology", domain_id: data.scope_id! }; }
      if (data.scope_type === "space") {
        const item = await db.selectFrom("campus_spaces").select(["id", "campus_id"]).where("school_id", "=", schoolId).where("id", "=", data.scope_id!).executeTakeFirst();
        if (!item) throw new NotFoundException("Space not found in this institution.");
        scope = { domain: "campus_topology", domain_id: item.id };
      }
      const rule = (await sql<{ revision: number }>`SELECT revision FROM institution_operating_rules WHERE school_id=${schoolId}::uuid`.execute(db)).rows[0];
      return this.observationSources.registerObservationSource(db, { school_id: schoolId, actor_user_id: user.id,
        kind: data.kind, external_ref: data.external_ref, label: data.label, capabilities: data.capabilities,
        scope, operating_rule_version_ref: rule ? `institution-operating-rules:${rule.revision}` : null });
    });
  }

  async setObservationSourceStatus(user: AuthUser, schoolId: string, sourceId: string, body: unknown, request: Request) {
    const data = sourceState.parse(body);
    return this.writeSource(user, schoolId, request, data.status, { ...data, source_id: sourceId }, db =>
      this.observationSources.setObservationSourceStatus(db, { school_id: schoolId, actor_user_id: user.id,
        source_id: sourceId, status: data.status, expected_revision: data.expected_revision }));
  }

  private async readSourceReceipt(db: Transaction<Database>, user: AuthUser, schoolId: string, id: string) {
    const row = await db.selectFrom("institution_setup_audits").select("metadata")
      .where("school_id", "=", schoolId).where("actor_id", "=", user.id).where("target_id", "=", id)
      .where("target_type", "=", "setup_source_receipt").where("action", "=", "setup.source.saved").executeTakeFirst();
    return row?.metadata as { payload_hash: string; result: SourceReceipt } | undefined;
  }

  async observationSourceReceipt(user: AuthUser, schoolId: string, commandId: string) {
    const id = uuid.parse(commandId);
    return this.db.transaction().execute(async db => {
      if (!user.is_active || user.active_school_id !== schoolId) throw new ForbiddenException("Select this institution before opening the source receipt.");
      await this.requireAdmin(user, schoolId, db);
      const receipt = await this.readSourceReceipt(db, user, schoolId, id);
      if (!receipt) throw new NotFoundException("This device or connection receipt is unavailable.");
      return receipt.result;
    });
  }

  private async writeSource<Input extends { command_id?: string | undefined }>(user: AuthUser, schoolId: string, request: Request, operation: string,
    input: Input, write: (db: Transaction<Database>) => Promise<ObservationSource>) {
    const id = input.command_id;
    const header = request.headers?.["x-thatcampus-retained-action"];
    if (id && header !== undefined && header !== id) throw new BadRequestException("The source command does not match the retained request.");
    const action = `observation_source.${operation}`;
    const scope = id ? { schoolId, actorId: user.id, domain: "setup" as const, id } : null;
    const hash = scope ? createHash("sha256").update(JSON.stringify({ operation, input })).digest("hex") : null;
    const saved = await this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      if (scope) {
        if (!user.is_active || user.active_school_id !== schoolId) throw new ForbiddenException("Select this institution before changing its sources.");
        const state = await retainedWriteState(db, scope);
        const receipt = await this.readSourceReceipt(db, user, schoolId, scope.id);
        if (receipt) {
          if (receipt.payload_hash !== hash) throw new ConflictException("This source command belongs to different reviewed details.");
          return { result: receipt.result, replayed: true };
        }
        if (state) throw new ConflictException("This source command is already used or discarded.");
      } else {
        await this.admitSetupWrite(db, user, schoolId, request);
      }
      const row = await write(db);
      const result: SourceReceipt = { ...row, school_id: schoolId, ...(scope ? { command_id: scope.id, updated_at: typeof row.updated_at === "string" ? row.updated_at : row.updated_at.toISOString() } : {}) };
      await this.sourceLifecycleEvent(db, schoolId, user.id, action, row.id, request.requestId, { label: row.label, status: row.status });
      if (scope) {
        await db.insertInto("institution_setup_audits").values({
          school_id: schoolId, actor_id: user.id, target_id: scope.id, target_type: "setup_source_receipt",
          action: "setup.source.saved", metadata: { payload_hash: hash, result },
        }).execute();
        await recordRetainedWrite(db, scope, "committed");
      }
      return { result, replayed: false };
    });
    if (!saved.replayed) await this.externalAudit(`institution.setup.${action}`, request, user, schoolId, "observation_source", saved.result.id);
    return saved.result;
  }

  private async sourceLifecycleEvent(db: Transaction<Database>, schoolId: string, actorId: string, action: string, targetId: string, requestId: string | undefined, metadata: Record<string, unknown>) {
    await db.insertInto("institution_setup_audits").values({ school_id: schoolId, actor_id: actorId, action, target_type: "observation_source", target_id: targetId, metadata }).execute();
    const audience = await db.selectFrom("school_memberships").select("user_id").where("school_id", "=", schoolId).where("role", "=", "admin").where("is_active", "=", true).execute();
    await db.insertInto("event_outbox").values({ school_id: schoolId, event_type: "institution.setup.updated", aggregate_type: "observation_source", aggregate_id: targetId,
      audience_user_ids: audience.map((item) => item.user_id), payload: { refresh: ["principal.administration"], action, ...metadata },
      idempotency_key: `institution-setup:${requestId ?? randomUUID()}:${action}:${targetId}` }).execute();
  }

  private async nameUnconfiguredWorkspace(db: Transaction<Database>, institution: { id: string; name: string },
    campus: { name: string; timezone: string; status: string; campus_type: string; is_primary: boolean; parent_campus_id: string | null }) {
    if (institution.name !== "Your campus" || campus.name === institution.name || campus.status !== "active"
      || campus.campus_type !== "main" || !campus.is_primary || campus.parent_campus_id) return institution;
    const named = (await sql<{ id: string; name: string }>`UPDATE schools school SET name=${campus.name},
        timezone=CASE WHEN school.timezone='UTC'
        AND NOT (workspace.first_setup_status='complete'
          AND workspace.first_setup_config->>'confirmed_timezone' IS NOT NULL
          AND workspace.first_setup_config->>'campus_id' IS NULL
          AND workspace.first_setup_config->>'delivery' IS DISTINCT FROM 'online')
        AND NOT EXISTS (
          SELECT 1 FROM audit_events audit WHERE audit.school_id=school.id
            AND audit.action IN ('institution.progressive_workspace.provisioned','institution.progressive_workspace.selected')
            AND audit.metadata->>'timezone' IS NOT NULL
        ) THEN ${campus.timezone} ELSE school.timezone END
      FROM progressive_onboarding_workspaces workspace
      WHERE school.id=${institution.id}::uuid AND school.name='Your campus'
        AND school.onboarding_model='progressive_private' AND workspace.school_id=school.id AND NOT workspace.profile_named
      RETURNING school.id,school.name`.execute(db)).rows[0];
    if (!named) return institution;
    await sql`UPDATE progressive_onboarding_workspaces SET profile_named=true,revision=revision+1,updated_at=now()
      WHERE school_id=${institution.id}::uuid AND NOT profile_named`.execute(db);
    return named;
  }

  async createCampus(user: AuthUser, schoolId: string, body: unknown, request: Request) {
    const data = campusCreate.parse(body);
    const row = await this.db.transaction().execute(async (db) => { await this.requireAdmin(user, schoolId, db);
      await this.admitSetupWrite(db, user, schoolId, request);
      await lockCampusSpaceUse(db, schoolId);
      assertCountryChange(data.country_code);
      await validateNamedCalendarDefault(db, schoolId, data.default_calendar_id);
      await validateNamedCalendarDefault(db, schoolId, data.calendar_default_change?.calendar_id);
      const institution = await db.selectFrom("schools").select(["id", "name", "timezone"]).where("id", "=", schoolId).forUpdate().executeTakeFirstOrThrow();
      const parent = data.parent_campus_id ? await this.campus(schoolId, data.parent_campus_id, db) : null;
      if (data.is_primary) await db.updateTable("institution_campuses").set({ is_primary: false, updated_by: user.id }).where("school_id", "=", schoolId).where("is_primary", "=", true).execute();
      const { calendar_default_change, default_calendar_id, timezone, ...fields } = data;
      const operatingZone = timezone ?? parent?.timezone ?? institution.timezone;
      const now = executionNow();
      const calendar = await calendarDefaultWrite(db, undefined, operatingZone, default_calendar_id, calendar_default_change, now);
      const created = await db.insertInto("institution_campuses").values({ school_id: schoolId, ...fields, timezone: operatingZone, ...calendar, created_by: user.id, updated_by: user.id }).returningAll().executeTakeFirstOrThrow();
      const campusRef = this.ref("campus_topology", created.id);
      const parentRef = parent ? this.ref("campus_topology", parent.id) : this.ref("institutions", institution.id);
      const profile = await this.nameUnconfiguredWorkspace(db, institution, created);
      const entities = [this.institutionEntity(profile), this.campusEntity(created), ...(parent ? [this.campusEntity(parent)] : [])];
      const result = calendarDefaultsOn(created, now);
      await this.setupEvent(db, { schoolId, actorId: user.id, action: "campus.created", targetType: "institution_campus", targetId: created.id, metadata: { name: created.name, default_calendar_id: result.default_calendar_id, calendar_default_change: result.calendar_default_change }, requestId: request.requestId,
        auditMetadata: { calendar_change_at: created.calendar_change_at },
        model: { target: campusRef, entities, relationships: [this.setRelationship({ type: "part_of", source: campusRef, target: parentRef, effectiveFrom: this.time(created.created_at), sourceRecordId: created.id, sourceRevision: created.revision })], expectedRevision: 0, resultingRevision: created.revision, safeContext: { campus_code: created.code } } }); return result; });
    await this.externalAudit("institution.setup.campus.created", request, user, schoolId, "institution_campus", row.id); return row;
  }
  async updateCampus(user: AuthUser, schoolId: string, campusId: string, body: unknown, request: Request) {
    const data = campusUpdate.parse(body);
    const row = await this.db.transaction().execute(async (db) => { await this.requireAdmin(user, schoolId, db); await this.admitSetupWrite(db, user, schoolId, request); await lockCampusSpaceUse(db,schoolId); const current = await this.campus(schoolId, campusId, db);
      const institution = await db.selectFrom("schools").select(["id", "name"]).where("id", "=", schoolId).forUpdate().executeTakeFirstOrThrow();
      const parent = data.parent_campus_id ? await this.campus(schoolId, data.parent_campus_id, db) : null;
      assertCountryChange(data.country_code, current.country_code);
      await validateNamedCalendarDefault(db, schoolId, data.default_calendar_id);
      await validateNamedCalendarDefault(db, schoolId, data.calendar_default_change?.calendar_id);
      if (current.is_primary && (!data.is_primary || data.status === "inactive")) throw new ConflictException("Choose another primary campus before changing this one.");
      if (data.status === "inactive") { const usage = (await sql<{ used: boolean }>`SELECT EXISTS(SELECT 1 FROM class_campus_placements WHERE campus_id=${campusId}::uuid AND (effective_until IS NULL OR effective_until>=(${executionNow()}::timestamptz AT TIME ZONE ${current.timezone})::date) UNION ALL SELECT 1 FROM staff_campus_assignments WHERE campus_id=${campusId}::uuid AND (effective_until IS NULL OR effective_until>=(${executionNow()}::timestamptz AT TIME ZONE ${current.timezone})::date) UNION ALL SELECT 1 FROM campus_resource_holdings WHERE campus_id=${campusId}::uuid AND state<>'retired') AS used`.execute(db)).rows[0]?.used; if (usage) throw new ConflictException("Move current classes, staff and resources before inactivating this campus."); }
      if (data.campus_type === "virtual" && current.campus_type !== "virtual"
        && await this.hasFutureClassHomeRoom(db, schoolId, campusId, current.timezone)) {
        throw new UnprocessableEntityException("Move or clear current and future class home rooms before changing this campus to virtual.");
      }
      if (data.is_primary && !current.is_primary) await db.updateTable("institution_campuses").set({ is_primary: false, updated_by: user.id }).where("school_id", "=", schoolId).where("is_primary", "=", true).execute();
      const { expected_revision, timezone, default_calendar_id, calendar_default_change, ...values } = data;
      const now = executionNow();
      const calendar = await calendarDefaultWrite(db, current, timezone ?? current.timezone, default_calendar_id, calendar_default_change, now);
      const updated = await db.updateTable("institution_campuses").set({
        ...values, ...calendar, ...(timezone === undefined ? {} : { timezone }), updated_by: user.id,
      }).where("id", "=", campusId).where("school_id", "=", schoolId).where("revision", "=", expected_revision).returningAll().executeTakeFirst();
      if (!updated) throw new ConflictException("Campus details changed. Refresh and review the latest version.");
      const campusRef = this.ref("campus_topology", updated.id);
      const parentRef = parent ? this.ref("campus_topology", parent.id) : this.ref("institutions", institution.id);
      const profile = await this.nameUnconfiguredWorkspace(db, institution, updated);
      const entities = [this.institutionEntity(profile), this.campusEntity(updated), ...(parent ? [this.campusEntity(parent)] : [])];
      const result = calendarDefaultsOn(updated, now);
      await this.setupEvent(db, { schoolId, actorId: user.id, action: "campus.updated", targetType: "institution_campus", targetId: campusId, requestId: request.requestId,
        auditMetadata: { previous_default_calendar_id: calendarDefaultsOn(current, now).default_calendar_id,
          default_calendar_id: result.default_calendar_id, calendar_default_change: result.calendar_default_change, calendar_change_at: updated.calendar_change_at },
        model: { target: campusRef, entities, relationships: [this.setRelationship({ type: "part_of", source: campusRef, target: parentRef, effectiveFrom: this.time(), sourceRecordId: updated.id, sourceRevision: updated.revision })], expectedRevision: expected_revision, resultingRevision: updated.revision, safeContext: { campus_code: updated.code } } }); return result; });
    await this.externalAudit("institution.setup.campus.updated", request, user, schoolId, "institution_campus", campusId); return row;
  }

  async createSpace(user: AuthUser, schoolId: string, body: unknown, request: Request) {
    if (body && typeof body === "object" && "create_campus_if_missing" in body) return this.quickCreateSpace(user, schoolId, body, request);
    return this.saveSpace(user, schoolId, null, body, request);
  }
  /** The same canonical place command, with an explicit first-campus convenience. Nothing is created on signup or skip. */
  private async quickCreateSpace(user: AuthUser, schoolId: string, body: unknown, request: Request) {
    const outcome = await this.db.transaction().execute(db => this.createSpaceInTransaction(db, user, schoolId, body, request)).catch((error: unknown) => {
      // A legacy setup writer may race this command without taking the school lock.
      if (error && typeof error === "object" && "code" in error && error.code === "23505"
        && "constraint" in error && error.constraint === "campus_spaces_campus_id_code_key") {
        throw new ConflictException({ code: "campus_place_code_conflict", message: "A place with this code already exists on this campus. Choose the existing place or use another code." });
      }
      throw error;
    });
    if (!outcome.replayed) await this.externalAudit("institution.setup.space.created", request, user, schoolId, "campus_space", String(outcome.row.id));
    return outcome.row;
  }
  /** Transaction seam for the reviewed scene batch. This remains the native place command and audit writer. */
  async createSpaceInTransaction(db: Transaction<Database>, user: AuthUser, schoolId: string, body: unknown, request: WriteContext) {
    const data = quickSpaceCreate.parse(body);
    const requestHash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const institution = await this.lockPlaceCreationContext(db, user, schoolId, request);
    const retained = (await sql<{ metadata: { request_hash: string; result: Record<string, unknown> } }>`SELECT metadata FROM institution_setup_audits
      WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND action='space.created'
        AND metadata->>'idempotency_key'=${data.idempotency_key} LIMIT 1`.execute(db)).rows[0];
    if (retained) {
      if (retained.metadata.request_hash !== requestHash) throw new ConflictException("This place save key belongs to different details. Review the place and try again.");
      return { row: retained.metadata.result, replayed: true };
    }
    const activeCampuses = await db.selectFrom("institution_campuses").selectAll().where("school_id", "=", schoolId).where("status", "=", "active").orderBy("is_primary", "desc").orderBy("id").execute();
    if (!data.campus_id && activeCampuses.length > 1) throw new BadRequestException("Choose which campus contains this place.");
    const existingCampus = data.campus_id ? await this.campus(schoolId, data.campus_id, db) : activeCampuses[0];
    if (existingCampus && existingCampus.status !== "active") throw new BadRequestException("Choose an active campus for this place.");
    const now = executionNow().toISOString();
    const campusId = existingCampus?.id ?? randomUUID();
    const campus = existingCampus ?? { id: campusId, name: institution.name, status: "active" as const, revision: 1 };
    const parent = data.parent_space_id ? await this.space(schoolId, campusId, data.parent_space_id, db) : null;
    const duplicate = await db.selectFrom("campus_spaces").select("id").where("school_id", "=", schoolId).where("campus_id", "=", campusId).where("code", "=", data.code).executeTakeFirst();
    if (duplicate) throw new ConflictException({ code: "campus_place_code_conflict", message: "A place with this code already exists on this campus. Choose the existing place or use another code." });
    const id = randomUUID(); const eventId = randomUUID(); const correlationId = request.requestId ?? randomUUID();
    const space = { id, name: data.name, kind: data.kind, status: data.status, revision: 1 };
    const spaceRef = this.ref("campus_topology", id); const campusRef = this.ref("campus_topology", campusId);
    const commandKey = `campus-place:${user.id}:${data.idempotency_key}`;
    const model: ModelChange = { target: spaceRef,
      entities: [this.spaceEntity(space), this.campusEntity(campus), ...(parent ? [this.spaceEntity(parent)] : []), ...(!existingCampus ? [this.institutionEntity(institution)] : [])],
      relationships: [this.setRelationship({ type: "part_of", source: spaceRef, target: parent ? this.ref("campus_topology", parent.id) : campusRef,
        effectiveFrom: now, sourceRecordId: id, sourceRevision: 1 }), ...(!existingCampus ? [this.setRelationship({ type: "part_of", source: campusRef,
        target: this.ref("institutions", institution.id), effectiveFrom: now, sourceRecordId: campusId, sourceRevision: 1 })] : [])],
      expectedRevision: 0, resultingRevision: 1, safeContext: { space_kind: data.kind, campus_id: campusId, created_first_campus: !existingCampus },
    };
    const eventInput: SetupEventInput = { schoolId, actorId: user.id, action: "space.created", targetType: "campus_space", targetId: id,
      metadata: { name: data.name, campus_id: campusId, created_first_campus: !existingCampus }, requestId: correlationId, model, eventId, commandKey, outcomeCode: "space_created" };
    const prepared = await this.commands.prepareDomainCommand(db, {
      school_id: schoolId, actor_user_id: user.id, command_type: "space.created", handler_key: "campus_topology.space.create", handler_version: 1,
      source_domain: "campus_topology", target: this.spaceEntity(space), current_revision: 0, expected_revision: 0,
      capability: "campus_topology:manage", purpose: "create_canonical_campus_place", requested_at: now, correlation_id: correlationId,
      causation_id: null, idempotency_key: commandKey, operating_rule_version_ref: null, configuration_refs: [],
      authority_attestation: { evaluator_domain: "campus_topology", decision: "allowed", reason_codes: ["active_institution_administrator"],
        authority_source_refs: [{ school_id: schoolId, membership: "active_admin" }], operating_rule_refs: [], valid_until: null },
      safe_context: { ...model.safeContext, accepted_change_hash: acceptedChangeProjectionHash(this.acceptedChange(eventInput, eventId)) },
    });
    if (prepared.status !== "ready") throw new ConflictException("This place command has completed without its retained result. Refresh the campus places.");
    if (!existingCampus) {
      const primary = await db.selectFrom("institution_campuses").select("id").where("school_id", "=", schoolId).where("is_primary", "=", true).executeTakeFirst();
      if (primary) throw new ConflictException("The primary campus is inactive. Reactivate it or choose an active campus before adding a place.");
      const mainCode = await db.selectFrom("institution_campuses").select("id").where("school_id", "=", schoolId).where("code", "=", "MAIN").executeTakeFirst();
      await db.insertInto("institution_campuses").values({ id: campusId, school_id: schoolId, name: institution.name,
        code: mainCode ? `MAIN-${campusId.slice(0, 8).toUpperCase()}` : "MAIN", campus_type: "main", status: "active", is_primary: true,
        timezone: institution.timezone, created_by: user.id, updated_by: user.id, created_at: new Date(now), updated_at: new Date(now) }).execute();
    }
    const saved = await db.insertInto("campus_spaces").values({ id, school_id: schoolId, campus_id: campusId, parent_space_id: data.parent_space_id,
      name: data.name, code: data.code, kind: data.kind, capacity: data.capacity, exam_capacity: data.exam_capacity, av_notes: data.av_notes, is_accessible: data.is_accessible, is_bookable: data.is_bookable,
      status: data.status, created_by: user.id, updated_by: user.id,
      attributes: data.hostel_eligibility ? { hostel_eligibility: data.hostel_eligibility } : {}, created_at: new Date(now), updated_at: new Date(now) }).returningAll().executeTakeFirstOrThrow();
    const row = JSON.parse(JSON.stringify(saved)) as Record<string, unknown>;
    await this.setupEvent(db, { ...eventInput, prepared, auditMetadata: { idempotency_key: data.idempotency_key, request_hash: requestHash, result: row } });
    return { row, replayed: false };
  }
  /** Shared lock order for individual and reviewed-batch place commands. No authority is supplied by the caller. */
  async lockPlaceCreationContext(db: Transaction<Database>, user: AuthUser, schoolId: string, request?: WriteContext) {
    await this.requireAdmin(user, schoolId, db);
    if (!user.is_active || user.active_school_id !== schoolId) throw new ForbiddenException("Select this institution before creating a place.");
    const actor = await this.identities.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
    if (!actor.acting) throw new ForbiddenException("An active campus person identity is required to create a place.");
    if (request) await this.admitSetupWrite(db, user, schoolId, request, true);
    await lockCampusSpaceUse(db, schoolId);
    // Serialize place creators while remaining compatible with the school FK
    // KEY SHARE locks taken by an ordinary scene command holding its scene lock.
    return db.selectFrom("schools").select(["id", "name", "timezone"]).where("id", "=", schoolId).forNoKeyUpdate().executeTakeFirstOrThrow();
  }
  /** Called under the same space-use lock as class placement. Future assignments also reserve eligibility. */
  private async hasFutureClassHomeRoom(db: Transaction<Database>, schoolId: string, campusId: string, timeZone: string, spaceId?: string) {
    return Boolean(await db.selectFrom("class_campus_placements").select("id")
      .where("school_id", "=", schoolId).where("campus_id", "=", campusId).where("home_space_id", "is not", null)
      .$if(!!spaceId, query => query.where("home_space_id", "=", spaceId!))
      .where(eb => eb.or([eb("effective_until", "is", null),
        eb("effective_until", ">=", sql<string>`(${executionNow()}::timestamptz AT TIME ZONE ${timeZone})::date`)]))
      .executeTakeFirst());
  }

  async updateSpace(user: AuthUser, schoolId: string, id: string, body: unknown, request: Request) { return this.saveSpace(user, schoolId, id, body, request); }
  private async saveSpace(user: AuthUser, schoolId: string, id: string | null, body: unknown, request: Request) {
    const data = id ? spaceUpdate.parse(body) : spaceCreate.parse(body);
    const row = await this.db.transaction().execute(async (db) => { await this.requireAdmin(user, schoolId, db); await this.admitSetupWrite(db, user, schoolId, request); await lockCampusSpaceUse(db,schoolId);
      const campus = await this.campus(schoolId, data.campus_id, db);
      const parent = data.parent_space_id ? await this.space(schoolId, data.campus_id, data.parent_space_id, db) : null;
      if (id && data.parent_space_id === id) throw new ConflictException("A space cannot contain itself.");
      if (id) {
        const linkedElsewhere = await db.selectFrom("class_campus_placements").select("id")
          .where("school_id", "=", schoolId).where("home_space_id", "=", id).where("campus_id", "!=", data.campus_id)
          .executeTakeFirst();
        if (linkedElsewhere) {
          throw new UnprocessableEntityException("This room has class placement history on its campus. Create or choose a separate room at the destination campus.");
        }
        if ((data.status !== "active" || !isCampusHomeRoomKind(data.kind) || campus.campus_type === "virtual")
          && await this.hasFutureClassHomeRoom(db, schoolId, data.campus_id, campus.timezone, id)) {
          throw new UnprocessableEntityException("Move or clear current and future class home rooms before making this place unavailable for teaching.");
        }
      }
      const values = { campus_id: data.campus_id, parent_space_id: data.parent_space_id, name: data.name, code: data.code, kind: data.kind, capacity: data.capacity, exam_capacity: data.exam_capacity, av_notes: data.av_notes, is_accessible: data.is_accessible, is_bookable: data.is_bookable, status: data.status, updated_by: user.id };
      const attributes = data.hostel_eligibility ? { hostel_eligibility: data.hostel_eligibility } : {};
      const updatedAttributes = data.hostel_eligibility !== undefined || data.kind !== 'hostel'
        ? { attributes: sql`(attributes - 'hostel_eligibility') || ${JSON.stringify(attributes)}::jsonb` } : {};
      const saved = id ? await db.updateTable("campus_spaces").set({ ...values, ...updatedAttributes }).where("id", "=", id).where("school_id", "=", schoolId).where("revision", "=", (data as z.infer<typeof spaceUpdate>).expected_revision).returningAll().executeTakeFirst()
        : await db.insertInto("campus_spaces").values({ school_id: schoolId, ...values, created_by: user.id, attributes }).returningAll().executeTakeFirst();
      if (!saved) throw new ConflictException(id ? "Space details changed. Refresh and review the latest version." : "Space could not be created.");
      const spaceRef = this.ref("campus_topology", saved.id);
      const parentRef = parent ? this.ref("campus_topology", parent.id) : this.ref("campus_topology", campus.id);
      const entities = [this.spaceEntity(saved), this.campusEntity(campus), ...(parent ? [this.spaceEntity(parent)] : [])];
      await this.setupEvent(db, { schoolId, actorId: user.id, action: id ? "space.updated" : "space.created", targetType: "campus_space", targetId: saved.id, requestId: request.requestId,
        model: { target: spaceRef, entities, relationships: [this.setRelationship({ type: "part_of", source: spaceRef, target: parentRef, effectiveFrom: this.time(id ? undefined : saved.created_at), sourceRecordId: saved.id, sourceRevision: saved.revision })], expectedRevision: id ? (data as z.infer<typeof spaceUpdate>).expected_revision : 0, resultingRevision: saved.revision, safeContext: { space_kind: saved.kind, campus_id: saved.campus_id } } }); return saved; }).catch((cause: unknown) => {
      const rejection = cause as { code?: string; constraint?: string; message?: string };
      if (rejection.code === "23514" && rejection.constraint === "campus_spaces_exam_capacity_check") {
        throw new BadRequestException(examCapacityMessage);
      }
      if (rejection.code === "23514" && rejection.constraint === "accommodation_space_active_hierarchy") {
        throw new UnprocessableEntityException(rejection.message);
      }
      throw cause;
    });
    await this.externalAudit(`institution.setup.space.${id ? "updated" : "created"}`, request, user, schoolId, "campus_space", row.id); return row;
  }

  async createResourceType(user: AuthUser, schoolId: string, body: unknown, request: Request) { return this.saveResourceType(user, schoolId, null, body, request); }
  async updateResourceType(user: AuthUser, schoolId: string, id: string, body: unknown, request: Request) { return this.saveResourceType(user, schoolId, id, body, request); }
  private async saveResourceType(user: AuthUser, schoolId: string, id: string | null, body: unknown, request: Request) {
    const update = id ? resourceTypeUpdate.parse(body) : null;
    const data = update ?? resourceTypeCreate.parse(body);
    const row = await this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      await this.admitSetupWrite(db, user, schoolId, request);
      await lockCampusSpaceUse(db, schoolId);
      const institution = await db.selectFrom("schools").select(["id", "name"]).where("id", "=", schoolId).executeTakeFirstOrThrow();
      return this.saveResourceTypeIn(db, user, institution, data, id && update ? { id, revision: update.expected_revision } : null, request.requestId);
    });
    await this.externalAudit(`institution.setup.resource_type.${id ? "updated" : "created"}`, request, user, schoolId, "campus_resource_type", row.id); return row;
  }

  private async saveResourceTypeIn(db: Transaction<Database>, user: AuthUser, institution: { id: string; name: string },
    data: ResourceTypeCreate, update: { id: string; revision: number } | null, requestId?: string) {
    const schoolId = institution.id;
    const values = { code: data.code, name: data.name, category: data.category, tracking_mode: data.tracking_mode, unit_label: data.unit_label, is_active: data.is_active,
      ...(data.icon_code !== undefined ? { icon_code: data.icon_code } : {}) };
    if (update && data.tracking_mode === "pooled") {
      const serialized = await db.selectFrom("campus_resource_holdings").select("id").where("school_id", "=", schoolId)
        .where("resource_type_id", "=", update.id).where("serial_number", "is not", null).executeTakeFirst();
      if (serialized) throw new ConflictException("Clear or reclassify the individual serial numbers before changing this resource type to pooled tracking.");
    }
    const saved = update
      ? await db.updateTable("campus_resource_types").set({ ...values, updated_by: user.id })
        .where("id", "=", update.id).where("school_id", "=", schoolId).where("revision", "=", update.revision).returningAll().executeTakeFirst()
      : await db.insertInto("campus_resource_types").values({ school_id: schoolId, ...values, created_by: user.id, updated_by: user.id }).returningAll().executeTakeFirst();
    if (!saved) throw new ConflictException(update ? "Resource type changed. Refresh and review the latest version." : "Resource type could not be created.");
    const typeRef = this.ref("campus_topology", saved.id);
    const institutionRef = this.ref("institutions", schoolId);
    await this.setupEvent(db, {
      schoolId, actorId: user.id, action: update ? "resource_type.updated" : "resource_type.created",
      targetType: "campus_resource_type", targetId: saved.id, requestId,
      model: {
        target: typeRef, entities: [this.institutionEntity(institution), this.resourceTypeEntity(saved)],
        relationships: [this.setRelationship({ type: "defined_by", source: typeRef, target: institutionRef,
          effectiveFrom: this.time(update ? undefined : saved.created_at), sourceRecordId: saved.id, sourceRevision: saved.revision })],
        expectedRevision: update?.revision ?? 0, resultingRevision: saved.revision,
        safeContext: { category: saved.category, tracking_mode: saved.tracking_mode },
      },
    });
    return saved;
  }

  async createAsset(user: AuthUser, schoolId: string, body: unknown, request: Request) { return this.saveHolding(user, schoolId, null, body, request); }
  /** One user decision, one transaction, one ordinary owning command per copy. */
  async discardLendingItem(user: AuthUser, schoolId: string, id: string) {
    if (user.active_school_id !== schoolId) throw new ForbiddenException("Choose this campus before discarding its request.");
    if (!this.commandReceipts) throw new ConflictException("Exact resource confirmation is unavailable.");
    return this.db.transaction().execute(async db => {
      await institutionSchoolPermission(db, user, schoolId, "resources.manage", true);
      const actor = await this.identities.resolveAccountEndpoint(db, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
      if (!actor.acting) throw new ForbiddenException("Current canonical app access is required.");
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`lending-type:${schoolId}`},0))`.execute(db);
      const scope = { schoolId, actorId: user.id, domain: "item" as const, id };
      const state = await retainedWriteState(db, scope);
      if (state) return { id, status: state };
      const retained = await this.commandReceipts!.readDomainCommandReceipt(db, {
        school_id: schoolId, actor_user_id: user.id, source_domain: "campus_topology", handler_key: "campus_topology.lending_item",
        handler_version: 1, idempotency_key: `lending-item:${user.id}:${id}`,
      });
      if (retained?.state === "pending") throw new ConflictException("This item is still being checked.");
      if (retained?.state === "completed" && retained.receipt.terminal_state === "accepted") return { id, status: "committed" as const };
      await recordRetainedWrite(db, scope, "discarded");
      return { id, status: "discarded" as const };
    });
  }

  async createLendingItem(user: AuthUser, schoolId: string, body: {
    command_id: string; name: string; asset_tag?: string; campus_id: string; resource_type_id?: string;quantity?:number;
  }, request: Request) {
    const input=lendingItemInput.parse(body),ids=lendingCopyIds(input.command_id,input.quantity),tags=lendingCopyTags(input);
    if(!this.commandReceipts)throw new ConflictException('Reviewed resource creation is unavailable.');
    return this.db.transaction().execute(async db=>{
      if(user.active_school_id!==schoolId)throw new ForbiddenException('Choose this campus before adding an item.');
      await institutionSchoolPermission(db,user,schoolId,'resources.manage',true);
      const actor=await this.identities.resolveAccountEndpoint(db,{school_id:schoolId,user_id:user.id,at:executionNow().toISOString()});
      if(!actor.acting)throw new ForbiddenException('Current canonical app access is required before adding an item.');
      // This existing topology lock also serializes exact concurrent retries.
      // The retained check must happen after waiting for an earlier transaction.
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`lending-type:${schoolId}`},0))`.execute(db);
      await preventDiscardedWrite(db, { schoolId, actorId: user.id, domain: "item", id: input.command_id });
      const key=`lending-item:${user.id}:${input.command_id}`,payloadHash=lendingItemPayloadHash(input);
      const retained=await this.commandReceipts!.readDomainCommandReceipt(db,{school_id:schoolId,actor_user_id:user.id,source_domain:'campus_topology',handler_key:'campus_topology.lending_item',handler_version:1,idempotency_key:key});
      if(retained){
        if(retained.actor_agent_id!==actor.agent_id||retained.target.domain!=='campus_topology'||retained.target.kind!=='resource'||retained.target.domain_id!==input.command_id||retained.safe_context.payload_hash!==payloadHash)throw new ConflictException('This item command belongs to different details.');
        if(retained.state!=='completed'||retained.receipt.terminal_state!=='accepted')throw new ConflictException('This exact item is awaiting confirmation. Refresh before sending another item.');
        const recorded=retained.receipt.metadata.created_item_ids;
        const acceptedIds=recorded===undefined&&input.quantity===1?[input.command_id]:z.array(uuid).min(1).max(100).parse(recorded);
        if(JSON.stringify(acceptedIds)!==JSON.stringify(ids))throw new ConflictException('This item batch has different retained copy identities.');
        for(const id of ids.slice(1)){
          const child=await this.commandReceipts!.readDomainCommandReceipt(db,{school_id:schoolId,actor_user_id:user.id,source_domain:'campus_topology',handler_key:'campus_topology.lending_item',handler_version:1,idempotency_key:`lending-item:${user.id}:${id}`});
          if(!child||child.state!=='completed'||child.receipt.terminal_state!=='accepted'||child.actor_agent_id!==actor.agent_id||child.target.domain!=='campus_topology'||child.target.kind!=='resource'||child.target.domain_id!==id||child.safe_context.payload_hash!==payloadHash||child.safe_context.batch_command_id!==input.command_id)
            throw new ConflictException('This exact batch’s retained copy evidence is unavailable.');
        }
        const rows=await db.selectFrom('campus_resource_holdings').selectAll().where('school_id','=',schoolId).where('id','in',ids).execute();
        const ordered=ids.map(id=>rows.find(row=>row.id===id));
        if(ordered.some(row=>!row))throw new ConflictException('An accepted copy is unavailable. Review the retained batch before retrying.');
        return {id:input.command_id,quantity:input.quantity,created_items:ordered.map(row=>row!)};
      }
      const campus=await db.selectFrom('institution_campuses').selectAll().where('school_id','=',schoolId).where('id','=',input.campus_id).forShare().executeTakeFirst();
      if(!campus||campus.status!=='active')throw new UnprocessableEntityException('Choose an active existing campus.');
      const kind=input.resource_type_id?await db.selectFrom('campus_resource_types').selectAll().where('school_id','=',schoolId).where('id','=',input.resource_type_id).executeTakeFirst():await db.selectFrom('campus_resource_types').selectAll().where('school_id','=',schoolId).where('code','=','LENDING-ITEMS').executeTakeFirst();
      if(input.resource_type_id&&!kind)throw new UnprocessableEntityException('Choose a resource type from this campus.');
      if(kind&&(!kind.is_active||kind.tracking_mode!=='individual'))throw new UnprocessableEntityException('Choose an active individually tracked resource type.');
      const plannedKind=kind??{id:randomUUID(),name:'Individually tracked items',category:'other',is_active:true,revision:1};
      const created=[];
      for(const [index,id] of ids.entries())created.push(await this.createLendingCopy(db,user,schoolId,input,{id,tag:tags[index]!,index,ids,payloadHash},campus,plannedKind,!kind&&index===0,request));
      return {id:input.command_id,quantity:input.quantity,created_items:created};
    }).catch((error:unknown)=>{
      if(error&&typeof error==='object'&&'code' in error&&error.code==='23505'&&'constraint' in error&&error.constraint==='campus_resource_holdings_asset_tag_idx')
        throw new UnprocessableEntityException('This asset tag already identifies an existing copy. Choose that item or correct the tag.');
      throw error;
    });
  }
  private async createLendingCopy(db:Transaction<Database>,user:AuthUser,schoolId:string,input:LendingItemInput,
    copy:{id:string;tag:string;index:number;ids:string[];payloadHash:string},campus:{id:string;name:string;status:'active'|'inactive';revision:number},
    kind:{id:string;name:string;category:string;is_active:boolean;revision:number},createType:boolean,request:Request){
    const now=executionNow().toISOString(),eventId=randomUUID(),correlationId=request.requestId??input.command_id,key=`lending-item:${user.id}:${copy.id}`;
    const holding={id:copy.id,name:input.name,state:'available' as const,revision:1},target=this.ref('campus_topology',copy.id);
    const model:ModelChange={target,entities:[this.holdingEntity(holding),this.resourceTypeEntity(kind),this.campusEntity(campus)],relationships:[
      this.setRelationship({type:'instance_of',source:target,target:this.ref('campus_topology',kind.id),effectiveFrom:now,sourceRecordId:copy.id,sourceRevision:1}),
      this.setRelationship({type:'located_in',source:target,target:this.ref('campus_topology',campus.id),effectiveFrom:now,sourceRecordId:copy.id,sourceRevision:1})],expectedRevision:0,resultingRevision:1,
      safeContext:{payload_hash:copy.payloadHash,campus_id:campus.id,batch_command_id:input.command_id,batch_quantity:input.quantity,copy_index:copy.index+1,asset_tag:copy.tag,...(copy.index===0?{created_item_ids:copy.ids}:{})}};
    const eventInput:SetupEventInput={schoolId,actorId:user.id,action:'resource.created',targetType:'campus_resource_holding',targetId:copy.id,
      requestId:correlationId,eventId,commandKey:key,outcomeCode:'resource_created',authorityEvidence:['current_resources_management_permission'],model,
      outcomeMetadata:copy.index===0?{quantity:input.quantity,created_item_ids:copy.ids}:{batch_command_id:input.command_id,copy_index:copy.index+1}};
    const prepared=await this.commands.prepareDomainCommand(db,{school_id:schoolId,actor_user_id:user.id,command_type:'resource.created',handler_key:'campus_topology.lending_item',handler_version:1,source_domain:'campus_topology',target:this.holdingEntity(holding),current_revision:0,expected_revision:0,capability:'campus_topology:manage',purpose:'create_exact_lending_resource',requested_at:now,correlation_id:correlationId,causation_id:null,idempotency_key:key,operating_rule_version_ref:null,configuration_refs:[],authority_attestation:{evaluator_domain:'campus_topology',decision:'allowed',reason_codes:['current_resources_management_permission','explicit_named_item_and_campus'],authority_source_refs:[{permission:'resources.manage',campus_id:campus.id}],operating_rule_refs:[],valid_until:null},safe_context:{...model.safeContext,accepted_change_hash:acceptedChangeProjectionHash(this.acceptedChange(eventInput,eventId))}});
    if(prepared.status!=='ready')throw new ConflictException('Refresh this exact item batch before retrying.');
    if(createType)await db.insertInto('campus_resource_types').values({id:kind.id,school_id:schoolId,code:'LENDING-ITEMS',name:kind.name,category:'other',tracking_mode:'individual',unit_label:'items',created_by:user.id,updated_by:user.id,created_at:new Date(now),updated_at:new Date(now)}).execute();
    const saved=await db.insertInto('campus_resource_holdings').values({id:copy.id,school_id:schoolId,campus_id:campus.id,space_id:null,resource_type_id:kind.id,name:input.name,quantity:1,asset_tag:copy.tag,state:'available',notes:'',created_by:user.id,updated_by:user.id}).returningAll().executeTakeFirstOrThrow();
    await this.setupEvent(db,{...eventInput,prepared});return saved;
  }
  async updateAsset(user: AuthUser, schoolId: string, id: string, body: unknown, request: Request) { return this.saveHolding(user, schoolId, id, body, request); }
  private async saveHolding(user: AuthUser, schoolId: string, id: string | null, body: unknown, request: Request) {
    const data = id ? holdingUpdate.parse(body) : holdingCreate.parse(body);
    const row = await this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      await this.admitSetupWrite(db, user, schoolId, request);
      await lockCampusSpaceUse(db, schoolId);
      return this.saveHoldingIn(db, user, schoolId, id, data, request.requestId);
    });
    await this.externalAudit(`institution.setup.resource.${id ? "updated" : "created"}`, request, user, schoolId, "campus_resource_holding", row.id);
    return row;
  }

  private async saveHoldingIn(db: Transaction<Database>, user: AuthUser, schoolId: string, id: string | null,
    data: z.infer<typeof holdingCreate> | z.infer<typeof holdingUpdate>, requestId?: string) {
    const { expected_revision: expected, ...values } = { expected_revision: undefined as number | undefined, ...data };
    const campus = await this.campus(schoolId, data.campus_id, db);
    const space = data.space_id ? await this.space(schoolId, data.campus_id, data.space_id, db) : null;
    const kind = await db.selectFrom("campus_resource_types").selectAll().where("id", "=", data.resource_type_id).where("school_id", "=", schoolId).executeTakeFirst(); if (!kind) throw new NotFoundException("Resource type not found in this institution.");
    if (kind.tracking_mode === "individual" && (data.quantity !== 1 || !data.asset_tag)) throw new BadRequestException("Individually tracked resources need quantity one and an asset tag.");
    if (kind.tracking_mode === "pooled" && data.asset_tag) throw new BadRequestException("Pooled resources use a quantity, not an individual asset tag.");
    if (kind.tracking_mode === "pooled") {
      // On an older client's edit, omission preserves the existing serial number.
      const current = id && values.serial_number === undefined
        ? await db.selectFrom("campus_resource_holdings").select("serial_number").where("id", "=", id)
          .where("school_id", "=", schoolId).where("revision", "=", expected!).executeTakeFirst()
        : undefined;
      if (values.serial_number || current?.serial_number) throw new BadRequestException("Clear the individual serial number before using pooled tracking.");
    }
    const saved = id ? await db.updateTable("campus_resource_holdings").set({ ...values, updated_by: user.id }).where("id", "=", id).where("school_id", "=", schoolId).where("revision", "=", expected!).returningAll().executeTakeFirst()
      : await db.insertInto("campus_resource_holdings").values({ school_id: schoolId, ...values, created_by: user.id, updated_by: user.id }).returningAll().executeTakeFirst();
    if (!saved) throw new ConflictException(id ? "Resource holding changed. Refresh and review the latest version." : "Resource holding could not be created.");
    const holdingRef = this.ref("campus_topology", saved.id);
    const typeRef = this.ref("campus_topology", kind.id);
    const locationRef = this.ref("campus_topology", space?.id ?? campus.id);
    const effectiveFrom = this.time(id ? undefined : saved.created_at);
    await this.setupEvent(db, { schoolId, actorId: user.id, action: id ? "resource.updated" : "resource.created", targetType: "campus_resource_holding", targetId: saved.id, requestId,
      model: { target: holdingRef, entities: [this.holdingEntity(saved), this.resourceTypeEntity(kind), this.campusEntity(campus), ...(space ? [this.spaceEntity(space)] : [])], relationships: [
        this.setRelationship({ type: "instance_of", source: holdingRef, target: typeRef, effectiveFrom, sourceRecordId: saved.id, sourceRevision: saved.revision }),
        this.setRelationship({ type: "located_in", source: holdingRef, target: locationRef, effectiveFrom, sourceRecordId: saved.id, sourceRevision: saved.revision }),
      ], expectedRevision: id ? expected ?? null : 0, resultingRevision: saved.revision, safeContext: { campus_id: saved.campus_id, space_id: saved.space_id, resource_type_id: saved.resource_type_id } } });
    return saved;
  }

  async setupCsvReceipt(user: AuthUser, schoolId: string, commandId: string) {
    const id = uuid.parse(commandId);
    return this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      if (user.active_school_id !== schoolId || !user.is_active) throw new ForbiddenException("Select this institution before opening its import.");
      const retained = await this.readSetupCsvReceipt(db, user.id, schoolId, id);
      if (!retained) throw new NotFoundException("This setup import receipt is unavailable.");
      return retained.result;
    });
  }

  private async readSetupCsvReceipt(db: Transaction<Database>, actorId: string, schoolId: string, id: string) {
    const row = await db.selectFrom("institution_setup_audits").select("metadata")
      .where("school_id", "=", schoolId).where("actor_id", "=", actorId).where("target_id", "=", id)
      .where("target_type", "=", "setup_csv_import").where("action", "=", "setup.csv.imported").executeTakeFirst();
    return row?.metadata as { payload_hash: string; result: unknown } | undefined;
  }

  async importSetupCsv(user: AuthUser, schoolId: string, body: unknown, request: Request) {
    const data = setupCsvSchema.parse(body), hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const header = request.headers["x-thatcampus-retained-action"];
    if (header !== undefined && header !== data.command_id) throw new BadRequestException("The import command does not match the retained request.");
    const scope = { schoolId, actorId: user.id, domain: "setup" as const, id: data.command_id };
    try {
      return await this.db.transaction().execute(async db => {
        await this.requireAdmin(user, schoolId, db);
        if (user.active_school_id !== schoolId || !user.is_active) throw new ForbiddenException("Select this institution before importing.");
        const state = await retainedWriteState(db, scope);
        const retained = await this.readSetupCsvReceipt(db, user.id, schoolId, data.command_id);
        if (retained) {
          if (retained.payload_hash !== hash) throw new ConflictException("This import key belongs to a different import.");
          return retained.result;
        }
        if (state) throw new ConflictException("This import key is already used or discarded.");
        const saved = data.kind === "resource_types"
          ? { rows: await this.importResourceTypes(db, user, schoolId, data) }
          : await this.importCampusRows(db, user, schoolId, data);
        const result = { command_id: data.command_id, school_id: schoolId, kind: data.kind, ...saved };
        await db.insertInto("institution_setup_audits").values({
          school_id: schoolId, actor_id: user.id, target_id: data.command_id, target_type: "setup_csv_import",
          action: "setup.csv.imported", metadata: { payload_hash: hash, result },
        }).execute();
        await recordRetainedWrite(db, scope, "committed");
        return result;
      });
    } catch (error) {
      const problem = error as { code?: string; constraint?: string };
      if (problem.code === "23505" && problem.constraint === "campus_resource_types_school_id_code_key") {
        throw new UnprocessableEntityException("A resource type code already exists. No rows were imported.");
      }
      if (problem.code === "23505" && ["campus_spaces_campus_id_code_key", "campus_resource_holdings_asset_tag_idx"].includes(problem.constraint ?? "")) {
        throw new UnprocessableEntityException("A place code or asset tag already exists. No rows were imported.");
      }
      throw error;
    }
  }

  private async importCampusRows(db: Transaction<Database>, user: AuthUser, schoolId: string,
    data: Exclude<SetupCsv, { kind: "resource_types" }>) {
    await this.lockPlaceCreationContext(db, user, schoolId);
    const campus = await this.campus(schoolId, data.campus_id, db);
    if (campus.status !== "active") throw new UnprocessableEntityException("Choose an active campus.");
    const existing = await db.selectFrom("campus_spaces").select(["id", "code", "status"])
      .where("school_id", "=", schoolId).where("campus_id", "=", campus.id).execute();
    const places = new Map(existing.map(place => [place.code, place]));
    const rows = data.kind === "spaces"
      ? await this.importSpaces(db, user, schoolId, data, places)
      : await this.importEquipment(db, user, schoolId, data, places);
    return { campus_id: campus.id, rows };
  }

  private async importResourceTypes(db: Transaction<Database>, user: AuthUser, schoolId: string,
    data: Extract<SetupCsv, { kind: "resource_types" }>) {
    await lockCampusSpaceUse(db, schoolId);
    const institution = await db.selectFrom("schools").select(["id", "name"]).where("id", "=", schoolId).executeTakeFirstOrThrow();
    const codes = data.rows.map(row => row.code);
    if (new Set(codes).size !== codes.length) {
      throw new UnprocessableEntityException("Each new resource type needs a unique code. No rows were imported.");
    }
    const existing = await db.selectFrom("campus_resource_types").select("code")
      .where("school_id", "=", schoolId).where("code", "in", codes).executeTakeFirst();
    if (existing) throw new UnprocessableEntityException(`Resource type code ${existing.code} already exists. No rows were imported.`);
    const result = [];
    for (const row of data.rows) {
      const saved = await this.saveResourceTypeIn(db, user, institution, row, null, data.command_id);
      result.push({ ...row, id: saved.id });
    }
    return result;
  }

  private async importSpaces(db: Transaction<Database>, user: AuthUser, schoolId: string,
    data: Extract<SetupCsv, { kind: "spaces" }>, places: Map<string, { id: string; code: string; status: string }>) {
    const byCode = new Map(data.rows.map(row => [row.code, row]));
    if (byCode.size !== data.rows.length || data.rows.some(row => places.has(row.code))) {
      throw new UnprocessableEntityException("Every place needs a new, unique code on this campus.");
    }
    const ordered: typeof data.rows = [], visiting = new Set<string>(), visited = new Set<string>();
    const visit = (row: typeof data.rows[number]) => {
      if (visiting.has(row.code)) throw new UnprocessableEntityException(`Parent places form a loop at ${row.code}.`);
      if (visited.has(row.code)) return;
      visiting.add(row.code);
      if (row.parent_code) {
        const parent = byCode.get(row.parent_code);
        if (parent) visit(parent);
        else if (places.get(row.parent_code)?.status !== "active") throw new UnprocessableEntityException(`Parent code ${row.parent_code} is unavailable on this campus.`);
      }
      visiting.delete(row.code);
      visited.add(row.code);
      ordered.push(row);
    };
    data.rows.forEach(visit);
    const ids = new Map<string, { id: string; parent_space_id: string | null }>();
    for (const row of ordered) {
      const parentId = row.parent_code ? places.get(row.parent_code)!.id : null;
      const hex = createHash("sha256").update(`setup-csv:${data.command_id}:${row.code}`).digest("hex");
      const key = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      const { row: place } = await this.createSpaceInTransaction(db, user, schoolId, {
        name: row.name, kind: row.kind, code: row.code, capacity: row.capacity, campus_id: data.campus_id,
        parent_space_id: parentId, create_campus_if_missing: true, idempotency_key: key,
      }, { requestId: data.command_id, headers: {} });
      const id = uuid.parse(place.id);
      places.set(row.code, { id, code: row.code, status: "active" });
      ids.set(row.code, { id, parent_space_id: parentId });
    }
    return data.rows.map(row => ({ ...row, ...ids.get(row.code)! }));
  }

  private async importEquipment(db: Transaction<Database>, user: AuthUser, schoolId: string,
    data: Extract<SetupCsv, { kind: "equipment" }>, places: Map<string, { id: string; status: string }>) {
    const types = await db.selectFrom("campus_resource_types").select(["id", "code", "tracking_mode"])
      .where("school_id", "=", schoolId).where("is_active", "=", true).execute();
    const byCode = new Map(types.map(type => [type.code, type]));
    const tags = data.rows.flatMap(row => row.asset_tag ? [row.asset_tag] : []);
    if (new Set(tags).size !== tags.length || tags.length && await db.selectFrom("campus_resource_holdings").select("id")
      .where("school_id", "=", schoolId).where("asset_tag", "in", tags).executeTakeFirst()) {
      throw new UnprocessableEntityException("Every asset tag must be new and unique in this institution.");
    }
    const result = [];
    for (const [index, row] of data.rows.entries()) {
      const type = byCode.get(row.resource_type_code), place = row.place_code ? places.get(row.place_code) : undefined;
      if (!type) throw new UnprocessableEntityException(`Row ${index + 2}: resource type ${row.resource_type_code} is unavailable.`);
      if (row.place_code && place?.status !== "active") throw new UnprocessableEntityException(`Row ${index + 2}: place ${row.place_code} is unavailable on this campus.`);
      if (type.tracking_mode === "individual" ? row.quantity !== 1 || !row.asset_tag : !!row.asset_tag) {
        throw new UnprocessableEntityException(`Row ${index + 2}: individual items need quantity 1 and an asset tag. Pooled items have no asset tag.`);
      }
      const holding = await this.saveHoldingIn(db, user, schoolId, null, holdingCreate.parse({
        campus_id: data.campus_id, space_id: place?.id ?? null, resource_type_id: type.id,
        name: row.name, quantity: row.quantity, asset_tag: row.asset_tag,
      }), data.command_id);
      result.push({ ...row, id: holding.id, resource_type_id: type.id, space_id: place?.id ?? null });
    }
    return result;
  }


  async placeClass(user: AuthUser, schoolId: string, classId: string, body: unknown, request: Request) {
    const data = placement.parse(body);
    const row = await this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      await this.admitSetupWrite(db, user, schoolId, request);
      await lockCampusSpaceUse(db, schoolId);
      return this.placeClassIn(db, user, schoolId, classId, data, request.requestId);
    });
    await this.externalAudit("institution.setup.class_placement.updated", request, user, schoolId, "class_section", classId);
    return row;
  }

  /** Catalogue creation and its first placement commit in the same owning transaction. */
  async placeNewClassIn(db: Transaction<Database>, user: AuthUser, schoolId: string, classId: string,
    requested: { campus_id?: string | undefined; home_space_id?: string | undefined }, requestId?: string) {
    await this.requireAdmin(user, schoolId, db);
    await lockCampusSpaceUse(db, schoolId);
    const campus = await this.initialPlacement(db, schoolId, requested.campus_id);
    if (!campus) return null;
    return this.placeClassIn(db, user, schoolId, classId, {
      ...campus, home_space_id: requested.home_space_id ?? null, expected_current_revision: null,
    }, requestId);
  }

  private async initialPlacement(db: Transaction<Database>, schoolId: string, campusId?: string) {
    const campuses = await db.selectFrom("institution_campuses").select(["id", "timezone"])
      .where("school_id", "=", schoolId).where("status", "=", "active")
      .$if(!!campusId, query => query.where("id", "=", campusId!)).limit(2).execute();
    const campus = campuses.length === 1 ? campuses[0] : undefined;
    if (!campus) {
      if (campusId) throw new UnprocessableEntityException("Choose a current active campus in this institution.");
      return null;
    }
    const { effective_from } = (await sql<{ effective_from: string }>`SELECT
      (${executionNow()}::timestamptz AT TIME ZONE ${campus.timezone})::date::text AS effective_from`.execute(db)).rows[0]!;
    return { campus_id: campus.id, effective_from };
  }

  private async placeClassIn(db: Transaction<Database>, user: AuthUser, schoolId: string, classId: string,
    data: z.infer<typeof placement>, requestId?: string) {
    const campus = await this.campus(schoolId, data.campus_id, db);
    const space = data.home_space_id ? await this.space(schoolId, data.campus_id, data.home_space_id, db) : null;
    if (campus.status !== "active") throw new UnprocessableEntityException("Choose an active campus.");
    if (space && (campus.campus_type === "virtual" || space.status !== "active" || !isCampusHomeRoomKind(space.kind))) {
      throw new UnprocessableEntityException("Choose an active classroom, laboratory, workshop, auditorium or seminar hall on this campus.");
    }
    const section = await db.selectFrom("class_sections").select(["id", "grade", "section", "cohort_kind", "revision"]).where("id", "=", classId).where("school_id", "=", schoolId).executeTakeFirst(); if (!section) throw new NotFoundException("Class not found in this institution.");
    const current = await db.selectFrom("class_campus_placements").selectAll().where("class_section_id", "=", classId).where("is_primary", "=", true).where("effective_from", "<=", data.effective_from).where((eb) => eb.or([eb("effective_until", "is", null), eb("effective_until", ">=", data.effective_from)])).forUpdate().executeTakeFirst();
    if ((current?.revision ?? null) !== data.expected_current_revision) throw new ConflictException("Class placement changed. Refresh and review the latest version.");
    if (current && current.effective_from >= data.effective_from) throw new ConflictException("Choose a date after the current placement began.");
    if (current) await db.updateTable("class_campus_placements").set({ effective_until: sql<string>`${data.effective_from}::date-1`, assigned_by: user.id }).where("id", "=", current.id).where("revision", "=", current.revision).execute();
    const saved = await db.insertInto("class_campus_placements").values({ school_id: schoolId, class_section_id: classId, campus_id: data.campus_id, home_space_id: data.home_space_id ?? null, is_primary: true, effective_from: data.effective_from, effective_until: null, assigned_by: user.id }).returningAll().executeTakeFirstOrThrow();
    const classRef = this.ref("academic_structure", section.id);
    const campusRef = this.ref("campus_topology", campus.id);
    const effectiveFrom = await this.placementInstant(db, data.effective_from, campus.timezone);
    const relationships = [
      this.setRelationship({ type: "located_in", source: classRef, target: campusRef, effectiveFrom, sourceRecordId: saved.id, sourceRevision: saved.revision }),
      space
        ? this.setRelationship({ type: "home_space", source: classRef, target: this.ref("campus_topology", space.id), effectiveFrom, sourceRecordId: saved.id, sourceRevision: saved.revision })
        : this.clearRelationship({ type: "home_space", source: classRef, effectiveFrom, sourceRecordId: saved.id, sourceRevision: saved.revision }),
    ];
    await this.setupEvent(db, { schoolId, actorId: user.id, action: "class.placement.updated", targetType: "class_section", targetId: classId, metadata: { campus_id: data.campus_id, effective_from: data.effective_from }, requestId,
      model: { target: classRef, entities: [this.classEntity(section), this.campusEntity(campus), ...(space ? [this.spaceEntity(space)] : [])], relationships, expectedRevision: data.expected_current_revision, resultingRevision: saved.revision, safeContext: { campus_id: data.campus_id, home_space_id: data.home_space_id ?? null, effective_from: data.effective_from } } });
    return saved;
  }
  async placeStaff(user: AuthUser, schoolId: string, staffId: string, body: unknown, request: Request) {
    const data = staffPlacement.parse(body);
    const row = await this.db.transaction().execute(async db => {
      await this.requireAdmin(user, schoolId, db);
      await this.admitSetupWrite(db, user, schoolId, request);
      return this.placeStaffIn(db, user, schoolId, staffId, data, request.requestId);
    });
    await this.externalAudit("institution.setup.staff_placement.updated", request, user, schoolId, "staff_profile", staffId);
    return row;
  }

  /** Resolve an omitted initial campus in the same transaction as the new work profile. */
  async placeNewStaffIn(db: Transaction<Database>, user: AuthUser, schoolId: string, staffId: string,
    requested?: { campus_id: string; effective_from: string }, requestId?: string) {
    if (requested) return this.placeStaffIn(db, user, schoolId, staffId, { ...requested, expected_current_revision: null }, requestId);
    await this.requireAdmin(user, schoolId, db);
    await lockCampusSpaceUse(db, schoolId);
    const campus = await this.initialPlacement(db, schoolId);
    return campus ? this.placeStaffIn(db, user, schoolId, staffId, { ...campus, expected_current_revision: null }, requestId) : null;
  }

  async placeStaffIn(db: Transaction<Database>, user: AuthUser, schoolId: string, staffId: string,
    data: z.infer<typeof staffPlacement>, requestId?: string) {
    await this.requireAdmin(user, schoolId, db);
    await lockCampusSpaceUse(db, schoolId);
    const campus = await this.campus(schoolId, data.campus_id, db);
    if (campus.status !== 'active') throw new BadRequestException('Choose an active campus.');
    const profile = await db.selectFrom("staff_profiles as profile").innerJoin("school_people as person", join => join.onRef("person.id","=","profile.person_id").onRef("person.school_id","=","profile.school_id")).select(["profile.id", "person.first_name", "person.last_name", "profile.status", "profile.revision"]).where("profile.id", "=", staffId).where("profile.school_id", "=", schoolId).executeTakeFirst(); if (!profile) throw new NotFoundException("Staff member not found in this institution.");
    const current = await db.selectFrom("staff_campus_assignments").selectAll().where("staff_profile_id", "=", staffId).where("is_primary", "=", true).where("effective_from", "<=", data.effective_from).where((eb) => eb.or([eb("effective_until", "is", null), eb("effective_until", ">=", data.effective_from)])).forUpdate().executeTakeFirst();
    if ((current?.revision ?? null) !== data.expected_current_revision) throw new ConflictException("Staff campus assignment changed. Refresh and review the latest version.");
    if (current && current.effective_from >= data.effective_from) throw new ConflictException("Choose a date after the current assignment began.");
    if (current) await db.updateTable("staff_campus_assignments").set({ effective_until: sql<string>`${data.effective_from}::date-1`, assigned_by: user.id }).where("id", "=", current.id).where("revision", "=", current.revision).execute();
    const saved = await db.insertInto("staff_campus_assignments").values({ school_id: schoolId, staff_profile_id: staffId, campus_id: data.campus_id, is_primary: true, effective_from: data.effective_from, effective_until: null, assigned_by: user.id }).returningAll().executeTakeFirstOrThrow();
    const staffRef = this.ref("people", profile.id);
    const campusRef = this.ref("campus_topology", campus.id);
    await this.setupEvent(db, { schoolId, actorId: user.id, action: "staff.placement.updated", targetType: "staff_profile", targetId: staffId, metadata: { campus_id: data.campus_id, effective_from: data.effective_from }, requestId,
      model: { target: staffRef, entities: [this.staffEntity(profile), this.campusEntity(campus)], relationships: [this.setRelationship({ type: "assigned_to", source: staffRef, target: campusRef, effectiveFrom: await this.placementInstant(db, data.effective_from, campus.timezone), sourceRecordId: saved.id, sourceRevision: saved.revision })], expectedRevision: data.expected_current_revision, resultingRevision: saved.revision, safeContext: { campus_id: data.campus_id, effective_from: data.effective_from } } });
    return saved;
  }
}
