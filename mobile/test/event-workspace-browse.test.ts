import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { eventBrowse, type EventBrowseVariant } from '../../backend/src/workspace/workspace-ui-features/events';
import * as navigation from '../../packages/contracts/src/workspace-ui-navigation';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import type { WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import * as policy from '../src/lib/event-policy';
import { campusTransitionKind } from '../src/lib/back-policy';
import * as controls from '../src/lib/workspace-ui-controls';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const scope = 'd'.repeat(64), schoolId = randomUUID(), actorId = randomUUID(), studentId = randomUUID(), otherId = randomUUID();
const first = randomUUID(), second = randomUUID();
const initial = '/areas/attendance/registers';
const isSame = (left: string, right: string) => left === right;
const baseDeps = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), URLSearchParams };
const noOperation = () => {};

function load<T>(file: string, dependencies: Record<string, unknown>): T {
  const source = new URL('../src/features/' + file, import.meta.url);
  const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  const modules: Record<string, unknown> = { ...baseDeps, ...dependencies };
  runInNewContext(compiled, { exports, URLSearchParams, require(name: string) {
    assert.ok(name in modules, 'Unexpected import ' + name);
    return modules[name];
  } });
  return exports as T;
}

function fixtureEvent(id: string, learner?: string): policy.NativeEvent {
  return {
    id, school_id: schoolId, title: id === first ? 'Fixture event' : 'Other fixture event', event_type: 'workshop',
    description: 'Private programme details', venue: 'Private venue', status: 'published', revision: 4, subject_id: null, space_id: null,
    starts_at: '2026-12-09T10:00:00.000Z', ends_at: '2026-12-09T13:00:00.000Z',
    audience: { mode: 'school', class_section_ids: [], student_ids: [] }, participation_requirement: 'optional',
    requires_rsvp: true, requires_guardian_consent: !!learner, payment_required: false, payment_amount_paise: null, payment_due_on: null,
    sessions: [], checklist: [], staff: [], cancellation_reason: null, cancellation_internal_reason: null,
    viewer_participants: learner ? [{ student_id: learner, student_name: 'Private learner name',
      participation_requirement: 'optional', rsvp_status: 'pending', rsvp_revision: 1, consent_status: 'pending', consent_revision: 0,
      consent_readiness: 'ready', payment_status: 'not_required', fee_invoice_id: null, checklist_completed_item_ids: [] }] : [],
    permissions: { can_edit: false, can_publish: false, can_cancel: false, can_complete: false, can_rsvp: !!learner,
      can_consent: !!learner, can_take_attendance: false, can_manage_policy: false, can_manage_audience: false, can_manage_staff: false,
      can_view_finance_details: !!learner },
  };
}

type QueryState = 'loading' | 'ready' | 'wrong-learner' | 'denied';
type Prepared = NonNullable<ReturnType<ReturnType<typeof createWorkspaceUiController>['prepareCapabilityStep']>>;
type Outcome = Awaited<ReturnType<Prepared['execute']>>;
type Harness = {
  runtime: ReturnType<typeof createWorkspaceUiController>;
  prepare(command: Omit<Extract<WorkspaceUiCommand, { kind: 'act' }>, 'id' | 'feature' | 'kind'>): Prepared;
  run(step: Prepared): Promise<Outcome>;
  open(): Promise<Outcome>;
  inspect(): Promise<Outcome>;
  manual(href: string): Promise<void>;
  enter(label: string, value: string): Promise<void>;
  readInput(label: string): string | undefined;
  query(target: 'list' | 'detail', status: QueryState): Promise<void>;
  href(): string;
  reads: string[];
  effects: string[];
  render(): Promise<void>;
  renew(): void;
  document: Document;
  draftGuard: () => boolean;
};

