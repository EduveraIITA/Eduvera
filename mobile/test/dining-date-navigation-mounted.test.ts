import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { diningShiftDate } from '../src/lib/dining-operations';

const require = createRequire(import.meta.url);
const Box = ({ children, testID }: React.PropsWithChildren<{ testID?: string }>) => React.createElement('div', { 'data-testid': testID }, children);
const Button = ({ title, onPress }: { title: string; onPress: () => void }) => React.createElement('button', { onClick: onPress }, title);
const Pressable = ({ children, accessibilityLabel, onPress, style }: React.PropsWithChildren<{ accessibilityLabel: string; onPress(): void; style: React.CSSProperties }>) => React.createElement('button', { 'aria-label': accessibilityLabel, onClick: onPress, style }, children);

test('dining date navigation keeps the date picker, labelled arrows and Today at phone widths', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  let width = 320;
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Platform: { OS: 'web' }, Pressable, View: Box, useWindowDimensions: () => ({ width, fontScale: 1 }) },
    '@react-native-community/datetimepicker': { default: () => null },
    '../lib/dining-operations': { diningShiftDate }, '../ui/components': { Button, Notice: Box },
    '../ui/DomainControls': { ControlButton: Button }, '../ui/Icon': { Icon: () => null },
    '../ui/TemporalField': { TemporalField: ({ value, onChange }: { value: string; onChange(value: string): void }) => React.createElement('input', { 'aria-label': 'Dining date', value, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value) }) },
  };
  const source = readFileSync(new URL('../src/features/DiningDateNavigation.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const exports = {} as { DiningDateNavigation: React.ComponentType<any> };
  runInNewContext(output, { exports, Date, require: (name: string) => dependencies[name] });
  const changes: string[] = [];
  const render = () => act(async () => root.render(React.createElement(exports.DiningDateNavigation, { date: '2026-12-15', today: '2026-12-16', onChange: (date: string) => changes.push(date) })));
  try {
    await render();
    const previous = dom.window.document.querySelector('button[aria-label="Previous dining day"]') as HTMLButtonElement;
    const next = dom.window.document.querySelector('button[aria-label="Next dining day"]') as HTMLButtonElement;
    assert.ok(previous); assert.ok(next); assert.equal(previous.style.width, '44px'); assert.equal(next.style.height, '44px');
    assert.ok(dom.window.document.querySelector('[data-testid="dining-today-row"] button'));
    await act(async () => { previous.click(); next.click(); (dom.window.document.querySelector('[data-testid="dining-today-row"] button') as HTMLButtonElement).click(); });
    assert.deepEqual(changes, ['2026-12-14', '2026-12-16', '2026-12-16']);
    const input = dom.window.document.querySelector('input[aria-label="Dining date"]') as HTMLInputElement;
    assert.equal(input.value, '2026-12-15');
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, '2026-12-20'); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
    assert.equal(changes.at(-1), '2026-12-20');
    width = 393; await render();
    assert.equal(dom.window.document.querySelector('[data-testid="dining-today-row"]'), null);
    assert.ok([...dom.window.document.querySelectorAll('[data-testid="dining-date-row"] button')].find(button => button.textContent === 'Today'));
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});
