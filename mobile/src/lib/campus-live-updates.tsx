import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/SessionProvider';
import { blockApiRequests, captureApiContext, readCampusEvents } from './api';
import type { CampusApiContext } from './api-client';
import { campusEventMatchesQuery, campusEventTargets, gateInvalidatedPassId, campusLiveRelay, campusSnapshotCovers, type CampusLiveRelay } from './campus-event-invalidation';
import { setCampusStreamHealthy } from "./campus-stream-health";
import { clearCampusLiveScope, publishCampusLiveSignal } from './campus-live-signals';
import type { CampusEventFrame } from './campus-event-stream';

/** Foreground subscriber at the application boundary. Browser tabs in one
 * session share one connection. Owner reads follow the authorized event hints
 * while transport health controls recovery reads. */
export function CampusLiveUpdates() {
  const client = useQueryClient();
  const { status, scopeKey, schoolId, environment, refresh } = useSession();
  const namespaceId = environment.namespace_id ?? (schoolId && environment.mode === 'live' ? `live:${schoolId}` : null);
  useEffect(() => {
    if (status !== 'authenticated' || !schoolId || !namespaceId || environment.unavailable) return;
    let scope: CampusApiContext;
    try { scope = captureApiContext(); } catch { return; }
    let stopped = false, suspended = false, replaced = false;
    let stream: AbortController | undefined, retryTimer: ReturnType<typeof setTimeout> | undefined;
    let batchTimer: ReturnType<typeof setTimeout> | undefined;
    let cursor: string | undefined, failures = 0;
    let leadership: AbortController | undefined, releaseLeadership: (() => void) | undefined;
    const pending = new Set<string>();
    let reconcile = false, forceReconcile = false, refreshing = 0;
    let batchCursor: string | undefined;
    let ready = false, serverHealthy = false, localFailure = false;
    const browser = Platform.OS === 'web' && typeof document !== 'undefined';
    const shared = browser && typeof BroadcastChannel !== 'undefined' && typeof navigator !== 'undefined' && !!navigator.locks;
    const channelName = `thatcampus.live.v1.${scopeKey}`;
    const channel = shared ? new BroadcastChannel(channelName) : undefined;
    let isLeader = !shared;
    const foreground = () => browser ? document.visibilityState === 'visible' : AppState.currentState === 'active';
    const current = () => { if (stopped || suspended) return false; try { scope.assertCurrent(); return true; } catch { return false; } };
    function health(healthy: boolean, share = false) {
      serverHealthy = healthy;
      setCampusStreamHealthy(scopeKey, healthy && !localFailure);
      if (share) publish({ kind: 'health', healthy });
    }
    function queue(targets: readonly string[] | null, eventCursor?: string, force = false) {
      if (!current()) return;
      if (targets === null) reconcile = true; else targets.forEach(target => pending.add(target));
      if (eventCursor) batchCursor = eventCursor;
      // A replay reset or a peer hint has no comparable local boundary.
      forceReconcile ||= force || !eventCursor;
      if (batchTimer) return;
      batchTimer = setTimeout(() => {
        batchTimer = undefined;
        if (!current()) return;
        const selected = new Set(pending), all = reconcile, full = forceReconcile, watermark = batchCursor;
        if(all)publishCampusLiveSignal(scopeKey,{targets:null});
        pending.clear(); reconcile = forceReconcile = false; batchCursor = undefined;
        const filter = { queryKey: ['campus', scopeKey], predicate: (query: { queryKey: readonly unknown[]; state: { data: unknown } }) => {
          if (!all && !campusEventMatchesQuery(query.queryKey, scopeKey, schoolId!, selected)) return false;
          // The version is available only on the Workspace contract. Other
          // resources require their own read after the server change hint.
          return full || query.queryKey[2] !== '/api/v1/workspace' || !campusSnapshotCovers(query.state.data, watermark);
        } };
        refreshing++;
        void (async () => {
          try {
            // TanStack cannot always cancel an initial fetch via invalidate.
            // Cancel matching promises first, then mark stale and refetch active
            // queries so an older response cannot win the post-event race.
            await client.cancelQueries(filter);
            if (!current()) { cursor = undefined; return; }
            await client.invalidateQueries({ ...filter, refetchType: 'active' }, { cancelRefetch: true, throwOnError: true });
            if (current()) {
              if(!all)publishCampusLiveSignal(scopeKey,{targets:[...selected]});
              localFailure = false;
              setCampusStreamHealthy(scopeKey, serverHealthy);
            }
          } catch {
            cursor = undefined;
            localFailure = true;
            setCampusStreamHealthy(scopeKey, false);
            if (isLeader) { health(false, true); stream?.abort(); }
          } finally { refreshing--; }
        })();
      }, 100);
    }
    function publish(message: CampusLiveRelay) { if (isLeader) channel?.postMessage(message); }
    function authorityChanged(share: boolean) {
      if (!current()) return;
      if (share) publish({ kind: 'authority' });
      health(false, share);
      stream?.abort(); blockApiRequests(); client.removeQueries({ queryKey: ['campus', scopeKey] }); void refresh();
    }
    function careAuthorityChanged(share:boolean) {
      if(!current())return;
      if(share)publish({kind:'care-authority'});
      const protectedQuery={queryKey:['campus',scopeKey],predicate:(query:{queryKey:readonly unknown[]})=>
        typeof query.queryKey[2]==='string'&&/(?:^|\/)restricted-care(?:\/|$)/.test(query.queryKey[2])};
      // A former owner must lose private cached content synchronously. Cancel
      // in-flight reads before reconciling the newly authorized view.
      void client.cancelQueries(protectedQuery);
      client.removeQueries(protectedQuery);
      queue(['restricted-care','workspace','attention','notifications'],undefined,true);
    }
    function receive(frame: CampusEventFrame) {
      if (!current()) return;
      if (frame.event === 'stream.ready') {
        const readyFrame = frame.data as { namespace_id?: unknown } | null;
        if (!readyFrame || readyFrame.namespace_id !== namespaceId) { authorityChanged(true); return; }
        failures = 0;
        ready = true;
        return;
      }
      if (frame.event === 'stream.health') {
        const proof = frame.data as { healthy?: unknown } | null;
        health(ready && proof?.healthy === true, true);
        return;
      }
      if (frame.event === 'stream.replaced') { replaced = true; health(false, true); stream?.abort(); return; }
      if (frame.event === 'sync.required') {
        if (!frame.cursor) { stream?.abort(); return; }
        cursor = frame.cursor; publish({ kind: 'sync' });
        const reason = (frame.data as { reason?: unknown } | null)?.reason;
        queue(null, frame.cursor, reason !== 'initial_connection'); return;
      }
      const targets = campusEventTargets(frame, schoolId!, namespaceId!);
      if (!targets) return;
      cursor = frame.cursor;
      if (frame.event === 'staff.access.updated') { authorityChanged(true); return; }
      if (frame.event === 'restricted_care.scope.changed') { careAuthorityChanged(true); return; }
      const passId = gateInvalidatedPassId(frame);
      if (passId) { publishCampusLiveSignal(scopeKey,{targets:['gate','departure'],invalidatedPassId:passId}); publish({kind:'gate-pass-invalidated',passId}); }
      if (targets.length) { publish({ kind: 'changes', targets }); queue(targets, frame.cursor); }
    }
    if (channel) channel.onmessage = message => {
      if (isLeader || !current()) return;
      const value = campusLiveRelay(message.data);
      if (value?.kind === 'authority') authorityChanged(false);
      else if (value?.kind === 'care-authority') careAuthorityChanged(false);
      else if(value?.kind === 'gate-pass-invalidated') publishCampusLiveSignal(scopeKey,{targets:['gate','departure'],invalidatedPassId:value.passId});
      else if (value?.kind === 'sync') queue(null);
      else if (value?.kind === 'changes') queue(value.targets);
      else if (value?.kind === 'health') {
        health(value.healthy);
        if (value.healthy && localFailure) queue(null);
      }
    };
    function start() {
      if (stopped || suspended || replaced || stream || !foreground() || !isLeader) return;
      if (!current()) return;
      ready = false; localFailure = false; health(false, true);
      const active = new AbortController(); stream = active;
      void readCampusEvents(cursor, active.signal, receive, () => publish({ kind: 'authority' })).catch(() => {}).finally(() => {
        if (stream !== active) return;
        stream = undefined;
        ready = false; health(false, true);
        if (!current() || replaced || !foreground()) return;
        failures++;
        const delay = Math.min(30_000, 1_000 * 2 ** Math.min(failures, 5)) + Math.random() * 500;
        retryTimer = setTimeout(() => { retryTimer = undefined; start(); }, delay);
      });
    }
    function acquire() {
      if (!shared) { start(); return; }
      if (leadership || isLeader || !current()) return;
      const request = new AbortController(); leadership = request;
      void navigator.locks.request(channelName, { mode: 'exclusive', signal: request.signal }, async () => {
        if (!current() || !foreground() || request.signal.aborted) return;
        isLeader = true; cursor = undefined; start();
        await new Promise<void>(resolve => { releaseLeadership = resolve; });
        isLeader = false; releaseLeadership = undefined;
      }).catch(() => {}).finally(() => { if (leadership === request) leadership = undefined; });
    }
    function suspend() {
      suspended = true;
      ready = false; health(false, isLeader);
      if (retryTimer) clearTimeout(retryTimer);
      if (batchTimer) clearTimeout(batchTimer);
      retryTimer = batchTimer = undefined;
      // A processed event's cursor must never outrun an unapplied invalidation.
      if (pending.size || reconcile || refreshing) { cursor = undefined; pending.clear(); reconcile = forceReconcile = false; batchCursor = undefined; }
      const active = stream; stream = undefined; active?.abort();
      const lock = leadership; leadership = undefined; lock?.abort(); releaseLeadership?.();
      isLeader = !shared;
    }
    function visibility() {
      if (!foreground()) suspend();
      else { suspended = false; replaced = false; acquire(); }
    }
    const appState = AppState.addEventListener('change', visibility);
    if (browser) document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      stopped = true; suspend(); appState.remove(); channel?.close(); clearCampusLiveScope(scopeKey);
      if (browser) document.removeEventListener('visibilitychange', visibility);
    };
  }, [client, status, scopeKey, schoolId, namespaceId, environment.unavailable, refresh]);
  return null;
}
