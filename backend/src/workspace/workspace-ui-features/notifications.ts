import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export const notifications: WorkspaceUiFeatureDefinition = {
  feature_id: 'account.notifications',
  label: 'Notifications',
  description: 'Open your campus updates, check unread counts or fetch the next page of earlier updates.',
  href: '/more/notifications',
  definition: { id: 'campus-notifications', revision: 1, variant: 'timeline', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [],
  actions: ['open', 'inspect', 'act'],
  controls: [
    { control_id: 'notification-list', label: 'Campus updates', kind: 'table', action: null,
      definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'earlier-updates', label: 'Earlier updates', kind: 'button', action: 'press',
      definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  ],
  owning_read: { capability: 'notifications', scope: 'account' },
};
