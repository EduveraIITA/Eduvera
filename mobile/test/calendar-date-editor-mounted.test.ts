import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act, type ComponentType, type PropsWithChildren } from 'react';
import ts from 'typescript';
import * as policy from '../src/lib/calendar-date-policy';
import * as calendar from '../src/lib/native-calendar';
import * as routes from '../src/lib/calendar-route';
import { workspaceDateLabel } from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

test('important date validation appears next to Review and preserves the exact authorised publication', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });

  const day = '2026-12-31', schoolId = '10000000-0000-4000-8000-000000000001';
  const props = { href: `/areas/calendar?scope=campus&date=${day}&calendar_action=publish`, date: day, schoolId, onNavigate: () => assert.fail('Editing must not navigate') };
  let canManage = true;
  const calls: unknown[] = [], reads: string[] = [];
  const fields = new Map<string, (value: string) => void>();
  const Box = ({ title, children }: PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const Notice = ({ tone, message }: { tone?: string; message: string }) => React.createElement('div', { role: tone === 'danger' ? 'alert' : undefined }, message);
  const Field = ({ label, value, placeholder, onChange, onChangeText }: {
    label: string; value: string; placeholder?: string; onChange?: (value: string) => void; onChangeText?: (value: string) => void;
  }) => {
    fields.set(label, (onChange ?? onChangeText)!);
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  const ChoiceMenu = ({ label, value, options, onChange }: {
    label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (value: string) => void;
  }) => {
    fields.set(label, onChange);
    return React.createElement('select', { 'aria-label': label, value, onChange() {} }, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label)));
  };
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) =>
    React.createElement('button', { disabled, onClick: onPress }, title);
  const Facts = ({ items }: { items: Array<{ label: string; value: string }> }) =>
    React.createElement('dl', null, items.map(item => React.createElement('dd', { key: item.label, 'data-fact': item.label }, item.value)));
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'synthetic', user: { id: 'owner' }, environment: { mode: 'live' } }) },
    '../lib/api': { getApiOrigin: () => 'https://fixture.invalid' },
    '../lib/query': { useApi(path: string | null) {
      if (!path) return {};
      reads.push(path);
      return { isSuccess: true, data: { ...calendar.nativeCalendarMonthRange(day), can_manage: canManage } };
    } },
    '../lib/use-operation-context': { useOperationContext: () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ ready: true, run: (command: unknown) => calls.push(command) }) },
    '../lib/calendar-date-policy': policy, '../lib/native-calendar': calendar, '../lib/calendar-route': routes,
    '../lib/workspace-labels': { workspaceDateLabel },
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: (id: string) => { assert.equal(id, schoolId); return { locale: 'en-US' }; } },
    '../ui/BackNavigation': { ScreenBack: Box, useCampusNavigation: () => ({}), useScreenExitGuard: () => {} },
    '../ui/TemporalField': { TemporalField: Field },
    '../ui/components': { Button, Empty: Box, Field, Loading: Box, Notice, Page: Box, Section: Box },
    '../ui/DomainControls': { ChoiceMenu, ControlButton: Button, Facts, InfoDisclosure: Box },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
  };
  const file = new URL('../src/features/CalendarDateEditor.tsx', import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as { CalendarDateEditor: ComponentType<typeof props> };
  runInNewContext(code, { exports, Error, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });

  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const render = () => act(async () => renderer.render(React.createElement(exports.CalendarDateEditor, props)));
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === label);
  const click = async (label: string) => { const node = button(label); assert.ok(node, label); await act(async () => node.click()); };
  const input = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  try {
    await render();
    assert.equal(input('Title')?.placeholder, 'e.g. Library closed for maintenance');
    assert.equal(input('Title')?.value, '');
    assert.equal(input('Description · optional')?.placeholder, 'e.g. Normal hours resume the following day');
    assert.equal(input('Description · optional')?.value, '');
    await act(async () => fields.get('Category')!('__custom__'));
    assert.equal(input('Category label')?.placeholder, 'e.g. Registration');
    assert.equal(input('Category label')?.value, '');

    await click('Review important date');
    const validation = container.querySelector('[role="alert"]');
    assert.match(validation?.textContent ?? '', /Use a title from 2 to 160 characters/);
    assert.equal(validation?.nextElementSibling, button('Review important date'));
    assert.equal(button('Publish important date'), undefined);
    assert.equal(calls.length, 0);

    await act(async () => {
      fields.get('Title')!('  Library maintenance  ');
      fields.get('Description · optional')!('  Library opens on the next school day.  ');
      fields.get('Category label')!('  Facilities  ');
      fields.get('Ends on · optional')!('2027-01-01');
    });
    assert.equal(container.querySelector('[role="alert"]'), null);
    await click('Review important date');
    assert.match(container.querySelector('[data-fact="Dates"]')?.textContent ?? '', /^Dec 31, 2026 – Jan 1, 2027$/);
    assert.equal(calls.length, 0);
    canManage = false;
    await render();
    assert.equal(button('Publish important date')?.disabled, true);
    await click('Publish important date');
    assert.equal(calls.length, 0);
    canManage = true;
    await render();
    await click('Publish important date');
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{
      endpoint: `/api/v1/schools/${schoolId}/campus-dates`,
      body: { title: 'Library maintenance', description: 'Library opens on the next school day.', starts_on: day,
        ends_on: '2027-01-01', category_label: 'Facilities', academic_term_id: null, provenance: null },
      serverKey: 'idempotency_key', source: { kind: 'campus_date', sourceId: schoolId, revision: 0 },
    }]);
    assert.ok(reads.every(path => path === `/api/v1/schools/${schoolId}/campus-dates?from=2026-12-01&until=2026-12-31&page=1`));
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
