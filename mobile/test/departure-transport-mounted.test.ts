import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as diningTime from '../../packages/contracts/src/dining-time';
import * as departureOperations from '../src/lib/departure-operations';
import * as diningOperations from '../src/lib/dining-operations';
import * as departureFocus from '../src/features/DepartureFocusPolicy';
import type { DepartureWrite } from '../src/lib/use-departure-command';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');
const { JSDOM } = require('jsdom');
const path = new URL('../src/features/DepartureTransport.tsx', import.meta.url);
const school = { id: 'campus-test', timezone: 'UTC' };
const data = {
  school, routes: [{ id: 'current-route', name: 'Current route', status: 'active', stops: [] }],
  collectors: [], students: [], trips: [], patterns: [], swaps: [],
};
const rootPath = `/api/v1/departure/schools/${school.id}`;
type FormGuard = { dirty: boolean; blocked: boolean; onLeave(): void };
type ValueControl = { label: string; value: string; onChangeText(value: string): void; placeholder?: string };
type Choice = { label: string; value: string; onChange(value: string): void };
type Button = { title: string; onPress(): void; disabled?: boolean };

test('route creation keeps an unconfirmed draft and starts fresh after acceptance or an explicit new route', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const globals = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: actEnvironment.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const controls = new Map<string, { value: string; edit(value: string): void }>();
  const scaffold = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const Button = ({ title, onPress, disabled }: Button) => React.createElement('button', { onClick: onPress, disabled }, title);
  const Field = ({ label, value, onChangeText, placeholder }: ValueControl) => {
    controls.set(label, { value, edit: onChangeText });
    return React.createElement('input', { 'aria-label': label, readOnly: true, value, placeholder });
  };
  const ChoiceMenu = ({ label, value, onChange }: Choice) => {
    controls.set(label, { value, edit: onChange });
    return React.createElement('div', null, label, ' ', value);
  };
  let guard: FormGuard | undefined;
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: scaffold },
    '../../../packages/contracts/src/dining-time': diningTime, '../lib/departure-operations': departureOperations,
    '../lib/dining-operations': diningOperations, './DepartureFocusPolicy': departureFocus,
    '../lib/api': { apiFetch: async (url: string) => { assert.equal(url, rootPath + '/workspace/'); return data; } },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/use-operation-clock': { useOperationClock: () => ({ now: '2026-12-16T08:00:00Z', error: '' }) },
    '../ui/Alert': {},
    'expo-crypto': { randomUUID: () => 'fixture-command' }, './SetupCommand': {}, '../lib/query': {},
    '../ui/BackNavigation': { ScreenBack: Button, useScreenExitGuard: (options: FormGuard) => { guard = options; } },
    '../ui/DomainControls': { ChoiceMenu, ControlButton: Button, Disclosure: scaffold, Facts: scaffold },
    '../ui/TemporalField': { TemporalField: scaffold }, '../ui/ClockField': { ClockField: scaffold },
    '../ui/components': { Field, Notice: scaffold, Row: scaffold, Section: scaffold },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'administrator' } }) }, './DomainScreenSupport': { DomainText: scaffold },
  };
  const compiled = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports: Record<string, React.ComponentType<Record<string, unknown>>> = {};
  runInNewContext(compiled, {
    exports, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; },
  }, { filename: path.pathname, timeout: 1000 });

  const sent: unknown[] = [];
  let write = {
    locked: false, busy: false, action: null, accepted: null,
    run: async (...args: unknown[]) => { sent.push(...args); return false; },
  } as unknown as DepartureWrite;
  const container = dom.window.document.getElementById('root') as HTMLElement;
  const renderer = createRoot(container);
  const render = async (patch: Partial<DepartureWrite> = {}) => {
    write = { ...write, ...patch };
    await act(async () => renderer.render(React.createElement(exports.DepartureTransportSetup!, {
      root: rootPath, data, write, onJourney() {},
    })));
  };
  const click = async (title: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(node => node.textContent === title);
    assert.ok(button, title);
    await act(async () => { button.click(); });
  };
  const edit = async (label: string, value: string) => {
    const control = controls.get(label);
    assert.ok(control, label);
    await act(async () => { control.edit(value); });
  };
  const defaults = () => {
    assert.equal(controls.get('Route code')?.value, '');
    assert.equal(controls.get('Route name')?.value, '');
    assert.equal(controls.get('Vehicle · optional')?.value, '');
    assert.equal(controls.get('Provider · optional')?.value, '');
    assert.equal(controls.get('Stops · one per line, in travel order')?.value, '');
    assert.equal(controls.get('Service')?.value, 'institution_managed');
    assert.equal(controls.get('Direction')?.value, 'from_institution');
    assert.equal(guard?.dirty, false);
  };
  try {
    await render();
    await click('New service pattern');
    await edit('Direction', 'to_institution');
    await click('Back to transport setup');

    await click('Create route');
    defaults();
    await edit('Provider · optional', 'Town Transit');
    assert.equal(guard?.dirty, true, 'an optional edit also requires discard confirmation');
    await edit('Service', 'contracted');
    await edit('Direction', 'to_institution');
    await edit('Vehicle · optional', 'Bus 4');
    await edit('Route code', 'NORTH-01');
    await edit('Route name', 'North Loop');
    await edit('Stops · one per line, in travel order', 'Community Centre\nLibrary Square');
    await click('Create route');
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [rootPath + '/routes/', {
      code: 'NORTH-01', name: 'North Loop', vehicle_label: 'Bus 4',
      provider_name: 'Town Transit', service_kind: 'contracted',
      stops: [
        { name: 'Community Centre', sequence: 1, direction: 'to_institution' },
        { name: 'Library Square', sequence: 2, direction: 'to_institution' },
      ],
    }, { source: { kind: 'transport_route_creation', sourceId: school.id, revision: 0 } }]);
    assert.equal(controls.get('Provider · optional')?.value, 'Town Transit');
    assert.equal(guard?.dirty, true, 'a submission without an accepted receipt keeps its draft');

    const receipt = { clientId: 'route-1', source: { kind: 'transport_route_creation' } } as DepartureWrite['accepted'];
    await render({ accepted: receipt, busy: true, action: receipt });
    assert.equal(controls.get('Vehicle · optional')?.value, 'Bus 4');
    assert.equal(guard?.blocked, true);
    await render({ busy: false, action: null });
    assert.equal(container.querySelector('[aria-label="Route code"]'), null);

    await click('Create route');
    defaults();
    await edit('Vehicle · optional', 'Discard this draft');
    assert.equal(guard?.dirty, true);
    await render({ accepted: { ...receipt! } });
    assert.equal(controls.get('Vehicle · optional')?.value, 'Discard this draft');
    await act(async () => { guard?.onLeave(); });
    await click('Create route');
    defaults();
    await click('Back to transport setup');
    await click('New service pattern');
    assert.equal(controls.get('Direction')?.value, 'to_institution', 'route defaults do not reset other forms');
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(globalThis, globals);
    dom.window.close();
  }
});
