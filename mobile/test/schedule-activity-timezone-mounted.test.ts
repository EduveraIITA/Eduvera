import { workspaceTimeZoneLabel } from '../src/lib/workspace-labels';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, type ComponentType, type PropsWithChildren } from 'react';
import ts from 'typescript';
import type { ActivityCatalogue, ActivityPlanInput } from '../../packages/contracts/src/wire/features/activities/api';
import * as schedulePolicy from '../src/lib/schedule-planning-policy';
import * as calendar from '../src/lib/native-calendar';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };

test('the shared activity form labels its current time zone without moving wall times or overriding the course clock', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const day = '2027-03-14', school = id(1), courseId = id(2), east = id(3), west = id(4);
  const base: ActivityCatalogue = {
    school_id: school, timezone: 'Asia/Kolkata', can_manage: true,
    purposes: ['teaching', 'training', 'other'],
    spaces: [{ id: east, label: 'East Campus · Science lab' }, { id: west, label: 'West Campus · Library' }],
    people: [], recorders: [], reviewers: [], groups: [], classes: [], terms: [], subjects: [],
    offerings: [{ id: courseId, name: 'Applied science', revision: 1, learner_count: 2, academic_context: {
      term_id: id(5), subject_id: id(6), course_code: 'SC01', credits: 3, programme_key: null, term_name: 'Term',
      academic_year: '2026-27', starts_on: '2027-01-11', ends_on: '2027-06-01', subject_name: 'Science', color: '', icon: '',
    } }],
  };
  let catalogue = base;
  const inputs = new Map<string, { change: (value: string) => void; disabled?: boolean }>();
  const requests: Array<{ body: ActivityPlanInput }> = [];
  const Box = ({ title, message, children }: PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const Section = ({ title, children }: PropsWithChildren<{ title: string }>) => React.createElement('section', { 'data-section': title }, children);
  const Input = ({ label, value, disabled, editable, onChange, onChangeText }: {
    label: string; value: string; disabled?: boolean; editable?: boolean; onChange?: (value: string) => void; onChangeText?: (value: string) => void;
  }) => {
    inputs.set(label, { change: (onChange ?? onChangeText)!, disabled: disabled || editable === false });
    return React.createElement('input', { 'aria-label': label, value, readOnly: true });
  };
  const Button = ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress?: () => void }) => React.createElement('button', { disabled, onClick: onPress }, title);
  const Facts = ({ items }: { items: Array<{ label: string; value: string }> }) => React.createElement('dl', null, items.map(item => React.createElement('dd', { key: item.label, 'data-fact': item.label }, item.value)));
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    '@tanstack/react-query': { useQueryClient: () => ({}) },
    './ScheduleControls': { ScheduleTimeField: Input, WeekdayPicker: Box, ChoiceList: Box, scheduleHref: () => '/areas/timetable/planning' },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'planner' }, environment: { mode: 'live' }, scopeKey: catalogue.school_id }) },
    '../lib/api': { getApiOrigin: () => 'https://fixture.invalid' },
    '../lib/query': { useApi: (path: string | null) => ({ data: path?.endsWith('/catalogue') ? catalogue : undefined }) },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ ready: true, run: (request: { body: ActivityPlanInput }) => requests.push(request) }) },
    '../lib/use-operation-context': { useOperationContext: () => () => {} },
    '../lib/native-calendar': calendar, '../lib/workspace-labels': { workspaceTimeZoneLabel },
    '../lib/schedule-planning-policy': schedulePolicy,
    '../ui/BackNavigation': { ScreenBack: Box, useScreenExitGuard: () => {} },
    '../ui/WorkspaceCampusContext': { useWorkspaceCampusView: (q: URLSearchParams) => ({ campusId: q.get('campus_id') }) },
    '../ui/TemporalField': { TemporalField: Input },
    '../ui/InstitutionGeographyFields': { TimeZoneChoice: (props: Omit<Parameters<typeof Input>[0], 'label'> & { label?: string }) => React.createElement(Input, { ...props, label: props.label ?? 'Time zone' }) },
    '../ui/DomainControls': { ChoiceMenu: Input, ControlButton: Button, Disclosure: Box, Facts, SegmentedControl: Input },
    '../ui/components': { Button, Empty: Box, Field: Input, Notice: Box, Page: Box, Section },
  };
  const file = new URL('../src/features/SchedulePlanning.tsx', import.meta.url);
  const source = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as { SchedulePlanning: ComponentType<{ href: string; schoolId: string; onNavigate(href: string): void }> };
  runInNewContext(source, { exports, Error, URLSearchParams, require(name: string) { return dependencies[name] ?? {}; } }, { filename: file.pathname });
  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const href = `/areas/timetable/planning?create=activity&date=${day}`;
  const render = (url: string, key = catalogue.school_id) => act(async () => renderer.render(React.createElement(exports.SchedulePlanning, { key, href: url, schoolId: catalogue.school_id, onNavigate: () => assert.fail('Editing a form must stay local') })));
  const change = async (label: string, value: string) => {
    const input = inputs.get(label);
    assert.ok(input && !input.disabled, label);
    await act(async () => input.change(value));
  };
  const click = async (title: string) => {
    const button = Array.from(container.querySelectorAll('button')).find(node => node.textContent === title);
    assert.ok(button, title);
    await act(async () => button.click());
  };
  const when = () => container.querySelector('[data-section="When"]')?.textContent ?? '';
  const inputValue = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)?.value;
  try {
    await render(href + `&campus_id=${east}`);
    assert.equal(inputValue('Scheduling time zone'), 'Asia/Kolkata');
    assert.equal(inputValue('Starts at'), '09:00');
    await change('Scheduling time zone', 'America/New_York');
    assert.equal(inputValue('Scheduling time zone'), 'America/New_York');
    await change('Starts at', '09:25');
    await change('Ends at', '11:40');
    await change('Location', 'on_campus');
    await change('Campus place', east);
    await change('Campus place', west);
    await render(href + `&campus_id=${west}`);
    assert.equal(when(), 'Time zone · America/New_York', 'location and branch do not replace the existing draft zone');
    assert.equal(inputValue('Starts at'), '09:25');
    assert.equal(inputValue('Ends at'), '11:40');

    for (const invalid of ['', 'Unknown/Mars']) {
      await change('Time zone', invalid);
      assert.equal(when(), 'Time zone unavailable');
      assert.equal(inputValue('Time zone'), invalid);
    }
    await change('Title', 'Science workshop');
    await click('Review draft');
    assert.match(container.textContent ?? '', /Choose a valid IANA time zone/);
    assert.equal(requests.length, 0);
    await change('Time zone', 'America/New_York');
    await change('Activity type', 'teaching');
    await change('Learning group or course', courseId);
    assert.equal(when(), 'Time zone · Asia/Kolkata', 'a configured course uses the institution timetable zone');
    assert.equal(inputValue('Time zone'), undefined);
    assert.equal(inputValue('Starts at'), '09:25');
    assert.equal(inputValue('Ends at'), '11:40');
    await click('Review draft');
    assert.equal(container.querySelector('[data-fact="Time"]')?.textContent, '09:25 – 11:40 · Asia/Kolkata');
    assert.equal(requests.length, 0);
    await click('Save activity draft');
    assert.equal(requests[0]?.body.timezone, 'Asia/Kolkata');
    assert.equal(requests[0]?.body.starts_at, '09:25');
    assert.equal(requests[0]?.body.ends_at, '11:40');

    catalogue = { ...base, school_id: id(7), timezone: 'Europe/Paris' };
    await render(`/areas/timetable/planning?create=attendance&date=${day}`);
    assert.equal(inputValue('Scheduling time zone'), 'Europe/Paris');
    assert.equal(inputValue('Starts at'), '09:00');
    catalogue = { ...base, school_id: id(8), timezone: '' };
    await render(href);
    assert.equal(inputValue('Scheduling time zone'), '');

    catalogue = { ...base, school_id: id(9), supports_scoped_course_clocks: true,
      spaces: [{ ...base.spaces[0]!, timezone: 'Asia/Kathmandu' }, { ...base.spaces[1]!, timezone: 'Europe/London' }] };
    await render(href + `&offering_id=${courseId}`);
    await change('Starts at', '09:25');
    await change('Ends at', '11:40');
    await change('Location', 'on_campus');
    await change('Campus place', east);
    assert.equal(when(), 'Time zone · Asia/Kathmandu');
    await change('Campus place', west);
    assert.equal(when(), 'Time zone · Europe/London');
    assert.equal(inputValue('Starts at'), '09:25');
    assert.equal(inputValue('Ends at'), '11:40');

    catalogue = { ...catalogue, spaces: catalogue.spaces.map(space => space.id === west ? { ...space, timezone: 'Europe/Paris' } : space) };
    await render(href + `&offering_id=${courseId}`);
    assert.match(when(), /This course uses Europe\/Paris/);
    await click('Use this time zone');
    assert.match(when(), /Time zone · Europe\/Paris/);
    await change('Location', 'online');
    await change('Location or meeting name', 'Remote lab');
    await change('Scheduling time zone', 'Australia/Perth');
    await click('Review draft');
    assert.equal(container.querySelector('[data-fact="Time"]')?.textContent, '09:25 – 11:40 · Australia/Perth');
    await click('Save activity draft');
    assert.equal(requests[1]?.body.timezone, 'Australia/Perth');
    assert.equal(requests[1]?.body.space_id, null);

  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});
