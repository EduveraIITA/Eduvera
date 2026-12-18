import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import type { FamilyDeparture } from '../../packages/contracts/src/wire/features/departure/api';
import * as workspaceLabels from '../src/lib/workspace-labels';
import * as focusPolicy from '../src/features/DepartureFocusPolicy';
import * as journeyPolicy from '../src/features/DepartureJourneyPolicy';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

test('guardian departure presents civil dates at year rollover and submits only the owning ISO service day', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const date = '2027-01-01';
  const yesterday = '2026-12-31';
  const href = `/areas/departure/plan?scope=dependent&student_id=learner&date=${date}&request_id=approved`;
  const data: FamilyDeparture = {
    service_date: date, local_date: yesterday, can_request: true,
    student: { id: 'learner', school_id: 'school', first_name: 'Anaya', last_name: 'Das', admission_number: '', avatar_url: '', grade: null, section: null, school_name: 'Synthetic school' },
    plan: { id: 'plan', service_date: date, revision: 1, mode: 'independent_departure', state: 'planned', authority_id: null, trip_id: null, stop_id: null, external_arrangement: '' },
    requests: [{ id: 'approved', service_date: yesterday, status: 'approved', requested_mode: 'independent_departure', reason: 'Family request', decision_note: 'Confirmed', revision: 2, requester_user_id: 'guardian', created_at: '2026-12-30T22:00:00Z' }],
    journeys: [{ id: 'trip', state: 'planned', revision: 1, route_name: 'Campus shuttle', route_code: 'BUS', vehicle_label: 'Bus', provider_name: 'Campus', rider_state: 'waiting', rider_revision: 1, stop_name: 'North gate', planned_time: null, latitude: null, longitude: null, accuracy_metres: null, observed_at: null, location_fresh: false, service_date: yesterday, direction: 'from_institution', scheduled_departure_time: '15:00:00', boarded_at: null, dropped_at: null }],
    children: [], request: null, trip: null, authorities: [], policy: { enabled: true, enabled_modes: ['independent_departure'], change_cutoff: '12:00:00' }, map: { tile_url: '', attribution: '' },
  };
  let current = data;
  let editReason: (value: string) => void;
  const paths: string[] = [];
  const writes: unknown[] = [];
  const Box = ({ title, subtitle, message, children }: React.PropsWithChildren<{ title?: string; subtitle?: string; message?: string }>) => React.createElement('div', null, title, subtitle && React.createElement('p', { 'data-subtitle': true }, subtitle), message, children);
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Row = ({ title, detail, status, children }: React.PropsWithChildren<{ title: string; detail?: string; status?: string }>) => React.createElement('div', { 'data-row': title, 'data-status': status }, detail, children);
  const Facts = ({ items }: { items: { label: string; value: string }[] }) => React.createElement('dl', null, items.map(item => React.createElement('dd', { key: item.label, 'data-fact': item.label }, item.value)));
  const Field = ({ label, value, placeholder, onChangeText }: { label: string; value: string; placeholder?: string; onChangeText: (input: string) => void }) => {
    if (label === 'Reason for the change') editReason = onChangeText;
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    '../lib/workspace-labels': workspaceLabels, './DepartureFocusPolicy': focusPolicy, './DepartureJourneyPolicy': journeyPolicy,
    '../ui/BackNavigation': { ScreenBack: Box }, '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-US' }) },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'guardian' }, schoolId: 'school' }) },
    '../lib/query': { useApi: (path: string) => { paths.push(path); return { data: current }; } },
    '../lib/use-departure-command': { useDepartureCommand: () => ({ locked: false, run: (...args: unknown[]) => { writes.push(args); } }) },
    './FamilyPickupPass': { readyGuardianPickup: () => null }, './ResidentialOutings': { FamilyResidentialOutings: () => null },
    '../ui/DomainControls': { Facts }, '../ui/components': { Button, Empty: Box, Field, ListGroup: Box, Loading: Box, Notice: Box, Page: Box, Row, Section: Box },
  };
  const file = new URL('../src/features/DepartureScreen.tsx', import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as { FamilyPlan: React.ComponentType<{ href: string; studentId: string; self: boolean; onNavigate: () => void }> };
  runInNewContext(`${code}\nexports.FamilyPlan = FamilyPlan;`, { exports, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });
  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const render = () => act(async () => renderer.render(React.createElement(exports.FamilyPlan, { href, studentId: 'learner', self: false, onNavigate: () => assert.fail('Changing the local form must not navigate') })));
  const button = (title: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === title);
  const click = async (title: string) => { const target = button(title); assert.ok(target); await act(async () => target.click()); };
  try {
    await render();
    assert.ok(paths.includes(`/api/v1/departure/family/?student_id=learner&date=${date}&request_id=approved`));
    assert.equal(container.querySelector('[data-subtitle]')?.textContent, 'Anaya Das · Jan 1, 2027');
    assert.equal(container.querySelector('[data-fact="Service date"]')?.textContent, 'Dec 31, 2026');
    const approved = container.querySelector('[data-row="Linked request · Independent departure"]');
    assert.equal(approved?.textContent, 'Dec 31, 2026\nFamily request\nCampus response: Confirmed');
    assert.equal(approved?.getAttribute('data-status'), 'Approved');

    await click('Request a departure change');
    assert.match(container.textContent ?? '', /For Jan 1, 2027\. Same-day requests close at 12:00 campus time/);
    assert.doesNotMatch(container.textContent ?? '', /2027-01-01|2026-12-31/);
    await click('Independent departure');
    const reason = container.querySelector<HTMLInputElement>('input[aria-label="Reason for the change"]');
    assert.equal(reason?.placeholder, 'e.g. The usual pickup person is unavailable.');
    assert.equal(reason?.value, '');
    assert.equal(button('Submit for campus review')?.disabled, true);
    await act(async () => editReason('Updated family arrangement'));
    await click('Submit for campus review');
    assert.deepEqual(JSON.parse(JSON.stringify(writes)), [['/api/v1/departure/family/requests/', {
      student_id: 'learner', service_date: date, mode: 'independent_departure', authority_id: null, external_arrangement: '', reason: 'Updated family arrangement',
    }]]);

    current = { ...current, local_date: '2027-01-02' };
    await render();
    assert.equal(button('Submit for campus review'), undefined);
    assert.equal(container.querySelector('[data-subtitle]')?.textContent, 'Anaya Das · Jan 1, 2027');
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
