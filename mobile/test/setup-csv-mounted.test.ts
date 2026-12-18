import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as institution from '../../packages/contracts/src/institution';
import * as csv from '../src/lib/setup-csv';
import * as labels from '../src/lib/workspace-labels';
import * as places from '../src/lib/campus-place-label';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/CampusSetupCsv.tsx', import.meta.url), 'utf8');
const types = csv.setupCsvTemplate('resource_types').text + 'Tripod,AV-TRIPOD,other,individual,units,true\nCable,AV-CABLE,other,pooled,units,true';
const campus = { id: 'east', name: 'East campus', status: 'active' };
const catalogue = { school: { name: 'Example Institute' }, campuses: [campus], spaces: [], holdings: [], resource_types: [] };

test('setup import reviews a chosen file without committing, catches stale and misplaced records, and returns to the correct list', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const sent: csv.SetupCsvRows[] = [], removed: string[] = [];
  let closed = 0, draft = '', edit: (text: string) => void;
  const Box = ({ title, message, detail, children }: any) => React.createElement('div', null, title, message, detail, children);
  const Button = ({ title, disabled, onPress }: any) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Field = ({ value, onChangeText }: any) => { draft = value; edit = onChangeText; return React.createElement('textarea', { readOnly: true, value }); };
  const noop = () => {};
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: Box, View: Box },
    '../../../packages/contracts/src/institution': institution,
    '../lib/workspace-labels': labels, '../lib/campus-place-label': places, '../lib/setup-csv': csv,
    '../lib/private-file': {
      pickPrivateFile: async () => ({ name: 'catalogue.csv', uri: 'file://chosen' }),
      readPrivateFile: async () => ({ bytes: new TextEncoder().encode(types) }),
      removePrivateFile: async (uri: string) => { removed.push(uri); },
    },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
    '../ui/BackNavigation': { ScreenBack: () => null, useScreenExitGuard: noop },
    '../ui/DomainControls': { ControlButton: Button, Disclosure: Box },
    '../ui/components': { Button, Field, Section: Box, Notice: Box, Row: Box, ListGroup: Box, usePageScroll: () => noop },
    './DomainScreenSupport': { DomainText: Box, DomainPages: () => null },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, TextDecoder, Error, require: (name: string) => dependencies[name] ?? {} });
  const root = createRoot(dom.window.document.getElementById('root'));
  const render = (kind: csv.SetupCsvKind, extra = {}) => act(async () => root.render(React.createElement(exports.CampusSetupCsv!, {
    key: kind, kind, data: catalogue, capture: () => noop, locked: false, busy: false, retained: false,
    ...(kind === 'resource_types' ? { returnToTypes: true } : { campus, backHref: '/campus' }),
    onClose: () => { closed++; }, onSave: (value: csv.SetupCsvRows) => sent.push(value), ...extra,
  })));
  const body = () => dom.window.document.body.textContent ?? '';
  const button = (title: string) => Array.from<HTMLButtonElement>(dom.window.document.querySelectorAll('button')).find(item => item.textContent === title);
  const press = (title: string) => act(async () => { const control = button(title); assert.ok(control, title); control.click(); });
  try {
    await render('resource_types');
    await press('Choose CSV file');
    assert.deepEqual(removed, ['file://chosen']);
    assert.match(body(), /Review resource types/);
    assert.match(body(), /Example Institute · All campuses/);
    assert.match(body(), /AV-TRIPOD/);
    assert.match(body(), /AV-CABLE/);
    assert.equal(sent.length, 0);
    await render('resource_types', { retained: true });
    assert.equal(button('Import 2 resource types')?.disabled, true);
    assert.equal(button('Edit CSV')?.disabled, true);
    await render('resource_types', { data: { ...catalogue, resource_types: csv.readSetupCsv('resource_types', types).rows } });
    await press('Import 2 resource types');
    assert.match(body(), /Every code in this CSV is already in Resource types/);
    assert.equal(sent.length, 0);
    await render('resource_types');
    await press('Edit CSV');
    assert.equal(draft, types);
    await press('Review CSV');
    await press('Import 2 resource types');
    assert.deepEqual(sent, [csv.readSetupCsv('resource_types', types)]);
    await render('resource_types', { count: 2 });
    assert.match(body(), /2 resource types added to Example Institute/);
    await press('View resource types');
    assert.equal(closed, 1);
    const duplicateRows = csv.readSetupCsv('resource_types', types).rows.map((row, index) => ({ ...row, id: 'saved-' + index }));
    const displayed: string[] = [];
    await render('resource_types', { key: 'repeat', data: { ...catalogue, resource_types: [...duplicateRows, { id: 'other', code: 'NOT-IN-FILE' }] },
      onViewExisting: (ids: ReadonlySet<string>) => displayed.push(...ids) });
    await press('Choose CSV file');
    assert.equal(button('Import 2 resource types'), undefined);
    await press('View existing types');
    assert.deepEqual(displayed, ['saved-0', 'saved-1']);
    assert.equal(sent.length, 1);
    await render('equipment');
    await press('Choose CSV file');
    assert.match(body(), /belongs in Resource types/);
    assert.equal(button('Import 2 equipment records'), undefined);
    await press('Clear CSV');
    assert.doesNotMatch(body(), /belongs in Resource types/);
    await render('spaces');
    await press('Paste CSV');
    await act(async () => edit(csv.setupCsvTemplate('spaces').text + 'Library,LIB,library,,30'));
    await press('Review CSV');
    assert.match(body(), /East campus/);
    assert.match(body(), /Capacity 30/);
    await press('Import 1 place');
    assert.equal(sent[1]?.kind, 'spaces');
    await render('equipment', { data: { ...catalogue,
      holdings: [{ asset_tag: 'IN-USE', name: 'Existing panel' }],
      resource_types: [{ code: 'AV-DISPLAY', tracking_mode: 'individual', unit_label: 'units', is_active: true }],
    } });
    await press('Paste CSV');
    await act(async () => edit(csv.setupCsvTemplate('equipment').text +
      'First panel,AV-DISPLAY,,1,IN-USE\nSecond panel,AV-DISPLAY,,1,NEW-TAG\nThird panel,AV-DISPLAY,,1,NEW-TAG'));
    await press('Review CSV');
    assert.match(body(), /2 rows with a duplicate asset tag/);
    assert.match(body(), /Already in equipment · Existing panel/);
    assert.match(body(), /Same tag as item 2 in this file/);
    assert.equal(button('Import 3 equipment records')?.disabled, true);
    assert.equal(sent.length, 2);
    await press('Change tag');
    await act(async () => edit('REPLACEMENT'));
    await press('Apply tag');
    await press('Skip 1 conflicting row');
    assert.match(body(), /1 row skipped · 2 rows to import/);
    await press('Restore row');
    assert.equal(button('Import 3 equipment records')?.disabled, true);
    await press('Skip row');
    await press('Edit CSV');
    assert.match(draft, /First panel,AV-DISPLAY,,1,REPLACEMENT/);
    assert.doesNotMatch(draft, /Third panel/);
    await press('Review CSV');
    await press('Import 2 equipment records');
    assert.deepEqual(JSON.parse(JSON.stringify(sent[2])), csv.readSetupCsv('equipment', csv.setupCsvTemplate('equipment').text +
      'First panel,AV-DISPLAY,,1,REPLACEMENT\nSecond panel,AV-DISPLAY,,1,NEW-TAG'));
  } finally {
    await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous);
  }
});
