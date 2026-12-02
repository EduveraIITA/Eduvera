import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as instrumentation from '../src/ui/workspace-ui-widget';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
function loadComponents() {
  const html = (tag: string) => ({ children }: React.PropsWithChildren) => React.createElement(tag, null, children);
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      View: html('div'), Text: html('span'), TextInput: () => null,
      Pressable: ({ children, onPress, disabled }: React.PropsWithChildren<{ onPress?(): void; disabled?: boolean }>) =>
        React.createElement('button', { onClick: onPress, disabled }, children),
      StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
    },
    'react-native-screens/experimental': {}, 'expo-router/react-navigation': {}, 'react-native-safe-area-context': {},
    './native-tab-insets-context': {}, './campus-tabs-options': {}, './theme': { useTheme: () => ({ colors: {} }) },
    './Icon': { Icon: () => null }, './ExecutionBanner': {}, './theme-tokens': { themeRadii: {} }, './AssistantMark': { BrandLoadingIcon: () => null },
    './native-screen-insets': {}, '../lib/campus-workspace-layout': {}, './BackNavigation': {},
    './workspace-ui-widget': instrumentation,
  };
  const source = readFileSync(new URL('../src/ui/components.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  return exports as Pick<typeof import('../src/ui/components'), 'Button' | 'Field' | 'ListGroup' | 'Row'>;
}

test('mounted widgets register only explicit safe actions and retire old owners', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const registry = instrumentation.createWorkspaceUiWidgetRegistry();
  const { Button, Field, ListGroup, Row } = loadComponents();
  let human = 0, staged = '';
  const press: instrumentation.WorkspaceUiPressDescriptor = { id: 'open', effect: 'view', onPress: () => { staged = 'open'; return true; } };
  const field: instrumentation.WorkspaceUiFieldDescriptor = { id: 'field', effect: 'draft', shareValue: true, onChange: value => { staged = value; return true; } };
  const view = (busy: boolean, reveal: boolean) => React.createElement(instrumentation.WorkspaceUiWidgetContext.Provider, { value: registry },
    React.createElement(Button, { title: 'Open', onPress: () => { human++; }, busy, workspaceUi: press }),
    React.createElement(Button, { title: 'Delete', onPress: () => { human++; }, kind: 'danger', workspaceUi: { ...press, id: 'delete' } }),
    React.createElement(Button, { title: 'Ordinary', onPress: () => { human++; } }),
    React.createElement(Field, { label: 'Draft label', value: 'Draft', onChangeText() {}, maxLength: 6, workspaceUi: field }),
    React.createElement(Field, { label: 'Password', value: 'Secret', onChangeText() {}, secureTextEntry: true, workspaceUi: { ...field, id: 'password' } }),
    React.createElement(Row, { title: 'Repair', onPress: () => { human++; }, workspaceUi: { ...press, id: 'row', visible: reveal, sourceKey: 'exact-record' } }),
    React.createElement(ListGroup, { workspaceUi: { id: 'summary', kind: 'table', label: 'Records', summary: '1 shown' } }),
  );
  const action = { callId: 'fixture-call', observationRevision: 'fixture-observation', assertCurrent() {}, signal: new AbortController().signal, navigate: () => false };
  const read = (id: string) => registry.read().find(control => control.id === id);
  try {
    await act(async () => root.render(view(false, true)));
    assert.deepEqual(registry.read().map(control => control.id), ['open', 'field', 'row', 'summary']);
    assert.equal(read('row')?.kind, 'row');
    assert.equal(read('row')?.sourceKey, 'exact-record');
    assert.equal(read('summary')?.run, undefined);
    assert.equal(read('field')?.run?.('too long', action), false);
    assert.equal(read('field')?.run?.('Edited', action), true);
    assert.equal(staged, 'Edited');
    assert.equal(human, 0);
    dom.window.document.querySelector('button')!.click();
    assert.equal(human, 1);
    await act(async () => root.render(view(true, false)));
    assert.equal(read('row'), undefined);
    assert.equal(read('open')?.enabled, false);
    assert.equal(read('open')?.run?.(undefined, action), false);
    assert.equal(staged, 'Edited');
    await act(async () => root.render(null));
    assert.deepEqual(registry.read(), []);
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, previous);
    dom.window.close();
  }
});
