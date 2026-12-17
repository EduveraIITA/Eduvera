import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as scheduleAccess from '../src/lib/schedule-access';
import * as timetableCampus from '../src/lib/timetable-class-campus';

const require = createRequire(import.meta.url);
const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
const Button = ({ title, onPress }: { title: string; onPress?: () => void }) => React.createElement('button', { onClick: onPress }, title);

function schedulePane(component: 'Agenda' | 'RelationshipAgenda', read: (path: string) => unknown, campusId: string | null = null) {
  const source = readFileSync(new URL('../src/features/ScheduleScreen.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText + `\nexports.Pane = ${component};`;
  const empty = new Proxy({}, { get: () => () => null });
  const components = {
    Page: Box, Section: Box, Button, Loading: Box, LinkButton: Button,
    Row: ({ title, detail, status, variant, separator }: { title: string; detail?: string; status?: string; variant?: string; separator?: boolean }) => React.createElement('div', { 'data-row': title, 'data-variant': variant, 'data-separator': separator }, detail, status ? React.createElement('span', { 'data-status': true }, status) : null),
    ListGroup: ({ children, inset }: React.PropsWithChildren<{ inset?: boolean }>) => React.createElement('div', { 'data-list-group': inset }, children),
    Empty: ({ title }: { title: string }) => React.createElement('p', null, title),
    Notice: ({ message }: { message: string }) => React.createElement('p', null, message),
  };
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box, Text: Box },
    '../lib/schedule-access': scheduleAccess, '../lib/timetable-class-campus': timetableCampus, '../lib/workspace-labels': { workspaceDateLabel: (date: string) => date },
    '../lib/query': { useApi: (path: string) => ({ data: read(path), isError: false, isPending: false }) },
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: null, weekStart: null }) },
    '../auth/SessionProvider': { useSession: () => ({ environment: { mode: 'live' } }) },
    '../ui/WorkspaceCampusContext': { useWorkspaceCampusView: () => ({ campusId, followsShared: false }) },
    '../ui/components': components, '../ui/BackNavigation': { ScreenBack: ({ fallbackHref }: { fallbackHref: string }) => React.createElement('span', { 'data-back': fallbackHref }) },
    '../ui/DomainControls': { Facts: Box, ControlButton: Button, InfoDisclosure: Box, SegmentedControl: Box },
    '../ui/CampusFilter': { CampusFilter: () => null }, '../ui/theme': { useTheme: () => ({ colors: { muted: '#888' } }) },
    './ScheduleControls': { ScheduleChoices: () => null, ScheduleDateNavigation: () => null },
  };
  const exports = {} as { Pane: React.ComponentType<any> };
  runInNewContext(code, { exports, URL, URLSearchParams, Date, Intl, require: (name: string) => deps[name] ?? empty });
  return exports.Pane;
}

test('timetable sends academic attendance to the dated queue and activities to their exact occurrence', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const register = { key: 'registers', href: '/areas/attendance/registers', label: 'Registers', scopes: [], capabilities: [] };
  const manifest = { areas: [{ key: 'attendance', surfaces: [register] }], context: { institution_id: 'school' } };
  const occurrence = { id: 'occurrence-a', title: 'Workshop', source: 'academic', local_date: '2026-12-14', starts_at: '2026-12-14T09:00:00Z', ends_at: '2026-12-14T10:00:00Z', timezone: 'UTC', attendance_mode: 'roll_call', can_open_register: true, participants: [] };
  const navigated: string[] = [];
  const render = async (value: typeof occurrence, access = manifest) => {
    const Agenda = schedulePane('Agenda', path => path.includes('/occurrences?') ? { items: [value], total_pages: 1, campuses: [] } : { results: [] });
    await act(async () => root.render(React.createElement(Agenda, { href: '/areas/timetable/schedule?date=2026-12-14&occurrence_id=occurrence-a', onNavigate: (url: string) => navigated.push(url), schoolId: 'school', selected: { kind: 'assigned', surface: { label: 'My schedule' } }, options: [], zone: 'UTC', manifest: access })));
  };
  try {
    await render(occurrence);
    let button = [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === 'Open registers for this date');
    assert.ok(button); await act(async () => button!.click());
    assert.equal(navigated.pop(), '/areas/attendance/registers?date=2026-12-14');
    await render({ ...occurrence, source: 'activity' });
    button = [...dom.window.document.querySelectorAll('button')].find(item => item.textContent === 'Open participant register');
    assert.ok(button); await act(async () => button!.click());
    assert.equal(navigated.pop(), '/areas/attendance/registers?date=2026-12-14&occurrence_id=occurrence-a');
    await render(occurrence, { ...manifest, areas: [] });
    assert.equal([...dom.window.document.querySelectorAll('button')].some(item => /Open (registers|participant register)/.test(item.textContent ?? '')), false);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});

