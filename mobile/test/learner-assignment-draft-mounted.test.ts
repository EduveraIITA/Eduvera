import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import type { AssignmentWork } from '../../packages/contracts/src/wire/features/learning/assignmentApi';
import * as assignmentResponse from '../../packages/contracts/src/assignment-response';
import * as assignmentInput from '../src/features/assignment-work-input';
import * as temporal from '../src/lib/browser-temporal';
import type { NativePendingInput } from '../src/lib/native-pending-action';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const href = '/areas/messages/assignments?scope=person&person_id=learner&assignment=assignment';
const path = '/api/v1/learning/assignments/assignment/people/learner/';

test('learner draft distinguishes empty, edited, saved and reconciling work without blocking an empty save', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const globals = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const initial: AssignmentWork = {
    context: 'learner', timezone: 'Asia/Kolkata', learner: { id: 'learner', person_id: 'learner', name: 'Test learner' },
    item: { id: 'assignment', school_id: 'campus', class_section_id: null, term_id: null, subject_id: null, author_id: 'teacher', reviewer_id: 'teacher', title: 'Explain two methods', instructions: 'Show your work.', due_at: null, cutoff_at: null, published_at: '2026-12-01T08:00:00Z', state: 'published', revision: 1, submission_mode: 'either', max_attempts: null, policy_version: 1, resubmission_mode: 'on_request' },
    state: 'not_started', can_write: true, can_review: false, draft: { body: '', revision: 0, updated_at: null }, files: [], attempts: [],
  };
  let current = initial;
  let acceptedSource = initial;
  let guard: { dirty: boolean } | undefined;
  let action: { phase: 'unknown' | 'accepted'; replayPolicy: 'inspect_only' } | undefined;
  const writes: NativePendingInput[] = [];
  const View = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const Button = ({ title, onPress, disabled }: { title: string; onPress?: () => void; disabled?: boolean }) => React.createElement('button', { onClick: onPress, disabled }, title);
  let editResponse: (value: string) => void;
  const Field = ({ label, value, placeholder, editable, onChangeText }: { label: string; value: string; placeholder?: string; editable?: boolean; onChangeText(value: string): void }) => {
    if (label === 'Your response') editResponse = onChangeText;
    return React.createElement('textarea', { 'aria-label': label, value, placeholder, readOnly: true, disabled: editable === false });
  };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View, Text: View },
    '../ui/BackNavigation': { ScreenBack: View, useScreenExitGuard: (options: typeof guard) => { guard = options; } },
    './LearningAssignmentHandovers': {}, './LearningAssignmentComposer': {}, './LearningPractice': {}, './LearningWorkLink': {}, './LearningDiary': {},
    '../lib/learning-session-policy': {}, '../lib/learning-authoring-policy': {}, './LearningOfferings': {}, './LearningElectiveChange': {},
    '../ui/Alert': {}, '@react-native-community/datetimepicker': {}, '../ui/TemporalField': {}, 'expo-crypto': {}, '../lib/private-file': {},
    '../../../packages/contracts/src/workspace-normalizer': {}, '../../../packages/contracts/src/assignment-response': assignmentResponse,
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'learner' }, schoolId: 'campus', environment: { mode: 'live' } }) },
    '../lib/api': { getApiOrigin: () => 'http://localhost' }, '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: ({ accepted }: { accepted(value: AssignmentWork, assertCurrent: () => void): Promise<void> }) => ({
      action, locked: !!action, run: async (input: NativePendingInput) => { writes.push(input); await accepted(acceptedSource, () => {}); return true; },
    }) },
    '../lib/query': {}, '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-US' }) }, '../lib/browser-temporal': temporal, './assignment-work-input': assignmentInput,
    '../ui/components': { Button, Empty: View, Field, ListGroup: View, Loading: View, Notice: View, Page: View, Row: View, Section: View },
    '../ui/DomainControls': { ControlButton: Button, Disclosure: View, Facts: View, InfoDisclosure: View, SegmentedControl: View },
    './DomainScreenSupport': { DomainText: View }, '../ui/theme': { useTheme: () => ({ colors: {} }) },
  };
  const file = new URL('../src/features/LearningScreen.tsx', import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as { AssignmentWorkspace: React.ComponentType<{ href: string; path: string; backDestination: string; initial: AssignmentWork; refresh: () => Promise<AssignmentWork>; onNavigate: () => void }> };
  runInNewContext(`${code}\nexports.AssignmentWorkspace = AssignmentWorkspace;`, {
    exports, URLSearchParams, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; },
  }, { filename: file.pathname });
  const container = dom.window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const render = () => act(async () => renderer.render(React.createElement(exports.AssignmentWorkspace, { href, path, initial: current, backDestination: '/areas/messages/assignments', refresh: async () => acceptedSource, onNavigate: () => assert.fail('Draft edits must stay here') })));
  const text = () => container.textContent ?? '';
  const button = (name: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === name);
  const response = () => container.querySelector<HTMLTextAreaElement>('[aria-label="Your response"]');
  try {
    await render();
    assert.match(text(), /No draft saved yet/);
    assert.equal(response()?.value, '');
    assert.match(response()?.placeholder ?? '', /^e\.g\. /);
    assert.equal(guard?.dirty, false);
    assert.equal(button('Save draft')?.disabled, false);
    assert.equal(button('Attach file')?.disabled, true);
    current = { ...initial, draft: null };
    await render();
    assert.match(text(), /No draft saved yet/);
    current = initial;
    await render();

    await act(async () => editResponse('My first explanation'));
    assert.match(text(), /Unsaved changes/);
    assert.doesNotMatch(text(), /No draft saved yet/);
    assert.equal(guard?.dirty, true);
    await act(async () => editResponse(''));
    assert.match(text(), /No draft saved yet/);
    assert.equal(writes.length, 0);

    acceptedSource = { ...initial, state: 'draft', draft: { body: '', revision: 1, updated_at: null } };
    await act(async () => button('Save draft')!.click());
    assert.equal(writes.length, 1);
    assert.equal(writes[0]?.endpoint, path);
    assert.equal(writes[0]?.method, 'PUT');
    assert.deepEqual(writes[0]?.body, { body: '', expected_revision: 0 });
    assert.match(text(), /Saved draft/);
    assert.equal(response()?.value, '');
    assert.equal(button('Attach file')?.disabled, false);
    assert.equal(button('Review & submit attempt')?.disabled, true);
    assert.equal(guard?.dirty, false);

    const updatedAt = '2026-12-15T08:00:00Z';
    current = { ...acceptedSource, draft: { body: '', revision: 1, updated_at: updatedAt } };
    await render();
    assert.ok(text().includes(`Saved ${temporal.formatCampusDateTime(updatedAt, current.timezone)}`));
    await act(async () => editResponse('Resume this explanation'));
    assert.match(text(), /Unsaved changes/);
    assert.equal(guard?.dirty, true);
    assert.equal(button('Attach file')?.disabled, true);

    action = { phase: 'unknown', replayPolicy: 'inspect_only' };
    await render();
    assert.match(text(), /Last action is unconfirmed/);
    assert.ok(button('Inspect saved state'));
    assert.equal(response()?.value, 'Resume this explanation');
    assert.equal(button('Save draft')?.disabled, true);
    action = { phase: 'accepted', replayPolicy: 'inspect_only' };
    await render();
    assert.match(text(), /Refresh to see saved work/);
    assert.ok(button('Refresh saved work'));
    assert.equal(response()?.value, 'Resume this explanation');
    action = undefined;
    await render();
    assert.match(text(), /Unsaved changes/);
    assert.equal(writes.length, 1, 'reading presentation or retry status must not send another command');
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, globals);
    dom.window.close();
  }
});
