import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { nativeCalendarShiftDay, nativeCalendarValidDate } from '../src/lib/native-calendar';
import { nativeScheduleDestination, type NativeScheduleAccess } from '../src/lib/schedule-access';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ title, accessibilityLabel, disabled, onPress, children }: React.PropsWithChildren<{
  title?: string; accessibilityLabel?: string; disabled?: boolean; onPress(): void;
}>) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel ?? title }, title, children);
const Choice = ({ label, value, options, onChange, disabled }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange(value: string): void; disabled?: boolean;
}) => React.createElement('select', { 'aria-label': label, value, disabled,
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value),
}, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label)));

function mountedComponents() {
  const source = readFileSync(new URL('../src/features/ScheduleControls.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Platform: { OS: 'web' }, Pressable: Button, View: Box, StyleSheet: { create: (styles: unknown) => styles } },
    '@react-native-community/datetimepicker': {},
    'phosphor-react-native/src/icons/Check': { CheckIcon: () => null },
    '../ui/components': { LinkButton: Button }, '../ui/DomainControls': { ChoiceMenu: Choice, ControlButton: Button },
    '../ui/theme': { useTheme: () => ({ colors: { border: '#cad1d8', ink: '#181818', surface: '#fff' } }) }, '../ui/Icon': { Icon: () => null },
    '../lib/native-calendar': { nativeCalendarShiftDay, nativeCalendarValidDate }, '../lib/schedule-access': { nativeScheduleDestination },
  };
  const exports = {} as typeof import('../src/features/ScheduleControls');
  runInNewContext(compiled, { exports, URLSearchParams, require: (name: string) => {
    assert.ok(name in deps, name);
    return deps[name];
  } });
  return exports;
}

const choice = (kind: 'assigned' | 'dependent', id: string): NativeScheduleAccess => {
  const surface = { key: id, label: id, scopes: [], capabilities: [], href: kind === 'dependent'
    ? `/areas/timetable/schedule?scope=dependent&student_id=${id}` : '/areas/timetable/schedule?source=academic' };
  return { kind, ...(kind === 'dependent' ? { studentId: id } : {}), surface,
    area: { key: 'timetable', label: 'Timetable', href: '/areas/timetable', scopes: [], capabilities: [], surfaces: [surface] } };
};

test('the mounted timetable controls step civil dates, retain exact child scope and honor a busy editor', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client');
  const root = createRoot(dom.window.document.getElementById('root'));
  const { ScheduleChoices, ScheduleDateNavigation } = mountedComponents();
  const options = [choice('assigned', 'Teaching'), choice('dependent', 'child-a'), choice('dependent', 'child-b')];
  const dates: string[] = [], destinations: string[] = [];
  const render = (disabled: boolean) => act(async () => root.render(React.createElement(React.Fragment, null,
    React.createElement(ScheduleDateNavigation, { disabled, date: '2026-12-31', today: '2026-12-10', onChange: date => dates.push(date) }),
    React.createElement(ScheduleChoices, { disabled, href: '/areas/timetable/schedule?source=academic&date=2026-12-31', options,
      selected: options[0]!, onNavigate: dest => destinations.push(dest) }),
  )));
  const button = (label: string) => dom.window.document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
  try {
    await render(false);
    await act(async () => { button('Previous day').click(); button('Next day').click(); button('Today').click(); });
    assert.deepEqual(dates, ['2026-12-30', '2027-01-01', '2026-12-10']);
    const select = dom.window.document.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = 'child-b';
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    const child = new URL(destinations[0]!, 'https://timetable.test');
    assert.equal(child.searchParams.get('student_id'), 'child-b');
    assert.equal(child.searchParams.get('date'), '2026-12-31');
    assert.equal(child.searchParams.has('source'), false);
    await render(true);
    assert.equal(button('Next day').disabled, true);
    assert.equal(button('Today').disabled, true);
    assert.equal(dom.window.document.querySelector('input').disabled, true);
    assert.equal(dom.window.document.querySelector('select').disabled, true);
    button('Next day').click();
    assert.equal(dates.length, 3);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, prior);
  }
});
