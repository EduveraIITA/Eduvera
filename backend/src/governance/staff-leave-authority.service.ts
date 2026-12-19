import { createHash, randomUUID } from "node:crypto";
import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import { DOMAIN_COMMAND_GATEWAY_PORT, type DomainCommandGatewayPort } from "../campus-model-core/domain-command-gateway.port.js";
import { DOMAIN_COMMAND_RECEIPT_READ_PORT, type DomainCommandReceiptReadPort } from "../campus-model-core/domain-command-receipt-read.port.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { GovernanceService } from "./governance.service.js";

const ref = z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict();
const basisSchema = z.object({ rule: ref, source: ref, office: ref, appointment: ref, person: ref, staff_profile: ref }).strict();
const documentSchema = z.object({
  issuer: z.string().trim().min(3).max(180), title: z.string().trim().min(3).max(180),
  reference: z.string().trim().min(3).max(240), provision: z.string().trim().min(8).max(240),
  effective_from: z.iso.date(), effective_until: z.iso.date().nullable(),
}).strict();
const draftSchema = z.object({ command_id: z.uuid(), expected: basisSchema.nullable(), staff_profile_id: z.uuid(),
  document: documentSchema, confirmed: z.literal(true) }).strict();
const confirmationSchema = z.object({ command_id: z.uuid(), expected: basisSchema,
  review_note: z.string().trim().min(8).max(500), confirmed: z.literal(true) }).strict();
const resultSchema = z.object({ rule_id: z.uuid(), revision: z.number().int().positive(), state: z.enum(["draft", "confirmed"]) }).strict();
type DraftInput = z.infer<typeof draftSchema>;
type ConfirmationInput = z.infer<typeof confirmationSchema>;
type Tx = Transaction<Database>;

const SOURCE_CODE = "staff_leave_delegation";
const OFFICE_CODE = "staff_leave_approver";
const RULE_CODE = "staff_leave_decision";
const HANDLER = "governance.staff_leave_authority";
const reference = (row: { id: string; revision: number }) => ({ id: row.id, revision: row.revision });

/** Records the institution's own delegation instrument. The independent
 * administrator must see that instrument and confirm its exact basis before
 * the named person acquires the narrowly bounded leave decision authority. */
