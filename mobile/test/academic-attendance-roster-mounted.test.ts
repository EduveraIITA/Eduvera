import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useState } from 'react';
import ts from 'typescript';
import { academicStatusLabels, type AcademicAttendanceStudent } from '../src/lib/academic-attendance';

const require = createRequire(import.meta.url);
const View = React.forwardRef<HTMLDivElement, React.PropsWithChildren<{ pointerEvents?: string }>>(({ children, pointerEvents }, ref) => React.createElement('div', { ref, style: { pointerEvents: pointerEvents as 'none' | 'auto' | undefined } }, children));
const Text = ({ children }: React.PropsWithChildren) => React.createElement('span', null, children);
const Image = ({ source, onError }: { source: { uri: string }; onError?: () => void }) => React.createElement('img', { src: source.uri, onError });
const Pressable = React.forwardRef<HTMLButtonElement, React.PropsWithChildren<{
  accessibilityLabel?: string; accessibilityState?: { expanded?: boolean }; disabled?: boolean; onPress?: () => void;
}>>(({ children, accessibilityLabel, accessibilityState, disabled, onPress }, ref) =>
  React.createElement('button', { ref, disabled, onClick: onPress, 'aria-label': accessibilityLabel, 'aria-expanded': accessibilityState?.expanded }, children));
const Row = ({ participant, status, remarks, disabled, readOnly, initialNoteOpen, autoFocusNote, avatar, onChange }: {
  participant: { id: string; name: string }; status: string | null; remarks: string; disabled: boolean; readOnly: boolean;
  initialNoteOpen?: boolean; autoFocusNote?: boolean; avatar?: React.ReactNode;
  onChange(value: { status?: string | null; remarks?: string }): void;
}) => {
  const [noteOpen, setNoteOpen] = useState(initialNoteOpen ?? false);
  return React.createElement('div', { 'data-row': participant.id, 'data-note-open': noteOpen, 'data-note-autofocus': autoFocusNote },
  avatar, React.createElement('span', null, `${participant.name}: ${status ?? 'Not recorded'}`),
  React.createElement('button', { disabled: disabled || readOnly, onClick: () => onChange({ status: 'present' }), 'aria-label': `Present ${participant.id}` }, 'Present'),
  React.createElement('button', { disabled: disabled || readOnly, onClick: () => onChange({ status: 'absent' }), 'aria-label': `Absent ${participant.id}` }, 'Absent'),
  React.createElement('button', { disabled: disabled || readOnly, onClick: () => onChange({ status: null }), 'aria-label': `Clear ${participant.id}` }, 'Clear'),
  React.createElement('button', { disabled: disabled || readOnly, onClick: () => setNoteOpen(open => !open), 'aria-label': `Toggle note ${participant.id}` }, 'Note'),
  noteOpen ? React.createElement('input', { disabled: disabled || readOnly, 'aria-label': `Note ${participant.id}`, value: remarks,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange({ remarks: event.target.value }) }) : null);
};

function component(reducedMotion = true) {
  const source = readFileSync(new URL('../src/features/AcademicAttendanceRoster.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View, Text, Image, Pressable, Platform: { OS: 'web' }, AccessibilityInfo: { setAccessibilityFocus() {} },
      findNodeHandle: () => null, StyleSheet: { create: (styles: unknown) => styles } },
    '../lib/academic-attendance': { academicStatusLabels },
    '../lib/workspace-labels': { personInitials: (name: string) => name.slice(0, 1) },
    '../ui/AttendanceParticipantRow': { AttendanceParticipantRow: Row },
    '../ui/Motion': { useDisclosureMotion: () => () => {}, useReducedMotion: () => reducedMotion },
    '../ui/DisclosureBody': { DisclosureBody: ({ open, children }: React.PropsWithChildren<{ open: boolean }>) => open ? children : null },
    '../ui/theme': { useTheme: () => ({ colors: { positive: '#00685f', positiveSoft: '#d9f6f1', danger: '#ba1a1a', dangerSoft: '#ffdad6', warning: '#8a5a00', warningSoft: '#fff0cf', muted: '#686868', ink: '#222', link: '#0037b0' } }) },
  };
  const exports = {} as typeof import('../src/features/AcademicAttendanceRoster');
  runInNewContext(code, { exports, setTimeout, clearTimeout, requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
    require: (name: string) => { assert.ok(name in deps, name); return deps[name]; } });
  return exports.AcademicAttendanceRoster;
}

const learner = (id: string, name: string, status: AcademicAttendanceStudent['status'] = null): AcademicAttendanceStudent =>
  ({ id, name, status, remarks: '', admissionNumber: `ID-${id}`, rollNumber: id });
