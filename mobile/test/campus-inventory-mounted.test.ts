import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as equipment from '../src/lib/equipment-details';
import * as labels from '../src/lib/workspace-labels';
import { themePalettes } from '../src/ui/theme-tokens';

const require = createRequire(import.meta.url);
const code = ts.transpileModule(readFileSync(new URL('../src/features/CampusInventory.tsx', import.meta.url), 'utf8'),
  { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

for (const mode of ['live', 'simulation'] as const) test('authorized ' + mode + ' catalogue resolves imported IDs against fresh data and filters equipment by campus', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<main></main>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = require('react-dom/client').createRoot(dom.window.document.querySelector('main'));
  const noop = () => {};
  const Box = ({ title, children, detail }: any) => React.createElement('div', null, title, detail, children);
  const Button = ({ title, onPress, disabled, detail, children, icon }: any) => React.createElement('button', { onClick: onPress, disabled, 'data-icon': icon }, title, detail, children);
  let editor: any;
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: Box, View: Box },
    '../lib/workspace-labels': labels, '../lib/equipment-details': equipment,
    '../ui/Icon': { Icon: () => null },
    '../ui/theme': { useTheme: () => ({ colors: themePalettes[mode].dark }) },
    '../ui/components': { PageTitle: Box, ListGroup: Box, Row: Button, Section: Box, SearchField: Box, Empty: Box, usePageScroll: () => noop },
    '../ui/DomainControls': { SegmentedControl: Box, Facts: Box, ControlButton: Button },
    '../ui/BackNavigation': { ScreenBack: Button },
    './ResourceCatalog': { ResourceTopologyEditor: (props: any) => { editor = props; return null; } },
    './DomainScreenSupport': { DomainText: Box, DomainPages: () => null },
    '../lib/query': {},
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(code, { exports, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
  const campus = { id: 'north', name: 'North', status: 'active' };
  const type = { id: 'new', name: 'Piano', code: 'ART', category: 'other', tracking_mode: 'individual', is_active: true };
  const holding = { campus_id: 'north', id: 'a', resource_type_id: type.id, resource_type_name: type.name, name: 'Stage instrument', quantity: 1, unit_label: 'units', tracking_mode: 'individual', asset_tag: 'A-1', state: 'available' };
  const catalogue = { campuses: [campus], spaces: [], holdings: [holding, { ...holding, id: 'b', name: 'South instrument', campus_id: 'south' }],
    resource_types: [{ ...type, id: 'old', name: 'Microphone', code: 'MIC' }, type] };
  const receipt = { commandId: 'confirmed', count: 1, ids: new Set(['new']) };
  const render = (data: typeof catalogue) => act(async () => root.render(React.createElement(exports.CampusInventory!, {
    campus, catalogue: data, initialView: 'equipment', resourceTypeImport: receipt, write: {}, saved: 0, locked: false,
  })));
  const text = () => dom.window.document.body.textContent ?? '';
  const press = (prefix: string) => act(async () => {
    const control = Array.from<HTMLButtonElement>(dom.window.document.querySelectorAll('button')).find(el => el.textContent?.startsWith(prefix));
    assert.ok(control, prefix); control.click();
  });
  try {
    await render(catalogue);
    assert.match(text(), /1 type imported/); assert.match(text(), /Piano/); assert.doesNotMatch(text(), /Microphone/);
    await render({ ...catalogue, resource_types: catalogue.resource_types.slice(0, 1) });
    assert.match(text(), /Matching records unavailable/); assert.doesNotMatch(text(), /Piano|Microphone/);
    await render(catalogue); await press('Add resource type');
    await act(async () => editor.onTypeCreated('MIC'));
    assert.match(text(), /Microphone/);
    await press('Resource types'); assert.doesNotMatch(text(), /1 type imported/);
    await press('Piano'); assert.match(text(), /Stage instrument/);
    assert.equal(dom.window.document.querySelector('[data-icon="resource-music"]')?.textContent?.startsWith('Stage instrument'), true);
    assert.match(text(), /A-1/); assert.match(text(), /Campus inventory/);
    assert.doesNotMatch(text(), /South instrument/);
    await press('Add equipment'); assert.equal(editor.initialResourceTypeId, type.id); assert.equal(editor.initialCampusId, campus.id);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
