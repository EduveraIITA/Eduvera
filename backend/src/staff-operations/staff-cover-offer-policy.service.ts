import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, PreconditionFailedException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { ApprovedCoverOfferPolicy, CoverOfferPolicyReceipt, CoverOfferPolicyWorkspace } from '../../../packages/contracts/src/wire/features/staff-operations/coverOfferPolicy.js';
import { DatabaseService } from '../database/database.service.js';
import type { Database } from '../database/types.js';
import type { AuthenticatedRequest, AuthUser } from '../common/request.js';
import { executionEnvironmentStorage, executionNow } from '../campus-model-core/execution-time.runtime.js';
import { COORDINATION_CONFIGURATION_PORT, COORDINATION_CONFIGURATION_READ_PORT, coordinationConfigurationHash, type CoordinationConfigurationPort, type CoordinationConfigurationReadPort, type CoordinationRouteConfiguration, type CoordinationRouteContent } from '../campus-model-core/coordination-configuration.port.js';
import { COORDINATION_RUNTIME_PORT, type CoordinationRuntimePort } from '../campus-model-core/coordination-runtime.port.js';
import { DOMAIN_COMMAND_GATEWAY_PORT, type DomainCommandGatewayPort } from '../campus-model-core/domain-command-gateway.port.js';
import { DOMAIN_COMMAND_RECEIPT_READ_PORT, type DomainCommandReceiptReadPort } from '../campus-model-core/domain-command-receipt-read.port.js';
import { DOMAIN_EVENT_JOURNAL_PORT, type DomainEventJournalPort } from '../campus-model-core/domain-event-journal.port.js';
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from '../campus-model-core/human-agent-identity.port.js';
import { STAFF_COVERAGE_OFFER_SELECTOR_KEY, StaffCoverageOfferBridgeService, staffCoverageOfferBehaviourSchema } from './staff-coverage-offer-bridge.service.js';
import { staffCoverageHref } from './staff-coverage-link.js';

const sourceDomain = 'staff_coverage';
const configurationKey = 'cover_offer_policy';
const handlerKey = `${sourceDomain}.coordination.configure`;
const recipientSchema = z.object({ person_id: z.uuid(), user_id: z.uuid() }).strict();
const fields = z.object({
  enabled: z.boolean(), recipients: z.array(recipientSchema).max(2000),
  candidate_strategy: z.enum(['least_recently_accepted', 'staff_code_ascending']),
  staff_kind: z.enum(['teaching', 'any']), department_scope: z.enum(['same_as_absent', 'institution']),
  response_due_minutes: z.number().int().min(1).max(10080), expires_after_minutes: z.number().int().min(1).max(43200),
  approval_note: z.string().trim().min(5).max(1000),
}).strict();
const tokenSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const coverOfferPolicyApprovalSchema = fields.extend({
  idempotency_key: z.uuid(), expected_revision: z.number().int().nonnegative(), expected_open_offer_token: tokenSchema,
}).strict().superRefine((value, context) => {
  if (value.enabled !== (value.recipients.length > 0)) context.addIssue({ code: 'custom', path: ['recipients'], message: 'Enable with selected staff or disable with no recipients.' });
  if (new Set(value.recipients.map(person => person.person_id)).size !== value.recipients.length || new Set(value.recipients.map(person => person.user_id)).size !== value.recipients.length)
    context.addIssue({ code: 'custom', path: ['recipients'], message: 'Choose each person and account once.' });
  if (value.expires_after_minutes < value.response_due_minutes) context.addIssue({ code: 'custom', path: ['expires_after_minutes'], message: 'Expiry cannot precede the response deadline.' });
});
const policySchema = fields.extend({ revision: z.number().int().positive(), approved_at: z.iso.datetime({ offset: true }), approved_by_user_id: z.uuid() }).strict();
const receiptSchema = z.object({ school_id: z.uuid(), idempotency_key: z.uuid(), policy: policySchema, reopened_count: z.number().int().nonnegative(), reviewed_open_offer_token: tokenSchema }).strict();
type Tx = Transaction<Database>;
type OpenOffer = { task_id: string; revision: number; route_id: string; selected_user_id: string; title: string };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sortedRecipients = (value: Array<z.infer<typeof recipientSchema>>) => [...value].sort((left, right) => left.person_id.localeCompare(right.person_id));

