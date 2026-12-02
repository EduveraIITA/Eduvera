import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { contributedResourceBrowse, resourceBrowse, workspaceResourceReadInput } from '../../backend/src/workspace/workspace-ui-features/resources';
import type { ResourceItem, ResourceLoanDetail, ResourcesPage } from '../../packages/contracts/src/wire/features/resources/resourceApi';
import * as routes from '../../packages/contracts/src/workspace-ui-navigation';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import type { WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import * as backPolicy from '../src/lib/back-policy';
import * as adapters from '../src/lib/workspace-ui-controls';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const schoolId = randomUUID(), actorId = randomUUID(), personId = randomUUID(), otherPersonId = randomUUID();
const first = randomUUID(), second = randomUUID(), holding = randomUUID(), otherHolding = randomUUID();
const scope = 'e'.repeat(64), initial = '/areas/attendance/registers', resources = '/areas/resources';
const due = '2026-12-01T11:00:00.000Z';
const noop = () => {};

function load<T>(file: string, dependencies: Record<string, unknown>): T {
  const source = new URL('../src/features/' + file, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  const imports: Record<string, unknown> = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...dependencies };
  runInNewContext(outputText, { exports, URL, URLSearchParams, Intl, require(name: string) {
    assert.ok(name in imports, 'Unexpected import ' + name);
    return imports[name];
  } });
  return exports as T;
}

function loan(id: string, person = personId): ResourceLoanDetail {
  return { id, revision: 3, title: id === first ? 'Fixture checkout' : 'Second checkout', asset_tag: 'PRIVATE-TAG',
    borrower: { id: person, label: 'Private borrower' }, custodian: { id: otherPersonId, label: 'Private custodian' },
    issued_at: '2026-11-01T11:00:00.000Z', due_at: due, outstanding_count: 1, question_count: 0, state: 'overdue',
    parts: [], history: [], questions: [], history_has_more: false, can_record_return: false, can_change_due: false,
    can_question: true, can_reply: false, can_resolve: false, can_change_custodian: false, custody_recovery: false,
  };
}
function item(id: string): ResourceItem {
  return { id, revision: 5, name: id === holding ? 'Fixture resource' : 'Other resource', asset_tag: 'PRIVATE-ASSET-TAG',
    campus_id: randomUUID(), campus_name: 'Private campus', available: false, unavailable_reason: 'Active loan',
    state: 'available', tracking_mode: 'individual', active_loan_id: first };
}

type Prepared = NonNullable<ReturnType<ReturnType<typeof createWorkspaceUiController>['prepareCapabilityStep']>>;
type Outcome = Awaited<ReturnType<Prepared['execute']>>;
type Harness = {
  runtime: ReturnType<typeof createWorkspaceUiController>;
  prepare(controlId: string, observationRevision: string, value?: string): Prepared;
  run(step: Prepared): Promise<Outcome>;
  open(): Promise<Outcome>;
  inspect(): Promise<Outcome>;
  render(): Promise<void>;
  manual(href: string): Promise<void>;
  query(target: 'list' | 'loan' | 'holdings' | 'actor', state: QueryState): Promise<void>;
  href(): string;
  reads: string[];
  effects: string[];
  enter(label: string, value: string): Promise<void>;
  renew(): void;
  document: Document;
};
type QueryState = 'loading' | 'ready' | 'wrong' | 'denied';

async function mount(variant: 'manage' | 'self', check: (app: Harness) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const self = variant === 'self';
  const feature = self ? 'resources.mine' : 'resources.loans';
  const entry = self ? resources + '?view=mine' : resources;
  const catalog: WorkspaceUiCatalog = { revision: 'fixture-resources', features: [{
    ...resourceBrowse(feature, entry, 'Resources', variant), authorization: {
      source: 'workspace_surface', capability_keys: [self ? 'resources.view' : 'resources.manage'], scope_kinds: [self ? 'self' : 'institution'],
    },
  }] };
  const manifest = { ui_features: catalog };
  const reads: string[] = [], effects: string[] = [];
  const states = { list: 'ready', loan: 'ready', holdings: 'ready', actor: 'ready' } satisfies Record<string, QueryState> as Record<'list' | 'loan' | 'holdings' | 'actor', QueryState>;
  const inputs = new Map<string, (value: string) => void>();
  let href = initial, key = randomUUID();
  const sameHref = backPolicy.sameCampusHref;
  const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope, href, key }), sameHref, revision: randomUUID });
  function register(surface?: WorkspaceUiSurface) {
    const latest = useRef(surface);
    useLayoutEffect(() => { latest.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => latest.current), []);
  }
  const browse = load<typeof import('../src/features/ResourceBrowseControls')>('ResourceBrowseControls.ts', {
    '../lib/back-policy': backPolicy, '../lib/workspace-ui-controls': adapters, '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface: register },
  });
  const box = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const button = ({ title, onPress, disabled }: { title: string; onPress?(): void; disabled?: boolean }) => React.createElement('button', { onClick: onPress, disabled }, title);
  const row = ({ title, children, onPress }: React.PropsWithChildren<{ title: string; onPress?(): void }>) =>
    React.createElement('div', null, onPress ? button({ title, onPress }) : title, children);
  const input = ({ label, value, onChangeText }: { label: string; value: string; onChangeText(value: string): void }) => {
    inputs.set(label, onChangeText);
    return React.createElement('input', { readOnly: true, 'aria-label': label, value });
  };
  const move = (next: string) => { href = next; key = randomUUID(); runtime.sync(); };
  const { ResourcesScreen } = load<typeof import('../src/features/ResourcesScreen')>('ResourcesScreen.tsx', {
    'react-native': { Platform: { OS: 'web' }, View: box, Text: box, Switch: box },
    '@react-native-community/datetimepicker': noop, '../ui/TemporalField': { TemporalField: input },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries: () => effects.push('unexpected invalidate') }) },
    '../auth/SessionProvider': { useSession: () => ({ schoolId, scopeKey: scope, user: { id: actorId }, environment: { mode: 'live' } }) },
    '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: () => manifest, assertWorkspaceManifestContext: noop },
    '../../../packages/contracts/src/workspace-ui-navigation': routes,
    '../ui/BackNavigation': { ScreenBack: ({ title, fallbackHref }: { title: string; fallbackHref: string }) =>
      button({ title, onPress: () => move(fallbackHref) }), useCampusNavigation: () => ({ complete: () => effects.push('unexpected completion') }), useScreenExitGuard: noop },
    '../lib/query': { useApi: (path: string | null) => {
      if (!path) return {};
      reads.push(path);
      if (path === '/api/v1/workspace') return { data: manifest };
      const url = new URL(path, 'https://fixture.test');
      const prefix = '/api/v1/schools/' + schoolId + '/resources';
      assert.ok(url.pathname.startsWith(prefix));
      const pathSuffix = url.pathname.slice(prefix.length), q = url.searchParams;
      const target = pathSuffix === '/workspace' ? 'list' : pathSuffix.startsWith('/loans/') ? 'loan' : q.has('holding_id') ? 'holdings' : 'actor';
      const state = states[target];
      if (state === 'loading') return { isPending: true, isFetching: true };
      if (state === 'denied') return { isError: true, error: new Error('Resource access denied') };
      if (target === 'loan') {
        assert.equal(q.get('view'), self ? 'mine' : null);
        return { data: loan(pathSuffix.substring('/loans/'.length), state === 'wrong' ? otherPersonId : personId) };
      }
      if (target === 'holdings' || target === 'actor') return { data: {
        can_manage: true, actor: { person_id: personId }, people: [{ label: 'Private directory record' }],
        holdings: target === 'holdings' ? [item(state === 'wrong' ? otherHolding : q.get('holding_id')!)] : [],
      } };
      const view = q.get('view') as ResourcesPage['view'];
      const page = Number(q.get('page'));
      const data: ResourcesPage = {
        view, can_manage: true, can_issue: true, loans: view === 'items' ? [] : [loan(page === 1 ? first : second)],
        items: view === 'items' ? [item(holding)] : [], totals: { outstanding: 1, overdue: 1, questions: 0 },
        pagination: { page: state === 'wrong' ? page + 1 : page, page_size: 10, total: 11 },
      };
      return { data };
    } },
    '../lib/api': { getApiOrigin: () => 'https://fixture.test', apiFetch: () => effects.push('unexpected API effect') },
    '../lib/recorded-command': { useRecordedCommand: () => ({ run: () => effects.push('unexpected resource command'), locked: false, busy: false }) },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ locked: false, busy: false }) },
    '../lib/resources-policy': { currentResourceReturns: () => [], resourceReceivableParts: () => [], resourceReturnBody: noop },
    '../lib/use-operation-clock': { useOperationClock: () => ({}) }, '../lib/use-operation-context': { useOperationContext: () => () => noop },
    './ResourceCatalog': { ResourceCatalogue: noop, ResourceItemEditor: noop }, './ResourceCustody': { ResourceCustodyEditor: noop },
    './PeopleScreen': { NativePeopleCreate: noop, NativePeopleBulkCreate: noop }, '../lib/resource-operations': {},
    './ResourceBrowseControls': browse,
    '../ui/components': { Button: button, Row: row, Empty: box, Field: input, ListGroup: box, Loading: () => 'Loading',
      Notice: box, Page: box, Section: box, SearchField: input },
    '../ui/DomainControls': { ChoiceMenu: ({ label, onHumanInteraction }: { label: string; onHumanInteraction?: () => void }) =>
      button({ title: label, onPress: onHumanInteraction }), ControlButton: button, Disclosure: box, Facts: box, SegmentedControl: box },
    '../ui/WorkspaceUiProvider': { useWorkspaceUi: () => runtime },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
  });
  runtime.registerNavigator((next, _signal, commit) => { commit(); move(next); },
    (id, next) => routes.workspaceUiOpenMatchesHref(id, next, catalog), () => catalog);
  const render = async () => {
    await act(async () => root.render(href === initial ? React.createElement('div', null, 'Attendance') :
      React.createElement(ResourcesScreen, { key, href, onNavigate: move })));
    runtime.sync();
  };
  let lease = runtime.capture()!;
  const prepare = (command: WorkspaceUiCommand) => runtime.prepareCapabilityStep(command, lease, scope)!;
  const run = async (step: Prepared) => { const result = step.execute(); await render(); return result; };
  try {
    await render();
    await check({
      runtime, run, render, href: () => href, reads, effects, document: dom.window.document,
      prepare: (controlId, observationRevision, value) => prepare({ id: randomUUID(), kind: 'act', feature, controlId, observationRevision, value }),
      open: () => run(prepare({ id: randomUUID(), kind: 'open', feature, href: entry })),
      inspect: () => prepare({ id: randomUUID(), kind: 'inspect', feature }).execute(),
      async manual(next) { move(next); await render(); },
      async query(target, state) { states[target] = state; await render(); },
      async enter(label, value) { assert.ok(inputs.has(label)); await act(async () => inputs.get(label)!(value)); },
      renew: () => { lease = runtime.capture()!; },
    });
  } finally {
    runtime.takeOver();
    await act(() => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

test('mounted Resources workflow filters, pages, waits for the exact checkout and returns to the same list', async () => {
  await mount('manage', async app => {
    assert.match(app.document.body.textContent ?? '', /Attendance/);
    const opened = await app.open();
    assert.equal(opened.outcome.status, 'verified');
    assert.match(app.document.body.textContent ?? '', /Fixture checkout/);
    const filtered = await app.run(app.prepare('resource-status', opened.workspace!.revision, 'overdue'));
    assert.equal(filtered.outcome.status, 'verified');
    const paged = await app.run(app.prepare('next-resources-page', filtered.workspace!.revision));
    assert.equal(paged.outcome.status, 'verified');
    assert.equal(app.href(), resources + '?state=overdue&page=2');
    await app.query('loan', 'loading');
    const openLoan = app.prepare('resource-loan-row-1', paged.workspace!.revision);
    const opening = openLoan.execute();
    await app.render();
    assert.equal(app.runtime.activeCapability(scope)?.readiness, 'loading');
    assert.match(app.href(), new RegExp('loan_id=' + second));
    await app.query('loan', 'ready');
    const exact = await opening;
    assert.equal(exact.outcome.status, 'verified');
    assert.notEqual(exact.outcome.after?.owner.instance, openLoan.source.owner.instance);
    assert.match(app.document.body.textContent ?? '', /Second checkout/);
    assert.doesNotMatch(JSON.stringify(exact.workspace), /Second checkout|Private borrower|Private custodian|PRIVATE-TAG/);
    const back = await app.run(app.prepare('back-to-resources', exact.workspace!.revision));
    assert.equal(back.outcome.status, 'verified');
    assert.equal(app.href(), resources + '?state=overdue&page=2');
    assert.ok(app.reads.some(path => path.endsWith('/loans/' + second)));
    assert.deepEqual(app.effects, []);
  });
});

test('mounted Resources verifies an exact item and its active loan and leaves unsaved manual search in place', async () => {
  await mount('manage', async app => {
    const opened = await app.open();
    const stale = app.prepare('resource-view', opened.workspace!.revision, 'items');
    await app.enter('Find an item or borrower', 'Unsaved borrower search');
    assert.equal((await stale.execute()).outcome.status, 'blocked_before_dispatch');
    const input = app.document.querySelector('input') as HTMLInputElement;
    assert.equal(input.value, 'Unsaved borrower search');
    assert.equal(app.href(), resources);
    await app.enter('Find an item or borrower', '');
    const ready = await app.inspect();
    const items = await app.run(app.prepare('resource-view', ready.workspace!.revision, 'items'));
    assert.equal(items.outcome.status, 'verified');
    const exact = await app.run(app.prepare('resource-item-row-1', items.workspace!.revision));
    assert.equal(exact.outcome.status, 'verified');
    assert.match(app.document.body.textContent ?? '', /Fixture resource/);
    assert.doesNotMatch(JSON.stringify(exact.workspace), /Fixture resource|PRIVATE-ASSET-TAG|Private directory record/);
    assert.equal(app.href(), resources + '?view=items&holding_id=' + holding);
    const checkout = await app.run(app.prepare('resource-item-loan', exact.workspace!.revision));
    assert.equal(checkout.outcome.status, 'verified');
    assert.equal(app.href(), resources + '?view=items&loan_id=' + first);
    assert.deepEqual(app.effects, []);
  });
});

test('mounted My borrowing refuses a broader staff result, refuses permission errors and never loses the self route', async () => {
  await mount('self', async app => {
    const opened = await app.open();
    assert.equal(opened.outcome.status, 'verified');
    assert.ok(!opened.workspace?.controls.some(control => control.id === 'resource-view'));
    const crossed = '/areas/resources?view=mine&loan_id=' + first;
    await app.query('loan', 'wrong');
    await app.manual(crossed);
    app.renew();
    const mismatch = await app.inspect();
    assert.equal(mismatch.outcome.status, 'blocked_before_dispatch');
    assert.equal(mismatch.workspace, undefined);
    await app.query('loan', 'denied');
    assert.equal((await app.inspect()).outcome.status, 'blocked_before_dispatch');
    await app.query('loan', 'ready');
    const exact = await app.inspect();
    assert.equal(exact.outcome.status, 'verified');
    assert.doesNotMatch(JSON.stringify(exact.workspace), new RegExp(personId + '|Private borrower'));
    const list = await app.run(app.prepare('back-to-resources', exact.workspace!.revision));
    assert.equal(list.outcome.status, 'verified');
    assert.equal(app.href(), resources + '?view=mine');
    assert.deepEqual(app.effects, []);
  });
});

test('mounted resource item refuses an unrelated result or permission error for its exact holding', async () => {
  await mount('manage', async app => {
    await app.manual(resources + '?view=items&holding_id=' + holding);
    app.renew();
    assert.equal((await app.inspect()).outcome.status, 'verified');
    await app.query('holdings', 'wrong');
    assert.equal((await app.inspect()).outcome.status, 'blocked_before_dispatch');
    await app.query('holdings', 'denied');
    assert.equal((await app.inspect()).outcome.status, 'blocked_before_dispatch');
    assert.deepEqual(app.effects, []);
  });
});

test('opening the ordinary status choice takes over before a queued Resources action can dispatch', async () => {
  await mount('manage', async app => {
    const opened = await app.open();
    const queued = app.prepare('resource-status', opened.workspace!.revision, 'overdue');
    const select = [...app.document.querySelectorAll('button')].find(control => control.textContent === 'Loan status');
    assert.ok(select);
    await act(async () => select.click());
    const stopped = await queued.execute();
    assert.equal(stopped.outcome.status, 'stopped');
    assert.equal(stopped.outcome.execution, 'not_started');
    assert.equal(app.href(), resources);
    assert.deepEqual(app.effects, []);
  });
});

test('Resources catalogue binds authorized canonical routes and excludes writes, raw search and crossed exact selectors', () => {
  assert.equal(contributedResourceBrowse('resources.loans', { key: 'loans', href: resources, label: 'Resources',
    capabilities: ['resources.view'], scopes: [{ kind: 'institution' }] }), undefined);
  const manager = contributedResourceBrowse('resources.loans', { key: 'loans', href: resources, label: 'Resources',
    capabilities: ['resources.manage'], scopes: [{ kind: 'institution' }] })!;
  assert.ok(manager.controls.every(control => ['navigation', 'observation'].includes(control.definition!.effect)));
  const catalog: WorkspaceUiCatalog = { revision: 'fixture', features: [{
    ...manager, authorization: { source: 'workspace_surface', capability_keys: ['resources.manage'], scope_kinds: ['institution'] },
  }] };
  const exact = resources + '?view=items&holding_id=' + holding;
  assert.equal(routes.workspaceUiFeatureForRoute(catalog, 'resource-browse', exact)?.feature_id, 'resources.loans');
  assert.equal(routes.workspaceUiFeatureForRoute(catalog, 'resource-browse', exact + '&loan_id=' + first), undefined);
  assert.equal(routes.workspaceUiFeatureForRoute(catalog, 'resource-browse', resources + '?action=issue'), undefined);
  assert.equal(routes.workspaceUiFeatureForRoute(catalog, 'resource-browse', resources + '?search=borrower'), undefined);
  assert.deepEqual(workspaceResourceReadInput(new URLSearchParams('view=mine&loan_id=' + first)), { id: first, view: 'mine' });
  assert.deepEqual(workspaceResourceReadInput(new URLSearchParams('view=items&holding_id=' + holding)), { holding_id: holding });
  assert.equal(workspaceResourceReadInput(new URLSearchParams('view=loans&holding_id=' + holding)), undefined);
  assert.equal(workspaceResourceReadInput(new URLSearchParams('view=mine&view=loans')), undefined);
  assert.equal(workspaceResourceReadInput(new URLSearchParams('search=borrower')), undefined);
  assert.equal(backPolicy.campusTransitionKind(resources + '?view=items', exact), 'open');
  assert.equal(backPolicy.campusTransitionKind(exact, resources + '?view=items'), 'return');
});
