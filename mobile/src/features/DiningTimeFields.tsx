import { workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { useMemo } from 'react';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { useOperationClock } from '../lib/use-operation-clock';
export function useDiningTimezone() {
  const session = useSession(), query = useApi<unknown>('/api/v1/workspace');
  const timezone = useMemo(() => {
    if (!query.data || query.error || !session.user || !session.schoolId) return '';
    try {
      const manifest = assertWorkspaceManifestContext(normalizeWorkspaceManifest(query.data), {
        actorUserId: session.user.id, institutionId: session.schoolId, environment: session.environment,
      });
      const value = manifest.context.time_zone;
      if (!value) return '';
      new Intl.DateTimeFormat('en', { timeZone: value });
      return value;
    } catch {
      return '';
    }
  }, [query.data, query.error, session.user?.id, session.schoolId, session.environment]);
  const error = query.error?.message || (!query.isPending && !timezone ? 'The current campus time zone could not be confirmed.' : '');
  return { timezone, pending: query.isPending, error, refetch: query.refetch };
}

export function useDiningTime(source: string) {
  const zone = useDiningTimezone(), clock = useOperationClock(source);
  const error = zone.error || clock.error;
  return {
    ...clock, timezone: zone.timezone, error,
    pending: !error && (zone.pending || !clock.now),
    retry: () => Promise.allSettled([zone.refetch(), clock.read()]),
  };
}

export function diningTimezoneLabel(timezone: string) {
  return timezone === 'UTC' ? 'Time zone · UTC' : `Campus time · ${workspaceTimeZoneLabel(timezone)}`;
}
