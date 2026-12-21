import { useCallback, useSyncExternalStore } from "react";
import { campusStreamHealthy, subscribeCampusStreamHealth } from "../../lib/campus-stream-health";
import { campusReadInterval } from '../../lib/campus-read-policy';
import { useQueries } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import type { CalendarCategory, CalendarEntry, CalendarSourceResult, CampusCalendarScope } from '../../../../packages/contracts/src/wire/features/calendar/campusCalendarSources';
import type { ApiSchoolCalendarDay } from '../../../../packages/contracts/src/wire/features/school/api';
import { useSession } from '../../auth/SessionProvider';
import { ApiError, apiFetch, captureApiContext } from '../../lib/api';
import { loadNativeCalendarSource, nativeCalendarSourceLabels } from '../../lib/native-calendar';

type SourceResult = CalendarSourceResult & { campusDays?: ApiSchoolCalendarDay[] };

/** Each source has its own finite, cancellable read in the selected native scope. */
export function useNativeCampusCalendarSources(scope: CampusCalendarScope, from: string, until: string, browsing = true, includeSessions = false) {
  const { scopeKey, user, status, environment } = useSession();
  const focused = useIsFocused();
  const liveHealthy = useSyncExternalStore(
    useCallback(listener => subscribeCampusStreamHealth(scopeKey, listener), [scopeKey]),
    useCallback(() => campusStreamHealthy(scopeKey), [scopeKey]),
    () => false,
  );
  const unavailable = Boolean(environment.unavailable);
  const authenticated = status === 'authenticated' && Boolean(user);
  const categories: CalendarCategory[] = ['milestones', 'dates', ...(scope.eventHref ? ['events' as const] : []), ...(scope.assessmentHref ? ['assessments' as const] : []), ...(scope.includeDining ? ['services' as const] : []), ...(includeSessions && scope.timetablePortal ? ['sessions' as const] : [])];
  const queries = useQueries({ queries: categories.map(category => ({
    queryKey: ['campus', scopeKey, 'important-calendar', user?.id, scope.schoolId, scope.surfaceKey, scope.studentId ?? '', scope.personId ?? '', scope.timeZone, from, until, category, category === 'events' ? scope.eventHref : category === 'assessments' ? scope.assessmentHref : ''],
    enabled: browsing && focused && authenticated && !unavailable,
    staleTime: 15_000, retry: false,
    // Each composite category follows its own accepted owner events. A
    // partially assembled category keeps bounded recovery until complete.
    refetchInterval: (query:{state:{status:'pending'|'error'|'success';data?:unknown;dataUpdatedAt:number}}) => campusReadInterval({path:`/api/v1/${category==='milestones'?'campus-dates':category==='events'?'campus-events':category==='assessments'?'assessments':category==='services'?'dining':'calendar'}`,
      schoolId:scope.schoolId,live:environment.mode==='live',healthy:liveHealthy&&(query.state.data as SourceResult|undefined)?.partial===false,
      status:query.state.status,data:query.state.data,receivedAt:query.state.dataUpdatedAt,fallback:60_000}),
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<SourceResult> => {
      const context = captureApiContext();
      const fetcher = async <T,>(path: string, options?: { signal?: AbortSignal }) => { context.assertCurrent(); const result = await apiFetch<T>(path, options); context.assertCurrent(); return result; };
      return loadNativeCalendarSource(category, scope, from, until, fetcher, signal);
    },
  })) });
  const days = queries[categories.indexOf('dates')]!;
  const denied = !authenticated || days.error instanceof ApiError && [401, 403, 404, 410].includes(days.error.status);
  const sources = categories.map((category, index) => {
    const query = queries[index]!;
    const state = unavailable || !authenticated || query.isError ? 'error' : query.isPending ? 'loading' : query.data?.partial ? 'partial' : 'ready';
    return { key: category, label: nativeCalendarSourceLabels[category], state, fetching: query.isFetching,
      retry: () => { void query.refetch(); },
      message: unavailable ? 'This Simulation is unavailable. Return to an available environment to load dates.'
        : query.isError ? `${nativeCalendarSourceLabels[category]} could not load. Other calendar sources are separate.`
          : query.data?.partial ? `${nativeCalendarSourceLabels[category]} are partially loaded. Markers describe loaded dates only.` : undefined,
    };
  });
  const entries: CalendarEntry[] = denied || unavailable ? [] : queries.flatMap(query => query.isSuccess && !query.isError ? query.data.entries : []);
  entries.sort((a, b) => a.startsOn.localeCompare(b.startsOn) || Number(b.allDay) - Number(a.allDay) || (a.startsAt ?? '').localeCompare(b.startsAt ?? '') || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  return { entries, sources, denied, unavailable,
    campusDays: !denied && !unavailable && days.isSuccess && !days.isError ? days.data.campusDays ?? [] : [],
    daysLoaded: !denied && !unavailable && days.isSuccess && !days.isError && !days.isFetching,
    daysVerifiedAt: !denied && !unavailable && days.isSuccess && !days.isError && !days.isFetching ? days.dataUpdatedAt : 0,
    refreshing: queries.some(query => query.isRefetching), refresh: () => { for (const query of queries) void query.refetch(); },
  };
}
