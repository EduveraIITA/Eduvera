import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as labels from '../src/lib/workspace-labels';
import * as editorPolicy from '../src/lib/people-editor-policy';
import * as peoplePolicy from '../src/lib/people-policy';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/PeopleScreen.tsx', import.meta.url), 'utf8');

test('work profile permits read-only tabs and protects checks in progress', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const person = { id: 'person', label: 'A Teacher', revision: 1, affiliations: [], profile: {}, capabilities: {}, source_profiles: [{ kind: 'work', id: 'staff', label: 'Work profile', href: '/staff' }] };
  const profile = { id: 'staff', person_id: 'person', designation: 'Teacher', staff_code: 'S1', staff_kind: 'teaching', employment_type: 'full_time', status: 'active', joined_on: '2025-12-31', revision: 1 };
  let workState: any = { data: { mode: 'admin', profiles: [profile], onboarding_items: [] } };
  const fields = new Map<string, (value: string) => void>(); let guardedDirty = false, attemptedDirtyLeave = false;
  const Box = ({ children, title, message, style }: any) => React.createElement('div', { style }, title, message, children);
  const Row = ({ title, detail, status, children }: any) => React.createElement('div', null, title, detail, status, children);
  const Button = ({ title, disabled, onPress }: any) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Field = ({ label, onChangeText }: any) => { fields.set(label, onChangeText); return React.createElement('div', null, label); };
  const SegmentedControl = ({ options, disabled, onChange }: any) => React.createElement('div', null, options.map((option: any) => React.createElement('button', { key: option.value, disabled, onClick: () => onChange(option.value) }, option.label)));
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: Box, View: Box },
    '../lib/workspace-labels': labels, '../lib/people-editor-policy': editorPolicy, '../lib/people-policy': peoplePolicy,
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'scope', environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (path: string) => path?.includes('/staff/workspace/') ? { ...workState, refetch: async () => {} } : ({ data: path?.includes('/groups') || path?.includes('/connections') ? { results: [], total: 0, page_size: 20 } : person, refetch: async () => {} }) },
    './people/usePeopleEditorGuard': { usePeopleSourceWriter: (writer: unknown) => writer, usePeopleEditorGuard: ({ dirty }: any) => { guardedDirty = dirty; return { leave: (fn: () => void) => { if (dirty) attemptedDirtyLeave = true; else fn(); }, complete: (fn: () => void) => fn() }; } },
    '../ui/BackNavigation': { ScreenBack: () => null }, './people/DiscardRetainedPeopleReview': { DiscardRetainedPeopleReview: () => null },
    '../ui/DomainControls': { SegmentedControl, ControlButton: Button, Disclosure: Box, Facts: Box, InfoDisclosure: Box },
    '../ui/components': { Page: Box, Section: Box, Notice: Box, Empty: Box, Loading: Box, Row, Button, Field, ListGroup: Box },
    '../ui/theme': { useTheme: () => ({ colors: { muted: '#777', positive: '#080', positiveSoft: '#ddd', ink: '#111' } }) },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText + '\nexports.PersonProfile = PersonProfile;',
    { exports, URLSearchParams, URL, require(name: string) { return dependencies[name] ?? {}; } });
  const root = createRoot(dom.window.document.getElementById('root'));
  const writer = { locked: false, busy: false, action: null, run: () => assert.fail('No write expected') };
  const props = { href: '/areas/people/participants?person_id=person&edit=work_record', schoolId: 'school', id: 'person', writer, onNavigate: () => assert.fail('No navigation expected') };
  const render = () => act(async () => root.render(React.createElement(exports.PersonProfile, props)));
  const button = (name: string) => [...dom.window.document.querySelectorAll('button')].find((item: any) => item.textContent === name) as HTMLButtonElement;
  try {
    await render(); assert.equal(button('Groups').disabled, false);
    assert.match(dom.window.document.body.textContent, /Joined 31 Dec 2025/); assert.match(dom.window.document.body.textContent, /Active/);
    assert.match(dom.window.document.body.textContent, /No employment checks recorded/);
    assert.match(dom.window.document.body.textContent, /Employment checks determine work eligibility\. They do not assign responsibilities or grant app access\./);
    assert.match(dom.window.document.body.textContent, /change a position or contract, record a departure, or deactivate an account\. Checks do not make these changes\./);
    workState = { data: { mode: 'admin', profiles: [profile] } }; await render();
    assert.doesNotMatch(dom.window.document.body.textContent, /No employment checks recorded/, 'missing list is not a confirmed empty list');
    workState = { data: { mode: 'admin', profiles: [profile], onboarding_items: [] }, error: { status: 503 } }; await render();
    assert.doesNotMatch(dom.window.document.body.textContent, /No employment checks recorded/, 'failed refresh is not a confirmed empty list');
    workState = { data: { mode: 'admin', profiles: [profile], onboarding_items: [{ id: 'check', staff_profile_id: 'staff', item_key: 'identity', label: 'Identity', note: '', required: true, completed_at: null }] } }; await render();
    await act(async () => button('Review identity').click()); assert.equal(button('Groups').disabled, true);
    await act(async () => fields.get('Verification note (optional)')!('Verified source')); assert.equal(guardedDirty, true);
    await act(async () => button('Cancel check').click()); assert.equal(attemptedDirtyLeave, true); assert.equal(button('Groups').disabled, true);
    await act(async () => fields.get('Verification note (optional)')!('')); await act(async () => button('Cancel check').click());
    assert.equal(button('Groups').disabled, false);
    await act(async () => root.render(React.createElement(exports.PersonProfile, { ...props, writer: { ...writer, locked: true } })));
    assert.equal(button('Groups').disabled, true, 'pending writer still blocks the tabs');
    assert.equal(profile.joined_on, '2025-12-31');
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