@Injectable()
export class StaffCoverOfferPolicyService {
  constructor(private readonly db: DatabaseService, private readonly offers: StaffCoverageOfferBridgeService,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities: HumanAgentIdentityPort,
    @Inject(COORDINATION_CONFIGURATION_PORT) private readonly configurations: CoordinationConfigurationPort,
    @Inject(COORDINATION_CONFIGURATION_READ_PORT) private readonly reads: CoordinationConfigurationReadPort,
    @Inject(COORDINATION_RUNTIME_PORT) private readonly coordination: CoordinationRuntimePort,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commands: DomainCommandGatewayPort,
    @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT) private readonly receipts: DomainCommandReceiptReadPort,
    @Inject(DOMAIN_EVENT_JOURNAL_PORT) private readonly journal: DomainEventJournalPort) {}

  private async administrator(tx: Tx, user: AuthUser, schoolId: string) {
    const environment = executionEnvironmentStorage.getStore();
    if (!user.is_active || user.active_school_id && user.active_school_id !== schoolId || environment?.institution_id && environment.institution_id !== schoolId)
      throw new ForbiddenException('Switch to this institution to configure cover offers.');
    const membership = (await sql<{ id: string }>`SELECT membership.id FROM school_memberships membership
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${user.id}::uuid
        AND membership.role='admin' AND membership.is_active FOR SHARE OF membership,account`.execute(tx)).rows[0];
    if (!membership) throw new ForbiddenException('Only a current institution administrator can approve cover rules.');
    const actor = await this.identities.resolveAccountEndpoint(tx, { school_id: schoolId, user_id: user.id, at: executionNow().toISOString() });
    if (!actor.acting) throw new ForbiddenException('A current attributed administrator is required.');
    return { membership, actor };
  }

  private async eligible(tx: Tx, schoolId: string): Promise<CoverOfferPolicyWorkspace['eligible_recipients']> {
    const people = await this.identities.listActingPeople(tx, { school_id: schoolId, at: executionNow().toISOString() });
    const rows = (await sql<{ person_id: string; user_id: string; designation: string; staff_kind: string; department: string }>`SELECT DISTINCT profile.person_id,profile.user_id,profile.designation,profile.staff_kind,profile.department
      FROM staff_profiles profile JOIN users account ON account.id=profile.user_id AND account.is_active
      JOIN school_memberships membership ON membership.school_id=profile.school_id AND membership.user_id=profile.user_id
        AND membership.role='staff' AND membership.is_active
      WHERE profile.school_id=${schoolId}::uuid AND profile.status='active'
        AND campus_model_account_person_is_active(${schoolId}::uuid,profile.user_id,profile.person_id,${executionNow()}::timestamptz)`.execute(tx)).rows;
    return rows.flatMap(row => {
      const person = people.find(person => person.person_id === row.person_id && person.user_id === row.user_id);
      return person ? [{ ...row, name: person.label }] : [];
    }).sort((left, right) => left.name.localeCompare(right.name) || left.person_id.localeCompare(right.person_id));
  }

  private async openOffers(tx: Tx, schoolId: string, lock = false) {
    return (await sql<OpenOffer>`SELECT task.id AS task_id,task.revision,route.id AS route_id,route.selected_user_id,task.title
      FROM staff_coverage_offer_routes route JOIN staff_coverage_tasks task ON task.school_id=route.school_id AND task.id=route.coverage_task_id
      WHERE route.school_id=${schoolId}::uuid AND route.status='offered' AND task.status='offered' AND route.offered_task_revision=task.revision
      ORDER BY task.id ${lock ? sql`FOR UPDATE OF task,route` : sql``}`.execute(tx)).rows;
  }

  private offerReview(offers: OpenOffer[]) {
    return { count: offers.length, token: hash(offers.map(({ task_id, revision, route_id, selected_user_id }) => ({ task_id, revision, route_id, selected_user_id }))) };
  }

  private policy(snapshot: CoordinationRouteConfiguration): ApprovedCoverOfferPolicy {
    const behaviour = staffCoverageOfferBehaviourSchema.parse(snapshot.behaviour_configuration);
    return policySchema.parse({ enabled: snapshot.enabled, recipients: sortedRecipients(snapshot.recipients), candidate_strategy: behaviour.candidate_strategy,
      staff_kind: behaviour.candidate_pool.staff_kind, department_scope: behaviour.candidate_pool.department_scope,
      response_due_minutes: Number(snapshot.subscription.response_due_after_seconds) / 60,
      expires_after_minutes: Number(snapshot.subscription.expires_after_seconds) / 60,
      approval_note: snapshot.approval_note, revision: snapshot.source_revision,
      approved_at: snapshot.effective_from, approved_by_user_id: snapshot.actor_user_id });
  }

  private current(tx: Tx, schoolId: string) {
    return this.reads.latestConfiguration(tx, { school_id: schoolId, source_domain: sourceDomain, configuration_key: configurationKey });
  }

  async workspace(user: AuthUser, schoolId: string): Promise<CoverOfferPolicyWorkspace> {
    return this.db.transaction().execute(async tx => {
      await this.administrator(tx, user, schoolId);
      const snapshot = await this.current(tx, schoolId);
      const route = snapshot ? null : await this.coordination.resolveEventRoute(tx, { school_id: schoolId, source_domain: sourceDomain,
        event_type: 'staff.coverage.opened', selector_key: STAFF_COVERAGE_OFFER_SELECTOR_KEY, occurred_at: executionNow().toISOString() });
      const legacy = route?.status === 'matched' ? 'active' as const : route?.exception_code === 'configuration_invalid' ? 'invalid' as const : null;
      return { school_id: schoolId, policy: snapshot ? this.policy(snapshot) : null, legacy_route: legacy,
        eligible_recipients: await this.eligible(tx, schoolId), open_offers: this.offerReview(await this.openOffers(tx, schoolId)) };
    });
  }

  async approve(req: AuthenticatedRequest, schoolId: string, body: unknown): Promise<CoverOfferPolicyReceipt> {
    const input = coverOfferPolicyApprovalSchema.parse(body), recipients = sortedRecipients(input.recipients), requestHash = hash({ ...input, recipients });
    const key = `cover-offer-policy:${req.authUser.id}:${input.idempotency_key}`;
    return this.db.transaction().execute(async tx => {
      // Reuse the schedule lock used by leave approval, cover response and manual assignment.
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`schedule:${schoolId}`},0))`.execute(tx);
      const { membership, actor } = await this.administrator(tx, req.authUser, schoolId);
      const replay = await this.receipts.readDomainCommandReceipt(tx, { school_id: schoolId, actor_user_id: req.authUser.id,
        source_domain: sourceDomain, handler_key: handlerKey, handler_version: 1, idempotency_key: `${key}:activate` });
      if (replay) {
        if (replay.actor_agent_id !== actor.agent_id || replay.command_type !== `${handlerKey}.activate` || replay.target.domain !== sourceDomain
          || replay.target.kind !== 'operating_rule' || replay.target.domain_id !== `${schoolId}:${configurationKey}`
          || replay.safe_context.request_hash !== requestHash || replay.expected_revision !== input.expected_revision)
          throw new ConflictException('This approval key was already used for different cover rules.');
        if (replay.state !== 'completed' || replay.receipt.terminal_state !== 'accepted') throw new ConflictException('The retained approval could not be confirmed.');
        const result = receiptSchema.parse(replay.receipt.metadata.result);
        if (result.school_id !== schoolId || result.idempotency_key !== input.idempotency_key || result.policy.approved_by_user_id !== req.authUser.id)
          throw new ConflictException('The retained approval result does not belong to this command.');
        return result;
      }
      const previous = await this.current(tx, schoolId), currentRevision = previous?.source_revision ?? 0;
      const openOffers = await this.openOffers(tx, schoolId, true), review = this.offerReview(openOffers);
      if (currentRevision !== input.expected_revision || review.token !== input.expected_open_offer_token)
        throw new PreconditionFailedException('Cover rules or outstanding offers changed. Refresh and review before approving.');
      const eligible = await this.eligible(tx, schoolId);
      if (recipients.some(person => !eligible.some(row => row.person_id === person.person_id && row.user_id === person.user_id
        && (input.staff_kind === 'any' || row.staff_kind === 'teaching')))) throw new BadRequestException('Choose only currently eligible staff and their reviewed accounts.');
      const id = randomUUID(), revision = currentRevision + 1, at = executionNow().toISOString();
      const ruleRef = `staff-cover-offer-policy:${id}:${revision}`;
      const route: CoordinationRouteContent = { school_id: schoolId, actor_user_id: req.authUser.id, source_domain: sourceDomain,
        configuration_key: configurationKey, source_record_id: id, source_revision: revision, operating_rule_ref: ruleRef,
        effective_from: at, enabled: input.enabled, behaviour_key: 'staff_coverage_offer_routing', behaviour_schema_version: 1,
        behaviour_configuration: staffCoverageOfferBehaviourSchema.parse({ workflow: 'staff_coverage_offer_routing', candidate_strategy: input.candidate_strategy,
          candidate_pool: { staff_kind: input.staff_kind, department_scope: input.department_scope },
          outcomes: { no_eligible_candidate: 'manual_review', declined: 'manual_review', expired: 'manual_review' }, manual_override: 'allowed' }),
        subscription: { source_domain: sourceDomain, event_type: 'staff.coverage.opened', reaction_kind: 'staff_coverage_offer', message_kind: 'offer',
          selector_key: STAFF_COVERAGE_OFFER_SELECTOR_KEY, required_capability: `staff.coverage.respond:${id}`, scope_mode: 'institution',
          min_recipients: 1, max_recipients: 1, message_schema_version: 1, response_due_after_seconds: input.response_due_minutes * 60,
          expires_after_seconds: input.expires_after_minutes * 60, max_attempts: 1, retry_after_seconds: null, priority: 3 },
        recipients, approval_note: input.approval_note };
      const configurationHash = coordinationConfigurationHash(route);
      const safe = { configuration_key: configurationKey, source_record_id: id, source_revision: revision,
        configuration_hash: configurationHash, request_hash: requestHash, enabled: input.enabled, recipient_count: recipients.length, reviewed_open_offer_token: review.token };
      const prepare = (phase: 'approve' | 'activate', causation: string | null) => this.commands.prepareDomainCommand(tx, {
        school_id: schoolId, actor_user_id: req.authUser.id, command_type: `${handlerKey}.${phase}`, handler_key: handlerKey, handler_version: 1, source_domain: sourceDomain,
        target: { kind: 'operating_rule', domain: sourceDomain, domain_id: `${schoolId}:${configurationKey}`, label: 'Automatic cover offers', lifecycle_state: 'active', source_revision: revision, metadata: {} },
        current_revision: currentRevision, expected_revision: input.expected_revision, capability: 'staff.coverage.configure', purpose: `cover_offer_policy_${phase}`,
        requested_at: at, correlation_id: req.requestId, causation_id: causation, idempotency_key: `${key}:${phase}`, operating_rule_version_ref: ruleRef,
        configuration_refs: [{ kind: 'domain_configuration', ref: id, version: String(revision) }],
        authority_attestation: { evaluator_domain: sourceDomain, decision: 'allowed', reason_codes: ['current_institution_administrator'],
          authority_source_refs: [{ kind: 'school_membership', id: membership.id, school_id: schoolId, user_id: req.authUser.id }],
          operating_rule_refs: [{ ref: ruleRef, configuration_hash: configurationHash }], valid_until: null }, safe_context: safe });
      const emit = async (phase: 'approved' | 'activated', causation: string | null) => {
        const eventType = `staff.coverage.offer_policy.${phase}`;
        const outbox = await tx.insertInto('event_outbox').values({ school_id: schoolId, event_type: eventType, aggregate_type: 'staff_cover_offer_policy', aggregate_id: id,
          audience_user_ids: [req.authUser.id], payload: { policy_version_id: id, revision, enabled: input.enabled, refresh: ['operating-rules', 'staff-operations'] }, idempotency_key: `cover-offer-policy:${id}:${phase}` }).returning('id').executeTakeFirstOrThrow();
        const event = await this.journal.recordAcceptedEvent(tx, { school_id: schoolId, source_outbox_event_id: outbox.id, event_type: eventType,
          subject: { kind: 'operating_rule', domain: sourceDomain, domain_id: id, label: 'Automatic cover offers', lifecycle_state: input.enabled ? 'active' : 'inactive', source_revision: revision, metadata: {} },
          context: null, actor_user_id: req.authUser.id, audience_user_ids: [req.authUser.id], occurred_at: at, effective_from: at, effective_until: null,
          source_domain: sourceDomain, source_record_id: id, source_revision: revision, correlation_id: req.requestId, causation_event_id: causation,
          idempotency_key: `cover-offer-policy:${id}:${phase}`, payload: { ...safe, approval_note: input.approval_note } });
        return { outbox_id: outbox.id, event_id: event.event_id };
      };
      const approval = await prepare('approve', null);
      if (approval.status !== 'ready') throw new ConflictException('The original approval must be recovered.');
      const approvedEvent = await emit('approved', null);
      await this.commands.completeDomainCommand(tx, { school_id: schoolId, command_id: approval.command_id, terminal_state: 'accepted', code: 'cover_offer_policy_approved',
        explanation: 'The administrator approved the exact cover rule and outstanding offer review.', resulting_revision: revision, domain_event_id: approvedEvent.outbox_id, metadata: safe, completed_at: at });
      const activation = await prepare('activate', approval.command_id);
      if (activation.status !== 'ready') throw new ConflictException('The original activation must be recovered.');
      const configuration: CoordinationRouteConfiguration = { ...route, configuration_hash: configurationHash, approval_command_id: approval.command_id, activation_command_id: activation.command_id };
      const configured = await this.configurations.configureRoute(tx, configuration);
      await this.reopenOffers(tx, schoolId, openOffers, req.authUser.id, at, id, revision);
      const result: CoverOfferPolicyReceipt = { school_id: schoolId, idempotency_key: input.idempotency_key, policy: this.policy(configuration), reopened_count: openOffers.length, reviewed_open_offer_token: review.token };
      const activatedEvent = await emit('activated', approvedEvent.event_id);
      await this.commands.completeDomainCommand(tx, { school_id: schoolId, command_id: activation.command_id, terminal_state: 'accepted', code: input.enabled ? 'cover_offer_policy_activated' : 'cover_offer_policy_disabled',
        explanation: 'Automatic offer routing was updated. Outstanding configured offers returned to manual review.', resulting_revision: revision, domain_event_id: activatedEvent.outbox_id,
        metadata: { ...safe, configuration_receipt_id: configured.id, result }, completed_at: at });
      await tx.insertInto('audit_events').values({ school_id: schoolId, actor_id: req.authUser.id, action: 'staff.coverage.offer_policy.approved', target_type: 'staff_cover_offer_policy', target_id: id,
        request_id: req.requestId, ip_hash: null, metadata: { ...safe, approval_command_id: approval.command_id, activation_command_id: activation.command_id, reopened_count: openOffers.length } }).execute();
      return result;
    });
  }

  private async reopenOffers(tx: Tx, schoolId: string, offers: OpenOffer[], actorId: string, at: string, policyId: string, policyRevision: number) {
    if (!offers.length) return;
    const administrators = (await sql<{ user_id: string }>`SELECT membership.user_id FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=${schoolId}::uuid AND membership.role='admin' AND membership.is_active`.execute(tx)).rows.map(row => row.user_id);
    const explanation = 'The administrator changed the automatic cover rule. This offer was withdrawn for manual review.';
    for (const offer of offers) {
      const task = await tx.updateTable('staff_coverage_tasks').set({ status: 'open', responded_at: null, response_note: '', updated_at: new Date(at) })
        .where('school_id', '=', schoolId).where('id', '=', offer.task_id).where('revision', '=', offer.revision).where('status', '=', 'offered').returning('revision').executeTakeFirstOrThrow();
      const audience = [...new Set([...administrators, offer.selected_user_id])];
      const event = await tx.insertInto('event_outbox').values({ school_id: schoolId, event_type: 'staff.coverage.offer_withdrawn', aggregate_type: 'staff_coverage_task', aggregate_id: offer.task_id,
        audience_user_ids: audience, notification_user_ids: audience, notification_payload: sql`${JSON.stringify({ kind: 'general', title: 'Cover offer withdrawn', body: `${offer.title} needs a new cover decision.`,
          admin_link: staffCoverageHref(offer.task_id, task.revision), staff_link: staffCoverageHref(offer.task_id, task.revision) })}::jsonb`,
        payload: { school_id: schoolId, revision: task.revision, status: 'open', policy_id: policyId, policy_revision: policyRevision, refresh: ['staff-operations', 'requests', 'notifications', 'attention'] },
        idempotency_key: `staff.coverage.offer_withdrawn:${offer.task_id}:${task.revision}` }).returning('id').executeTakeFirstOrThrow();
      await this.offers.closeCurrentOffer(tx, { school_id: schoolId, task_id: offer.task_id, state: 'cancelled', source_outbox_event_id: event.id, occurred_at: at, explanation });
      await tx.insertInto('staff_coverage_task_audits').values({ school_id: schoolId, task_id: offer.task_id, actor_id: actorId, action: 'reopened', from_status: 'offered', to_status: 'open', note: explanation, automated: false }).execute();
    }
  }
}
