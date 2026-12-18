import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as feedbackPolicy from '../src/lib/teaching-feedback';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

test('feedback request labels selectors, exposes selection state on web, and enforces the parameter limit', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const globals = { window: globalThis.window, document: globalThis.document, ShadowRoot: globalThis.ShadowRoot, IS_REACT_ACT_ENVIRONMENT: actEnvironment.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, ShadowRoot: dom.window.ShadowRoot, IS_REACT_ACT_ENVIRONMENT: true });
  const native = require('react-native-web') as Record<string, unknown>;
  type PressableProps = React.PropsWithChildren<{
    accessibilityLabel?: string;
    accessibilityState?: { checked?: boolean; disabled?: boolean };
    disabled?: boolean;
  }>;
  const nativeStates = new Map<string, PressableProps['accessibilityState']>();
  function Pressable(props: PressableProps) {
    if (props.accessibilityLabel) nativeStates.set(props.accessibilityLabel, props.accessibilityState);
    return React.createElement(native.Pressable as React.ComponentType<PressableProps>, props);
  }
  const View = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const Modal = ({ visible, children }: React.PropsWithChildren<{ visible: boolean }>) => visible ? React.createElement('div', { role: 'dialog' }, children) : null;
  const ControlButton = ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => React.createElement('button', { onClick: onPress, disabled }, title);
  const choices = new Map<string, Array<{ value: string; label: string }>>();
  const ChoiceMenu = ({ label, value, showLabel, options }: { label: string; value: string; showLabel?: boolean; options: Array<{ value: string; label: string }> }) => { choices.set(label, options); return React.createElement('div', { 'data-choice': label, 'data-value': value }, showLabel ? React.createElement('label', null, label) : null); };
  const setters = new Map<string, (value: string) => void>();
  const Field = ({ label, value, placeholder, onChangeText }: { label: string; value: string; placeholder?: string; onChangeText(value: string): void }) => {
    setters.set(label, onChangeText);
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  let locked = false;
  let writes = 0;
  const parameters = Array.from({ length: 12 }, (_, index) => `Sample parameter ${index + 1}`);
  const context = {
    manifest: { context: { institution_id: 'test-campus' } }, item: { capabilities: ['teacher_feedback.coordinate'] }, refreshAccess() {},
  };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { ...native, View, Pressable, ScrollView: View }, 'react-native-svg': {},
    'phosphor-react-native/src/icons/Check': { CheckIcon: () => React.createElement('svg', { 'data-check': true }) },
    'expo-router': { useIsFocused: () => true }, 'react-native-safe-area-context': { SafeAreaProvider: View, SafeAreaView: View },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'actor' }, environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (href: string | null) => ({ data: href ? { teachers: [{ id: 'teacher', name: 'Teacher One' }], offline_teachers: [{ id: 'offline', name: 'Teacher Two' }], classes: [{ id: 'first', grade: '7', section: 'A', academic_year: '2026-27', name: 'Class 7 A', calendar_id: 'cal-first', calendar_name: 'First cycle' }, { id: 'second', grade: '7', section: 'A', academic_year: '2026-27', name: 'Class 7 A', calendar_id: 'cal-second', calendar_name: 'Second cycle' }], default_parameters: parameters, campaigns: [] } : undefined }) },
    '../lib/use-more-action': { useMoreAction: () => ({ locked, run: () => { writes++; } }) },
    '../lib/workspace-labels': {}, '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-US' }) }, '../lib/academic-calendar-choice': require('../src/lib/academic-calendar-choice'), '../lib/teaching-feedback': feedbackPolicy, '../ui/Alert': {},
    '../ui/DomainControls': { ChoiceMenu, ControlButton }, '../ui/Motion': { MotionModal: Modal }, '../ui/TemporalField': { TemporalField: View },
    '../ui/components': { Empty: View, Field, Loading: View, Notice: View, Page: View, Row: View, Section: View },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
    './more/MoreToolBoundary': { MoreToolBoundary: ({ children }: { children(value: typeof context): React.ReactNode }) => children(context) },
  };
  const file = new URL('../src/features/TeachingFeedbackScreen.tsx', import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as typeof import('../src/features/TeachingFeedbackScreen');
  runInNewContext(code, { exports, URLSearchParams, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } }, { filename: file.pathname });
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  const render = async () => act(async () => root.render(React.createElement(exports.TeachingFeedbackScreen, { href: '/more/feedback', onNavigate: () => assert.fail('Creation form is local') })));
  const button = (title: string) => [...container.querySelectorAll('button')].find(item => item.textContent === title)!;
  const choice = (name: string) => container.querySelector<HTMLElement>(`[role="checkbox"][aria-label="${name}"]`)!;
  const click = async (element: HTMLElement) => act(async () => { element.click(); });
  const inspect = (name: string, checked: boolean, disabled: boolean) => {
    const checkbox = choice(name);
    assert.ok(checkbox, name);
    assert.equal(checkbox.getAttribute('aria-checked'), String(checked));
    assert.equal(checkbox.getAttribute('aria-disabled') === 'true', disabled);
    assert.equal(!!checkbox.querySelector('[data-check]'), checked);
    assert.equal(nativeStates.get(name)?.checked, checked);
    assert.equal(nativeStates.get(name)?.disabled, disabled);
  };
  try {
    await render();
    await click(button('Ask for feedback'));
    for (const name of ['Teacher', 'Class', 'Ask']) assert.equal(container.querySelector(`[data-choice="${name}"] label`)?.textContent, name);
    assert.equal(container.querySelector('[data-choice="Ask"]')?.getAttribute('data-value'), 'students');
    assert.match(container.textContent ?? '', /5 of 10 selected/);
    inspect(parameters[0]!, true, false);
    inspect(parameters[5]!, false, false);
    for (const name of parameters.slice(5, 10)) await click(choice(name));
    assert.match(container.textContent ?? '', /10 of 10 selected/);
    inspect(parameters[0]!, true, false);
    inspect(parameters[10]!, false, true);
    await click(choice(parameters[10]!));
    inspect(parameters[10]!, false, true);

    const customField = container.querySelector<HTMLInputElement>('input[aria-label="Custom parameter"]')!;
    assert.match(customField.placeholder, /e\.g\. Helpfulness/);
    const custom = 'Opportunities to practise';
    const setCustom = setters.get('Custom parameter')!;
    await act(async () => setCustom(custom));
    assert.equal(button('Add parameter').disabled, true);
    await click(choice(parameters[0]!));
    inspect(parameters[0]!, false, false);
    inspect(parameters[10]!, false, false);
    assert.match(container.textContent ?? '', /9 of 10 selected/);
    await click(button('Add parameter'));
    inspect(custom, true, false);
    assert.equal(customField.value, '');
    assert.match(container.textContent ?? '', /at least 5 responses per parameter/);
    assert.deepEqual(JSON.parse(JSON.stringify(choices.get('Class'))), [{ value: 'first', label: 'Class 7 A · 2026-27 · First cycle' }, { value: 'second', label: 'Class 7 A · 2026-27 · Second cycle' }]);
    assert.equal(button('Publish feedback request').disabled, true);

    locked = true;
    await render();
    inspect(custom, true, true);
    inspect(parameters[0]!, false, true);
    assert.equal(writes, 0);
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, globals);
    dom.window.close();
  }
});
