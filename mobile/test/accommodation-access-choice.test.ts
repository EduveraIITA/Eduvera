import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useState } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const NativeView = ({ children, accessibilityRole, accessibilityLabel }: any) => React.createElement('div', { role: accessibilityRole, 'aria-label': accessibilityLabel }, children);
const Pressable = ({ children, accessibilityLabel, accessibilityState, disabled, onPress }: any) => React.createElement('button', {
  role: 'radio', 'aria-label': accessibilityLabel, 'aria-checked': accessibilityState.checked, disabled, onClick: onPress,
}, children);

function choiceComponent(web = false) {
  const source = readFileSync(new URL(web ? '../src/features/AccommodationAccessChoice.web.tsx' : '../src/features/AccommodationAccessChoice.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Pressable, StyleSheet: { hairlineWidth: 1 }, Text: Box, View: NativeView },
    '../ui/components': { ListGroup: Box },
    '../ui/theme': { useTheme: () => ({ colors: { border: '#888', action: '#00f', muted: '#777', ink: '#fff', onAction: '#fff' } }) },
    './accommodation-access-choices': { accommodationAccessChoices: [
      { value: 'no_tracked_item', label: 'No tracked item needed' }, { value: 'existing_access', label: 'Keep existing access' },
      { value: 'tracked_required', label: 'Temporary item · return required' },
    ] },
  };
  const exports = {} as { AccommodationAccessChoice: React.ComponentType<any> };
  runInNewContext(code, { exports, require: (name: string) => modules[name] });
  return exports.AccommodationAccessChoice;
}

test('access arrangement has exactly one checked option and respects locked state', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Choice = choiceComponent(), changes: string[] = [];
  function Harness({ disabled }: { disabled: boolean }) {
    const [value, setValue] = useState<string | null>(null);
    return React.createElement(Choice, { value, disabled, onChange: (next: string) => { changes.push(next); setValue(next); } });
  }
  try {
    await act(async () => root.render(React.createElement(Harness, { disabled: false })));
    assert.ok(dom.window.document.querySelector('[role="radiogroup"][aria-label="Access arrangement"]'));
    const buttons = Array.from(dom.window.document.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
    assert.deepEqual(buttons.map(button => button.getAttribute('aria-label')), ['No tracked item needed', 'Keep existing access', 'Temporary item · return required']);
    assert.deepEqual(buttons.map(button => button.getAttribute('aria-checked')), ['false', 'false', 'false']);
    await act(async () => buttons[2]!.click());
    assert.deepEqual(changes, ['tracked_required']);
    assert.deepEqual(buttons.map(button => button.getAttribute('aria-checked')), ['false', 'false', 'true']);
    await act(async () => buttons[1]!.click());
    assert.deepEqual(changes, ['tracked_required', 'existing_access']);
    assert.deepEqual(buttons.map(button => button.getAttribute('aria-checked')), ['false', 'true', 'false']);
    await act(async () => root.render(React.createElement(Harness, { disabled: true })));
    await act(async () => buttons[0]!.click());
    assert.deepEqual(changes, ['tracked_required', 'existing_access']);
    assert.ok(buttons.every(button => button.disabled));
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, prior);
    dom.window.close();
  }
});

test('web access choices expose a labelled native radio group and retain exclusive selection', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Choice = choiceComponent(true), changes: string[] = [];
  function Harness({ disabled }: { disabled: boolean }) {
    const [value, setValue] = useState<string | null>(null);
    return React.createElement(Choice, { value, disabled, onChange: (next: string) => { changes.push(next); setValue(next); } });
  }
  try {
    await act(async () => root.render(React.createElement(Harness, { disabled: false })));
    const group = dom.window.document.querySelector('[role="radiogroup"][aria-label="Access arrangement"]');
    assert.ok(group);
    const buttons = Array.from(group.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    assert.equal(buttons.length, 3);
    assert.ok(buttons.every(button => button.name === buttons[0]!.name));
    assert.ok(buttons.every(button => !button.checked));
    await act(async () => buttons[2]!.click());
    assert.deepEqual(changes, ['tracked_required']);
    assert.deepEqual(buttons.map(button => button.checked), [false, false, true]);
    await act(async () => buttons[1]!.click());
    assert.deepEqual(changes, ['tracked_required', 'existing_access']);
    assert.deepEqual(buttons.map(button => button.checked), [false, true, false]);
    await act(async () => root.render(React.createElement(Harness, { disabled: true })));
    assert.ok(buttons.every(button => button.disabled));
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, prior);
    dom.window.close();
  }
});
