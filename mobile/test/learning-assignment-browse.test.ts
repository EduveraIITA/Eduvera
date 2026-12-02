import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { contributedAssignmentBrowse } from '../../backend/src/workspace/workspace-ui-features/assignments';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import * as protocol from '../../packages/contracts/src/workspace-ui-protocol';
import type { WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import type { AssignmentFile } from '../../packages/contracts/src/wire/features/learning/assignmentApi';
import * as navigation from '../../packages/contracts/src/workspace-ui-navigation';
import * as browsing from '../src/features/LearningAssignmentBrowseControls';
import * as workControls from '../src/features/LearningAssignmentWorkControls';
import * as controls from '../src/lib/workspace-ui-controls';
import { createWorkspaceUiController, type PreparedWorkspaceUiStep, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };

function compile(name: string) {
  return ts.transpileModule(readFileSync(new URL('../src/features/' + name + '.tsx', import.meta.url), 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
}
const learningCode = compile('LearningScreen'), offeringCode = compile('LearningOfferings');
const feature = 'messages.assignments.0123456789abcdef', initialHref = '/areas/attendance/registers', hash = 'd'.repeat(64);
const school = randomUUID(), actor = randomUUID(), learner = randomUUID(), childPerson = randomUUID();
const classId = randomUUID(), offeringId = randomUUID(), assignment = randomUUID(), secondAssignment = randomUUID(), draftId = randomUUID();
const attempt = randomUUID();
const privateName = 'Private Learner';
const due = '2026-12-05T09:30:00.000Z';
const published = { id: assignment, school_id: school, class_section_id: classId, context_kind: 'class_term',
  state: 'published', revision: 5, title: 'Fixture Algebra assignment', instructions: 'Private instructions',
  due_at: due, cutoff_at: null, submission_mode: 'either', max_attempts: 4 };
type Variant = browsing.AssignmentBrowseScope;
type Act = Omit<Extract<WorkspaceUiCommand, { kind: 'act' }>, 'id' | 'feature' | 'kind'>;
type Updates = { pageReady?: boolean; detail?: 'ready' | 'pending' | 'forbidden' | 'wrong-person'; offeringReady?: boolean; canTeach?: boolean; workJournalReady?: boolean };
type EffectControl = NonNullable<Parameters<PreparedWorkspaceUiStep['execute']>[0]>;
type ReviewControl = NonNullable<Parameters<PreparedWorkspaceUiStep['execute']>[1]>;
type ReviewVersion = Parameters<ReturnType<typeof createWorkspaceUiController>['prepareCapabilityStep']>[4];
type TestAlert = { message: string; buttons: { text: string; onPress(): void }[] };
type Host = {
  readonly base: string; readonly requests: string[]; readonly document: Document; href(): string;
  open(): Promise<void>; inspect(): ReturnType<PreparedWorkspaceUiStep['execute']>; prepare(command: Act): PreparedWorkspaceUiStep;
  render(): Promise<void>; update(options: Updates): Promise<void>; ready(): boolean; retake(): void;
  fill(label: string, value: string): void;
  inspectVersion(version: ReviewVersion): ReturnType<PreparedWorkspaceUiStep['execute']>;
  effect(command: Act, patch?: Partial<Extract<EffectControl['admission'], {kind:'assignment_draft_save'}>>): Promise<Awaited<ReturnType<PreparedWorkspaceUiStep['execute']>>>;
  review(command: Act): Promise<Awaited<ReturnType<PreparedWorkspaceUiStep['execute']>>>;
  holdRead(wait: Promise<void>): void;
  alert(): TestAlert | undefined;
  choose(label: string): Promise<void>;
  readonly writes: { path: string; method: string | undefined; body: Record<string, unknown> }[];
  readonly manualWrites: { endpoint: string; method?: string; body: Record<string, unknown> }[];
  readonly dismissals: string[];
};
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

async function mounted(variant: Variant, exercise: (host: Host) => Promise<void>, work?: {body: string; files?: AssignmentFile[]}) {
  const dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const teaching = variant === 'class' || variant === 'offering', academic = variant === 'offering' || variant === 'person';
  const type = variant === 'class' ? 'class_section_id' : variant === 'offering' ? 'offering_id' : variant === 'person' ? 'person_id' : 'student_id';
  const identity = variant === 'class' ? classId : variant === 'offering' ? offeringId : variant === 'person' ? childPerson : learner;
  const base = '/areas/messages/assignments?' + new URLSearchParams({ scope: variant, [type]: identity });
  const capability = teaching ? 'learning.assignments.manage' : variant === 'person' ? 'learning.assignments.view' : 'messages.view';
  const surface = { key: 'assignments:' + variant + ':' + identity, label: 'Assignments', href: base, capabilities: [capability], scopes: [{ kind: variant, id: identity }] };
  const catalog: WorkspaceUiCatalog = { revision: 'assignment-fixture', features: [{
    ...contributedAssignmentBrowse(feature, surface, !!work)!, authorization: { source: 'workspace_surface', capability_keys: [capability], scope_kinds: [variant] },
  }] };
  const manifest = { context: { time_zone: 'Asia/Kolkata' }, areas: [{ key: 'messages', surfaces: [surface] }], ui_features: catalog };
  const requests: string[] = [], fields = new Map<string, (value: string) => void>();
  const writes: Host['writes'] = [], manualWrites: Host['manualWrites'] = [], dismissals: string[] = [];
  const files = work?.files ?? [];
  let currentBody = work?.body ?? '', draftRevision = currentBody || files.length ? 1 : 0, attemptId: string | undefined, alert: TestAlert | undefined;
  let pausedRead = Promise.resolve();
  const manifestHash = () => digest(workControls.assignmentDraftManifest(currentBody, files));
  const learnerReceiptKey = variant === 'person' ? 'person_id' : 'student_id';
  const contextKind = academic ? 'learning_offering' : 'class_term';
  const claim = { thread_id: randomUUID(), root_id: randomUUID(), run_id: randomUUID(), call_id: randomUUID() };
  let href = initialHref, routeKey = randomUUID();
  let pageReady = true, detail: Updates['detail'] = 'ready', offeringReady = true, canTeach = true, workJournalReady = true;
  const runtime = createWorkspaceUiController({ current: () => ({ scope: 'live:learning-assignments', key: routeKey, href, eligible: true }),
    revision: randomUUID, sameHref: (a, b) => a === b });
  function useWorkspaceUiSurface(surfaceValue?: WorkspaceUiSurface | (() => WorkspaceUiSurface)) {
    const mounted = useRef<typeof surfaceValue>(undefined);
    useLayoutEffect(() => { mounted.current = surfaceValue; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => typeof mounted.current === 'function' ? mounted.current() : mounted.current), []);
  }
  const item = academic ? { ...published, class_section_id: null, context_kind: 'learning_offering', offering_id: offeringId } : published;
  const student = variant === 'person' ? null : { id: identity, name: privateName };
  const learnerIdentity = { id: identity, person_id: childPerson, name: privateName };
  function useApi(path: string | null, options?: { staleTime?: number; refetchInterval?: boolean }) {
    if (!path) return {};
    requests.push(path);
    if (path === '/api/v1/workspace') {
      assert.equal(options?.staleTime, Infinity);
      assert.equal(options?.refetchInterval, false);
      return { data: manifest };
    }
    if (path === '/api/v1/learning/offerings/' + offeringId + '/') return { isFetching: !offeringReady,
      data: { id: offeringId, name: 'Fixture course', revision: 1, enrollments: [], can_review: canTeach, can_publish: canTeach } };
    const url = new URL(path, 'https://fixture.test');
    assert.ok(url.pathname.startsWith('/api/v1/learning/assignments/'));
    const page = Number(url.searchParams.get('page') ?? 1);
    if (url.pathname === '/api/v1/learning/assignments/') {
      assert.equal(url.searchParams.get(type), identity);
      if (page === 2 && !pageReady) return { isPending: true };
      return { data: { context: teaching ? variant : 'learner', class_section: { id: classId, label: 'Private class' },
        offering: { id: offeringId, name: 'Fixture course' }, student, learner: learnerIdentity, can_create: teaching,
        page, has_more: page === 1, items: page === 1 ? teaching ? [{ ...item, id: draftId, state: 'draft', title: 'Private author draft' }, item] : [item]
          : [{ ...item, id: secondAssignment }] } };
    }
    if (detail === 'pending') return { isPending: true };
    if (detail === 'forbidden') return { isError: true, error: new Error('Fixture permission denied') };
    const id = url.pathname.split('/')[5];
    const exact = { ...item, id };
    if (teaching) return { data: { context: variant, item: exact, can_review: true,
      progress: { page, total: 5, submitted: 2, needs_review: 1, has_more: page === 1, items: [{ id: learner, name: privateName, status: 'submitted' }] } } };
    assert.equal(url.pathname, '/api/v1/learning/assignments/' + id + '/' + (variant === 'person' ? 'people/' : 'work/') + identity + '/');
    if (work) return { data: { context: 'learner', student, learner: learnerIdentity, item: exact,
      state: attemptId ? 'submitted' : draftRevision ? 'draft' : 'not_started',
      can_write: !attemptId && variant !== 'dependent', can_review: false, can_submit: !attemptId && variant !== 'dependent',
      draft: variant === 'dependent' ? null : { body: currentBody, revision: draftRevision, updated_at: draftRevision ? due : null },
      draft_manifest_hash: manifestHash(), files: variant === 'dependent' ? [] : files,
      attempts: attemptId ? [{ id: attemptId, attempt_number: 1, body: currentBody, submitted_at: due, manifest_hash: manifestHash(), files }] : [] } };
    return { data: { context: 'learner', student, learner: detail === 'wrong-person' ? { ...learnerIdentity, person_id: actor, id: actor } : learnerIdentity,
      item: exact, state: 'submitted', can_write: variant !== 'dependent', can_review: false, can_submit: false,
      draft: variant === 'dependent' ? null : { body: 'Previous saved private draft', revision: 7 }, files: [],
      attempts: [{ id: attempt, attempt_number: 1, body: 'Private submitted attempt', submitted_at: due, files: [] }] } };
  }
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const text = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const button = ({ title, onPress, disabled, children }: React.PropsWithChildren<{ title: string; onPress?: () => void; disabled?: boolean }>) =>
    React.createElement('button', { onClick: onPress, disabled }, title, children);
  const row = ({ title, detail: detailText, onPress }: { title: string; detail?: string; onPress?: () => void }) =>
    React.createElement(onPress ? 'button' : 'p', { onClick: onPress }, title, detailText);
  const field = ({ onChangeText, label, value }: { onChangeText: (value: string) => void; label: string; value: string }) => {
    fields.set(label, onChangeText); return React.createElement('input', { readOnly: true, 'aria-label': label, value });
  };
  const common: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: box, Text: box, AppState: { currentState: 'active' } },
    'expo-crypto': { randomUUID, CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: async (_kind: string, value: string) => digest(value) },
    '../auth/SessionProvider': { useSession: () => ({ status: 'authenticated', user: { id: actor }, schoolId: school, scopeKey: 'live:learning-assignments', environment: { mode: 'live' } }) },
    '../lib/query': { useApi }, '../lib/api': { getApiOrigin: () => 'https://fixture.test',
      apiFetch: async (path: string) => { await pausedRead; return useApi(path).data; } },
    '../ui/BackNavigation': { ScreenBack: button, useScreenExitGuard() {} }, '../ui/TemporalField': {},
    '../ui/components': { Button: button, Empty: text, Field: field, ListGroup: box, Loading: () => text({ title: 'Loading' }), Notice: text, Page: text, Row: row, Section: text },
    '../ui/DomainControls': { ControlButton: button, Disclosure: text, Facts: box, InfoDisclosure: text }, '../ui/theme': { useTheme: () => ({ colors: { ink: '#000' } }) },
    '../lib/back-policy': { sameCampusHref: (a: string, b: string) => a === b },
  };
  function load(code: string, deps: Record<string, unknown>) {
    const exports = {};
    runInNewContext(code, { exports, URLSearchParams, setTimeout, clearTimeout, require(name: string) { assert.ok(name in deps, 'Unexpected import ' + name); return deps[name]; } });
    return exports;
  }
  const offerings = load(offeringCode, { ...common, '@tanstack/react-query': {}, '../lib/learning-write': {}, '../lib/use-people-create': {},
    '../lib/learning-offering-policy': {}, './PeopleScreen': {}, '../lib/learning-academic-context': {}, './LearningCourseContext': {} });
  const screen = load(learningCode, { ...common, '@react-native-community/datetimepicker': {}, './LearningAssignmentHandovers': {},
    './LearningAssignmentComposer': {}, './LearningPractice': {}, './LearningWorkLink': {}, './LearningDiary': {},
    './LearningOfferings': offerings, './LearningElectiveChange': {}, './ResourcesScreen': { DomainText: box },
    '../lib/learning-session-policy': {}, '../lib/learning-authoring-policy': {}, '../lib/private-file': {},
    '../ui/Alert': { Alert: { alert: (_title: string, message: string, buttons: TestAlert['buttons']) => { alert = { message, buttons }; } } },
    '@tanstack/react-query': { useQueryClient: () => ({ setQueryData() {} }) },
    '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: () => manifest, assertWorkspaceManifestContext() {} },
    '../../../packages/contracts/src/workspace-ui-navigation': navigation, '../lib/workspace-ui-controls': controls,
    '../../../packages/contracts/src/workspace-ui-protocol': protocol,
    './LearningAssignmentBrowseControls': browsing, './LearningAssignmentWorkControls': workControls, '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ ready: workJournalReady, locked: !workJournalReady, isLocked: () => !workJournalReady,
      run: async (value: Host['manualWrites'][number]) => {
        assert.ok(work, 'Browsing cannot write.');
        manualWrites.push(value);
        return true;
      }, recover: () => assert.fail('Browsing cannot recover a write') }) },
  }) as typeof import('../src/features/LearningScreen');

  function manualNavigate(next: string) { href = next; routeKey = randomUUID(); }
  async function render() {
    await act(async () => root.render(href === initialHref ? text({ title: 'Attendance' }) :
      React.createElement(screen.LearningScreen, { href, onNavigate: manualNavigate })));
    runtime.sync();
  }
  runtime.registerNavigator((next, _signal, commit) => { commit(); manualNavigate(next); },
    (id, target) => navigation.workspaceUiOpenMatchesHref(id, target, catalog), () => catalog);
  let lease = runtime.capture()!;
  const studentScope = variant === 'dependent' || variant === 'self' ? learner : undefined;
  const admit = (command: WorkspaceUiCommand, version: ReviewVersion = work ? '5' : false) =>
    runtime.prepareCapabilityStep(command, lease, hash, studentScope, version)!;
  const commonClaim = () => ({ assignmentId: assignment, learnerId: identity, contextKind, expectedDraftRevision: draftRevision,
    expectedAssignmentRevision: item.revision, manifestHash: manifestHash() } as const);
  function record(path: string, options: RequestInit) {
    const body = JSON.parse(String(options.body)) as Record<string, unknown>;
    writes.push({ path, method: options.method, body });
    return body;
  }
  try {
    await render();
    await exercise({
      base, requests, writes, manualWrites, dismissals, document: dom.window.document, href: () => href, render, ready: () => runtime.ready(feature),
      alert: () => alert, holdRead: wait => { pausedRead = wait; },
      async choose(label) {
        const selected = alert?.buttons.find(button => button.text === label);
        assert.ok(selected);
        await act(async () => selected.onPress());
      },
      async open() {
        const opening = admit({ id: randomUUID(), kind: 'open', feature, href: base }).execute();
        await render();
        assert.equal((await opening).outcome.status, 'verified');
      },
      inspect: () => admit({ id: randomUUID(), kind: 'inspect', feature }).execute(),
      inspectVersion: version => admit({ id: randomUUID(), kind: 'inspect', feature }, version).execute(),
      prepare: command => admit({ ...command, id: randomUUID(), kind: 'act', feature }),
      async effect(command, overrides) {
        const step = admit({ ...command, id: randomUUID(), kind: 'act', feature });
        const response = dom.window.document.querySelector('input[aria-label="Your response"]') as HTMLInputElement;
        const effect: EffectControl = {
          admission: { kind: 'assignment_draft_save', commandId: randomUUID(), ...commonClaim(), bodyHash: digest(response.value), ...overrides },
          claim, send: async (path, options) => {
            currentBody = String(record(path, options).body);
            draftRevision++;
            return { id: assignment, [learnerReceiptKey]: identity, revision: draftRevision };
          },
        };
        let pending!: ReturnType<PreparedWorkspaceUiStep['execute']>;
        await act(async () => { pending = step.execute(effect); });
        return pending;
      },
      async review(command) {
        const step = admit({ ...command, id: randomUUID(), kind: 'act', feature });
        const review: ReviewControl = { review: { kind: 'assignment_submit', actionId: randomUUID(), attemptId: randomUUID(),
          expiresAt: new Date(Date.now()+60_000).toISOString(), ...commonClaim() }, claim,
          send: async (path, options) => {
            attemptId = String(record(path, options).attempt_id);
            draftRevision++;
            return { id: assignment, [learnerReceiptKey]: identity, revision: draftRevision, attempt_id: attemptId,
              attempt_number: 1, submitted_at: due, manifest_hash: manifestHash() };
          }, dismiss: async () => { dismissals.push('dismissed'); },
        };
        return step.execute(undefined, review);
      },
      retake() { runtime.takeOver(); lease = runtime.capture()!; },
      async update(next) {
        pageReady = next.pageReady ?? pageReady; offeringReady = next.offeringReady ?? offeringReady;
        canTeach = next.canTeach ?? canTeach; detail = next.detail ?? detail; workJournalReady = next.workJournalReady ?? workJournalReady;
        await render();
      },
      fill(label, value) { assert.ok(fields.has(label)); fields.get(label)!(value); },
    });
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, prior);
  }
}

