import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export const facilities: WorkspaceUiFeatureDefinition = {
  feature_id: 'facilities.repairs',
  label: 'Repairs & maintenance',
  description: 'Browse allowed repairs or prepare a repair report. An exact text-only report can be reviewed and sent by the user.',
  href: '/areas/facilities',
  definition: { id: 'facilities-repairs', revision: 1, variant: 'repairs-and-unsent-report', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [],
  actions: ['open', 'inspect', 'act'],
  controls: [
    { control_id: 'repair-status', label: 'Repair status', kind: 'select', action: 'set', definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } },
    { control_id: 'repair-view', label: 'Repairs in scope', kind: 'select', action: 'set', definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } },
    { control_id: 'start-repair-report', label: 'Report a repair problem', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'repair-items', label: 'Repair list', kind: 'table', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'repair-item', label: 'Repair', kind: 'row', action: 'press', numbered_max: 25, definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'repair-item-detail', label: 'Repair details', kind: 'dialog', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'repair-report-draft', label: 'Repair report draft', kind: 'dialog', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'repair-location', label: 'Repair location', kind: 'text', action: 'set', definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' } },
    { control_id: 'repair-problem', label: 'Repair description', kind: 'text', action: 'set', definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' } },
    { control_id: 'review-repair-report', label: 'Review repair report', kind: 'button', action: 'press', definition: { effect: 'review_request', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary', capability: 'report_repair' } },
  ],
  owning_read: { capability: 'workspace_facilities_repairs', scope: 'operational' },
};
