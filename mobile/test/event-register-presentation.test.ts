import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import { changeEventObservation } from '../src/lib/event-policy';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Text = ({ children }: React.PropsWithChildren) => React.createElement('span', { 'data-text': true }, children);
const Section = ({ title, children }: React.PropsWithChildren<{ title: string }>) => React.createElement('section', { 'aria-label': title }, children);
const Row = ({ title }: { title: string }) => React.createElement('div', null, title);
const Button = ({ title, disabled, onPress }: any) => React.createElement('button', { disabled, onClick: onPress }, title);
const Choice = ({ label, value, options, disabled, onChange }: any) => React.createElement('select', { 'aria-label': label, value, disabled, onChange: (event: any) => onChange(event.target.value) }, options.map((item: any) => React.createElement('option', { key: item.value, value: item.value }, item.label)));
const Field = ({ label, value, placeholder, onChangeText, editable = true }: any) => React.createElement('input', { 'aria-label': label, value, placeholder, disabled: !editable, onInput: (event: any) => onChangeText?.(event.currentTarget.value) });

test('event register avoids a duplicate only for an enabled selector that represents the status', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  let locked = false, writes = 0;
  let historyData = { event: { id: 'event' }, session: { id: 'session' }, items: Array.from({ length: 31 }, (_, index) => ({ id: index, student_name: `Person ${index}`, revision: 1, previous_status: null, new_status: 'present', reason: null, changed_by_name: 'Staff', created_at: '2026-12-16T00:00:00Z', previous_checked_in_at: null, new_checked_in_at: null, previous_checked_out_at: null, new_checked_out_at: null })) };
  let data: any = { event: { id: 'event', title: 'Workshop' }, session: { id: 'session', title: 'Register', revision: 1, state: 'open', attendance_mode: 'check_in' },
    rows: [{ student_id: 'person', student_name: 'Sana', attendance_status: 'not_recorded', note: '', readiness_blockers: [], readiness_contradiction_note: null, checked_in_at: null, checked_out_at: null }],
    permissions: { can_take_attendance: true, can_lock: false, can_reopen: false } };
  const ui = { Page: Box, Section, Loading: Box, Notice: Box, Empty: Box, Row, Button, SearchField: Field, Field };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box, Text },
    './EventAdminCommand': { useEventAdminCommand: () => ({ locked: false, busy: false }), EventAdminStatus: () => null },
    '../ui/BackNavigation': { ScreenBack: () => null, useScreenExitGuard() {} },
    '../ui/Alert': { Alert: { alert() {} } }, '../auth/SessionProvider': { useSession: () => ({ environment: { mode: 'live' } }) },
    '../lib/api': { captureApiContext: () => ({ assertCurrent() {} }) },
    '../lib/event-policy': { changeEventObservation, eventObservationRecords: () => [] },
    '../lib/query': { useApi: (path: string | null) => ({ data: path?.includes('/roster?') ? data : path?.includes('/attendance/history?') ? historyData : undefined, isPending: false, isError: false, refetch() {} }) },
    '../lib/workspace-labels': { workspaceEvidenceTimestampLabel: (value: string) => value },
    '../lib/use-event-command': { useEventWriter: () => ({ locked, busy: false, run: async () => { writes++; } }) },
    '../ui/components': ui, '../ui/DomainControls': { ChoiceMenu: Choice, ControlButton: Button },
    '../ui/theme': { useTheme: () => ({ colors: {} }) }, '../ui/TemporalField': { TemporalField: Box },
    './EventFields': { EventDateField: Box, EventPending: () => null, eventLabel: (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase()) },
  };
  const source = readFileSync(new URL('../src/features/EventRegister.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports = {} as { EventRegister: React.ComponentType<any> };
  runInNewContext(code, { exports, URLSearchParams, Date, require: (name: string) => { if (!(name in modules)) throw new Error(`Unexpected dependency ${name}`); return modules[name]; } });
  const render = () => act(async () => root.render(React.createElement(exports.EventRegister, { href: '/areas/events/manage/event/sessions/session/attendance', schoolId: 'school', eventId: 'event', sessionId: 'session', onNavigate() {} })));
  const statusTexts = () => [...dom.window.document.querySelectorAll('[data-text]')].map((node: any) => node.textContent);
  try {
    await render();
    let select = dom.window.document.querySelector('select[aria-label="Observation for Sana"]') as HTMLSelectElement;
    assert.equal(select.value, 'not_recorded'); assert.ok(!statusTexts().includes('Not Recorded'));
    assert.equal((dom.window.document.querySelector('input[aria-label="Observation note"]') as HTMLInputElement).placeholder, 'e.g. Arrived after the session began');
    const reasonField = () => dom.window.document.querySelector('input[aria-label="Correction or finalization reason"]') as HTMLInputElement | null;
    assert.ok(reasonField());
    await act(async () => { const input = reasonField()!; input.value = 'Verified in person'; input.dispatchEvent(new dom.window.Event('input', {bubbles: true})); });
    data = { ...data, permissions: { can_take_attendance: false, can_lock: false, can_reopen: false } }; await render(); assert.equal(reasonField(), null);
    data = { ...data, permissions: { can_take_attendance: false, can_lock: true, can_reopen: false } }; await render(); assert.equal(reasonField()?.value, 'Verified in person');
    data = { ...data, permissions: { can_take_attendance: false, can_lock: false, can_reopen: true } }; await render(); assert.equal(reasonField()?.value, 'Verified in person');
    data = { ...data, permissions: { can_take_attendance: true, can_lock: false, can_reopen: false } }; await render(); assert.equal(reasonField()?.value, 'Verified in person');
    select = dom.window.document.querySelector('select[aria-label="Observation for Sana"]') as HTMLSelectElement;
    locked = true; await render(); assert.ok(statusTexts().includes('Not Recorded')); assert.equal(select.disabled, true); assert.equal(reasonField()?.disabled, true); assert.equal(reasonField()?.value, 'Verified in person');
    locked = false; data = { ...data, permissions: { ...data.permissions, can_take_attendance: false } }; await render();
    assert.equal(dom.window.document.querySelector('select[aria-label="Observation for Sana"]'), null); assert.ok(statusTexts().includes('Not Recorded'));
    data = { ...data, permissions: { ...data.permissions, can_take_attendance: true }, rows: [{ ...data.rows[0], attendance_status: 'unknown_status' }] }; await render();
    assert.ok(statusTexts().includes('Unknown Status'));
    data = { ...data, rows: [{ ...data.rows[0], attendance_status: 'not_recorded' }] }; await render();
    select = dom.window.document.querySelector('select[aria-label="Observation for Sana"]') as HTMLSelectElement;
    await act(async () => { select.value = 'no_show'; select.dispatchEvent(new dom.window.Event('change', { bubbles: true })); });
    assert.equal(select.value, 'no_show'); assert.ok(!statusTexts().includes('No Show'));
    data = { ...data, session: { ...data.session, revision: 2 } }; await render();
    assert.equal(select.disabled, true); assert.ok(statusTexts().includes('No Show')); assert.equal(writes, 0);
    const click = async (title: string) => { const button = [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === title); assert.ok(button); await act(async () => button.click()); };
    await click('Read change history'); await click('Next changes'); await click('Next changes');
    assert.match(dom.window.document.body.textContent, /Person 30/);
    historyData = { ...historyData, items: historyData.items.slice(0, 5) }; await render();
    assert.match(dom.window.document.body.textContent, /Person 0/); assert.match(dom.window.document.body.textContent, /Person 4/); assert.doesNotMatch(dom.window.document.body.textContent, /Person 30/);
    assert.ok(![...dom.window.document.querySelectorAll('button')].some(item => item.textContent === 'Previous changes'));
  } finally { await act(async () => root.unmount()); Object.assign(globalThis, prior); dom.window.close(); }
});
