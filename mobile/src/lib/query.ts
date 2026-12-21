import { useCallback, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useUnstableGlobalHref } from 'expo-router';
import { useSession } from '../auth/SessionProvider';
import { apiFetch } from './api';
import { isTransientCampusRead } from './api-client';
import { isExecutionRequest } from './api-policy';
import { campusStreamHealthy, subscribeCampusStreamHealth } from './campus-stream-health';
import { campusReadInterval } from './campus-read-policy';

/** A failed source settles on its recovery UI until an explicit read/focus. */
export function campusReadPollInterval(status: 'pending' | 'error' | 'success', interval: number | false): number | false {
  return status === 'error' ? false : interval;
}

/** Only retry a transient first read. An errored cached private snapshot must
 * immediately settle on its authority-aware recovery surface. */
export function campusReadShouldRetry(failureCount: number, error: Error, hasCachedValue: boolean): boolean {
  return failureCount < 1 && isTransientCampusRead(error) && !hasCachedValue;
}

export function workspaceNavigationProjection(href: string | undefined, agenda?: boolean): boolean {
  if (agenda !== undefined) return !agenda;
  return !!href && href.split(/[?#]/)[0] !== '/today';
}

/** Relative to the server snapshot clock and local receipt time, not the
 * device wall clock. Explicitly disabled and errored reads stay passive. */
export function workspaceTransitionInterval(data: unknown, receivedAt: number, interval: number | false, now = Date.now()): number | false {
  if (interval === false || !data || typeof data !== 'object') return interval;
  const snapshot = data as { generated_at?: unknown; next_known_transition_at?: unknown };
  if (typeof snapshot.generated_at !== 'string' || typeof snapshot.next_known_transition_at !== 'string') return interval;
  const delay = Date.parse(snapshot.next_known_transition_at) - Date.parse(snapshot.generated_at);
  if (!Number.isFinite(delay) || delay <= 0 || !receivedAt) return interval;
  return Math.min(interval, Math.max(1000, receivedAt + delay - now));
}

/** Direct owner queries share the same Live stream lease and fallback policy
 * as the ordinary API hook. */
export function useCampusTransportHealthy() {
  const {scopeKey,environment}=useSession();
  const healthy=useSyncExternalStore(useCallback(listener=>subscribeCampusStreamHealth(scopeKey,listener),[scopeKey]),
    useCallback(()=>campusStreamHealthy(scopeKey),[scopeKey]),()=>false);
  return environment.mode==='live' && healthy;
}

export function useCampusReadInterval(path:string|null, fallback:number|false=60_000) {
  const { schoolId,scopeKey,environment }=useSession();
  const healthy=useSyncExternalStore(useCallback(listener=>subscribeCampusStreamHealth(scopeKey,listener),[scopeKey]),
    useCallback(()=>campusStreamHealthy(scopeKey),[scopeKey]),()=>false);
  return (query:{state:{status:'pending'|'error'|'success';data:unknown;dataUpdatedAt:number}})=>campusReadInterval({
    path,schoolId,live:environment.mode==='live',healthy,status:query.state.status,data:query.state.data,
    receivedAt:query.state.dataUpdatedAt,fallback});
}

export function useApi<T>(path: string | null, options: { refetchInterval?: number | false; staleTime?: number; retainInFlight?: boolean; workspaceAgenda?: boolean } = {}) {
  const { schoolId, scopeKey, status, environment } = useSession();
  const healthy = useSyncExternalStore(useCallback(listener=>subscribeCampusStreamHealth(scopeKey,listener),[scopeKey]),
    useCallback(()=>campusStreamHealthy(scopeKey),[scopeKey]),()=>false);
  const focused = useIsFocused(), href = useUnstableGlobalHref(), client = useQueryClient();
  // Opening a projected destination can mount both the owning screen and its
  // shell. Keep their manifest reads passive without changing manual routes or
  // unrelated endpoint behavior. Separate cache entries still share invalidation.
  const isWorkspace = path?.split('?')[0] === '/api/v1/workspace';
  const projectionFlags = isWorkspace && href
    ? new URLSearchParams(href.split('#')[0]?.split('?')[1]).getAll('projection_only')
    : [];
  const projection = projectionFlags.length === 1 && projectionFlags[0] === '1';
  const navigation = isWorkspace && workspaceNavigationProjection(href, options.workspaceAgenda);
  const manifestPath = navigation ? `${path}${path?.includes('?') ? '&' : '?'}view=navigation` : path;
  const requestPath = projection ? `${manifestPath}${manifestPath?.includes('?') ? '&' : '?'}projection_only=1` : manifestPath;
  // Every campus-filtered or passive manifest belongs to the same invalidation
  // prefix, while its exact campus/visibility remains a separate scoped cache.
  // Existing accepted domain mutations invalidate the workspace base key.
  const queryPart = isWorkspace && path !== '/api/v1/workspace' ? [path!.slice('/api/v1/workspace'.length)] : [];
  const queryKey = ['campus', scopeKey, isWorkspace ? '/api/v1/workspace' : path, ...queryPart, ...(projection ? ['projection'] : []), ...(navigation ? ['navigation'] : [])] as const;
  return useQuery<T, Error>({
    queryKey,
    // Small reusable catalogues can finish across local editor switches. The
    // response still belongs to this exact scoped key and API request context.
    queryFn: context => apiFetch<T>(requestPath!,
      options.retainInFlight ? undefined : { signal: context.signal }),
    enabled: focused && !!path && status === 'authenticated' && (!environment.unavailable || !isExecutionRequest(path)),
    staleTime: options.staleTime ?? (isWorkspace ? 0 : 15_000),
    // Only an initial read gets a bounded transport retry. A cached source must
    // publish its failed refresh immediately so existing authority gates pause
    // actions; Query keeps status=success while a background retry is pending.
    retry: (failureCount, error) => campusReadShouldRetry(failureCount, error, client.getQueryData(queryKey) !== undefined),
    retryDelay: 1_000,
    // An unavailable initial read must settle on its recovery UI instead of
    // replacing it with a fresh loader every polling interval. An explicit
    // refresh, route re-entry or app foreground can start a new bounded read.
    refetchInterval: query => {
      const interval=campusReadPollInterval(query.state.status,options.refetchInterval??60_000);
      const fallback=isWorkspace&&environment.mode==='live'?workspaceTransitionInterval(query.state.data,query.state.dataUpdatedAt,interval):interval;
      return campusReadInterval({path,schoolId,live:environment.mode==='live',healthy,status:query.state.status,
        data:query.state.data,receivedAt:query.state.dataUpdatedAt,fallback});
    },
  });
}
