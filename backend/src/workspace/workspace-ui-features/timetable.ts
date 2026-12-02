import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export const timetable: WorkspaceUiFeatureDefinition = {
  feature_id: 'timetable.schedule',
  label: 'My timetable',
  description: 'Browse assigned sessions and duties for a date, and inspect a scheduled item.',
  href: '/areas/timetable/schedule',
  definition: { id: 'timetable-assigned', revision: 1, variant: 'schedule', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [{ key: 'date', kind: 'date', required: false }],
  actions: ['open', 'inspect', 'act'],
  controls: [
    { control_id: 'date', label: 'Timetable date', kind: 'date', action: 'set', definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } },
    { control_id: 'previous-day', label: 'Previous day', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'next-day', label: 'Next day', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'today', label: 'Today', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'previous-activities', label: 'Previous activities', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'next-activities', label: 'Next activities', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'schedule-items', label: 'Schedule items', kind: 'table', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'schedule-item', label: 'Scheduled item', kind: 'row', action: 'press', numbered_max: 25, definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'schedule-item-detail', label: 'Scheduled item detail', kind: 'dialog', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  ],
  owning_read: { capability: 'scheduled_activities', scope: 'assigned' },
};


const dateControls = timetable.controls.filter(control => ['date', 'previous-day', 'next-day', 'today'].includes(control.control_id));

export const teachingTimetable: WorkspaceUiFeatureDefinition = {
  ...timetable,
  feature_id: 'timetable.teaching',
  label: 'Teaching schedule',
  description: 'Choose a date and inspect your assigned academic teaching day.',
  href: '/areas/timetable/schedule?source=academic',
  definition: { id: 'timetable-teaching', revision: 1, variant: 'teaching-day', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  context: [{ key: 'source', kind: 'bound', required: true }, { key: 'date', kind: 'date', required: false }],
  controls: dateControls,
  owning_read: { capability: 'teacher_day_plan', scope: 'assigned' },
};

export function relationshipTimetable(featureId: string, href: string, label: string, variant: 'self' | 'dependent'): WorkspaceUiFeatureDefinition {
  return {
    ...timetable,
    feature_id: featureId,
    label,
    description: 'Choose a date on the published timetable for this authorized schedule.',
    href,
    definition: { id: 'timetable-relationship', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }, { key: 'date', kind: 'date', required: false }],
    controls: dateControls,
    owning_read: { capability: 'my_timetable', scope: 'assigned' },
  };
}
