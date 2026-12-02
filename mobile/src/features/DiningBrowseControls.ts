import { useMemo } from 'react';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { workspaceUiCalendarDate, workspaceUiFeatureForRoute } from '../../../packages/contracts/src/workspace-ui-navigation';
import type { DiningAvailabilityPage } from '../../../packages/contracts/src/wire/features/calendar/diningAvailability';
import type { DiningService, DiningWorkspace } from '../../../packages/contracts/src/wire/features/dining/diningApi';
import { useSession } from '../auth/SessionProvider';
import { sameCampusHref } from '../lib/back-policy';
import { diningShiftDate } from '../lib/dining-operations';
import { useApi } from '../lib/query';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import { useWorkspaceUiSurface, type WorkspaceUiControl } from '../ui/WorkspaceUiProvider';

export type DiningBrowseState = 'ready' | 'loading' | 'blocked';
export type DiningBrowseOwner = { feature: string; href: string };
export type DiningDetailBrowse = DiningBrowseOwner & { state: DiningBrowseState; backHref: string };
type DiningListView = 'today' | 'services';
type Destination = (changes: Record<string, string | undefined>) => string;

export const diningBrowseViews: { value: DiningListView; label: string }[] = [
  { value: 'today', label: 'By date' }, { value: 'services', label: 'Services' },
];

export function useDiningBrowseOwner(href: string): DiningBrowseOwner | undefined {
  const { schoolId, user, environment } = useSession();
  const query = useApi<unknown>(schoolId ? '/api/v1/workspace' : null);
  return useMemo(() => {
    if (!query.data || query.isError || query.isFetching || !schoolId || !user || environment.mode !== 'live' || environment.unavailable) return;
    try {
      const manifest = assertWorkspaceManifestContext(normalizeWorkspaceManifest(query.data), { actorUserId: user.id, institutionId: schoolId, environment });
      const feature = workspaceUiFeatureForRoute(manifest.ui_features, 'dining-browse', href);
      if (!feature) return;
      const params = new URL(href, 'https://thatcampus.invalid').searchParams;
      if (params.has('date') && !workspaceUiCalendarDate(params.get('date')) || params.has('series_id') && !params.has('date')) return;
      if (['page', 'service_page'].some(key => Number(params.get(key)) > 100_000)) return;
      return { feature: feature.feature_id, href };
    } catch { return undefined; }
  }, [query.data, query.isError, query.isFetching, schoolId, user?.id, environment, href]);
}

const listControl = (view: DiningListView) => view === 'today' ? 'dining-availability' : 'dining-services';

function reached(href: string, controlId: string) {
  return (next: { href: string; controls: readonly { id: string }[] }) =>
    sameCampusHref(next.href, href) && next.controls.some(control => control.id === controlId);
}

function navigateControl(id: string, label: string, href: string, destinationControl: string, enabled: boolean, sourceKey: string) {
  return workspaceUiPress({ id, label, enabled, sourceKey, onPress: ({ navigate }) => navigate(href), verify: reached(href, destinationControl) });
}

export function diningAvailabilityHref(item: DiningAvailabilityPage['items'][number], to: Destination) {
  const id = item.source_kind === 'session' ? item.session_id : item.plan_id;
  if (!item.href.startsWith('/areas/dining?') || !id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id)) return;
  const route = item.source_kind === 'session' ? `/areas/dining?session_id=${id}` :
    workspaceUiCalendarDate(item.local_date) ? `/areas/dining?series_id=${id}&date=${item.local_date}` : undefined;
  if (!route || !sameCampusHref(item.href, route)) return;
  return item.source_kind === 'session' ? to({ session_id: id }) : to({ series_id: id, date: item.local_date });
}

function listSummary(count: number, next: boolean) {
  return `${count} ${count === 1 ? 'result' : 'results'} on this page.${next ? ' More results are available.' : ''}`;
}