test('mounted class assignment browsing waits for visible pages and exact detail while excluding private drafts and roster', async () => {
  await mounted('class', async host => {
    await host.open();
    const list = (await host.inspect()).workspace!;
    assert.deepEqual(list.controls.filter(control => control.kind === 'row').map(control => control.id), ['assignment-row-2']);
    assert.match(host.document.body.textContent ?? '', /Private author draft/);
    assert.doesNotMatch(JSON.stringify(list), /Private author draft|Private class/);
    await host.update({ pageReady: false });
    const advance = host.prepare({ controlId: 'assignment-next-page', observationRevision: list.revision });
    const page = advance.execute();
    await host.render();
    assert.equal(host.ready(), false);
    await host.update({ pageReady: true });
    const second = await page;
    assert.equal(second.outcome.status, 'verified');
    assert.notEqual(second.outcome.after?.owner.instance, advance.source.owner.instance);
    assert.match(JSON.stringify(second.workspace), /page 2/);
    const detail = host.prepare({ controlId: 'assignment-row-1', observationRevision: second.workspace!.revision });
    await host.update({ detail: 'pending' });
    const finish = detail.execute();
    await host.render();
    assert.equal(host.ready(), false);
    await host.update({ detail: 'ready' });
    const ready = await finish;
    assert.equal(ready.outcome.status, 'verified');
    assert.match(host.href(), new RegExp(secondAssignment));
    assert.match(JSON.stringify(ready.workspace), /2 of 5 submitted/);
    assert.doesNotMatch(JSON.stringify(ready.workspace), /Private Learner|Private instructions|Fixture Algebra|Learner work/);

    const back = host.prepare({ controlId: 'assignment-back', observationRevision: ready.workspace!.revision });
    host.retake();
    assert.equal((await back.execute()).outcome.status, 'stopped');
    assert.match(host.href(), new RegExp(secondAssignment));
  });
});

