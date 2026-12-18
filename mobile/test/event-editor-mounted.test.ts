import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as eventPolicy from '../src/lib/event-policy';
import * as eventPresentation from '../src/lib/event-presentation';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const href = '/areas/events/manage/new';
const route = eventPolicy.resolveNativeEventRoute(href, [{ key: 'manage' }])!;
const clock = '2026-12-16T08:00:00Z';

function load<T>(name: string, dependencies: Record<string, unknown>): T {
  const file = new URL(`../src/features/${name}.tsx`, import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as T;
  runInNewContext(code, { exports, Error, Intl, require(id: string) { assert.ok(id in dependencies, id); return dependencies[id]; } }, { filename: file.pathname });
  return exports;
}

test('event editor labels choices, keeps the last session, and supports correcting a failed review', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const globals = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: reactGlobal.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const View = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const Button = ({ title, onPress, disabled }: { title: string; onPress?: () => void; disabled?: boolean }) => React.createElement('button', { onClick: onPress, disabled }, title);
  const fieldSetters = new Map<string, (value: string) => void>();
  const Field = ({ label, value, placeholder, onChangeText }: { label: string; value: string; placeholder?: string; onChangeText?: (value: string) => void }) => {
    if (onChangeText) fieldSetters.set(label, onChangeText);
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  const ChoiceMenu = ({ label, value, showLabel }: { label: string; value: string; showLabel?: boolean }) => React.createElement('div', { 'data-choice': label, 'data-value': value }, showLabel ? label : null);
  const Switch = ({ accessibilityLabel, value, onValueChange }: { accessibilityLabel: string; value: boolean; onValueChange(value: boolean): void }) => React.createElement(Button, { title: accessibilityLabel, onPress: () => onValueChange(!value) });
  const components = {
    Button, Field, Section: View, Page: View, Empty: View, Loading: View, SearchField: Field,
    ListGroup: ({ children }: React.PropsWithChildren) => React.createElement('div', { 'data-review-group': true }, children),
    Row: ({ title, detail, variant, separator }: { title: string; detail: string; variant: string; separator?: boolean }) => React.createElement('div', { 'data-title': title, 'data-row': variant, 'data-separator': separator }, detail),
    Notice: ({ tone, message }: { tone?: string; message: string }) => React.createElement('div', { role: tone === 'danger' ? 'alert' : undefined }, message),
  };
  let dispatches = 0;
  const dependencies = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View, Switch, Text: View, Platform: { OS: 'web' } },
    '../ui/components': components,
    '../lib/api': { captureApiContext: () => { dispatches++; throw new Error('Unexpected save'); } },
  };
  const fields = load<typeof import('../src/features/EventFields')>('EventFields', {
    ...dependencies, '@react-native-community/datetimepicker': View,
    '../ui/TemporalField': { TemporalField: Field }, '../ui/DomainControls': { ChoiceMenu, ControlButton: Button },
    './DomainScreenSupport': { DomainPages: View, DomainText: View }, '../ui/theme': { useTheme: () => ({ colors: {} }) },
  });
  let guard: { dirty: boolean } | undefined;
  const writer = { busy: false, locked: false, run: () => { dispatches++; } };
  const { EventEditor } = load<typeof import('../src/features/EventEditor')>('EventEditor', {
    ...dependencies, 'expo-crypto': {}, '../lib/event-policy': eventPolicy, '../lib/event-presentation':eventPresentation, '../lib/use-institution-calendar-preferences':{ useInstitutionCalendarPreferences:()=>({locale:'en-IN'}) }, './DomainScreenSupport':{ DomainText:View }, './EventFields': fields,
    './EventAdminCommand': { useEventAdminCommand: () => writer, EventAdminStatus: View },
    '../lib/use-event-command': { useEventWriter: () => writer },
    '../ui/BackNavigation': { ScreenBack: View, useCampusNavigation: () => ({}), useScreenExitGuard: (next: typeof guard) => { guard = next; } },
    '../auth/SessionProvider': { useSession: () => ({ environment: { mode: 'simulation', virtual_clock: { now: clock } } }) },
    '../lib/query': { useApi: (path: string | null) => ({ data: path ? { students: [], class_sections: [], staff: [], subjects: [], places: [], time_zone: 'UTC' } : undefined }) },
  });
  const container = dom.window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const field = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const buttons = (title: string) => [...container.querySelectorAll('button')].filter(button => button.textContent === title);
  const click = async (title: string, index = 0) => {
    const button = buttons(title)[index];
    assert.ok(button, title);
    await act(async () => { button.click(); });
  };
  const editEventName = async (value: string) => {
    const setName = fieldSetters.get('Event name');
    assert.ok(setName);
    await act(async () => { setName(value); });
  };
  try {
    await act(async () => renderer.render(React.createElement(EventEditor, { href, route, schoolId: 'test-campus', onNavigate: () => assert.fail('Draft edits must stay on this page') })));
    for (const label of ['Event type', 'Mapped campus place', 'Participation', 'Session type', 'Attendance mode']) {
      assert.equal(container.querySelector(`[data-choice="${label}"]`)?.textContent, label);
    }
    assert.equal(container.querySelector('[data-choice="Audience"]')?.textContent, '');
    for (const label of ['Event name', 'Description', 'Venue', 'Session venue']) {
      assert.equal(field(label)?.value, '', label);
      assert.match(field(label)?.placeholder ?? '', /^e\.g\. /, label);
    }
    const initial = eventPolicy.newEventInput(clock);
    assert.equal(field('Starts')?.value, initial.starts_at);
    assert.equal(field('Ends')?.value, initial.ends_at);
    assert.equal(field('Session starts')?.value, initial.sessions[0]?.starts_at);
    assert.equal(field('Session ends')?.value, initial.sessions[0]?.ends_at);
    assert.equal(guard?.dirty, false);
    assert.equal(buttons('Remove session').length, 0);
    await click('Review event draft');
    const reviewButton = buttons('Review event draft')[0]!;
    const feedback = reviewButton.previousElementSibling;
    assert.equal(feedback?.getAttribute('role'), 'alert');
    assert.match(feedback?.textContent ?? '', /Confirm the event name, description and venue/);
    assert.equal(buttons('Save reviewed draft').length, 0);
    assert.equal(dispatches, 0);
    await click('Review event draft');
    assert.equal(container.querySelectorAll('[role="alert"]').length, 1, 'retry replaces the current feedback');

    await editEventName('Community science fair');
    await click('Review event draft');
    assert.equal(container.querySelector('[role="alert"]'), null);
    assert.equal(buttons('Save reviewed draft').length, 1);
    assert.equal(dispatches, 0, 'successful review still waits for an explicit save');
    const reviewRows = Array.from(container.querySelector('[data-review-group]')?.children ?? []);
    assert.deepEqual(reviewRows.map(row => row.getAttribute('data-title')), ['Community science fair', 'Audience', 'Participation', 'Main programme', 'Preparation and duties']);
    assert.ok(reviewRows.every(row => row.getAttribute('data-row') === 'plain'));
    assert.ok(reviewRows.slice(1).every(row => row.getAttribute('data-separator') === 'true'));
    assert.match(reviewRows[3]?.textContent ?? '', /No register\nAll event invitees/);
    await click('Edit these details');
    assert.equal(field('Event name')?.value, 'Community science fair');
    assert.equal(container.querySelector('[role="alert"]'), null);
    await editEventName('');

    await click('Add session');
    assert.equal(buttons('Remove session').length, 2);
    assert.equal(guard?.dirty, true);
    await click('Remove session', 1);
    assert.equal(buttons('Remove session').length, 0);
    assert.equal(field('Session name')?.value, 'Main programme');
    assert.equal(guard?.dirty, false);

    await click('Use the event’s mapped place');
    assert.equal(container.querySelectorAll('[data-choice="Mapped campus place"]').length, 2);
    await click('Paid participation');
    assert.match(field('Participation fee (INR)')?.placeholder ?? '', /150\.00/);
    assert.equal(field('Participation fee (INR)')?.value, '');
    await click('Add preparation item');
    assert.match(field('Item 1')?.placeholder ?? '', /Set up display tables/);
    assert.equal(field('Item 1')?.value, '');
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(globalThis, globals);
    dom.window.close();
  }
});
