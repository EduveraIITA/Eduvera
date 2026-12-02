import {
  MAX_WORKSPACE_UI_STEPS, WORKSPACE_UI_CAPABILITY_STEP_TOOL, parseWorkspaceUiCommand, parseWorkspaceUiObservation,
  readWorkspaceUiToolFrame, workspaceReportReviewNote, workspaceReviewText, workspaceUiId, type WorkspaceUiCommand, type WorkspaceUiObservation,
} from './workspace-ui-protocol';
import { parseCopilotContext, type CopilotContext } from './workspace-ui-legacy-context';
import type { WorkspaceUiEffectAdmission, WorkspaceUiReviewAdmission, WorkspaceUiReviewVersion } from './workspace-ui-control.js';
export type { WorkspaceUiEffectAdmission, WorkspaceUiEffectClaim, WorkspaceUiReviewAdmission, WorkspaceUiReviewVersion } from './workspace-ui-control.js';

export const WORKSPACE_UI_CAPABILITY_PROTOCOL = '2';
export const WORKSPACE_UI_CAPABILITY_HEADER = 'X-ThatCampus-UI-Capabilities';
export const WORKSPACE_UI_ASSIGNMENT_WORK_HEADER = 'x-thatcampus-ui-assignment-work';
export const WORKSPACE_UI_REPAIR_REVIEW_HEADER = 'x-thatcampus-ui-repair-review';
export const WORKSPACE_UI_REPORT_REVIEW_HEADER = 'x-thatcampus-ui-report-review';
export const WORKSPACE_UI_REVIEW_REQUEST_HEADER = 'x-thatcampus-ui-review-requests';
export const WORKSPACE_UI_CAPABILITY_CATALOGUE = 'workspace-ui-definition.1';
export type WorkspaceUiProtocolVersion = '1' | typeof WORKSPACE_UI_CAPABILITY_PROTOCOL;

export type UiDefinitionRef = { id: string; revision: number; variant: string };
export type UiRuntimeIdentity = {
  definition: UiDefinitionRef;
  instance: string;
  scope: string;
  registrationEpoch: number;
};
export type UiVerifiedValue = { kind: 'calendar_day'; date: string } | { kind: 'matches_requested_value'; matches: boolean };
export type UiCapabilitySnapshot = {
  id: string;
  owner: UiRuntimeIdentity;
  revision: string;
  observedAt: string;
  readiness: 'ready' | 'loading' | 'blocked';
  values: Record<string, UiVerifiedValue>;
};
type PolicyRef = { contextId: string; revision: number; grant: string };
export type UiLegacyCompatibility = { context: Omit<CopilotContext, 'workflow_steps' | 'building_selection'>; workflowSteps: boolean; buildingSelection: boolean };
export type UiCapabilityContext = {
  version: typeof WORKSPACE_UI_CAPABILITY_PROTOCOL;
  catalogueRevision: string;
  origin: string;
  policy: PolicyRef;
  stepReceipts?: typeof WORKSPACE_UI_CAPABILITY_PROTOCOL;
  reviewRequests?: WorkspaceUiReviewVersion;
  active?: UiCapabilitySnapshot;
  legacyCompatibility?: UiLegacyCompatibility;
};
export type UiCapabilityExecutionContext = {
  threadId: string;
  runId: string;
  step: number;
  callId: string;
  action: UiDefinitionRef;
  inputHash: string;
  policy: PolicyRef;
  source: UiCapabilitySnapshot;
  signal: AbortSignal;
  assertCurrent(): void;
};
export type UiCapabilityStep = {
  version: typeof WORKSPACE_UI_CAPABILITY_PROTOCOL;
  step: number;
  action: UiDefinitionRef;
  inputHash: string;
  policy: PolicyRef;
  command: WorkspaceUiCommand;
};
export type UiCapabilitySource = { owner: UiRuntimeIdentity; observationId: string; revision: string; observedAt: string };
type ReceiptBasis = {
  version: typeof WORKSPACE_UI_CAPABILITY_PROTOCOL;
  threadId: string;
  runId: string;
  step: number;
  callId: string;
  action: UiDefinitionRef;
  inputHash: string;
  policy: PolicyRef;
  source: UiCapabilitySource;
  destination?: UiRuntimeIdentity;
};
export type UiCapabilityOutcome =
  | { status: 'verified'; execution: 'finished'; verification: 'passed'; after: UiCapabilitySnapshot }
  | { status: 'blocked_before_dispatch'; execution: 'not_started'; verification: 'inconclusive' }
  | { status: 'failed'; execution: 'finished'; verification: 'failed' }
  | { status: 'uncertain'; execution: 'started' | 'finished'; verification: 'inconclusive' }
  | { status: 'partial'; execution: 'finished'; verification: 'inconclusive'; after: UiCapabilitySnapshot }
  | { status: 'awaiting_input'; execution: 'not_started'; verification: 'inconclusive' }
  | { status: 'stopped'; execution: 'not_started' | 'started' | 'finished'; verification: 'inconclusive'; after?: UiCapabilitySnapshot };
