import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
const Row = ({ title, onPress }: { title: string; onPress?: () => void }) => onPress ? React.createElement('button', { onClick: onPress }, title) : React.createElement('div', null, title);
const Search = ({ label, value, placeholder, onChangeText, onSubmit, disabled }: { label: string; value: string; placeholder: string; onChangeText(value: string): void; onSubmit?: () => void; disabled: boolean }) => React.createElement('div', null,
  React.createElement('input', { 'aria-label': label, value, placeholder, disabled, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChangeText(event.target.value) }),
  onSubmit ? React.createElement('button', { disabled, onClick: onSubmit }, 'Search') : null);

test('dining choices preserve current app-access filtering, search, page, scope and exact selections', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const paths: string[] = [], selected: unknown[] = [];
  const active = { id: 'person-a', label: 'Asha Raman', has_app: true }, offline = { id: 'person-b', label: 'No App', has_app: false }, place = { id: 'place-a', label: 'Dining Hall' };
  const data = { people: [active, offline], spaces: [place], people_has_more: true, spaces_has_more: false, can_create_places: false };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box }, 'expo-router': { useLocalSearchParams: () => ({}) },
    '../lib/query': { useApi: (path: string) => { paths.push(path); return { data, isPending: false, error: null }; } },
    '../lib/route-state': { nativeRouteHref: () => ({ href: '/areas/dining' }) }, '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../ui/BackNavigation': { ScreenBack: Box }, '../ui/components': { Section: Box, ListGroup: Box, Row, Button, Loading: Box, Empty: Box, Notice: Box, SearchField: Search },
    '../ui/DomainControls': { ControlButton: Button }, './DomainScreenSupport': { DomainPages: ({ page, hasMore, disabled, onChange }: { page: number; hasMore: boolean; disabled: boolean; onChange(page: number): void }) => hasMore ? React.createElement('button', { disabled, onClick: () => onChange(page + 1) }, 'Next page') : null },
  };
  const source = readFileSync(new URL('../src/features/DiningChoices.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const exports = {} as { DiningChoices: React.ComponentType<any> };
  runInNewContext(output, { exports, URLSearchParams, JSON, require: (name: string) => dependencies[name] ?? {} });
  const render = (kind: string, locked = false) => act(async () => root.render(React.createElement(exports.DiningChoices, { key: kind, root: '/dining', kind, context: { service_id: 'service-a' }, write: { locked }, onSelected: (value: unknown) => selected.push(value), onClose: () => {} })));
  const button = (label: string) => [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === label);
  try {
    await render('people');
    const search = dom.window.document.querySelector('input[aria-label="Find a person"]') as HTMLInputElement;
    assert.equal(search.placeholder, 'e.g. Asha Raman'); assert.ok(button('Asha Raman')); assert.equal(button('No App'), undefined);
    await act(async () => button('Next page')!.click());
    assert.equal(new URL(paths.at(-1)!, 'http://local').searchParams.get('page'), '2');
    await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(search, 'Asha'); search.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
    const query = new URL(paths.at(-1)!, 'http://local').searchParams;
    assert.equal(query.get('search'), 'Asha'); assert.equal(query.get('page'), '1'); assert.equal(query.get('service_id'), 'service-a');
    await act(async () => button('Asha Raman')!.click()); assert.deepEqual(selected[0], active);
    await render('people', true); assert.equal((dom.window.document.querySelector('input') as HTMLInputElement).disabled, true); assert.equal(button('Asha Raman'), undefined);
    await render('spaces'); assert.ok(button('Dining Hall')); await act(async () => button('Dining Hall')!.click()); assert.deepEqual(selected[1], place);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});
