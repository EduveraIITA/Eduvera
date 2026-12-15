import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');
const { JSDOM } = require('jsdom');

test('People records keeps one search action and opens only authorized enrollment tools', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const renderer = createRoot(dom.window.document.getElementById('root'));
  const navigations: string[] = [];
  let permitted = true;
  let enterSearch: (text: string) => void;
  const school = '11111111-1111-4111-8111-111111111111';
  const learner = '22222222-2222-4222-8222-222222222222';
  const root = '/areas/people/records';
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Box = ({ children, title }: React.PropsWithChildren<{ title?: string }>) => React.createElement('section', null, title, children);
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: Box },
    '../auth/SessionProvider': { useSession: () => ({ schoolId: school, user: { id: 'fixture' }, scopeKey: 'fixture', environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (path: string | null) => path?.includes('enrollment-options')
      ? { isError: !permitted, isSuccess: permitted, data: permitted ? { results: [] } : undefined }
      : { isSuccess: true, data: { results: [{ id: learner, name: 'Asha Menon', admission_number: 'A10', class_name: 'Class A', guardians: [] }], next_cursor: 'next' } } },
    '../ui/BackNavigation': { ScreenBack: () => null },
    '../ui/components': { Button, Empty: Box, ListGroup: Box, Loading: Box, Notice: Box, Page: Box, Section: Box,
      Row: ({ title, onPress }: { title: string; onPress?: () => void }) => onPress ? Button({ title, onPress }) : Box({ title }),
      SearchField: ({ onChangeText, submitLabel, onSubmit }: { onChangeText: (text: string) => void; submitLabel: string; onSubmit: () => void }) => {
        enterSearch = onChangeText;
        return Button({ title: submitLabel, onPress: onSubmit });
      } },
    '../ui/DomainControls': { ChoiceMenu: () => null, ControlButton: Button },
    './PeopleAcademicEnrollment': { PeopleAcademicEnrollment: () => React.createElement('div', null, 'Owning enrollment form') },
  };
  const exported: Record<string, React.ComponentType<any>> = {};
  const source = readFileSync(new URL('../src/features/PeopleAcademicRecords.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText,
    { exports: exported, URLSearchParams, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  const draw = (href: string) => act(async () => {
    renderer.render(React.createElement(exported.PeopleAcademicRecords!, { href, onNavigate: (value: string) => navigations.push(value) }));
  });
  const buttons = () => [...dom.window.document.querySelectorAll('button')];
  const button = (title: string) => buttons().find(element => element.textContent === title);
  const click = (title: string) => act(async () => { const target = button(title); assert.ok(target, title); target.click(); });

  try {
    await draw(`${root}?initial=A&cursor=old`);
    assert.equal(buttons().filter(element => /search/i.test(element.textContent ?? '')).length, 1);
    await act(async () => enterSearch('Asha'));
    await click('Search learners');
    assert.equal(navigations.at(-1), `${root}?initial=A&search=Asha`);
    await click('Asha Menon');
    assert.equal(navigations.at(-1), `${root}?student=${learner}`);
    await click('Enroll new learner');
    assert.equal(navigations.at(-1), `${root}?initial=A&create=student`);
    await draw(navigations.at(-1)!);
    assert.match(dom.window.document.body.textContent ?? '', /Owning enrollment form/);
    permitted = false;
    await draw(root);
    assert.equal(button('Enroll new learner')?.disabled, true);
    assert.equal(button('Import enrollment CSV'), undefined);
    assert.equal(button('Promote a class'), undefined);
    assert.ok(button('Asha Menon'));
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(globalThis, previous);
    dom.window.close();
  }
});
