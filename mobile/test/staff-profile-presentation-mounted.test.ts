import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act, type ComponentType, type CSSProperties, type PropsWithChildren } from 'react';
import ts from 'typescript';
import type { AdminStaffWorkspace, LeaveBalance, LeavePolicy, StaffProfile } from '../../packages/contracts/src/wire/features/staff-operations/api';
import { canRetainScopedRead, runFromScopedRead } from '../src/lib/scoped-read-policy';
import * as workspaceLabels from '../src/lib/workspace-labels';
import { peopleEmploymentLabel } from '../src/lib/people-policy';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };

function load<T>(name: string, dependencies: Record<string, unknown>) {
  const file = new URL(`../src/features/${name}.tsx`, import.meta.url);
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as T;
  runInNewContext(source, { exports, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });
  return exports;
}

test('staff profile and leave policy forms preserve reviewed data and guards', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const staff: StaffProfile = {
    id: '00000000-0000-0000-0000-000000000001', user_id: 'user', staff_code: 'STAFF-1', first_name: 'Mira', last_name: 'Rao',
    email: 'staff@example.invalid', phone: '', staff_kind: 'teaching', designation: 'Teacher', department: 'Science',
    employment_type: 'full_time', joined_on: null, status: 'active', revision: 2,
  };
  const unrelated: LeaveBalance = {
    staff_profile_id: '00000000-0000-0000-0000-000000000002', policy_id: 'other-leave', code: 'SL', name: 'Other staff leave',
    annual_allowance: '10', adjustments: '0', used: '1', pending: '0',
  };
  const balance: LeaveBalance = {
    staff_profile_id: staff.id, policy_id: 'leave', code: 'AL', name: 'Annual leave',
    annual_allowance: '10', adjustments: '1.5', used: '2', pending: '1',
  };
  const activeRole = { id: 'role', name: 'Science lead', description: '', context_kind: 'institution', permissions: [], source_kind: 'institute', is_active: true, revision: 1, assignment_count: 1 } as const;
  const otherRole = { ...activeRole, id: 'other-role', name: 'Campus support' };
  const data: AdminStaffWorkspace = {
    mode: 'admin', academic_year: '2026-27', profiles: [staff], onboarding_items: [
      { id: 'identity', staff_profile_id: staff.id, item_key: 'identity', label: 'Identity check', required: true, completed_at: '2026-12-06T10:00:00Z', note: '' },
      { id: 'safety', staff_profile_id: staff.id, item_key: 'safety', label: 'Safety induction', required: true, completed_at: null, note: '' },
    ], policies: [], balances: [unrelated],
    requests: [], work_types: [], responsibility_types: [], assignments: [], coverage_tasks: [],
    references: { classes: [], subjects: [], events: [] },
    access_roles: [{ ...activeRole, permissions: [] }, { ...otherRole, permissions: [] }],
    role_assignments: [{
      source_id: 'first-role', source_kind: 'assignment', staff_profile_id: staff.id, user_id: staff.user_id, role_id: 'role',
      role_name: 'Science lead', context_kind: 'institution', scope_id: 'school', scope_label: 'Current institution', subject_name: null,
      permissions: [], starts_on: '2026-11-01', ends_on: null, status: 'active', display_status: 'scheduled', revision: 1,
    }, {
      source_id: 'bounded-role', source_kind: 'class_assignment', staff_profile_id: staff.id, user_id: staff.user_id, role_id: otherRole.id,
      role_name: otherRole.name, context_kind: 'institution', scope_id: 'school', scope_label: 'Current institution', subject_name: null,
      permissions: [], starts_on: '2026-12-31', ends_on: '2027-01-01', status: 'active', display_status: 'active', revision: 2,
    }],
  };
  let query: { data?: AdminStaffWorkspace; isPending?: boolean; isError?: boolean; isRefetching?: boolean; error?: { status: number; message: string } } = { data };
  const paths: string[] = [];
  const writes: unknown[] = [];
  const prompts: Array<{ title: string; options: Array<{ text: string; onPress?: () => void }> }> = [];
  const fields = new Map<string, (value: string) => void>();
  const commands = { blocked: false, pending: false, busy: false, run: async (input: unknown) => { writes.push(input); return false; } };
  const Box = ({ title, message, label, children }: PropsWithChildren<{ title?: string; message?: string; label?: string }>) => React.createElement('div', null, title, message, label, children);
  const Section = ({ title, children }: PropsWithChildren<{ title: string }>) => React.createElement('section', { 'data-section': title }, children);
  const Row = ({ title, detail, status, onPress }: { title: string; detail?: string; status?: string; onPress?: () => void }) =>
    React.createElement('div', { 'data-row': title, 'data-status': status }, detail, onPress ? React.createElement('button', { onClick: onPress }, title) : null);
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) =>
    React.createElement('button', { disabled, onClick: onPress }, title);
  const Field = ({ label, value, placeholder, onChangeText }: { label: string; value: string; placeholder?: string; onChangeText: (value: string) => void }) => {
    fields.set(label, onChangeText);
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  const ChoiceMenu = ({ label, value, options, showLabel, disabled, onChange }: {
    label: string; value: string; options: { value: string; label: string }[]; showLabel?: boolean; disabled?: boolean; onChange(value: string): void;
  }) => {
    const id = React.useId();
    return React.createElement(React.Fragment, null,
      showLabel ? React.createElement('label', { htmlFor: id }, label) : null,
      React.createElement('select', { id, 'aria-label': showLabel ? undefined : label, value, disabled,
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value),
      }, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label))),
    );
  };
  const styled = (tag: string) => ({ children, style }: PropsWithChildren<{ style?: CSSProperties | CSSProperties[] }>) =>
    React.createElement(tag, { style: Array.isArray(style) ? Object.assign({}, ...style) : style }, children);
  const Pressable = ({ children, accessibilityState, onPress }: PropsWithChildren<{ accessibilityState?: { expanded?: boolean }; onPress?: () => void }>) =>
    React.createElement('button', { 'aria-expanded': accessibilityState?.expanded, onClick: onPress }, children);
  const controlDeps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: styled('div'), Text: styled('span'), Pressable, Platform: { OS: 'web' }, StyleSheet: { create: (styles: unknown) => styles } },
    './theme': { useTheme: () => ({ colors: { muted: '#666' } }) },
    './Motion': { useDisclosureMotion: () => () => {} }, './Icon': { Icon: () => null },
  };
  const bodies = load('../ui/DisclosureBody', controlDeps);
  const controls = load<{ Disclosure: ComponentType<PropsWithChildren<{ title: string; defaultOpen?: boolean }>> }>('../ui/DomainControls', { ...controlDeps, './DisclosureBody': bodies });
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'school', scopeKey: 'fixture', environment: { mode: 'live' } }) },
    '../lib/query': { useApi(path: string) { paths.push(path); return query; } },
    '../lib/people-policy': { peopleEmploymentLabel },
    '../lib/scoped-read-policy': { canRetainScopedRead, runFromScopedRead },
    '../lib/workspace-labels': workspaceLabels,
    '../ui/BackNavigation': { ScreenBack: Box, useScreenExitGuard: () => {} },
    '../ui/Alert': { Alert: { alert: (title: string, _message: string, options: typeof prompts[number]['options']) => prompts.push({ title, options }) } },
    '../ui/components': { Button, Empty: Box, Field, ListGroup: Box, Loading: () => React.createElement('p', null, 'Loading staff'), Notice: Box, Page: Box, Row, SearchField: Box, Section },
    '../ui/DomainControls': { ChoiceMenu, ControlButton: Button, Disclosure: controls.Disclosure, Facts: Box },
    './StaffCommands': { useStaffCommands: () => commands, CommandStatus: Box, useStaffAttention: () => {} },
    './DomainScreenSupport': { DomainText: Box },
    './EventFields': { EventToggle: ({ label }: { label: string }) => React.createElement('span', null, label) },
  };
  const roles = load('StaffRoles', dependencies);
  const management = load('StaffManagement', { ...dependencies, './StaffRoles': roles });
  const { StaffWorkScreen } = load<{ StaffWorkScreen: ComponentType<{ href: string; onNavigate(href: string): void }> }>('StaffWorkScreen', {
    ...dependencies, './StaffManagement': management,
  });
  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const href = `/more/setup/responsibilities/${staff.id}`;
  const navigations: string[] = [];
  const render = (targetHref = href) => act(async () => renderer.render(React.createElement(StaffWorkScreen, { href: targetHref, onNavigate: target => navigations.push(target) })));
  const balances = () => container.querySelector('[data-section="Leave balances"]');
  try {
    await render();
    assert.match(balances()?.textContent ?? '', /No active leave balances/);
    assert.doesNotMatch(container.textContent ?? '', /Other staff leave/);
    assert.equal(container.querySelector('[data-row="Science lead"]')?.getAttribute('data-status'), 'Scheduled');
    assert.match(container.textContent ?? '', /Assign staff when planning an event, assessment or journey\. Those assignments also appear here\./);
    const profileButton = Array.from(container.querySelectorAll('button')).find(node => node.textContent === 'Open person profile');
    assert.ok(profileButton);
    await act(async () => profileButton.click());
    assert.deepEqual(navigations, [href + '?context=work']);

    const button = (title: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === title);
    const click = async (title: string) => { const target = button(title); assert.ok(target, title); await act(async () => target.click()); };
    const confirm = async (title: string) => {
      const option = prompts.at(-1)?.options.find(item => item.text === title);
      assert.ok(option?.onPress, title);
      await act(async () => option.onPress!());
    };
    const manage = () => container.querySelector('[data-section="Manage this assignment"]');
    await click('Science lead');
    assert.equal(manage()?.querySelector('[data-row="Science lead"]')?.textContent, 'Current institution\n1 Nov 2026 to no fixed end');
    const role = manage()?.querySelector<HTMLSelectElement>('select');
    assert.equal(role?.labels?.[0]?.textContent, 'Role');
    assert.equal(role?.value, activeRole.id);
    assert.equal(button('Review assignment access change')?.disabled, true);
    assert.ok(role);
    await act(async () => { role.value = otherRole.id; role.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.equal(writes.length, 0);
    assert.equal(button('Review assignment access change')?.disabled, false);
    await click('Review assignment access change');
    assert.equal(prompts.at(-1)?.title, 'Change access on this assignment?');
    assert.equal(writes.length, 0);
    await confirm('Change assigned role');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[0])), {
      operation: 'changeRole', path: '/api/v1/schools/school/staff/role-assignments/change-role/', label: 'Assignment access change',
      body: { source_kind: 'assignment', source_id: 'first-role', user_id: staff.user_id, role_id: otherRole.id, expected_role_id: activeRole.id, expected_revision: 1 },
    });
    await click('Close assignment review');
    await confirm('Close review');

    await click('Campus support');
    assert.equal(manage()?.querySelector('[data-row="Campus support"]')?.textContent, 'Current institution\n31 Dec 2026 to 1 Jan 2027');
    assert.equal(button('Review ending assignment')?.disabled, true);
    await click('End this assignment');
    await act(async () => fields.get('Reason for ending assignment')!('  Scheduled handoff  '));
    await click('Review ending assignment');
    assert.equal(prompts.at(-1)?.title, 'End this exact assignment?');
    assert.equal(writes.length, 1);
    await confirm('End assignment');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[1])), {
      operation: 'endClass', path: '/api/v1/schools/school/staff/role-assignments/end-class/', label: 'End assignment',
      body: { source_id: 'bounded-role', expected_revision: 2, reason: 'Scheduled handoff' },
    });
    assert.equal(data.role_assignments?.[0]?.ends_on, null);
    assert.equal(data.role_assignments?.[1]?.starts_on, '2026-12-31');
    assert.equal(data.role_assignments?.[1]?.ends_on, '2027-01-01');
    await click('Close assignment review');
    await confirm('Close review');

    const completed = 'Completed · Identity check · Required';
    const pending = 'Pending · Safety induction · Required';
    const checkNote = () => container.querySelector<HTMLInputElement>('input[aria-label="Verification note · Identity check"]');
    assert.equal(button(completed)?.getAttribute('aria-expanded'), 'false');
    assert.equal(button(pending)?.getAttribute('aria-expanded'), 'true');
    assert.equal(button('Review employment checks')?.disabled, true);
    await click(completed);
    assert.equal(checkNote()?.placeholder, 'e.g. Verified the current record with the office');
    assert.equal(checkNote()?.value, '');
    await act(async () => fields.get('Verification note · Identity check')!('Current identity verified'));
    await click(completed);
    assert.equal(button(completed)?.getAttribute('aria-expanded'), 'false');
    assert.equal(button('Review employment checks')?.disabled, false);
    await click(completed);
    assert.equal(checkNote()?.value, 'Current identity verified');
    await click('Review employment checks');
    assert.equal(writes.length, 2);
    await confirm('Save checks');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[2])), {
      operation: 'onboarding', method: 'PATCH', path: `/api/v1/schools/school/staff/profiles/${staff.id}/onboarding/`, label: 'Employment setup checks',
      body: { items: [{ item_id: 'identity', completed: true, note: 'Current identity verified' }], expected_revision: staff.revision },
    });
    assert.equal(data.onboarding_items[0]?.note, '');
    assert.equal(data.onboarding_items[1]?.completed_at, null);

    query = { data: { ...data, balances: [unrelated, balance] } };
    await render();
    assert.equal(balances()?.querySelector('[data-row="Annual leave"]')?.textContent, '9.5 days before pending requests\n2 used · 1 pending · 1.5 adjustments');
    assert.doesNotMatch(balances()?.textContent ?? '', /No leave balances|Other staff leave/);

    query = { data, isRefetching: true };
    await render();
    assert.equal(balances(), null);
    query = { isPending: true };
    await render();
    assert.match(container.textContent ?? '', /Loading staff/);
    assert.equal(balances(), null);
    query = { data, isError: true, error: { status: 503, message: 'Temporary failure' } };
    await render();
    assert.match(container.textContent ?? '', /latest work source could not refresh/);
    assert.equal(balances(), null);
    query = { data: { ...data, balances: [balance] }, isError: true, error: { status: 403, message: 'Permission denied' } };
    await render();
    assert.match(container.textContent ?? '', /Work profile is unavailable/);
    assert.equal(balances(), null);
    assert.equal(container.querySelector('[data-row="Annual leave"]'), null);
    const settings = '/more/setup/responsibilities?section=policies';
    const policy: LeavePolicy = {
      id: 'active-policy', academic_year: data.academic_year, code: 'SPECIAL', name: 'Special leave', annual_allowance: '6.00',
      carry_forward_limit: '0.00', requires_document_after_days: null, is_paid: true, is_statutory: false, is_active: true, revision: 4,
    };
    query = { data: { ...data, policies: [policy] } };
    await render(settings);
    await click('Add leave policy');
    const reviewPolicy = 'Review leave policy';
    const policyField = (name: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
    for (const [field, example] of [
      ['Policy code', 'e.g. ANNUAL'], ['Policy name', 'e.g. Annual leave'], ['Annual allowance (days)', 'e.g. 12'],
      ['Carry-forward limit (days)', 'e.g. 0'], ['Document required after days (optional)', 'e.g. 3'],
    ]) {
      assert.equal(policyField(field!)?.placeholder, example);
    }
    assert.equal(policyField('Annual allowance (days)')?.value, '');
    assert.equal(policyField('Carry-forward limit (days)')?.value, '0');
    assert.equal(button(reviewPolicy)?.disabled, true);
    const promptsBeforePolicy = prompts.length;
    await click(reviewPolicy);
    assert.equal(prompts.length, promptsBeforePolicy);

    const setField = async (label: string, value: string) => act(async () => fields.get(label)!(value));
    await setField('Policy code', 'a');
    await setField('Policy name', 'Annual leave');
    await setField('Annual allowance (days)', '0');
    assert.equal(button(reviewPolicy)?.disabled, true);
    assert.match(container.textContent ?? '', /Use a code and name of at least 2 characters/);
    await setField('Policy code', '  annual  ');
    assert.equal(button(reviewPolicy)?.disabled, false);
    for (const value of ['-1', '366.01', '0.555']) {
      await setField('Annual allowance (days)', value);
      assert.equal(button(reviewPolicy)?.disabled, true, value);
    }
    await setField('Annual allowance (days)', '0');
    await setField('Carry-forward limit (days)', '');
    assert.equal(button(reviewPolicy)?.disabled, true);
    await setField('Carry-forward limit (days)', '0');
    await setField('Document required after days (optional)', '0');
    assert.equal(button(reviewPolicy)?.disabled, true);
    await setField('Document required after days (optional)', '');
    assert.equal(button(reviewPolicy)?.disabled, false);
    await click(reviewPolicy);
    assert.equal(prompts.at(-1)?.title, 'Create this leave policy?');
    assert.equal(writes.length, 3);
    await confirm('Save policy');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[3])), {
      operation: 'policy', method: 'POST', path: '/api/v1/schools/school/staff/leave-policies/', label: 'Leave policy',
      body: { academic_year: data.academic_year, code: 'ANNUAL', name: 'Annual leave', annual_allowance: 0, carry_forward_limit: 0,
        requires_document_after_days: null, is_paid: true, is_statutory: false, is_active: true },
    });

    await click('Close policy form');
    await confirm('Close form');
    await click('Special leave');
    await setField('Annual allowance (days)', '12.50');
    await setField('Carry-forward limit (days)', '1.25');
    await setField('Document required after days (optional)', '3.50');
    assert.equal(button(reviewPolicy)?.disabled, false);
    await click(reviewPolicy);
    assert.equal(prompts.at(-1)?.title, 'Save this leave policy revision?');
    assert.equal(writes.length, 4);
    await confirm('Save policy');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[4])), {
      operation: 'policy', method: 'PATCH', path: '/api/v1/schools/school/staff/leave-policies/active-policy/', label: 'Leave policy',
      body: { academic_year: policy.academic_year, code: policy.code, name: policy.name, annual_allowance: 12.5, carry_forward_limit: 1.25,
        requires_document_after_days: 3.5, is_paid: true, is_statutory: false, is_active: true, expected_revision: policy.revision },
    });
    query = { data: { ...data, policies: [{ ...policy, revision: 5 }] } };
    await render(settings);
    assert.equal(button(reviewPolicy)?.disabled, true, 'a newer source still locks the retained draft');
    assert.equal(writes.length, 5);
    await click('Close policy form');
    await confirm('Close form');
    query = { data: { ...data, academic_year: '', leave_policy_years: ['2027', '2026-27'], policies: [policy] } };
    await render(settings);
    await click('Add leave policy');
    await setField('Policy code', 'ANNUAL'); await setField('Policy name', 'Annual leave'); await setField('Annual allowance (days)', '10');
    const yearLabel = [...container.querySelectorAll('label')].find(label => label.textContent === 'Policy year');
    const yearMenu = yearLabel ? container.querySelector<HTMLSelectElement>(`select[id="${yearLabel.htmlFor}"]`) : null;
    assert.ok(yearMenu); assert.equal(yearMenu.value, '');
    assert.equal(button(reviewPolicy)?.disabled, true, 'an ambiguous year needs an explicit choice');
    await act(async () => { yearMenu.value = '2027'; yearMenu.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.equal(button(reviewPolicy)?.disabled, false);
    await click(reviewPolicy); await confirm('Save policy');
    assert.equal((writes[5] as {body:{academic_year:string}}).body.academic_year, '2027');
    assert.ok(paths.every(path => path === '/api/v1/schools/school/staff/workspace/'));
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
