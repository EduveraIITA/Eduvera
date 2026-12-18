import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import ts from 'typescript';
import * as labels from '../src/lib/workspace-labels';
import * as academicContext from '../src/lib/learning-academic-context';
import * as academicSetup from '../src/lib/academic-setup-entry';

const require = createRequire(import.meta.url);
const { renderToStaticMarkup } = require('react-dom/server') as { renderToStaticMarkup(node: React.ReactNode): string };
const source = readFileSync(new URL('../src/features/LearningOfferings.tsx', import.meta.url), 'utf8');

test('course overview groups only authorized actions in their original order with exact destinations', () => {
  for (const width of [320, 393]) for (const scenario of [
    { manage: true, publish: false, review: false, course: true, names: ['All learning groups','Manage group','Course details','Plan sessions','Manage lab groups','Assessments','Reports'] },
    { manage: false, publish: true, review: false, course: true, names: ['All learning groups','Plan sessions','Assessments','Reports'] },
    { manage: false, publish: false, review: true, course: true, names: ['All learning groups','Plan sessions','Assessments','Reports'] },
    { manage: false, publish: false, review: false, course: true, names: ['All learning groups'] },
    { manage: true, publish: false, review: false, course: false, names: ['All learning groups','Manage group','Course details','Plan sessions'] },
  ]) {
    const selected: Array<{title:string; onPress:()=>void}> = [], destinations: string[] = [];
    const data = { id: 'course-1', revision: 1, enrollments: [], name: 'Data Systems', can_manage: scenario.manage, can_publish: scenario.publish, can_review: scenario.review, current_instructor: null, learner_count: 1,
      academic_context: scenario.course ? { course_code: 'DE501', subject_name: 'Data Systems', term_name: 'Term', starts_on: '2026-12-17', ends_on: '2027-01-30', credits: 4, programme_name: 'Data Engineering' } : null,
      academic_presentation: scenario.course ? { locale: 'en-US', terminology: { subject: 'Module' } } : undefined };
    const Box = ({ title, children }: any) => React.createElement('div', null, title, children);
    const Row = ({ title, onPress }: any) => { selected.push({ title, onPress }); return React.createElement('button', null, title); };
    const deps: Record<string, unknown> = {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'), '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-US' }) }, 'react-native': { View: Box },
      '../lib/learning-academic-context': academicContext, '../lib/workspace-labels': labels,
      '../lib/academic-setup-entry': academicSetup,
      '../lib/query': { useApi: (path: string | null) => ({ data: path ? data : undefined, isPending: false, isFetching: false }) },
      '../ui/components': { Page: Box, Section: Box, ListGroup: Box, Row, Notice: Box },
      '../ui/DomainControls': { Facts: ({ items }: any) => React.createElement('div', null, items.map((item: any) => React.createElement('span', { key: item.label }, item.label, ': ', item.value))) },
    };
    const exports: Record<string, React.ComponentType<any>> = {};
    runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
      { exports, URLSearchParams, require(name: string) { return deps[name] ?? {}; } });
    const href = '/areas/messages/assignments?scope=offering&offering_id=course-1';
    const element = React.createElement(exports.LearningOfferingPanel, { id: 'course-1', href, onNavigate: (target: string) => destinations.push(target),
      ...(scenario.publish || scenario.review ? { renderContent: (header: React.ReactNode) => React.createElement('div', null, header) } : {}) });
    const html = renderToStaticMarkup(React.createElement('div', { style: { width } }, element));
    assert.deepEqual(selected.map(item => item.title), scenario.names);
    assert.match(html, /Actions/); assert.match(html, /Data Systems/);
    if (scenario.course) {
      assert.match(html, /Module: DE501/);
      assert.match(html, /Dec 17, 2026 – Jan 30, 2027/);
    }
    selected.forEach(item => item.onPress());
    const expected: Record<string,string> = { 'All learning groups':'/areas/messages/assignments', 'Manage group':href+'&group_manage=1', 'Course details':href+'&course_setup=1', 'Plan sessions':'/areas/timetable/planning?create=activity&offering_id=course-1', 'Manage lab groups':'/areas/people/participants?view=groups', Assessments:'/areas/assessments?offering_id=course-1', Reports:'/areas/reports?offering_id=course-1' };
    assert.deepEqual(destinations, scenario.names.map(name => expected[name]));
  }
});

test('group management renders civil enrollment and campus dates without altering source values', () => {
  const enrollment = { id: 'enrollment', person_id: 'person', name: 'Sana', revision: 1, starts_on: '2026-12-31' };
  const data = { id: 'course-1', revision: 1, enrollments: [enrollment], name: 'Data Systems', can_manage: true, academic_context: null, current_instructor: null, today: '2027-01-01', timezone: 'UTC' };
  const Box = ({ title, message, detail, children }: any) => React.createElement('div', null, title, message, detail, children);
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-US' }) }, 'react-native': { View: Box },
    '../lib/learning-academic-context': { courseContextDraft: () => ({}) }, '../lib/workspace-labels': labels,
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'school', scopeKey: 'scope' }) },
    '@tanstack/react-query': { useQueryClient: () => ({}) }, '../lib/use-people-create': { usePeopleCreate: () => ({ writer: {} }) },
    '../lib/learning-write': { useLearningCommand: () => ({ busy: false, locked: false, action: null }) },
    '../ui/BackNavigation': { ScreenBack: () => null, useScreenExitGuard: () => {} },
    '../ui/components': { Page: Box, Section: Box, Row: Box, Button: Box, Notice: Box, Empty: Box },
    '../ui/DomainControls': { ControlButton: Box, InfoDisclosure: Box },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText + '\nexports.OfferingManagement = OfferingManagement;',
    { exports, URLSearchParams, require(name: string) { return deps[name] ?? {}; } });
  const html = renderToStaticMarkup(React.createElement(exports.OfferingManagement, { id: data.id, href: '/areas/messages/assignments?group_manage=1', data, loading: false, onNavigate: () => assert.fail('No navigation expected'), refresh: async () => data }));
  assert.match(html, /From Dec 31, 2026/); assert.match(html, /Jan 1, 2027 · UTC/);
  assert.equal(enrollment.starts_on, '2026-12-31'); assert.equal(data.today, '2027-01-01');
});
