import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export const staffAssignmentsSurface = '/areas/responsibilities/mine';
export const staffLeaveReviewSurface = '/areas/responsibilities/leave';
export const staffAssignmentsProjectionHref = `${staffAssignmentsSurface}?projection_only=1`;
export const staffLeaveReviewProjectionHref = `${staffLeaveReviewSurface}?projection_only=1&view=review`;

const pageControls: WorkspaceUiFeatureDefinition['controls'] = [
  { control_id: 'previous-page', label: 'Previous page', kind: 'button', action: 'press',
    definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  { control_id: 'next-page', label: 'Next page', kind: 'button', action: 'press',
    definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
];

export const staffAssignments: WorkspaceUiFeatureDefinition = {
  feature_id: 'responsibilities.mine',
  label: 'My responsibilities',
  description: 'Browse your own staff work assignments and offers. Inspect visible counts and change pages.',
  href: staffAssignmentsProjectionHref,
  definition: { id: 'staff-assignments', revision: 1, variant: 'personal-work', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [{ key: 'projection_only', kind: 'bound', required: true }],
  actions: ['open', 'inspect', 'act'],
  controls: [
    ...pageControls,
    { control_id: 'assignments', label: 'Work assignments', kind: 'table', action: null,
      definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'assigned-access', label: 'Assigned access and scope', kind: 'table', action: null,
      definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  ],
  owning_read: { capability: 'workspace_staff_assignments', scope: 'assigned' },
};

export const staffLeaveReview: WorkspaceUiFeatureDefinition = {
  feature_id: 'responsibilities.leave',
  label: 'Staff leave review',
  description: 'Browse pending or past requests in the leave review queue for your current responsibilities.',
  href: staffLeaveReviewProjectionHref,
  definition: { id: 'staff-leave-review', revision: 1, variant: 'review-queue', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [{ key: 'projection_only', kind: 'bound', required: true }, { key: 'view', kind: 'bound', required: true }],
  actions: ['open', 'inspect', 'act'],
  controls: [
    { control_id: 'leave-view', label: 'Staff leave review views', kind: 'select', action: 'set',
      definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } },
    ...pageControls,
    { control_id: 'requests', label: 'Staff leave requests', kind: 'table', action: null,
      definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  ],
  owning_read: { capability: 'workspace_staff_leave_review', scope: 'operational' },
};
