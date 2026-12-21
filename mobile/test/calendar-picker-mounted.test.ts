import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as calendar from '../src/lib/native-calendar';
import * as routes from '../src/lib/calendar-route';
import { workspaceDateLabel } from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ children, title, accessibilityLabel, onPress }: React.PropsWithChildren<{ title?: string; accessibilityLabel?: string; onPress?: () => void }>) => React.createElement('button', { 'aria-label': accessibilityLabel ?? title, onClick: onPress }, title, children);

function mountedCalendar(getPreferences: () => { locale: string; weekStart: number | null }) {
  const source = readFileSync(new URL('../src/features/CalendarScreen.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const grid = {} as typeof import('../src/ui/CalendarMonthGrid');
  const gridSource = readFileSync(new URL('../src/ui/CalendarMonthGrid.tsx', import.meta.url), 'utf8');
  const gridCompiled = ts.transpileModule(gridSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const gridDeps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Pressable: Button, ScrollView: Box, Text: Box, View: Box, StyleSheet: { create: (x: unknown) => x } },
    '../lib/native-calendar': calendar, './theme': { useTheme: () => ({ colors: {} }) },
  };
  runInNewContext(gridCompiled, { exports: grid, Date, Intl, require: (name: string) => { assert.ok(name in gridDeps, name); return gridDeps[name]; } });
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Platform: { OS: 'web' }, Pressable: Button, ScrollView: Box, Text: Box, View: Box, StyleSheet: { create: (x: unknown) => x, hairlineWidth: 1 } },
    '../ui/Motion': { MotionModal: Box }, '@react-native-community/datetimepicker': {},
    'react-native-safe-area-context': { SafeAreaProvider: Box, SafeAreaView: Box }, 'expo-router': { useIsFocused: () => true },
    '../auth/SessionProvider': { useSession: () => ({ environment: { mode: 'simulation', virtual_clock: { now: '2026-12-14T12:00:00Z' } } }) },
    '../lib/api':{}, '../lib/query': { useApi: () => ({ isSuccess: false }) }, '../lib/calendar-date-policy': { calendarDateRoot: () => '/dates' },
    '../lib/calendar-attention': { nativeCalendarAttention: () => ({}) }, '../lib/use-calendar-attention': { useCalendarAttention: () => ({}) },
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: getPreferences },
    '../lib/native-calendar': calendar, '../lib/calendar-route': { ...routes, nativeCalendarExactContextHref: (_manifest: unknown, _selected: unknown, href: string) => href },
    '../lib/workspace-labels': { workspaceDateLabel, workspaceClockLabel: () => '' },
    '../lib/schedule-access': { nativeCalendarSourceScope: () => ({ schoolId: 'fixture', timeZone: 'UTC' }), nativeCalendarTimetableDestination: () => null, nativeScheduleDestination: () => '' },
    '../lib/api-policy': { isInternalHref: () => true },
    '../ui/CalendarMonthGrid': { CalendarMonthGrid: (props: React.ComponentProps<typeof grid.CalendarMonthGrid>) => React.createElement('div', { 'data-calendar-grid': true }, React.createElement(grid.CalendarMonthGrid, props)) },
    '../ui/DomainControls': { ChoiceMenu: Box, ControlButton: Button, Facts: Box, InfoDisclosure: Box, SegmentedControl: Box },
    '../ui/components': { Page: Box, Empty: Box, LinkButton: Button, Loading: Box, Notice: Box, SearchField: Box, usePageScroll: () => () => {} },
    '../ui/Icon': { Icon: () => null }, '../ui/theme': { useTheme: () => ({ colors: { ink: '#222', muted: '#555', border: '#aaa', surface: '#fff', positive: '#070', link: '#06c', warning: '#a60', danger: '#a00' }, dark: false }) },
    './calendar/useNativeCampusCalendarSources': { useNativeCampusCalendarSources: () => ({ entries: [], sources: [], campusDays: [], daysLoaded: true, refresh: () => {} }) },
    './PublishedScheduleGrid': { PublishedScheduleGrid: Box, clockMinute: () => 0 },
    './CalendarDateEditor': { CalendarDateEditor: Box },
  };
  const exports = {} as typeof import('../src/features/CalendarScreen');
  runInNewContext(compiled, { exports, URLSearchParams, Date, Intl, require: (name: string) => { assert.ok(name in deps, name); return deps[name]; } });
  return exports.CalendarScreen;
}

test('calendar month picker opens beside navigation, dismisses and selects a date', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost:8082' });
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  let locale = 'en-US';
  let weekStart: number | null = null;
  const Screen = mountedCalendar(() => ({ locale, weekStart })), href = '/areas/calendar?date=2026-12-14', destinations: string[] = [];
  try {
    const selected = { kind: 'assigned', surface: { key: 'assigned', href: '/areas/calendar' } };
    const render = () => act(async () => root.render(React.createElement(Screen, { href, manifest: {} as never, selected: selected as never, options: [selected] as never, onNavigate: value => destinations.push(value), onRefreshAccess: () => {} })));
    await render();
    const calendar = () => dom.window.document.querySelector('[data-calendar-grid]')!;
    assert.match(calendar().textContent, /^SunMonTueWedThuFriSat/);
    assert.match(calendar().querySelector('button')!.getAttribute('aria-label'), /^Sunday, November 29, 2026/);
    locale = 'en-GB';
    await render();
    assert.match(calendar().textContent, /^MonTueWedThuFriSatSun/);
    assert.match(calendar().querySelector('button')!.getAttribute('aria-label'), /^Monday, 30 November 2026/);
    weekStart = 0;
    await render();
    assert.match(calendar().textContent, /^SunMonTueWedThuFriSat/);
    assert.match(calendar().querySelector('button')!.getAttribute('aria-label'), /^Sunday, 29 November 2026/);
    const chosenDay = calendar().querySelector('button[aria-label^="Monday, 14 December 2026"]') as HTMLButtonElement;
    await act(async () => chosenDay.click());
    assert.equal(new URL(destinations.pop()!, 'http://localhost:8082').searchParams.get('date'), '2026-12-14');
    const month = dom.window.document.querySelector('button[aria-label="Choose date, December 2026"]') as HTMLButtonElement;
    assert.ok(month);
    await act(async () => month.click());
    const input = dom.window.document.querySelector('input[aria-label="Select calendar date"]') as HTMLInputElement;
    const grid = dom.window.document.querySelector('[data-calendar-grid]')!;
    assert.ok(input);
    assert.ok(input.compareDocumentPosition(grid) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(input.value, '2026-12-14');
    await act(async () => (dom.window.document.querySelector('button[aria-label="Done"]') as HTMLButtonElement).click());
    assert.equal(dom.window.document.querySelector('input[aria-label="Select calendar date"]'), null);
    assert.deepEqual(destinations, []);
    await act(async () => month.click());
    const reopened = dom.window.document.querySelector('input[aria-label="Select calendar date"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(reopened, '2026-12-20');
      reopened.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      reopened.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(new URL(destinations[0]!, 'http://localhost:8082').searchParams.get('date'), '2026-12-20');
    assert.equal(dom.window.document.querySelector('input[aria-label="Select calendar date"]'), null);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
});
