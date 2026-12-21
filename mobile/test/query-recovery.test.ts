import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test, { after } from 'node:test';
import ts from 'typescript';
import { ApiConnectionError, ApiError, isTransientCampusRead } from '../src/lib/api-client';
import { isExecutionRequest } from '../src/lib/api-policy';
import { campusReadInterval } from '../src/lib/campus-read-policy';
import * as streamHealth from '../src/lib/campus-stream-health';

// QueryObserver's polling runs only in a client environment. No network or UI
// adapter is used: execute the current hook's options against the real cache.
const previousWindow = globalThis.window;
globalThis.window = { addEventListener() {}, removeEventListener() {} } as unknown as Window & typeof globalThis;
const require = createRequire(import.meta.url), { QueryClient, QueryObserver, focusManager } = require('@tanstack/react-query') as typeof import('@tanstack/react-query');
after(() => { focusManager.setFocused(undefined); if (previousWindow === undefined) Reflect.deleteProperty(globalThis, 'window'); else globalThis.window = previousWindow; });
type Context = { scopeKey: string; status: string; environment: { mode?: 'live' | 'simulation'; unavailable?: boolean; virtual_clock?: { now: string } }; focused: boolean; href?: string };
const context = (): Context => ({ scopeKey: 'person:campus:live', status: 'authenticated', environment: {}, focused: true });
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function hook(fetcher: (path: string) => Promise<unknown>, current = context()) {
  const exports: Record<string, any> = {}, client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const source = ts.transpileModule(readFileSync(new URL('../src/lib/query.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const dependencies: Record<string, any> = { react:{useCallback:(fn:unknown)=>fn,useSyncExternalStore:(_subscribe:unknown,snapshot:()=>boolean)=>snapshot()}, './campus-stream-health':streamHealth,'./campus-read-policy':{campusReadInterval}, '@tanstack/react-query': { useQuery: (options: unknown) => options, useQueryClient: () => client }, 'expo-router': { useIsFocused: () => current.focused, useUnstableGlobalHref: () => current.href }, '../auth/SessionProvider': { useSession: () => current }, './api': { apiFetch: fetcher }, './api-client': { isTransientCampusRead }, './api-policy': { isExecutionRequest } };
  runInNewContext(source, { exports, URLSearchParams, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return { client, context: current, pollInterval: exports.campusReadPollInterval, transitionInterval: exports.workspaceTransitionInterval, shouldRetry: exports.campusReadShouldRetry, liveInterval:exports.useCampusReadInterval, options: (path = '/api/v1/workspace', options: Record<string, unknown> = {}) => exports.useApi(path, options) };
}

test('workspace navigation and passive Assistant reads keep independent scoped cache keys', async () => {
  const paths: string[] = [];
  const source = hook(async path => { paths.push(path); return { path }; });
  source.client.setDefaultOptions({ queries: { gcTime: Infinity } });
  const manual = source.options();
  const read = observed(source.client, manual);
  try {
    assert.equal((await settled(read.observer)).status, 'success');
    source.context.href = '/areas/calendar?date=2026-12-03&projection_only=1';
    const passive = source.options();
    assert.deepEqual(Array.from(passive.queryKey), [...Array.from(manual.queryKey), 'projection', 'navigation']);
    read.observer.setOptions(passive);
    assert.equal((await settled(read.observer)).status, 'success');
    assert.deepEqual(paths, ['/api/v1/workspace', '/api/v1/workspace?view=navigation&projection_only=1']);
    assert.equal(source.client.getQueryCache().findAll({ queryKey: manual.queryKey }).length, 2);
    assert.deepEqual(Array.from(source.options('/api/v1/notifications/').queryKey), ['campus', source.context.scopeKey, '/api/v1/notifications/']);
    source.context.href = '/areas/calendar?projection_only=1&projection_only=0';
    assert.deepEqual(Array.from(source.options().queryKey), [...Array.from(manual.queryKey), 'navigation']);
    source.context.href = '/today';
    assert.deepEqual(Array.from(source.options().queryKey), Array.from(manual.queryKey));
  } finally { read.stop(); source.client.clear(); }
});
function observed(client: InstanceType<typeof QueryClient>, options: any) {
  // Preserve the production delay contract below; scale only elapsed time in
  // these deterministic failure/polling probes.
  const observer = new QueryObserver(client, { ...options, retryDelay: 1 });
  const states: Array<{ status: string; fetching: boolean; data: unknown }> = [];
  const unsubscribe = observer.subscribe(result => states.push({ status: result.status, fetching: result.isFetching, data: result.data }));
  return { observer, states, stop: () => { unsubscribe(); observer.destroy(); } };
}
async function settled(observer: ReturnType<typeof observed>['observer']) {
  for (let count = 0; count < 200; count++) { const result = observer.getCurrentResult(); if (!result.isFetching && result.status !== 'pending') return result; await wait(2); }
  assert.fail('The bounded query did not settle');
}

/** Execute the owning screen's private hook without mounting its unrelated UI.
 * Only the in-memory VM gets an export; production source stays unchanged. */
function campusSnapshotHook(fetcher: (path: string, init: { signal: AbortSignal }) => Promise<unknown>, current: Context = { ...context(), environment: { mode: 'live' } }) {
  const shared = hook(() => Promise.resolve(undefined), current), exports: Record<string, any> = {};
  const filename = new URL('../src/features/CampusScreen.tsx', import.meta.url), source = readFileSync(filename, 'utf8');
  const parsed = ts.createSourceFile(filename.pathname, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  // Uncalled screen/UI dependencies are inert. The actual session, focus,
  // transport, query options and shared polling policy execute below.
  const dependencies: Record<string, unknown> = Object.fromEntries(parsed.statements.filter(ts.isImportDeclaration).map(item => [(item.moduleSpecifier as ts.StringLiteral).text, {}]));
  Object.assign(dependencies, {
    'react/jsx-runtime': {},
    '@tanstack/react-query': { useQuery: (options: unknown) => options, useQueryClient: () => shared.client },
    'expo-router': { useIsFocused: () => current.focused },
    '../auth/SessionProvider': { useSession: () => current },
    '../lib/api': { apiFetch: fetcher },
    '../lib/query': { campusReadPollInterval: shared.pollInterval, campusReadShouldRetry: shared.shouldRetry,useCampusReadInterval:shared.liveInterval },
  });
  const compiled = ts.transpileModule(`${source}\nexport { useCampusSnapshot as campusSnapshotForTest };`, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  runInNewContext(compiled, { exports, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } }, { filename: filename.pathname, timeout: 1_000 });
  return { client: shared.client, context: current, options: (path: string | null) => exports.campusSnapshotForTest(path) };
}
function scaledSnapshotOptions(options: any) {
  return { ...options, refetchInterval: (query: any) => {
    const interval = options.refetchInterval(query);
    return typeof interval === 'number' ? 15 : interval;
  } };
}
async function polled(calls: () => number, minimum: number) {
  for (let count = 0; count < 100; count++) { if (calls() >= minimum) return; await wait(2); }
  assert.fail('The recovered campus snapshot did not resume polling');
}

test('a classified transport read gets one bounded retry and terminal failure stops polling', async () => {
  let calls = 0;
  const source = hook(async () => { calls++; throw new ApiConnectionError('Service unavailable', 502); });
  const options = source.options(undefined, { refetchInterval: 15 });
  assert.equal(options.retryDelay, 1_000);
  const client = source.client, read = observed(client, options);
  try {
    const result = await settled(read.observer); assert.equal(result.status, 'error'); assert.equal(calls, 2);
    const terminal = read.states.findIndex(state => state.status === 'error'); assert.ok(terminal >= 0);
    await wait(65); assert.equal(calls, 2, 'No timer starts a new initial loader after the terminal failure');
    assert.equal(read.states.slice(terminal).some(state => state.status === 'pending'), false);
  } finally { read.stop(); client.clear(); }
});

test('accepted workspace changes invalidate all campus variants without merging their cache', async () => {
  const source = hook(async path => ({ path }));
  const base = source.options(), branch = source.options('/api/v1/workspace?campus_id=north');
  source.context.href = '/areas/calendar?projection_only=1';
  const passive = source.options('/api/v1/workspace?campus_id=north');
  source.client.setDefaultOptions({ queries: { gcTime: Infinity } });
  for (const options of [base, branch, passive]) await source.client.fetchQuery(options);
  assert.equal(source.client.getQueryData<{ path: string }>(base.queryKey)?.path, '/api/v1/workspace');
  assert.equal(source.client.getQueryData<{ path: string }>(branch.queryKey)?.path, '/api/v1/workspace?campus_id=north');
  assert.equal(source.client.getQueryData<{ path: string }>(passive.queryKey)?.path, '/api/v1/workspace?campus_id=north&view=navigation&projection_only=1');
  await source.client.invalidateQueries({ queryKey: base.queryKey, refetchType: 'none' });
  for (const options of [base, branch, passive]) assert.equal(source.client.getQueryState(options.queryKey)?.isInvalidated, true);
  source.client.clear();
});

test('one transient initial read failure recovers automatically without a terminal error screen', async () => {
  let calls = 0;
  const source = hook(async () => { if (++calls === 1) throw new ApiConnectionError('Gateway unavailable', 503); return { current: true }; });
  const client = source.client, read = observed(client, source.options(undefined, { refetchInterval: false }));
  try { assert.equal((await settled(read.observer)).status, 'success'); assert.equal(calls, 2); assert.equal(read.states.some(state => state.status === 'error'), false); }
  finally { read.stop(); client.clear(); }
});

test('workspace and departure initial JSON server errors recover without retrying authority errors', async () => {
  for (const [path, status] of [['/api/v1/workspace', 500], ['/api/v1/departure/schools/campus/workspace/', 502], ['/api/v1/gate/visitor-approvals/', 502]] as const) {
    let calls = 0;
    const source = hook(async () => { if (++calls === 1) throw new ApiError('Temporarily unavailable', status); return { current: true }; });
    const read = observed(source.client, source.options(path, { refetchInterval: false }));
    try { assert.equal((await settled(read.observer)).status, 'success'); assert.equal(calls, 2); }
    finally { read.stop(); source.client.clear(); }
  }
});

test('authority, source-removal, contract and context errors are not retried as connection failures', async () => {
  for (const failure of [...[401, 403, 404, 410, 422].map(status => new ApiError('Verified response', status)), new Error('Campus context changed'), new TypeError('Invalid response contract')]) {
    let calls = 0; const source = hook(async () => { calls++; throw failure; });
    const client = source.client, read = observed(client, source.options(undefined, { refetchInterval: 15 }));
    try { assert.equal((await settled(read.observer)).error, failure); assert.equal(calls, 1); assert.equal(source.options().refetchInterval(client.getQueryCache().find({ queryKey: read.observer.options.queryKey })), false); }
    finally { read.stop(); client.clear(); }
  }
});

test('cached same-scope data stays marked as errored until explicit refresh succeeds, without borrowing another scope', async () => {
  let available = false, calls = 0;
  const saved = Object.freeze({ id: 'reviewed-visit', revision: 4 });
  const source = hook(async () => { calls++; if (!available) throw new ApiConnectionError('Connection interrupted'); return saved; });
  const options = source.options(undefined, { refetchInterval: 15, staleTime: 0 }), client = source.client;
  client.setQueryData(options.queryKey, saved); const read = observed(client, options);
  try {
    const failed = await settled(read.observer); assert.equal(failed.data, saved); assert.equal(failed.isError, true); assert.equal(failed.isPending, false); assert.equal(calls, 1, 'A cached authority refresh publishes its failure without a background retry');
    await wait(50); assert.equal(calls, 1);
    const sameScope = source.context.scopeKey; source.context.scopeKey = 'person:campus:simulation:other'; const other = source.options();
    assert.equal(client.getQueryData(other.queryKey), undefined, 'The failed Live read is never placeholder data for another world');
    source.context.scopeKey = sameScope;
    available = true; const refreshed = await read.observer.refetch();
    assert.equal(refreshed.status, 'success'); assert.equal(refreshed.error, null); assert.equal(refreshed.data, saved); assert.equal(calls, 2);
  } finally { read.stop(); client.clear(); }
});

test('a deliberate route re-entry can recover the settled initial failure rather than remaining stuck on an old error', async () => {
  let available = false, calls = 0;
  const source = hook(async () => { calls++; if (!available) throw new ApiConnectionError('Offline'); return { current: true }; });
  const options = source.options(undefined, { refetchInterval: false }), client = source.client; client.setDefaultOptions({ queries: { gcTime: Infinity } });
  const first = observed(client, options);
  try {
    await settled(first.observer); assert.equal(calls, 2); first.stop(); available = true;
    const returned = observed(client, options);
    try { assert.equal((await settled(returned.observer)).status, 'success'); assert.equal(calls, 3); }
    finally { returned.stop(); }
  } finally { first.stop(); client.clear(); }
});

test('native foreground starts a fresh bounded recovery and explicit polling/focus/session gates stay intact', async () => {
  let available = false, calls = 0;
  const source = hook(async () => { calls++; if (!available) throw new ApiConnectionError('Offline'); return { current: true }; });
  const options = source.options(undefined, { refetchInterval: false, staleTime: 25_000 });
  assert.equal(options.staleTime, 25_000); assert.equal(options.refetchInterval({ state: { status: 'success' } }), false);
  assert.equal(source.options().refetchInterval({ state: { status: 'success' } }), 60_000);
  const client = source.client; client.mount(); const read = observed(client, options);
  try {
    await settled(read.observer); assert.equal(calls, 2);
    focusManager.setFocused(false); available = true; focusManager.setFocused(true); await wait(0);
    assert.equal((await settled(read.observer)).status, 'success'); assert.equal(calls, 3);
    source.context.focused = false; assert.equal(source.options().enabled, false);
    source.context.focused = true; source.context.status = 'anonymous'; assert.equal(source.options().enabled, false);
    source.context.status = 'authenticated'; source.context.environment.unavailable = true;
    assert.equal(source.options('/api/v1/gate/schools/campus/visit-arrangements/').enabled, false);
  } finally { read.stop(); client.unmount(); client.clear(); focusManager.setFocused(undefined); }
});

test('the actual campus snapshot retries a first transient read once, settles, then explicit refresh restores polling', async () => {
  const path = '/api/v1/schools/campus/campus-view/mine?campus_id=published';
  let available = false, calls = 0;
  const snapshot = Object.freeze({ campus_id: 'published', activities: [] });
  const source = campusSnapshotHook((requested, init) => {
    assert.equal(requested, path); assert.ok(init.signal instanceof AbortSignal); calls++;
    return available ? Promise.resolve(snapshot) : Promise.reject(new ApiConnectionError('Campus unavailable', 502));
  });
  const options = source.options(path), client = source.client;
  assert.equal(options.retryDelay, 1_000); assert.equal(options.staleTime, 15_000);
  assert.equal(options.refetchInterval({ state: { status: 'success' } }), 30_000);
  const read = observed(client, scaledSnapshotOptions(options));
  try {
    const failed = await settled(read.observer);
    assert.equal(failed.status, 'error'); assert.equal(failed.data, undefined); assert.equal(calls, 2);
    const terminal = read.states.findIndex(state => state.status === 'error'); assert.ok(terminal >= 0);
    available = true; await wait(65);
    assert.equal(calls, 2, 'A settled initial error must await a deliberate recovery read');
    assert.equal(read.states.slice(terminal).some(state => state.status === 'pending'), false);
    const refreshed = await read.observer.refetch();
    assert.equal(refreshed.status, 'success'); assert.equal(refreshed.error, null); assert.equal(refreshed.data, snapshot); assert.equal(calls, 3);
    await polled(() => calls, 4);
  } finally { read.stop(); client.clear(); }
});

test('the actual campus snapshot does not retry an initial authorization failure', async () => {
  let calls=0;
  const source=campusSnapshotHook(()=>{calls++;return Promise.reject(new ApiError('Forbidden',403));});
  const read=observed(source.client,scaledSnapshotOptions(source.options('/api/v1/schools/campus/campus-view/operations?campus_id=published')));
  try { assert.equal((await settled(read.observer)).status,'error');assert.equal(calls,1); }
  finally { read.stop(); source.client.clear(); }
});

test('the actual campus operations snapshot retains cached data as errored and refreshes only on explicit recovery', async () => {
  const path = '/api/v1/schools/campus/campus-view/operations?campus_id=published';
  let available = false, calls = 0;
  const saved = Object.freeze({ campus_id: 'published', scene_version: 4, assets: [] }), failure = new ApiConnectionError('The request could not be completed.', 502);
  const source = campusSnapshotHook(() => { calls++; return available ? Promise.resolve(saved) : Promise.reject(failure); });
  const options = source.options(path), client = source.client;
  client.setQueryData(options.queryKey, saved, { updatedAt: Date.now() - 16_000 });
  const read = observed(client, scaledSnapshotOptions(options));
  try {
    const failed = await settled(read.observer);
    assert.equal(failed.status, 'error'); assert.equal(failed.error, failure); assert.equal(failed.data, saved); assert.equal(failed.isPending, false); assert.equal(calls, 1);
    assert.equal(options.refetchInterval(client.getQueryCache().find({ queryKey: options.queryKey })), false);
    available = true; await wait(65); assert.equal(calls, 1, 'Cached layers cannot silently poll away an authority refresh failure');
    const refreshed = await read.observer.refetch();
    assert.equal(refreshed.status, 'success'); assert.equal(refreshed.error, null); assert.equal(refreshed.data, saved); assert.equal(calls, 2);
  } finally { read.stop(); client.clear(); }
});

test('the actual campus snapshot keys isolate actors, paths and Simulation clock changes without borrowing cached Live data', async () => {
  const path = '/api/v1/schools/campus/campus-view/?campus_id=published';
  let calls = 0;
  const current: Context = { ...context(), environment: { mode: 'live' } };
  const source = campusSnapshotHook(() => { calls++; return Promise.resolve({ scope: current.scopeKey, clock: current.environment.virtual_clock?.now }); }, current);
  const client = source.client, live = source.options(path), savedLive = Object.freeze({ scope: current.scopeKey, clock: 'Live publication' });
  client.setDefaultOptions({ queries: { gcTime: Infinity } });
  client.setQueryData(live.queryKey, savedLive);
  const read = observed(client, scaledSnapshotOptions(live));
  try {
    assert.equal(read.observer.getCurrentResult().data, savedLive);
    assert.deepEqual(Array.from(live.queryKey), ['campus', current.scopeKey, path, 'current']);
    const virtualClock = { now: '2026-10-31T10:00:00Z' };
    current.scopeKey = 'person:campus:simulation:run-a'; current.environment = { mode: 'simulation', virtual_clock: virtualClock };
    const firstClock = source.options(path);
    assert.deepEqual(Array.from(firstClock.queryKey), ['campus', current.scopeKey, path, virtualClock.now]);
    assert.equal(firstClock.refetchInterval({ state: { status: 'success' } }), false);
    assert.equal(firstClock.refetchInterval({ state: { status: 'error' } }), false);
    assert.equal(client.getQueryData(firstClock.queryKey), undefined);
    read.observer.setOptions(scaledSnapshotOptions(firstClock));
    assert.equal(read.observer.getCurrentResult().data, undefined);
    const first = await settled(read.observer); assert.equal(first.status, 'success'); assert.equal((first.data as { clock: string }).clock, virtualClock.now);
    virtualClock.now = '2026-10-31T11:00:00Z';
    const nextClock = source.options(path); read.observer.setOptions(scaledSnapshotOptions(nextClock));
    assert.equal(read.observer.getCurrentResult().data, undefined, 'A new virtual instant cannot render the old snapshot while fetching');
    const advanced = await settled(read.observer); assert.equal((advanced.data as { clock: string }).clock, virtualClock.now);
    assert.equal(client.getQueryData(live.queryKey), savedLive);
    current.scopeKey = 'another-person:campus:simulation:run-a'; assert.equal(client.getQueryData(source.options(path).queryKey), undefined);
    assert.equal(client.getQueryData(source.options(`${path}&view=other`).queryKey), undefined);
    await wait(50); assert.equal(calls, 2, 'Simulation snapshots remain bound to explicit clock/source reads instead of Live polling');
  } finally { read.stop(); client.clear(); }
});

test('the actual campus snapshot keeps route focus, authentication, unavailable-world and null-path gates before transport', async () => {
  const path = '/api/v1/schools/campus/campus-view/mine?campus_id=published';
  let calls = 0;
  const source = campusSnapshotHook(() => { calls++; return Promise.resolve({ current: true }); });
  const client = source.client; source.context.focused = false;
  const read = observed(client, scaledSnapshotOptions(source.options(path)));
  const blocked = async (requested: string | null = path) => {
    const options = source.options(requested); assert.equal(options.enabled, false);
    read.observer.setOptions(scaledSnapshotOptions(options)); await wait(35); assert.equal(calls, 0);
  };
  try {
    await blocked();
    source.context.focused = true; source.context.status = 'anonymous'; await blocked();
    source.context.status = 'loading'; await blocked();
    source.context.status = 'authenticated'; source.context.environment.unavailable = true; await blocked();
    source.context.environment = { mode: 'simulation', unavailable: true, virtual_clock: { now: '2026-10-31T10:00:00Z' } }; await blocked();
    source.context.environment = { mode: 'live' }; await blocked(null);
    read.observer.setOptions(scaledSnapshotOptions(source.options(path)));
    assert.equal((await settled(read.observer)).status, 'success'); assert.equal(calls, 1);
    source.context.focused = false; read.observer.setOptions(scaledSnapshotOptions(source.options(path)));
    await wait(50); assert.equal(calls, 1, 'A mounted but unfocused campus screen must stop polling');
  } finally { read.stop(); client.clear(); }
});

test('the actual campus snapshot can recover a terminal failure on foreground without changing its current scope or clock', async () => {
  let available = false, calls = 0;
  const source = campusSnapshotHook(() => { calls++; return available ? Promise.resolve({ current: true }) : Promise.reject(new ApiError('Source unavailable', 503)); });
  const path = '/api/v1/schools/campus/campus-view/operations?campus_id=published', options = source.options(path), client = source.client;
  client.mount(); const read = observed(client, scaledSnapshotOptions(options));
  try {
    assert.equal((await settled(read.observer)).status, 'error'); assert.equal(calls, 2);
    focusManager.setFocused(false); available = true; await wait(35); assert.equal(calls, 2);
    focusManager.setFocused(true); await wait(0);
    assert.equal((await settled(read.observer)).status, 'success'); assert.equal(calls, 3);
    assert.deepEqual(Array.from(read.observer.options.queryKey!), Array.from(options.queryKey));
  } finally { read.stop(); client.unmount(); client.clear(); focusManager.setFocused(undefined); }
});

test('focused Workspace reads respect the source clock transition and passive reads remain passive', () => {
  const source = hook(async () => ({}));
  const snapshot = { generated_at: '2026-12-18T20:00:00Z', next_known_transition_at: '2026-12-18T20:00:20Z' };
  assert.equal(source.transitionInterval(snapshot, 100000, 60000, 105000), 15000);
  assert.equal(source.transitionInterval(snapshot, 100000, 60000, 125000), 1000);
  assert.equal(source.transitionInterval(snapshot, 100000, false, 105000), false);
  assert.equal(source.transitionInterval({ ...snapshot, next_known_transition_at: 'invalid' }, 100000, 60000, 105000), 60000);
});