test('guardian period groups its exact time, room and teacher without changing relationship or return links', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client'), root = createRoot(dom.window.document.getElementById('root'));
  const parent = '/areas/timetable/schedule?scope=dependent&student_id=learner&date=2026-12-14&view=week&campus_id=north';
  const requests: string[] = [], destinations: string[] = [];
  const period = {
    id: 'period-a', weekday: 1, period_number: 1, display_title: 'Workshop', starts_at: '09:05:00', ends_at: '10:10:00',
    campus_id: 'north', campus_name: 'North Campus', room: 'Room 2', teacher: { name: 'Asha Rao' } as { name: string } | null, notice: 'Bring a workbook.', materials: ['Lab worksheet'],
  };
  const calendar = { key: 'calendar:dependent:learner', href: '/areas/calendar?scope=dependent&student_id=learner' };
  const manifest = { areas: [{ key: 'calendar', surfaces: [calendar] }] };
  let timetable = { student: { id: 'learner' }, selected_date: '2026-12-14', class_name: 'Sample class', days: [{ weekday: 1, weekday_label: 'Monday', periods: [period] }] };
  const Agenda = schedulePane('RelationshipAgenda', path => { requests.push(path); return path.includes('/parent/timetable/') ? timetable : { results: [] }; }, 'north');
  const render = () => act(async () => root.render(React.createElement(Agenda, {
    href: `${parent}&period_id=period-a`, onNavigate: (url: string) => destinations.push(url), schoolId: 'school', zone: 'Asia/Kolkata',
    selected: { kind: 'dependent', studentId: 'learner', relationshipLabel: 'Test learner' }, options: [], manifest,
  })));
  const entries = () => Array.from(dom.window.document.querySelectorAll('[data-list-group="true"] > [data-row]')) as HTMLElement[];
  try {
    await render();
    assert.ok(requests.includes('/api/v1/screens/parent/timetable/week/?date=2026-12-14&student_id=learner'));
    assert.equal(dom.window.document.querySelector('[data-back]')?.getAttribute('data-back'), parent);
    assert.deepEqual(entries().map(row => [row.dataset.row, row.dataset.variant, row.textContent]), [
      ['When', 'plain', '09:05 – 10:10 · Asia/KolkataPublished'], ['Room', 'plain', 'North Campus · Room 2'], ['Teacher', 'plain', 'Asha Rao'],
    ]);
    assert.ok(entries().slice(1).every(row => row.dataset.separator === 'true'));
    assert.match(dom.window.document.body.textContent ?? '', /Bring a workbook/);
    assert.ok(dom.window.document.querySelector('[data-row="Lab worksheet"]'));
    const calendarLink = Array.from(dom.window.document.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).find(button => button.textContent === 'Calendar');
    assert.ok(calendarLink);
    await act(async () => calendarLink.click());
    assert.deepEqual(destinations, ['/areas/calendar?scope=dependent&student_id=learner&date=2026-12-14&view=week']);

    const cancelled = { ...period, campus_id: 'elsewhere', campus_name: '', room: '', teacher: null, cancelled: true };
    timetable = { ...timetable, days: [{ ...timetable.days[0]!, periods: [cancelled] }] };
    await render();
    assert.deepEqual(entries().map(row => row.dataset.row), ['When', 'Room']);
    assert.equal(entries()[0]?.querySelector('[data-status]')?.textContent, 'Cancelled');
    assert.equal(entries()[1]?.textContent, 'Not assigned');
    assert.match(dom.window.document.body.textContent ?? '', /outside the selected campus filter/);

    timetable = { ...timetable, student: { id: 'unrelated' } };
    await render();
    assert.equal(entries().length, 0);
    assert.match(dom.window.document.body.textContent ?? '', /This learner's published schedule could not load/);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