export type UiCapabilityReceipt = ReceiptBasis & UiCapabilityOutcome;
export type UiCapabilityReceiptSubmission = {
  root_id: string;
  receipt: UiCapabilityReceipt;
  workspace?: WorkspaceUiObservation;
};

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined;
const exact = (value: RecordValue, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const key = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9._-]{0,79}$/u.test(value);
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const boundedToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,150}$/u.test(value);
function instant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

const assignmentWorkKeys = ['assignmentId','learnerId','contextKind','expectedDraftRevision','expectedAssignmentRevision','manifestHash'];
function assignmentWorkAdmission(row: RecordValue) {
  const { assignmentId, learnerId, contextKind, expectedDraftRevision, expectedAssignmentRevision, manifestHash } = row;
  if (!workspaceUiId(assignmentId) || !workspaceUiId(learnerId) || contextKind !== 'class_term' && contextKind !== 'learning_offering' ||
      expectedDraftRevision !== 0 && !positive(expectedDraftRevision) || !positive(expectedAssignmentRevision) || !hash(manifestHash)) return;
  return { assignmentId, learnerId, contextKind, expectedDraftRevision, expectedAssignmentRevision, manifestHash } as const;
}

/** The owning admission must match the negotiated step and cannot combine a review with an effect. */
export function parseUiCapabilityAdmission(value: unknown, expected: boolean | 'review_request', reviewVersion: WorkspaceUiReviewVersion = '1'):
  { admitted: true; effect?: WorkspaceUiEffectAdmission; review?: WorkspaceUiReviewAdmission } | undefined {
  const row = record(value);
  if (row?.admitted !== true) return;
  if (expected === 'review_request') {
    const review = record(row.review);
    if (!review || !exact(row, ['admitted', 'review']) || !workspaceUiId(review.actionId) || !instant(review.expiresAt)) return;
    if (review.kind === 'diary_acknowledgement') {
      if (reviewVersion === '1' || !exact(review, ['kind', 'actionId', 'itemId', 'studentId', 'sourceRevision', 'expiresAt']) ||
          !workspaceUiId(review.itemId) || !workspaceUiId(review.studentId) || !hash(review.sourceRevision)) return;
      return { admitted: true, review: { kind: review.kind, actionId: review.actionId, itemId: review.itemId,
        studentId: review.studentId, sourceRevision: review.sourceRevision, expiresAt: review.expiresAt } };
    }
    if (review.kind === 'report_release_review') {
      if (reviewVersion !== '3' && reviewVersion !== '4' && reviewVersion !== '5' || !exact(review, ['kind','actionId','batchId','expectedRevision','note','expiresAt']) ||
          !workspaceUiId(review.batchId) || !positive(review.expectedRevision) || !workspaceReportReviewNote(review.note)) return;
      return { admitted:true, review:{ kind:review.kind,actionId:review.actionId,batchId:review.batchId,
        expectedRevision:review.expectedRevision,note:review.note,expiresAt:review.expiresAt } };
    }
    if (review.kind === 'facilities_report') {
      if (reviewVersion !== '4' && reviewVersion !== '5' || !exact(review,['kind','actionId','location','problem','intakeRevision','expiresAt']) ||
          !workspaceReviewText(review.location,300) || !workspaceReviewText(review.problem,2000) || !positive(review.intakeRevision)) return;
      return { admitted:true,review:{kind:review.kind,actionId:review.actionId,location:review.location,
        problem:review.problem,intakeRevision:review.intakeRevision,expiresAt:review.expiresAt} };
    }
    if (review.kind === 'assignment_submit') {
      const assignment = assignmentWorkAdmission(review);
      if (reviewVersion !== '5' || !assignment || !positive(assignment.expectedDraftRevision) || !workspaceUiId(review.attemptId) ||
          !exact(review,['kind','actionId','attemptId','expiresAt',...assignmentWorkKeys])) return;
      return { admitted:true, review:{ kind:review.kind, actionId:review.actionId, attemptId:review.attemptId, expiresAt:review.expiresAt, ...assignment } };
    }
    if (!exact(review, ['kind', 'actionId', 'name', 'expiresAt']) ||
        review.kind !== 'campus_creation' || typeof review.name !== 'string' ||
        review.name !== review.name.trim() || review.name.length < 2 || review.name.length > 180 || /[<>\p{Cc}]/u.test(review.name)) return;
    return { admitted: true, review: { kind: review.kind, actionId: review.actionId, name: review.name, expiresAt: review.expiresAt } };
  }
  if (!expected) return exact(row, ['admitted']) ? { admitted: true } : undefined;
  const effect = record(row.effect);
  if (effect?.kind === 'assignment_draft_save') {
    const assignment = assignmentWorkAdmission(effect);
    if (reviewVersion !== '5' || !assignment || !exact(row,['admitted','effect']) ||
        !exact(effect,['kind','commandId','bodyHash',...assignmentWorkKeys]) || !workspaceUiId(effect.commandId) || !hash(effect.bodyHash)) return;
    return { admitted:true, effect:{ kind:effect.kind, commandId:effect.commandId, bodyHash:effect.bodyHash, ...assignment } };
  }
  if (!effect || !exact(row, ['admitted', 'effect']) || !exact(effect, ['kind', 'commandId', 'expectedCompleted', 'completionRevision']) ||
      effect.kind !== 'homework_completion' || !workspaceUiId(effect.commandId) || typeof effect.expectedCompleted !== 'boolean' ||
      effect.completionRevision !== null && !workspaceUiId(effect.completionRevision)) return;
  return { admitted: true, effect: { kind: effect.kind, commandId: effect.commandId,
    expectedCompleted: effect.expectedCompleted, completionRevision: effect.completionRevision } };
}
function definition(value: unknown): value is UiDefinitionRef {
  const candidate = record(value);
  return !!candidate && exact(candidate, ['id', 'revision', 'variant']) &&
    key(candidate.id) && positive(candidate.revision) && key(candidate.variant);
}
function owner(value: unknown): value is UiRuntimeIdentity {
  const candidate = record(value);
  return !!candidate && exact(candidate, ['definition', 'instance', 'scope', 'registrationEpoch']) &&
    definition(candidate.definition) && workspaceUiId(candidate.instance) && hash(candidate.scope) && positive(candidate.registrationEpoch);
}
function policy(value: unknown): value is PolicyRef {
  const candidate = record(value);
  return !!candidate && exact(candidate, ['contextId', 'revision', 'grant']) &&
    workspaceUiId(candidate.contextId) && positive(candidate.revision) && workspaceUiId(candidate.grant);
}
function origin(value: unknown) {
  if (typeof value !== 'string' || value.length > 180) return false;
  try {
    const url = new URL(value);
    return url.origin === value && (url.protocol === 'https:' ||
      url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch { return false; }
}

export function workspaceUiScopeMaterial(policy: UiCapabilityContext['policy']): string {
  return ['workspace-ui-scope.v2', policy.contextId, policy.revision.toString(), policy.grant].join('\0');
}

/** The call ID is separately correlated by AG-UI and the durable step. */
export function workspaceUiCommandInputMaterial(command: WorkspaceUiCommand): string {
  return JSON.stringify(Object.fromEntries(Object.entries(command).filter(([name]) => name !== 'id')
    .sort(([left], [right]) => left.localeCompare(right))));
}

export function validWorkspaceUiReviewVersions(value: unknown): value is WorkspaceUiReviewVersion[] {
  return Array.isArray(value) && value.length <= 5 && new Set(value).size === value.length &&
    value.every(version => version === '1' || version === '2' || version === '3' || version === '4' || version === '5');
}
export function selectWorkspaceUiReviewVersion(versions: readonly string[] | undefined): WorkspaceUiReviewVersion | undefined {
  return (['5','4','3','2','1'] as const).find(version => versions?.includes(version));
}

export function validWorkspaceUiProtocolVersions(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 8 && new Set(value).size === value.length &&
    value.every(version => typeof version === 'string' && /^[1-9]\d{0,2}$/u.test(version));
}
function projected(value: unknown): value is UiVerifiedValue {
  const candidate = record(value);
  if (!candidate) return false;
  if (candidate.kind === 'matches_requested_value') return exact(candidate, ['kind', 'matches']) && typeof candidate.matches === 'boolean';
  return candidate.kind === 'calendar_day' && exact(candidate, ['kind', 'date']) &&
    typeof candidate.date === 'string' && instant(candidate.date + 'T00:00:00.000Z');
}
export function isUiCapabilitySnapshot(value: unknown): value is UiCapabilitySnapshot {
  const candidate = record(value), values = record(candidate?.values);
  return !!candidate && !!values && exact(candidate, ['id', 'owner', 'revision', 'observedAt', 'readiness', 'values']) &&
    workspaceUiId(candidate.id) && owner(candidate.owner) && workspaceUiId(candidate.revision) && instant(candidate.observedAt) &&
    ['ready', 'loading', 'blocked'].some(state => state === candidate.readiness) && Object.keys(values).length <= 32 &&
    Object.entries(values).every(([name, entry]) => key(name) && projected(entry));
}
export function isUiCapabilitySource(value: unknown): value is UiCapabilitySource {
  const candidate = record(value);
  return !!candidate && exact(candidate, ['owner', 'observationId', 'revision', 'observedAt']) &&
    owner(candidate.owner) && workspaceUiId(candidate.observationId) && workspaceUiId(candidate.revision) && instant(candidate.observedAt);
}
function legacy(value: unknown): value is UiLegacyCompatibility {
  const candidate = record(value), context = record(candidate?.context);
  return !!candidate && !!context && exact(candidate, ['context', 'workflowSteps', 'buildingSelection']) &&
    exact(context, ['screen', 'tools', 'campus_id', 'last_result']) && !!parseCopilotContext(context) &&
    typeof candidate.workflowSteps === 'boolean' && typeof candidate.buildingSelection === 'boolean';
}
export function sameUiCapabilityOwner(left: UiRuntimeIdentity, right: UiRuntimeIdentity) {
  return left.instance === right.instance && left.scope === right.scope && left.registrationEpoch === right.registrationEpoch &&
    left.definition.id === right.definition.id && left.definition.revision === right.definition.revision && left.definition.variant === right.definition.variant;
}

/** Parse the negotiated branch independently. The caller must never fall back to v1. */
export function parseUiCapabilityContext(value: unknown): UiCapabilityContext | undefined {
  const row = record(value);
  if (!row || row.version !== WORKSPACE_UI_CAPABILITY_PROTOCOL || !exact(row, ['version', 'catalogueRevision', 'origin', 'policy', 'stepReceipts', 'reviewRequests', 'active', 'legacyCompatibility']) ||
    !boundedToken(row.catalogueRevision) || !origin(row.origin) || !policy(row.policy) ||
    row.stepReceipts !== undefined && row.stepReceipts !== WORKSPACE_UI_CAPABILITY_PROTOCOL ||
    row.reviewRequests !== undefined && (row.reviewRequests !== '1' && row.reviewRequests !== '2' && row.reviewRequests !== '3' && row.reviewRequests !== '4' && row.reviewRequests !== '5' || row.stepReceipts !== WORKSPACE_UI_CAPABILITY_PROTOCOL) ||
    row.active !== undefined && !isUiCapabilitySnapshot(row.active) || row.legacyCompatibility !== undefined && !legacy(row.legacyCompatibility)) return undefined;
  return row as UiCapabilityContext;
}

export function parseUiCapabilityStep(value: unknown, callId: string): UiCapabilityStep | undefined {
  const row = record(value);
  if (!row || !exact(row, ['version', 'step', 'action', 'inputHash', 'policy', 'command']) ||
      row.version !== WORKSPACE_UI_CAPABILITY_PROTOCOL || !positive(row.step) || row.step > MAX_WORKSPACE_UI_STEPS ||
      !definition(row.action) || !hash(row.inputHash) || !policy(row.policy)) return;
  const command = parseWorkspaceUiCommand(row.command,true);
  if (!command || command.id !== callId || row.action.id !== `workspace.${command.kind}` ||
      row.action.revision !== 1 || row.action.variant !== command.feature) return;
  return { version: row.version, step: row.step, action: row.action, inputHash: row.inputHash, policy: row.policy, command };
}

export function readWorkspaceUiCapabilityRun(value: unknown, threadId: string, runId: string):
  { type: 'running' | 'done' } | { type: 'command'; step: UiCapabilityStep } | undefined {
  const frame = readWorkspaceUiToolFrame(value, threadId, runId, WORKSPACE_UI_CAPABILITY_STEP_TOOL);
  if (!frame || frame.type !== 'call') return frame;
  const step = parseUiCapabilityStep(frame.args, frame.callId);
  return step ? { type: 'command', step } : undefined;
}

/** The server still checks correlation, current access and admission against its journal. */
export function parseUiCapabilityReceipt(value: unknown): UiCapabilityReceipt | undefined {
  const row = record(value);
  if (!row || row.version !== WORKSPACE_UI_CAPABILITY_PROTOCOL ||
    !exact(row, ['version', 'threadId', 'runId', 'step', 'callId', 'action', 'inputHash', 'policy',
      'source', 'destination', 'status', 'execution', 'verification', 'after']) ||
    !workspaceUiId(row.threadId) || !workspaceUiId(row.runId) || !workspaceUiId(row.callId) ||
    !positive(row.step) || row.step > MAX_WORKSPACE_UI_STEPS || !definition(row.action) || !hash(row.inputHash) || !policy(row.policy) || !isUiCapabilitySource(row.source) ||
    row.destination !== undefined && (!owner(row.destination) || row.destination.scope !== row.source.owner.scope)) return undefined;

  if (row.after !== undefined && (!isUiCapabilitySnapshot(row.after) || row.after.id === row.source.observationId ||
    row.after.revision === row.source.revision || row.after.observedAt < row.source.observedAt || !sameUiCapabilityOwner(row.after.owner, row.destination ?? row.source.owner))) return undefined;

  switch (row.status) {
    case 'verified':
      if (row.execution !== 'finished' || row.verification !== 'passed' || !row.after || row.after.readiness !== 'ready') return undefined;
      break;
    case 'blocked_before_dispatch':
    case 'awaiting_input':
      if (row.execution !== 'not_started' || row.verification !== 'inconclusive' || row.after || row.destination) return undefined;
      break;
    case 'failed':
      if (row.execution !== 'finished' || row.verification !== 'failed' || row.after) return undefined;
      break;
    case 'uncertain':
      if (row.execution !== 'started' && row.execution !== 'finished' || row.verification !== 'inconclusive' || row.after) return undefined;
      break;
    case 'partial':
      if (row.execution !== 'finished' || row.verification !== 'inconclusive' || !row.after || row.after.readiness === 'ready') return undefined;
      break;
    case 'stopped':
      if (!['not_started', 'started', 'finished'].some(state => state === row.execution) || row.verification !== 'inconclusive' ||
        row.execution === 'not_started' && (row.after || row.destination)) return undefined;
      break;
    default: return undefined;
  }
  return row as UiCapabilityReceipt;
}

export function parseUiCapabilityReceiptSubmission(value: unknown): UiCapabilityReceiptSubmission | undefined {
  const row = record(value);
  if (!row || !exact(row, ['root_id', 'receipt', 'workspace']) || !workspaceUiId(row.root_id)) return;
  const receipt = parseUiCapabilityReceipt(row.receipt);
  if (!receipt) return;
  const workspace = parseWorkspaceUiObservation(row.workspace);
  const after = 'after' in receipt ? receipt.after : undefined;
  if (!workspace) {
    if (row.workspace !== undefined || receipt.status === 'verified' || receipt.status === 'partial') return;
    return { root_id: row.root_id, receipt };
  }
  if (!after || workspace.revision !== after.revision || workspace.feature !== receipt.action.variant ||
      workspace.controls.some(control => control.kind === 'text' && (control.value !== undefined || control.choices !== undefined))) return;
  const day = after.values.date;
  if (day && (day.kind !== 'calendar_day' || workspace.controls.find(control => control.id === 'date' && control.kind === 'date')?.value !== day.date)) return;
  return { root_id: row.root_id, receipt, workspace };
}
