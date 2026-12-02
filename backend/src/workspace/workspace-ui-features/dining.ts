import { z } from 'zod';
import type { WorkspaceUiObservation } from '../../../../packages/contracts/src/workspace-ui-control.js';
import type { WorkspaceUiControl, WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';
import type { WorkspaceSetupLink } from '../workspace.contracts.js';

const press = (control_id: string, label: string, numbered_max?: number): WorkspaceUiControl => ({
  control_id, label, kind: numbered_max ? 'row' : 'button', action: 'press',
  ...(numbered_max ? { numbered_max } : {}),
  definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const observe = (control_id: string, label: string, kind: 'table' | 'dialog'): WorkspaceUiControl => ({
  control_id, label, kind, action: null,
  definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});

export function contributedDiningBrowse(featureId: string, surface: WorkspaceSetupLink): WorkspaceUiFeatureDefinition | undefined {
  if (surface.key !== 'services' || surface.href !== '/areas/dining' ||
    !surface.capabilities?.some(value => value === 'dining.view' || value === 'dining.manage') ||
    !surface.scopes?.some(value => value.kind === 'self')) return;

  return {
    feature_id: featureId, href: surface.href, label: surface.label,
    description: 'Browse dated dining menus and serving hours, the service list, and exact menu or service details visible in Dining. Editors and operational commands require manual control.',
    definition: { id: 'dining-browse', revision: 1, variant: 'workspace', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    owner_route: { version: 1, selectors: [
      { key: 'view', format: 'choice', choices: ['today', 'services'] },
      { key: 'date', format: 'period' }, { key: 'page', format: 'page' }, { key: 'service_page', format: 'page' },
      { key: 'service_id', format: 'uuid' }, { key: 'session_id', format: 'uuid' }, { key: 'series_id', format: 'uuid' },
    ], exclusive: [['service_id','session_id'],['service_id','series_id'],['session_id','series_id']] },
    navigation: 'managed', context: [{ key: 'date', kind: 'date', required: false }],
    actions: ['open', 'inspect', 'act'],
    controls: [
      { control_id: 'dining-view', label: 'Dining view', kind: 'select', action: 'set',
        definition: { effect: 'navigation', input: 'workspace-ui.choice.v1', exposure: 'selected_value' } },
      { control_id: 'date', label: 'Dining date', kind: 'date', action: 'set',
        definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } },
      press('dining-previous-day', 'Previous day'), press('dining-today', 'Today'), press('dining-next-day', 'Next day'),
      press('dining-previous-page', 'Previous page'), press('dining-next-page', 'Next page'),
      press('dining-menu-row', 'Visible menu', 20), press('dining-service-row', 'Visible service', 10),
      press('dining-session-row', 'Visible service session', 10), press('dining-back', 'Back to Dining'),
      observe('dining-availability', 'Dated menus and hours', 'table'), observe('dining-services', 'Dining services', 'table'),
      observe('dining-service-detail', 'Dining service detail', 'dialog'), observe('dining-menu-detail', 'Dining menu detail', 'dialog'),
    ],
    owning_read: { capability: 'workspace_dining', scope: 'assigned' },
  };
}

const routeId = z.uuid();
const calendarDay = z.iso.date().refine(value => value >= '1900-01-01' && value <= '2200-12-31');
const pageNumber = z.coerce.number().int().min(1).max(100_000);
const routeKeys = new Set(['view', 'date', 'page', 'service_id', 'service_page', 'session_id', 'series_id']);

export function workspaceDiningReadInput(params: URLSearchParams, observation?: WorkspaceUiObservation): Record<string, string | number> | undefined {
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length || keys.some(key => !routeKeys.has(key))) return;
  const view = params.get('view') ?? 'today';
  if (view !== 'today' && view !== 'services') return;
  const identities = ['service_id', 'session_id', 'series_id'].filter(key => params.has(key));
  if (identities.length > 1 || identities.some(key => !routeId.safeParse(params.get(key)).success)) return;
  const rawDate = params.get('date');
  if (rawDate !== null && !calendarDay.safeParse(rawDate).success) return;
  const rawPage = params.get('page') ?? '1';
  const rawServicePage = params.get('service_page') ?? '1';
  if (!/^\d+$/u.test(rawPage) || !/^\d+$/u.test(rawServicePage)) return;
  const page = pageNumber.safeParse(rawPage), servicePage = pageNumber.safeParse(rawServicePage);
  if (!page.success || !servicePage.success) return;

  const [identity] = identities;
  if (identity === 'service_id') return { surface: 'service', id: params.get(identity)!, page: servicePage.data };
  if (identity === 'session_id') return { surface: 'session', id: params.get(identity)! };
  if (identity === 'series_id') return rawDate ? { surface: 'plan_date', id: params.get(identity)!, date: rawDate } : undefined;
  if (view === 'services') return { surface: 'services', ...(rawDate ? { date: rawDate } : {}), page: page.data };

  const observedDate = observation?.controls.find(control => control.id === 'date' && control.kind === 'date')?.value;
  if (rawDate && observedDate !== undefined && observedDate !== rawDate) return;
  const date = rawDate ?? (typeof observedDate === 'string' ? observedDate : null);
  return date && calendarDay.safeParse(date).success ? { surface: 'availability', date, page: page.data } : undefined;
}
