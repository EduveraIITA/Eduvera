import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as presentations from '../../packages/contracts/src/result-presentation';
import * as reportPolicy from '../src/lib/academic-report-policy';
import * as reportContext from '../src/lib/academic-report-context';
import * as attention from '../src/lib/report-attention';
import * as assessmentPresentation from '../src/lib/assessment-presentation';
import * as workspaceLabels from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const compileScreen = (name: string) => ts.transpileModule(readFileSync(new URL('../src/features/' + name + '.tsx', import.meta.url), 'utf8'), { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText;

const school = randomUUID(), learner = randomUUID(), publisher = randomUUID(), actor = randomUUID();
const compiled = compileScreen("AssessmentsScreen");
const testTitle = 'Fixture Algebra Quiz';
const fixtures = Array.from({ length: 12 }, (_, index) => ({
  id: randomUUID(), title: index ? 'Fixture Assessment ' + (index + 1) : testTitle,
  status: index % 2 ? 'scheduled' : 'marking', revision: index + 1, maximum_marks: '100',
  class_name: 'Fixture class', subject_name: 'Algebra', cycle_name: 'Fixture term', scheduled_at: null,
  instructions: 'Private coordinator instructions', moderation_note: '', evidence_requirement: 'none',
}));
const release = randomUUID();
const released = { id: fixtures[0]!.id, publication_id: release, title: testTitle, sequence: 2, subject_name: 'Algebra',
  published_at: '2026-11-30T10:00:00Z', term_name: 'Fall', academic_year: '2026-27', assessment_kind: 'quiz',
  outcome: 'scored', marks: '94.67', grade: 'A+', maximum_marks: '100', feedback: 'Private learner feedback', cycle_name: 'Fixture cycle' };
const student = { id: learner, first_name: 'Private', last_name: 'Learner', class_name: 'Fixture class' };
const learnerResult = { id: randomUUID(), student_id: learner, outcome: 'unrecorded', marks: null, grade: '', feedback: '',
  first_name: student.first_name, last_name: student.last_name, revision: 1 };

async function withMounted(variant: 'staff' | 'manage' | 'family' | 'self', exercise: (host: {
  document: Document; render(): Promise<void>; href(): string; requestPaths: string[];
  update(change: 'loaded' | 'denied' | 'family-ready' | 'family-denied'): Promise<void>;
}) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const staff = variant === 'staff' || variant === 'manage';
  const staffVariant = variant === 'manage' ? 'manage' : 'assigned';
  const familyVariant = variant === 'self' ? 'self' : 'dependent';
  const baseHref = staff ? '/areas/assessments/' + staffVariant : '/areas/assessments/results?scope=' + familyVariant + '&student_id=' + learner;
  const manifest = { context: {time_zone: 'UTC'}, areas: [{ key: 'assessments', surfaces: [{
    key: staff ? staffVariant : 'results:' + familyVariant + ':' + learner,
    label: 'Results', href: baseHref,
    scopes: staff ? [{ kind: 'self', id: school }] : [{ kind: familyVariant, id: learner }],
  }] }] };
  const requestPaths: string[] = [];
  let href = baseHref, detailState = 'loading', familyState = 'family-ready';
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const text = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const button = ({ children, title, onPress, disabled }: React.PropsWithChildren<{ title: string; onPress(): void; disabled: boolean }>) =>
    React.createElement('button', { onClick: onPress, disabled }, title, children);
  const row = ({ title, detail, onPress }: { title: string; detail: string; onPress?: () => void }) =>
    React.createElement(onPress ? 'button' : 'div', { ...(onPress ? { onClick: onPress } : {}) }, title, detail);
  const mocks: Record<string, unknown> = {
    '../lib/assessment-presentation': assessmentPresentation,
    '../lib/use-institution-calendar-preferences':{useInstitutionCalendarPreferences:()=>({locale:'en-US',weekStart:null})},'../lib/workspace-labels': workspaceLabels,
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: box, View: box },
    '../../../packages/contracts/src/result-presentation': presentations,
    '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: () => manifest, assertWorkspaceManifestContext() {} },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: actor }, schoolId: school, scopeKey: 'live:assessment-fixture', environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (path: string | null) => {
      if (!path) return {};
      requestPaths.push(path);
      if (path === '/api/v1/workspace') return { data: manifest };
      if (path.includes('/workspace/')) return { data: { mode: variant === 'manage' ? 'admin' : 'staff', assessments: fixtures, time_zone: 'Asia/Kolkata' } };
      if (path.includes('/academic-reports/')) {
        assert.equal(new URL(path, 'https://fixture.test').searchParams.get('student_id'), learner);
        return { data: { student, reports: [] }, dataUpdatedAt: 1 };
      }
      if (path.includes('/family/')) {
        assert.equal(new URL(path, 'https://fixture.test').searchParams.get('student_id'), learner);
        if (familyState === 'loading') return { isPending: true, dataUpdatedAt: 0 };
        return { data: { student: familyState === 'family-denied' ? { ...student, id: publisher } : student,
          results: familyState === 'family-withdrawn' ? [] : [released] }, dataUpdatedAt: 1 };
      }
      if (detailState === 'loading') return { isPending: true };
      if (detailState === 'denied') return { isError: true, error: Object.assign(new Error('Fixture permission denied'), { status: 403 }) };
      const item = fixtures.find(value => path.includes(value.id))!;
      return { data: { assessment: item, results: [learnerResult], publications: [{ id: release, sequence: 1, published_at: '2026-12-14T10:40:05.123Z', reason: 'Released after review' }], viewer_role: 'examiner', roster_preview: { count: 2, frozen: true, as_of: '2026-12-16' } } };
    } },
    '../lib/api': { getApiOrigin: () => 'https://fixture.test', captureApiContext: () => ({ assertCurrent() {} }) },
    '../lib/back-policy': { sameCampusHref: (left: string, right: string) => left === right },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ locked: false, run: () => assert.fail('Browse cannot dispatch a write') }) },
    './assessments/ClassTestTimingFields': { ClassTestTimingFields: 'ClassTestTimingFields' },
    '../ui/TemporalField': { TemporalField: box }, '../lib/browser-temporal': {}, '../lib/assessment-schedule-amendments': {}, '../lib/assessment-operations': {},
    '../lib/assessment-authoring': { assessmentWorkspacePath: (id: string) => '/api/v1/schools/' + id + '/assessments/workspace/?academic_context=offering_v1' },
    '../lib/academic-report-context': reportContext, '../lib/academic-report-policy': reportPolicy, '../lib/report-attention': attention,
    '../lib/academic-report-command': {}, './DomainScreenSupport': { DomainPages: box, DomainText: box },
    './reports/useAcademicReportCommand': { useAcademicReportCommand: () => ({ locked: false, run: () => assert.fail('Browse cannot dispatch a write') }) },
    '../lib/use-report-attention': { useReportAttention: (proof: unknown) => assert.equal(proof, null) },
    '../ui/icon-semantics': { iconForDestination: () => 'school' },
    '../ui/BackNavigation': { ScreenBack: button, useCampusNavigation: () => ({}), useScreenExitGuard() {} }, '../ui/Alert': { Alert: { alert: () => assert.fail('Must not trigger manual confirmation') } },
    '../ui/components': { Button: button, Empty: text, Field: text, LinkButton: button, ListGroup: ({ children }: React.PropsWithChildren) => React.createElement('div', { 'data-grouped-list': '' }, children), Loading: () => text({ title: 'Loading' }), Notice: text, Page: text, Row: row, SearchField: text, Section: text },
    '../ui/DomainControls': { ChoiceMenu: box, ControlButton: button, Disclosure: text, Facts: ({ items }: any) => React.createElement('div', null, items.map((item: any) => React.createElement('div', { key: item.label }, item.label, ' ', item.value))), InfoDisclosure: text, SegmentedControl: box },
    '../ui/theme': { useTheme: () => ({ colors: { muted: '#000' } }) },
    './reports/PrintMarksheetControls': { PrintMarksheetControls: () => React.createElement('div', { 'data-result-print': '' }) }, './reports/AcademicReportForms': { PolicyDetails: box },
    './AssessmentScheduleAmendmentScreen': {}, './AssessmentMarksCsv':{AssessmentMarksCsv:()=>null}, './AssessmentCycleManager':{AssessmentCycleManager:()=>null}, './AssessmentDraftDetailsEditor':{AssessmentDraftDetailsEditor:()=>null}, './AssessmentAuthoringScreen': {}, './AssessmentExamDayScreen': {}, './AssessmentEvidenceScreen': {},
    './assessments/AssessmentViews': { AssessmentPages: box, AssessmentResultRow: box, AssessmentStatus: box, PublishedResultRow: row,
      PublishedResultSummary: ({ value }: { value: string }) => React.createElement('div', { 'data-result-summary': '' }, value) },
  };
  const exports = {} as typeof import('../src/features/AssessmentsScreen');
  const resolveImport = (name: string) => { assert.ok(name in mocks, 'Unexpected import: ' + name); return mocks[name]; };
  runInNewContext(compiled, { exports, URLSearchParams, require: resolveImport });

  const onNavigate = (destination: string) => { href = destination; };
  const render = () => act(async () => root.render(React.createElement(exports.AssessmentsScreen, { href, onNavigate })));
  try {
    await render();
    await exercise({
      document: dom.window.document, render, href: () => href, requestPaths,
      async update(change) {
        if (change.startsWith('family-')) familyState = change;
        else detailState = change;
        await render();
      },
    });
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

test('an ordinary assessment row opens the exact editable destination', async () => {
  await withMounted('staff', async host => {
    await host.update('loaded');
    const selected = Array.from(host.document.querySelectorAll('button')).find(button => button.textContent?.includes(testTitle));
    assert.ok(selected);
    assert.ok(selected.closest('[data-grouped-list]'));
    await act(async () => selected.click());
    await host.render();
    assert.ok(host.requestPaths.some(path => path.endsWith('/' + fixtures[0]!.id + '/')));
    assert.doesNotMatch(host.href(), /projection_only/);
    assert.match(host.document.body.textContent ?? '', /Private coordinator instructions/);
    assert.match(host.document.body.textContent ?? '', /2 learners · Frozen for Dec 16, 2026/);
    assert.match(host.document.body.textContent ?? '', /14 Dec 2026 · 4:10:05\.123\sPM GMT\+5:30/);
    assert.match(host.document.body.textContent ?? '', /Released after review/);
  });
});

test('a coordinator sees normal assessment planning actions', async () => {
  await withMounted('manage', async host => {
    assert.equal(host.href(), '/areas/assessments/manage');
    assert.match(host.document.body.textContent ?? '', /^Assessments/);
    assert.match(host.document.body.textContent ?? '', /Plan assessment/);
  });
});

test('family and own result rows retain exact publication access through manual navigation', async () => {
  for (const owner of ['family', 'self'] as const) {
    await withMounted(owner, async host => {
      const selected = Array.from(host.document.querySelectorAll('button')).find(button => button.textContent?.includes(testTitle));
      assert.ok(selected);
      await act(async () => selected.click());
      await host.render();
      const params = new URL(host.href(), 'https://fixture.test').searchParams;
      assert.equal(params.get('publication_id'), release);
      assert.equal(params.get('student_id'), learner);
      assert.match(host.document.body.textContent ?? '', /Private learner feedback/);
      assert.match(host.document.body.textContent ?? '', /30 Nov 2026 · 10:00:00\sAM GMT/);
      const actions = Array.from(host.document.querySelectorAll('[data-result-summary], [data-result-print]'));
      assert.equal(actions.length, 2);
      assert.ok(actions[0]!.hasAttribute('data-result-summary'));
      assert.ok(actions[1]!.hasAttribute('data-result-print'));
      await host.update('family-denied');
      assert.doesNotMatch(host.document.body.textContent ?? '', /Private learner feedback/);
    });
  }
});
