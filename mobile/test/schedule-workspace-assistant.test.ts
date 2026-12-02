import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { relationshipTimetable, teachingTimetable, timetable } from '../../backend/src/workspace/workspace-ui-features/timetable';
import { calendarBrowse } from '../../backend/src/workspace/workspace-ui-features/calendar';
import type { WorkspaceManifest } from '../../packages/contracts/src/workspace';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import * as navigation from '../../packages/contracts/src/workspace-ui-navigation';
import * as calendar from '../src/lib/native-calendar';
import * as calendarRoute from '../src/lib/calendar-route';
import * as academicPolicy from '../src/lib/academic-schedule-policy';
import * as scheduleAccess from '../src/lib/schedule-access';
import * as controls from '../src/lib/workspace-ui-controls';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const timetableHref = '/areas/timetable/schedule', attendanceHref = '/areas/attendance/registers';
const zone = 'Asia/Kolkata', before = '2026-11-30', after = '2026-12-02', schoolId = randomUUID(), learnerId = randomUUID();
const roleScope = 'live:fixture-session';

function load<T>(file: string, mocks: Record<string, unknown>): T {
  const source = readFileSync(new URL(`../src/features/${file}.tsx`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } }).outputText;
  const exports = {};
  runInNewContext(code, { exports, URLSearchParams, require(name: string) { assert.ok(name in mocks, `Unexpected ${file} import: ${name}`); return mocks[name]; } });
  return exports as T;
}

