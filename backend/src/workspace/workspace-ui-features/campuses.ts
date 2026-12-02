import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export const campuses: WorkspaceUiFeatureDefinition = {
  feature_id: 'account.campuses',
  label: 'Your campuses',
  description: 'Open your campus workspace list or prepare the campus creation form for your review.',
  href: '/more/account/campuses',
  definition: { id: 'campus-workspaces', revision: 1, variant: 'workspace-and-unsent-campus', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [],
  actions: ['open', 'inspect', 'act'],
  controls: [
    { control_id: 'start-campus-form', label: 'Create a campus', kind: 'button', action: 'press', definition: { effect: 'local_edit', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'campus-name', label: 'Campus name', kind: 'text', action: 'set', definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' } },
    { control_id: 'review-create-campus', label: 'Review campus creation', kind: 'button', action: 'press', definition: { effect: 'review_request', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary', capability: 'create_campus_workspace' } },
    { control_id: 'campus-create-form', label: 'New campus form', kind: 'dialog', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  ],
  owning_read: { capability: 'campus_workspace_capacity', scope: 'account' },
};
