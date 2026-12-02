import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { relationshipDiary } from '../../backend/src/workspace/workspace-ui-features/diary';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import * as protocol from '../../packages/contracts/src/workspace-ui-protocol';
import { workspaceUiFeatureForRoute, workspaceUiOpenMatchesHref } from '../../packages/contracts/src/workspace-ui-navigation';
import * as controls from '../src/lib/workspace-ui-controls';
import * as diaryPolicy from '../src/lib/learning-diary-policy';
import { createWorkspaceUiController, type PreparedWorkspaceUiStep, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };

test('mounted Diary waits for the exact learner detail and verifies only admitted v2 completion and reopening', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const learner = randomUUID(), school = randomUUID(), date = '2026-12-02', start = '/today';
  const base = `/areas/messages/diary?scope=dependent&student_id=${learner}`;
  const feature = 'messages.diary.0123456789abcdef';
  const catalog: WorkspaceUiCatalog = { revision: 'fixture-diary', features: [{
    ...relationshipDiary(feature, base, 'Learner diary', 'dependent'),
    authorization: { source: 'workspace_surface', capability_keys: ['learning.work.view'], scope_kinds: ['dependent'] },
  }] };
  let item = { id: randomUUID(), title: 'Practice fractions', item_type: 'homework', item_type_label: 'Homework', date, completed: false,
    published_at: `${date}T07:00:00.000Z`, author_name: 'Teacher', body: 'Private lesson text', notes: [], completion_revision: null as string | null, requires_acknowledgement:false, acknowledged:false, acknowledgement_source_revision:'a'.repeat(64) };
  const listHref = `${base}&date=${date}`, detailHref = `${listHref}&diary_item=${item.id}`;
  const reads: string[] = [];
  const alerts: { title:string; buttons:{text:string; onPress():void}[] }[] = [];
  const sends: { path: string; method: string | undefined; body: unknown }[] = [];
  let href = start, key = randomUUID(), detailReady = false, detailReadFails = false, manualLocked = false, manualWrites = 0, refreshedDetail = 0;
  let setDraft: (value: string) => void, draft = '';
  const runtime = createWorkspaceUiController({
    current: () => ({ eligible: true, scope: 'live:diary-fixture', href, key }), revision: randomUUID, sameHref: (a, b) => a === b,
  });
  function useWorkspaceUiSurface(surface?: WorkspaceUiSurface) {
    const mounted = useRef<WorkspaceUiSurface | undefined>(undefined);
    useLayoutEffect(() => { mounted.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => mounted.current), []);
  }
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const Button = ({ title, onPress, disabled }: { title: string; onPress(): void; disabled: boolean }) => React.createElement('button', { onClick: onPress, disabled }, title);
  const Field = ({ onChangeText, value }: { onChangeText(value: string): void; value: string }) => {
    setDraft = onChangeText;
    draft = value;
    return React.createElement('input', { value, readOnly: true });
  };
  const storage = { getItemAsync: () => Promise.resolve(null) };
  const mocks: Record<string, unknown> = {
    '../../../packages/contracts/src/workspace-ui-protocol': protocol,
    '../ui/Alert': { Alert: { alert: (title:string,_body:string,buttons:{text:string;onPress():void}[]) => { alerts.push({title,buttons}); } } },
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: box, Text: box, Switch: box },
    'expo-crypto': { randomUUID, CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: () => Promise.resolve('fixture') },
    '../lib/device-storage': storage, '../auth/SessionProvider': { useSession: () => ({ user: { id: 'actor' }, schoolId: school, scopeKey: 'live:diary-fixture', environment: { mode: 'live' } }) },
    '../lib/api': { getApiOrigin: () => 'https://fixture.example', captureApiContext: () => ({ assertCurrent() {} }) },
    '../lib/query': { useApi: (path: string | null) => {
      if (!path) return {};
      reads.push(path);
      assert.equal(new URL(path, 'https://fixture.example').searchParams.get('student_id'), learner);
      if (path.startsWith('/api/v1/screens/parent/diary/')) return { data: { student: { id: learner }, date, items: [item], schedule: [] }, refetch: async () => ({}) };
      assert.equal(path, `/api/v1/diary/${item.id}/?student_id=${learner}`);
      return detailReady ? { data: item, async refetch() {
        refreshedDetail++;
        if (detailReadFails) throw new Error('Fresh detail read unavailable.');
        return { data: item };
      } } : { isPending: true };
    } },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ locked: false, isLocked: () => manualLocked, run: () => { manualWrites++; } }) },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/learning-diary-policy': diaryPolicy, '../lib/learning-authoring-policy': {},
    '../lib/workspace-ui-controls': controls, '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface },
    '../ui/components': { Button, Empty: box, Field, Loading: box, Notice: box, Page: box, Row: box, Section: box },
    '../ui/DomainControls': { ControlButton: box, Disclosure: box, SegmentedControl: box },
    '../ui/BackNavigation': { ScreenBack: box, useCampusNavigation: () => ({ onNavigate: () => assert.fail('Use the current navigation lease') }), useScreenExitGuard() {} },
    '../ui/TemporalField': { TemporalField: box }, '../ui/theme': { useTheme: () => ({ colors: {} }) },
  };
  const source = readFileSync(new URL('../src/features/LearningDiary.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const exports = {} as typeof import('../src/features/LearningDiary');
  runInNewContext(code, { exports, URLSearchParams, setTimeout, clearTimeout, require(name: string) { assert.ok(name in mocks, `Unexpected Diary import: ${name}`); return mocks[name]; } });
  const render = () => act(async () => root.render(href === start ? React.createElement('div') :
    React.createElement(exports.LearningPersonalDiary, {
      href, date, studentId: learner, self: false, workspaceFeature: workspaceUiFeatureForRoute(catalog, 'diary-relationship', href)?.feature_id,
    })));
  runtime.registerNavigator((next, _signal, commit) => { commit(); href = next; key = randomUUID(); },
    (id, route) => workspaceUiOpenMatchesHref(id, route, catalog), () => catalog);
  try {
    await render();
    const lease = runtime.capture()!;
    const open = runtime.execute({ id: randomUUID(), kind: 'open', feature, href: listHref }, lease);
    await render();
    runtime.sync();
    const listing = await open;
    assert.equal(listing.status, 'applied');
    assert.equal(listing.observation?.controls.find(control => control.id === 'diary-item-1')?.label, item.title);
    const openItem = runtime.execute({
      id: randomUUID(), kind: 'act', feature, controlId: 'diary-item-1', observationRevision: listing.observation!.revision,
    }, lease);
    await render();
    runtime.sync();
    assert.equal(href, detailHref);
    assert.equal(runtime.ready(feature), false);
    detailReady = true;
    await render();
    runtime.sync();
    const detail = await openItem;
    assert.equal(detail.status, 'applied');
    assert.ok(reads.includes(`/api/v1/diary/${item.id}/?student_id=${learner}`));
    assert.doesNotMatch(JSON.stringify(detail.observation), /Private lesson text|complete-homework/);
    const put = await runtime.execute({
      id: randomUUID(), kind: 'act', feature, controlId: 'complete-homework', observationRevision: detail.observation!.revision,
    }, lease);
    assert.equal(put.status, 'blocked');
    assert.equal(manualWrites, 0);

    const scope = 'a'.repeat(64), managedLease = runtime.capture()!;
    assert.equal(runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature }, managedLease, scope, randomUUID()), undefined);
    const inspect = async () => {
      const result = await runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature }, managedLease, scope, learner)!.execute();
      assert.equal(result.outcome.status, 'verified');
      return result.workspace!;
    };
    const prepare = (observationRevision: string, controlId = 'complete-homework') => runtime.prepareCapabilityStep({
      id: randomUUID(), kind: 'act', feature, controlId, observationRevision,
    }, managedLease, scope, learner)!;
    type Dispatch = NonNullable<Parameters<PreparedWorkspaceUiStep['execute']>[0]>;
    const admitted = (completionRevision = item.completion_revision): Dispatch => {
      const commandId = randomUUID(), expectedCompleted = item.completed;
      return {
        admission: { kind: 'homework_completion', commandId, expectedCompleted, completionRevision },
        claim: { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() },
        async send(path, init) {
          sends.push({ path, method: init.method, body: JSON.parse(String(init.body)) });
          item = { ...item, completed: !expectedCompleted, completion_revision: randomUUID() };
          return { item_id: item.id, student_id: learner, completed: item.completed, command_id: commandId, receipt_id: randomUUID() };
        },
      };
    };
    const initial = await inspect();
    assert.equal(initial.controls.find(control => control.id === 'complete-homework')?.enabled, true);
    const changedDraft = prepare(initial.revision);
    await act(async () => setDraft('Keep this unsent note'));
    const guarded = await changedDraft.execute(admitted());
    assert.equal(guarded.outcome.status, 'blocked_before_dispatch');
    assert.equal(draft, 'Keep this unsent note');
    await act(async () => setDraft(''));

    const stale = prepare((await inspect()).revision);
    item = { ...item, completion_revision: randomUUID() };
    await render();
    assert.equal((await stale.execute(admitted())).outcome.status, 'blocked_before_dispatch');
    const busy = prepare((await inspect()).revision);
    manualLocked = true;
    assert.equal((await busy.execute(admitted())).outcome.status, 'blocked_before_dispatch');
    manualLocked = false;
    const mismatch = prepare((await inspect()).revision);
    assert.equal((await mismatch.execute(admitted(randomUUID()))).outcome.status, 'blocked_before_dispatch');
    assert.equal(sends.length, 0);

    const complete = prepare((await inspect()).revision), completionAdmission = admitted();
    assert.equal(complete.effect, 'monitored_effect');
    let running!: ReturnType<PreparedWorkspaceUiStep['execute']>;
    await act(async () => { running = complete.execute(completionAdmission); });
    const completion = await running;
    assert.equal(completion.outcome.status, 'verified');
    assert.equal(completion.workspace?.controls.find(control => control.id === 'diary-detail')?.value, 'Reported complete');
    assert.doesNotMatch(JSON.stringify(completion), /Private lesson text|Keep this unsent note|completion_revision/);
    assert.ok([...dom.window.document.querySelectorAll('button')].some(button => button.textContent === 'Undo reported completion'));
    assert.deepEqual(await complete.execute(completionAdmission), completion);
    assert.deepEqual(sends, [{ path: `/api/v1/homework/${item.id}/complete/`, method: 'POST', body: {
      student_id: learner, command: { command_id: completionAdmission.admission.commandId }, workspace_admission: completionAdmission.claim,
    } }]);

    const reopen = prepare(completion.workspace!.revision, 'reopen-homework'), reopeningAdmission = admitted();
    await act(async () => { running = reopen.execute(reopeningAdmission); });
    const reopened = await running;
    assert.equal(reopened.outcome.status, 'verified');
    assert.equal(reopened.workspace?.controls.find(control => control.id === 'diary-detail')?.value, 'To do');
    assert.deepEqual(sends[1], { path: `/api/v1/homework/${item.id}/complete/?student_id=${learner}`, method: 'DELETE', body: {
      command: { command_id: reopeningAdmission.admission.commandId }, workspace_admission: reopeningAdmission.claim,
    } });
    assert.equal(refreshedDetail, 2);
    const stopped = prepare(reopened.workspace!.revision);
    runtime.takeOver();
    assert.equal((await stopped.execute(admitted())).outcome.status, 'stopped');
    assert.equal(sends.length, 2);
    const manual = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Report completed')!;
    await act(async () => manual.click());
    assert.equal(manualWrites, 1);

    const renewed = runtime.capture()!;
    const fresh = await runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature }, renewed, scope, learner)!.execute();
    const readFailure = runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'act', feature, controlId: 'complete-homework',
      observationRevision: fresh.workspace!.revision }, renewed, scope, learner)!;
    detailReadFails = true;
    await act(async () => { running = readFailure.execute(admitted()); });
    assert.deepEqual((await running).outcome, { status: 'uncertain', execution: 'finished', verification: 'inconclusive' });
    assert.equal(sends.length, 3);
    assert.equal(refreshedDetail, 3);

    detailReadFails = false;
    item = { ...item, item_type:'announcement', item_type_label:'Announcement', requires_acknowledgement:true, title:'Fixture Diary update' };
    await render();
    const reviewLease = runtime.capture()!;
    const observed = await runtime.prepareCapabilityStep({ id:randomUUID(),kind:'inspect',feature },reviewLease,scope,learner,true)!.execute();
    const proposed = runtime.prepareCapabilityStep({ id:randomUUID(),kind:'act',feature, controlId:'review-acknowledge-diary',
      observationRevision:observed.workspace!.revision },reviewLease,scope,learner,true)!;
    const review = { kind:'diary_acknowledgement' as const, actionId:randomUUID(), itemId:item.id, studentId:learner,
      sourceRevision:item.acknowledgement_source_revision, expiresAt:new Date(Date.now()+60_000).toISOString() };
    const claim = { root_id:randomUUID(),thread_id:randomUUID(),run_id:randomUUID(),call_id:randomUUID() };
    let dismissed = 0;
    const staged = await proposed.execute(undefined,{
      review, claim, async dismiss(){ dismissed++; },
      async send(path,init){
        sends.push({path,method:init.method ?? 'POST',body:JSON.parse(String(init.body))});
        item={...item,acknowledged:true};
        return {id:randomUUID()};
      },
    });
    assert.equal(staged.outcome.status,'awaiting_input');
    assert.equal(alerts.length,0);
    assert.equal(sends.length,3);
    const confirm = staged.presentReview!();
    assert.equal(alerts[0]?.title,'Acknowledge this Diary update?');
    assert.equal(sends.length,3);
    await act(async()=>alerts[0]!.buttons.find(button=>button.text==='Acknowledge')!.onPress());
    await confirm;
    assert.equal(dismissed,0);
    assert.deepEqual(sends[3],{path:`/api/v1/diary/${item.id}/acknowledge/`,method:'POST',body:{
      student_id:learner,request_id:review.actionId,workspace_review:claim,
    }});
    assert.doesNotMatch(JSON.stringify(staged), /aaaaaaaaaaaaaaaaaaaaaaaaaa|Private lesson text/);
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, prior);
    dom.window.close();
  }
});
