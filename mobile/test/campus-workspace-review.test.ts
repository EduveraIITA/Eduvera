import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import type { WorkspaceUiReviewAction, WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';
import * as controls from '../src/lib/workspace-ui-controls';
import { createAlertQueue } from '../src/ui/alert-queue';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };

test('mounted campus review keeps manual retries and binds Interactive confirmation to the current draft', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const alerts = createAlertQueue();
  const createdSchool = randomUUID();
  const selected: string[] = [];
  const sent: Array<{ name: string; request_id: string }> = [];
  let surface: WorkspaceUiSurface | undefined;
  let editName: (value: string) => void = () => { assert.fail('The campus field did not mount'); };
  let notifyAppState: (state: string) => void = () => { assert.fail('The AppState listener did not mount'); };
  let focused = true;
  let sourceKey = '';
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const blank = () => null;
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: box, Text: box,
      AppState: { addEventListener(_event: string, listener: typeof notifyAppState) { notifyAppState = listener; return { remove() {} }; } } },
    'expo-router': { useIsFocused: () => focused }, 'expo-crypto': { randomUUID }, '../ui/Alert': { Alert: alerts },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'fixture' }, status: 'authenticated', scopeKey: 'fixture:live',
      environment: { mode: 'live' }, memberships: [], selectSchool(id: string) { selected.push(id); return Promise.resolve(); } }) },
    '../ui/components': { Page: box, Section: box, ListGroup: box, Row: blank, Empty: blank, Notice: blank,
      Button: ({ title, onPress, busy, disabled }: { title: string; onPress(): void; busy?: boolean; disabled?: boolean }) =>
        React.createElement('button', { onClick: onPress, disabled: busy || disabled }, title),
      Field: ({ label, onChangeText }: { label: string; onChangeText(value: string): void }) => {
        editName = onChangeText; return React.createElement('label', null, label);
      },
    },
    '../ui/use-page-reveal': { usePageReveal: () => ({ reveal() {} }) }, '../ui/DomainControls': {},
    '../ui/theme': { useTheme: () => ({ colors: {} }) }, './AccountPreferences': {},
    '../ui/BackNavigation': { ScreenBack: blank, useScreenExitGuard() {}, useCampusNavigation: () => ({}) },
    '../ui/CopilotProvider': { useCopilotAction() {}, useCopilotActiveAction: () => false, useCopilotTarget: () => () => {}, useCopilotTakeOver: () => () => {} },
    '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface(value: WorkspaceUiSurface) { surface = value; }, useWorkspaceUi: () => ({ takeOver() {} }) },
    '../lib/workspace-ui-controls': controls,
    '../lib/use-operation-context': { useOperationContext(source: string) {
      sourceKey = source; return () => () => assert.equal(sourceKey, source, 'The operation owner changed');
    } },
    '../auth/account-return': { accountReturnTitle: () => '', safeAccountReturnTarget: () => null }, '../auth/auth-entry': {},
    '../auth/AccountSecurityScreen': {}, '../lib/account-profile': { accountSection: () => 'campuses', accountProfileHref: () => '/more/account' },
    './account/ProfileOverview': {}, './account/PersonalDetails': {}, '../lib/query': { useApi: () => ({ isSuccess: true, data: { count: 1, limit: 10 }, refetch() {} }) },
    '../lib/api': { getApiOrigin: () => 'https://fixture.example', apiFetch(path: string, request: RequestInit) {
      assert.equal(path, '/api/v1/onboarding/workspaces/'); assert.equal(request.method, 'POST');
      sent.push(JSON.parse(String(request.body)));
      return sent.length === 1 ? Promise.reject(new Error('Response lost')) : Promise.resolve({ school_id: createdSchool });
    } },
  };
  const tsx = readFileSync(new URL('../src/features/AccountScreen.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(tsx, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {} as typeof import('../src/features/AccountScreen');
  runInNewContext(code, { exports, URL, setTimeout, clearTimeout, require(name: string) { assert.ok(name in mocks, name); return mocks[name]; } });
  const press = async (title: string) => {
    const button = [...dom.window.document.querySelectorAll('button')].find(element => element.textContent === title);
    assert.ok(button && !button.disabled, title); await act(async () => button.click());
  };
  const action = { signal: new AbortController().signal, callId: randomUUID(), observationRevision: randomUUID(),
    assertCurrent() {}, navigate: () => false };
  const renderCampus = () => act(async () => root.render(React.createElement(exports.AccountScreen, { href: '/more/account/campuses', onNavigate() {} })));
  try {
    await renderCampus();
    await act(async () => assert.equal(surface?.controls.find(control => control.id === 'start-campus-form')?.run?.(undefined, action), true));
    await act(async () => assert.equal(surface?.controls.find(control => control.id === 'campus-name')?.run?.('North Campus', action), true));
    assert.deepEqual(Array.from(surface?.controls ?? [], control => control.id), ['campus-create-form', 'campus-name', 'review-create-campus']);
    await press('Create campus');
    const old = alerts.current()!;
    assert.match(old.message ?? '', /North Campus/);
    await act(async () => editName('South Campus'));
    await act(async () => editName('North Campus'));
    await act(async () => alerts.choose(old.id, 1));
    assert.equal(sent.length, 0);

    await press('Create campus');
    const backgrounded = alerts.current()!;
    await act(async () => { notifyAppState('background'); notifyAppState('active'); });
    await act(async () => alerts.choose(backgrounded.id, 1));
    assert.equal(sent.length, 0);

    await press('Create campus');
    const blurred = alerts.current()!;
    focused = false;
    await renderCampus();
    focused = true;
    await renderCampus();
    await act(async () => alerts.choose(blurred.id, 1));
    assert.equal(sent.length, 0);

    await press('Create campus');
    const current = alerts.current()!;
    await act(async () => old.options.onDismiss?.());
    assert.equal(sent.length, 0);
    await act(async () => alerts.choose(current.id, 1));
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.name, 'North Campus');
    await act(async () => current.buttons[1]?.onPress?.());
    assert.equal(sent.length, 1);
    await press('Retry campus setup');
    assert.deepEqual(sent[1], sent[0]);
    assert.deepEqual(selected, [createdSchool]);

    await press('Cancel');
    await act(async () => assert.equal(surface?.controls.find(control => control.id === 'start-campus-form')?.run?.(undefined, action), true));
    await act(async () => assert.equal(surface?.controls.find(control => control.id === 'campus-name')?.run?.('East Campus', action), true));
    const workspaceWrites: unknown[] = [];
    let dismissals = 0;
    const controller = new AbortController();
    const review: WorkspaceUiReviewAction = {
      review: { kind: 'campus_creation', actionId: randomUUID(), name: 'East Campus', expiresAt: new Date(Date.now() + 60_000).toISOString() },
      claim: { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() },
      signal: controller.signal,
      assertCurrent() { assert.equal(controller.signal.aborted, false); },
      async send(path, init) {
        assert.equal(path, '/api/v1/onboarding/workspaces/');
        assert.equal(init.method, 'POST');
        workspaceWrites.push(JSON.parse(String(init.body)));
        return { school_id: createdSchool };
      },
      async dismiss() { dismissals++; },
    };
    const binding = surface?.controls.find(control => control.id === 'review-create-campus');
    assert.equal(binding?.run, undefined);
    assert.equal(binding?.stageReview?.({ ...review, review: { ...review.review, kind:'campus_creation', name: 'Changed Campus' } }), undefined);
    const stage = binding?.stageReview?.(review);
    assert.ok(stage);
    assert.equal(alerts.current(), null);
    let pendingConfirmation!: ReturnType<typeof stage>;
    await act(async () => { pendingConfirmation = stage(); });
    const pendingAlert = alerts.current()!;
    assert.match(pendingAlert.message ?? '', /East Campus/);
    assert.equal(workspaceWrites.length, 0);
    await act(async () => alerts.choose(pendingAlert.id, 0));
    assert.equal(await pendingConfirmation, undefined);
    assert.equal(dismissals, 1);
    assert.equal(workspaceWrites.length, 0);

    const abortStage = binding?.stageReview?.(review);
    assert.ok(abortStage);
    await act(async () => { pendingConfirmation = abortStage(); });
    const stoppedReview = alerts.current()!;
    await act(async () => controller.abort());
    await act(async () => alerts.choose(stoppedReview.id, 1));
    assert.equal(await pendingConfirmation, undefined);
    assert.equal(workspaceWrites.length, 0);

    const next = new AbortController();
    const accepted: WorkspaceUiReviewAction = { ...review, review: { ...review.review, actionId: randomUUID() },
      signal: next.signal, assertCurrent() { assert.equal(next.signal.aborted, false); } };
    const acceptedStage = binding?.stageReview?.(accepted);
    assert.ok(acceptedStage);
    await act(async () => { pendingConfirmation = acceptedStage(); });
    const acceptedAlert = alerts.current()!;
    await act(async () => alerts.choose(acceptedAlert.id, 1));
    await act(async () => acceptedAlert.buttons[1]?.onPress?.());
    assert.deepEqual(workspaceWrites, [{ request_id: accepted.review.actionId, name: 'East Campus', workspace_review: accepted.claim }]);
    assert.equal(sent.length, 2);
    assert.deepEqual(selected, [createdSchool]);
    const handoff = await pendingConfirmation;
    assert.ok(handoff);
    await act(async () => handoff());
    assert.deepEqual(selected, [createdSchool, createdSchool]);

    await act(async () => assert.equal(surface?.controls.find(control => control.id === 'start-campus-form')?.run?.(undefined, action), true));
    await act(async () => assert.equal(surface?.controls.find(control => control.id === 'campus-name')?.run?.('West Campus', action), true));
    const lost: WorkspaceUiReviewAction = { ...accepted, review: { ...accepted.review, kind:'campus_creation', name: 'West Campus', actionId: randomUUID() },
      async send() { throw new Error('Owning response lost'); } };
    const lostStage = surface?.controls.find(control => control.id === 'review-create-campus')?.stageReview?.(lost);
    assert.ok(lostStage);
    let lostOutcome!: Promise<unknown>;
    await act(async () => { lostOutcome = lostStage().catch(cause => cause); });
    await act(async () => alerts.choose(alerts.current()!.id, 1));
    assert.match(String(await lostOutcome), /Owning response lost/);
    assert.equal(surface?.controls.find(control => control.id === 'campus-name')?.value, 'West Campus');
    assert.equal(surface?.controls.some(control => control.id === 'review-create-campus'), false);
    assert.equal(sent.length, 2);
    assert.deepEqual(selected, [createdSchool, createdSchool]);
    await act(async () => editName('Updated draft'));
    assert.equal(surface?.controls.find(control => control.id === 'campus-name')?.value, 'Updated draft');
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, prior);
    dom.window.close();
  }
});
