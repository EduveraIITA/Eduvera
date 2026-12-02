import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../common/request.js';
import type { WorkspaceUiCatalog } from '../workspace/workspace-ui-discovery.js';
import type { AssistantPolicyAdmission } from './assistant-execution-policy.js';
import { clientUiContextSchema } from './agent-ui.js';
import { MAX_WORKSPACE_UI_STEPS, workspaceUiObservationInput, type WorkspaceUiCommand } from './workspace-ui-tools.js';
import { stableHash } from './gateway.js';

export const UI_CAPABILITY_PROTOCOL_HEADER = 'x-thatcampus-ui-capabilities';
export const UI_ASSIGNMENT_WORK_HEADER = 'x-thatcampus-ui-assignment-work';
export const UI_REPAIR_REVIEW_HEADER = 'x-thatcampus-ui-repair-review';
export const UI_REPORT_REVIEW_HEADER = 'x-thatcampus-ui-report-review';
export const UI_REVIEW_REQUESTS_HEADER = 'x-thatcampus-ui-review-requests';
export const UI_CAPABILITY_CONTEXT_STEP = 'assistant_ui_capability_context';
const definitionRevision = 'workspace-ui-definition.1';
const identityKey = z.string().regex(/^[a-z][a-z0-9._-]{0,79}$/u);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const definition = z.object({ id: identityKey, revision, variant: identityKey }).strict();
const owner = z.object({ definition, instance: z.uuid(), scope: z.string().regex(/^[a-f0-9]{64}$/u), registrationEpoch: revision }).strict();
const observedAt = z.iso.datetime({ precision: 3 }).refine(date => Number.isFinite(Date.parse(date)) && new Date(date).toISOString() === date);
const policy = z.object({ contextId: z.uuid(), revision, grant: z.uuid() }).strict();
const origin = z.string().max(180).refine(value => {
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === 'https:' ||
      url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
});
const value = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('calendar_day'), date: z.iso.date() }).strict(),
  z.object({ kind: z.literal('matches_requested_value'), matches: z.boolean() }).strict(),
]);
const snapshot = z.object({
  id: z.uuid(), revision: z.uuid(),
  owner, observedAt,
  readiness: z.enum(['ready', 'loading', 'blocked']),
  values: z.record(identityKey, value).refine(values => Object.keys(values).length <= 32),
}).strict();
const context = z.object({
  version: z.literal('2'), catalogueRevision: z.string().regex(/^[A-Za-z0-9._:-]{1,150}$/u),
  origin, policy, stepReceipts: z.literal('2').optional(), reviewRequests: z.enum(['1', '2', '3', '4', '5']).optional(), active: snapshot.optional(),
  legacyCompatibility: z.object({
    context: clientUiContextSchema.refine(value => value.workflow_steps === undefined && value.building_selection === undefined),
    workflowSteps: z.boolean(), buildingSelection: z.boolean(),
  }).strict().optional(),
}).strict().refine(value => !value.reviewRequests || value.stepReceipts === '2', 'Review requests require typed app receipts');
export type UiCapabilityContext = z.infer<typeof context>;
export type UiCapabilityOwner = z.infer<typeof owner>;
export type UiCapabilityDefinition = z.infer<typeof definition>;
export type UiCapabilitySnapshot = z.infer<typeof snapshot>;
export const uiCapabilitySourceInput = z.object({ owner, observationId: z.uuid(), revision: z.uuid(), observedAt }).strict();
export type UiCapabilitySource = z.infer<typeof uiCapabilitySourceInput>;
export const uiCapabilityShellDefinition: UiCapabilityDefinition = { id: 'workspace-shell', revision: 1, variant: 'focused-route' };
export type UiCapabilityCommand = {
  version: '2'; step: number; action: UiCapabilityDefinition; inputHash: string;
  policy: UiCapabilityContext['policy']; command: WorkspaceUiCommand;
};

