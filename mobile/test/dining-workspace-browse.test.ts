import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { contributedDiningBrowse, workspaceDiningReadInput } from '../../backend/src/workspace/workspace-ui-features/dining';
import * as navigation from '../../packages/contracts/src/workspace-ui-navigation';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import type { WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import { sameCampusHref } from '../src/lib/back-policy';
import * as diningOperations from '../src/lib/dining-operations';
import * as controls from '../src/lib/workspace-ui-controls';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const initial = '/areas/attendance/registers', dining = '/areas/dining', feature = 'dining.services';
const scope = 'b'.repeat(64), schoolId = randomUUID(), actorId = randomUUID();
const serviceId = randomUUID(), sessionId = randomUUID(), personId = randomUUID(), seriesId = randomUUID(), planDateId = randomUUID();
const today = '2026-12-02', tomorrow = '2026-12-03';
const timezone = 'Asia/Kolkata';
const contribution = { key: 'services', href: dining, label: 'Dining', capabilities: ['dining.view'], scopes: [{kind: 'self' as const, label: 'Dining'}] };

function load<T>(name: string, modules: Record<string, unknown>): T {
  const source = readFileSync(new URL(`../src/features/${name}`, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  const exports = {};
  const imports: Record<string, unknown> = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...modules };
  runInNewContext(outputText, { exports, URL, URLSearchParams, require(path: string) {
    assert.ok(path in imports, 'Unexpected import ' + path);
    return imports[path];
  } });
  return exports as T;
}

test('Dining ownership derives only approved current routes and exact read parameters', () => {
  assert.equal(contributedDiningBrowse(feature, { ...contribution, capabilities: [], scopes: [] }), undefined);
  for (const query of ['date=2026-02-30', 'series_id=' + seriesId, 'page=1&page=2', 'page=100001', 'action=new_service',
    'search=private+work', 'session_id=' + sessionId + '&series_id=' + seriesId + '&date=' + today]) {
    assert.equal(workspaceDiningReadInput(new URLSearchParams(query)), undefined, query);
  }
  assert.deepEqual(workspaceDiningReadInput(new URLSearchParams('date=' + today)), { surface: 'availability', date: today, page: 1 });
  assert.deepEqual(workspaceDiningReadInput(new URLSearchParams('view=services&page=3')), { surface: 'services', page: 3 });
  assert.deepEqual(workspaceDiningReadInput(new URLSearchParams('series_id=' + seriesId + '&date=' + today)), { surface: 'plan_date', id: seriesId, date: today });
});

test('mounted Dining waits for the intended menu and protects a manual search draft', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root'));
  const catalog: WorkspaceUiCatalog = { revision: 'fixture-dining', features: [{
    ...contributedDiningBrowse(feature, contribution)!, authorization: { source: 'workspace_surface', capability_keys: ['dining.view'], scope_kinds: ['self'] },
  }] };
  let href = initial, key = randomUUID(), manifestAllowed = true;
  let sessionRead: 'loading' | 'ready' | 'denied' = 'loading';
  let editSearch: ((value: string) => void) | undefined;
  const reads: string[] = [], writes: unknown[] = [];
  const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope, href, key }), sameHref: sameCampusHref, revision: randomUUID });
  const person = { id: personId, label: 'Private operator name' };
  const session = { id: sessionId, revision: 2, label: 'Fixture lunch', state: 'open', service: { id: serviceId, label: 'Fixture service' },
    coordinator: person, operator: person, place: null, starts_at: '2026-12-03T06:30:00.000Z', ends_at: '2026-12-03T08:00:00.000Z',
    menu_text: 'Fixture menu text', menu_mode: 'native', operations_mode: 'native', source: null, count_total: 49, allowed_actions: [],
    published_at: '2026-12-02T04:00:00.000Z' };
  const service = { id: serviceId, revision: 1, name: 'Fixture service', coordinator: person, place: null, menu_mode: 'native',
    operations_mode: 'native', source: { url: 'https://private.example.test' }, active: true, allowed_actions: [], sessions: [session],
    sessions_pagination: { page: 1, has_more: false } };
  const auth = { useSession: () => ({ schoolId, scopeKey: scope, user: { id: actorId }, environment: { mode: 'live' } }) };
  const provider = { useWorkspaceUiSurface: (surface?: WorkspaceUiSurface) => {
    const latest = useRef(surface);
    useLayoutEffect(() => { latest.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => latest.current), []);
  } };
  const query = { useApi: (path: string | null) => {
    if (!path) return { isPending: true };
    reads.push(path);
    if (path === '/api/v1/workspace') return { data: { ui_features: manifestAllowed ? catalog : { ...catalog, features: [] } } };
    assert.ok(path.startsWith(`/api/v1/schools/${schoolId}/dining/`), path);
    const url = new URL(path, 'https://fixture.test');
    if (url.pathname.endsWith('/availability')) {
      const date = url.searchParams.get('from'), page = Number(url.searchParams.get('page'));
      return { data: { from: date, until: url.searchParams.get('until'), page, timezone, total_pages: 1, items: [{
        id: sessionId, source_kind: 'session', session_id: sessionId, source_revision: session.revision, href: `${dining}?session_id=${sessionId}`,
        local_date: date, label: session.label, service_name: service.name, menu_text: session.menu_text, state: session.state,
        starts_at: session.starts_at, ends_at: session.ends_at, timezone,
      }, {
        id: seriesId, source_kind: 'plan_date', plan_id: seriesId, source_revision: 3, href: `${dining}?series_id=${seriesId}&date=${date}`,
        local_date: date, label: 'Fixture weekly special', service_name: service.name, menu_text: session.menu_text, state: 'planned',
        starts_at: session.starts_at, ends_at: session.ends_at, timezone,
      }] } };
    }
    if (url.pathname.endsWith('/workspace')) return { data: { services: [service], pagination: { page: Number(url.searchParams.get('page')), has_more: false } } };
    if (url.pathname.endsWith(`/services/${serviceId}`)) return { data: service };
    if (url.pathname.endsWith('/plans')) return { data: { items: [] } };
    if (url.pathname.endsWith(`/plans/${seriesId}/dates/${tomorrow}`)) return { data: {
      origin: 'plan_date', id: planDateId, series_id: seriesId, local_date: tomorrow, plan_revision: 3, label: 'Fixture weekly special',
      service: session.service, menu_text: session.menu_text, menu_mode: session.menu_mode, starts_at: session.starts_at, ends_at: session.ends_at,
      timezone, operator: person, coordinator: person, place: null, allowed_actions: [],
    } };
    if (url.pathname.endsWith(`/sessions/${sessionId}`)) return sessionRead === 'loading' ? { isPending: true } :
      sessionRead === 'denied' ? { isError: true, error: Error('Denied') } : { data: session };
    assert.fail(`Unexpected query ${path}`);
  } };
  const noop = () => {};
  const box = ({ children, title }: React.PropsWithChildren<{title?: string}>) => React.createElement('div', null, title, children);
  const temporal = ({ value }: { value: string }) => React.createElement('input', { readOnly: true, value, 'aria-label': 'Dining date' });
  const browse = load<typeof import('../src/features/DiningBrowseControls')>('DiningBrowseControls.ts', {
    '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: (value: unknown) => value, assertWorkspaceManifestContext: (value: unknown) => value },
    '../../../packages/contracts/src/workspace-ui-navigation': navigation,
    '../auth/SessionProvider': auth, '../lib/back-policy': { sameCampusHref }, '../lib/dining-operations': diningOperations,
    '../lib/query': query, '../lib/workspace-ui-controls': controls, '../ui/WorkspaceUiProvider': provider,
  });
  const dateWorkspace = load<typeof import('../src/features/DiningDate')>('DiningDate.tsx', {
    '../../../packages/contracts/src/dining-time': {}, '../lib/api': {}, '../lib/dining-operations': diningOperations,
    '../lib/use-operation-context': { useOperationContext: noop }, '../ui/BackNavigation': { ScreenBack: box, useScreenExitGuard: noop },
    '../ui/DomainControls': { ControlButton: box, Facts: box }, '../ui/components': { Field: box, Notice: box, Row: box, Section: box },
    './ResourcesScreen': { domainDate: () => 'Campus hours', DomainText: box, LabeledSwitch: box },
    './DiningTimeFields': { useDiningTime: () => ({ now: '', timezone }) }, './DiningChoices': {}, './DiningBrowseControls': browse,
  });
  const { DiningScreen } = load<typeof import('../src/features/DiningScreen')>('DiningScreen.tsx', {
    'react-native': { Linking: {}, Platform: { OS: 'web' }, View: box }, '@react-native-community/datetimepicker': noop,
    '@tanstack/react-query': { useQueryClient: noop }, '../auth/SessionProvider': auth, '../lib/query': query,
    '../ui/BackNavigation': { ScreenBack: box, useCampusNavigation: () => ({}), useScreenExitGuard: noop }, '../ui/TemporalField': { TemporalField: temporal },
    '../lib/use-operation-clock': { useOperationClock: () => ({ now: '' }) }, './OperationsTimeField': {},
    '../lib/use-operation-context': { useOperationContext: noop }, '../lib/dining-operations': diningOperations,
    '../lib/dining-session-operations': {}, '../ui/Alert': {}, './DiningResponsibility': {}, '../lib/api': {},
    '../lib/recorded-command': { useRecordedCommand: () => ({ locked: false, pending: false, busy: false, run: (input: unknown) => writes.push(input) }) },
    './DiningDate': dateWorkspace, './DiningChoices': {}, './DiningWeekly': {}, './DiningTimeFields': { useDiningTime: () => ({ now: '2026-12-01T20:00:00.000Z', timezone }) },
    '../../../packages/contracts/src/dining-time': {}, '../ui/WorkspaceUiProvider': provider, './DiningBrowseControls': browse,
    '../ui/components': { Button: box, Empty: box, Field: box, ListGroup: box, Loading: () => 'Loading', Notice: box, Page: box, Row: box, Section: box,
      SearchField: ({ value, onChangeText }: { value: string; onChangeText(v: string): void }) => {
        editSearch = onChangeText;
        return React.createElement('input', { readOnly: true, value, 'aria-label': 'Find a dining service' });
      } },
    '../ui/DomainControls': { ChoiceMenu: box, ControlButton: box, Disclosure: box, Facts: box, SegmentedControl: box },
    './ResourcesScreen': { domainDate: () => 'Campus hours', domainParams: (value: string) => new URL(value, 'https://fixture.test').searchParams,
      CommandFeedback: noop, DomainPages: noop, DomainText: box, LabeledSwitch: box,
      domainHref: (path: string, params: URLSearchParams, changes: Record<string, string | undefined>) => {
        const next = new URLSearchParams(params);
        for (const [name, value] of Object.entries(changes)) if (value) next.set(name, value); else next.delete(name);
        return next.size ? `${path}?${next}` : path;
      } },
  });
  const move = (next: string) => { href = next; key = randomUUID(); runtime.sync(); };
  runtime.registerNavigator((next, _signal, commit) => { commit(); move(next); },
    (id, next) => manifestAllowed && navigation.workspaceUiOpenMatchesHref(id, next, catalog), () => catalog);
  const render = async () => {
    await act(async () => root.render(href === initial ? React.createElement('div', null, 'Attendance') :
      React.createElement(DiningScreen, { key, href, onNavigate: move })));
    runtime.sync();
  };
  let lease = runtime.capture()!;
  type Command = WorkspaceUiCommand extends infer C ? C extends WorkspaceUiCommand ? Omit<C, 'id' | 'feature'> : never : never;
  const prepare = (command: Command) => runtime.prepareCapabilityStep({ ...command, id: randomUUID(), feature } as WorkspaceUiCommand, lease, scope)!;
  const run = async (command: Command) => {
    const pending = prepare(command).execute();
    await render();
    return pending;
  };
  try {
    await render();
    const opened = await run({ kind: 'open', href: dining });
    assert.equal(opened.outcome.status, 'verified');
    assert.equal(opened.workspace?.controls.find(control => control.id === 'date')?.value, today);
    const selected = await run({ kind: 'act', controlId: 'date', value: tomorrow, observationRevision: opened.workspace!.revision });
    assert.equal(selected.outcome.status, 'verified');
    assert.equal(href, `${dining}?date=${tomorrow}`);
    const picked = prepare({ kind: 'act', controlId: 'dining-menu-row-1', observationRevision: selected.workspace!.revision });
    const opening = picked.execute();
    await render();
    assert.equal(runtime.activeCapability(scope)?.readiness, 'loading');
    assert.equal(href, `${dining}?date=${tomorrow}&session_id=${sessionId}`);
    sessionRead = 'ready';
    await render();
    const exact = await opening;
    assert.equal(exact.outcome.status, 'verified');
    assert.notEqual(exact.outcome.after?.owner.instance, picked.source.owner.instance);
    assert.match(dom.window.document.body.textContent, /Fixture lunch/);
    assert.doesNotMatch(JSON.stringify(exact.workspace), /Fixture lunch|Fixture menu text|Private operator|count_total|private\.example/);
    const returned = await run({ kind: 'act', controlId: 'dining-back', observationRevision: exact.workspace!.revision });
    assert.equal(returned.outcome.status, 'verified');
    assert.equal(href, `${dining}?date=${tomorrow}`);
    const weekly = await run({ kind: 'act', controlId: 'dining-menu-row-2', observationRevision: returned.workspace!.revision });
    assert.equal(weekly.outcome.status, 'verified');
    assert.equal(href, `${dining}?date=${tomorrow}&series_id=${seriesId}`);
    assert.match(dom.window.document.body.textContent, /Fixture weekly special/);
    const datedList = await run({ kind: 'act', controlId: 'dining-back', observationRevision: weekly.workspace!.revision });
    assert.equal(datedList.outcome.status, 'verified');
    const directory = await run({ kind: 'act', controlId: 'dining-view', value: 'services', observationRevision: datedList.workspace!.revision });
    assert.equal(directory.outcome.status, 'verified');
    const queued = prepare({ kind: 'act', controlId: 'dining-service-row-1', observationRevision: directory.workspace!.revision });
    await act(async () => editSearch!('My unsaved manual search'));
    assert.equal((await queued.execute()).outcome.status, 'blocked_before_dispatch');
    const search = dom.window.document.querySelector('input[aria-label="Find a dining service"]') as HTMLInputElement;
    assert.equal(search.value, 'My unsaved manual search');
    await act(async () => editSearch!(''));
    const refreshed = await run({ kind: 'inspect' });
    const serviceOwner = await run({ kind: 'act', controlId: 'dining-service-row-1', observationRevision: refreshed.workspace!.revision });
    assert.equal(serviceOwner.outcome.status, 'verified');
    sessionRead = 'denied';
    const denied = await run({ kind: 'act', controlId: 'dining-session-row-1', observationRevision: serviceOwner.workspace!.revision });
    assert.equal(denied.outcome.status, 'uncertain');
    assert.equal(runtime.activeCapability(scope)?.readiness, 'blocked');

    move(`${dining}?view=services`);
    lease = runtime.capture()!;
    await render();
    const current = await run({ kind: 'inspect' });
    const waiting = prepare({ kind: 'act', controlId: 'dining-service-row-1', observationRevision: current.workspace!.revision });
    runtime.takeOver();
    assert.equal((await waiting.execute()).outcome.status, 'stopped');
    assert.equal(href, `${dining}?view=services`);
    assert.equal((await picked.execute()).outcome.status, 'verified');
    move(initial);
    lease = runtime.capture()!;
    manifestAllowed = false;
    await render();
    assert.equal(runtime.prepareCapabilityStep({ id: randomUUID(), feature, kind: 'open', href: dining }, lease, scope), undefined);
    assert.equal(href, initial);
    assert.ok(reads.some(path => path.includes('from=2026-12-03&until=2026-12-03')));
    assert.deepEqual(writes, []);
  } finally {
    runtime.takeOver();
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
});
