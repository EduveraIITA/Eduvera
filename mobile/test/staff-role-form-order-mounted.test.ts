import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as labels from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url), { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/StaffRoles.tsx', import.meta.url), 'utf8');

test('assignment form opens beside its trigger and retains a guarded selection above existing roles', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const role = { id: 'role', name: 'Campus coordinator', description: '', context_kind: 'institution', permissions: [], source_kind: 'institute', is_active: true, revision: 1 };
  const profile = { id: 'staff', user_id: 'user', first_name: 'Mira', last_name: 'Rao', status: 'active', revision: 1 };
  const data = { campus_today: '2026-12-16', access_roles: [role], role_options: { contexts: [{ code: 'institution', label: 'Institution' }] }, references: { classes: [], subjects: [] }, role_assignments: [{ source_id: 'existing', source_kind: 'assignment', staff_profile_id: 'staff', role_name: 'Existing role', scope_label: 'Institution', starts_on: '2026-01-01', ends_on: null, display_status: 'active' }] };
  let guard: any, writes = 0; const choices = new Map<string, (value: string) => void>();
  const Box = ({ children, title, message }: any) => React.createElement('section', null, title, message, children);
  const Row = ({ title, detail }: any) => React.createElement('div', { 'data-row': title }, title, detail);
  const Button = ({ title, disabled, onPress }: any) => React.createElement('button', { disabled, onClick: onPress }, title);
  const ChoiceMenu = ({ label, value, options, onChange }: any) => { choices.set(label, onChange); return React.createElement('select', { 'aria-label': label, value, onChange: () => {} }, [React.createElement('option', { key: '', value: '' }, 'Choose'), ...options.filter((option: any) => option.value !== '').map((option: any) => React.createElement('option', { key: option.value, value: option.value }, option.label))]); };
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    '../lib/workspace-labels': labels, '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
    '../auth/SessionProvider': { useSession: () => ({ environment: { mode: 'live' } }) },
    '../ui/BackNavigation': { useScreenExitGuard: (value: unknown) => { guard = value; } },
    '../ui/components': { Section: Box, ListGroup: Box, Row, Empty: Box, Notice: Box, Button },
    '../ui/DomainControls': { ControlButton: Button, ChoiceMenu, Disclosure: Box },
    './EventFields': { EventDateField: ({ label, value }: any) => React.createElement('div', null, label, value) },
    './DomainScreenSupport': { DomainText: Box }, './FeesCommandPolicy': { feesDay: () => true },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Date, require(name: string) { return deps[name] ?? {}; } });
  const root = createRoot(dom.window.document.getElementById('root'));
  const commands = { blocked: false, pending: false, busy: false, run: async () => { writes++; return false; } };
  const render = (workspace: unknown = data) => act(async () => root.render(React.createElement(exports.StaffRoles, { profile, data: workspace, base: '/staff', commands })));
  try {
    await render(); const trigger = [...dom.window.document.querySelectorAll('button')].find((button: any) => button.textContent === 'Assign role') as HTMLButtonElement;
    await act(async () => trigger.click());
    const form = dom.window.document.querySelector('select[aria-label="Role"]') as HTMLSelectElement;
    const existing = dom.window.document.querySelector('[data-row="Existing role"]')!;
    assert.ok(form); assert.ok(existing); assert.ok(form.compareDocumentPosition(existing) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    await act(async () => choices.get('Role')!('role')); assert.equal(form.value, 'role'); assert.equal(guard.dirty, true);
    await render({ ...data, role_assignments: [...data.role_assignments] });
    assert.equal(dom.window.document.querySelector('select[aria-label="Role"]'), form); assert.equal(form.value, 'role'); assert.equal(guard.dirty, true); assert.equal(writes, 0);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
