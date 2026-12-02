import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export function relationshipDiary(featureId: string, href: string, label: string, variant: 'self' | 'dependent'): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId,
    label,
    description: 'Browse authorized homework and diary updates by date, and open a visible item to report or undo homework completion.',
    href,
    definition: { id: 'diary-relationship', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    navigation: 'managed',
    context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }, { key: 'date', kind: 'date', required: false }],
    actions: ['open', 'inspect', 'act'],
    controls: [
      { control_id: 'date', label: 'Learning date', kind: 'date', action: 'set', definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } },
      { control_id: 'diary-filter', label: 'Diary filter', kind: 'select', action: 'set', definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'safe_summary' } },
      { control_id: 'previous-diary-page', label: 'Previous diary page', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
      { control_id: 'next-diary-page', label: 'Next diary page', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
      { control_id: 'diary-item', label: 'Published diary item', kind: 'row', action: 'press', numbered_max: 15, definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
      { control_id: 'diary-detail', label: 'Diary item', kind: 'dialog', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
      { control_id: 'back-to-diary', label: 'Diary & practice', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
      { control_id: 'review-acknowledge-diary', label: 'Review acknowledgement', kind: 'button', action: 'press',
        definition: { effect: 'review_request', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary', capability: 'acknowledge_diary' } },
      { control_id: 'complete-homework', label: 'Report completed', kind: 'button', action: 'press',
        definition: { effect: 'monitored_effect', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary', capability: 'complete_homework' } },
      { control_id: 'reopen-homework', label: 'Undo reported completion', kind: 'button', action: 'press',
        definition: { effect: 'monitored_effect', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary', capability: 'reopen_homework' } },
    ],
    owning_read: { capability: 'workspace_family_diary', scope: 'assigned' },
  };
}
