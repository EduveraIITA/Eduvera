import { ForbiddenException } from '@nestjs/common';
import type { AssistantBehaviorMode } from '../../../packages/contracts/src/assistant-execution-policy-contract.js';
import type { Capability } from './catalogue.js';

export type AssistantOperation = 'observe' | 'unverified_observation' | 'workspace_control' | 'workspace_effect' | 'prepare_effect'
  | 'dispatch_effect' | 'manage_memory' | 'handoff' | 'reconcile';
export class AssistantModeRestricted extends ForbiddenException {}

export function assistantOperationAllowed(mode: AssistantBehaviorMode, operation: AssistantOperation): boolean {
  switch (operation) {
    case 'observe':
    case 'handoff':
    case 'reconcile':
      return true;
    case 'workspace_control':
    case 'workspace_effect':
      return mode === 'interactive';
    case 'unverified_observation':
    case 'prepare_effect':
    case 'dispatch_effect':
    case 'manage_memory':
      return mode === 'chat';
  }
}

export function requireAssistantOperation(mode: AssistantBehaviorMode, operation: AssistantOperation) {
  if (assistantOperationAllowed(mode, operation)) return;
  if (mode === 'read_only') throw new AssistantModeRestricted('This operation is unavailable in Read-only mode.');
  if (mode === 'interactive') throw new AssistantModeRestricted('This operation requires an available visible app control in Interactive mode.');
  throw new AssistantModeRestricted('Workspace control requires an active Interactive session.');
}

export function capabilityOperation(capability: Pick<Capability, 'kind' | 'contract' | 'observationSafety'>): AssistantOperation {
  switch (capability.contract.effect) {
    case 'restricted':
      return 'handoff';
    case 'observe':
      return capability.kind === 'read' && capability.observationSafety === 'verified_read'
        ? 'observe' : 'unverified_observation';
    default:
      return 'prepare_effect';
  }
}
