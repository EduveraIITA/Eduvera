import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as authoring from '../src/lib/assessment-authoring';
import * as temporal from '../src/lib/browser-temporal';
import type { NativePendingInput } from '../src/lib/native-pending-action';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const source = readFileSync(new URL('../src/features/AssessmentAuthoringScreen.tsx', import.meta.url), 'utf8');
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const [school, term, cycle, subject, offering, examiner, moderator, room] = Array.from({ length: 8 }, (_, index) => id(index + 1));
const classSection = id(9), classSubject = id(10);
const now = '2026-11-01T10:00:00.000Z', scheduled = '2026-11-12T10:00:00.000Z';
const dates = { starts_on: '2026-11-01', ends_on: '2026-11-30' };
const workspace = {
  mode: 'admin', assessments: [], cycles: [{ id: cycle, term_id: term, name: 'Semester examinations', academic_year: '2026', ...dates }],
  references: {
    classes: [{ id: classSection, name: 'Year 2 A', academic_year: '2026' }], subjects: [{ id: classSubject, name: 'Mathematics' }],
    terms: [{ id: term, ...dates }], spaces: [{ id: room, name: 'East Examination Hall', capacity: 40, time_zone:'Asia/Kathmandu' }],
    staff: [{ id: examiner, first_name: 'Ananya', last_name: 'Sen' }, { id: moderator, first_name: 'Kabir', last_name: 'Bose' }],
    offerings: [{ id: offering, name: 'Distributed Systems', learner_count: 24, academic_context: { term_id: term, subject_id: subject, course_code: 'CS511', ...dates } }],
  },
};

