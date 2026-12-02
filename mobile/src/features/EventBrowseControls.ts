import { sameCampusHref } from '../lib/back-policy';
import type { NativeEvent } from '../lib/event-policy';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import { useWorkspaceUiSurface, type WorkspaceUiControl } from '../ui/WorkspaceUiProvider';

type BrowseState = 'ready' | 'loading' | 'blocked';
type Navigate = (href: string) => boolean;
type QueryChanges = Record<string, string>;

export function eventBrowseInstant(value: string): boolean {
  return /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function reached(href: string, controlId: 'event-list' | 'event-detail') {
  return (next: { href: string; controls: readonly { id: string }[] }) =>
    sameCampusHref(next.href, href) && next.controls.some(control => control.id === controlId);
}

function eventState(status: NativeEvent['status']) {
  return status[0]!.toUpperCase() + status.slice(1);
}

type EventDateRange = {
  expanded: boolean;
  editable: boolean;
  hasDraft: boolean;
  valid: boolean;
  applied: boolean;
  from: string | null;
  until: string | null;
  toggle(): void;
  edit(field: 'from' | 'until', value: string): void;
  apply(navigate: Navigate): boolean;
  clear(navigate: Navigate): boolean;
  reset(): void;
};

type EventListControls = {
  feature?: string;
  href: string;
  state: BrowseState;
  enabled: boolean;
  status: string;
  statusChoices: readonly { value: string; label: string }[];
  cursor: string | null;
  nextCursor: string | null;
  items: readonly NativeEvent[];
  dates: EventDateRange;
  toList(changes: QueryChanges): string;
  toEvent(id: string): string;
  selectStatus(value: string, navigate: Navigate): boolean;
  openEvent(id: string, navigate: Navigate): boolean;
};

export function useEventListBrowse({
  feature, href, state, enabled, status, statusChoices, cursor, nextCursor, items, dates,
  toList, toEvent, selectStatus, openEvent,
}: EventListControls) {
  const changes = JSON.stringify([dates.from, dates.until, dates.hasDraft, dates.editable, nextCursor,
    items.map(item => [item.id, item.revision, item.status])]);
  const controls: WorkspaceUiControl[] = [];
  if (feature && state === 'ready') {
    const browse = enabled && !dates.hasDraft;
    const dateControl = (field: 'from' | 'until', label: string) => workspaceUiInput({
      id: 'event-' + field, label, kind: 'text', value: dates[field] ?? '',
      enabled: dates.editable, sourceKey: changes,
      onChange: (value, action) => {
        if (!eventBrowseInstant(value)) return false;
        action.assertCurrent();
        dates.edit(field, value);
        return true;
      },
    });
    const page = (id: string, label: string, target: string) => {
      const destination = toList({ cursor: target });
      return workspaceUiPress({
        id, label, enabled: browse, sourceKey: changes,
        onPress: ({ navigate }) => navigate(destination), verify: reached(destination, 'event-list'),
      });
    };
    controls.push(
      workspaceUiInput({
        id: 'event-status', label: 'Event status', kind: 'select', value: status, choices: [...statusChoices], enabled: browse, sourceKey: changes,
        onChange: (value, { navigate }) => selectStatus(value, navigate),
        verify: (next, value) => typeof value === 'string' && reached(toList({ status: value === 'all' ? '' : value, cursor: '' }), 'event-list')(next),
      }),
      workspaceUiPress({
        id: 'event-date-range', label: 'Date range', enabled: dates.editable, sourceKey: changes,
        onPress: action => { action.assertCurrent(); dates.toggle(); return true; },
        verify: next => next.controls.some(control => control.id === 'event-from') !== dates.expanded,
      }),
    );
    if (dates.expanded) {
      controls.push(
        dateControl('from', 'From (ISO UTC date and time)'),
        dateControl('until', 'Until (ISO UTC date and time)'),
        workspaceUiPress({
          id: 'apply-event-dates', label: 'Apply date range', enabled: dates.editable && dates.hasDraft && dates.valid, sourceKey: changes,
          onPress: ({ navigate }) => dates.apply(navigate),
          verify: reached(toList({ from: dates.from ?? '', to: dates.until ?? '', cursor: '' }), 'event-list'),
        }),
        dates.applied ? workspaceUiPress({
          id: 'clear-event-dates', label: 'Clear date range', enabled: dates.editable, sourceKey: changes,
          onPress: ({ navigate }) => dates.clear(navigate),
          verify: reached(toList({ from: '', to: '', cursor: '' }), 'event-list'),
        }) : workspaceUiPress({
          id: 'reset-event-date-draft', label: 'Clear date range', enabled: dates.editable && dates.hasDraft, sourceKey: changes,
          onPress: action => { action.assertCurrent(); dates.reset(); return true; },
          verify: next => next.controls.some(control => control.id === 'reset-event-date-draft' && !control.enabled),
        }),
      );
    }
    if (cursor) controls.push(page('first-events', 'First events', ''));
    if (nextCursor) controls.push(page('more-events', 'More events', nextCursor));
    controls.push(
      ...items.map((item, index) => workspaceUiPress({
        id: 'event-row-' + (index + 1), label: 'Event ' + (index + 1), kind: 'row',
        summary: eventState(item.status), enabled: browse, sourceKey: changes,
        onPress: ({ navigate }) => openEvent(item.id, navigate),
        verify: reached(toEvent(item.id), 'event-detail'),
      })),
      workspaceUiSummary({
        id: 'event-list', label: 'Events', kind: 'table',
        summary: `${items.length} ${items.length === 1 ? 'event' : 'events'} on this page.${nextCursor ? ' More events are available.' : ''}`,
      }),
    );
  }
  useWorkspaceUiSurface(feature ? { feature, href, title: 'Events & activities', state, controls } : undefined);
}

export function useEventDetailBrowse({ feature, href, event, state, backHref, canReturn }: {
  feature?: string; href: string; event?: NativeEvent; state: BrowseState; backHref: string; canReturn: boolean;
}) {
  useWorkspaceUiSurface(feature ? {
    feature, href, title: 'Event detail', state,
    controls: state === 'ready' && event ? [
      workspaceUiSummary({ id: 'event-detail', label: 'Event detail', kind: 'dialog',
        summary: `${eventState(event.status)}. ${event.sessions.length} ${event.sessions.length === 1 ? 'session' : 'sessions'}.` }),
      workspaceUiPress({ id: 'back-to-events', label: 'Back to events', enabled: canReturn, sourceKey: JSON.stringify([event.id, event.revision, event.status]),
        onPress: ({ navigate }) => navigate(backHref), verify: reached(backHref, 'event-list') }),
    ] : [],
  } : undefined);
}
