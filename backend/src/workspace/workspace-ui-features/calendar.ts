import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export type CalendarVariant = 'assigned' | 'manage' | 'availability' | 'self' | 'dependent';

const controls: WorkspaceUiFeatureDefinition['controls'] = [
  { control_id: 'date', label: 'Choose calendar date', kind: 'date', action: 'set',
    definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } },
  ...[
    { control_id: 'previous-month', label: 'Previous month' },
    { control_id: 'next-month', label: 'Next month' },
    { control_id: 'today', label: 'Today' },
    { control_id: 'previous-page', label: 'Previous page' },
    { control_id: 'next-page', label: 'Next page' },
  ].map(({ control_id, label }) => ({ control_id, label, kind: 'button' as const, action: 'press' as const,
    definition: { effect: 'navigation' as const, input: 'workspace-ui.no-input.v1' as const, exposure: 'safe_summary' as const } })),
  { control_id: 'view', label: 'Calendar view', kind: 'select', action: 'set',
    definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } },
  { control_id: 'important-dates', label: 'Important dates', kind: 'table', action: null,
    definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
];

export function calendarBrowse(featureId: string, href: string, label: string, variant: CalendarVariant): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId, href, label,
    description: 'Browse important dates in the selected campus or learner Calendar. Select a date, month, view, or page.',
    definition: { id: 'calendar-browse', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    navigation: 'managed', context: [
      ...[...new URLSearchParams(href.split('?')[1]).keys()].map(key => ({ key, kind: 'bound' as const, required: true as const })),
      { key: 'date', kind: 'date', required: false },
    ], actions: ['open', 'inspect', 'act'], controls,
    owning_read: { capability: 'published_campus_dates', scope: 'operational' },
  };
}
