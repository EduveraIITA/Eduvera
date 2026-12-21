import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthenticatedRequest, AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { DOMAIN_COMMAND_GATEWAY_PORT, type DomainCommandGatewayPort } from "../campus-model-core/domain-command-gateway.port.js";
import { DOMAIN_COMMAND_RECEIPT_READ_PORT, type DomainCommandReceiptReadPort } from "../campus-model-core/domain-command-receipt-read.port.js";
import { DOMAIN_EVENT_JOURNAL_PORT, type DomainEventJournalPort } from "../campus-model-core/domain-event-journal.port.js";
import { randomUUID } from "node:crypto";
import { SchoolEventService } from "../school/school-event.service.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { publishedPolicyVersions } from "./published-policy-versions.js";
import { policyFamilyApplicability, regulatoryJurisdictionUnconfirmed, resolvePolicyPacks } from "./policy-applicability.js";
import { assertCountryChange } from "../common/institution-country.js";
import { readInstitutionPresentation } from "../institution-setup/institution-presentation.js";
import { requireAdoptedFeeAuthority } from "./fee-authority-basis.js";
import type {
  GovernanceAuthoritySourceReceipt,
  GovernanceDecisionAuthorityPort,
  GovernanceDecisionAuthorityReceipt,
  GovernanceDecisionMatter,
} from "./decision-authority.port.js";

type Db = Kysely<Database> | Transaction<Database>;
type MemberRole = "admin" | "staff" | "guardian" | "student" | "member";
const uuid = z.string().uuid();
const date = z.iso.date();
const roles = z.array(z.enum(["admin", "staff", "guardian", "student", "member"])).min(1).transform((items) => [...new Set(items)]);
const profileInput = z.object({
  institution_kind: z.enum(["school", "college", "coaching", "hybrid"]),
  country_code: z.string().trim().regex(/^[a-z]{2}$/i).transform((value) => value.toUpperCase()),
  state_code: z.string().trim().max(12), district: z.string().trim().max(120),
  management_kind: z.enum(["government", "government_aided", "private_unaided", "trust_society", "corporate", "other"]),
  delivery_mode: z.enum(["in_person", "online", "hybrid"]),
  education_levels: z.array(z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/)).min(1).max(12).transform((items) => [...new Set(items)]),
  regulator_codes: z.array(z.string().trim().min(1).max(48)).max(12).transform((items) => [...new Set(items.map((item) => item.toUpperCase()))]),
  capability_packs: z.array(z.string().trim().regex(/^[a-z][a-z0-9_]{2,63}$/)).max(12).transform((items) => [...new Set(items)]),
  recognition_reference: z.string().trim().max(180), affiliation_reference: z.string().trim().max(180),
  residential: z.boolean(), transport_provided: z.boolean(), minors_enrolled: z.boolean(),
  staff_count_band: z.enum(["0_9", "10_49", "50_99", "100_249", "250_plus"]),
  reviewed_on: date.nullable(), review_note: z.string().trim().max(1000), expected_revision: z.number().int().positive(),
});
const draftInput = z.object({
  title: z.string().trim().min(3).max(180), summary: z.string().trim().max(600),
  body_markdown: z.string().trim().max(50_000), audience_roles: roles,
  requires_acknowledgement: z.boolean(), effective_on: date.nullable(), review_due_on: date.nullable(),
  source_note: z.string().trim().max(1000), expected_revision: z.number().int().positive().optional(),
}).superRefine((value, context) => {
  if (value.effective_on && value.review_due_on && value.review_due_on < value.effective_on) {
    context.addIssue({ code: "custom", message: "Review date cannot be before the effective date.", path: ["review_due_on"] });
  }
});
const revisionInput = z.object({ expected_revision: z.number().int().positive() });
const reviewInput = z.object({
  decision: z.enum(["publish", "reject"]), expected_revision: z.number().int().positive(),
  note: z.string().trim().min(5).max(1000), override_reason: z.string().trim().max(1000).default(""),
});
const acknowledgementInput = z.object({ acknowledgement_text: z.string().trim().min(5).max(240) });
const authorityDraftInput = z.object({
  legal_operator_name: z.string().trim().min(2).max(180),
  lead_officeholder_name: z.string().trim().min(2).max(180),
  lead_is_current_user: z.boolean().default(false),
  authority_basis_title: z.string().trim().min(3).max(180),
  authority_reference: z.string().trim().max(240).default(""),
});

interface DecisionAuthorityAppointmentCandidate {
  id: string;
  revision: number;
  person_id: string;
  linked_user_id: string | null;
  starts_on: string;
  ends_on: string | null;
  status: "proposed" | "active" | "future" | "suspended" | "ended";
  appointment_kind: "appointed" | "elected" | "nominated" | "ex_officio" | "acting";
  authority_source_id: string | null;
  evidence_reference: string;
}

function dateInInclusiveInterval(dateValue: string, from: string | null, until: string | null) {
  return (from === null || from <= dateValue) && (until === null || dateValue <= until);
}

function dateInTimeZone(value: Date, timeZone: string) {
  if (Number.isNaN(value.getTime())) throw new BadRequestException("Authority evaluation time is invalid.");
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value);
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    if (!values.year || !values.month || !values.day) throw new Error("Incomplete date");
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    throw new ConflictException("The institution timezone is invalid, so decision authority cannot be evaluated.");
  }
}

function unavailableDecisionAuthority(message: string): never {
  throw new ConflictException(message);
}

const decisionMatterLabels: Record<GovernanceDecisionMatter, { label: string; title: string; request: string }> = {
  staff_leave_decision: { label: "staff leave", title: "Staff leave", request: "this staff-leave request" },
  transport_duty_change_decision: { label: "transport duty change", title: "Transport duty change", request: "this transport duty change" },
  fee_instalment_decision: { label: "fee instalment", title: "Fee instalment", request: "this fee-instalment request" },
};

