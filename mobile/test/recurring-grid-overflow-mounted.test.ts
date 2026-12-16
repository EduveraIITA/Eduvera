import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url), { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/RecurringTimetableGrid.tsx', import.meta.url), 'utf8');
test('weekly grid indicates actual horizontal overflow while retaining period editing', async () => {
  const dom = new JSDOM('<div id="root"></div>'), previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  let scroll: any, edited: any; const Box = ({ children }: any) => React.createElement('div', null, children);
  const deps: Record<string, unknown> = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: Box, Text: Box, ScrollView: (props: any) => { scroll = props; return React.createElement('div', null, props.children); }, Pressable: ({ children, onPress }: any) => React.createElement('button', { onClick: onPress }, children), StyleSheet: { create: (value: unknown) => value } },
    '../ui/theme': { useTheme: () => ({ colors: {} }) } };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require(name: string) { return deps[name] ?? {}; } });
  const root = createRoot(dom.window.document.getElementById('root'));
  const period = { weekday: 1, period_number: 1, title: 'Mathematics', starts_at: '09:00', ends_at: '09:45', slot_type: 'class' };
  try {
    await act(async () => root.render(React.createElement(exports.RecurringTimetableGrid, { periods: [period], teachers: [], onEdit: (value: unknown) => { edited = value; } })));
    await act(async () => { scroll.onLayout({ nativeEvent: { layout: { width: 320 } } }); scroll.onContentSizeChange(760, 100); });
    assert.match(dom.window.document.body.textContent, /Scroll sideways to see all days/);
    await act(async () => (dom.window.document.querySelector('button') as HTMLButtonElement).click()); assert.equal(edited, period);
    await act(async () => scroll.onLayout({ nativeEvent: { layout: { width: 900 } } }));
    assert.doesNotMatch(dom.window.document.body.textContent, /Scroll sideways to see all days/);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