test('mounted Calendar preserves learner scope and keeps failed month data distinct from a selected date', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const base = `/areas/calendar?scope=dependent&student_id=${learnerId}`, feature = 'calendar.calendar.0123456789abcdef';
  const definition = calendarBrowse(feature, base, 'Learner calendar', 'dependent');
  const catalog: WorkspaceUiCatalog = { revision: 'fixture-calendar', features: [{ ...definition,
    authorization: { source: 'workspace_surface', capability_keys: ['timetable.view'], scope_kinds: ['dependent'] } }] };
  const manifest = { context: { institution_id: schoolId, time_zone: zone }, ui_features: catalog,
    areas: [{ key: 'calendar', surfaces: [{ key: `calendar:dependent:${learnerId}`, href: base,
      label: 'Learner calendar', scopes: [{ kind: 'dependent', id: learnerId }], capabilities: ['timetable.view'] }] }] } as unknown as WorkspaceManifest;
  const selected = scheduleAccess.resolveNativeScheduleAccess(manifest, base)!;
  const windowReads: string[] = [];
  let route = attendanceHref, routeKey = randomUUID(), state: 'loading' | 'ready' | 'error' = 'loading';
  const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope: roleScope, href: route, key: routeKey }),
    revision: randomUUID, sameHref: (left, right) => left === right });
  function useWorkspaceUiSurface(surface?: WorkspaceUiSurface) {
    const mounted = useRef<WorkspaceUiSurface | undefined>(undefined);
    useLayoutEffect(() => { mounted.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => mounted.current), []);
  }
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const { CalendarScreen } = load<typeof import('../src/features/CalendarScreen')>('CalendarScreen', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: box, Text: box, ScrollView: box, Pressable: box, Platform: { OS: 'web' }, StyleSheet: { create: (styles: unknown) => styles } },
    'react-native-safe-area-context': { SafeAreaView: box, SafeAreaProvider: box },
    '@react-native-community/datetimepicker': box, 'expo-router': { useIsFocused: () => true },
    '../../../packages/contracts/src/workspace-ui-navigation': navigation, '../auth/SessionProvider': { useSession: () => ({ environment: { mode: 'live' } }) },
    '../lib/query': { useApi: () => ({ isSuccess: false }) }, '../lib/calendar-date-policy': { calendarDateRoot: () => '/fixture/dates' },
    '../lib/calendar-attention': { nativeCalendarAttention: () => ({ resolution: 'none' }) },
    '../lib/calendar-route': calendarRoute, '../lib/use-calendar-attention': { useCalendarAttention: (proof: unknown) => { assert.equal(proof, undefined); return {}; } },
    '../lib/native-calendar': calendar, '../lib/schedule-access': scheduleAccess, '../lib/workspace-ui-controls': controls,
    '../lib/api-policy': { isInternalHref: () => true }, '../ui/CalendarMonthGrid': { CalendarMonthGrid: box },
    '../ui/DomainControls': { ChoiceMenu: box, ControlButton: box, Facts: box, InfoDisclosure: box },
    '../ui/components': { Empty: box, Loading: box, Notice: box, Page: box, SearchField: box, usePageScroll: () => () => {} },
    '../ui/Icon': { Icon: box }, '../ui/theme': { useTheme: () => ({ colors: {}, dark: false }) },
    '../ui/Motion': { MotionModal: box }, '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface }, './CalendarDateEditor': { CalendarDateEditor: box },
    './calendar/useNativeCampusCalendarSources': { useNativeCampusCalendarSources: (scope: { schoolId: string; studentId: string }, from: string, until: string) => {
      assert.equal(scope.schoolId, schoolId); assert.equal(scope.studentId, learnerId); windowReads.push(`${from}/${until}`);
      return { entries: [], sources: [{ key: 'dates', state, label: 'Campus dates' },
        { key: 'services', state: 'error', label: 'Service changes' }], campusDays: [], denied: false, refreshing: false };
    } },
  });
  const render = () => act(async () => root.render(route === attendanceHref ? React.createElement('div')
    : React.createElement(CalendarScreen, { href: route, onNavigate: () => assert.fail('Assistant navigation needs the declared ticket'),
      manifest, selected, options: [selected], onRefreshAccess: () => {} })));
  runtime.registerNavigator((href, _signal, commit) => {
    commit(); route = href; routeKey = randomUUID(); state = 'loading';
  }, (id, href) => navigation.workspaceUiOpenMatchesHref(id, href, catalog), () => catalog);
  try {
    await render();
    const lease = runtime.capture()!;
    const opening = runtime.execute({ kind: 'open', feature, id: randomUUID(), href: `${base}&date=${before}` }, lease);
    await render(); runtime.sync();
    assert.equal(runtime.ready(feature), false);
    state = 'ready'; await render(); runtime.sync();
    const opened = await opening;
    assert.equal(opened.status, 'applied');
    assert.match(opened.observation?.summary ?? '', /Some sources are still loading or unavailable/);
    assert.equal(opened.observation?.controls.find(control => control.id === 'date')?.value, before);
    const movement = runtime.execute({ kind: 'act', feature, id: randomUUID(), observationRevision: opened.observation!.revision,
      controlId: 'next-month' }, lease);
    state = 'error'; await render(); runtime.sync();
    const blocked = await movement;
    assert.equal(route, `${base}&date=2026-12-30`);
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.observation?.controls[0]?.value, '2026-12-30');
    assert.equal(blocked.observation?.controls[0]?.enabled, false);
    assert.ok(windowReads.includes('2026-11-01/2026-11-30'));
    assert.ok(windowReads.includes('2026-12-01/2026-12-31'));
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, previous);
    dom.window.close();
  }
});

