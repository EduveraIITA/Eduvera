import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act, type ComponentType, type PropsWithChildren } from 'react';
import ts from 'typescript';
import * as leavePolicy from '../src/lib/attendance-leave-policy';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };

test('leave form offers labelled details and validates the exact request before confirmation', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const studentId = '10000000-0000-4000-8000-000000000001';
  const selected: leavePolicy.LeaveSelection = {
    studentId, relationship: 'dependent', label: 'Sana',
    surface: { key: `leave:dependent:${studentId}`, label: 'Sana', href: '/areas/attendance/leave', capabilities: ['read'], scopes: [{ kind: 'dependent', id: studentId }] },
  };
  const commands: unknown[] = [];
  const prompts: Array<{ title: string; message: string; buttons: Array<{ text: string; onPress?: () => void }> }> = [];
  const props = {
    locale: 'en-US', selected, writer: { locked: false, busy: false, run: async (command: unknown) => { commands.push(command); } },
    onClose: () => assert.fail('Review must not close the draft'), onSaved: () => assert.fail('No server save was performed'),
  };
  const fields = new Map<string, (value: string) => void>();
  const Box = ({ title, message, children }: PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const Input = ({ label, value, placeholder, onChange, onChangeText }: { label: string; value: string; placeholder?: string; onChange?: (value: string) => void; onChangeText?: (value: string) => void }) => {
    fields.set(label, (onChange ?? onChangeText)!);
    return React.createElement('input', { 'aria-label': label, value, placeholder, readOnly: true });
  };
  const ChoiceMenu = ({ label, showLabel, value, options, onChange }: {
    label: string; showLabel?: boolean; value: string; options: Array<{ label: string; value: string }>; onChange(value: string): void;
  }) => {
    fields.set(label, onChange);
    const id = React.useId();
    return React.createElement(React.Fragment, null, showLabel ? React.createElement('label', { htmlFor: id }, label) : null,
      React.createElement('select', { id, value, onChange() {} }, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label))));
  };
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) =>
    React.createElement('button', { disabled, onClick: onPress }, title);
  const dependencies: Record<string, unknown> = {
    '../lib/workspace-labels': require('../src/lib/workspace-labels'),
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Platform: { OS: 'web' }, View: Box },
    '../ui/BackNavigation': { ScreenBack: Box, useScreenExitGuard: () => {} },
    '../ui/Alert': { Alert: { alert: (title: string, message: string, buttons: typeof prompts[number]['buttons']) => prompts.push({ title, message, buttons }) } },
    '../lib/attendance-leave-policy': leavePolicy,
    '../ui/components': { Field: Input, Notice: Box, Section: Box },
    '../ui/DomainControls': { ChoiceMenu, ControlButton: Button },
    '../ui/theme': { useTheme: () => ({ colors: {}, dark: false }) },
    '../ui/TemporalField': { TemporalField: Input },
    './DomainScreenSupport': { DomainText: Box },
  };
  const file = new URL('../src/features/AttendanceLeaveScreen.tsx', import.meta.url);
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as { LeaveForm: ComponentType<typeof props> };
  runInNewContext(source + '\nexports.LeaveForm = LeaveForm;', { exports, Error, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });

  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const clickSubmit = async () => {
    const button = Array.from(container.querySelectorAll('button')).find(node => node.textContent === 'Submit leave request');
    assert.ok(button);
    await act(async () => button.click());
  };
  try {
    await act(async () => renderer.render(React.createElement(exports.LeaveForm, props)));
    assert.equal(container.querySelector('select')?.labels?.[0]?.textContent, 'Leave category');
    const reason = container.querySelector<HTMLInputElement>('input[aria-label="Reason for leave"]');
    assert.equal(reason?.placeholder, 'e.g. An appointment during school hours');
    assert.equal(reason?.value, '');

    await act(async () => {
      fields.get('From date')!('2026-12-31');
      fields.get('To date')!('2026-12-30');
      fields.get('Reason for leave')!('  Synthetic appointment note  ');
    });
    await clickSubmit();
    assert.match(container.textContent ?? '', /The last day cannot be before the first day/);
    assert.equal(prompts.length, 0);
    assert.equal(commands.length, 0);

    await act(async () => {
      fields.get('To date')!('2027-01-01');
      fields.get('Leave category')!('family');
    });
    await clickSubmit();
    assert.equal(prompts[0]?.title, 'Submit this leave request?');
    assert.equal(prompts[0]?.message, 'Sana · Dec 31, 2026 to Jan 1, 2027');
    assert.equal(commands.length, 0);
    const confirm = prompts[0]?.buttons.find(button => button.text === 'Submit request')?.onPress;
    assert.ok(confirm);
    await act(async () => confirm());
    assert.deepEqual(JSON.parse(JSON.stringify(commands)), [{
      kind: 'create', studentId, leaveId: null, action: null, sourceFingerprint: null, file: null,
      body: { student_id: studentId, category: 'family', starts_on: '2026-12-31', ends_on: '2027-01-01', reason: 'Synthetic appointment note' },
    }]);
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
