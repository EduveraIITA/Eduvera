import type { WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export const attendanceRegisterSurface = '/areas/attendance/registers';

export const attendance: WorkspaceUiFeatureDefinition = {
  feature_id: 'attendance.registers',
  label: 'Attendance registers',
  description: 'Browse available attendance registers and choose a date without opening new registers.',
  href: `${attendanceRegisterSurface}?projection_only=1`,
  definition: { id: 'attendance-registers', revision: 1, variant: 'date-and-queue', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  navigation: 'managed',
  context: [{ key: 'projection_only', kind: 'bound', required: true }, { key: 'date', kind: 'date', required: false }],
  actions: ['open', 'inspect', 'act'],
  controls: [
    { control_id: 'date', label: 'Register date', kind: 'date', action: 'set', definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } },
    { control_id: 'previous-day', label: 'Previous day', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'next-day', label: 'Next day', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'today', label: 'Today', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'previous-page', label: 'Previous page', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'next-page', label: 'Next page', kind: 'button', action: 'press', definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
    { control_id: 'registers', label: 'Register queue', kind: 'table', action: null, definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
  ],
  owning_read: { capability: 'workspace_attendance_registers', scope: 'assigned' },
};
