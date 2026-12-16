import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as canonical from '../src/lib/canonical-space';
import * as placeLabels from '../src/lib/campus-place-label';
import * as labels from '../src/lib/workspace-labels';
import * as hostel from '../src/lib/hostel-eligibility';
import * as exam from '../src/lib/room-exam-setup';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

const block = { id: 'block', campus_id: 'north', name: 'West Block', kind: 'building', code: 'WB', status: 'active' };
const floor = { ...block, id: 'floor', name: 'First floor', kind: 'floor', code: 'F1', parent_space_id: 'block' };
const room = { ...floor, id: 'room', name: 'Studio', kind: 'classroom', code: 'R01', parent_space_id: 'floor', capacity: 32 };
const places = [block, floor, room, { ...block, name: 'Annex', id: 'closed', code: 'AX', status: 'inactive' }];

async function mount(file: string, extraDependencies: Record<string, unknown> = {}) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById('root'));
  const Box = ({ title, message, children }: any) => React.createElement('div', null, title, message, children);
  const Button = ({ title, children, accessibilityLabel, accessibilityState, disabled, onPress }: any) =>
    React.createElement('button', { 'aria-label': accessibilityLabel, 'aria-expanded': accessibilityState?.expanded, disabled, onClick: onPress }, title, children);
  const controls = new Map<string, any>();
  const Input = (props: any) => { controls.set(props.label, props); return null; };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Text: Box, View: Box, Pressable: Button, StyleSheet: { create: (obj: any) => obj } },
    '../lib/workspace-labels': labels, '../lib/campus-place-label': placeLabels,
    '../ui/components': { ListGroup: Box, Empty: Box, Field: Input, Notice: Box, Section: Box, usePageScroll: () => () => {} },
    '../ui/DomainControls': { ChoiceMenu: Input, ControlButton: Button, LabeledSwitch: Input, Disclosure: Box },
    '../ui/theme': { useTheme: () => ({ colors: {} }) }, '../ui/Icon': { Icon: () => null },
    '../ui/Motion': { useDisclosureMotion: () => () => {} }, ...extraDependencies,
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  const source = readFileSync(new URL(`../src/features/${file}.tsx`, import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require(name: string) { return dependencies[name] ?? {}; } });
  const render = (props: any) => act(async () => root.render(React.createElement(exports[file === 'CanonicalSpaceCreate' ? 'NativePlaceCreate' : 'CampusPlaceHierarchy'], props)));
  const button = (name: string) => Array.from(document.querySelectorAll('button')).find(item => (item.getAttribute('aria-label') ?? item.textContent)?.startsWith(name));
  const click = (name: string) => act(async () => { const found = button(name); assert.ok(found, name); found.click(); });
  const close = async () => { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); };
  return { render, button, click, controls, close };
}

test('places disclose children, show the matching path and route actions to the exact place', async () => {
  const ui = await mount('CampusPlaceHierarchy');
  const expanded = new Set<string>(), actions: string[] = [];
  const props = { places, expanded, locked: false, search: '',
    onExpand: (id: string, open: boolean) => open ? expanded.add(id) : expanded.delete(id),
    onEdit: (id: string) => actions.push('edit ' + id), onAddChild: (id: string) => actions.push('add ' + id) };
  try {
    await ui.render(props);
    assert.equal(ui.button('West Block')?.getAttribute('aria-expanded'), 'false');
    assert.equal(ui.button('First floor'), undefined);
    await ui.click('West Block'); await ui.render(props);
    assert.equal(ui.button('West Block')?.getAttribute('aria-expanded'), 'true');
    await ui.click('First floor'); await ui.render(props);
    assert.match(ui.button('Studio')!.textContent!, /R01 · Capacity 32/);
    await ui.click('Add child place, First floor'); await ui.click('Studio');
    assert.deepEqual(actions, ['add floor', 'edit room']);
    await ui.render({ ...props, search: 'West R01' });
    assert.match(ui.button('Studio')!.textContent!, /West Block › First floor/);
    await ui.render({ ...props, search: 'annex' });
    assert.match(ui.button('Annex')!.textContent!, /Inactive/);
    assert.equal(ui.button('Add child place'), undefined);
    await ui.render({ ...props, locked: true });
    await ui.click('Edit place, West Block'); await ui.click('Studio');
    assert.deepEqual(actions, ['add floor', 'edit room']);
    assert.equal(document.querySelector('button button'), null);
  } finally { await ui.close(); }
});

test('new place keeps the exact parent, clears it on campus change and rechecks parent eligibility before save', async () => {
  const data = { school: { id: 'school' }, campuses: [{ id: 'north', name: 'North', status: 'active', is_primary: true },
    { id: 'south', name: 'South', status: 'active', is_primary: false }], spaces: places };
  let fresh = data;
  const sent: any[] = [];
  const ui = await mount('CanonicalSpaceCreate', {
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'admin' }, schoolId: 'school', environment: { mode: 'live' } }) },
    '../ui/BackNavigation': { ScreenBack: () => null, useScreenExitGuard: () => {} },
    '../lib/canonical-space': canonical, '../lib/room-exam-setup': exam, '../lib/hostel-eligibility': hostel,
    '../lib/api': { getApiOrigin: () => 'http://localhost' }, '@tanstack/react-query': { useQueryClient: () => ({}) },
    '../lib/query': { useApi: () => ({ data, refetch: async () => ({ data: fresh }) }) },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ run: async (body: unknown) => { sent.push(body); } }) },
    'expo-crypto': { randomUUID: () => '01234567-89ab-4def-8123-456789abcdef' },
    './DiscardRetainedSetupWrite': { DiscardRetainedSetupWrite: () => null },
  });
  const change = (key: string, value: string) => act(async () => {
    const input = ui.controls.get(key);
    (input.onChangeText ?? input.onChange)(value);
  });
  try {
    await ui.render({ initialParentId: 'floor', allowRepeat: true });
    const parent = ui.controls.get('Inside (optional)');
    assert.equal(parent.value, 'floor');
    assert.equal(parent.options.find((item: any) => item.value === 'floor').label, 'West Block › First floor (F1)');
    assert.equal(parent.options.some((item: any) => item.value === 'closed'), false);
    await change('Place name', 'Room 102'); await change('Place type', 'classroom');
    fresh = { ...data, spaces: [block] };
    await ui.click('Save place');
    assert.equal(sent.length, 0);
    assert.match(document.body.textContent!, /Choose a current parent place/);
    fresh = { ...data, campuses: data.campuses.map(campus => ({ ...campus, is_primary: campus.id === 'south' })) };
    await ui.click('Save and add another');
    assert.equal(sent[0].body.campus_id, 'north');
    assert.equal(sent[0].body.parent_space_id, 'floor');
    await change('Campus', 'south');
    await ui.click('Save place');
    assert.equal(sent[1].body.campus_id, 'south');
    assert.equal(sent[1].body.parent_space_id, null);
  } finally { await ui.close(); }
});
