import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, {act} from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const Box = ({children, title}: React.PropsWithChildren<{title?: string}>) => React.createElement('div', null, title, children);
const ChoiceMenu = ({label, showLabel, value, options, onChange}: any) => React.createElement('label', null, showLabel ? label : null, React.createElement('select', {value, onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}, options.map((option: any) => React.createElement('option', {key: option.value, value: option.value}, option.label))));
const Field = ({label, placeholder}: {label: string; placeholder?: string}) => React.createElement('label', null, label, React.createElement('input', {placeholder}));

test('pickup forms show descriptive selector labels and examples without changing choices', async () => {
 const {JSDOM} = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
 const previous = {window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT};
 Object.assign(globalThis, {window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true});
 const root = require('react-dom/client').createRoot(dom.window.document.getElementById('root'));
 const deps: Record<string, unknown> = {
  react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': {View: Box},
  '../../../packages/contracts/src/dining-time': {diningInput: () => '2026-12-16T09:00'},
  '../lib/use-operation-clock': {useOperationClock: () => ({now: new Date(), read: async () => new Date()})},
  '../lib/use-operation-context': {useOperationContext: () => () => () => {}}, '../ui/BackNavigation': {ScreenBack: Box, useScreenExitGuard() {}},
  '../ui/DomainControls': {ChoiceMenu, ControlButton: Box, LabeledSwitch: Box, Disclosure: Box, Facts: Box}, '../ui/TemporalField': {TemporalField: Box},
  '../ui/components': {Empty: Box, Field, Notice: Box, Row: Box, Section: Box},
 };
 const source = readFileSync(new URL('../src/features/DeparturePickup.tsx', import.meta.url), 'utf8');
 const output = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true}}).outputText;
 const exports = {} as {DeparturePickupSetup: React.ComponentType<any>};
 runInNewContext(output, {exports, Date, require: (name: string) => deps[name] ?? {}});
 const data = {school: {id: 'school', timezone: 'Asia/Kolkata'}, students: [{id:'s',name:'Learner',admission_number:'1'}], guardian_links: [], authorities: [], policy: {enabled_modes: ['guardian_pickup','external_transport']}};
 const render = (form: string) => act(async () => root.render(React.createElement(exports.DeparturePickupSetup, {key: form, root: '/api', data, write: {locked:false,busy:false}, initialForm: form})));
 try {
  await render('authority'); assert.match(dom.window.document.body.textContent, /Learner/); assert.match(dom.window.document.body.textContent, /Receiver/); assert.match(dom.window.document.body.textContent, /Linked guardian/);
  const kind = dom.window.document.querySelectorAll('select')[1]; await act(async () => {kind.value = 'other'; kind.dispatchEvent(new dom.window.Event('change', {bubbles:true}));});
  assert.ok(dom.window.document.querySelector('input[placeholder="e.g. Asha"]'), dom.window.document.body.innerHTML); assert.ok([...dom.window.document.querySelectorAll('input')].some((input: any) => input.placeholder === 'e.g. +1 202 555 0123'));
  await render('plan'); assert.match(dom.window.document.body.textContent, /Arrangement/); assert.ok(dom.window.document.querySelector('input[placeholder="e.g. Confirmed the arrangement with the family"]'));
  await render('office'); assert.match(dom.window.document.body.textContent, /Actual requester/); assert.match(dom.window.document.body.textContent, /Received by/);
 } finally {await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous);}
});