test('mounted learner scopes protect manual draft changes and refuse mismatched child or person results', async () => {
  for (const variant of ['self', 'dependent', 'person'] as const) await mounted(variant, async host => {
    await host.open();
    const list = (await host.inspect()).workspace!;
    const row = host.prepare({ controlId: 'assignment-row-1', observationRevision: list.revision });
    const opening = row.execute();
    await host.render();
    const detail = await opening;
    assert.equal(detail.outcome.status, 'verified');
    assert.equal(detail.outcome.after?.owner.definition.variant, variant);
    assert.doesNotMatch(JSON.stringify(detail), /Private Learner|Private instructions|Private submitted|Previous saved private draft/);
    assert.match(host.document.body.textContent ?? '', /Private submitted attempt/);
    if (variant !== 'dependent') {
      const back = host.prepare({ controlId: 'assignment-back', observationRevision: detail.workspace!.revision });
      let guarded!: ReturnType<PreparedWorkspaceUiStep['execute']>;
      await act(async () => { host.fill('Your response', 'Manual unsaved response'); guarded = back.execute(); });
      assert.equal((await guarded).outcome.status, 'blocked_before_dispatch');
      assert.notEqual(host.href(), host.base);
      assert.match(host.document.querySelector('input[aria-label="Your response"]')?.getAttribute('value') ?? '', /Manual unsaved response/);
    }
    await host.update({ detail: 'wrong-person' });
    assert.equal((await host.inspect()).outcome.status, 'blocked_before_dispatch');
  });
});