async function mount(variant: EventBrowseVariant, check: (app: Harness) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const family = variant === 'self' || variant === 'dependent';
  const feature = family ? 'events.calendar.0123456789abcdef' : 'events.' + variant;
  const toList = family ? '/areas/events/calendar?scope=' + variant + '&student_id=' + studentId : '/areas/events/' + variant;
  const catalog: WorkspaceUiCatalog = { revision: 'fixture-events', features: [{
    ...eventBrowse(feature, toList, 'Events', variant),
    authorization: { source: 'workspace_surface', capability_keys: ['events.view'], scope_kinds: [variant] },
  }] };
  const manifest = { ui_features: catalog, areas: [{ key: 'events', surfaces: [{
    key: family ? 'calendar:' + variant + ':' + studentId : variant,
    href: toList, label: 'Events', scopes: family ? [{ kind: variant, id: studentId }] : [{ kind: 'institution' }],
  }] }] };

  let href = initial, key = randomUUID(), list: QueryState = 'ready', detail: QueryState = 'ready', dirty = false;
  const reads: string[] = [], effects: string[] = [], inputs = new Map<string, (value: string) => void>();
  const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope, href, key }), sameHref: isSame, revision: randomUUID });
  function register(surface?: WorkspaceUiSurface) {
    const latest = useRef(surface);
    useLayoutEffect(() => { latest.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => latest.current), []);
  }
  const provider = { useWorkspaceUiSurface: register };
  const box = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const button = ({ title, onPress, disabled }: { title: string; onPress?(): void; disabled?: boolean }) => React.createElement('button', { onClick: onPress, disabled }, title);
  const row = ({ title, onPress }: { title: string; onPress?(): void }) => React.createElement(onPress ? 'button' : 'div', { onClick: onPress }, title);
  const field = ({ label, value, onChange, onChangeText }: { label: string; value: string | null; onChange?(value: string): void; onChangeText?(value: string): void }) => {
    const setter = onChange ?? onChangeText;
    if (setter) inputs.set(label, setter);
    return React.createElement('input', { readOnly: true, 'aria-label': label, value: value ?? '' });
  };
  const work = load<typeof import('../src/features/EventBrowseControls')>('EventBrowseControls.ts', {
    '../lib/back-policy': { sameCampusHref: isSame }, '../lib/workspace-ui-controls': controls, '../ui/WorkspaceUiProvider': provider,
  });
  const { EventsScreen } = load<typeof import('../src/features/EventsScreen')>('EventsScreen.tsx', {
    'react-native': { Switch: box, Text: box, View: box },
    '../auth/SessionProvider': { useSession: () => ({ schoolId, scopeKey: scope, user: { id: actorId }, environment: { mode: 'live' }, memberships: [] }) },
    '../../../packages/contracts/src/workspace-normalizer': { assertWorkspaceManifestContext: noOperation, normalizeWorkspaceManifest: () => manifest },
    '../../../packages/contracts/src/workspace-ui-navigation': navigation,
    '../lib/event-policy': policy,
    '../lib/query': { useApi: (path: string) => {
      reads.push(path);
      if (path === '/api/v1/workspace') return { data: manifest };
      const url = new URL(path, 'https://fixture.test'), selected = url.pathname.split('/')[4];
      assert.equal(url.searchParams.get('school_id'), schoolId);
      if (family) assert.equal(url.searchParams.get('student_id'), studentId);
      const state = selected ? detail : list;
      if (state === 'loading') return { isPending: true };
      if (state === 'denied') return { isError: true, error: new Error('Permission denied') };
      const learner = family ? state === 'wrong-learner' ? otherId : studentId : undefined;
      return { data: selected ? fixtureEvent(selected, learner) : {
        items: [fixtureEvent(url.searchParams.has('cursor') ? second : first, learner)],
        next_cursor: url.searchParams.has('cursor') ? null : first,
      } };
    } },
    '../ui/BackNavigation': { ScreenBack: noOperation, useCampusNavigation: () => ({}),
      useScreenExitGuard: (guard: { dirty: boolean }) => { dirty = guard.dirty; } },
    '../ui/icon-semantics': { iconForDestination: () => 'events' },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
    '../ui/Alert': { Alert: { alert: () => effects.push('unexpected review') } },
    '../lib/api': {},
    '../lib/use-event-command': { useEventWriter: () => ({ locked: false, busy: false, run: () => effects.push('unexpected event command') }) },
    '../ui/components': { Button: button, Row: row, Empty: box, Field: field, ListGroup: box, Loading: () => 'Loading',
      Notice: box, Page: box, Section: box },
    '../ui/DomainControls': { ChoiceMenu: box, ControlButton: button, Facts: box, InfoDisclosure: box,
      Disclosure: ({ expanded, title, children, onExpandedChange }: React.PropsWithChildren<{ expanded: boolean; title: string; onExpandedChange?(open: boolean): void }>) =>
        React.createElement('section', null, button({ title, onPress: () => onExpandedChange?.(!expanded) }), expanded ? children : null),
    },
    './ResourcesScreen': { DomainText: box }, './EventEditor': { EventCancellation: noOperation, EventEditor: noOperation },
    './EventFinance': { EventFinancePanel: noOperation },
    './EventFields': { EventDateField: field, EventPending: noOperation, eventLabel: (value: string) => value },
    './EventRegister': { EventRegister: noOperation },
    './EventAdminCommand': { useEventAdminCommand: () => ({ locked: false, busy: false, run: () => effects.push('unexpected admin command') }), EventAdminStatus: noOperation },
    './EventAdministration': { EventConsentAuthorities: noOperation, EventDraftDiscard: noOperation, EventRulesScreen: noOperation },
    './EventAttention': { EventAttention: ({ href: selected }: { href: string }) => {
      if (new URL(selected, 'https://fixture.test').searchParams.has('attention_notification_id')) effects.push('notification attention');
      return null;
    } },
    './EventBrowseControls': work,
  });
  const move = (next: string) => { href = next; key = randomUUID(); runtime.sync(); };
  runtime.registerNavigator((next, _signal, commit) => { commit(); move(next); },
    (id, next) => navigation.workspaceUiOpenMatchesHref(id, next, catalog), () => catalog);
  const render = async () => {
    await act(async () => root.render(href === initial ? React.createElement('div', null, 'Attendance') :
      React.createElement(EventsScreen, { key, href, onNavigate: move })));
    runtime.sync();
  };
  let lease = runtime.capture()!;
  const prepare = (command: WorkspaceUiCommand) => runtime.prepareCapabilityStep(command, lease, scope, family ? studentId : undefined)!;
  const run = async (step: Prepared) => {
    let pending!: Promise<Outcome>;
    await act(async () => { pending = step.execute(); });
    await render();
    return pending;
  };
  try {
    await render();
    await check({ runtime, document: dom.window.document, render, href: () => href, reads, effects, draftGuard: () => dirty,
      open: () => run(prepare({ id: randomUUID(), kind: 'open', feature, href: toList })),
      inspect: () => prepare({ id: randomUUID(), kind: 'inspect', feature }).execute(),
      prepare: command => prepare({ ...command, id: randomUUID(), kind: 'act', feature }),
      run, renew() { lease = runtime.capture()!; },
      async manual(next) { move(next); await render(); },
      async enter(label, value) { assert.ok(inputs.has(label)); await act(async () => inputs.get(label)!(value)); },
      readInput: label => (dom.window.document.querySelector('input[aria-label="' + label + '"]') as HTMLInputElement | null)?.value,
      async query(target, status) { if (target === 'list') list = status; else detail = status; await render(); },
    });
  } finally {
    runtime.takeOver();
    await act(() => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

test('mounted Events filters, pages and opens one exact row, then returns through the visible owning controls', async () => {
  await mount('manage', async app => {
    const opened = await app.open();
    assert.equal(opened.outcome.status, 'verified');
    assert.match(app.document.body.textContent ?? '', /Fixture event/);
    assert.doesNotMatch(JSON.stringify(opened.workspace), /Fixture event|Private programme|Private learner|attention/);
    const filter = await app.run(app.prepare({ controlId: 'event-status', value: 'published', observationRevision: opened.workspace!.revision }));
    assert.equal(filter.outcome.status, 'verified');
    assert.match(app.href(), /status=published/);
    const page = await app.run(app.prepare({ controlId: 'more-events', observationRevision: filter.workspace!.revision }));
    assert.equal(page.outcome.status, 'verified');
    assert.match(app.href(), new RegExp('cursor=' + first));
    const earlier = await app.run(app.prepare({ controlId: 'first-events', observationRevision: page.workspace!.revision }));
    assert.equal(earlier.outcome.status, 'verified');
    assert.doesNotMatch(app.href(), /cursor/);
    const last = await app.run(app.prepare({ controlId: 'more-events', observationRevision: earlier.workspace!.revision }));
    assert.equal(last.outcome.status, 'verified');
    await app.query('detail', 'loading');
    const read = app.prepare({ controlId: 'event-row-1', observationRevision: last.workspace!.revision });
    const opening = read.execute();
    await app.render();
    assert.equal(app.runtime.activeCapability(scope)?.readiness, 'loading');
    assert.match(app.href(), new RegExp('event_id=' + second));
    assert.match(app.href(), new RegExp('cursor=' + first));
    await app.query('detail', 'ready');
    const exact = await opening;
    assert.equal(exact.outcome.status, 'verified');
    assert.notEqual(exact.outcome.after?.owner.instance, read.source.owner.instance);
    assert.match(app.document.body.textContent ?? '', /Other fixture event/);
    assert.doesNotMatch(JSON.stringify(exact.workspace), /Other fixture|Private venue|Private programme/);
    const list = await app.run(app.prepare({ controlId: 'back-to-events', observationRevision: exact.workspace!.revision }));
    assert.equal(list.outcome.status, 'verified');
    assert.equal(app.href(), '/areas/events/manage?status=published&cursor=' + first);
    assert.ok(app.reads.some(path => path.includes('/campus-events/' + second + '?')));
    assert.deepEqual(app.effects, []);
  });
});

test('mounted Events protects manual date changes and confirms only the applied range through a fresh owner', async () => {
  await mount('assigned', async app => {
    const opened = await app.open();
    const dates = await app.run(app.prepare({ controlId: 'event-date-range', observationRevision: opened.workspace!.revision }));
    assert.equal(dates.outcome.status, 'verified');
    const from = '2026-12-08T09:30:00.000Z';
    const chosen = await app.run(app.prepare({ controlId: 'event-from', value: from, observationRevision: dates.workspace!.revision }));
    assert.equal(chosen.outcome.status, 'verified');
    assert.deepEqual(chosen.outcome.after?.values['event-from'], { kind: 'matches_requested_value', matches: true });
    assert.doesNotMatch(JSON.stringify(chosen.workspace), /2026-12-08/);
    const applied = await app.run(app.prepare({ controlId: 'apply-event-dates', observationRevision: chosen.workspace!.revision }));
    assert.equal(applied.outcome.status, 'verified');
    assert.equal(new URL(app.href(), 'https://fixture.test').searchParams.get('from'), from);

    const stale = app.prepare({ controlId: 'event-from', value: '2026-12-08T09:00:00.000Z', observationRevision: applied.workspace!.revision });
    const humanDate = '2026-12-09T09:10:00.000Z';
    await app.enter('From', humanDate);
    assert.equal((await stale.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(app.readInput('From'), humanDate);
    assert.equal(app.draftGuard(), true);
    const refreshed = await app.inspect();
    assert.equal(refreshed.workspace?.controls.find(control => control.id === 'apply-event-dates')?.enabled, false);
    const manualApply = [...app.document.querySelectorAll('button')].find(button => button.textContent === 'Apply date range')!;
    await act(async () => manualApply.click());
    await app.render();
    assert.equal(new URL(app.href(), 'https://fixture.test').searchParams.get('from'), humanDate);
    assert.equal(app.draftGuard(), false);
    app.renew();
    const current = await app.inspect();
    const cleared = await app.run(app.prepare({ controlId: 'clear-event-dates', observationRevision: current.workspace!.revision }));
    assert.equal(cleared.outcome.status, 'verified');
    assert.doesNotMatch(app.href(), /from/);

    const reopened = await app.run(app.prepare({ controlId: 'event-date-range', observationRevision: cleared.workspace!.revision }));
    const until = await app.run(app.prepare({ controlId: 'event-until', value: '2026-12-10T09:30:00.000Z', observationRevision: reopened.workspace!.revision }));
    assert.equal(until.outcome.status, 'verified');
    assert.deepEqual(until.outcome.after?.values['event-until'], { kind: 'matches_requested_value', matches: true });
    const reset = await app.run(app.prepare({ controlId: 'reset-event-date-draft', observationRevision: until.workspace!.revision }));
    assert.equal(reset.outcome.status, 'verified');
    assert.equal(app.readInput('Until'), '');
    assert.deepEqual(app.effects, []);
  });
});

test('mounted family Events retains its bound learner and refuses a crossed result or a stale consent note', async () => {
  for (const variant of ['self', 'dependent'] as const) await mount(variant, async app => {
    const opened = await app.open();
    assert.equal(opened.outcome.status, 'verified');
    assert.ok(!opened.workspace?.controls.find(control => control.id === 'event-status')?.choices?.some(choice => choice.value === 'draft'));
    await app.query('list', 'wrong-learner');
    const unavailable = await app.inspect();
    assert.equal(unavailable.outcome.status, 'blocked_before_dispatch');
    assert.equal(unavailable.workspace, undefined);
    await app.query('list', 'ready');
    const valid = await app.inspect();
    const event = await app.run(app.prepare({ controlId: 'event-row-1', observationRevision: valid.workspace!.revision }));
    assert.equal(event.outcome.status, 'verified');
    assert.equal(new URL(app.href(), 'https://fixture.test').searchParams.get('student_id'), studentId);
    assert.doesNotMatch(JSON.stringify(event.workspace), /Private learner name/);
    const back = app.prepare({ controlId: 'back-to-events', observationRevision: event.workspace!.revision });
    await app.enter('Consent note (optional)', 'Unsaved private consent note');
    assert.equal((await back.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(app.readInput('Consent note (optional)'), 'Unsaved private consent note');
    assert.equal(app.draftGuard(), true);
    assert.deepEqual(app.effects, []);
  });
});

test('query-addressed events retain the list in history and classify exact Back as a return', () => {
  const list = '/areas/events/calendar?scope=self&student_id=' + studentId + '&cursor=' + first;
  const detail = list + '&event_id=' + second;
  assert.equal(campusTransitionKind(list, detail), 'open');
  assert.equal(campusTransitionKind(detail, list), 'return');
  assert.equal(campusTransitionKind(list, list.replace(first, second)), 'update');
});
