import type { AssistantPolicyReference } from '../../../packages/contracts/src/assistant-execution-policy';
import { parseUiCapabilityContext, WORKSPACE_UI_CAPABILITY_CATALOGUE, WORKSPACE_UI_CAPABILITY_HEADER,
  WORKSPACE_UI_CAPABILITY_PROTOCOL, workspaceUiScopeMaterial, type UiCapabilityContext, type UiCapabilitySnapshot } from '../../../packages/contracts/src/workspace-ui-v2';
import type { CopilotContext } from '../../../packages/contracts/src/workspace-ui-legacy-context';

export function selectWorkspaceUiProtocol(versions: readonly string[] | undefined) {
  if (versions?.includes(WORKSPACE_UI_CAPABILITY_PROTOCOL)) return WORKSPACE_UI_CAPABILITY_PROTOCOL;
  return versions?.includes('1') ? '1' : undefined;
}

export function uiCapabilityPolicyMatches(context: UiCapabilityContext, policy: AssistantPolicyReference): boolean {
  return context.catalogueRevision === WORKSPACE_UI_CAPABILITY_CATALOGUE && context.policy.contextId === policy.context_id &&
    context.policy.revision === policy.revision && context.policy.grant === policy.grant_id;
}

export const workspaceUiCapabilityHeaders = { [WORKSPACE_UI_CAPABILITY_HEADER]: WORKSPACE_UI_CAPABILITY_PROTOCOL } as const;

type Negotiation = {
  threadId: string;
  origin: string;
  policy: AssistantPolicyReference;
  stepReceipts?: UiCapabilityContext['stepReceipts'];
  reviewRequests?: UiCapabilityContext['reviewRequests'];
  load(path: string): Promise<unknown>;
  assertEligible(): void;
  hash(value: string): Promise<string>;
  active(scope: string): UiCapabilitySnapshot | undefined;
  legacy?: CopilotContext;
};

/** Discovery needs independent acknowledgement from this authenticated deployment. */
export async function negotiateWorkspaceUiV2(input: Negotiation): Promise<UiCapabilityContext> {
  input.assertEligible();
  const path = `/api/v1/agent/threads/${encodeURIComponent(input.threadId)}/ui-capabilities?origin=${encodeURIComponent(input.origin)}` +
    (input.stepReceipts ? `&step_receipts=${input.stepReceipts}` : '') +
    (input.reviewRequests ? `&review_requests=${input.reviewRequests}` : '');
  const reply = parseUiCapabilityContext(await input.load(path));
  input.assertEligible();
  if (!reply || reply.active || reply.legacyCompatibility || reply.stepReceipts !== input.stepReceipts || reply.reviewRequests !== input.reviewRequests ||
    reply.origin !== input.origin || !uiCapabilityPolicyMatches(reply, input.policy)) {
    throw new Error('This server did not confirm the current app-control capability version.');
  }
  const scope = await input.hash(workspaceUiScopeMaterial(reply.policy));
  input.assertEligible();
  const active = input.active(scope);
  const { workflow_steps, building_selection, ...legacyContext } = input.legacy ?? {};
  const context = parseUiCapabilityContext({ ...reply, ...(active ? { active } : {}),
    ...(input.legacy ? { legacyCompatibility: { context: legacyContext, workflowSteps: !!workflow_steps, buildingSelection: !!building_selection } } : {}),
  });
  if (!context || active && active.owner.scope !== scope) throw new Error('Current visible app-control context could not be verified.');
  return context;
}

export function extractLegacyWorkspaceContext(context: UiCapabilityContext): CopilotContext | undefined {
  const legacy = context.legacyCompatibility;
  if (!legacy) return;
  return { ...legacy.context, ...(legacy.workflowSteps ? { workflow_steps: true } : {}),
    ...(legacy.buildingSelection ? { building_selection: true } : {}) };
}

export function sameWorkspaceCapabilityState(previous: UiCapabilitySnapshot, current: UiCapabilitySnapshot | undefined): boolean {
  return !!current && previous.readiness === current.readiness && previous.owner.instance === current.owner.instance &&
    previous.owner.registrationEpoch === current.owner.registrationEpoch && previous.owner.scope === current.owner.scope &&
    previous.owner.definition.id === current.owner.definition.id && previous.owner.definition.variant === current.owner.definition.variant &&
    previous.owner.definition.revision === current.owner.definition.revision && JSON.stringify(previous.values) === JSON.stringify(current.values);
}