test('mounted offering browse waits for current teaching access and a denied destination does not verify', async () => {
  await mounted('offering', async host => {
    await host.open();
    const list = (await host.inspect()).workspace!;
    const before = host.prepare({ controlId: 'assignment-row-2', observationRevision: list.revision });
    await host.update({ offeringReady: false });
    assert.equal((await before.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(host.href(), host.base);
    await host.update({ offeringReady: true });
    const after = host.prepare({ controlId: 'assignment-row-2', observationRevision: (await host.inspect()).workspace!.revision });
    await host.update({ detail: 'forbidden' });
    const opening = after.execute();
    await host.render();
    const denied = await opening;
    assert.notEqual(denied.outcome.status, 'verified');
    assert.equal(denied.workspace, undefined);
    assert.match(host.document.body.textContent ?? '', /Assignment unavailable/);
    await host.update({ canTeach: false });
    assert.equal(host.ready(), false);
  });
});

async function openOwnWork(host: Host) {
  await host.open();
  const list = (await host.inspect()).workspace!;
  const opening = host.prepare({ controlId: 'assignment-row-1', observationRevision: list.revision }).execute();
  await host.render();
  const ready = await opening;
  assert.equal(ready.outcome.status, 'verified');
  return ready.workspace!;
}

test('learner writing destination waits for the retained journal before publishing its first action observation', async () => {
  await mounted('self', async host => {
    await host.open();
    const list = (await host.inspect()).workspace!;
    await host.update({ workJournalReady: false });
    const opening = host.prepare({ controlId: 'assignment-row-1', observationRevision: list.revision }).execute();
    await host.render();
    assert.equal(host.ready(), false);
    assert.match(host.document.body.textContent ?? '', /Your private draft/);
    await host.update({ workJournalReady: true });
    const exact = await opening;
    assert.equal(exact.outcome.status, 'verified');
    assert.ok(exact.workspace?.controls.find(control => control.id === 'assignment-response')?.enabled);
    assert.equal(host.writes.length, 0);
  }, { body: '' });
  await mounted('dependent', async host => {
    await host.update({ workJournalReady: false });
    const exact = await openOwnWork(host);
    assert.ok(!exact.controls.some(control => control.id === 'assignment-response'));
  }, { body: '' });
});

test('assignment draft stages a private verbatim response and saves exactly once through the owning learner PUT', async () => {
  await mounted('self', async host => {
    await openOwnWork(host);
    const older = await host.inspectVersion('4');
    assert.ok(!older.workspace?.controls.some(control => control.id === 'assignment-response'));
    const list = (await host.inspect()).workspace!;
    const response = 'My private exact response\n' + 'with substantial detail. '.repeat(20);
    const setting = host.prepare({ controlId: 'assignment-response', observationRevision: list.revision, value: response });
    let edited!: ReturnType<PreparedWorkspaceUiStep['execute']>;
    await act(async () => { edited = setting.execute(); });
    const local = await edited;
    assert.equal(local.outcome.status, 'verified');
    assert.deepEqual(local.outcome.after?.values['assignment-response'], { kind: 'matches_requested_value', matches: true });
    assert.equal(local.workspace?.controls.find(control => control.id === 'assignment-response')?.enabled, false);
    assert.equal(local.workspace?.controls.find(control => control.id === 'save-assignment-draft')?.enabled, true);
    assert.equal((host.document.querySelector('input[aria-label="Your response"]') as HTMLInputElement).disabled, false);
    assert.doesNotMatch(JSON.stringify(local.workspace), /private exact response|substantial detail/);
    assert.equal(host.writes.length, 0);
    const persisted = await host.effect({ controlId: 'save-assignment-draft', observationRevision: local.workspace!.revision }, { bodyHash: digest(response) });
    assert.equal(persisted.outcome.status, 'verified');
    assert.equal(host.writes.length, 1);
    assert.equal(host.writes[0]!.method, 'PUT');
    assert.match(host.writes[0]!.path,/\/work\//);
    assert.equal(host.writes[0]!.body.body, response);
    assert.equal(host.writes[0]!.body.expected_revision, 0);
    assert.equal(host.writes[0]!.body.expected_assignment_revision, 5);
    assert.match(JSON.stringify(host.writes[0]!.body.workspace_effect), /call_id/);
    assert.doesNotMatch(JSON.stringify(persisted.workspace), /private exact response|substantial detail/);
  }, { body: '' });
});

test('manual assignment edit during a fresh save read cannot be overwritten or sent', async () => {
  await mounted('self', async host => {
    const detail = await openOwnWork(host);
    let editing!: ReturnType<PreparedWorkspaceUiStep['execute']>;
    await act(async () => { editing = host.prepare({ controlId: 'assignment-response', observationRevision: detail.revision, value: 'An Assistant draft' }).execute(); });
    const local = await editing;
    let release!: () => void;
    host.holdRead(new Promise<void>(resolve => { release = resolve; }));
    const saving = host.effect({ controlId: 'save-assignment-draft', observationRevision: local.workspace!.revision });
    await new Promise<void>(resolve => setImmediate(resolve));
    await act(async () => { host.fill('Your response', 'Newer manual response'); release(); });
    assert.equal((await saving).outcome.status, 'blocked_before_dispatch');
    assert.equal(host.writes.length, 0);
    assert.equal((host.document.querySelector('input[aria-label="Your response"]') as HTMLInputElement).value, 'Newer manual response');
  }, { body: '' });
});

test('assignment submission preserves exact saved files and stays behind human confirmation', async () => {
  const file: AssignmentFile = { id: randomUUID(), original_name: 'Private supporting work.pdf', sha256: 'a'.repeat(64), size_bytes: 10, content_type: 'application/pdf' };
  const saved = 'Saved learner response';
  await mounted('person', async host => {
    const detail = await openOwnWork(host);
    assert.ok(!detail.controls.some(control => control.label === 'Submit assignment'));
    assert.ok(detail.controls.find(control => control.id === 'review-submit-assignment')?.enabled);
    assert.doesNotMatch(JSON.stringify(detail), /Saved learner response|Private supporting work/);
    const staged = await host.review({ controlId: 'review-submit-assignment', observationRevision: detail.revision });
    assert.equal(staged.outcome.status, 'awaiting_input');
    assert.equal(host.alert(), undefined);
    assert.ok(staged.presentReview);
    const shown = staged.presentReview();
    assert.match(host.alert()!.message, /Saved learner response[\s\S]*1 attached files/);
    await host.choose('Keep editing');
    await shown;
    assert.deepEqual(host.dismissals, ['dismissed']);
    assert.equal(host.writes.length, 0);
    const current = (await host.inspect()).workspace!;
    const fresh = await host.review({ controlId: 'review-submit-assignment', observationRevision: current.revision });
    assert.ok(fresh.presentReview);
    const confirm = fresh.presentReview();
    await host.choose('Submit assignment');
    await host.choose('Submit assignment');
    await confirm;
    assert.equal(host.writes.length, 1);
    assert.equal(host.writes[0]!.method, 'POST');
    assert.match(host.writes[0]!.path,/\/people\/.+\/submit\/$/);
    assert.equal(host.writes[0]!.body.expected_manifest_hash, digest(workControls.assignmentDraftManifest(saved, [file])));
    assert.equal(host.writes[0]!.body.expected_revision, 1);
    assert.ok(!('body' in host.writes[0]!.body) && !('files' in host.writes[0]!.body));
    await host.render();
    assert.match(host.document.body.textContent ?? '', /Submitted · Awaiting the named reviewer/);
  }, { body: saved, files: [file] });
});

test('assignment draft save preserves an existing attachment and binds the original manifest', async () => {
  const file: AssignmentFile = { id: randomUUID(), original_name: 'Private diagram.pdf', sha256: 'b'.repeat(64), size_bytes: 17, content_type: 'application/pdf' };
  await mounted('person', async host => {
    const detail = await openOwnWork(host);
    const response = 'Exact text for the attached diagram';
    let pending!: ReturnType<PreparedWorkspaceUiStep['execute']>;
    await act(async () => {
      pending = host.prepare({ controlId: 'assignment-response', observationRevision: detail.revision, value: response }).execute();
    });
    const edited = await pending;
    assert.equal(edited.outcome.status, 'verified');
    const saved = await host.effect({ controlId: 'save-assignment-draft', observationRevision: edited.workspace!.revision });
    assert.equal(saved.outcome.status, 'verified');
    assert.equal(host.writes.length, 1);
    const request = host.writes[0]!;
    assert.equal(request.body.expected_revision, 1);
    assert.equal(request.body.expected_manifest_hash, digest(workControls.assignmentDraftManifest('', [file])));
    assert.ok(!('files' in request.body));
    assert.match(host.document.body.textContent ?? '', /Private diagram.pdf/);
    assert.doesNotMatch(JSON.stringify(saved.workspace), /Private diagram/);
  }, { body: '', files: [file] });
});

test('learner assignment confirmation stops after takeover and dependent owners never register edit or submit', async () => {
  await mounted('self', async host => {
    const current = await openOwnWork(host);
    const staged = await host.review({ controlId: 'review-submit-assignment', observationRevision: current.revision });
    assert.ok(staged.presentReview);
    const confirming = staged.presentReview();
    host.retake();
    await confirming;
    await host.choose('Submit assignment');
    assert.equal(host.writes.length, 0);
  }, { body: 'Current saved response' });
  await mounted('dependent', async host => {
    const current = await openOwnWork(host);
    assert.ok(!current.controls.some(control => ['assignment-response','save-assignment-draft','review-submit-assignment'].includes(control.id)));
  }, { body: 'Protected from dependent viewer' });
});

test('manual assignment submission still uses the ordinary retained writer after the visible confirmation', async () => {
  await mounted('self', async host => {
    await openOwnWork(host);
    const review = Array.from(host.document.querySelectorAll('button')).find(button => button.textContent === 'Review & submit attempt');
    assert.ok(review);
    await act(async () => review.click());
    assert.match(host.alert()!.message, /Saved by the learner/);
    assert.equal(host.manualWrites.length, 0);
    await host.choose('Submit assignment');
    assert.equal(host.manualWrites.length, 1);
    const action = host.manualWrites[0]!;
    assert.match(action.endpoint,/\/work\/.+\/submit\/$/);
    assert.equal(action.body.expected_revision, 1);
    assert.ok(protocol.workspaceUiId(action.body.attempt_id));
    assert.ok(!('workspace_review' in action.body));
    assert.equal(host.writes.length, 0);
  }, { body: 'Saved by the learner' });
});