export function useDiningListBrowse({ owner, state, enabled, view, date, today, page, hasMore, availability, services, to }: {
  owner?: DiningBrowseOwner; state: DiningBrowseState; enabled: boolean; view: DiningListView; date: string; today: string;
  page: number; hasMore: boolean; availability?: DiningAvailabilityPage; services?: DiningWorkspace; to: Destination;
}) {
  const controls: WorkspaceUiControl[] = [];
  if (owner && state === 'ready') {
    const menus = (availability?.items ?? []).slice(0, 20), directory = (services?.services ?? []).slice(0, 10);
    const sourceKey = JSON.stringify([date, today, hasMore, menus.map(item => [item.id, item.source_revision]), directory.map(item => [item.id, item.revision])]);
    const viewHref = (value: DiningListView) => to({ view: value, page: undefined });
    controls.push(workspaceUiInput({
      id: 'dining-view', label: 'Dining view', kind: 'select', value: view, choices: diningBrowseViews, enabled, sourceKey,
      onChange: (value, { navigate }) => (value === 'today' || value === 'services') && navigate(viewHref(value)),
      verify: (next, value) => (value === 'today' || value === 'services') && reached(viewHref(value), listControl(value))(next),
    }));
    if (view === 'today' && workspaceUiCalendarDate(date)) {
      const dateHref = (value: string) => to({ date: value, page: undefined });
      controls.push(workspaceUiInput({
        id: 'date', label: 'Dining date', kind: 'date', value: date, enabled, sourceKey,
        onChange: (value, { navigate }) => workspaceUiCalendarDate(value) && navigate(dateHref(value)),
        verify: (next, value) => typeof value === 'string' && workspaceUiCalendarDate(value) &&
          reached(dateHref(value), listControl(view))(next) && next.controls.some(control => control.id === 'date' && control.value === value),
      }));
      const visibleDays = [
        ['dining-previous-day', 'Previous day', diningShiftDate(date, -1)], ['dining-today', 'Today', today],
        ['dining-next-day', 'Next day', diningShiftDate(date, 1)],
      ] as const;
      for (const [id, label, day] of visibleDays) {
        if (workspaceUiCalendarDate(day)) controls.push(navigateControl(id, label, dateHref(day), listControl(view), enabled, sourceKey));
      }
    }
    const pageTo = (next: number) => to({ page: String(next) });
    if (page > 1) controls.push(navigateControl('dining-previous-page', 'Previous page', pageTo(page - 1), listControl(view), enabled, sourceKey));
    if (hasMore && page < 100_000) controls.push(navigateControl('dining-next-page', 'Next page', pageTo(page + 1), listControl(view), enabled, sourceKey));
    menus.forEach((item, index) => {
      const destination = diningAvailabilityHref(item, to);
      if (destination) controls.push(workspaceUiPress({
        id: `dining-menu-row-${index + 1}`, label: `Menu ${index + 1}`, kind: 'row', summary: item.state,
        enabled, sourceKey, onPress: ({ navigate }) => navigate(destination), verify: reached(destination, 'dining-menu-detail'),
      }));
    });
    directory.forEach((service, index) => {
      const destination = to({ service_id: service.id });
      controls.push(workspaceUiPress({
        id: `dining-service-row-${index + 1}`, label: `Service ${index + 1}`, kind: 'row', summary: service.active ? 'Active' : 'Inactive',
        enabled, sourceKey, onPress: ({ navigate }) => navigate(destination), verify: reached(destination, 'dining-service-detail'),
      }));
    });
    controls.push(workspaceUiSummary({
      id: listControl(view), label: view === 'today' ? 'Dated menus and hours' : 'Dining services', kind: 'table',
      summary: listSummary(view === 'today' ? menus.length : directory.length, hasMore),
    }));
  }
  useWorkspaceUiSurface(owner ? { ...owner, title: 'Dining', state, controls } : undefined);
}

function backControl(browse: DiningDetailBrowse, enabled: boolean, sourceKey: string) {
  const backView = new URL(browse.backHref, 'https://thatcampus.invalid').searchParams.get('view') === 'services' ? 'services' : 'today';
  return navigateControl('dining-back', 'Back to Dining', browse.backHref, listControl(backView), enabled, sourceKey);
}

export function useDiningServiceBrowse({ browse, service, page, enabled, to, toSession }: {
  browse?: DiningDetailBrowse; service: DiningService; page: number; enabled: boolean; to: Destination; toSession(id: string): string;
}) {
  const controls: WorkspaceUiControl[] = [];
  if (browse?.state === 'ready') {
    const sessions = (service.sessions ?? []).slice(0, 10);
    const sourceKey = JSON.stringify([service.id, service.revision, page, service.sessions_pagination?.has_more, sessions.map(item => [item.id, item.revision])]);
    controls.push(workspaceUiSummary({ id: 'dining-service-detail', label: 'Dining service detail', kind: 'dialog', summary: service.active ? 'Active service' : 'Inactive service' }), backControl(browse, enabled, sourceKey));
    const pageTo = (next: number) => to({ service_page: String(next) });
    if (page > 1) controls.push(navigateControl('dining-previous-page', 'Previous page', pageTo(page - 1), 'dining-service-detail', enabled, sourceKey));
    if (service.sessions_pagination?.has_more && page < 100_000) controls.push(navigateControl('dining-next-page', 'Next page', pageTo(page + 1), 'dining-service-detail', enabled, sourceKey));
    sessions.forEach((session, index) => {
      if (!session.published_at || session.route_unavailable) return;
      const destination = toSession(session.id);
      controls.push(workspaceUiPress({
        id: `dining-session-row-${index + 1}`, label: `Service session ${index + 1}`, kind: 'row', summary: session.state, enabled, sourceKey,
        onPress: ({ navigate }) => navigate(destination), verify: reached(destination, 'dining-menu-detail'),
      }));
    });
  }
  useWorkspaceUiSurface(browse ? { ...browse, title: 'Dining service detail', controls } : undefined);
}

export function useDiningMenuBrowse(browse: DiningDetailBrowse | undefined, record?: { id: string; revision: number; summary: string }, enabled = false) {
  useWorkspaceUiSurface(browse ? {
    ...browse, title: 'Dining menu detail', controls: browse.state === 'ready' && record ? [
      workspaceUiSummary({ id: 'dining-menu-detail', label: 'Dining menu detail', kind: 'dialog', summary: record.summary }),
      backControl(browse, enabled, `${record.id}:${record.revision}`),
    ] : [],
  } : undefined);
}
