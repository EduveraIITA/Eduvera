import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, type ComponentType, type PropsWithChildren } from 'react';
import ts from 'typescript';
import type { ResourceCustodians, ResourceItem, ResourceLoanDetail } from '../../packages/contracts/src/wire/features/resources/resourceApi';
import * as resourceOperations from '../src/lib/resource-operations';
import * as resourcesPolicy from '../src/lib/resources-policy';
import * as workspaceLabels from '../src/lib/workspace-labels';
import * as resourceRecords from '../src/features/resource-records';
import * as resourceQuestionDraft from '../src/features/ResourceQuestionDraft';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };

function load<T>(name: string, dependencies: Record<string, unknown>, expose = '') {
  if (name === 'ResourcesScreen') dependencies = { ...dependencies, './DomainScreenSupport': load('DomainScreenSupport', dependencies) };
  const file = new URL(`../src/features/${name}.tsx`, import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as T;
  runInNewContext(code + expose, { exports, URL, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });
  return exports;
}

test('issuing requires valid accessory names and quantities only for rows the user adds', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const inputs = new Map<string, (value: string) => void>();
  const writes: unknown[] = [];
  const props = { href: '/areas/resources?action=issue', root: '/fixture/resources', initialHoldingId: 'item-a', initialCampusId: '', saved: 0,
    write: { locked: false, run: async (request: unknown) => { writes.push(request); } }, legacy: { busy: false } };
  const Box = ({ title, children }: PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
  const { ResourceIssue } = load<{ ResourceIssue: ComponentType<typeof props> }>('ResourcesScreen', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box, Text: Box, Platform: { OS: 'web' } },
    '../lib/query': { useApi: () => ({ data: { can_manage: true, campuses: [], holdings: [{ id: 'item-a', name: 'Projector', available: true, tracking_mode: 'individual' }], people: [{ id: 'person-a', label: 'Fixture borrower' }], actor: { label: 'Fixture custodian' }, pagination: { page_size: 25, people_total: 1, holdings_total: 1 } } }) },
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'school' }) },
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
    '../lib/use-operation-clock': { useOperationClock: () => ({ now: '2026-12-16T05:30:31.517Z' }) },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} }, '../lib/workspace-labels': workspaceLabels, './resource-records': resourceRecords,
    '../ui/BackNavigation': { useScreenExitGuard: () => {} }, '../ui/theme': { useTheme: () => ({ colors: {} }) }, '../ui/CampusFilter': { CampusFilter: Box },
    '../ui/TemporalField': { TemporalField: Box }, '../ui/DomainControls': { ControlButton: Button, LabeledSwitch: ({ label, value, onChange }: { label: string; value: boolean; onChange(value: boolean): void }) => React.createElement(Button, { title: label, onPress: () => onChange(!value) }) },
    '../ui/components': { Section: Box, Row: Box, SearchField: Box, Button, Field: ({ label, onChangeText, value }: { label: string; onChangeText(value: string): void; value: string }) => {
      inputs.set(label, onChangeText);
      return React.createElement('input', { 'aria-label': label, value, readOnly: true });
    } },
  }, '\nexports.ResourceIssue = ResourceIssue;');
  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const button = (title: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === title)!;
  const click = (title: string) => act(async () => button(title).click());
  const input = (label: string, value: string) => act(async () => inputs.get(label)!(value));
  try {
    await act(async () => renderer.render(React.createElement(ResourceIssue, props)));
    await click('Fixture borrower');
    await input('Purpose', 'Synthetic equipment test');
    await click('I am issuing this item and taking responsibility for its return record.');
    assert.equal(button('Issue item').disabled, false);
    await click('Add accessory');
    assert.equal(button('Issue item').disabled, true);
    assert.match(container.textContent ?? '', /Give accessory 1 a name/);
    await input('Accessory 1', 'Power cable');
    await input('Accessory 1 quantity', '101');
    assert.equal(button('Issue item').disabled, true);
    await input('Accessory 1 quantity', '100');
    assert.equal(button('Issue item').disabled, false);
    await click('Add accessory');
    assert.match(container.textContent ?? '', /Give accessory 2 a name/);
    await click('Remove accessory 2');
    assert.equal(button('Issue item').disabled, false);
    assert.deepEqual(writes, []);
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});