for (const variant of ['assigned', 'dependent', 'self', 'academic'] as const) {
  test(`mounted ${variant} schedule waits for its exact ready date owner after navigation`, async () => {
    const dom = new JSDOM('<div id="root"></div>');
    const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
    const root = createRoot(dom.window.document.getElementById('root')!);
    const family = variant === 'dependent' || variant === 'self';
    const base = family ? `${timetableHref}?scope=${variant}&student_id=${learnerId}` : variant === 'academic' ? `${timetableHref}?source=academic` : timetableHref;
    const definition = family ? relationshipTimetable('timetable.schedule.0123456789abcdef', base, 'Learner timetable', variant)
      : variant === 'academic' ? teachingTimetable : timetable;
    const feature = definition.feature_id;
    const catalog: WorkspaceUiCatalog = { revision: 'fixture', features: [{ ...definition,
      authorization: { source: 'workspace_surface', capability_keys: ['timetable.view'], scope_kinds: [] } }] };
    const personScope = family ? [{ kind: variant, id: learnerId, label: 'Learner' }] : [];
    const workspace = { context: { time_zone: zone }, ui_features: catalog,
      areas: [{ key: 'timetable', surfaces: [{ key: family ? `schedule:${variant}:${learnerId}` : 'schedule', label: 'Timetable',
        href: family ? base : timetableHref, capabilities: ['timetable.view'], scopes: personScope }] }] };
    let route = attendanceHref, routeKey = 'source', reading: 'ready' | 'loading' | 'wrong-date' = 'ready', locked = false;
    const reads: string[] = [], requested: string[] = [];
    const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope: roleScope, href: route, key: routeKey }),
      revision: randomUUID, sameHref: (left, right) => left === right });
    function useWorkspaceUiSurface(surface?: WorkspaceUiSurface) {
      const mounted = useRef<WorkspaceUiSurface | undefined>(undefined);
      useLayoutEffect(() => { mounted.current = surface; runtime.refreshSurface(); });
      useLayoutEffect(() => runtime.registerSurface(() => mounted.current), []);
    }
    function useApi(path?: string | null) {
      if (path === '/api/v1/workspace') return { data: workspace, refetch() {} };
      assert.ok(path);
      const url = new URL(path, 'https://fixture.test'), date = url.searchParams.get('date');
      if (url.pathname === '/api/v1/calendar/days/' || url.pathname.endsWith('/summary')) {
        return { isError: true, error: new Error('Unrelated auxiliary query unavailable'), refetch() {} };
      }
      reads.push(path);
      const isFetching = reading === 'loading';
      const localDate = reading === 'wrong-date' ? before : date;
      if (family) return { isFetching, data: { student: { id: learnerId }, class_name: 'Test class', selected_date: localDate, days: [] }, refetch() {} };
      if (variant === 'academic') return { isFetching, data: { date: localDate, context: { today: before, local_time: '10:15', timezone: zone }, periods: [] }, refetch() {} };
      assert.equal(url.searchParams.get('from'), url.searchParams.get('until'));
      return { isFetching, data: { items: [], page: 1, total: 0, total_pages: 1, timezone: zone }, refetch() {} };
    }
    const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
    const actor = { id: randomUUID() };
    const mocks: Record<string, unknown> = {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: box, Text: box, Pressable: box, Platform: { OS: 'web' } },
      '@react-native-community/datetimepicker': box, 'expo-router': { useIsFocused: () => true }, '@tanstack/react-query': { useQueryClient: () => ({}) },
      '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: () => workspace, assertWorkspaceManifestContext() {} },
      '../../../packages/contracts/src/workspace-ui-navigation': navigation,
      '../auth/SessionProvider': { useSession: () => ({ schoolId, scopeKey: roleScope, user: actor, environment: { mode: 'live' } }) },
      '../lib/query': { useApi }, '../lib/schedule-access': scheduleAccess, '../lib/academic-schedule-policy': academicPolicy, '../lib/native-calendar': calendar,
      '../lib/native-pending-action': { useNativePendingAction: () => ({ locked, busy: locked }) },
      '../lib/api': { getApiOrigin: () => 'https://fixture.test', apiFetch: () => assert.fail('Date selection cannot dispatch a domain mutation') },
      '../lib/use-operation-context': { useOperationContext: () => () => {} },
      '../ui/BackNavigation': { ScreenBack: box, useCampusNavigation: () => ({ onNavigate: () => {} }), useScreenExitGuard() {} },
      '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface }, '../lib/workspace-ui-controls': controls,
      '../ui/components': { Button: box, Empty: box, Field: box, Loading: box, Notice: box, Page: box, Row: box, Section: box },
      '../ui/DomainControls': { ChoiceMenu: box, ControlButton: box, Facts: box, SegmentedControl: box }, '../ui/TemporalField': { TemporalField: box },
      '../ui/theme': { useTheme: () => ({ colors: {}, dark: false }) }, '../ui/Icon': { Icon: box, iconForDestination: () => '' },
      './CalendarScreen': { CalendarScreen: box }, './SchedulePlanning': { SchedulePlanning: box },
    };
    mocks['./AcademicScheduleScreen'] = load<typeof import('../src/features/AcademicScheduleScreen')>('AcademicScheduleScreen', mocks);
    const { ScheduleScreen } = load<typeof import('../src/features/ScheduleScreen')>('ScheduleScreen', mocks);
    const render = () => act(async () => root.render(route === attendanceHref ? React.createElement('div')
      : React.createElement(ScheduleScreen, { href: route, onNavigate: () => assert.fail('Assistant navigation needs the guard ticket') })));
    runtime.registerNavigator((href, _signal, commit) => {
      commit(); requested.push(href); route = href; routeKey = randomUUID(); reading = 'loading';
    }, (id, href) => navigation.workspaceUiOpenMatchesHref(id, href, catalog), () => catalog);
    const chooseHref = (date: string) => `${base}${base.includes('?') ? '&' : '?'}date=${date}`;
    const scopeHash = 'a'.repeat(64);
    try {
      await render();
      const lease = runtime.capture()!;
      const opening = runtime.execute({ kind: 'open', id: randomUUID(), feature, href: chooseHref(before) }, lease);
      await render(); runtime.sync();
      assert.equal(runtime.ready(feature), false);
      reading = 'ready'; await render(); runtime.sync();
      const initial = await opening;
      assert.equal(initial.observation?.controls.find(control => control.id === 'date')?.value, before);
      assert.match(initial.observation?.summary ?? '', /Asia\/Kolkata/);
      if (family) {
        assert.equal(runtime.activeCapability(scopeHash, randomUUID()), undefined);
        assert.equal(runtime.activeCapability(scopeHash, learnerId)?.values.date?.kind, 'calendar_day');
      }
      if (variant === 'academic') {
        locked = true; await render(); runtime.sync();
        const busy = await runtime.execute({ kind: 'inspect', id: randomUUID(), feature }, lease);
        assert.equal(busy.observation?.controls.find(control => control.id === 'date')?.enabled, false);
        const denied = await runtime.execute({ kind: 'act', id: randomUUID(), feature, controlId: 'date', value: after,
          observationRevision: busy.observation!.revision }, lease);
        assert.equal(denied.status, 'blocked');
        assert.equal(requested.length, 1);
        locked = false; await render(); runtime.sync();
      }
      const inspected = await runtime.execute({ kind: 'inspect', id: randomUUID(), feature }, lease);
      const change = runtime.execute({ kind: 'act', id: randomUUID(), feature, controlId: 'date', value: after,
        observationRevision: inspected.observation!.revision }, lease);
      await render(); runtime.sync();
      assert.equal(runtime.ready(feature), false);
      assert.equal(new URLSearchParams(route.split('?')[1]).get('date'), after);
      reading = 'ready'; await render(); runtime.sync();
      const result = await change;
      assert.equal(result.status, 'applied');
      assert.equal(result.observation?.controls.find(control => control.id === 'date')?.value, after);
      assert.ok(reads.some(path => path.includes(after)));
      if (variant === 'dependent') {
        assert.ok(reads.some(path => path.includes(`/screens/parent/timetable/week/?date=${after}&student_id=${learnerId}`)));
        const partialDate = '2026-12-03';
        const partial = runtime.execute({ kind: 'act', id: randomUUID(), feature, controlId: 'date', value: partialDate,
          observationRevision: result.observation!.revision }, lease);
        reading = 'wrong-date'; await render(); runtime.sync();
        const blocked = await partial;
        assert.equal(blocked.status, 'blocked');
        assert.equal(blocked.observation?.controls[0]?.value, partialDate);
        assert.match(blocked.error ?? '', /current data could not be verified/);
      } else if (variant === 'self') {
        assert.ok(reads.some(path => path.endsWith(`/screens/student/timetable/week/?date=${after}`)));
      } else if (variant === 'academic') {
        assert.ok(reads.some(path => path.endsWith(`/day-plans/teacher?school_id=${schoolId}&date=${after}`)));
      }
      assert.equal(requested.length, variant === 'dependent' ? 3 : 2);
      assert.ok(runtime.isCurrent(lease));
    } finally {
      await act(async () => root.unmount());
      Object.assign(globalThis, previous);
      dom.window.close();
    }
  });
}