const receiptBasis = z.object({
  version: z.literal('2'), threadId: z.uuid(), runId: z.uuid(), step: revision.max(MAX_WORKSPACE_UI_STEPS), callId: z.uuid(),
  action: definition, inputHash: z.string().regex(/^[a-f0-9]{64}$/u), policy, source: uiCapabilitySourceInput,
  destination: owner.optional(),
}).strict();
const started = z.enum(['started', 'finished']);
const uiCapabilityReceiptInput = z.discriminatedUnion('status', [
  receiptBasis.extend({ status: z.literal('verified'), execution: z.literal('finished'), verification: z.literal('passed'), after: snapshot }),
  receiptBasis.extend({ status: z.literal('partial'), execution: z.literal('finished'), verification: z.literal('inconclusive'), after: snapshot }),
  receiptBasis.extend({ status: z.enum(['blocked_before_dispatch', 'awaiting_input']), execution: z.literal('not_started'), verification: z.literal('inconclusive') }),
  receiptBasis.extend({ status: z.literal('failed'), execution: z.literal('finished'), verification: z.literal('failed') }),
  receiptBasis.extend({ status: z.literal('uncertain'), execution: started, verification: z.literal('inconclusive') }),
  receiptBasis.extend({ status: z.literal('stopped'), execution: z.enum(['not_started', 'started', 'finished']),
    verification: z.literal('inconclusive'), after: snapshot.optional() }),
]).refine(receipt => {
  const after = 'after' in receipt ? receipt.after : undefined;
  return !(receipt.execution === 'not_started' && (after || receipt.destination))
    && (!receipt.destination || receipt.destination.scope === receipt.source.owner.scope)
    && (!after || (after.id !== receipt.source.observationId && after.revision !== receipt.source.revision
      && after.observedAt >= receipt.source.observedAt && sameUiCapabilityOwner(after.owner, receipt.destination ?? receipt.source.owner)))
    && (receipt.status !== 'verified' || receipt.after.readiness === 'ready')
    && (receipt.status !== 'partial' || receipt.after.readiness !== 'ready');
}, 'Inconsistent workspace verification receipt');
export const workspaceUiCapabilityReceiptInput = z.object({
  root_id: z.uuid(), receipt: uiCapabilityReceiptInput,
  workspace: workspaceUiObservationInput.refine(observation => observation.controls.every(control =>
    control.kind !== 'text' || control.value === undefined && control.choices === undefined)).optional(),
}).strict().refine(({ receipt, workspace }) => {
  const after = 'after' in receipt ? receipt.after : undefined;
  const day = after?.values.date;
  return (receipt.status !== 'verified' && receipt.status !== 'partial' || !!workspace)
    && (!workspace || after?.revision === workspace.revision && workspace.feature === receipt.action.variant &&
      (!day || day.kind === 'calendar_day' && workspace.controls.find(control => control.id==='date' && control.kind==='date')?.value === day.date));
}, 'The observed workspace must match the verification snapshot');
export type WorkspaceUiCapabilityReceipt = z.infer<typeof workspaceUiCapabilityReceiptInput>;

export const uiCapabilityScope = (reference: UiCapabilityContext['policy']) => createHash('sha256')
  .update(['workspace-ui-scope.v2', reference.contextId, String(reference.revision), reference.grant].join('\0')).digest('hex');

export const sameUiCapabilityDefinition = (first: UiCapabilityDefinition, second: UiCapabilityDefinition) =>
  first.id === second.id && first.revision === second.revision && first.variant === second.variant;

export function sameUiCapabilityOwner(first: UiCapabilityOwner, second: UiCapabilityOwner) {
  return first.instance === second.instance && first.scope === second.scope && first.registrationEpoch === second.registrationEpoch
    && sameUiCapabilityDefinition(first.definition, second.definition);
}

export const uiCapabilitySourceOf = (value: UiCapabilitySnapshot): UiCapabilitySource =>
  ({ owner: value.owner, observationId: value.id, revision: value.revision, observedAt: value.observedAt });

export function uiCapabilityCommand(step: number, command: WorkspaceUiCommand, policy: UiCapabilityContext['policy']): UiCapabilityCommand {
  const { id: callId, ...input } = command;
  return { version: '2', step, action: { id: `workspace.${input.kind}`, revision: 1, variant: input.feature },
    inputHash: stableHash(input), policy, command: { id: callId, ...input } };
}

