import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import type { WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import { workspaceUiOpenMatchesHref } from '../../packages/contracts/src/workspace-ui-navigation';
import * as staffUi from '../../packages/contracts/src/staff-workspace-ui-navigation';
import { staffAssignments, staffLeaveReview } from '../../backend/src/workspace/workspace-ui-features/staff';
import * as scopedRead from '../src/lib/scoped-read-policy';
import * as drafts from '../src/lib/staff-response-drafts';
import * as controls from '../src/lib/workspace-ui-controls';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const scope = 'a'.repeat(64);
const actor = 'fixture-staff-user';
const actorProfile = 'fixture-staff-profile';
const noop = () => {};

function loadModule<T>(file: string, dependencies: Record<string, unknown>): T {
  const location = new URL(`../src/features/${file}`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(location, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  const modules: Record<string, unknown> = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), ...dependencies };
  runInNewContext(outputText, { exports, URLSearchParams, require(name: string) { assert.ok(name in modules, name); return modules[name]; } },
    { filename: location.pathname, timeout: 1000 });
  return exports as T;
}

function fixtureData(canReview = true) {
  const profile = { id: actorProfile, user_id: actor, status: 'active' };
  const requests = Array.from({ length: 13 }, (_, index) => ({
    id: `private-leave-${index}`, staff_profile_id: actorProfile, first_name: 'Private', last_name: `Employee ${index}`,
    policy_name: 'Personal leave', starts_on: '2026-11-01', ends_on: '2026-11-01', requested_days: '1', reason: 'Sensitive leave reason',
    handover_note: 'Private handover', status: index === 12 ? 'approved' : 'submitted', revision: 1,
  }));
  const assignments = Array.from({ length: 13 }, (_, index) => ({
    id: `private-work-${index}`, user_id: index === 12 ? 'someone-else' : actor, staff_profile_id: actorProfile,
    type_name: `Fixture assignment ${index}`, status: index === 11 ? 'active' : 'offered', starts_on: '2026-11-01', revision: 1,
  }));
  const role = { source_id: 'private-work-11', source_kind: 'assignment', user_id: actor, role_name: 'Private role label', starts_on: '2026-11-01', display_status: 'active' };
  return { mode: 'staff', can_review_staff_leave: canReview, profile, requests, assignments,
    role_assignments: [role, { ...role, source_id: 'some-other-role', user_id: 'someone-else' }],
    leave_review_readiness: { state: 'unavailable' }, balances: [] };
}
type FixtureQuery = { isPending: boolean; isError?: boolean; isRefetching?: boolean; data?: ReturnType<typeof fixtureData>; error?: Error };

async function mountStaffWork(check: (app: {
  document: Document;
  controller: ReturnType<typeof createWorkspaceUiController>;
  query(state: FixtureQuery): Promise<void>;
  render(): Promise<void>;
  button(label: string): HTMLButtonElement | undefined;
  reads: string[];
  effects: string[];
}) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const reads: string[] = [], effects: string[] = [];
  let current = { eligible: true, scope, href: '/areas/attendance/registers', key: 'attendance-instance' };
  let response: FixtureQuery = { isPending: true };
  const controller = createWorkspaceUiController({ current: () => current, sameHref: (a, b) => a === b, revision: randomUUID });
  const catalogue: WorkspaceUiCatalog = { revision: 'fixture', features: [staffAssignments, staffLeaveReview].map(feature => ({
    ...feature, authorization: { source: 'workspace_surface', capability_keys: [], scope_kinds: [] },
  })) };
  const navigate = (href: string) => { current = { ...current, href, key: randomUUID() }; controller.sync(); };
  controller.registerNavigator((href, _signal, commit) => { commit(); navigate(href); },
    (id, href) => workspaceUiOpenMatchesHref(id, href, catalogue), () => catalogue);
  function useWorkspaceUiSurface(surface: WorkspaceUiSurface | undefined) {
    const latest = useRef(surface);
    useLayoutEffect(() => { latest.current = surface; controller.refreshSurface(); });
    useLayoutEffect(() => controller.registerSurface(() => latest.current), []);
  }
  const provider = { useWorkspaceUiSurface };
  const browse = loadModule<typeof import('../src/features/useStaffBrowseControls')>('useStaffBrowseControls.ts', {
    '../lib/workspace-ui-controls': controls, '../ui/WorkspaceUiProvider': provider,
  });
  const container = ({ children, title }: React.PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
  const { StaffWorkScreen } = loadModule<typeof import('../src/features/StaffWorkScreen')>('StaffWorkScreen.tsx', {
    'react-native': { Text: container, View: container, Platform: { OS: 'web' } },
    '../ui/Alert': { Alert: { alert: () => effects.push('confirmation') } },
    '@react-native-community/datetimepicker': noop, '../ui/TemporalField': {}, 'expo-crypto': { randomUUID },
    '../../../packages/contracts/src/staff-workspace-ui-navigation': staffUi,
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'fixture-campus', scopeKey: scope, environment: { mode: 'live' }, user: { id: actor } }) },
    '../lib/query': { useApi: (path: string | null) => { if (path) reads.push(path); return { ...response, refetch: async () => {} }; } },
    '../lib/api': { apiFetch: async (path: string) => { effects.push(path); throw new Error('Unexpected effect'); } },
    '../lib/scoped-read-policy': scopedRead, '../lib/staff-response-drafts': drafts,
    '../ui/BackNavigation': { ScreenBack: noop, useCampusNavigation: () => ({ complete: noop }), useScreenExitGuard: noop },
    './StaffCommands': { CommandStatus: noop, useStaffAttention: (href: string) => { assert.ok(!href.includes('attention_notification_id')); }, staffStatusLabel: (value: string) => value },
    './StaffManagement': { StaffAdminWorkspace: noop, StaffLeaveRouting: noop, StaffReadNotice: noop,
      useStaffSourceCommands: () => ({ busy: false, blocked: false, run: () => { effects.push('staff command'); return Promise.resolve(false); } }) },
    '../ui/components': { Button: button, Empty: container, Loading: () => 'Loading staff work', Notice: ({ message }: { message: string }) => message,
      Page: container, Row: container, Section: container,
      Field: ({ label, value, onChangeText }: { label: string; value: string; onChangeText(value: string): void }) =>
        React.createElement('textarea', { 'aria-label': label, value, onInput: (event: React.FormEvent<HTMLTextAreaElement>) => onChangeText(event.currentTarget.value) }),
    },
    '../ui/DomainControls': { ChoiceMenu: noop, ControlButton: button, Disclosure: container, Facts: noop,
      SegmentedControl: ({ options, onChange }: { options: typeof browse.staffLeaveViews; onChange(value: string): void }) =>
        options.map(option => React.createElement('button', { key: option.value, onClick: () => onChange(option.value) }, option.label)),
    },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
    '../ui/WorkspaceUiProvider': provider, './useStaffBrowseControls': browse,
  });
  const document = dom.window.document;
  const render = async () => { await act(async () => root.render(current.href.includes('/responsibilities/')
    ? React.createElement(StaffWorkScreen, { key: current.key, href: current.href, onNavigate: navigate }) : React.createElement('div', null, 'Attendance'))); };
  try {
    await render();
    await check({ document, controller, render, reads, effects,
      query: async value => { response = value; await render(); },
      button: label => [...document.querySelectorAll('button')].find(element => element.textContent === label),
    });
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, previous);
    dom.window.close();
  }
}

