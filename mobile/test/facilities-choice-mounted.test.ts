import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { facilitiesPeople } from '../src/lib/facilities-operations';

const require = createRequire(import.meta.url);
const activeId = '11111111-1111-4111-8111-111111111111', offlineId = '22222222-2222-4222-8222-222222222222';
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
const Row = ({ title, onPress }: { title: string; onPress?: () => void }) => onPress ? React.createElement('button', { onClick: onPress }, title) : React.createElement('div', null, title);
const Search = ({ label, value, onChangeText, onSubmit, onClear, disabled }: { label: string; value: string; onChangeText(value: string): void; onSubmit(): void; onClear(): void; disabled: boolean }) => React.createElement('div', null,
  React.createElement('input', { 'aria-label': label, value, disabled, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChangeText(event.target.value) }),
  React.createElement('button', { disabled, onClick: onSubmit }, 'Submit search'), React.createElement('button', { disabled, onClick: () => { onChangeText(''); onClear(); } }, 'Clear search'));

function loadFacilities(dependencies: Record<string, unknown>) {
  const source = readFileSync(new URL('../src/features/FacilitiesScreen.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText + '\nexports.Picker = FacilitiesChoices; exports.PhotoChooser = RepairPhotoChooser;';
  const empty = new Proxy({}, { get: () => () => undefined });
  const exports = {} as { Picker: React.ComponentType<any>; PhotoChooser: React.ComponentType<any> };
  runInNewContext(code, { exports, Error, URLSearchParams, require: (name: string) => dependencies[name] ?? empty });
  return exports;
}

function picker(paths: string[]) {
  const data = { campuses: [], places: [{ id: 'place-a', label: 'Room 101', location_label: 'North › Room 101', revision: 3 }], holdings: [{ id: 'item-a', label: 'Projector', asset_tag: 'A-17', location_label: 'North › Room 101', map_status_supported: true, revision: 4 }],
    people: [{ id: activeId, label: 'Active handler', revision: 7, has_app_access: true }, { id: offlineId, label: 'Offline worker', revision: 4, has_app_access: false, active_staff: true }],
    pagination: { places_has_more: false, holdings_has_more: false, people_has_more: false, page: 1, page_size: 25 } };
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    '../lib/query': { useApi: (path: string) => { paths.push(path); return { data, isPending: false, error: null }; } },
    '../lib/facilities-operations': { facilitiesPeople },
    '../ui/components': { Section: Box, Field: Search, Button, Loading: Box, Empty: Box, Row, ListGroup: Box, SearchField: Search },
    '../ui/DomainControls': { ControlButton: Button }, '../ui/BackNavigation': { ScreenBack: Box },
    '../ui/CampusFilter': { CampusFilter: ({ value, onChange }: { value: string; onChange(value: string): void }) => React.createElement('select', { 'aria-label': 'Campus', value, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value) }, React.createElement('option', { value: '' }, 'All'), React.createElement('option', { value: 'north' }, 'North')) },
    './DomainScreenSupport': { DomainPages: () => null },
  };
  return loadFacilities(deps).Picker;
}

