import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const Box = ({children, title}: React.PropsWithChildren<{title?: string}>) => React.createElement('div', null, title, children);
const Field = ({label, value, onChangeText, placeholder}: {label: string; value: string; onChangeText: (value: string) => void; placeholder?: string}) => React.createElement('label', null, label, React.createElement('input', {value, placeholder, onInput: (event: React.FormEvent<HTMLInputElement>) => onChangeText(event.currentTarget.value)}));
const Button = ({title}: {title: string}) => React.createElement('button', null, title);

test('Departure coordination shows one contextual empty message and notes only for actionable records', async () => {
  const {JSDOM} = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = {window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT};
  Object.assign(globalThis, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
  const root = require('react-dom/client').createRoot(dom.window.document.getElementById('root'));
  let data: any = {school: {id: 'school'}, trips: [], requests: [], plans: [], authorities: [], routes: []};
  let pending = false, error = false;
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': {View: Box, Text: Box},
    '../auth/SessionProvider': {useSession: () => ({environment: {}})}, 'expo-router': {useIsFocused: () => true},
    '../ui/BackNavigation': {ScreenBack: Box, useCampusNavigation: () => ({onNavigate() {}}), useScreenExitGuard() {}},
    '../lib/query': {useApi: (path: string | null) => ({data: path ? data : undefined, isPending: pending, isError: error, error: error ? new Error('Unavailable') : null, refetch() {}})},
    '../lib/use-departure-command': {useDepartureCommand: () => ({locked: false, busy: false})}, '../lib/use-operation-context': {useOperationContext: () => () => () => {}},
    './DepartureFocusPolicy': {departureManagementFocus: () => ({}), departureFocusedFirst: (items: unknown[]) => items},
    './ResidentialPickupPreparation': {ResidentialPickupPreparation: Box}, './DeparturePickup': {DeparturePickupSetup: Box, DepartureHandover: Box},
    '../ui/DomainControls': {SegmentedControl: Box, Facts: Box},
    '../ui/components': {Page: Box, Section: Box, ListGroup: Box, Row: Box, Empty: Box, Loading: () => React.createElement('div', null, 'Loading'), Notice: Box, Field, Button},
  };
  const source = readFileSync(new URL('../src/features/DepartureScreen.tsx', import.meta.url), 'utf8') + '\nexports.__ManagedDeparture = ManagedDeparture;';
  const output = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true}}).outputText;
  const exports = {} as {__ManagedDeparture: React.ComponentType<any>};
  runInNewContext(output, {exports, URLSearchParams, Date, require: (name: string) => deps[name] ?? {}});
  const render = (section: string) => act(async () => root.render(React.createElement(exports.__ManagedDeparture, {schoolId: 'school', href: `/areas/departure/manage?section=${section}`, onNavigate() {}})));
  try {
    await render('trips'); assert.match(dom.window.document.body.textContent, /No journeys yet/); assert.match(dom.window.document.body.textContent, /Open transport setup/); assert.doesNotMatch(dom.window.document.body.textContent, /No records in this view/);
    data = {...data, trips: Array.from({length: 21}, (_, i) => ({id: String(i), route_name: `Route ${i}`, service_date: '2026-12-16', collector_name: 'Driver', roster_count: 1, state: 'planned'}))};
    await render('trips'); assert.match(dom.window.document.body.textContent, /Route 0/); assert.match(dom.window.document.body.textContent, /Next page/); assert.doesNotMatch(dom.window.document.body.textContent, /No journeys for this view|No records in this view/);
    await render('requests'); assert.match(dom.window.document.body.textContent, /No records in this view/); assert.equal(dom.window.document.querySelector('input'), null);
    data = {...data, requests: [{id: 'request', student_name: 'Learner', status: 'submitted', requested_mode: 'guardian_pickup', service_date: '2026-12-16', reason: 'Family request', revision: 1}]};
    await render('requests'); const input = dom.window.document.querySelector('input') as HTMLInputElement; assert.ok(input); assert.equal(input.placeholder, 'e.g. Reviewed with the family');
    await act(async () => { input.value = 'Reviewed with family'; input.dispatchEvent(new dom.window.Event('input', {bubbles: true})); });
    data = {...data, requests: [{...data.requests[0], status: 'approved'}]}; await render('requests'); assert.equal(dom.window.document.querySelector('input'), null);
    data = {...data, requests: [{...data.requests[0], status: 'submitted'}]}; await render('requests'); assert.equal((dom.window.document.querySelector('input') as HTMLInputElement).value, 'Reviewed with family');
    await render('pickup'); assert.equal(dom.window.document.querySelector('input'), null);
    data = {...data, plans: [{id: 'plan', student_name: 'Learner', service_date: '2026-12-16', mode: 'guardian_pickup', state: 'planned'}]}; await render('pickup'); assert.ok(dom.window.document.querySelector('input'));
    data = {...data, plans: [{...data.plans[0], state: 'ready'}]}; await render('pickup'); assert.equal(dom.window.document.querySelector('input'), null);
    pending = true; await render('trips'); assert.match(dom.window.document.body.textContent, /Loading/); assert.doesNotMatch(dom.window.document.body.textContent, /No journeys yet/);
    pending = false; error = true; data = undefined; await render('trips'); assert.match(dom.window.document.body.textContent, /Departure coordination could not load/); assert.doesNotMatch(dom.window.document.body.textContent, /No journeys yet/);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