test('staff projection routes bind only the exact, side-effect-free screen variants', () => {
  assert.equal(staffUi.staffProjectionFeatureForHref(staffLeaveReview.href)?.feature_id, staffLeaveReview.feature_id);
  assert.equal(staffUi.staffProjectionFeatureForHref(staffAssignments.href)?.feature_id, staffAssignments.feature_id);
  for (const candidate of [
    '/areas/responsibilities/leave', '/work/staff-leave', staffUi.staffAssignmentsSurface,
    `${staffUi.staffLeaveReviewProjectionHref}&request=private-id`,
    `${staffUi.staffLeaveReviewProjectionHref}&attention_notification_id=private-id`,
    `${staffUi.staffAssignmentsProjectionHref}&projection_only=1`,
    `${staffUi.staffAssignmentsSurface}?projection_only=0`,
  ]) assert.equal(staffUi.staffProjectionFeatureForHref(candidate), undefined);
});

test('mounted leave review opens from Attendance, waits for authorized data, verifies pagination and respects takeover', async () => {
  await mountStaffWork(async app => {
    const feature = staffLeaveReview.feature_id, href = staffLeaveReview.href;
    const lease = app.controller.capture()!;
    const prepare = (command: Omit<Extract<WorkspaceUiCommand, { kind: 'act' }>, 'id' | 'feature'>) =>
      app.controller.prepareCapabilityStep({ ...command, id: randomUUID(), feature }, lease, scope)!;
    const open = app.controller.prepareCapabilityStep({ id: randomUUID(), kind: 'open', feature, href }, lease, scope)!.execute();
    await app.render();
    assert.equal(app.controller.activeCapability(scope)?.readiness, 'loading');
    await app.query({ isPending: false, data: fixtureData() });
    const opened = await open;
    assert.equal(opened.outcome.status, 'verified');
    assert.match(app.document.body.textContent!, /Private Employee 0/);
    assert.doesNotMatch(JSON.stringify(opened.workspace), /private-leave|Private Employee|Sensitive leave reason|Private handover/);
    const next = prepare({ kind: 'act', controlId: 'next-page', observationRevision: opened.workspace!.revision });
    let paged!: ReturnType<typeof next.execute>;
    await act(async () => { paged = next.execute(); });
    const page = await paged;
    assert.equal(page.outcome.status, 'verified');
    assert.match(app.document.body.textContent!, /Page 2 of 2/);
    assert.match(page.workspace?.controls.find(control => control.id === 'requests')?.value as string, /Page 2 of 2/);
    assert.equal(await next.execute(), page);
    await act(async () => app.button('Past requests')!.click());
    const stale = await prepare({ kind: 'act', controlId: 'previous-page', observationRevision: page.workspace!.revision }).execute();
    assert.equal(stale.outcome.status, 'blocked_before_dispatch');
    assert.match(app.document.body.textContent!, /Private Employee 12/);
    const inspect = await app.controller.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature }, lease, scope)!.execute();
    const filter = prepare({ kind: 'act', controlId: 'leave-view', value: 'pending', observationRevision: inspect.workspace!.revision });
    let filtered!: ReturnType<typeof filter.execute>;
    await act(async () => { filtered = filter.execute(); });
    const selected = await filtered;
    assert.equal(selected.outcome.status, 'verified');
    assert.equal(selected.workspace?.controls.find(control => control.id === 'leave-view')?.value, 'pending');
    const queued = prepare({ kind: 'act', controlId: 'next-page', observationRevision: selected.workspace!.revision });
    app.controller.takeOver();
    assert.deepEqual((await queued.execute()).outcome, { status: 'stopped', execution: 'not_started', verification: 'inconclusive' });
    assert.match(app.document.body.textContent!, /Page 1 of 2/);
    assert.deepEqual([...new Set(app.reads)], ['/api/v1/schools/fixture-campus/staff/workspace/?projection_only=1']);
    assert.deepEqual(app.effects, []);
    await app.query({ isPending: false, data: fixtureData(false) });
    assert.match(app.document.body.textContent!, /Leave review is unavailable/);
    const refused = app.controller.capture()!;
    const denied = await app.controller.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature }, refused, scope)!.execute();
    assert.equal(denied.outcome.status, 'blocked_before_dispatch');
    assert.equal(denied.workspace, undefined);
  });
});

