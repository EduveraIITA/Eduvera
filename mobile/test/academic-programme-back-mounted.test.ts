import { terminologyOverrides } from '../src/lib/institution-first-setup';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, type ComponentType, type PropsWithChildren } from 'react';
import ts from 'typescript';
import type { AcademicProgrammeCatalogue } from '../../packages/contracts/src/wire/features/learning/programmeApi';
import { canRetainScopedRead } from '../src/lib/scoped-read-policy';
import * as academicSetupEntry from '../src/lib/academic-setup-entry';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };

test('programme list and editor keep their exact back targets and guard unsaved edits', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });

  const courses = '/areas/messages/assignments?view=courses';
  const programmes = '/areas/messages/assignments?view=programmes';
  const data: AcademicProgrammeCatalogue = { school_id: 'school', departments: [], programmes: [
    { school_id: 'school', id: 'programme-one', revision: 2, code: 'SCI', name: 'Applied Science', award: '', department_id: null, department_name: null },
  ] };
  const writer = { busy: false, locked: false, run: () => assert.fail('Unexpected programme write') };
  const transitions: string[] = [];
  let exitGuard: { dirty?: boolean; message?: string } | undefined;
  let editName: ((value: string) => void) | undefined;

  const Box = ({ title, children }: PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'school', scopeKey: 'fixture' }) },
    '../lib/scoped-read-policy': { canRetainScopedRead },
    '../lib/academic-setup-entry': academicSetupEntry,
    '../lib/institution-first-setup': { terminologyOverrides },
    '../lib/query': { useApi: () => ({ data }) },
    '../ui/BackNavigation': {
      useCampusNavigation: () => ({}),
      useScreenExitGuard: (value: typeof exitGuard) => { exitGuard = value; },
      ScreenBack: ({ title, fallbackHref, preferFallback, disabled }: { title: string; fallbackHref: string; preferFallback?: boolean; disabled?: boolean }) =>
        React.createElement('button', { 'data-back-target': fallbackHref, 'data-prefer-fallback': preferFallback, disabled }, title),
    },
    '../ui/DomainControls': { ChoiceMenu: Box },
    '../ui/components': {
      Button, Page: Box, Row: Button, ListGroup: Box, Section: Box,
      Field: ({ label, value, onChangeText }: { label: string; value: string; onChangeText: (value: string) => void }) => {
        if (label === 'Programme name') editName = onChangeText;
        return React.createElement('input', { 'aria-label': label, value, readOnly: true });
      },
    },
    './SetupCommand': { useSetupCommand: () => writer, SetupCommandStatus: () => null },
    './SetupCommandPolicy': { academicProgrammeFieldsValid: () => true },
  };
  const file = new URL('../src/features/AcademicProgrammeCatalogue.tsx', import.meta.url);
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as { AcademicProgrammeCatalogueScreen: ComponentType<{ href: string; onNavigate(href: string): void }> };
  runInNewContext(source, { exports, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });

  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const render = (href: string) => act(async () => renderer.render(React.createElement(exports.AcademicProgrammeCatalogueScreen, { href, onNavigate: target => transitions.push(target) })));
  const back = () => container.querySelector<HTMLButtonElement>('[data-back-target]');
  try {
    await render(programmes);
    assert.equal(back()?.textContent, 'Courses');
    assert.equal(back()?.getAttribute('data-back-target'), courses);
    assert.equal(back()?.getAttribute('data-prefer-fallback'), 'true');
    assert.equal(back()?.disabled, false);

    const row = Array.from(container.querySelectorAll('button')).find(item => item.textContent === 'Applied Science');
    assert.ok(row);
    await act(async () => row.click());
    const editor = programmes + '&programme=programme-one';
    assert.deepEqual(transitions, [editor]);
    await render(editor);
    assert.equal(back()?.textContent, 'Programmes');
    assert.equal(back()?.getAttribute('data-back-target'), programmes);
    assert.equal(exitGuard?.dirty, false);
    await act(async () => editName!('Applied and Environmental Science'));
    assert.equal(exitGuard?.dirty, true);
    assert.equal(exitGuard?.message, 'Discard these unsaved programme details?');
    writer.busy = true;
    await render(editor);
    assert.equal(back()?.disabled, true);
    assert.equal(exitGuard?.dirty, true);

    writer.busy = false;
    await render(programmes + '&from_academic_start=1');
    assert.equal(back()?.getAttribute('data-back-target'), academicSetupEntry.academicSetupStartHref);
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
