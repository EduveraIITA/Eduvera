import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as policy from '../src/features/OrganizationPolicy';
import * as labels from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url), { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/OrganizationScreen.tsx', import.meta.url), 'utf8');

test('organization node form identifies each selector without changing the underlying choices or writing', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const fields = new Map<string, any>(), choices = new Map<string, any>(); let writes = 0;
  const Box = ({ children, title, message }: any) => React.createElement('div', null, title, message, children);
  const Button = ({ title, disabled, onPress }: any) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Field = ({ label, value, placeholder, onChangeText }: any) => { fields.set(label, { value, placeholder, onChangeText }); return React.createElement('div', null, label); };
  const Choice = ({ label, value, options, showLabel, onChange }: any) => { choices.set(label, { value, options, showLabel, onChange }); return React.createElement('div', null, label); };
  const writer = { busy: false, locked: false, pending: null, run: () => { writes++; } };
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box, Text: Box, ScrollView: Box },
    'react-native-safe-area-context': { SafeAreaView: Box }, 'expo-crypto': { randomUUID },
    '../lib/workspace-labels': labels, './OrganizationPolicy': policy,
    '../ui/BackNavigation': { ScreenBack: () => null, useScreenExitGuard: () => {} },
    '../ui/DomainControls': { ChoiceMenu: Choice, ControlButton: Button, Facts: Box }, '../ui/Motion': { MotionModal: Box },
    '../ui/components': { Page: Box, Section: Box, Field, Notice: Box, Empty: Box, Row: Box, Button, SearchField: Box },
    '../ui/theme': { useTheme: () => ({ colors: { canvas: '#fff', ink: '#000', muted: '#777' } }) },
    './GovernanceScreen': { useSetupSourceWriter: () => writer, SetupToggle: Box }, './SetupCommand': { useSetupCommand: () => writer, SetupCommandStatus: () => null },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText + '\nexports.OrganizationEditor = OrganizationEditor;',
    { exports, URLSearchParams, require(name: string) { return deps[name] ?? {}; } });
  const root = createRoot(dom.window.document.getElementById('root'));
  const data = { revision: 1, nodes: [], staff: [], can_edit: true };
  const button = (name: string) => [...dom.window.document.querySelectorAll('button')].find((item: any) => item.textContent === name) as HTMLButtonElement;
  try {
    await act(async () => root.render(React.createElement(exports.OrganizationEditor, { schoolId: 'school', href: '/more/setup/organization', data, refresh: async () => {}, readError: false })));
    await act(async () => button('Add top-level node').click());
    for (const label of ['Node type', 'Node colour', 'Reports within', 'Head (optional)']) assert.equal(choices.get(label).showLabel, true, label);
    assert.equal(fields.get('Description').placeholder, 'e.g. Coordinates facilities and maintenance');
    assert.equal(fields.get('Description').value, '');
    await act(async () => choices.get('Node type').onChange('department'));
    await act(async () => choices.get('Node colour').onChange('blue'));
    assert.equal(choices.get('Node type').value, 'department'); assert.equal(choices.get('Node colour').value, 'blue');
    assert.equal(writes, 0); assert.deepEqual(data.nodes, []);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