test('loan forms keep exact data, ownership, validation and review', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const loan: ResourceLoanDetail = {
    id: '00000000-0000-0000-0000-000000000001', title: 'Camera kit', asset_tag: 'CAM-001', state: 'overdue', revision: 4,
    borrower: { id: '00000000-0000-0000-0000-000000000002', label: 'Ananya Das' },
    custodian: { id: '00000000-0000-0000-0000-000000000003', label: 'Mira Rao' },
    outstanding_count: 1, question_count: 0, issued_at: '2026-12-10T05:15:45.125Z', due_at: '2026-12-11T05:15:45.125Z',
    parts: [{ id: '00000000-0000-0000-0000-000000000004', label: 'Camera kit', quantity: 1, returned_quantity: 0, outstanding_quantity: 1, condition: 'usable' }],
    history: [], history_has_more: false, questions: [],
    can_record_return: true, can_change_due: true, can_change_custodian: true, custody_recovery: false, can_question: false, can_reply: false, can_resolve: false,
  };
  let choices: ResourceCustodians = { people: [], recovery: false, pagination: { page: 1, page_size: 10, total: 0 } };
  const candidate = { id: '00000000-0000-0000-0000-000000000005', label: 'Ravi Das' };
  const queryPaths: string[] = [];
  const writes: unknown[] = [];
  let questionBack: { title: string; preservesDraft?: boolean; onPress(): void } | undefined;
  let confirmCustodyDiscard: (() => void) | undefined;
  let dirty = false;
  const props = {
    root: '/fixture/resources', loan, saved: 0, href: '/areas/resources?loan_id=fixture',
    write: { busy: false, locked: false, clearUnretainedError: () => {}, run: async (request: unknown) => { writes.push(request); } },
  };
  const inputs = new Map<string, (value: string) => void>();
  const Box = ({ title, message, children }: PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { onClick: onPress, disabled }, title);
  const Field = ({ label, value, placeholder, onChangeText }: { label: string; value: string; placeholder?: string; onChangeText: (value: string) => void }) => {
    inputs.set(label, onChangeText);
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  const TemporalField = ({ label, value, precision, onChange }: { label: string; value: string; precision?: string; onChange: (value: string) => void }) => {
    assert.equal(precision, undefined);
    inputs.set(label.split(' · ')[0]!, onChange);
    return React.createElement('input', { 'aria-label': label, 'data-date': true, value, readOnly: true });
  };
  const ChoiceMenu = ({ label, value, options, onChange, disabled }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; disabled: boolean }) =>
    React.createElement('select', { 'aria-label': label, value, onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value), disabled }, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label)));
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box, Text: Box, Platform: { OS: 'web' } },
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'fixture' }) },
    'expo-router': { useRoute: () => ({ key: 'fixture-loan' }) },
    '../ui/Alert': { Alert: { alert: (title: string, _message: string, buttons: { text: string; onPress?(): void }[]) => { assert.equal(title, 'Discard this change?'); confirmCustodyDiscard = buttons.find(button => button.text === 'Discard')?.onPress; } } },
    '../ui/BackNavigation': {
      ScreenBack: (declaration: typeof questionBack) => { questionBack = declaration; return null; },
      useHeaderBack: (key: string) => { assert.equal(key, 'fixture-loan'); return { disabled: false, onPress: () => { if (!dirty || questionBack?.preservesDraft) questionBack?.onPress(); } }; },
      useScreenExitGuard: (guard: { dirty: boolean }) => { dirty = guard.dirty; },
    },
    '../ui/components': { Button, Empty: Box, Field, ListGroup: Box, Loading: Box, Notice: Box, Row: Box, SearchField: Box, Section: Box },
    '../ui/DomainControls': {
      ChoiceMenu, ControlButton: Button, Disclosure: Box, Facts: Box,
      LabeledSwitch: ({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) =>
        React.createElement(Button, { title: label, onPress: () => onChange(!value) }),
    },
    '../ui/theme': { useTheme: () => ({ colors: { muted: '#555' } }) },
    '../ui/TemporalField': { TemporalField },
    './ResourceLoanStatus': { ResourceLoanStatus: Box }, './ResourceQuestionDraft': resourceQuestionDraft,
    '../lib/workspace-labels': workspaceLabels,
    '../lib/resource-operations': resourceOperations,
    '../lib/resources-policy': resourcesPolicy,
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/use-operation-clock': { useOperationClock: () => ({ read: async () => '2026-12-16T05:30:31.517Z' }) },
    '../lib/api': { captureApiContext: () => ({ assertCurrent: () => {} }) },
    '../lib/query': { useApi: (path: string) => { queryPaths.push(path); return { data: choices }; } },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
  };
  const custody = load<{ ResourceCustodyEditor: ComponentType }>('ResourceCustody', dependencies);
  const { ResourceLoan } = load<{ ResourceLoan: ComponentType<typeof props> }>('ResourcesScreen', { ...dependencies, './ResourceCustody': custody }, '\nexports.ResourceLoan = ResourceLoan;');
  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const render = () => act(async () => renderer.render(React.createElement(ResourceLoan, props)));
  const button = (title: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === title);
  const click = async (title: string) => { const target = button(title); assert.ok(target, title); await act(async () => target.click()); };
  const reason = () => container.querySelector<HTMLInputElement>('input[aria-label="Reason"]');
  try {
    await render();
    await click('Change due date');
    assert.equal(reason()?.placeholder, 'e.g. The class using the equipment was rescheduled');
    assert.equal(reason()?.value, '');
    assert.equal(container.querySelector<HTMLInputElement>('[data-date]')?.value, loan.due_at);
    assert.equal(button('Save due date')?.disabled, true);
    const due = '2026-12-20T08:10:25.409Z';
    await act(async () => { inputs.get('New due date')!(due); inputs.get('Reason')!('  Rescheduled class  '); });
    assert.equal(button('Save due date')?.disabled, false);
    await click('Save due date');
    assert.deepEqual(JSON.parse(JSON.stringify(writes)), [{
      sourceId: loan.id, path: `${props.root}/loans/${loan.id}/due-date`, body: { expected_revision: loan.revision, due_at: due, reason: 'Rescheduled class' },
    }]);

    await click('Cancel');
    await click('Correct return record');
    const correction = container.querySelector<HTMLInputElement>('input[aria-label="Correction reason"]');
    assert.equal(correction?.placeholder, 'e.g. The returned cable was left off the earlier record');
    assert.equal(correction?.value, '');
    await click('Camera kit · up to 1 in this return');
    await click('I checked these actual items and quantities.');
    assert.equal(button('Save correction')?.disabled, true);
    const observed = '2026-12-15T05:22:20.385Z';
    await act(async () => { inputs.get('Received on')!(observed); inputs.get('Correction reason')!('  Item omitted from earlier record  '); });
    await click('Save correction');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[1])), {
      sourceId: loan.id, path: `${props.root}/loans/${loan.id}/returns`, body: {
        expected_revision: loan.revision, observed_at: observed, reason: 'Item omitted from earlier record', correction: true,
        parts: [{ part_id: loan.parts[0]!.id, quantity: 1, condition: 'usable' }],
      },
    });

    await click('Cancel');
    await click('Change responsibility');
    assert.equal(reason()?.placeholder, 'e.g. Another team member now handles equipment returns');
    assert.equal(reason()?.value, '');
    assert.match(container.textContent ?? '', /No eligible custodians in these results. A new custodian needs an active app account and permission to manage Resources./);
    assert.ok(queryPaths.every(path => path === `${props.root}/loans/${loan.id}/custodians?search=&page=1`));
    await act(async () => inputs.get('Reason')!('Equipment duties reassigned'));
    assert.equal(button('Save responsibility')?.disabled, true);
    assert.equal(writes.length, 2);

    choices = { ...choices, people: [candidate], pagination: { ...choices.pagination, total: 1 } };
    await render();
    assert.doesNotMatch(container.textContent ?? '', /No eligible custodians in these results/);
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="New custodian"]')!;
    await act(async () => { select.value = candidate.id; select.dispatchEvent(new window.Event('change', { bubbles: true })); });
    assert.equal(button('Save responsibility')?.disabled, false);
    assert.equal(writes.length, 2);

    await click('Cancel change');
    assert.ok(confirmCustodyDiscard);
    await act(async () => confirmCustodyDiscard?.());
    loan.can_question = true;
    await render();
    await click('Question this record');
    const question = () => container.querySelector<HTMLInputElement>('input[aria-label="Your question"]');
    assert.equal(questionBack?.title, 'Back to loan');
    assert.equal(question()?.value, '');
    assert.match(question()?.placeholder ?? '', /carrying case/);
    assert.match(container.textContent ?? '', /Your question goes to Mira Rao/);
    assert.equal(button('Review question')?.disabled, true);
    await click('Cancel');
    assert.equal(question(), null);
    await click('Question this record');
    await act(async () => inputs.get('Your question')!('Was the case returned as well?'));
    await click('Cancel');
    assert.equal(dirty, true);
    assert.equal(question()?.value, 'Was the case returned as well?');
    await click('Review question');
    assert.equal(questionBack?.title, 'Back to question');
    assert.equal(questionBack?.preservesDraft, true);
    assert.equal(button('Send question')?.disabled, false);
    const reviewBack = questionBack?.onPress;
    await act(async () => reviewBack?.());
    assert.equal(question()?.value, 'Was the case returned as well?');
    assert.equal(button('Send question'), undefined);
    await act(async () => inputs.get('Your question')!(''));
    await click('Cancel');
    await click('I already returned this');
    assert.equal(dirty, false);
    assert.equal(container.querySelector<HTMLInputElement>('[data-date]')?.value, '');
    await act(async () => inputs.get('Return details')!('I handed the camera back to the service desk.'));
    assert.equal(button('Review question')?.disabled, true);
    await act(async () => inputs.get('When did you return it?')!('2026-12-09T05:20:30.425Z'));
    assert.equal(button('Review question')?.disabled, true);
    const claimedAt = '2026-12-14T05:20:30.425Z';
    await act(async () => inputs.get('When did you return it?')!(claimedAt));
    assert.equal(dirty, true);
    assert.equal(button('Review question')?.disabled, false);
    await click('Review question');
    assert.equal(container.querySelector<HTMLInputElement>('[data-date]')?.value, claimedAt);
    assert.match(container.textContent ?? '', /Review private question/);
    assert.equal(writes.length, 2);
    await click('Send question');
    assert.deepEqual(JSON.parse(JSON.stringify(writes[2])), {
      sourceId: loan.id, path: `${props.root}/loans/${loan.id}/questions`, body: {
        kind: 'returned_claim', note: 'I handed the camera back to the service desk.', expected_revision: loan.revision, claimed_return_at: claimedAt,
      },
    });
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});

