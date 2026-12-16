import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as icons from '../../packages/contracts/src/resource-icons';
import * as equipment from '../src/lib/equipment-details';
import * as institution from '../../packages/contracts/src/institution';
import * as policy from '../src/lib/resources-policy';
import * as topology from '../src/lib/campus-topology';
import * as labels from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/ResourceCatalog.tsx', import.meta.url), 'utf8');

test('catalogue editor shows readable labels, explains tracking, and keeps category values in the saved command', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const inputs = new Map<string, (value: string) => void>(), props = new Map<string, any>(), sent: any[] = [];
  const catalogue = {
    school: { id: 'school', timezone: 'Asia/Kolkata' }, campuses: [{ id: 'main', status: 'active', name: 'Main' }], spaces: [], holdings: [],
    resource_types: [
      { id: 'type1', name: 'Digital Piano', code: 'ART-KEYBOARD', is_active: true, tracking_mode: 'individual', revision: 1 },
      { id: 'type2', name: 'Music Stand', code: 'ART-MUSIC-STAND', is_active: true, tracking_mode: 'pooled', revision: 1 },
      { id: 'inactive', name: 'Old type', code: 'OLD', is_active: false, tracking_mode: 'individual', revision: 1 },
    ],
    supports_equipment_details: false, supports_resource_type_csv: true, supports_resource_type_icons: true,
  };
  let csv: any, closed = 0;
  const Box = ({ children, title, message }: any) => React.createElement('div', null, title, message, children);
  const Input = ({ label, value, onChange, onChangeText, options, ...rest }: any) => {
    inputs.set(label, onChangeText ?? onChange); props.set(label, { value, options, ...rest });
    return React.createElement('div', null, label, options?.find((item: any) => item.value === value)?.label);
  };
  const Button = ({ title, disabled, onPress, children, accessibilityLabel }: any) => React.createElement('button', { disabled, onClick: onPress, 'aria-label': accessibilityLabel }, title, children);
  const Switch = ({ label, value, onChange, disabled }: any) => React.createElement('button', { disabled, onClick: () => onChange(!value) }, label);
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: Box, View: Box, Pressable: Button },
    '../../../packages/contracts/src/institution': institution, '../../../packages/contracts/src/resource-icons': icons,
    '../lib/workspace-labels': labels, '../lib/resources-policy': policy,
    '../lib/campus-topology': topology,
    './CampusSetupCsv': { CampusSetupCsv: (input: any) => { csv = input; return React.createElement('div', null, 'CSV importer'); } },
    '../lib/equipment-details': { ...equipment, equipmentTextFields: [], equipmentDateFields: [] },
    '../ui/Icon': { Icon: () => null },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/api': { apiFetch: async () => catalogue },
    '../ui/BackNavigation': { ScreenBack: () => null, useScreenExitGuard: () => {} },
    '../ui/DomainControls': { ChoiceMenu: Input, SegmentedControl: Input, ControlButton: Button, Disclosure: Box, LabeledSwitch: Switch },
    '../ui/components': { Button, Section: Box, Field: Input, Notice: Box, Row: Button, usePageScroll: () => () => {} },
    '../ui/theme': { useTheme: () => ({ colors: { muted: '#777' } }) },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require(name: string) { return dependencies[name] ?? {}; } });
  const root = createRoot(dom.window.document.getElementById('root'));
  const write = { busy: false, action: null, run: async (command: any) => { sent.push(command); } };
  const open = (mode: string, parameters: Record<string, unknown> = {}) => act(async () => root.render(React.createElement(exports.ResourceTopologyEditor, { key: mode, mode, setupRoot: '/setup/', catalogue, write, locked: false, saved: 0, onClose() { closed++; }, ...parameters })));
  const change = (name: string, value: string) => act(async () => { assert.ok(inputs.get(name)); inputs.get(name)!(value); });
  try {
    await open('type');
    assert.match(dom.window.document.body.textContent, /Track each copy separately with its own asset tag/);
    assert.equal(props.get('Category').options.find((option: any) => option.value === 'lab_equipment')?.label, 'Lab equipment');
    await change('Category', 'lab_equipment');
    await change('Tracking', 'pooled');
    assert.match(dom.window.document.body.textContent, /Track one total per location. Individual copies cannot be issued/);
    await change('Name', 'Science kits'); await change('Code', 'SCIENCE');
    const button = (name: string) => [...dom.window.document.querySelectorAll('button')].find((item: any) => item.textContent === name) as HTMLButtonElement;
    await act(async () => button('I reviewed this resource type.').click());
    assert.equal(button('Save resource type').disabled, false);
    await change('Unit label', 'kits');
    assert.equal(button('Save resource type').disabled, true, 'changing a field invalidates the review');
    await act(async () => button('I reviewed this resource type.').click());
    await act(async () => button('Icon').click());
    await change('Find an icon', 'piano');
    await act(async () => button('Musical instruments').click());
    assert.equal(button('Save resource type').disabled, true, 'choosing an icon invalidates the old review');
    await act(async () => button('I reviewed this resource type.').click());
    await act(async () => button('Save resource type').click());
    assert.equal(sent.length, 1); assert.equal(sent[0].body.category, 'lab_equipment'); assert.equal(sent[0].body.icon_code, 'music'); assert.equal(sent[0].body.tracking_mode, 'pooled');
    await open('holding', { initialResourceTypeId: 'type1', initialCampusId: 'main' });
    assert.equal(props.get('Resource type').value, 'type1');
    assert.equal(props.get('Resource type').options[1].label, 'Digital Piano · ART-KEYBOARD');
    assert.equal(props.get('Equipment name').value, 'Digital Piano');
    assert.equal(button('I reviewed this equipment.').disabled, true);
    await change('Asset tag', 'PIANO-001');
    await act(async () => button('I reviewed this equipment.').click());
    await act(async () => button('Save equipment').click());
    assert.equal(sent.length, 2);
    assert.equal(sent[1].body.resource_type_id, 'type1');
    assert.equal(sent[1].body.asset_tag, 'PIANO-001');
    assert.equal(sent[1].body.quantity, 1);
    await change('Equipment name', 'Custom item');
    await change('Resource type', 'type2');
    assert.equal(props.get('Equipment name').value, 'Custom item');
    assert.equal(button('I reviewed this equipment.').disabled, true);
    assert.match(dom.window.document.body.textContent, /Clear these details/);
    await change('Asset tag', '');
    await change('Quantity', '7');
    await act(async () => button('I reviewed this equipment.').click());
    await act(async () => button('Save equipment').click());
    assert.equal(sent[2].body.asset_tag, null);
    assert.equal(sent[2].body.quantity, 7);
    await open('holding', { key: 'inactive', initialResourceTypeId: 'inactive', initialCampusId: 'main' });
    assert.equal(props.get('Resource type').value, '');
    assert.equal(button('I reviewed this equipment.').disabled, true);
    assert.equal(props.get('Notes').placeholder, 'e.g. Stored in the equipment cupboard');
    assert.equal(props.get('Notes').value, '');
    const direct = { openTypeImport: true, resourceTypeImport: { commandId: 'older', count: 2 } };
    await open('type', direct);
    assert.equal(csv.returnToTypes, true);
    assert.equal(csv.count, undefined, 'a previous result never completes a new upload');
    await open('type', { ...direct, resourceTypeImport: { commandId: 'new', count: 3 } });
    assert.equal(csv.count, 3);
    await act(async () => csv.onClose());
    assert.equal(closed, 1);
    await open('type', { key: 'draft' });
    await change('Name', 'Unsaved name');
    await act(async () => button('Upload CSV').click());
    await open('type', { key: 'draft', resourceTypeImport: { commandId: 'from-editor', count: 5 } });
    assert.equal(csv.count, 5);
    assert.equal(csv.returnToTypes, false, 'an existing single-type draft is preserved');
    await act(async () => csv.onClose());
    assert.equal(closed, 1);
    assert.equal(props.get('Name').value, 'Unsaved name');
    await open('type', { key: 'clean' });
    await act(async () => button('Upload CSV').click());
    await open('type', { key: 'clean', resourceTypeImport: { commandId: 'without-draft', count: 5 } });
    assert.equal(csv.returnToTypes, true);
    await act(async () => csv.onClose());
    assert.equal(closed, 2);
    await open('type', { ...direct, key: 'unsupported', catalogue: { ...catalogue, supports_resource_type_csv: false } });
    assert.doesNotMatch(dom.window.document.body.textContent, /CSV importer|Upload CSV/);
    assert.equal(sent.length, 3);
  } finally {
    await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous);
  }
});
