import { z } from 'zod';
import type { WorkspaceUiControl, WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';
import { resourceLoanList } from '../../resource-loans/resource-loans.contracts.js';
import type { WorkspaceSetupLink } from '../workspace.contracts.js';

type ResourceBrowseVariant = 'manage' | 'self';

const loanStates = ['all', 'outstanding', 'overdue', 'returned', 'questions'] as const;

const navigation = { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } as const;
const choice = { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } as const;
function observation(control_id: string, label: string, kind: 'table' | 'dialog'): WorkspaceUiControl {
  return { control_id, label, kind, action: null,
    definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } };
}

export function resourceBrowse(featureId: string, href: string, label: string, variant: ResourceBrowseVariant): WorkspaceUiFeatureDefinition {
  const manager = variant === 'manage';
  return {
    feature_id: featureId, href, label,
    description: manager ? 'Browse authorized resource loans, exact items and their current availability.'
      : 'Browse your own borrowing, due dates and exact loan status.',
    definition: { id: 'resource-browse', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    owner_route: {
      version: 1,
      selectors: [
        ...(manager ? [{ key: 'view', format: 'choice' as const, choices: ['loans', 'items'] }] : []),
        { key: 'state', format: 'choice', choices: loanStates },
        { key: 'page', format: 'page' },
        { key: 'loan_id', format: 'uuid' },
        ...(manager ? [{ key: 'holding_id', format: 'uuid' as const }] : []),
      ],
      ...(manager ? { exclusive: [['loan_id', 'holding_id']] } : {}),
    },
    navigation: 'managed',
    context: manager ? [] : [{ key: 'view', kind: 'bound', required: true }],
    actions: ['open', 'inspect', 'act'],
    controls: [
      ...(manager ? [{ control_id: 'resource-view', label: 'Resources views', kind: 'select' as const, action: 'set' as const, definition: choice }] : []),
      { control_id: 'resource-status', label: 'Loan status', kind: 'select', action: 'set', definition: choice },
      { control_id: 'previous-resources-page', label: 'Previous', kind: 'button', action: 'press', definition: navigation },
      { control_id: 'next-resources-page', label: 'Next', kind: 'button', action: 'press', definition: navigation },
      { control_id: 'resource-loan-row', label: 'Visible loan', kind: 'row', action: 'press', numbered_max: 10, definition: navigation },
      ...(manager ? [
        { control_id: 'resource-item-row', label: 'Visible item', kind: 'row' as const, action: 'press' as const, numbered_max: 10, definition: navigation },
        { control_id: 'resource-item-loan', label: 'View active loan', kind: 'button' as const, action: 'press' as const, definition: navigation },
        observation('resource-item-detail', 'Item detail', 'dialog'),
      ] : []),
      observation('resource-list', 'Resources', 'table'),
      observation('resource-loan-detail', 'Borrowing record', 'dialog'),
      { control_id: 'back-to-resources', label: 'Back to resources', kind: 'button', action: 'press', definition: navigation },
    ],
    owning_read: { capability: 'workspace_resources', scope: 'assigned' },
  };
}

export function contributedResourceBrowse(featureId: string, surface: WorkspaceSetupLink) {
  if (surface.key === 'loans' && surface.href === '/areas/resources' &&
      surface.capabilities?.includes('resources.manage') && surface.scopes?.some(scope => scope.kind === 'institution')) {
    return resourceBrowse(featureId, surface.href, surface.label, 'manage');
  }
  if (surface.key === 'mine' && surface.href === '/areas/resources?view=mine' &&
      surface.capabilities?.includes('resources.view') && surface.scopes?.some(scope => scope.kind === 'self')) {
    return resourceBrowse(featureId, surface.href, surface.label, 'self');
  }
}

export function workspaceResourceReadInput(params: URLSearchParams): Record<string, string | number> | undefined {
  const allowed = ['view', 'state', 'page', 'loan_id', 'holding_id'];
  if ([...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) return;
  const read = resourceLoanList.safeParse({
    view: params.get('view') ?? undefined, state: params.get('state') ?? undefined, page: params.get('page') ?? undefined,
  });
  if (!read.success) return;
  const { view, state, page } = read.data;
  const id = params.get('loan_id'), holdingId = params.get('holding_id');
  if (holdingId !== null) return view === 'items' && id === null && z.uuid().safeParse(holdingId).success ? { holding_id: holdingId } : undefined;
  if (id !== null) return z.uuid().safeParse(id).success ? view === 'mine' ? { id, view } : { id } : undefined;
  return { view, state, page };
}