@Injectable()
export class GovernanceService implements GovernanceDecisionAuthorityPort {
  constructor(private readonly db: DatabaseService, private readonly events: SchoolEventService,
    @Optional() @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities?: HumanAgentIdentityPort,
    @Optional() @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly gateway?: DomainCommandGatewayPort,
    @Optional() @Inject(DOMAIN_EVENT_JOURNAL_PORT) private readonly journal?: DomainEventJournalPort,
    @Optional() @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT) private readonly receipts?: DomainCommandReceiptReadPort) {}

  private async memberships(user: AuthUser, schoolId: string, db: Db = this.db) {
    uuid.parse(schoolId);
    const rows = await db.selectFrom("school_memberships").select("role")
      .where("school_id", "=", schoolId).where("user_id", "=", user.id).where("is_active", "=", true).execute();
    if (!rows.length) throw new ForbiddenException("Active institution membership is required.");
    return rows.map((item) => item.role);
  }

  private async admin(user: AuthUser, schoolId: string, db: Db = this.db) {
    const memberRoles = await this.memberships(user, schoolId, db);
    if (!memberRoles.includes("admin")) throw new ForbiddenException("Institution administrator access is required.");
  }

  async resolveDecisionOwner(
    transaction: Transaction<Database>,
    schoolId: string,
    matterCode: GovernanceDecisionMatter,
    at: Date,
  ): Promise<GovernanceDecisionAuthorityReceipt> {
    uuid.parse(schoolId);
    const evaluatedAt = new Date(at.getTime());
    if (Number.isNaN(evaluatedAt.getTime())) throw new BadRequestException("Authority evaluation time is invalid.");

    const school = await transaction.selectFrom("schools")
      .select(["id", "timezone"])
      .where("id", "=", schoolId)
      .forShare()
      .executeTakeFirst();
    if (!school) throw new NotFoundException("Institution was not found.");
    const effectiveDate = dateInTimeZone(evaluatedAt, school.timezone);
    const decisionMatter = decisionMatterLabels[matterCode];
    const decisionLabel = decisionMatter.label;

    const rules = await transaction.selectFrom("institution_decision_matter_rules")
      .selectAll()
      .where("school_id", "=", schoolId)
      .where("code", "=", matterCode)
      .forShare()
      .execute();
    const effectiveRules = rules.filter((rule) => rule.status === "confirmed"
      && rule.effective_from !== null
      && dateInInclusiveInterval(effectiveDate, rule.effective_from, rule.effective_until));
    if (effectiveRules.length === 0) {
      return unavailableDecisionAuthority(`No confirmed decision route is effective for ${decisionLabel}.`);
    }
    if (effectiveRules.length !== 1) {
      return unavailableDecisionAuthority(`More than one decision route is effective for ${decisionLabel}.`);
    }
    const rule = effectiveRules[0]!;
    if (!["individual", "delegated"].includes(rule.decision_mode)
      || !rule.decision_office_id
      || rule.decision_body_id) {
      return unavailableDecisionAuthority(`${decisionMatter.title} requires one configured individual or delegated decision owner.`);
    }

    const office = await transaction.selectFrom("institution_governance_offices")
      .selectAll()
      .where("school_id", "=", schoolId)
      .where("id", "=", rule.decision_office_id)
      .forShare()
      .executeTakeFirst();
    if (!office || office.status !== "active") {
      return unavailableDecisionAuthority(`The configured ${decisionLabel} decision office is not active.`);
    }

    const appointments = await transaction.selectFrom("institution_governance_appointments as appointment")
      .select([
        "appointment.id",
        "appointment.revision",
        "appointment.person_id",
        "appointment.linked_user_id",
        "appointment.starts_on",
        "appointment.ends_on",
        "appointment.status",
        "appointment.appointment_kind",
        "appointment.authority_source_id",
        "appointment.evidence_reference",
      ])
      .where("appointment.school_id", "=", schoolId)
      .where("appointment.office_id", "=", office.id)
      .forShare()
      .execute() as DecisionAuthorityAppointmentCandidate[];
    const effectiveAppointments = appointments.filter((appointment) => appointment.status === "active"
      && dateInInclusiveInterval(effectiveDate, appointment.starts_on, appointment.ends_on));
    if (effectiveAppointments.length === 0) {
      return unavailableDecisionAuthority(`The ${decisionLabel} decision office has no effective officeholder.`);
    }
    if (effectiveAppointments.length !== 1) {
      return unavailableDecisionAuthority(`The ${decisionLabel} decision office has ambiguous effective officeholders.`);
    }
    const appointment = effectiveAppointments[0]!;
    if (!appointment.linked_user_id) {
      return unavailableDecisionAuthority(`The ${decisionLabel} decision officeholder is not linked to one active institution account.`);
    }
    const person = await transaction.selectFrom("school_people")
      .select(["id", "revision"])
      .where("school_id", "=", schoolId)
      .where("id", "=", appointment.person_id)
      .forShare()
      .executeTakeFirst();
    const linkedUser = await transaction.selectFrom("users")
      .select(["id", "is_active"])
      .where("id", "=", appointment.linked_user_id)
      .where("is_active", "=", true)
      .forShare()
      .executeTakeFirst();
    const activeMemberships = await transaction.selectFrom("school_memberships")
      .select(["id", "role", "is_active"])
      .where("school_id", "=", schoolId)
      .where("user_id", "=", appointment.linked_user_id)
      .where("is_active", "=", true)
      .forShare()
      .execute();
    if (!person || !linkedUser || activeMemberships.length === 0) {
      return unavailableDecisionAuthority(`The ${decisionLabel} decision officeholder is not linked to one active institution account.`);
    }

    const authoritySourceIds = [...new Set([
      ...rule.authority_source_ids,
      office.authority_source_id,
      appointment.authority_source_id,
    ].filter((sourceId): sourceId is string => sourceId !== null))];
    if (authoritySourceIds.length === 0) {
      return unavailableDecisionAuthority(`The ${decisionLabel} decision route has no authority source.`);
    }
    const sources = await transaction.selectFrom("institution_authority_sources")
      .select([
        "id",
        "revision",
        "source_kind",
        "reference",
        "provision",
        "evidence_reference",
        "verification_state",
        "effective_from",
        "effective_until",
        "verified_by",
        "verified_at",
      ])
      .where("school_id", "=", schoolId)
      .where("id", "in", authoritySourceIds)
      .forShare()
      .execute();
    const effectiveSources = sources.filter((source) => ["verified", "self_attested"].includes(source.verification_state)
      && source.effective_from !== null
      && dateInInclusiveInterval(effectiveDate, source.effective_from, source.effective_until));
    if (sources.length !== authoritySourceIds.length || effectiveSources.length !== authoritySourceIds.length) {
      return unavailableDecisionAuthority(`The ${decisionLabel} decision route has missing, unconfirmed or expired authority evidence.`);
    }
    const sourceReceipts = effectiveSources
      .map((source) => ({
        id: source.id,
        revision: source.revision,
        source_kind: source.source_kind,
        reference: source.reference,
        provision: source.provision,
        evidence_reference: source.evidence_reference,
        verification_state: source.verification_state as GovernanceAuthoritySourceReceipt["verification_state"],
        effective_from: source.effective_from!,
        effective_until: source.effective_until,
        verified_by: source.verified_by,
        verified_at: source.verified_at?.toISOString() ?? null,
      }))
      .sort((left, right) => left.id.localeCompare(right.id));

    const feeBasis = matterCode === "fee_instalment_decision" ? await requireAdoptedFeeAuthority(transaction, schoolId, rule,
      office.id, appointment.id, appointment.linked_user_id, this.identities, evaluatedAt) : undefined;
    return {
      school_id: schoolId,
      matter_code: matterCode,
      evaluated_at: evaluatedAt.toISOString(),
      effective_date: effectiveDate,
      institution_timezone: school.timezone,
      decision_mode: rule.decision_mode as GovernanceDecisionAuthorityReceipt["decision_mode"],
      user_id: appointment.linked_user_id,
      account: { id: linkedUser.id, is_active: true },
      memberships: activeMemberships
        .map((membership) => ({ id: membership.id, role: membership.role, is_active: true as const }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      person: { id: person.id, revision: person.revision },
      office: {
        id: office.id,
        revision: office.revision,
        status: "active",
        authority_source_id: office.authority_source_id,
      },
      appointment: {
        id: appointment.id,
        revision: appointment.revision,
        status: "active",
        appointment_kind: appointment.appointment_kind,
        starts_on: appointment.starts_on,
        ends_on: appointment.ends_on,
        authority_source_id: appointment.authority_source_id,
        evidence_reference: appointment.evidence_reference,
      },
      rule: {
        id: rule.id,
        revision: rule.revision,
        status: "confirmed",
        decision_mode: rule.decision_mode as GovernanceDecisionAuthorityReceipt["decision_mode"],
        effective_from: rule.effective_from!,
        effective_until: rule.effective_until,
        conditions_summary: rule.conditions_summary,
        authority_source_ids: [...rule.authority_source_ids].sort(),
      },
      sources: sourceReceipts,
      ...(feeBasis ? { fee_instalment_basis: feeBasis } : {}),
    };
  }

  async assertDecisionAuthority(
    transaction: Transaction<Database>,
    schoolId: string,
    matterCode: GovernanceDecisionMatter,
    userId: string,
    at: Date,
  ): Promise<GovernanceDecisionAuthorityReceipt> {
    uuid.parse(userId);
    const authority = await this.resolveDecisionOwner(transaction, schoolId, matterCode, at);
    if (authority.user_id !== userId) {
      throw new ForbiddenException(`The current officeholder must decide ${decisionMatterLabels[matterCode].request}.`);
    }
    return authority;
  }

  private async audit(db: Db, user: AuthUser, schoolId: string, action: string, targetType: "regulatory_profile" | "policy_version" | "policy_acknowledgement" | "authority_setup" | "authority_source" | "office" | "body" | "seat" | "appointment" | "mandate" | "decision_rule", targetId: string | null, metadata: Record<string, unknown> = {}) {
    await db.insertInto("institution_governance_audits").values({ school_id: schoolId, actor_id: user.id, action, target_type: targetType, target_id: targetId, metadata }).execute();
  }

  private async policyAudience(db:Transaction<Database>,schoolId:string,roles:readonly string[]) {
    const rows=await db.selectFrom("school_memberships as membership").innerJoin("users as account","account.id","membership.user_id")
      .select("membership.user_id").where("membership.school_id","=",schoolId).where("membership.is_active","=",true).where("account.is_active","=",true)
      .where("membership.role","in",roles as MemberRole[]).where(sql<boolean>`(membership.role<>'member' OR membership.access_scope='campus')`).execute();
    return [...new Set(rows.map(row=>row.user_id))];
  }

  private async enqueue(db: Transaction<Database>, schoolId: string, eventType: string, versionId: string, revision: number, audience: string[], notification: Record<string, unknown> | null = null, idempotencySuffix = "", notificationAudience = audience) {
    await db.insertInto("event_outbox").values({
      school_id: schoolId, event_type: eventType, aggregate_type: "institution_policy_version", aggregate_id: versionId,
      audience_user_ids: [...new Set(audience)], payload: { version_id: versionId, revision, refresh: ["governance", "policies", "notifications", "attention", "requests", "workspace"] },
      idempotency_key: `${eventType}:${versionId}:${revision}${idempotencySuffix ? `:${idempotencySuffix}` : ""}`, notification_user_ids: notification ? [...new Set(notificationAudience)] : [], notification_payload: notification as any,
    }).onConflict((conflict) => conflict.column("idempotency_key").doNothing()).execute();
  }

  async workspace(user: AuthUser, schoolId: string) {
    await this.admin(user, schoolId);
    const [source, school] = await Promise.all([
      this.db.selectFrom("institution_regulatory_profiles as profile").selectAll("profile")
        .select(regulatoryJurisdictionUnconfirmed.as("jurisdiction_unconfirmed"))
        .where("school_id", "=", schoolId).executeTakeFirst(),
      this.db.selectFrom("schools").select("timezone").where("id", "=", schoolId).executeTakeFirst(),
    ]);
    if (!source || !school) throw new NotFoundException("Institution regulatory profile is not initialised.");
    const { jurisdiction_unconfirmed, ...profile } = source;
    const familiesResult = await sql<Record<string, unknown>>`SELECT family.*,
        current.id AS current_version_id,current.version AS current_version,current.status AS current_status,
        current.summary AS current_summary,current.effective_on AS current_effective_on,current.review_due_on::text AS current_review_due_on,
        current.requires_acknowledgement AS current_requires_acknowledgement,current.revision AS current_revision,
        work.id AS work_version_id,work.version AS work_version,work.status AS work_status,work.title AS work_title,
        work.summary AS work_summary,work.body_markdown AS work_body_markdown,work.audience_roles AS work_audience_roles,
        work.requires_acknowledgement AS work_requires_acknowledgement,work.effective_on AS work_effective_on,
        work.review_due_on AS work_review_due_on,work.source_note AS work_source_note,work.revision AS work_revision,
        work.created_by AS work_created_by,work.submitted_by AS work_submitted_by,
        ${policyFamilyApplicability} AS applicable
      FROM institution_policy_families family
      JOIN institution_regulatory_profiles profile ON profile.school_id=family.school_id
      LEFT JOIN LATERAL (SELECT version.* FROM institution_policy_versions version WHERE version.family_id=family.id AND version.status='published' LIMIT 1) current ON true
      LEFT JOIN LATERAL (SELECT version.* FROM institution_policy_versions version WHERE version.family_id=family.id AND version.status IN ('draft','in_review') ORDER BY version.version DESC LIMIT 1) work ON true
      WHERE family.school_id=${schoolId}::uuid AND family.is_active ORDER BY family.sort_order,family.title`.execute(this.db);
    const audits = await sql<Record<string, unknown>>`SELECT audit.*,actor.first_name,actor.last_name FROM institution_governance_audits audit
      JOIN users actor ON actor.id=audit.actor_id WHERE audit.school_id=${schoolId}::uuid ORDER BY audit.created_at DESC LIMIT 40`.execute(this.db);
    const families = familiesResult.rows;
    const applicable = families.filter((item) => item.applicable === true);
    return {
      profile: jurisdiction_unconfirmed ? { ...profile, country_code: "" } : profile,
      suggested_country_code: jurisdiction_unconfirmed
        ? (await readInstitutionPresentation(this.db, schoolId))?.startingCountry ?? null
        : null,
      families, audits: audits.rows, timezone: school.timezone,
      authority: await this.authorityData(this.db, schoolId),
      metrics: {
        applicable: applicable.length,
        published: applicable.filter((item) => item.current_status === "published").length,
        in_review: applicable.filter((item) => item.work_status === "in_review").length,
        review_due: applicable.filter((item) => typeof item.current_review_due_on === "string" && item.current_review_due_on <= new Date(executionNow().getTime() + 30 * 86400_000).toISOString().slice(0, 10)).length,
      },
    };
  }

  private async authorityData(db: Db, schoolId: string) {
    const [sourcesResult, officesResult, bodiesResult, rulesResult] = await Promise.all([
      sql<Record<string, unknown>>`SELECT id,code,title,source_kind,issuer,jurisdiction,reference,provision,
        evidence_reference,verification_state,effective_from,effective_until,revision
        FROM institution_authority_sources WHERE school_id=${schoolId}::uuid
        ORDER BY CASE verification_state WHEN 'verified' THEN 0 WHEN 'self_attested' THEN 1 WHEN 'recorded' THEN 2 ELSE 3 END,title`.execute(db),
      sql<Record<string, unknown>>`SELECT office.id,office.code,office.title,office.purpose,office.status,office.revision,
        person.first_name,person.last_name,appointment.id AS appointment_id,appointment.status AS appointment_status,
        appointment.starts_on,appointment.ends_on,appointment.linked_user_id
        FROM institution_governance_offices office
        LEFT JOIN LATERAL (
          SELECT item.* FROM institution_governance_appointments item
          WHERE item.school_id=office.school_id AND item.office_id=office.id
            AND item.status IN ('active','future','proposed')
          ORDER BY CASE item.status WHEN 'active' THEN 0 WHEN 'future' THEN 1 ELSE 2 END,item.starts_on DESC LIMIT 1
        ) appointment ON true
        LEFT JOIN school_people person ON person.school_id=office.school_id AND person.id=appointment.person_id
        WHERE office.school_id=${schoolId}::uuid AND office.status<>'retired'
        ORDER BY office.title`.execute(db),
      sql<Record<string, unknown>>`SELECT body.id,body.code,body.title,body.purpose,body.status,body.collective_authority,
        count(seat.id)::int AS seat_count,
        count(appointment.id) FILTER (WHERE appointment.status IN ('active','future'))::int AS filled_seats
        FROM institution_governance_bodies body
        LEFT JOIN institution_governance_seats seat ON seat.school_id=body.school_id AND seat.body_id=body.id AND seat.status<>'retired'
        LEFT JOIN institution_governance_appointments appointment ON appointment.school_id=seat.school_id
          AND appointment.seat_id=seat.id AND appointment.status IN ('active','future')
        WHERE body.school_id=${schoolId}::uuid AND body.status<>'retired'
        GROUP BY body.id ORDER BY body.title`.execute(db),
      sql<Record<string, unknown>>`SELECT rule.id,rule.code,rule.title,rule.category,rule.initiation_summary,
        rule.review_summary,rule.decision_summary,rule.execution_summary,rule.decision_mode,
        rule.conditions_summary,rule.material_fields,rule.status,rule.effective_from,rule.effective_until,
        office.title AS decision_office_title,body.title AS decision_body_title,mandate.title AS mandate_title,
        mandate.status AS mandate_status
        FROM institution_decision_matter_rules rule
        LEFT JOIN institution_governance_offices office ON office.school_id=rule.school_id AND office.id=rule.decision_office_id
        LEFT JOIN institution_governance_bodies body ON body.school_id=rule.school_id AND body.id=rule.decision_body_id
        LEFT JOIN institution_authority_mandates mandate ON mandate.school_id=rule.school_id AND mandate.id=rule.standing_mandate_id
        WHERE rule.school_id=${schoolId}::uuid AND rule.status<>'retired'
        ORDER BY CASE rule.status WHEN 'confirmed' THEN 0 ELSE 1 END,rule.category,rule.title`.execute(db),
    ]);
    const sources = sourcesResult.rows;
    const offices = officesResult.rows;
    const bodies = bodiesResult.rows;
    const rules = rulesResult.rows;
    const issues: Array<{ code: string; label: string; count: number }> = [];
    const unverified = sources.filter((item) => !["verified", "self_attested"].includes(String(item.verification_state))).length;
    const vacancies = offices.filter((item) => !item.appointment_id).length;
    const suggested = rules.filter((item) => item.status === "suggested").length;
    const bodyVacancies = bodies.reduce((total, item) => total + Math.max(0, Number(item.seat_count) - Number(item.filled_seats)), 0);
    if (unverified) issues.push({ code: "source_review", label: "Authority sources need review", count: unverified });
    if (vacancies) issues.push({ code: "office_vacancy", label: "Offices need an officeholder", count: vacancies });
    if (bodyVacancies) issues.push({ code: "seat_vacancy", label: "Body seats are vacant", count: bodyVacancies });
    if (suggested) issues.push({ code: "rule_confirmation", label: "Decision routes need confirmation", count: suggested });
    return {
      sources, offices, bodies, rules, issues,
      metrics: {
        sources: sources.length,
        active_appointments: offices.filter((item) => item.appointment_status === "active").length,
        confirmed_rules: rules.filter((item) => item.status === "confirmed").length,
        needs_review: issues.reduce((total, item) => total + item.count, 0),
      },
    };
  }

  async authorityWorkspace(user: AuthUser, schoolId: string) {
    await this.admin(user, schoolId);
    return this.authorityData(this.db, schoolId);
  }

  async prepareAuthorityDraft(user: AuthUser, schoolId: string, body: unknown) {
    const input = authorityDraftInput.parse(body);
    return this.db.transaction().execute(async (trx) => {
      await this.admin(user, schoolId, trx);
      const profile = await trx.selectFrom("institution_regulatory_profiles as profile").selectAll("profile")
        .select(regulatoryJurisdictionUnconfirmed.as("jurisdiction_unconfirmed"))
        .where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
      if (!profile) throw new NotFoundException("Institution regulatory profile is not initialised.");
      const school = await trx.selectFrom("schools").select(["onboarding_model", "verification_status"])
        .where("id", "=", schoolId).executeTakeFirstOrThrow();
      const existing = await trx.selectFrom("institution_authority_sources").select("id")
        .where("school_id", "=", schoolId).where("code", "not in", ["staff_leave_delegation", "fee_payment_plan_delegation"]).executeTakeFirst();
      if (existing) throw new ConflictException("Authority setup already exists. Review the current records instead of preparing a second foundation.");

      const actorIdentity = input.lead_is_current_user
        ? await this.identities?.resolveAccountEndpoint(trx, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() })
        : null;
      if (input.lead_is_current_user && !actorIdentity?.acting) {
        throw new ConflictException("Your campus person could not be verified. Restore your account link before naming yourself as officeholder.");
      }

      const source = await trx.insertInto("institution_authority_sources").values({
        school_id: schoolId, code: "institution_foundation", title: input.authority_basis_title,
        source_kind: profile.institution_kind === "coaching" ? "owner_declaration" : "governing_instrument",
        issuer: input.legal_operator_name, jurisdiction: profile.jurisdiction_unconfirmed ? "" : [profile.district, profile.state_code, profile.country_code].filter(Boolean).join(", "),
        reference: input.authority_reference, provision: "", evidence_reference: input.authority_reference,
        verification_state: school.onboarding_model === "self_service_coaching" ? "self_attested" : "recorded",
        effective_from: executionNow().toISOString().slice(0, 10), effective_until: null,
        verified_by: null, verified_at: null, created_by: user.id,
      }).returningAll().executeTakeFirstOrThrow();

      const nameParts = input.lead_officeholder_name.split(/\s+/).filter(Boolean);
      const personId = actorIdentity?.person_id ?? (await trx.insertInto("school_people").values({
        school_id: schoolId, first_name: nameParts.shift()!, last_name: nameParts.join(" "),
        contact_phone: "", contact_email: "",
      }).returning("id").executeTakeFirstOrThrow()).id;
      const today = executionNow().toISOString().slice(0, 10);
      const proposed = source.verification_state === "recorded" ? "proposed" as const : "active" as const;
      const lead = profile.institution_kind === "coaching" ? { code: "director", title: "Director" }
        : profile.institution_kind === "college" ? { code: "principal", title: "Principal" }
          : { code: "principal", title: "Principal" };
      const leadOffice = await trx.insertInto("institution_governance_offices").values({
        school_id: schoolId, code: lead.code, title: lead.title,
        purpose: "Lead day-to-day institution operations within recorded authority.", authority_source_id: source.id,
        status: proposed, created_by: user.id,
      }).returningAll().executeTakeFirstOrThrow();
      await trx.insertInto("institution_governance_appointments").values({
        school_id: schoolId, office_id: leadOffice.id, seat_id: null, person_id: personId,
        linked_user_id: input.lead_is_current_user ? user.id : null, appointment_kind: "appointed",
        starts_on: today, ends_on: null, status: proposed, authority_source_id: source.id,
        evidence_reference: input.authority_reference, created_by: user.id,
      }).execute();

      const responsibility = await trx.selectFrom("staff_responsibility_types").select("id")
        .where("school_id", "=", schoolId)
        .where("code", "=", profile.institution_kind === "coaching" ? "student_records_officer" : "class_teacher")
        .executeTakeFirst();
      if (!responsibility) throw new ConflictException("The responsibility catalogue is not ready for authority setup.");
      const routineMandate = await trx.insertInto("institution_authority_mandates").values({
        school_id: schoolId, code: "routine_learning_operations", title: "Routine learning operations",
        authority_source_id: source.id, holder_office_id: null, holder_body_id: null,
        responsibility_type_id: responsibility.id, powers: ["execute"],
        matter_codes: ["routine_learning_record"],
        limit_summary: "Only assigned learners, groups and published operating policies.",
        conditions: { requires_active_assignment: true, requires_published_policy: true },
        effective_from: today, effective_until: null, delegable: false,
        status: source.verification_state === "self_attested" ? "active" : "suggested", created_by: user.id,
      }).returningAll().executeTakeFirstOrThrow();
      await trx.insertInto("institution_decision_matter_rules").values({
        school_id: schoolId, code: "routine_learning_record", title: "Routine learning records", category: "operations",
        initiation_summary: "Assigned staff performs the scheduled work.", review_summary: "Exceptions follow the published correction route.",
        decision_summary: "Standing operational authority; no new committee decision for each record.",
        execution_summary: "The currently assigned staff member records the work within scope.",
        decision_mode: "standing", decision_office_id: null, decision_body_id: null,
        standing_mandate_id: routineMandate.id, authority_source_ids: [source.id],
        conditions_summary: "Active staff role, current responsibility and applicable published policy are all required.",
        material_fields: ["institution", "assigned_scope", "effective_date"], status: "suggested",
        effective_from: today, effective_until: null, created_by: user.id,
      }).execute();

      if (profile.institution_kind === "coaching") {
        await trx.insertInto("institution_decision_matter_rules").values({
          school_id: schoolId, code: "policy_or_financial_exception", title: "Policy or financial exception", category: "finance",
          initiation_summary: "Authorised staff prepares the request and evidence.", review_summary: "The director reviews the applicable agreement and limits.",
          decision_summary: "Director decides within the recorded owner-led authority.",
          execution_summary: "Assigned staff implements only the approved, bounded effect.",
          decision_mode: "individual", decision_office_id: leadOffice.id, decision_body_id: null,
          standing_mandate_id: null, authority_source_ids: [source.id],
          conditions_summary: "Jurisdiction-specific restrictions and the applicable agreement still apply.",
          material_fields: ["amount", "learner", "agreement_version"], status: "suggested",
          effective_from: today, effective_until: null, created_by: user.id,
        }).execute();
      } else {
        const management = await trx.insertInto("institution_governance_bodies").values({
          school_id: schoolId, code: "management", title: profile.institution_kind === "college" ? "Management body" : "Management entity",
          purpose: "Exercise reserved institutional powers recorded in the governing instruments.",
          authority_source_id: source.id, collective_authority: true, status: "proposed", created_by: user.id,
        }).returningAll().executeTakeFirstOrThrow();
        const advisory = await trx.insertInto("institution_governance_bodies").values({
          school_id: schoolId, code: profile.institution_kind === "college" ? "academic_council" : "school_management_committee",
          title: profile.institution_kind === "college" ? "Academic Council" : "School Management Committee",
          purpose: profile.institution_kind === "college" ? "Consider academic matters within the applicable college framework." : "Review school matters within its applicable constitution and rules.",
          authority_source_id: source.id, collective_authority: true, status: "proposed", created_by: user.id,
        }).returningAll().executeTakeFirstOrThrow();
        await trx.insertInto("institution_governance_seats").values({
          school_id: schoolId, body_id: advisory.id, code: "lead_ex_officio", title: `${lead.title} ex-officio seat`,
          seat_kind: "ex_officio", voting_right: "conditional", qualifying_office_id: leadOffice.id,
          required: true, term_months: null, status: "proposed", sort_order: 10, created_by: user.id,
        }).execute();
        await trx.insertInto("institution_decision_matter_rules").values([
          {
            school_id: schoolId, code: profile.institution_kind === "college" ? "curriculum_revision" : "annual_budget",
            title: profile.institution_kind === "college" ? "Curriculum revision" : "Annual budget", category: profile.institution_kind === "college" ? "academic" : "finance",
            initiation_summary: `${lead.title} prepares the proposal and supporting papers.`,
            review_summary: `${advisory.title} reviews or decides only as the applicable instrument provides.`,
            decision_summary: `${management.title} retains the recorded reserved or final decision where applicable.`,
            execution_summary: "A currently authorised operational owner implements the adopted version and conditions.",
            decision_mode: "combined", decision_office_id: null, decision_body_id: management.id,
            standing_mandate_id: null, authority_source_ids: [source.id],
            conditions_summary: "The exact body powers, procedure and any external approval must be confirmed before activation.",
            material_fields: ["proposal_version", "scope", "effective_date"], status: "suggested", effective_from: null, effective_until: null, created_by: user.id,
          },
          {
            school_id: schoolId, code: "policy_change", title: "Institution policy change", category: "policy",
            initiation_summary: "An authorised owner prepares a versioned change and impact summary.",
            review_summary: "The applicable office or body reviews the exact version.",
            decision_summary: "The authority named by the current governing instrument adopts the change.",
            execution_summary: "The approved version is published from its effective date.",
            decision_mode: "combined", decision_office_id: null, decision_body_id: management.id,
            standing_mandate_id: null, authority_source_ids: [source.id],
            conditions_summary: "A draft cannot create the authority needed to approve itself.",
            material_fields: ["policy_version", "affected_population", "effective_date"], status: "suggested", effective_from: null, effective_until: null, created_by: user.id,
          },
        ]).execute();
      }
      await this.audit(trx, user, schoolId, "governance.authority.draft_prepared", "authority_setup", source.id, {
        institution_kind: profile.institution_kind, legal_operator_name: input.legal_operator_name,
        source_state: source.verification_state,
      });
      return this.authorityData(trx, schoolId);
    });
  }

  async updateProfile(user: AuthUser, schoolId: string, body: unknown) {
    return this.db.transaction().execute(async (trx) => {
      await this.admin(user, schoolId, trx);
      const input = profileInput.parse(body);
      const current = await trx.selectFrom("institution_regulatory_profiles")
        .select(["country_code", "institution_kind", "capability_packs", "revision"]).where("school_id", "=", schoolId).forUpdate().executeTakeFirst();
      if (!current || current.revision !== input.expected_revision) throw new ConflictException("The institution profile changed. Reload and review it again.");
      assertCountryChange(input.country_code, current.institution_kind === "unspecified" ? null : current.country_code);
      const packs = resolvePolicyPacks(current, input);
      const updated = await trx.updateTable("institution_regulatory_profiles").set({
        institution_kind: input.institution_kind, country_code: input.country_code, state_code: input.state_code,
        district: input.district, management_kind: input.management_kind, delivery_mode: input.delivery_mode,
        education_levels: input.education_levels, regulator_codes: input.regulator_codes, capability_packs: packs,
        recognition_reference: input.recognition_reference, affiliation_reference: input.affiliation_reference,
        residential: input.residential, transport_provided: input.transport_provided, minors_enrolled: input.minors_enrolled,
        staff_count_band: input.staff_count_band, reviewed_on: input.reviewed_on, review_note: input.review_note, updated_by: user.id,
      }).where("school_id", "=", schoolId).where("revision", "=", input.expected_revision).returningAll().executeTakeFirst();
      if (!updated) throw new ConflictException("The institution profile changed. Reload and review it again.");
      await this.audit(trx, user, schoolId, "governance.profile.updated", "regulatory_profile", null, { revision: updated.revision, institution_kind: updated.institution_kind,
        country_code: updated.country_code, capability_packs: updated.capability_packs });
      return updated;
    });
  }

  private async lockPolicyProfile(db: Transaction<Database>, schoolId: string) {
    const profile = await db.selectFrom("institution_regulatory_profiles").select("school_id")
      .where("school_id", "=", schoolId).forShare().executeTakeFirst();
    if (!profile) throw new NotFoundException("Institution regulatory profile is not initialised.");
  }

  private async assertApplicablePolicyFamily(db: Transaction<Database>, schoolId: string, familyId: string) {
    const { rows: [family] } = await sql<{ applicable: boolean }>`
      SELECT ${policyFamilyApplicability} AS applicable
      FROM institution_policy_families family
      JOIN institution_regulatory_profiles profile ON profile.school_id=family.school_id
      WHERE family.school_id=${schoolId}::uuid AND family.id=${familyId}::uuid`.execute(db);
    if (!family?.applicable) throw new ConflictException({ code: "governance.policy_family_unavailable",
      message: "This policy template is unavailable for the current regulatory profile." });
  }

  async createCustomPolicy(req: AuthenticatedRequest, schoolId: string, raw: unknown) {
    const input = z.strictObject({ family_id: uuid, title: z.string().trim().min(3).max(180),
      risk_level: z.enum(["standard", "high"]) }).parse(raw);
    const { gateway, journal, receipts, identities } = this;
    if (!gateway || !journal || !receipts || !identities) throw new ConflictException("Policy command service is unavailable.");
    if (req.authUser.active_school_id !== schoolId) throw new ForbiddenException("Select this institution before creating a policy.");
    const code = `custom_${input.family_id.replaceAll("-", "")}`;
    return this.db.transaction().execute(async trx => {
      await this.admin(req.authUser, schoolId, trx);
      await this.lockPolicyProfile(trx, schoolId);
      const now = executionNow().toISOString();
      const target = { kind: "policy_family", domain: "governance", domain_id: input.family_id,
        label: input.title, lifecycle_state: "active" as const, source_revision: 1, metadata: {} };
      const actor = await identities.resolveAccountEndpoint(trx, { school_id: schoolId, user_id: req.authUser.id, at: now });
      if (!actor.acting) throw new ForbiddenException("A current campus identity is required.");
      const key = `custom-policy:${req.authUser.id}:${input.family_id}`;
      const receipt = { school_id: schoolId, family_id: input.family_id, code, title: input.title, risk_level: input.risk_level };
      const retained = await receipts.readDomainCommandReceipt(trx, { school_id: schoolId, actor_user_id: req.authUser.id,
        source_domain: "governance", handler_key: "governance.custom_policy", handler_version: 1, idempotency_key: key });
      if (retained) {
        if (retained.actor_agent_id !== actor.agent_id || retained.target.domain_id !== input.family_id ||
            retained.command_type !== "governance.policy_family.create" || retained.safe_context.title !== input.title ||
            retained.safe_context.risk_level !== input.risk_level || retained.state !== "completed" ||
            retained.receipt.terminal_state !== "accepted") throw new ConflictException("This policy creation key belongs to different or unconfirmed work.");
        return receipt;
      }
      if (await trx.selectFrom("institution_policy_families").select("id").where("id", "=", input.family_id).executeTakeFirst()) {
        throw new ConflictException("This policy identifier already exists.");
      }
      const command = await gateway.prepareDomainCommand(trx, {
        school_id: schoolId, actor_user_id: req.authUser.id, command_type: "governance.policy_family.create",
        handler_key: "governance.custom_policy", handler_version: 1, source_domain: "governance", target,
        current_revision: 0, expected_revision: 0, capability: "governance:manage", purpose: "create_institution_policy",
        requested_at: now, correlation_id: req.requestId, causation_id: null,
        idempotency_key: key, operating_rule_version_ref: null, configuration_refs: [],
        authority_attestation: { evaluator_domain: "governance", decision: "allowed", reason_codes: ["current_institution_administrator"],
          authority_source_refs: [{ role: "admin", school_id: schoolId }], operating_rule_refs: [], valid_until: null },
        safe_context: { title: input.title, risk_level: input.risk_level },
      });
      if (command.status !== "ready" || command.actor_agent_id !== actor.agent_id) throw new ConflictException("This policy creation could not be confirmed.");
      await trx.insertInto("institution_policy_families").values({ id: input.family_id, school_id: schoolId, code, title: input.title,
        category: "custom", capability_pack: "institution_custom", applicable_institution_kinds: ["school", "college", "coaching", "hybrid"],
        source_references: sql`'[]'::jsonb`, default_audiences: ["admin", "staff"], risk_level: input.risk_level, is_custom: true, sort_order: 1000 }).execute();
      const versionId = randomUUID();
      await trx.insertInto("institution_policy_versions").values({ id: versionId, school_id: schoolId, family_id: input.family_id,
        version: 1, title: input.title, audience_roles: ["admin", "staff"], created_by: req.authUser.id,
        effective_on: null, review_due_on: null, submitted_by: null, submitted_at: null, reviewed_by: null,
        reviewed_at: null, review_separation_met: null, published_at: null, retired_at: null }).execute();
      await this.audit(trx, req.authUser, schoolId, "governance.policy.draft_saved", "policy_version", versionId,
        { family_code: code, version: 1, revision: 1, custom: true });
      const eventKey = `governance.custom_policy:${input.family_id}`;
      await trx.insertInto("event_outbox").values({ school_id: schoolId, event_type: "governance.policy.draft_saved",
        aggregate_type: "policy_family", aggregate_id: input.family_id, audience_user_ids: await this.policyAudience(trx,schoolId,["admin"]),
        payload: { version_id: versionId, revision: 1, refresh: ["governance", "policies"] }, idempotency_key: eventKey,
        notification_user_ids: [], notification_payload: null }).execute();
      const outbox = await trx.selectFrom("event_outbox").select("id").where("idempotency_key", "=", eventKey).executeTakeFirstOrThrow();
      const event = await journal.recordAcceptedEvent(trx, { school_id: schoolId, source_outbox_event_id: outbox.id,
        event_type: "governance.policy.draft_saved", subject: target, context: null, actor_user_id: req.authUser.id,
        audience_user_ids: [], occurred_at: now, effective_from: now, effective_until: null, source_domain: "governance",
        source_record_id: input.family_id, source_revision: 1, correlation_id: req.requestId, causation_event_id: null,
        idempotency_key: eventKey, payload: { kind: "custom_policy" } });
      await gateway.completeDomainCommand(trx, { school_id: schoolId, command_id: command.command_id, terminal_state: "accepted",
        code: "custom_policy_created", explanation: "Institution policy draft created.", resulting_revision: 1,
        domain_event_id: outbox.id, metadata: { family_id: input.family_id, model_event_id: event.event_id }, completed_at: now });
      return receipt;
    });
  }

  async saveDraft(user: AuthUser, schoolId: string, code: string, body: unknown) {
    return this.db.transaction().execute(async (trx) => {
      await this.admin(user, schoolId, trx);
      const input = draftInput.parse(body);
      if (!/^[a-z][a-z0-9_]{2,63}$/.test(code)) throw new BadRequestException("Invalid policy code.");
      await this.lockPolicyProfile(trx, schoolId);
      const family = await trx.selectFrom("institution_policy_families").selectAll().where("school_id", "=", schoolId).where("code", "=", code).forUpdate().executeTakeFirst();
      if (!family) throw new NotFoundException("Policy family was not found.");
      await this.assertApplicablePolicyFamily(trx, schoolId, family.id);
      const active = await trx.selectFrom("institution_policy_versions").selectAll().where("family_id", "=", family.id).where("status", "in", ["draft", "in_review"]).orderBy("version", "desc").executeTakeFirst();
      if (active?.status === "in_review") throw new ConflictException("This policy is already in review. It must be published or rejected before editing.");
      let version;
      if (active) {
        if (!input.expected_revision || input.expected_revision !== active.revision) throw new ConflictException("The policy draft changed. Reload and review it again.");
        version = await trx.updateTable("institution_policy_versions").set({ title: input.title, summary: input.summary, body_markdown: input.body_markdown, audience_roles: input.audience_roles, requires_acknowledgement: input.requires_acknowledgement, effective_on: input.effective_on, review_due_on: input.review_due_on, source_note: input.source_note })
          .where("id", "=", active.id).where("revision", "=", input.expected_revision).returningAll().executeTakeFirst();
      } else {
        const maximum = await trx.selectFrom("institution_policy_versions").select(({ fn }) => fn.max<number>("version").as("version")).where("family_id", "=", family.id).executeTakeFirst();
        version = await trx.insertInto("institution_policy_versions").values({ school_id: schoolId, family_id: family.id, version: Number(maximum?.version ?? 0) + 1, title: input.title, summary: input.summary, body_markdown: input.body_markdown, audience_roles: input.audience_roles, requires_acknowledgement: input.requires_acknowledgement, effective_on: input.effective_on, review_due_on: input.review_due_on, source_note: input.source_note, created_by: user.id, submitted_by: null, reviewed_by: null, review_separation_met: null }).returningAll().executeTakeFirstOrThrow();
      }
      if (!version) throw new ConflictException("The policy draft changed. Reload and try again.");
      await this.audit(trx, user, schoolId, "governance.policy.draft_saved", "policy_version", version.id, { family_code: code, version: version.version, revision: version.revision });
      await this.enqueue(trx,schoolId,"governance.policy.draft_saved",version.id,version.revision,await this.policyAudience(trx,schoolId,["admin"]));
      return version;
    });
  }

  async submitForReview(user: AuthUser, schoolId: string, versionId: string, body: unknown) {
    return this.db.transaction().execute(async (trx) => {
      await this.admin(user, schoolId, trx);
      const input = revisionInput.parse(body); uuid.parse(versionId);
      await this.lockPolicyProfile(trx, schoolId);
      const current = await trx.selectFrom("institution_policy_versions").selectAll().where("school_id", "=", schoolId).where("id", "=", versionId).forUpdate().executeTakeFirst();
      if (!current) throw new NotFoundException("Policy version was not found.");
      if (current.status !== "draft") throw new ConflictException("Only a draft can be submitted for review.");
      if (current.revision !== input.expected_revision) throw new ConflictException("The policy draft changed. Reload and review it again.");
      await this.assertApplicablePolicyFamily(trx, schoolId, current.family_id);
      if (current.body_markdown.trim().length < 40 || current.summary.trim().length < 12) throw new BadRequestException("Add a meaningful summary and policy content before review.");
      const updated = await trx.updateTable("institution_policy_versions").set({ status: "in_review", submitted_by: user.id, submitted_at: executionNow(), review_note: "", review_override_reason: "", reviewed_by: null, reviewed_at: null, review_separation_met: null })
        .where("id", "=", versionId).where("revision", "=", input.expected_revision).returningAll().executeTakeFirst();
      if (!updated) throw new ConflictException("The policy draft changed. Reload and try again.");
      await this.audit(trx, user, schoolId, "governance.policy.submitted", "policy_version", versionId, { version: updated.version, revision: updated.revision });
      const admins = await trx.selectFrom("school_memberships").select("user_id").where("school_id", "=", schoolId).where("role", "=", "admin").where("is_active", "=", true).execute();
      await this.enqueue(trx, schoolId, "governance.policy.submitted", versionId, updated.revision, admins.map((item) => item.user_id), {
        title: "Policy ready for review",
        body: updated.title,
        admin_link: `/more/governance?section=register&policy=${current.family_id}`,
      });
      return updated;
    });
  }

  async review(user: AuthUser, schoolId: string, versionId: string, body: unknown) {
    return this.db.transaction().execute(async (trx) => {
      await this.admin(user, schoolId, trx);
      const input = reviewInput.parse(body); uuid.parse(versionId);
      await this.lockPolicyProfile(trx, schoolId);
      const current = await trx.selectFrom("institution_policy_versions").innerJoin("institution_policy_families", "institution_policy_families.id", "institution_policy_versions.family_id")
        .select(["institution_policy_versions.id", "institution_policy_versions.family_id", "institution_policy_versions.title", "institution_policy_versions.version", "institution_policy_versions.revision", "institution_policy_versions.status", "institution_policy_versions.submitted_by", "institution_policy_versions.audience_roles", "institution_policy_versions.effective_on", "institution_policy_families.risk_level", "institution_policy_families.code"])
        .where("institution_policy_versions.school_id", "=", schoolId).where("institution_policy_versions.id", "=", versionId).forUpdate().executeTakeFirst();
      if (!current) throw new NotFoundException("Policy version was not found.");
      if (current.status !== "in_review") throw new ConflictException("Only a policy in review can be decided.");
      if (current.revision !== input.expected_revision) throw new ConflictException("The review changed. Reload and review it again.");
      if (input.decision === "publish") await this.assertApplicablePolicyFamily(trx, schoolId, current.family_id);
      const adminCount = await trx.selectFrom("school_memberships").select(({ fn }) => fn.countAll<number>().as("count")).where("school_id", "=", schoolId).where("role", "=", "admin").where("is_active", "=", true).executeTakeFirstOrThrow();
      const separated = current.submitted_by !== user.id;
      if (input.decision === "publish" && current.risk_level === "high" && !separated && Number(adminCount.count) > 1) throw new ForbiddenException("A different active administrator must review this high-risk policy.");
      if (input.decision === "publish" && !separated && input.override_reason.length < 20) throw new BadRequestException("Record why independent review is unavailable (at least 20 characters).");
      if (input.decision === "reject") {
        const rejected = await trx.updateTable("institution_policy_versions").set({ status: "draft", reviewed_by: user.id, reviewed_at: executionNow(), review_note: input.note, review_separation_met: separated, review_override_reason: separated ? "" : input.override_reason, submitted_by: null, submitted_at: null })
          .where("id", "=", versionId).where("revision", "=", input.expected_revision).returningAll().executeTakeFirst();
        if (!rejected) throw new ConflictException("The review changed. Reload and try again.");
        await this.audit(trx, user, schoolId, "governance.policy.rejected", "policy_version", versionId, { version: rejected.version, revision: rejected.revision, review_separation_met: separated });
        const admins = await trx.selectFrom("school_memberships as membership")
          .innerJoin("users as account", "account.id", "membership.user_id")
          .select("membership.user_id")
          .where("membership.school_id", "=", schoolId).where("membership.role", "=", "admin")
          .where("membership.is_active", "=", true).where("account.is_active", "=", true).execute();
        await this.events.enqueueUserEvent(trx, {
          schoolId, eventType: "governance.policy.rejected", aggregateType: "institution_policy_version", aggregateId: versionId,
          audienceUserIds: admins.map((item) => item.user_id), idempotencyKey: `governance.policy.rejected:${versionId}:${rejected.revision}`,
          payload: { version_id: versionId, revision: rejected.revision, change_kind: "rejected", refresh: ["attention", "requests", "governance", "principal.home"] },
        });
        return rejected;
      }
      const retired=await trx.updateTable("institution_policy_versions").set({status:"retired",retired_at:executionNow()})
        .where("family_id","=",current.family_id).where("school_id","=",schoolId).where("status","=","published")
        .returning(["id","revision","audience_roles"]).execute();
      for(const previous of retired)await this.enqueue(trx,schoolId,"governance.policy.retired",previous.id,previous.revision,
        await this.policyAudience(trx,schoolId,[...previous.audience_roles,"admin"]));
      const published = await trx.updateTable("institution_policy_versions").set({ status: "published", reviewed_by: user.id, reviewed_at: executionNow(), review_note: input.note, review_separation_met: separated, review_override_reason: separated ? "" : input.override_reason, published_at: executionNow(), effective_on: current.effective_on ?? executionNow().toISOString().slice(0, 10) })
        .where("id", "=", versionId).where("revision", "=", input.expected_revision).returningAll().executeTakeFirst();
      if (!published) throw new ConflictException("The review changed. Reload and try again.");
      const audience=await this.policyAudience(trx,schoolId,published.audience_roles);
      const admins=await this.policyAudience(trx,schoolId,["admin"]);
      await this.audit(trx, user, schoolId, "governance.policy.published", "policy_version", versionId, { family_code: current.code, version: published.version, revision: published.revision, review_separation_met: separated });
      await this.enqueue(trx, schoolId, "governance.policy.published", versionId, published.revision, [...audience,...admins], {
        kind: "general", title: "New institution policy", body: published.title,
        link: `/more/policies?policy=${versionId}&policy_revision=${published.revision}`,
        parent_link: `/more/policies?policy=${versionId}&policy_revision=${published.revision}`,
        staff_link: `/more/policies?policy=${versionId}&policy_revision=${published.revision}`,
        attention_eligible: true, attention_module: "policies", attention_source_kind: "policy_publication",
        attention_source_id: versionId, attention_source_revision: published.revision,
        attention_topic_key: `policy-family:${published.family_id}`,
      },"",audience);
      return published;
    });
  }

  async publishedPolicies(user: AuthUser, schoolId: string) {
    const memberRoles = await this.memberships(user, schoolId);
    const policies = await publishedPolicyVersions(this.db,schoolId,user.id)
      .selectAll("version")
      .select(["family.code", "family.category", "family.guidance", "family.source_references",
        "acknowledgement.id as acknowledgement_id", "acknowledgement.acknowledged_at"])
      .orderBy("family.sort_order").orderBy("family.title").execute();
    return { policies, membership_roles: memberRoles };
  }

  /** Previously completed acknowledgement in the exact current publication and
   * audience, without fetching policy bodies or another person's evidence. */
  async workspaceAcknowledgements(user: AuthUser, schoolId: string, localDate: string, timeZone: string) {
    await this.memberships(user,schoolId);
    return publishedPolicyVersions(this.db,schoolId,user.id)
      .select(["version.id", "version.revision", "version.title", "acknowledgement.acknowledged_at"])
      .where("version.requires_acknowledgement","=",true)
      .where(sql<boolean>`(acknowledgement.acknowledged_at AT TIME ZONE ${timeZone})::date=${localDate}::date`)
      .orderBy("acknowledgement.acknowledged_at","desc").execute();
  }

  async acknowledge(user: AuthUser, schoolId: string, versionId: string, body: unknown) {
    return this.db.transaction().execute(async (trx) => {
      await this.memberships(user, schoolId, trx);
      const input = acknowledgementInput.parse(body); uuid.parse(versionId);
      const version = await trx.selectFrom("institution_policy_versions").selectAll().where("school_id", "=", schoolId).where("id", "=", versionId).where("status", "=", "published").forShare().executeTakeFirst();
      if (!version) throw new NotFoundException("Published policy version was not found.");
      // Acknowledge only the explicitly published current membership audience.
      const membershipRole = (await trx.selectFrom("school_memberships").select("role")
        .where("school_id", "=", schoolId).where("user_id", "=", user.id).where("is_active", "=", true)
        .where("role", "in", version.audience_roles as MemberRole[])
        .where(sql<boolean>`(role<>'member' OR access_scope='campus')`).forShare().executeTakeFirst())?.role;
      if (!membershipRole) throw new ForbiddenException("This policy is not published to your membership audience.");
      const inserted = await trx.insertInto("institution_policy_acknowledgements").values({ school_id: schoolId, policy_version_id: versionId, user_id: user.id, membership_role: membershipRole, acknowledgement_text: input.acknowledgement_text })
        .onConflict((conflict) => conflict.columns(["policy_version_id", "user_id"]).doNothing()).returningAll().executeTakeFirst();
      const acknowledgement = inserted ?? await trx.selectFrom("institution_policy_acknowledgements").selectAll().where("policy_version_id", "=", versionId).where("user_id", "=", user.id).executeTakeFirstOrThrow();
      if (inserted) {
        await this.audit(trx, user, schoolId, "governance.policy.acknowledged", "policy_acknowledgement", inserted.id, { policy_version_id: versionId, version: version.version, membership_role: membershipRole });
        await this.enqueue(trx, schoolId, "governance.policy.acknowledged", versionId, version.revision, [user.id,...await this.policyAudience(trx,schoolId,["admin"])], null, user.id);
      }
      return acknowledgement;
    });
  }
}
