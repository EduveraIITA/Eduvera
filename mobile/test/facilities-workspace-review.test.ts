import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef, useState } from 'react';
import ts from 'typescript';
import { facilities } from '../../backend/src/workspace/workspace-ui-features/facilities';
import * as protocol from '../../packages/contracts/src/workspace-ui-protocol';
import { workspaceUiOpenMatchesHref } from '../../packages/contracts/src/workspace-ui-navigation';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import type { WorkspaceUiEffectClaim, WorkspaceUiReviewVersion } from '../../packages/contracts/src/workspace-ui-v2';
import type { FacilitiesSettings, RepairDetail } from '../../packages/contracts/src/wire/features/facilities/facilitiesApi';
import { sameCampusHref } from '../src/lib/back-policy';
import * as contextRules from '../src/lib/facilities-report-context';
import * as nativeRules from '../src/lib/facilities-native';
import * as operations from '../src/lib/facilities-operations';
import { createWorkspaceUiController, type WorkspaceUiReviewAction, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';
import * as widgets from '../src/ui/workspace-ui-widget';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const campus = randomUUID(), user = randomUUID(), handler = { id: randomUUID(), label: 'Fixture handler' };
const reporter = { id: randomUUID(), label: 'Fixture reporter' };
const scope = 'f'.repeat(64), feature = 'facilities.repairs', reportHref = '/areas/facilities?action=report';
const rootPath = '/api/v1/schools/' + campus + '/facilities';
const location = 'Synthetic west corridor';
const problem = 'The hallway light flickers during use. '.repeat(9).trim();
const defaultSettings: FacilitiesSettings = { configured: true, revision: 4, can_manage: true,
  handler_person_id: handler.id, handler, verifier_mode: 'reporter', verifier_person_id: null, emergency_contact: '' };
const catalog: WorkspaceUiCatalog = { revision: 'facilities-fixture', features: [{
  ...facilities, authorization: { source: 'workspace_surface', capability_keys: ['facilities.report'], scope_kinds: ['self'] },
}] };
const noop = () => {};

function loadFacilities(imports: Record<string, unknown>) {
  const file = new URL('../src/features/FacilitiesScreen.tsx', import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  const dependencies: Record<string, unknown> = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...imports };
  runInNewContext(outputText, { exports, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, require(name: string) {
    assert.ok(name in dependencies, 'Unexpected Facilities import ' + name);
    return dependencies[name];
  } });
  return exports as typeof import('../src/features/FacilitiesScreen');
}

function fixtureRepair(id: string, recordLocation = location, recordProblem = problem): RepairDetail {
  return { id, title: 'Fixture repair', state: 'reported', revision: 1, reporter, handler, recorder: reporter, verifier: reporter,
    problem: recordProblem, urgent: false, place: null, item: null, location_note: recordLocation,
    expected_finish_at: null, wait_reason: null, updated_at: new Date().toISOString(), photos: [], history: [],
    history_has_more: false, allowed_actions: { accept: false, assign: false, update: false, complete: false,
      verify: false, reopen: false, add_photo: false } };
}

type Runtime = ReturnType<typeof createWorkspaceUiController>;
type Prepared = NonNullable<ReturnType<Runtime['prepareCapabilityStep']>>;
type Result = Awaited<ReturnType<Prepared['execute']>>;
type RepairReview = Extract<WorkspaceUiReviewAction['review'], { kind: 'facilities_report' }>;
type Decision = { title: string; message: string; buttons: { text: string; onPress(): void }[]; onDismiss(): void };
type Request = { path: string; body: Record<string, unknown> };
type Harness = {
  inspect(version?: WorkspaceUiReviewVersion): Promise<Result>;
  act(controlId: string, observationRevision: string, value?: string, version?: WorkspaceUiReviewVersion): Promise<Result | undefined>;
  draft(): Promise<Result>;
  review(patch?: Partial<RepairReview>): Promise<Result | undefined>;
  decision(): Decision | undefined;
  edit(label: string, next: string): Promise<void>;
  field(label: string): string | undefined;
  loading(next: boolean): Promise<void>;
  holdSettings(next: Promise<FacilitiesSettings>): void;
  holdSend(next: Promise<void>): void;
  render(): Promise<void>;
  runtime: Runtime;
  href(): string;
  request: RepairReview;
  claim: WorkspaceUiEffectClaim;
  sends: Request[];
  dismissals: string[];
  reads: string[];
  ordinary: unknown[];
  text(): string;
  press(text: string): Promise<void>;
  decide(text: string): Promise<void>;
};

function present(result: Result | undefined) {
  assert.ok(result?.presentReview);
  return result.presentReview();
}

async function mount(check: (app: Harness) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const reactRoot = createRoot(dom.window.document.getElementById('root')!);
  let href = reportHref, key = randomUUID(), pendingSettings = false, settingsRead = Promise.resolve(defaultSettings), decision: Decision | undefined;
  let effectResponse = Promise.resolve();
  const sends: Request[] = [], ordinary: unknown[] = [], dismissals: string[] = [], reads: string[] = [];
  const edits = new Map<string, (next: string) => void>();
  const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope, href, key }), sameHref: sameCampusHref, revision: randomUUID });
  const move = (next: string) => { href = next; key = randomUUID(); runtime.sync(); };
  runtime.registerNavigator((next, _signal, commit) => { commit(); move(next); },
    (id, next) => workspaceUiOpenMatchesHref(id, next, catalog), () => catalog);
  function Scope({ surface, children }: React.PropsWithChildren<{ surface: Omit<WorkspaceUiSurface, 'controls'> }>) {
    const [widgetsRegistry] = useState(widgets.createWorkspaceUiWidgetRegistry);
    const latest = useRef(surface);
    useLayoutEffect(() => { latest.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => ({ ...latest.current, controls: widgetsRegistry.read() })), [widgetsRegistry]);
    return React.createElement(widgets.WorkspaceUiWidgetContext.Provider, { value: widgetsRegistry }, children);
  }
  const text = () => dom.window.document.body.textContent ?? '';
  const box = ({ title, children, message }: React.PropsWithChildren<{ title?: string; message?: string }>) =>
    React.createElement('div', null, title, message, children);
  function button({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) {
    return React.createElement('button', { disabled, onClick: onPress }, title);
  }
  function field({ label, editable, value, onChangeText, workspaceUi, maxLength }: {
    label: string; editable: boolean; value: string; onChangeText(next: string): void;
    workspaceUi?: widgets.WorkspaceUiFieldDescriptor; maxLength?: number;
  }) {
    widgets.useWorkspaceUiField(workspaceUi, label, value, !editable, { maxLength });
    edits.set(label, onChangeText);
    return React.createElement('input', { 'aria-label': label, readOnly: true, value });
  }
  const write = { locked: false, busy: false, pending: null, run: (input: unknown) => { ordinary.push(input); return Promise.resolve(); } };
  const request: RepairReview = { kind: 'facilities_report', actionId: randomUUID(), location, problem,
    intakeRevision: defaultSettings.revision, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  const claim = { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() };
  const { FacilitiesScreen } = loadFacilities({
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove: noop }) }, View: box, Linking: {} },
    'expo-router': { useIsFocused: () => true }, 'expo-camera': { CameraView: box, useCameraPermissions: () => [null, noop] }, 'expo-crypto': {},
    '../lib/private-file': { pickPrivateFile: () => new Promise(() => {}) }, '../ui/PrivateFilePreview': { PrivateFilePreview: box },
    '@tanstack/react-query': { useQueryClient: () => ({ setQueryData: noop, invalidateQueries: async () => {} }) },
    '../../../packages/contracts/src/workspace-ui-protocol': protocol,
    '../auth/SessionProvider': { useSession: () => ({ schoolId: campus, scopeKey: scope, user: { id: user }, environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (path: string | null) => {
      if (!path) return {};
      if (path === rootPath + '/settings') return pendingSettings ? { isPending: true, isFetching: true } : { data: defaultSettings };
      if (path.includes('/options?')) return { isPending: true };
      if (path === rootPath + '/repairs/' + request.actionId + '?history_page=1') return { data: fixtureRepair(request.actionId) };
      throw new Error('Unexpected query path ' + path);
    } },
    '../lib/api': { getApiOrigin: () => 'https://fixture.invalid', captureApiContext: () => ({ assertCurrent: noop }),
      apiFetch: (path: string) => {
        reads.push(path);
        if (path === rootPath + '/settings') return settingsRead;
        const idPath = rootPath + '/repairs/' + request.actionId;
        if (path === idPath + '/confirmation?command_id=' + request.actionId) return { state: 'accepted', result: { id: request.actionId, revision: 1, action: 'reported' } };
        if (path === idPath + '?history_page=1') return fixtureRepair(request.actionId);
        throw new Error('Unexpected API path ' + path);
      } },
    '../lib/recorded-command': { useRecordedCommand: () => write }, '../lib/facilities-operations': operations,
    '../lib/facilities-report-context': contextRules, '../lib/facilities-native': nativeRules,
    '../lib/use-operation-context': { useOperationContext: () => () => noop }, '../lib/use-operation-clock': { useOperationClock: () => ({}) },
    '../lib/native-pending-action': { useNativePendingAction: () => write }, './FacilitiesExternal': { FacilitiesExternalAccess: noop },
    '../ui/BackNavigation': { ScreenBack: noop, useCampusNavigation: () => ({ complete: move }), useScreenExitGuard: noop },
    '../ui/components': { Button: button, Empty: box, Field: field, ListGroup: box, Loading: () => 'Loading route', Notice: box, Page: box,
      Row: ({ title, detail, status }: { title: string; detail?: string; status?: string }) => React.createElement('div', null, title, detail, status),
      SearchField: field, Section: box },
    '../ui/DomainControls': { ChoiceMenu: box, ControlButton: button, Disclosure: box, Facts: box, SegmentedControl: box },
    '../ui/Alert': { Alert: { alert: (title: string, message: string, buttons: Decision['buttons'], options: { onDismiss(): void }) => {
      decision = { title, message, buttons, onDismiss: options.onDismiss };
    } } },
    '../ui/WorkspaceUiControlsScope': { WorkspaceUiControlsScope: Scope },
    '../ui/WorkspaceUiProvider': { useWorkspaceUi: () => runtime },
    '../ui/workspace-ui-widget': widgets,
    './ResourcesScreen': { CommandFeedback: noop, DomainPages: noop, DomainText: box, NativeTimeField: noop, domainDate: (value: string) => value,
      domainParams: (value: string) => new URL(value, 'https://fixture.invalid').searchParams,
      domainHref: (path: string, params: URLSearchParams, edits: Record<string, string | undefined>) => {
        const query = new URLSearchParams(params);
        for (const [key, value] of Object.entries(edits)) if (value) query.set(key, value); else query.delete(key);
        return path + (query.size ? '?' + query : '');
      },
      LabeledSwitch: ({ label, value, onChange }: { label: string; value: boolean; onChange(value: boolean): void }) =>
        button({ title: label, onPress: () => onChange(!value) }),
    },
  });
  const render = async () => {
    await act(async () => reactRoot.render(React.createElement(FacilitiesScreen, { key, href, onNavigate: move })));
    runtime.sync();
  };
  await render();
  const lease = runtime.capture()!;
  const inspect = (version: WorkspaceUiReviewVersion = '4') => runtime.prepareCapabilityStep(
    { id: randomUUID(), kind: 'inspect', feature }, lease, scope, undefined, version)!.execute();
  async function command(controlId: string, observationRevision: string, value?: string, version: WorkspaceUiReviewVersion = '4', admission?: RepairReview) {
    const step = runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'act', feature, controlId, observationRevision, value }, lease, scope, undefined, version);
    if (!step) return;
    let pending!: Promise<Result>;
    await act(async () => {
      pending = step.execute(undefined, admission && {
        review: admission, claim,
        send: async (path, options) => {
          assert.equal(options.method, 'POST');
          sends.push({ path, body: JSON.parse(String(options.body)) });
          await effectResponse;
          return { repair_id: admission.actionId, revision: 1, state: 'reported' };
        },
        dismiss: async () => { dismissals.push(admission.actionId); },
      });
    });
    return pending;
  }
  async function draft() {
    const before = await inspect();
    const positioned = await command('repair-location', before.workspace!.revision, location);
    assert.equal(positioned?.outcome.status, 'verified');
    const described = await command('repair-problem', positioned.workspace!.revision, problem);
    assert.equal(described?.outcome.status, 'verified');
    assert.deepEqual(described.outcome.after?.values['repair-problem'], { kind: 'matches_requested_value', matches: true });
    assert.doesNotMatch(JSON.stringify(described.workspace), /Synthetic west corridor|hallway light/);
    return described;
  }
  try {
    await check({ runtime, inspect, act: command, draft, render, request, claim, sends, dismissals, reads, ordinary, text, href: () => href,
      review: async patch => {
        const observed = await inspect();
        return command('review-repair-report', observed.workspace!.revision, undefined, '4', { ...request, ...patch });
      },
      decision: () => decision,
      async edit(label, next) { await act(async () => { edits.get(label)!(next); }); },
      field: label => (Array.from(dom.window.document.querySelectorAll('input')).find(input => input.getAttribute('aria-label') === label))?.value,
      async loading(next) { pendingSettings = next; await render(); },
      holdSettings: next => { settingsRead = next; },
      holdSend: next => { effectResponse = next; },
      async press(label) {
        const button = Array.from(dom.window.document.querySelectorAll('button')).find(value => value.textContent === label);
        assert.ok(button);
        await act(async () => button.click());
      },
      async decide(label) { const button = decision?.buttons.find(value => value.text === label); assert.ok(button); await act(async () => button.onPress()); },
    });
  } finally {
    runtime.takeOver();
    await act(async () => reactRoot.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

test('Facilities review waits for the owning route, shows the exact draft and admits one human send', async () => {
  await mount(async app => {
    await app.loading(true);
    assert.equal(app.runtime.activeCapability(scope)?.readiness, 'loading');
    assert.match(app.text(), /Loading route/);
    await app.loading(false);
    const ready = await app.draft();
    assert.ok(ready.workspace?.controls.some(control => control.id === 'review-repair-report' && control.enabled));
    assert.ok(!ready.workspace?.controls.some(control => control.id === 'confirm' || control.label === 'Send report'));
    assert.ok(!(await app.inspect('3')).workspace?.controls.some(control => control.id === 'review-repair-report'));
    const legacy = await app.inspect('3');
    assert.equal(await app.act('review-repair-report', legacy.workspace!.revision, undefined, '3'), undefined);
    const staged = await app.review();
    assert.equal(staged?.outcome.status, 'awaiting_input');
    assert.equal(staged?.outcome.execution, 'not_started');
    assert.equal(app.decision(), undefined);
    assert.deepEqual(app.sends, []);
    const shown = present(staged);
    assert.match(app.decision()!.title, /Send this repair report/);
    assert.match(app.decision()!.message, /Fixture handler/);
    assert.ok(app.decision()!.message.includes(location) && app.decision()!.message.includes(problem));
    await app.decide('Send report');
    await app.decide('Send report');
    assert.deepEqual(app.sends, [{ path: rootPath + '/repairs', body: {
      expected_revision: 0, problem, location_note: location, space_id: null, holding_id: null, asset_impact: null, urgent: false,
      command_id: app.request.actionId, expected_intake_revision: 4, workspace_review: app.claim,
    } }]);
    assert.equal(app.reads[0], rootPath + '/settings');
    assert.match(app.reads[1] ?? '', /\/confirmation\?command_id=/);
    assert.match(app.reads[2] ?? '', /\?history_page=1$/);
    const handoff = await shown;
    assert.ok(handoff);
    await act(async () => handoff());
    await app.render();
    assert.equal(app.href(), '/areas/facilities?repair_id=' + app.request.actionId);
    assert.match(app.text(), /Synthetic west corridorReported/);
    assert.deepEqual(app.ordinary, []);
  });
});

test('Facilities cancellation keeps the draft and sends no report', async () => {
  await mount(async app => {
    await app.draft();
    const mismatch = await app.review({ problem: 'Different problem' });
    assert.equal(mismatch?.outcome.status, 'blocked_before_dispatch');
    const staged = await app.review();
    const shown = present(staged);
    await app.decide('Cancel');
    assert.equal(await shown, undefined);
    assert.deepEqual(app.dismissals, [app.request.actionId]);
    assert.deepEqual(app.sends, []);
    assert.deepEqual(app.reads, []);
    assert.equal(app.field('What’s wrong?'), problem);
  });
});

test('Facilities human edit during the final settings read prevents dispatch and preserves the edit', async () => {
  await mount(async app => {
    await app.draft();
    let unblock!: (value: FacilitiesSettings) => void;
    app.holdSettings(new Promise(resolve => { unblock = resolve; }));
    const staged = await app.review();
    const shown = present(staged);
    const stale = assert.rejects(shown, /no longer current/);
    await app.decide('Send report');
    await app.edit('What’s wrong?', 'Human corrected the draft');
    await act(async () => unblock(defaultSettings));
    await stale;
    assert.deepEqual(app.sends, []);
    assert.equal(app.field('What’s wrong?'), 'Human corrected the draft');
    const newest = await app.inspect();
    assert.equal(newest.workspace?.controls.find(control => control.id === 'review-repair-report')?.enabled, false);
  });
});

test('Facilities refuses a revised intake source and ignores confirmation after takeover', async () => {
  await mount(async app => {
    await app.draft();
    app.holdSettings(Promise.resolve({ ...defaultSettings, revision: 5 }));
    const shown = present(await app.review());
    const refused = assert.rejects(shown, /reporting route changed/);
    await app.decide('Send report');
    await refused;
    assert.deepEqual(app.sends, []);
  });
  await mount(async app => {
    await app.draft();
    const shown = present(await app.review());
    app.runtime.takeOver();
    assert.equal(await shown, undefined);
    await app.decide('Send report');
    assert.deepEqual(app.sends, []);
    assert.equal(app.field('Where?'), location);
  });
});

test('Facilities keeps a queued human edit after an already-dispatched report is confirmed', async () => {
  await mount(async app => {
    await app.draft();
    let respond!: () => void;
    app.holdSend(new Promise(resolve => { respond = resolve; }));
    const confirmed = present(await app.review());
    await app.decide('Send report');
    assert.equal(app.sends.length, 1);
    await app.edit('What’s wrong?', 'A separate repair problem');
    await act(async () => respond());
    const handoff = await confirmed;
    assert.ok(handoff);
    await act(async () => handoff());
    assert.equal(app.href(), reportHref);
    assert.match(app.text(), /Your repair report was saved. Your newer draft is still open/);
    assert.equal(app.field('What’s wrong?'), 'A separate repair problem');
    assert.equal(app.sends.length, 1);
  });
});

test('Facilities keeps the review unavailable during manual picker and urgent paths', async () => {
  await mount(async app => {
    await app.draft();
    await app.press('Choose a place');
    const picker = await app.inspect();
    assert.equal(picker.workspace?.controls.find(control => control.id === 'review-repair-report')?.enabled, false);
    await app.press('Close choices');
    await app.press('Urgent safety concern');
    assert.match(app.text(), /For immediate danger/);
    const urgent = await app.inspect();
    assert.equal(urgent.workspace?.controls.find(control => control.id === 'review-repair-report')?.enabled, false);
    assert.deepEqual(app.sends, []);
  });
  await mount(async app => {
    await app.draft();
    await app.press('Choose photo from Files');
    const picking = await app.inspect();
    assert.equal(picking.workspace?.controls.find(control => control.id === 'review-repair-report')?.enabled, false);
    assert.deepEqual(app.sends, []);
  });
});

test('Facilities ordinary manual Send keeps its original owning action', async () => {
  await mount(async app => {
    await app.edit('Where?', location);
    await app.edit('What’s wrong?', problem);
    const observed = await app.inspect();
    assert.equal(observed.workspace?.controls.find(control => control.id === 'review-repair-report')?.enabled, false);
    await app.press('Send report');
    assert.deepEqual(JSON.parse(JSON.stringify(app.ordinary)), [{ path: rootPath + '/repairs', body: {
      expected_revision: 0, problem, location_note: location, space_id: null, holding_id: null, asset_impact: null, urgent: false,
    } }]);
    assert.deepEqual(app.sends, []);
    assert.equal(app.decision(), undefined);
  });
});