@Injectable()
export class StaffLeaveAuthorityService {
  constructor(private readonly db: DatabaseService, private readonly governance: GovernanceService,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities: HumanAgentIdentityPort,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commands: DomainCommandGatewayPort,
    @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT) private readonly receipts: DomainCommandReceiptReadPort) {}

  private async actor(tx: Tx, user: AuthUser, schoolId: string) {
    z.uuid().parse(schoolId);
    const environment = executionEnvironmentStorage.getStore();
    if (!user.is_active || user.active_school_id && user.active_school_id !== schoolId
      || environment?.institution_id && environment.institution_id !== schoolId)
      throw new ForbiddenException("Use the currently selected institution to set up staff leave authority.");
    const membership = await tx.selectFrom("school_memberships as membership")
      .innerJoin("users as account", "account.id", "membership.user_id").select("membership.id")
      .where("membership.school_id", "=", schoolId).where("membership.user_id", "=", user.id)
      .where("membership.is_active", "=", true).where("account.is_active", "=", true)
      .where("membership.role", "=", "admin").where("membership.access_scope", "=", "campus")
      .forShare().executeTakeFirst();
    if (!membership) throw new ForbiddenException("Institution administrator access across the campus is required.");
    const actor = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
    if (!actor.acting) throw new ForbiddenException("A current campus person and active account are required.");
    return actor;
  }

  private async date(tx: Tx, schoolId: string) {
    const school = await tx.selectFrom("schools").select("timezone").where("id", "=", schoolId).executeTakeFirstOrThrow();
    return new Intl.DateTimeFormat("en-CA", { timeZone: school.timezone }).format(executionNow());
  }

  private async staff(tx: Tx, schoolId: string, profileId?: string) {
    const query = tx.selectFrom("staff_profiles as profile")
      .innerJoin("school_people as person", join => join.onRef("person.school_id", "=", "profile.school_id").onRef("person.id", "=", "profile.person_id"))
      .select(["profile.id", "profile.revision", "profile.person_id", "profile.user_id", "profile.designation",
        "person.revision as person_revision", "person.first_name", "person.last_name"])
      .where("profile.school_id", "=", schoolId).where("profile.status", "=", "active").where("profile.user_id", "is not", null)
      .where(eb => eb.exists(eb.selectFrom("school_memberships").select("id").whereRef("school_memberships.user_id", "=", "profile.user_id")
        .where("school_memberships.school_id", "=", schoolId).where("is_active", "=", true).where("role", "in", ["staff", "admin"])));
    const rows = await (profileId ? query.where("profile.id", "=", profileId).forShare() : query.orderBy("person.first_name").orderBy("person.last_name")).execute();
    const acting = await this.identities.listCurrentAccountEndpoints(tx, { school_id: schoolId, at: executionNow().toISOString() });
    return rows.filter(row => acting.some(endpoint => endpoint.person_id === row.person_id && endpoint.user_id === row.user_id))
      .map(row => ({ ...row, user_id: row.user_id!, name: [row.first_name, row.last_name].filter(Boolean).join(" ") }));
  }

  private async current(tx: Tx, schoolId: string) {
    const rule = await tx.selectFrom("institution_decision_matter_rules").selectAll().where("school_id", "=", schoolId).where("code", "=", RULE_CODE).forShare().executeTakeFirst();
    const source = await tx.selectFrom("institution_authority_sources").selectAll().where("school_id", "=", schoolId).where("code", "=", SOURCE_CODE).forShare().executeTakeFirst();
    const office = await tx.selectFrom("institution_governance_offices").selectAll().where("school_id", "=", schoolId).where("code", "=", OFFICE_CODE).forShare().executeTakeFirst();
    const appointments = office ? await tx.selectFrom("institution_governance_appointments").selectAll().where("school_id", "=", schoolId).where("office_id", "=", office.id).forShare().execute() : [];
    const appointment = appointments.length === 1 ? appointments[0] : undefined;
    // Keep a pending document editable even if the named staff record is no
    // longer active; confirmation still requires today's current exact link.
    const profile = appointment ? await tx.selectFrom("staff_profiles as profile")
      .innerJoin("school_people as person", join => join.onRef("person.school_id", "=", "profile.school_id").onRef("person.id", "=", "profile.person_id"))
      .select(["profile.id", "profile.revision", "profile.person_id", "profile.user_id", "profile.status",
        "person.revision as person_revision", "person.first_name", "person.last_name"])
      .where("profile.school_id", "=", schoolId).where("profile.person_id", "=", appointment.person_id).forShare().executeTakeFirst() : undefined;
    const sameDocument = rule && source && office && appointment &&
      rule.decision_office_id === office.id && rule.decision_mode === "delegated" && rule.authority_source_ids.length === 1 && rule.authority_source_ids[0] === source.id
      && office.authority_source_id === source.id && appointment.authority_source_id === source.id
      && rule.created_by === source.created_by && office.created_by === source.created_by && appointment.created_by === source.created_by
      && source.source_kind === "delegation";
    const basis = sameDocument && profile ? { rule: reference(rule), source: reference(source), office: reference(office), appointment: reference(appointment),
      person: { id: profile.person_id, revision: profile.person_revision }, staff_profile: reference(profile) } : null;
    const draft = sameDocument && rule.status === "suggested" && source.verification_state === "recorded" && office.status === "proposed" && appointment.status === "proposed";
    return { rule, source, office, appointment, profile, basis, draft: Boolean(draft), empty: !rule && !source && !office };
  }

  async workspace(user: AuthUser, schoolId: string) {
    return this.db.transaction().execute(async tx => {
      const actor = await this.actor(tx, user, schoolId);
      const today = await this.date(tx, schoolId);
      const candidates = (await this.staff(tx, schoolId)).map(row => ({ staff_profile_id: row.id, person_id: row.person_id, user_id: row.user_id, name: row.name, designation: row.designation }));
      const current = await this.current(tx, schoolId);
      try {
        const owner = await this.governance.resolveDecisionOwner(tx, schoolId, RULE_CODE, executionNow());
        const identity = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: owner.user_id, at: executionNow().toISOString() });
        return { state: "confirmed" as const, today, candidates: [], draft: null, can_prepare: false, can_review: false,
          reason: identity.acting ? null : "Restore the current leave approver's campus account.", reviewer: { user_id: owner.user_id, name: identity.acting ? identity.label : "Current leave approver" } };
      } catch (error) {
        if (!(error instanceof ConflictException || error instanceof ForbiddenException || error instanceof NotFoundException)) throw error;
        if (current.empty) return { state: "not_configured" as const, today, candidates, draft: null, can_prepare: true, can_review: false, reason: null, reviewer: null };
        if (current.draft && current.basis && current.source && current.appointment && current.profile) {
          const source = current.source;
          const proposer = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: source.created_by, at: executionNow().toISOString() });
          const approverCurrent = candidates.some(candidate => candidate.staff_profile_id === current.profile!.id
            && candidate.user_id === current.appointment!.linked_user_id && candidate.person_id === current.appointment!.person_id);
          return { state: "draft" as const, today, candidates, can_prepare: source.created_by === user.id,
            can_review: approverCurrent && source.created_by !== user.id && current.appointment.linked_user_id !== user.id
              && actor.person_id !== proposer.person_id && actor.person_id !== current.appointment.person_id,
            reason: approverCurrent ? null : "The proposed approver no longer has current staff access. The original administrator can choose another staff member.",
            reviewer: null, draft: { expected: current.basis, proposer_name: proposer.acting ? proposer.label : "Original administrator",
              approver_name: [current.profile.first_name, current.profile.last_name].filter(Boolean).join(" "), staff_profile_id: current.profile.id,
              document: { issuer: source.issuer, title: source.title, reference: source.reference, provision: source.provision,
                effective_from: source.effective_from!, effective_until: source.effective_until } } };
        }
        return { state: "unavailable" as const, today, candidates: [], draft: null, can_prepare: false, can_review: false,
          reason: "The institution's existing leave authority needs review in Governance. Its records cannot be replaced here.", reviewer: null };
      }
    });
  }

  private async write<T extends DraftInput | ConfirmationInput>(
    user: AuthUser, schoolId: string, input: T, phase: "draft" | "confirm",
    effect: (tx: Tx, current: Awaited<ReturnType<StaffLeaveAuthorityService["current"]>>, ruleId: string) => Promise<z.infer<typeof resultSchema>>,
  ) {
    return this.db.transaction().execute(async tx => {
      const actor = await this.actor(tx, user, schoolId);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`staff-leave-authority:${schoolId}`},0))`.execute(tx);
      const key = `staff-leave-authority:${user.id}:${input.command_id}`;
      const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const commandType = `${HANDLER}.${phase}`;
      const retained = await this.receipts.readDomainCommandReceipt(tx, { school_id: schoolId, actor_user_id: user.id,
        source_domain: "governance", handler_key: HANDLER, handler_version: 1, idempotency_key: key });
      if (retained) {
        if (retained.actor_agent_id !== actor.agent_id || retained.command_type !== commandType ||
          retained.target.kind !== "staff_leave_authority" || retained.target.domain !== "governance" || retained.safe_context.payload_hash !== payloadHash)
          throw new ConflictException("This command was already used for different leave authority details.");
        if (retained.state !== "completed" || retained.receipt.terminal_state !== "accepted")
          throw new ConflictException("Refresh the current authority arrangement before retrying.");
        return { ...resultSchema.parse(retained.receipt.metadata), replayed: true };
      }
      const current = await this.current(tx, schoolId);
      if (input.expected === null ? !current.empty : !current.draft || JSON.stringify(current.basis) !== JSON.stringify(input.expected))
        throw new UnprocessableEntityException("Leave authority changed. Refresh and review the current records.");
      // Only the original administrator may revise their unconfirmed draft.
      // Review never grants authority based solely on the application's role.
      if (phase === "draft" && current.source && current.source.created_by !== user.id)
        throw new ForbiddenException("Only the original administrator may revise this draft.");
      if (phase === "confirm") {
        if (!current.source || !current.appointment || !current.profile) throw new UnprocessableEntityException("Refresh the recorded delegation.");
        const proposer = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: current.source.created_by, at: executionNow().toISOString() });
        if ([current.source.created_by, current.appointment.linked_user_id].includes(user.id)
          || [proposer.person_id, current.appointment.person_id].includes(actor.person_id))
          throw new ForbiddenException("A different administrator who is not the named approver must review the original delegation document.");
      }
      const revision = current.rule?.revision ?? 0, ruleId = current.rule?.id ?? randomUUID(), at = executionNow().toISOString();
      const prepared = await this.commands.prepareDomainCommand(tx, { school_id: schoolId, actor_user_id: user.id, source_domain: "governance",
        command_type: commandType, handler_key: HANDLER, handler_version: 1,
        target: { domain: "governance", kind: "staff_leave_authority", domain_id: ruleId, label: "Staff leave authority",
          lifecycle_state: revision ? "active" : "planned", source_revision: Math.max(1, revision), metadata: {} },
        current_revision: revision, expected_revision: input.expected?.rule.revision ?? 0, capability: "governance:staff_leave_authority",
        purpose: phase === "draft" ? "record_staff_leave_delegation" : "review_staff_leave_delegation",
        requested_at: at, correlation_id: input.command_id, causation_id: null, idempotency_key: key, operating_rule_version_ref: null,
        configuration_refs: [], authority_attestation: { evaluator_domain: "governance", decision: "allowed",
          reason_codes: [phase === "draft" ? "institution_administrator_records_internal_document" : "independent_authorised_human_internal_document_review"],
          authority_source_refs: current.basis ? [current.basis] : [], operating_rule_refs: [], valid_until: null }, safe_context: { payload_hash: payloadHash } });
      if (prepared.status !== "ready" || prepared.actor_agent_id !== actor.agent_id)
        throw new ConflictException("Refresh and review the current leave authority.");
      const result = await effect(tx, current, ruleId);
      await this.commands.completeDomainCommand(tx, { school_id: schoolId, command_id: prepared.command_id, terminal_state: "accepted",
        code: phase === "draft" ? "staff_leave_authority_draft_recorded" : "staff_leave_authority_confirmed",
        explanation: phase === "draft" ? "An internal delegation was recorded for independent document review." : "A separate administrator confirmed the institution's recorded staff leave delegation.",
        resulting_revision: result.revision, domain_event_id: null, metadata: result, completed_at: at });
      return { ...result, replayed: false };
    });
  }

  private requireEffective(document: z.infer<typeof documentSchema>, today: string) {
    if (document.effective_from > today || document.effective_until !== null && document.effective_until < today)
      throw new UnprocessableEntityException("Use a currently effective staff leave delegation.");
  }

  async draft(user: AuthUser, schoolId: string, body: unknown) {
    const input = draftSchema.parse(body);
    return this.write(user, schoolId, input, "draft", async (tx, current, ruleId) => {
      const person = (await this.staff(tx, schoolId, input.staff_profile_id))[0];
      if (!person) throw new UnprocessableEntityException("Choose a current staff member with an active institution account.");
      const identity = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: person.user_id, at: executionNow().toISOString() });
      if (!identity.acting || identity.person_id !== person.person_id) throw new UnprocessableEntityException("The selected staff account link changed.");
      this.requireEffective(input.document, await this.date(tx, schoolId));
      const doc = input.document, sourceValues = { ...doc, evidence_reference: doc.reference };
      const source = current.source ? await tx.updateTable("institution_authority_sources").set(sourceValues).where("id", "=", current.source.id).returningAll().executeTakeFirstOrThrow()
        : await tx.insertInto("institution_authority_sources").values({ school_id: schoolId, code: SOURCE_CODE, source_kind: "delegation", ...sourceValues,
          verification_state: "recorded", verified_by: null, verified_at: null, created_by: user.id }).returningAll().executeTakeFirstOrThrow();
      const office = current.office ?? await tx.insertInto("institution_governance_offices").values({ school_id: schoolId, code: OFFICE_CODE,
        title: "Staff leave approver", purpose: "Decide staff leave requests within the institution's recorded internal delegation.", authority_source_id: source.id,
        status: "proposed", created_by: user.id }).returningAll().executeTakeFirstOrThrow();
      const appointmentValues = { person_id: person.person_id, linked_user_id: person.user_id, starts_on: doc.effective_from,
        ends_on: doc.effective_until, evidence_reference: doc.reference };
      const appointment = current.appointment ? await tx.updateTable("institution_governance_appointments").set(appointmentValues)
        .where("id", "=", current.appointment.id).returningAll().executeTakeFirstOrThrow()
        : await tx.insertInto("institution_governance_appointments").values({ school_id: schoolId, office_id: office.id, seat_id: null,
          appointment_kind: "appointed", status: "proposed", authority_source_id: source.id, ...appointmentValues, created_by: user.id }).returningAll().executeTakeFirstOrThrow();
      const ruleValues = { title: "Staff leave decisions", category: "people" as const, initiation_summary: "An active staff member applies under the applicable leave policy.",
        review_summary: "The named approver reviews the request, leave balance and affected work.",
        decision_summary: "Only the current staff leave approver decides within the confirmed internal delegation.",
        execution_summary: "Staff Operations records the decision and remaining coverage responsibilities.", decision_mode: "delegated" as const,
        decision_office_id: office.id, decision_body_id: null, standing_mandate_id: null, authority_source_ids: [source.id],
        conditions_summary: "Only staff leave decisions within applicable policies and delegation dates.", material_fields: ["staff_profile", "policy", "starts_on", "ends_on", "portion", "request_revision"],
        status: "suggested" as const, effective_from: doc.effective_from, effective_until: doc.effective_until };
      const rule = current.rule ? await tx.updateTable("institution_decision_matter_rules").set(ruleValues).where("id", "=", ruleId).returningAll().executeTakeFirstOrThrow()
        : await tx.insertInto("institution_decision_matter_rules").values({ id: ruleId, school_id: schoolId, code: RULE_CODE, ...ruleValues, created_by: user.id }).returningAll().executeTakeFirstOrThrow();
      await tx.insertInto("institution_governance_audits").values({ school_id: schoolId, actor_id: user.id, action: "governance.staff_leave_authority.draft_recorded",
        target_type: "decision_rule", target_id: ruleId, metadata: { command_id: input.command_id, rule: reference(rule), source: reference(source),
          office: reference(office), appointment: reference(appointment), approver_person_id: person.person_id, approver_user_id: person.user_id, document: doc } }).execute();
      return { rule_id: ruleId, revision: rule.revision, state: "draft" };
    });
  }

  async confirm(user: AuthUser, schoolId: string, body: unknown) {
    const input = confirmationSchema.parse(body);
    return this.write(user, schoolId, input, "confirm", async (tx, current, ruleId) => {
      const source = current.source!, profile = current.profile!;
      const person = (await this.staff(tx, schoolId, profile.id))[0];
      if (!person || person.user_id !== current.appointment!.linked_user_id || person.person_id !== current.appointment!.person_id)
        throw new UnprocessableEntityException("The proposed approver no longer has current staff access.");
      if (!source.effective_from) throw new ConflictException("The delegation effective date must be recorded.");
      this.requireEffective(documentSchema.parse({ issuer: source.issuer, title: source.title, reference: source.reference, provision: source.provision,
        effective_from: source.effective_from, effective_until: source.effective_until }), await this.date(tx, schoolId));
      const identity = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: person.user_id, at: executionNow().toISOString() });
      if (!identity.acting || identity.person_id !== person.person_id) throw new UnprocessableEntityException("The selected staff account link changed.");
      await tx.updateTable("institution_authority_sources").set({ verification_state: "verified", verified_by: user.id, verified_at: executionNow() }).where("id", "=", source.id).executeTakeFirstOrThrow();
      await tx.updateTable("institution_governance_offices").set({ status: "active" }).where("id", "=", current.office!.id).executeTakeFirstOrThrow();
      await tx.updateTable("institution_governance_appointments").set({ status: "active" }).where("id", "=", current.appointment!.id).executeTakeFirstOrThrow();
      const rule = await tx.updateTable("institution_decision_matter_rules").set({ status: "confirmed" }).where("id", "=", ruleId).returningAll().executeTakeFirstOrThrow();
      const owner = await this.governance.resolveDecisionOwner(tx, schoolId, RULE_CODE, executionNow());
      if (owner.user_id !== person.user_id || owner.person.id !== person.person_id) throw new ConflictException("The recorded delegation did not resolve to the reviewed person.");
      await tx.insertInto("institution_governance_audits").values({ school_id: schoolId, actor_id: user.id, action: "governance.staff_leave_authority.confirmed",
        target_type: "decision_rule", target_id: ruleId, metadata: { command_id: input.command_id, reviewed_basis: input.expected,
          rule_revision: rule.revision, approver_user_id: person.user_id, attestation: "original_internal_delegation_document_reviewed", review_note: input.review_note } }).execute();
      return { rule_id: ruleId, revision: rule.revision, state: "confirmed" };
    });
  }
}