test('mounted My assignments preserves unsent manual notes and invalidates an earlier paging observation', async () => {
  await mountStaffWork(async app => {
    const feature = staffAssignments.feature_id, href = staffAssignments.href;
    const lease = app.controller.capture()!;
    const open = app.controller.prepareCapabilityStep({ id: randomUUID(), kind: 'open', feature, href }, lease, scope)!.execute();
    await app.query({ isPending: false, data: fixtureData() });
    const opened = await open;
    assert.equal(opened.outcome.status, 'verified');
    assert.match(opened.workspace?.controls.find(control => control.id === 'assignments')?.value as string, /^11 work assignments/);
    assert.equal(opened.workspace?.controls.find(control => control.id === 'assigned-access')?.value, '1 assigned access record.');
    const queued = app.controller.prepareCapabilityStep({
      id: randomUUID(), feature, kind: 'act', controlId: 'next-page', observationRevision: opened.workspace!.revision,
    }, lease, scope)!;
    const input = app.document.querySelector('textarea')!;
    await act(async () => {
      input.value = 'Unsent private staff note';
      input.dispatchEvent(new app.document.defaultView!.Event('input', { bubbles: true }));
    });
    assert.equal((await queued.execute()).outcome.status, 'blocked_before_dispatch');
    assert.match(app.document.body.textContent!, /Page 1 of 2/);
    assert.equal(input.value, 'Unsent private staff note');
    const inspect = await app.controller.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature }, lease, scope)!.execute();
    assert.doesNotMatch(JSON.stringify(inspect.workspace), /Unsent|private-work|Fixture assignment|Private role label/);
    assert.equal(inspect.workspace?.controls.find(control => control.id === 'next-page')?.enabled, false);
    // Manual paging remains usable and returning to the record restores its draft.
    await act(async () => app.button('Next')!.click());
    assert.match(app.document.body.textContent!, /Page 2 of 2/);
    await act(async () => app.button('Previous')!.click());
    assert.equal(app.document.querySelector('textarea')?.value, 'Unsent private staff note');
    await app.query({ isPending: false, data: fixtureData(), isError: true,
      error: Object.assign(new Error('Permission lost.'), { status: 403 }) });
    assert.equal(app.controller.activeCapability(scope)?.readiness, 'blocked');
    assert.deepEqual(app.effects, []);
  });
});