test('resource item details separate inventory state from borrowing and preserve the scoped return', () => {
  const { renderToStaticMarkup } = require('react-dom/server') as { renderToStaticMarkup(node: React.ReactNode): string };
  const school = 'school';
  const item: ResourceItem = {
    id: '00000000-0000-0000-0000-000000000012', name: 'Science camera', asset_tag: 'SCI-01', campus_id: 'Main', campus_name: 'Main',
    revision: 1, tracking_mode: 'individual', state: 'available', available: true, unavailable_reason: null, active_loan_id: null,
  };
  let displayed = item;
  const root = `/api/v1/schools/${school}/resources`;
  const filters = 'view=items&search=Science&page=2&campus_id=Main';
  const href = `/areas/resources?${filters}&holding_id=${item.id}`;
  type BackDeclaration = { title?: string; fallbackHref?: string; titleWhenReturningToFallback?: boolean; preferFallback?: boolean; disabled?: boolean };
  let back: BackDeclaration | undefined;
  let busy = false;
  const guard = { blocked: false };
  const Box = ({ title, children }: PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const { ResourcesScreen } = load<{ ResourcesScreen: ComponentType<{ href: string; onNavigate(href: string): void }> }>('ResourcesScreen', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'fixture', schoolId: school, user: { id: 'manager' }, environment: { mode: 'live' } }) },
    '../ui/BackNavigation': {
      ScreenBack: (declaration: BackDeclaration) => { back = declaration; return null; },
      useCampusNavigation: () => ({}), useScreenExitGuard: ({ blocked }: { blocked: boolean }) => { guard.blocked = blocked; },
    },
    '../lib/api': { getApiOrigin: () => 'https://fixture.invalid' },
    './SetupCommand': { useSetupCommand: () => ({ locked: false }), SetupCommandStatus: Box },
    '../lib/use-operation-clock': { useOperationClock: () => ({ now: '2026-12-16T08:00:00Z' }) },
    '../lib/query': { useApi: (path: string | null) => path === `${root}/options?holding_id=${item.id}` ? { data: { can_manage: true, holdings: [displayed] } } : {} },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ busy: false, locked: false }) },
    '../lib/recorded-command': { useRecordedCommand: () => ({ busy, locked: busy }) },
    '../lib/workspace-labels': workspaceLabels,
    './resource-records': resourceRecords,
    '../ui/components': { Button: Box, Empty: Box, Page: Box, Section: Box },
    '../ui/DomainControls': { ControlButton: Box, Facts: ({ items }: { items: { label: string; value: string }[] }) => React.createElement('p', null, ...items.map(({ label, value }) => `${label}: ${value}\n`)) },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
  });
  const render = () => renderToStaticMarkup(React.createElement(ResourcesScreen, { href, onNavigate: () => assert.fail('Render must not navigate') }));
  const individual = render();
  assert.match(individual, /Science camera/);
  assert.match(individual, /Availability: Available/);
  assert.match(individual, /Issue this item/);
  assert.deepEqual({ ...back }, { title: 'Resources', fallbackHref: `/areas/resources?${filters}`, titleWhenReturningToFallback: true, preferFallback: false, disabled: false });
  assert.equal(guard.blocked, false);

  busy = true;
  assert.match(render(), /Science camera/);
  assert.equal(back?.disabled, true);
  assert.equal(guard.blocked, true);

  busy = false;
  displayed = { ...item, tracking_mode: 'pooled', asset_tag: null, available: false, unavailable_reason: 'Server lending restriction' };
  const stock = render();
  assert.match(stock, /Catalogue status: Available/);
  assert.match(stock, /Borrowing: Individual copies only/);
  assert.match(stock, /Tracking: Pooled stock/);
  assert.doesNotMatch(stock, /No asset tag|Issue this item|Server lending restriction/);
  displayed = { ...displayed, state: 'retired', asset_tag: 'BULK-001' };
  assert.match(render(), /Catalogue status: Retired/);
  assert.match(render(), /Asset tag: BULK-001/);
});