export function parseUiCapabilityBranch(request: AuthenticatedRequest, payload: unknown, legacyContext: unknown) {
  const version = request.headers[UI_CAPABILITY_PROTOCOL_HEADER];
  if (version === undefined && payload === undefined) return undefined;
  if (version !== '2' || payload === undefined || legacyContext !== undefined ||
      ['x-thatcampus-workspace-ui-manifest', 'x-thatcampus-workflow-steps', 'x-thatcampus-building-selection']
        .some(header => request.headers[header] !== undefined)) {
    throw new BadRequestException('Select exactly one supported app control protocol.');
  }
  const parsed = context.parse(payload);
  assertReviewVersion(request,parsed.reviewRequests);
  return parsed;
}

function assertReviewVersion(request: AuthenticatedRequest, version: UiCapabilityContext['reviewRequests']) {
  if ((version === '3' || version === '4' || version === '5') && request.headers[UI_REPORT_REVIEW_HEADER] !== '1') {
    throw new BadRequestException('This client does not support report release review.');
  }
  if ((version === '4' || version === '5') && request.headers[UI_REPAIR_REVIEW_HEADER] !== '1') {
    throw new BadRequestException('This client does not support repair report review.');
  }
  if (version === '5' && request.headers[UI_ASSIGNMENT_WORK_HEADER] !== '1') {
    throw new BadRequestException('This client does not support Assignment work controls.');
  }
}

export function uiCapabilityHandshake(request: AuthenticatedRequest, clientOrigin: unknown, admission: AssistantPolicyAdmission,
  stepReceipts?: '2', reviewRequests?: UiCapabilityContext['reviewRequests']) {
  assertReviewVersion(request,reviewRequests);
  const { policy, reference } = admission;
  if (policy.mode !== 'interactive' || !reference?.grant_id) {
    throw new ForbiddenException('App control needs a current Interactive grant.');
  }
  const requestOrigin = origin.safeParse(`${request.protocol}://${request.host ?? request.headers.host ?? ''}`);
  if (!requestOrigin.success || !origin.safeParse(clientOrigin).success || requestOrigin.data !== clientOrigin) {
    throw new ForbiddenException('App control belongs to another server origin.');
  }
  return { version: '2', catalogueRevision: definitionRevision, origin: requestOrigin.data,
    policy: { contextId: reference.context_id, revision: reference.revision, grant: reference.grant_id },
    ...(stepReceipts ? { stepReceipts } : {}), ...(stepReceipts && reviewRequests ? { reviewRequests } : {}) } as const;
}

export function assertUiCapabilityContext(
  request: AuthenticatedRequest, context: UiCapabilityContext, admission: AssistantPolicyAdmission, catalog: WorkspaceUiCatalog | undefined,
) {
  const expected = uiCapabilityHandshake(request, context.origin, admission);
  if (context.catalogueRevision !== expected.catalogueRevision ||
      context.policy.contextId !== expected.policy.contextId || context.policy.revision !== expected.policy.revision ||
      context.policy.grant !== expected.policy.grant) throw new ConflictException('App control definitions or the Interactive grant changed.');
  const { active } = context;
  if (!active) return;
  const scope = uiCapabilityScope(expected.policy);
  if (active.owner.scope !== scope) throw new ForbiddenException('App control belongs to another scope.');
  const observed = Date.parse(active.observedAt);
  if (observed > Date.now() + 5_000 || observed < Date.now() - 60_000) throw new ConflictException('The app observation is stale.');
  const { id, revision, variant } = active.owner.definition;
  const authorized = catalog?.features.filter(feature => feature.navigation === 'managed' &&
    feature.definition?.id === id && feature.definition.revision === revision && feature.definition.variant === variant) ?? [];
  if (authorized.length !== 1) throw new ForbiddenException('This app observation is unavailable.');
  const exposesDate = authorized[0]?.controls.some(control => control.control_id === 'date' && control.definition?.exposure === 'selected_value');
  if (Object.entries(active.values).some(([name, value]) => name !== 'date' || !exposesDate || value.kind !== 'calendar_day')) {
    throw new BadRequestException('The app observation contains values outside the allowed projection.');
  }
}
