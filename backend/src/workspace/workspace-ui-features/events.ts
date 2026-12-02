import { z } from 'zod';
import type { WorkspaceSetupLink } from '../workspace.contracts.js';
import type { WorkspaceUiControl, WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

export type EventBrowseVariant = 'manage' | 'assigned' | 'self' | 'dependent';

const press = (control_id: string, label: string, effect: 'local_edit' | 'navigation'): WorkspaceUiControl => ({
  control_id, label, kind: 'button', action: 'press',
  definition: { effect, input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const time = (control_id: string, label: string): WorkspaceUiControl => ({
  control_id, label, kind: 'text', action: 'set',
  definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' },
});
const observe = (control_id: string, label: string, kind: 'table' | 'dialog'): WorkspaceUiControl => ({
  control_id, label, kind, action: null,
  definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});

export function eventBrowse(featureId: string, href: string, label: string, variant: EventBrowseVariant): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId, href, label,
    description: 'Browse authorized campus events and activities. Filter by status or date range, page through results, and open the exact visible event.',
    definition: { id: 'event-browse', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    owner_route: { version: 1, selectors: [
      { key: 'status', format: 'choice', choices: variant === 'self' || variant === 'dependent'
        ? ['published','completed','cancelled'] : ['draft','published','completed','cancelled'] },
      { key: 'cursor', format: 'uuid' }, { key: 'event_id', format: 'uuid' },
      { key: 'from', format: 'instant' }, { key: 'to', format: 'instant' },
    ] },
    navigation: 'managed',
    context: variant === 'manage' || variant === 'assigned' ? [] :
      [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }],
    actions: ['open', 'inspect', 'act'],
    controls: [
      { control_id: 'event-status', label: 'Event status', kind: 'select', action: 'set',
        definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } },
      press('event-date-range', 'Date range', 'local_edit'),
      time('event-from', 'From (ISO UTC date and time)'),
      time('event-until', 'Until (ISO UTC date and time)'),
      press('apply-event-dates', 'Apply date range', 'navigation'),
      press('clear-event-dates', 'Clear date range', 'navigation'),
      press('reset-event-date-draft', 'Clear date range', 'local_edit'),
      press('first-events', 'First events', 'navigation'),
      press('more-events', 'More events', 'navigation'),
      { control_id: 'event-row', label: 'Visible event', kind: 'row', action: 'press', numbered_max: 10,
        definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } },
      observe('event-list', 'Events', 'table'),
      observe('event-detail', 'Event detail', 'dialog'),
      press('back-to-events', 'Back to events', 'navigation'),
    ],
    owning_read: { capability: 'workspace_events', scope: 'assigned' },
  };
}

export function contributedEventBrowse(featureId: string, surface: WorkspaceSetupLink) {
  const key = surface.key;
  if ((key === 'manage' || key === 'assigned') && surface.href === `/areas/events/${key}` &&
      surface.capabilities?.some(value => value.startsWith('events.')) && surface.scopes?.length) {
    return eventBrowse(featureId, surface.href, surface.label, key);
  }
  const match = /^calendar:(self|dependent):([a-f0-9-]+)$/iu.exec(key);
  if (!match || !z.uuid().safeParse(match[2]).success) return;
  const scope = match[1] === 'self' ? 'self' : 'dependent';
  if (surface.href === `/areas/events/calendar?${new URLSearchParams({ scope, student_id: match[2]! }).toString()}` &&
      surface.scopes?.some(value => value.kind === scope && value.id === match[2])) {
    return eventBrowse(featureId, surface.href, surface.label, scope);
  }
}

export function workspaceEventReadInput(params: URLSearchParams): Record<string, string> | undefined {
  const id = params.get('event_id');
  const from = params.get('from'), to = params.get('to');
  if (from && to && from > to) return;
  if (id) return { id };
  return Object.fromEntries([...params].filter(([key]) => ['status','cursor','from','to'].includes(key)));
}