test('repair place and item picker preserves search, scope, exact selection and locked state', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const paths: string[] = [], selected: any[] = [], Picker = picker(paths);
  const render = (kind: string, locked = false) => act(async () => root.render(React.createElement(Picker, { key: kind, root: '/repairs', kind, write: { locked }, onSelected: (item: unknown) => selected.push(item), onClose: () => {} })));
  try {
    await render('places');
    const input = dom.window.document.querySelector('input[aria-label="Find a place"]') as HTMLInputElement;
    assert.ok(input);
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, ' Room '); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
    await act(async () => [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Submit search')!.click());
    assert.equal(new URL(paths.at(-1)!, 'http://local').searchParams.get('search'), 'Room');
    await act(async () => { const campus = dom.window.document.querySelector('select')!; campus.value = 'north'; campus.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    assert.equal(new URL(paths.at(-1)!, 'http://local').searchParams.get('campus_id'), 'north');
    await act(async () => [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'North › Room 101')!.click());
    assert.equal(JSON.stringify(selected[0]), JSON.stringify({ id: 'place-a', label: 'North › Room 101', mapStatus: false, revision: 3 }));
    await render('holdings');
    assert.ok(dom.window.document.querySelector('input[aria-label="Find an item"]'));
    await act(async () => [...dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Projector · A-17 · North › Room 101')!.click());
    assert.equal(JSON.stringify(selected[1]), JSON.stringify({ id: 'item-a', label: 'Projector · A-17 · North › Room 101', mapStatus: true, revision: 4 }));
    await render('holdings', true);
    assert.equal(dom.window.document.querySelector('input[aria-label="Find an item"]')?.hasAttribute('disabled'), true);
    assert.equal([...dom.window.document.querySelectorAll('button')].some(button => button.textContent === 'Projector · A-17 · North › Room 101'), false);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});

test('grouped responsibility picker keeps scoped search, exact person and offline eligibility', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const paths: string[] = [], selected: unknown[] = [], Picker = picker(paths);
  const render = (allowOfflineStaff: boolean, locked = false) => act(async () => root.render(React.createElement(Picker, { key: String(allowOfflineStaff), root: '/repairs', kind: 'people', repairId: 'repair-a', appAccessOnly: !allowOfflineStaff, allowOfflineStaff, write: { locked }, onSelected: (item: unknown) => selected.push(item), onClose: () => {} })));
  const button = (title: string) => [...dom.window.document.querySelectorAll('button')].find(node => node.textContent === title) as HTMLButtonElement | undefined;
  try {
    await render(false);
    const input = dom.window.document.querySelector('input[aria-label="Find a person"]') as HTMLInputElement;
    assert.ok(input);
    assert.equal(button('Offline worker · No app access'), undefined);
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, ' Active '); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
    await act(async () => button('Submit search')!.click());
    assert.equal(new URL(paths.at(-1)!, 'http://local').searchParams.get('repair_id'), 'repair-a');
    assert.equal(new URL(paths.at(-1)!, 'http://local').searchParams.get('search'), 'Active');
    await act(async () => button('Active handler')!.click());
    assert.deepEqual(JSON.parse(JSON.stringify(selected[0])), { id: activeId, label: 'Active handler', mapStatus: false, revision: 7, hasAppAccess: true });
    await render(true);
    await act(async () => button('Offline worker · No app access')!.click());
    assert.deepEqual(JSON.parse(JSON.stringify(selected[1])), { id: offlineId, label: 'Offline worker', mapStatus: false, revision: 4, hasAppAccess: false });
    await render(false, true);
    assert.equal(button('Active handler'), undefined);
    assert.equal(dom.window.document.querySelector('input[aria-label="Find a person"]')?.hasAttribute('disabled'), true);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});

test('discarding a staged repair photo clears a failed replacement message', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const file = { uri: 'local-photo', name: 'original-photo.png', type: 'image/png', size: 128, hash: 'fixture-hash' };
  const { PhotoChooser } = loadFacilities({
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: Box, AppState: { addEventListener: () => ({ remove() {} }) } },
    'expo-router': { useIsFocused: () => true }, 'expo-camera': { useCameraPermissions: () => [null, () => {}] },
    '../ui/components': { Button, Loading: Box, Row, Notice: ({ message }: { message: string }) => React.createElement('p', null, message) },
    '../ui/DomainControls': { ControlButton: Button }, '../ui/PrivateFilePreview': { PrivateFilePreview: () => null }, './DomainScreenSupport': { DomainText: Box },
    '../lib/api': { captureApiContext: () => ({ assertCurrent() {} }) },
    '../lib/private-file': { pickPrivateFile: async () => { throw new Error('Invalid replacement photo'); } },
  });
  const selected: unknown[] = [];
  const button = (title: string) => [...dom.window.document.querySelectorAll('button')].find(node => node.textContent === title)!;
  function Form() {
    const [photo, setPhoto] = React.useState<typeof file | null>(file);
    return React.createElement(PhotoChooser, { file: photo, disabled: false, onSelected: (next: typeof photo) => { selected.push(next); setPhoto(next); } });
  }
  try {
    await act(async () => root.render(React.createElement(Form)));
    await act(async () => button('Replace from Files').click());
    assert.match(dom.window.document.body.textContent, /Invalid replacement photo/);
    assert.match(dom.window.document.body.textContent, /original-photo.png/);
    assert.deepEqual(selected, []);
    await act(async () => button('Remove selected photo').click());
    assert.doesNotMatch(dom.window.document.body.textContent, /Invalid replacement photo|original-photo.png/);
    assert.deepEqual(selected, [null]);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});
