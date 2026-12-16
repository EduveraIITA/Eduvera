import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as copy from '../src/features/gate/visitor-entry-copy';
import * as visitor from '../src/lib/gate-visitor';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
const Field = ({ label, placeholder, value }: { label: string; placeholder: string; value: string }) => React.createElement('input', { 'aria-label': label, placeholder, value, readOnly: true });
const Choice = ({ label, showLabel, value, options, onChange }: { label: string; showLabel?: boolean; value: string; options: Array<{ value: string; label: string }>; onChange(value: string): void }) => React.createElement('label', null, showLabel ? label : null,
  React.createElement('select', { 'aria-label': label, value, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value) }, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label))));

test('visitor entry presents localized labels and examples without changing the host choice semantics', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const calls: unknown[] = [];
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'user' }, environment: { mode: 'live' } }) }, '../lib/api': { getApiOrigin: () => 'http://localhost' },
    '../lib/query': { useApi: () => ({ data: { hosts: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Campus host' }] }, isPending: false }) },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ locked: false, busy: false, run: (action: unknown) => calls.push(action) }) },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} }, '../lib/gate-visitor': visitor,
    '../ui/BackNavigation': { ScreenBack: Box, useScreenExitGuard: () => {} },
    '../ui/components': { Empty: Box, Field, Loading: Box, Notice: ({ message }: { message: string }) => React.createElement('p', null, message), Row: Box },
    '../ui/DomainControls': { ChoiceMenu: Choice, ControlButton: Button }, './gate/visitor-entry-copy': copy,
  };
  const source = readFileSync(new URL('../src/features/GateVisitorEntry.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const exports = {} as { GateVisitorEntry: React.ComponentType<any> };
  runInNewContext(output, { exports, Uint8Array, ArrayBuffer, require: (name: string) => deps[name] ?? {} });
  try {
    for (const language of ['en', 'hi'] as const) {
      const t = copy.gateVisitorEntryCopy(language);
      await act(async () => root.render(React.createElement(exports.GateVisitorEntry, { key: language, href: '/areas/in-out/operate', schoolId: 'school', language, onSaved() {}, onClose() {} })));
      for (const [label, example] of [[t.name, t.nameExample], [t.phone, t.phoneExample], [t.purpose, t.purposeExample]]) {
        assert.equal((dom.window.document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement).placeholder, example);
      }
      for (const label of [t.category, t.host]) assert.ok([...dom.window.document.querySelectorAll('label')].some(item => item.textContent?.startsWith(label)), label);
      assert.ok((dom.window.document.body.textContent ?? '').includes(t.observed));
      const host = dom.window.document.querySelector(`select[aria-label="${t.host}"]`) as HTMLSelectElement;
      await act(async () => { host.value = '11111111-1111-4111-8111-111111111111'; host.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
      assert.ok((dom.window.document.body.textContent ?? '').includes(t.wait));
      assert.equal([...dom.window.document.querySelectorAll('button')].find(button => button.textContent === t.request)?.disabled, true);
      assert.equal(calls.length, 0);
    }
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