const options = Object.entries(academicStatusLabels).map(([value, label]) => ({ value: value as AcademicAttendanceStudent['status'] & string, label }));

test('web mark animates an inert measured spacer and fences repeated marks until it finishes', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({ height: 130, width: 200, top: 0, bottom: 130, left: 0, right: 200, x: 0, y: 0, toJSON() {} });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Roster = component(false); const changes: string[] = [];
  function Harness() {
    const [rows, setRows] = useState([learner('1', 'Asha'), learner('2', 'Nia')]);
    return React.createElement(Roster, { rows, options, editable: true, readOnly: false, paged: true,
      onChange: (id, change) => { changes.push(id); setRows(old => old.map(row => row.id === id ? { ...row, ...change } : row)); } });
  }
  try {
    await act(async () => root.render(React.createElement(Harness)));
    const original = dom.window.document.querySelector('button[aria-label="Present 1"]') as HTMLButtonElement;
    await act(async () => { original.click(); original.click(); });
    assert.deepEqual(changes, ['1']);
    const spacer = dom.window.document.querySelector('[data-attendance-exit]') as HTMLElement;
    assert.ok(spacer); assert.equal(spacer.getAttribute('aria-hidden'), 'true');
    assert.equal(spacer.textContent, ''); assert.equal(spacer.querySelector('button'), null);
    assert.equal(spacer.parentElement?.style.pointerEvents, 'none');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 340)); });
    assert.equal(dom.window.document.querySelector('[data-attendance-exit]'), null);
    assert.equal((dom.window.document.querySelector('button[aria-label="Present 2"]') as HTMLElement).closest('[style*="pointer-events"]')?.getAttribute('style'), 'pointer-events: auto;');
    await act(async () => (dom.window.document.querySelector('button[aria-label="Present 2"]') as HTMLButtonElement).click());
    assert.deepEqual(changes, ['1', '2']);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});

test('reduced motion skips the spacer and rejected marks do not leave controls locked', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({ height: 130, width: 200, top: 0, bottom: 130, left: 0, right: 200, x: 0, y: 0, toJSON() {} });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  let calls = 0;
  try {
    const Reduced = component(true);
    await act(async () => root.render(React.createElement(Reduced, { rows: [learner('1', 'Asha')], options,
      editable: true, readOnly: false, paged: false, onChange: () => { calls++; } })));
    await act(async () => (dom.window.document.querySelector('button[aria-label="Present 1"]') as HTMLButtonElement).click());
    assert.equal(dom.window.document.querySelector('[data-attendance-exit]'), null);
    assert.equal((dom.window.document.querySelector('button[aria-label="Present 1"]') as HTMLElement).closest('[style*="pointer-events"]')?.getAttribute('style'), 'pointer-events: auto;');
    const Animated = component(false);
    await act(async () => root.render(React.createElement(Animated, { rows: [learner('1', 'Asha')], options,
      editable: true, readOnly: false, paged: false, onChange: () => { calls++; } })));
    await act(async () => (dom.window.document.querySelector('button[aria-label="Present 1"]') as HTMLButtonElement).click());
    assert.ok(dom.window.document.querySelector('[data-row="1"]'), 'a rejected mark never hides its control');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 340)); });
    await act(async () => (dom.window.document.querySelector('button[aria-label="Present 1"]') as HTMLButtonElement).click());
    assert.equal(calls, 3, 'interaction resumes after an owner rejects the mark');
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});

