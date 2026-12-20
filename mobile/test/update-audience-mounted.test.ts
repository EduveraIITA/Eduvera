import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as audiences from '../src/lib/update-audiences';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Pressable = ({ children, accessibilityLabel, 'aria-checked': checked, disabled, onPress }: React.PropsWithChildren<{ accessibilityLabel?: string; 'aria-checked'?: boolean; disabled?: boolean; onPress?: () => void }>) => React.createElement('button', { role: 'checkbox', 'aria-label': accessibilityLabel, 'aria-checked': checked, disabled, onClick: onPress }, children);
const Search = ({ label, value, onChangeText }: { label: string; value: string; onChangeText(value: string): void }) => React.createElement('input', { 'aria-label': label, value, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChangeText(event.target.value) });
const Segments = ({ value, options, selectedBackground, selectedTextColor, onChange }: { value: string; options: Array<{ value: string; label: string }>; selectedBackground?: string; selectedTextColor?: string; onChange(value: string): void }) => React.createElement('div', null, options.map(option => React.createElement('button', { key: option.value, 'aria-label': option.label, 'aria-pressed': option.value === value, style: option.value === value ? { backgroundColor: selectedBackground, color: selectedTextColor } : {}, onClick: () => onChange(option.value) }, option.label)));

function mountedForm() {
  const source = readFileSync(new URL('../src/features/UpdatesScreen.tsx', import.meta.url), 'utf8');
  let code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const start = code.indexOf('function useNoticeCommand('), end = code.indexOf('function NoticeCommandStatus(', start);
  assert.ok(start > 0 && end > start);
  code = code.slice(0, start) + 'function useNoticeCommand() { return { blocked: false, busy: false, pending: null }; }\n' + code.slice(end) + '\nexports.testComposer = UpdateComposerForm;';
  const empty = new Proxy({}, { get: () => () => undefined });
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Platform: { OS: 'web' }, Pressable, Text: Box, View: Box },
    '../ui/BackNavigation': { ScreenBack: Box, useCampusNavigation: () => ({ complete: () => {} }), useScreenExitGuard: () => {} },
    '../ui/components': { Page: Box, Section: Box, ListGroup: Box, SearchField: Search, Field: Box, Button: Box, Notice: Box, Empty: Box },
    '../ui/DomainControls': { ChoiceMenu: Box, SegmentedControl: Segments }, './DomainScreenSupport': { DomainText: Box },
    '../ui/theme': { useTheme: () => ({ colors: { ink: '#222', muted: '#555', border: '#aaa', action: '#06c', onAction: '#fff', positiveSoft: '#d9f6f1', positive: '#006a5f', warningSoft: '#fff0cf', warning: '#8a5a00', dangerSoft: '#ffdad6', danger: '#ba1a1a' } }) },
    '../lib/update-audiences': audiences,
  };
  const exports = {} as { testComposer: React.ComponentType<any> };
  runInNewContext(code, { exports, URLSearchParams, require: (name: string) => deps[name] ?? empty });
  return exports.testComposer;
}

test('audience search preserves focus and selection while priority uses semantic colors', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost:8082' });
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Form = mountedForm();
  const initial = { title: '', body: '', response_mode: 'information', priority: 'normal', response_options: [], due_at: null, audiences: [{ kind: 'class_guardians', class_section_id: 'a' }], revision: 1 };
  try {
    await act(async () => root.render(React.createElement(Form, { href: '/areas/messages/updates/new', onNavigate: () => {}, context: {}, schoolId: 'synthetic', references: { audience_kinds: ['class_guardians', 'offering_learners', 'school_offering_learners'], classes: [{ id: 'a', name: 'A class' }, { id: 'b', name: 'Syn class' }], offerings: [{ id: 'course-1', name: 'Electrical engineering' }, { id: 'course-2', name: 'Mechanical engineering' }] }, initial })));
    const input = dom.window.document.querySelector('input[aria-label="Find a class"]') as HTMLInputElement;
    assert.ok(input); input.focus();
    for (const value of ['S', 'Sy', 'Syn']) {
      await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
      assert.equal(dom.window.document.querySelector('input[aria-label="Find a class"]'), input);
      assert.equal(dom.window.document.activeElement, input);
    }
    const selected = dom.window.document.querySelector('button[aria-label="A class guardians"]');
    assert.equal(selected?.getAttribute('aria-checked'), 'true');
    assert.match(dom.window.document.body.textContent ?? '', /Selected outside this view/);
    const course = dom.window.document.querySelector('input[aria-label="Find a course"]') as HTMLInputElement;
    assert.ok(course);
    const firstCourse = dom.window.document.querySelector('button[aria-label="Electrical engineering learners"]') as HTMLButtonElement;
    assert.equal(firstCourse.getAttribute('aria-checked'), 'false');
    await act(async () => firstCourse.click());
    const secondCourse = dom.window.document.querySelector('button[aria-label="Mechanical engineering learners"]') as HTMLButtonElement;
    await act(async () => secondCourse.click());
    assert.equal(firstCourse.getAttribute('aria-checked'), 'true');
    assert.equal(secondCourse.getAttribute('aria-checked'), 'true');
    const allCourses = dom.window.document.querySelector('button[aria-label="All course learners"]') as HTMLButtonElement;
    assert.ok(allCourses);
    const normal = dom.window.document.querySelector('button[aria-label="Normal"]') as HTMLButtonElement;
    const high = dom.window.document.querySelector('button[aria-label="High"]') as HTMLButtonElement;
    const urgent = dom.window.document.querySelector('button[aria-label="Urgent"]') as HTMLButtonElement;
    assert.equal(normal.getAttribute('aria-pressed'), 'true'); assert.equal(normal.style.backgroundColor, 'rgb(217, 246, 241)');
    await act(async () => high.click());
    assert.equal(high.getAttribute('aria-pressed'), 'true'); assert.equal(high.style.backgroundColor, 'rgb(255, 240, 207)');
    await act(async () => urgent.click());
    assert.equal(urgent.getAttribute('aria-pressed'), 'true'); assert.equal(urgent.style.backgroundColor, 'rgb(255, 218, 214)');
    assert.equal(dom.window.document.querySelector('button[aria-label="A class guardians"]')?.getAttribute('aria-checked'), 'true');
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});
