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
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/PeopleScreen.tsx', import.meta.url), 'utf8');

test('read-only enrollment permits profile tabs, while the change editor protects its draft and civil dates remain display-only', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const current = { id: 'enrollment', class_section_id: 'class', term_id: 'term', class_name: 'Class A', term_name: 'Term', roll_number: 7, enrolled_on: '2026-01-02', inactive_from: null, revision: 1 };
  const prior = { ...current, id: 'prior', enrolled_on: '2025-01-01', inactive_from: '2026-01-02' };
  const person = { id: 'person', label: 'A Learner', revision: 1, affiliations: [], profile: {}, capabilities: {}, source_profiles: [{ kind: 'learning', id: 'student', label: 'Learning', href: '/fixture' }] };
  const lifecycle = { current, history: [current, prior], today: '2026-12-16' };
  const groups = [{ id: 'group-1', name: 'Year group', kind: 'class', starts_on: '2026-12-31', ends_on: '2027-01-01', href: '/areas/people/participants?group_id=group-1' },
    { id: 'group-2', name: 'Current group', kind: 'participation', starts_on: '2026-11-13', ends_on: null, href: '/areas/people/participants?group_id=group-2' }];
  const navigations: string[] = [], fields = new Map<string, (value: string) => void>();
  let guardedDirty = false, attemptedDirtyLeave = false;
  let back: { title?: string; preferFallback?: boolean; fallbackHref?: string; disabled?: boolean } | undefined;
  const guardian = { ...person, id: 'guardian', label: 'A Guardian', source_profiles: [] };
  const related = { id: 'connection', revision: 1, type: 'guardian_of', direction: 'incoming', related_person: { id: guardian.id, label: guardian.label }, starts_on: null, ends_on: null, source_kind: 'guardian', source_href: null, can_end: false };
  const Box = ({ children, title, message, style }: any) => React.createElement('div', { style }, title, message, children);
  const Row = ({ title, detail, onPress }: any) => React.createElement('div', null, onPress ? React.createElement('button', { onClick: onPress }, title) : title, detail);
  const Button = ({ title, disabled, onPress }: any) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Field = ({ label, onChangeText }: any) => { fields.set(label, onChangeText); return React.createElement('div', null, label); };
  const SegmentedControl = ({ options, disabled, onChange }: any) => React.createElement('div', null, options.map((option: any) => React.createElement('button', { key: option.value, disabled, onClick: () => onChange(option.value) }, option.label)));
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: Box, View: Box },
    '../lib/workspace-labels': labels, '../lib/people-editor-policy': editorPolicy, '../lib/people-policy': peoplePolicy,
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-US' }) },
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'scope', environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (path: string) => ({ data: path?.includes('enrollment-lifecycle') ? lifecycle : path?.includes('enrollment-options') ? { results: [] } : path?.includes('/groups') ? { results: groups, total: groups.length, page_size: 20 } : path?.includes('/connections') ? { results: path.includes('/guardian/') ? [] : [related], total: path.includes('/guardian/') ? 0 : 1, page_size: 20 } : path?.endsWith('/guardian') ? guardian : person, refetch: async () => {} }) },
    './people/usePeopleEditorGuard': { usePeopleSourceWriter: (writer: unknown) => writer, usePeopleEditorGuard: ({ dirty }: any) => { guardedDirty = dirty; return { leave: (fn: () => void) => { if (dirty) attemptedDirtyLeave = true; else fn(); }, complete: (fn: () => void) => fn() }; } },
    '../lib/people-review': { usePeopleReview: () => ({ ready: true, blocked: false }) },
    '../ui/BackNavigation': { ScreenBack: (declaration: typeof back) => { back = declaration; return null; } },
    './people/DiscardRetainedPeopleReview': { DiscardRetainedPeopleReview: () => null },
    '../ui/DomainControls': { SegmentedControl, ControlButton: Button, Disclosure: Box, Facts: Box, InfoDisclosure: Box },
    '../ui/components': { Page: Box, Section: Box, Notice: Box, Empty: Box, Loading: Box, Row, Button, Field, ListGroup: Box },
    '../ui/theme': { useTheme: () => ({ colors: { muted: '#777', positive: '#080', positiveSoft: '#ddd', ink: '#111' } }) },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText + '\nexports.PersonProfile = PersonProfile;',
    { exports, URLSearchParams, URL, require(name: string) { return dependencies[name] ?? {}; } });
  const root = createRoot(dom.window.document.getElementById('root'));
  const writer = { locked: false, busy: false, action: null, run: () => assert.fail('No write expected') };
  const props = { href: '/areas/people/participants?person_id=person&edit=enrollment_record', schoolId: 'school', id: 'person', writer, onNavigate: (href: string) => navigations.push(href) };
  const button = (name: string) => [...dom.window.document.querySelectorAll('button')].find((item: any) => item.textContent === name) as HTMLButtonElement;
  try {
    await act(async () => root.render(React.createElement(exports.PersonProfile, props)));
    assert.equal(button('Connections').disabled, false); assert.equal(button('Groups').disabled, false);
    assert.match(dom.window.document.body.textContent, /From Jan 2, 2026/);
    assert.match(dom.window.document.body.textContent, /From Jan 1, 2025.*ends before Jan 2, 2026/s);
    await act(async () => button('Groups').click());
    assert.match(dom.window.document.body.textContent, /From Dec 31, 2026 to Jan 1, 2027/);
    assert.match(dom.window.document.body.textContent, /Current groupparticipation · From Nov 13, 2026/);
    assert.equal(groups[0]!.starts_on, '2026-12-31'); assert.equal(groups[0]!.ends_on, '2027-01-01'); assert.equal(groups[1]!.ends_on, null);
    await act(async () => button('Overview').click());
    await act(async () => button('Change enrollment').click());
    assert.equal(button('Connections').disabled, true); assert.equal(button('Groups').disabled, true);
    await act(async () => fields.get('Reason')!('Keep this draft'));
    assert.equal(guardedDirty, true);
    await act(async () => button('Cancel change').click());
    assert.equal(attemptedDirtyLeave, true); assert.equal(button('Groups').disabled, true);
    await act(async () => fields.get('Reason')!(''));
    await act(async () => button('Cancel change').click());
    assert.equal(button('Groups').disabled, false);
    await act(async () => root.render(React.createElement(exports.PersonProfile, { ...props, writer: { ...writer, locked: true } })));
    assert.equal(button('Groups').disabled, true, 'a retained or pending write must still lock profile navigation');
    await act(async () => root.render(React.createElement(exports.PersonProfile, { ...props, href: '/areas/people/participants?person_id=person&edit=other' })));
    assert.equal(button('Connections').disabled, true, 'other editor routes remain guarded');
    assert.equal(current.enrolled_on, '2026-01-02'); assert.equal(prior.inactive_from, '2026-01-02'); assert.deepEqual(navigations, []);
    assert.equal(back?.preferFallback, true, 'editors retain their explicit fallback');

    const learnerHref = '/areas/people/participants?search=learner&person_id=person';
    await act(async () => root.render(React.createElement(exports.PersonProfile, { ...props, href: learnerHref, key: 'learner' })));
    await act(async () => button('Connections').click());
    assert.equal(button('A Guardian').closest('[style*="display: flex"]')?.getAttribute('style')?.includes('display: flex'), true);
    await act(async () => button('A Guardian').click());
    const guardianHref = '/areas/people/participants?person_id=guardian';
    assert.deepEqual(navigations, [guardianHref], 'opening the guardian does not add a parent identity to their URL');
    await act(async () => root.render(React.createElement(exports.PersonProfile, { ...props, href: guardianHref, id: guardian.id, key: 'guardian' })));
    assert.equal(back?.preferFallback, false, 'a retained origin takes precedence');
    assert.equal(back?.fallbackHref, '/areas/people/participants', 'cold links retain the ordinary People directory');
    assert.match(dom.window.document.body.textContent, /A Guardian/);
    await act(async () => root.render(React.createElement(exports.PersonProfile, { ...props, writer: { ...writer, busy: true }, href: guardianHref, id: guardian.id, key: 'guardian' })));
    assert.equal(back?.disabled, true, 'in-flight writes still block Back');

  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
