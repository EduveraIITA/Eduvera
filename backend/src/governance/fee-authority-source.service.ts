import { createHash, randomUUID } from "node:crypto";
import { ConflictException, ForbiddenException, Inject, Injectable, UnprocessableEntityException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { DOMAIN_COMMAND_GATEWAY_PORT, type DomainCommandGatewayPort } from "../campus-model-core/domain-command-gateway.port.js";
import { DOMAIN_COMMAND_RECEIPT_READ_PORT, type DomainCommandReceiptReadPort } from "../campus-model-core/domain-command-receipt-read.port.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { operationalFeeAccess } from "../operations/operational-fee-access.js";
import { eligibleFeeAuthority, feeMandateLimit } from "./fee-authority-basis.js";

const code = "fee_payment_plan_delegation", handler = "governance.fee_authority_source";
const ref = z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict();
const expectedSchema = z.object({ source: ref, office: ref, appointment: ref, mandate: ref }).strict();
const documentSchema = z.object({
  issuer: z.string().trim().min(3).max(180), title: z.string().trim().min(3).max(180),
  reference: z.string().trim().min(3).max(240), provision: z.string().trim().min(8).max(240),
  effective_from: z.iso.date(), effective_until: z.iso.date().nullable(), max_amount_inr: z.number().int().min(1).max(100_000_000).nullable(),
}).strict();
const draftSchema = z.object({ command_id: z.uuid(), expected: expectedSchema.nullable(), holder_user_id: z.uuid(), holder_person_id: z.uuid(), document: documentSchema, confirmed: z.literal(true) }).strict();
const reviewSchema = z.object({ command_id: z.uuid(), expected: expectedSchema, review_note: z.string().trim().min(8).max(500), confirmed: z.literal(true) }).strict();
const resultSchema = z.object({ mandate_id: z.uuid(), revision: z.number().int().positive(), state: z.enum(["draft", "verified"]) }).strict();
type DraftInput = z.infer<typeof draftSchema>;
type ReviewInput = z.infer<typeof reviewSchema>;
type Tx = Transaction<Database>;
const reference = (row: { id: string; revision: number }) => ({ id: row.id, revision: row.revision });

/** Record a pre-existing institutional payment-plan delegation, then require a
 * separate administrator to review its exact document and named holder. The
 * holder still has to adopt the authority through FeeAuthorityService. */
@Injectable()
export class FeeAuthoritySourceService {
  constructor(private readonly db: DatabaseService,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities: HumanAgentIdentityPort,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commands: DomainCommandGatewayPort,
    @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT) private readonly receipts: DomainCommandReceiptReadPort) {}

  private async actor(tx: Tx, user: AuthUser, schoolId: string) {
    z.uuid().parse(schoolId);
    if (!user.is_active || user.active_school_id && user.active_school_id !== schoolId
      || executionEnvironmentStorage.getStore()?.institution_id && executionEnvironmentStorage.getStore()!.institution_id !== schoolId)
      throw new ForbiddenException("Choose the current institution before reviewing Finance authority.");
    const membership = await tx.selectFrom("school_memberships as membership")
      .innerJoin("users as account", "account.id", "membership.user_id").select("membership.id")
      .where("membership.school_id", "=", schoolId).where("membership.user_id", "=", user.id)
      .where("membership.is_active", "=", true).where("account.is_active", "=", true)
      .where("membership.role", "=", "admin").where("membership.access_scope", "=", "campus").forShare().executeTakeFirst();
    const actor = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
    if (!membership || !actor.acting) throw new ForbiddenException("An active institution-wide administrator with a current person/account link is required.");
    return actor;
  }

  private async today(tx: Tx, schoolId: string) {
    const { timezone } = await tx.selectFrom("schools").select("timezone").where("id", "=", schoolId).executeTakeFirstOrThrow();
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(executionNow());
  }

  private async current(tx: Tx, schoolId: string) {
    const source = await tx.selectFrom("institution_authority_sources").selectAll().where("school_id", "=", schoolId).where("code", "=", code).forShare().executeTakeFirst();
    const office = await tx.selectFrom("institution_governance_offices").selectAll().where("school_id", "=", schoolId).where("code", "=", code).forShare().executeTakeFirst();
    const mandate = await tx.selectFrom("institution_authority_mandates").selectAll().where("school_id", "=", schoolId).where("code", "=", code).forShare().executeTakeFirst();
    const appointments = office ? await tx.selectFrom("institution_governance_appointments").selectAll().where("school_id", "=", schoolId).where("office_id", "=", office.id).forShare().execute() : [];
    const appointment = appointments.length === 1 ? appointments[0] : undefined;
    const exact = source && office && appointment && mandate && source.source_kind === "delegation"
      && office.authority_source_id === source.id && appointment.authority_source_id === source.id && mandate.authority_source_id === source.id
      && mandate.holder_office_id === office.id && !mandate.holder_body_id && !mandate.responsibility_type_id && !mandate.delegable
      && mandate.powers.length === 1 && mandate.powers[0] === "decide" && mandate.matter_codes.length === 1 && mandate.matter_codes[0] === "fee_instalment_decision"
      && source.created_by === office.created_by && source.created_by === appointment.created_by && source.created_by === mandate.created_by;
    const expected = exact ? { source: reference(source), office: reference(office), appointment: reference(appointment), mandate: reference(mandate) } : null;
    return { source, office, appointment, mandate, expected,
      empty: !source && !office && !mandate,
      draft: Boolean(exact && source.verification_state === "recorded" && office.status === "proposed" && appointment.status === "proposed" && mandate.status === "suggested") };
  }

  private async holder(tx: Tx, schoolId: string, userId: string, personId: string) {
    const endpoint = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: userId, at: executionNow().toISOString() });
    if (!endpoint.acting || endpoint.person_id !== personId) throw new UnprocessableEntityException("Choose a current Finance holder whose account already has fee-management access.");
    try { await operationalFeeAccess(tx, userId, schoolId, true); }
    catch (error) { if (!(error instanceof ForbiddenException)) throw error; throw new UnprocessableEntityException("Choose a current Finance holder with institution fee-management access."); }
    return endpoint;
  }

  async workspace(user: AuthUser, schoolId: string, commandId?: string) {
    if (commandId !== undefined) z.uuid().parse(commandId);
    return this.db.transaction().execute(async tx => {
      const actor = await this.actor(tx, user, schoolId);
      const current = await this.current(tx, schoolId), today = await this.today(tx, schoolId);
      let confirmation;
      if (commandId) {
        const receipt = await this.receipts.readDomainCommandReceipt(tx, { school_id: schoolId, actor_user_id: user.id, source_domain: "governance", handler_key: handler, handler_version: 1, idempotency_key: `${handler}:${user.id}:${commandId}` });
        const result = receipt?.state === "completed" && receipt.receipt.terminal_state === "accepted" ? resultSchema.parse(receipt.receipt.metadata) : undefined;
        confirmation = { handler, command_id: commandId, action: receipt?.command_type === `${handler}.draft` ? "draft" : receipt?.command_type === `${handler}.review` ? "review" : null, state: result ? "accepted" : !receipt ? "not_found" : receipt.state === "pending" ? "pending" : "not_accepted", result };
      }
      const available = await eligibleFeeAuthority(tx, schoolId, this.identities, executionNow());
      const existingRule = await tx.selectFrom("institution_decision_matter_rules").select("id").where("school_id", "=", schoolId).where("code", "=", "fee_instalment_decision").where("status", "=", "confirmed").executeTakeFirst();
      const view = { school_id: schoolId, today, candidates: [] as { user_id: string; person_id: string; name: string }[], draft: null as null | object, can_prepare: false, can_review: false, confirmation };
      if (existingRule || available.candidates.length) return { ...view, state: "existing_authority", reason: "An existing current Finance authority is available. Its holder must confirm it in Fees." };
      if (!current.draft && !current.empty) return { ...view, state: "unavailable", reason: "An existing delegation needs Governance review before it can be changed." };
      const proposer = current.source ? await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: current.source.created_by, at: executionNow().toISOString() }) : null;
      const canPrepare = current.empty || current.source?.created_by === user.id;
      const canReview = Boolean(current.draft && current.source && current.appointment && proposer?.acting && proposer.person_id !== actor.person_id
        && current.source.created_by !== user.id && current.appointment.linked_user_id !== user.id && current.appointment.person_id !== actor.person_id);
      if (canPrepare) {
        const members = new Set((await tx.selectFrom("school_memberships").select("user_id").where("school_id", "=", schoolId).where("is_active", "=", true).where("role", "in", ["admin", "staff"]).execute()).map(row => row.user_id));
        const endpoints = await this.identities.listActingPeople(tx, { school_id: schoolId, at: executionNow().toISOString() });
        for (const endpoint of endpoints.filter(endpoint => members.has(endpoint.user_id))) {
          try {
            await operationalFeeAccess(tx, endpoint.user_id, schoolId);
            view.candidates.push({ user_id: endpoint.user_id, person_id: endpoint.person_id, name: endpoint.label });
          } catch (error) { if (!(error instanceof ForbiddenException)) throw error; }
        }
      }
      const draft = current.draft && current.expected && current.source && current.appointment && current.mandate ? {
        expected: current.expected, holder_user_id: current.appointment.linked_user_id, holder_person_id: current.appointment.person_id,
        holder_name: (await tx.selectFrom("school_people").select(sql<string>`btrim(first_name||' '||last_name)`.as("name")).where("school_id", "=", schoolId).where("id", "=", current.appointment.person_id).executeTakeFirstOrThrow()).name,
        document: { issuer: current.source.issuer, title: current.source.title, reference: current.source.reference, provision: current.source.provision,
          effective_from: current.source.effective_from, effective_until: current.source.effective_until,
          max_amount_inr: feeMandateLimit(current.mandate.conditions, current.mandate.limit_summary) === null ? null : feeMandateLimit(current.mandate.conditions, current.mandate.limit_summary)! / 100 },
      } : null;
      return { ...view, state: current.empty ? "not_configured" : "draft", can_prepare: canPrepare, can_review: canReview, draft, reason: null };
    });
  }

  private async write(user: AuthUser, schoolId: string, input: DraftInput | ReviewInput, phase: "draft" | "review") {
    return this.db.transaction().execute(async tx => {
      const actor = await this.actor(tx, user, schoolId);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fee-authority:${schoolId}`},0))`.execute(tx);
      const key = `${handler}:${user.id}:${input.command_id}`, payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
      const commandType = `${handler}.${phase}`;
      const receipt = await this.receipts.readDomainCommandReceipt(tx, { school_id: schoolId, actor_user_id: user.id, source_domain: "governance", handler_key: handler, handler_version: 1, idempotency_key: key });
      if (receipt) {
        if (receipt.actor_agent_id !== actor.agent_id || receipt.command_type !== commandType || receipt.target.kind !== "finance_authority_source" || receipt.safe_context.payload_hash !== payloadHash
          || receipt.state !== "completed" || receipt.receipt.terminal_state !== "accepted") throw new ConflictException("Review the exact retained Finance document command before retrying.");
        return { ...resultSchema.parse(receipt.receipt.metadata), replayed: true };
      }
      const current = await this.current(tx, schoolId);
      if (input.expected === null ? !current.empty : !current.draft || JSON.stringify(input.expected) !== JSON.stringify(current.expected))
        throw new ConflictException("The Finance delegation changed. Reload its exact source and review again.");
      const alreadyAvailable = (await eligibleFeeAuthority(tx, schoolId, this.identities, executionNow())).candidates.length > 0;
      const existingRule = await tx.selectFrom("institution_decision_matter_rules").select("id").where("school_id", "=", schoolId).where("code", "=", "fee_instalment_decision").where("status", "=", "confirmed").executeTakeFirst();
      if (alreadyAvailable || existingRule) throw new ConflictException("An existing Finance decision authority must be reviewed through its current route.");
      if (phase === "draft" && current.source && current.source.created_by !== user.id) throw new ForbiddenException("Only the original administrator can revise this recorded draft.");
      if (phase === "review") {
        const proposer = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: current.source!.created_by, at: executionNow().toISOString() });
        if (!proposer.acting || [current.source!.created_by, current.appointment!.linked_user_id].includes(user.id) || [proposer.person_id, current.appointment!.person_id].includes(actor.person_id))
          throw new ForbiddenException("A separate administrator who is not the named Finance holder must review the original delegation document.");
      }
      const revision = current.mandate?.revision ?? 0, mandateId = current.mandate?.id ?? randomUUID(), at = executionNow().toISOString();
      const prepared = await this.commands.prepareDomainCommand(tx, { school_id: schoolId, actor_user_id: user.id, source_domain: "governance", command_type: commandType, handler_key: handler, handler_version: 1,
        target: { domain: "governance", kind: "finance_authority_source", domain_id: mandateId, label: "Finance delegation source", lifecycle_state: revision ? "active" : "planned", source_revision: Math.max(1, revision), metadata: {} },
        current_revision: revision, expected_revision: input.expected?.mandate.revision ?? 0, capability: "governance:fee_authority_source", purpose: phase === "draft" ? "record_existing_finance_delegation" : "review_existing_finance_delegation",
        requested_at: at, correlation_id: input.command_id, causation_id: null, idempotency_key: key, operating_rule_version_ref: null, configuration_refs: [],
        authority_attestation: { evaluator_domain: "governance", decision: "allowed", reason_codes: [phase === "draft" ? "institution_administrator_records_internal_document" : "independent_authorised_human_internal_document_review"], authority_source_refs: current.expected ? [current.expected] : [], operating_rule_refs: [], valid_until: null }, safe_context: { payload_hash: payloadHash } });
      if (prepared.status !== "ready" || prepared.actor_agent_id !== actor.agent_id) throw new ConflictException("Refresh the current Finance delegation before retrying.");
      const today = await this.today(tx, schoolId);
      let mandate;
      if ("document" in input) {
        await this.holder(tx, schoolId, input.holder_user_id, input.holder_person_id);
        const { max_amount_inr, ...document } = input.document;
        if (document.effective_from > today || document.effective_until && document.effective_until < today) throw new UnprocessableEntityException("Use a currently effective delegation document.");
        const sourceValues = { ...document, evidence_reference: document.reference };
        const source = current.source ? await tx.updateTable("institution_authority_sources").set(sourceValues).where("id", "=", current.source.id).returningAll().executeTakeFirstOrThrow()
          : await tx.insertInto("institution_authority_sources").values({ school_id: schoolId, code, source_kind: "delegation", ...sourceValues, verification_state: "recorded", verified_by: null, verified_at: null, created_by: user.id }).returningAll().executeTakeFirstOrThrow();
        const office = current.office ?? await tx.insertInto("institution_governance_offices").values({ school_id: schoolId, code, title: "Finance approvals", purpose: "Payment-plan decisions in the recorded delegation.", authority_source_id: source.id, status: "proposed", created_by: user.id }).returningAll().executeTakeFirstOrThrow();
        const appointmentValues = { person_id: input.holder_person_id, linked_user_id: input.holder_user_id, starts_on: document.effective_from, ends_on: document.effective_until, evidence_reference: document.reference };
        if (current.appointment) await tx.updateTable("institution_governance_appointments").set(appointmentValues).where("id", "=", current.appointment.id).executeTakeFirstOrThrow();
        else await tx.insertInto("institution_governance_appointments").values({ school_id: schoolId, office_id: office.id, seat_id: null, status: "proposed", appointment_kind: "appointed", authority_source_id: source.id, ...appointmentValues, created_by: user.id }).execute();
        const mandateValues = { title: "Payment-plan decisions", limit_summary: max_amount_inr === null ? "" : `Maximum amount INR ${max_amount_inr}`, conditions: max_amount_inr === null ? {} : { max_amount_inr }, effective_from: document.effective_from, effective_until: document.effective_until };
        mandate = current.mandate ? await tx.updateTable("institution_authority_mandates").set(mandateValues).where("id", "=", mandateId).returningAll().executeTakeFirstOrThrow()
          : await tx.insertInto("institution_authority_mandates").values({ id: mandateId, school_id: schoolId, code, authority_source_id: source.id, holder_office_id: office.id, holder_body_id: null, responsibility_type_id: null, powers: ["decide"], matter_codes: ["fee_instalment_decision"], delegable: false, status: "suggested", ...mandateValues, created_by: user.id }).returningAll().executeTakeFirstOrThrow();
      } else {
        const source = current.source!, appointment = current.appointment!;
        await this.holder(tx, schoolId, appointment.linked_user_id!, appointment.person_id);
        if (!source.effective_from || source.effective_from > today || source.effective_until && source.effective_until < today) throw new UnprocessableEntityException("The delegation document is no longer effective.");
        await tx.updateTable("institution_authority_sources").set({ verification_state: "verified", verified_by: user.id, verified_at: executionNow() }).where("id", "=", source.id).executeTakeFirstOrThrow();
        await tx.updateTable("institution_governance_offices").set({ status: "active" }).where("id", "=", current.office!.id).executeTakeFirstOrThrow();
        await tx.updateTable("institution_governance_appointments").set({ status: "active" }).where("id", "=", appointment.id).executeTakeFirstOrThrow();
        mandate = await tx.updateTable("institution_authority_mandates").set({ status: "active" }).where("id", "=", mandateId).returningAll().executeTakeFirstOrThrow();
        const available = (await eligibleFeeAuthority(tx, schoolId, this.identities, executionNow())).candidates.find(candidate => candidate.mandate_id === mandateId && candidate.person_id === appointment.person_id && candidate.user_id === appointment.linked_user_id);
        if (!available) throw new ConflictException("This reviewed delegation does not resolve to the exact current Finance holder.");
      }
      const result = { mandate_id: mandateId, revision: mandate.revision, state: phase === "draft" ? "draft" as const : "verified" as const };
      await tx.insertInto("institution_governance_audits").values({ school_id: schoolId, actor_id: user.id, action: phase === "draft" ? "governance.fee_delegation.recorded" : "governance.fee_delegation.verified", target_type: "mandate", target_id: mandateId, metadata: { command_id: input.command_id, reviewed_basis: input.expected, revision: mandate.revision, attestation: "existing_institution_wide_payment_plan_delegation_with_only_supported_date_and_amount_limits", ...(phase === "review" && "review_note" in input ? { review_note: input.review_note } : {}) } }).execute();
      await this.commands.completeDomainCommand(tx, { school_id: schoolId, command_id: prepared.command_id, terminal_state: "accepted", code: phase === "draft" ? "finance_delegation_recorded" : "finance_delegation_verified", explanation: phase === "draft" ? "A Finance delegation document was recorded for independent review." : "A separate administrator verified the exact delegation document. The existing holder must still confirm payment-plan authority.", resulting_revision: result.revision, domain_event_id: null, metadata: result, completed_at: at });
      return { ...result, replayed: false };
    });
  }

  draft(user: AuthUser, schoolId: string, body: unknown) { return this.write(user, schoolId, draftSchema.parse(body), "draft"); }
  review(user: AuthUser, schoolId: string, body: unknown) { return this.write(user, schoolId, reviewSchema.parse(body), "review"); }
}