test('mounted assessment editor independently reviews and creates physical course and class assessments in one workspace', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  let currentWorkspace: unknown = workspace;
  let currentPreferences: unknown;
  const sent: NativePendingInput[] = [], inputs = new Map<string, (value: string) => void>();
  const inputProps = new Map<string, { showLabel?: boolean; placeholder?: string }>();
  const Box = ({ children }: any) => React.createElement('div', null, children);
  const TitledBox = ({ children, title }: any) => React.createElement('section', null, title, children);
  const Button = ({ title, onPress, disabled }: any) => React.createElement('button', { onClick: onPress, disabled }, title);
  const Input = ({ label, value, onChange, onChangeText, options, showLabel, placeholder }: any) => {
    inputs.set(label, onChangeText ?? onChange);
    inputProps.set(label, { showLabel, placeholder });
    return React.createElement('label', null, label, value, options?.map((option: any) => React.createElement('span', { key: option.value }, option.label)));
  };
  const dependencies: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Text: Box, View: Box, Switch: ({ accessibilityLabel, value, onValueChange }: any) => React.createElement('button', { onClick: () => onValueChange(!value) }, accessibilityLabel) },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries: async () => {} }) },
    '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: () => ({ context: { time_zone: 'Asia/Kolkata' }, more: { setup: [] } }), assertWorkspaceManifestContext() {} },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: examiner }, schoolId: school, scopeKey: 'live', environment: { mode: 'live', virtual_clock: { now } } }) },
    '../lib/api': { getApiOrigin: () => 'https://campus.example' },
    '../lib/query': { useApi: (path: string | null) => ({
      data: path?.endsWith('/preferences/') ? currentPreferences : path?.includes('/assessments/') ? currentWorkspace : path ? {} : undefined,
      isPending: false, isSuccess: true,
    }) },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ ready: true, run: async (input: NativePendingInput) => { sent.push(input); } }) },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/assessment-authoring': authoring,
    '../lib/academic-setup-entry': require('../src/lib/academic-setup-entry'),
    '../lib/academic-calendar-choice': require('../src/lib/academic-calendar-choice'),
    '../lib/browser-temporal': temporal,
    '../lib/workspace-labels': require('../src/lib/workspace-labels'),
    '../ui/BackNavigation': { ScreenBack: () => null, useCampusNavigation: () => ({}), useScreenExitGuard() {} },
    '../ui/components': { Button, Page: TitledBox, Section: TitledBox, Field: Input, Notice: ({ message }: any) => React.createElement('p', null, message), Row: TitledBox },
    '../ui/DomainControls': { LabeledSwitch: ({ label, value, onChange, disabled }: any) => React.createElement('button', { onClick: () => onChange(!value), disabled }, label), ControlButton: Button, Disclosure: TitledBox, ChoiceMenu: Input, Facts: ({ items }: any) => React.createElement('dl', null, items.map((item: any) => React.createElement('div', { key: item.label }, item.label, ' ', item.value))) },
    './assessments/ClassTestTimingFields': { ClassTestTimingFields: ({onChange,value}:any) => React.createElement(Input,{label:'Class test time',value,onChange:(next:string)=>onChange(next,'Asia/Kolkata')}) },
    '../ui/TemporalField': { TemporalField: Input },
    '../ui/theme': { useTheme: () => ({ colors: { ink: '#111' } }) },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
    { exports, Error, URLSearchParams, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
  const renderer = createRoot(dom.window.document.getElementById('root'));
  const text = () => dom.window.document.body.textContent ?? '';
  const href = '/areas/assessments/manage?create=assessment';
  const openPlan = (key: string, target = href) => act(async () => renderer.render(React.createElement(exports.AssessmentAuthoringScreen!, { key, href: target, schoolId: school, mode: 'assessment' })));
  const enter = (label: string, value: string) => act(async () => { assert.ok(inputs.has(label), label); inputs.get(label)!(value); });
  const click = (title: string) => act(async () => {
    const button = [...dom.window.document.querySelectorAll('button')].find(value => value.textContent === title);
    assert.ok(button, title);
    button.click();
  });
  try {
    await openPlan('direct-course', `${href}&offering_id=${offering}`);
    for (const label of ['Cycle', 'Participants', 'Course', 'Assessment type']) assert.equal(inputProps.get(label)?.showLabel, true, label);
    assert.equal(inputProps.get('Title')?.placeholder, 'e.g. Midterm assessment');
    assert.equal(inputProps.get('Venue')?.placeholder, 'e.g. Room 101 or online');
    assert.match(text(), /Distributed Systems.*register uses enrollment/s);
    await enter('Assessment type', 'exam');
    assert.match(text(), /candidate list uses enrollment on the exam date and is frozen when you schedule/);
    await enter('Title', 'Distributed systems final');
    await click('Review assessment');
    assert.match(text(), /Choose the assessment date and time\./);
    const reviewButton = [...dom.window.document.querySelectorAll('button')].find(value => value.textContent === 'Review assessment')!;
    assert.match(reviewButton.previousElementSibling?.textContent ?? '', /Choose the assessment date and time\./);
    assert.equal([...dom.window.document.querySelectorAll('p')].filter(value => /Choose the assessment date and time\./.test(value.textContent ?? '')).length, 1);
    await enter('Room or hall', room!);
    await enter('Date and time · Asia/Kathmandu', scheduled);
    assert.doesNotMatch(text(), /Choose the assessment date and time\./);
    await click('Review assessment');
    assert.match(text(), /Choose between 1 and 20 distinct current invigilators/);
    await click('Invigilator: Ananya Sen');
    await click('Review assessment');
    assert.match(text(), /Review before saving.*Course Distributed Systems.*East Examination Hall.*Invigilators.*Ananya Sen.*confirm their duties/s);
    assert.equal(sent.length, 0);
    await click('Create assessment');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.serverKey, 'idempotency_key');
    assert.equal(sent[0]?.replayPolicy, 'same_request');
    assert.equal(sent[0]?.body?.offering_id, offering);
    assert.equal(sent[0]?.body?.class_section_id, null);
    assert.equal(sent[0]?.body?.space_id, room);
    assert.equal(sent[0]?.body?.reviewed_time_zone, 'Asia/Kathmandu');
    assert.equal(sent[0]?.body?.scheduled_at, scheduled);
    assert.deepEqual(sent[0]?.body?.invigilator_user_ids, [examiner]);

    for (const kind of ['exam', 'practical', 'viva']) {
      for (const participants of ['class', 'course']) {
        await openPlan(`${participants}-${kind}`);
        // Switch in both directions so an earlier participant selector cannot leak into this plan.
        await enter('Participants', participants === 'class' ? 'course' : 'class');
        await enter('Participants', participants);
        if (participants === 'class') for (const label of ['Class', 'Subject']) assert.equal(inputProps.get(label)?.showLabel, true, label);
        await enter('Assessment type', kind);
        await enter('Title', `${participants} ${kind}`);
        await enter('Room or hall', room!);
        await enter('Date and time · Asia/Kathmandu', scheduled);
        await click('Invigilator: Ananya Sen');
        const beforeReview: number = sent.length;
        await click('Review assessment');
        assert.match(text(), /Review before saving/);
        assert.equal(sent.length, beforeReview);
        await click('Create assessment');
        assert.equal(sent.length, beforeReview + 1);
        const submission = sent.at(-1)!;
        assert.equal(submission.body?.assessment_kind, kind);
        assert.equal(submission.body?.space_id, room);
        assert.deepEqual(submission.body?.invigilator_user_ids, [examiner]);
        if (participants === 'course') {
          assert.equal(submission.body?.context_kind, 'learning_offering');
          assert.equal(submission.body?.offering_id, offering);
          assert.equal(submission.body?.class_section_id, null);
          assert.equal(submission.body?.subject_id, subject);
          assert.equal(submission.replayPolicy, 'same_request');
        } else {
          assert.equal(submission.body?.context_kind, undefined);
          assert.equal(submission.body?.offering_id, undefined);
          assert.equal(submission.body?.class_section_id, classSection);
          assert.equal(submission.body?.subject_id, classSubject);
          assert.equal(submission.replayPolicy, 'inspect_only');
        }
      }
    }
    const collegeCalendar = id(41), collegeCycle = id(42), collegeTerm = id(43), defaultOnly = id(44);
    currentWorkspace = {
      ...workspace,
      cycles: [
        { ...workspace.cycles[0]!, calendar_id: null },
        { ...workspace.cycles[0]!, id: collegeCycle, term_id: collegeTerm, calendar_id: collegeCalendar, calendar_name: 'College calendar' },
      ],
      references: {
        ...workspace.references,
        classes: [
          { id: defaultOnly, name: 'Institution group', academic_year: '2026', calendar_id: null },
          { ...workspace.references.classes[0]!, calendar_id: collegeCalendar },
        ],
      },
    };
    await openPlan('parallel-calendars');
    assert.match(text(), /Semester examinations · 2026 · Institution calendar/);
    assert.match(text(), /Semester examinations · 2026 · College calendar/);
    assert.doesNotMatch(text(), /Institution group|Year 2 A/);
    await enter('Cycle', collegeCycle);
    assert.match(text(), /Year 2 A/);
    assert.doesNotMatch(text(), /Institution group/);
    await enter('Assessment type', 'assignment');
    await enter('Title', 'Work in the college calendar');
    await enter('Date and time · Asia/Kolkata', scheduled);
    await click('Review assessment');
    assert.match(text(), /Review before saving.*College calendar/s);
    await click('Create assessment');
    assert.equal(sent.at(-1)?.body?.cycle_id, collegeCycle);
    assert.equal(sent.at(-1)?.body?.class_section_id, classSection);
    currentWorkspace = {
      ...workspace, mode: 'staff', can_plan_class_test: true, planner_user_id: examiner,
      references: { ...workspace.references, subjects: [{ ...workspace.references.subjects[0]!, class_section_ids: [classSection] }] },
    };
    currentPreferences = {
      schema_version: 1, school_id: school, profile_revision: 3, locale: 'en-US', locale_source: 'explicit',
      education_modes: ['higher_education'], terminology: { subject: 'Module' },
    };
    inputs.clear();
    await openPlan('staff-approved-terminology');
    assert.equal(inputProps.get('Module')?.showLabel, true);
    assert.equal(inputs.has('Subject'), false);
    await enter('Title', 'Staff course progress check');
    await enter('Class test time', scheduled);
    await click('Review assessment');
    assert.match(text(), /Review before saving.*Nov 12, 2026/s);
    await click('Send class test for scheduling');
    assert.equal(sent.at(-1)?.body?.subject_id, classSubject);
    assert.equal(sent.at(-1)?.body?.scheduled_at, scheduled);
    assert.equal(sent.at(-1)?.body?.reviewed_time_zone, 'Asia/Kolkata');
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(globalThis, { ...previous, IS_REACT_ACT_ENVIRONMENT: false });
    dom.window.close();
  }
});