test('marking, reopening, changing and clearing a learner preserves parent-owned notes and identity', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Roster = component();
  const initial = [learner('1', 'Asha'), learner('2', 'Asha', 'present'), learner('3', 'Ravi')];
  const changes: string[] = [];
  function Harness() {
    const [rows, setRows] = useState(initial);
    return React.createElement(Roster, { rows, options, editable: true, readOnly: false, paged: true, focusedStudentId: '1',
      onChange: (id, change) => { changes.push(id); setRows(old => old.map(row => row.id === id ? { ...row, ...change } : row)); } });
  }
  const button = (part: string) => [...dom.window.document.querySelectorAll('button')].find((node: HTMLButtonElement) => node.getAttribute('aria-label')?.includes(part)) as HTMLButtonElement;
  try {
    await act(async () => root.render(React.createElement(Harness)));
    assert.doesNotMatch(dom.window.document.body.textContent, /Marked on this page|Not recorded ·/);
    await act(async () => { const original = button('Present 1'); original.click(); original.click(); });
    const avatar = button('Asha, Roll 1 · ID-1 · No. 1 on this page, Present, Selected learner');
    assert.ok(avatar); assert.equal(dom.window.document.activeElement, avatar);
    assert.match(avatar.textContent ?? '', /Roll 1/);
    assert.doesNotMatch(avatar.textContent ?? '', /Present/, 'status stays in the accessible label rather than under the avatar');
    assert.ok(button('Asha, Roll 2 · ID-2 · No. 2 on this page, Present'));
    const opened = dom.window.document.querySelector('[data-row="1"]') as HTMLElement;
    assert.ok(opened, 'first marked learner stays open');
    assert.equal(opened.dataset.noteOpen, 'false');
    assert.equal(dom.window.document.querySelector('input[aria-label="Note 1"]'), null, 'the note stays optional');
    await act(async () => button('Toggle note 1').click());
    const note = dom.window.document.querySelector('input[aria-label="Note 1"]') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
      set.call(note, 'Arrived with a note'); note.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    await act(async () => button('Present 3').click());
    assert.equal(dom.window.document.querySelector('[data-row="1"]'), null, 'marking another learner minimizes the earlier one');
    assert.ok(dom.window.document.querySelector('[data-row="3"]'), 'newest marked learner stays open');
    await act(async () => avatar.click());
    await act(async () => button('Toggle note 1').click());
    assert.equal((dom.window.document.querySelector('input[aria-label="Note 1"]') as HTMLInputElement).value, 'Arrived with a note');
    await act(async () => button('Absent 1').click());
    assert.ok(dom.window.document.querySelector('[data-row="1"]'), 'changing a reopened mark stays open');
    const absent = button('Asha, Roll 1 · ID-1 · No. 1 on this page, Absent, Selected learner');
    assert.ok(absent); assert.equal(absent.getAttribute('aria-expanded'), 'true');
    await act(async () => absent.click());
    assert.equal(dom.window.document.querySelector('[data-row="1"]'), null, 'tapping the open avatar closes its card');
    assert.equal(absent.getAttribute('aria-expanded'), 'false');
    await act(async () => absent.click());
    await act(async () => button('Toggle note 1').click());
    assert.equal((dom.window.document.querySelector('input[aria-label="Note 1"]') as HTMLInputElement).value, 'Arrived with a note');
    await act(async () => button('Clear 1').click());
    assert.ok(dom.window.document.querySelector('[data-row="1"]'), 'cleared learner returns to unmarked rows');
    assert.ok(!changes.includes('2'), 'duplicate names never redirect the update');
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});

test('a paged, read-only roster exposes only supplied learners and cannot edit them', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Roster = component(); let changes = 0;
  try {
    await act(async () => root.render(React.createElement(Roster, { rows: [learner('8', 'Nia', 'late')], options,
      editable: false, readOnly: true, paged: true, onChange: () => { changes++; } })));
    const avatar = dom.window.document.querySelector('button[aria-label*="Nia"]') as HTMLButtonElement;
    assert.match(avatar.getAttribute('aria-label') ?? '', /Late/); await act(async () => avatar.click());
    assert.equal((dom.window.document.querySelector('button[aria-label="Present 8"]') as HTMLButtonElement).disabled, true);
    assert.equal(changes, 0);
    assert.equal(dom.window.document.querySelector('[data-row="1"]'), null);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});

test('marking the last filtered learner announces why their row disappeared', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Roster = component();
  function Filtered() {
    const [rows, setRows] = useState([learner('1', 'Asha')]);
    return React.createElement(Roster, { rows: rows.filter(row => row.status === null), options, editable: true, readOnly: false, paged: false,
      onChange: (id, change) => setRows(old => old.map(row => row.id === id ? { ...row, ...change } : row)) });
  }
  try {
    await act(async () => root.render(React.createElement(Filtered)));
    await act(async () => (dom.window.document.querySelector('button[aria-label="Present 1"]') as HTMLButtonElement).click());
    assert.equal(dom.window.document.querySelector('[data-row="1"]'), null);
    assert.match(dom.window.document.body.textContent, /Asha is not shown in the current list/);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});


test('synthetic portraits render for marked and unmarked learners with initials after image failure', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const Roster = component();
  try {
    await act(async () => root.render(React.createElement(Roster, { rows: [learner('1', 'Asha', 'present'), learner('2', 'Nia')], options, editable: true, readOnly: false, paged: false, syntheticPortraits: { '1': '/test-fixtures/attendance-50/01.jpg', '2': '/test-fixtures/attendance-50/02.jpg' }, onChange: () => {} })));
    const images = [...dom.window.document.querySelectorAll('img')] as HTMLImageElement[];
    assert.equal(images.length, 2);
    assert.equal(images[0]!.getAttribute('src'), '/test-fixtures/attendance-50/01.jpg');
    await act(async () => images[0]!.dispatchEvent(new dom.window.Event('error')));
    assert.equal(dom.window.document.querySelectorAll('img').length, 1);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
