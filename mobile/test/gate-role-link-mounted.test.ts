import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as gate from '../src/lib/gate-management';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ title, onPress }: { title: string; onPress?: () => void }) => React.createElement('button', { onClick: onPress }, title);
const Row = ({ title, detail, onPress }: { title: string; detail?: string; onPress?: () => void }) => React.createElement('button', { onClick: onPress }, title, ' ', detail);

test('Gate management offers role setup only to the current admin with the contributed setup link', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  let role = 'admin';
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box, Text: Box, Platform: { OS: 'web' }, AppState: { addEventListener: () => ({ remove() {} }) } },
    'expo-router': { useIsFocused: () => true }, '../ui/theme': { useTheme: () => ({ colors: { muted: '#888' } }) },
    '../auth/SessionProvider': { useSession: () => ({ status: 'authenticated', schoolId: 'school', memberships: [{ school_id: 'school', role }], environment: { mode: 'live' }, scopeKey: 'scope', user: { id: 'admin' } }) },
    '../lib/query': { useCampusTransportHealthy:()=>false,useApi: () => ({ data: { visitors: [], activity: [] }, isPending: false, isError: false, refetch: async () => ({}) }) },
    '../lib/campus-live-signals':{useCampusLiveSignal:()=>{},campusPassWasInvalidated:()=>false},
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} }, '../lib/use-operation-clock': { useOperationClock: () => ({}) },
    '../lib/gate-command': { useGateCommand: () => ({ locked: false, busy: false }) }, '../lib/use-gate-pass-journal': { useGatePassJournal: () => ({ journal: { ready: true, blocked: false, busy: false, pending: null } }) },
    '../lib/gate-management': gate, '../ui/BackNavigation': { useScreenExitGuard() {} },
    '../ui/components': { Page: Box, Row, Section: Box, Empty: Box, Loading: Box, Notice: Box, Field: Box, SearchField: Box },
    '../ui/DomainControls': { ChoiceMenu: Box, ControlButton: Button },
  };
  const source = readFileSync(new URL('../src/features/GateManagement.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const exports = {} as { GateManagement: React.ComponentType<any> };
  runInNewContext(output, { exports, URLSearchParams, Date, require: (name: string) => deps[name] ?? {} });
  const destinations: string[] = [], manifest = { more: { setup: [{ key: 'responsibilities', href: '/more/setup/responsibilities' }] } };
  const render = (value = manifest) => act(async () => root.render(React.createElement(exports.GateManagement, { href: '/areas/in-out/manage', schoolId: 'school', manifest: value, onNavigate: (href: string) => destinations.push(href) })));
  try {
    await render();
    const link = [...dom.window.document.querySelectorAll('button')].find(button => button.textContent?.startsWith('Set up Gate access'));
    assert.ok(link); assert.match(link.textContent ?? '', /Create or review roles, then assign them to staff/);
    await act(async () => link.click()); assert.deepEqual(destinations, ['/more/setup/responsibilities?section=roles']);
    await render({ more: { setup: [] } }); assert.equal([...dom.window.document.querySelectorAll('button')].some(button => button.textContent?.startsWith('Set up Gate access')), false);
    role = 'staff'; await render(); assert.equal([...dom.window.document.querySelectorAll('button')].some(button => button.textContent?.startsWith('Set up Gate access')), false);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
