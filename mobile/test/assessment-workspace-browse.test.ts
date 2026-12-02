import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, useLayoutEffect, useRef } from 'react';
import ts from 'typescript';
import { assessmentFamilyBrowse, assessmentStaffBrowse } from '../../backend/src/workspace/workspace-ui-features/assessments';
import { familyReportReleases, staffReportReleases } from '../../backend/src/workspace/workspace-ui-features/reports';
import type { AcademicReportWorkspace, FamilyReportCards, ReportBatchDetail } from '../../packages/contracts/src/academic-reports';
import * as navigation from '../../packages/contracts/src/workspace-ui-navigation';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import * as protocol from '../../packages/contracts/src/workspace-ui-protocol';
import type { WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import * as presentations from '../../packages/contracts/src/result-presentation';
import * as reportPolicy from '../src/lib/academic-report-policy';
import * as reportContext from '../src/lib/academic-report-context';
import * as attention from '../src/lib/report-attention';
import * as controls from '../src/lib/workspace-ui-controls';
import * as browse from '../src/features/assessments/AssessmentBrowseControls';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const compileScreen = (name: string) => ts.transpileModule(readFileSync(new URL('../src/features/' + name + '.tsx', import.meta.url), 'utf8'), { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText;
const compiled = compileScreen('AssessmentsScreen'), compiledReports = compileScreen('ReportsScreen');

const staffFeatureId = 'assessments.assigned';
const staffHref = '/areas/assessments/assigned';
const familyFeatureId = 'assessments.results.0123456789abcdef';
const initialHref = '/areas/attendance/registers';
const scopeHash = 'a'.repeat(64);
const school = randomUUID(), learner = randomUUID(), publisher = randomUUID(), actor = randomUUID();
const familyHref = '/areas/assessments/results?scope=dependent&student_id=' + learner;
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
const reportSchemeId = randomUUID(), reportClass = randomUUID();
const reports: AcademicReportWorkspace = {
  mode: 'admin', references: { terms: [], classes: [], subjects: [], assessments: [] },
  schemes: [{ id: reportSchemeId, name: 'Fixture term report', code: 'FIXTURE', term_id: randomUUID(), term_name: 'Fall',
    academic_year: '2026-27', class_name: 'Fixture class', class_section_id: reportClass, status: 'active', revision: 1,
    subject_count: 0, report_count: 9, review_mode: 'independent', absence_treatment: 'incomplete' }],
  batches: Array.from({ length: 9 }, (_, index) => ({
    id: randomUUID(), scheme_id: reportSchemeId, scheme_name: 'Fixture term report ' + (index + 1), class_name: 'Fixture class',
    term_name: 'Fall', review_mode: 'independent', sequence: index + 1, status: index % 2 ? 'reviewed' : 'draft', revision: 1,
    correction_reason: '', generated_at: '2026-11-30T00:00:00Z', published_at: null, learner_count: 0, incomplete_count: 0,
  })),
};
const termReport: FamilyReportCards['reports'][number] = {
  report_student_id: randomUUID(), batch_id: randomUUID(), scheme_id: randomUUID(), scheme_name: 'Fixture progress card',
  sequence: 3, published_at: '2026-12-01T10:00:00Z', correction_reason: '', term_name: 'Fall', academic_year: '2026-27',
  outcome: 'complete', overall_percentage: '92.15', overall_grade: 'A', class_teacher_comment: 'Private term progress note',
  principal_comment: '', subjects: [],
};

async function withMounted(variant: 'staff' | 'manage' | 'family' | 'self' | 'staff-reports' | 'progress', exercise: (host: {
  document: Document; runtime: ReturnType<typeof createWorkspaceUiController>;
  render(): Promise<void>; href(): string; requestPaths: string[]; open(): Promise<void>;
  inspect(): ReturnType<NonNullable<ReturnType<ReturnType<typeof createWorkspaceUiController>['prepareCapabilityStep']>>['execute']>;
  prepare: (command: Omit<Extract<WorkspaceUiCommand, { kind: 'act' }>, 'id' | 'feature' | 'kind'>) => NonNullable<ReturnType<ReturnType<typeof createWorkspaceUiController>['prepareCapabilityStep']>>;
  update(change: 'loaded' | 'denied' | 'family-ready' | 'family-denied' | 'family-withdrawn' | 'retake'): Promise<void>;
  fill(label: string, value: string): Promise<void>; alertUses: string[];
}) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const staffReports = variant === 'staff-reports', progress = variant === 'progress', reportScreen = staffReports || progress;
  const staff = variant === 'staff' || variant === 'manage' || staffReports;
  const staffVariant = variant === 'manage' ? 'manage' : 'assigned';
  const familyVariant = variant === 'self' ? 'self' : 'dependent';
  const feature = staffReports ? 'reports.remarks' : progress ? 'reports.progress.0123456789abcdef' : staff ? 'assessments.' + staffVariant : familyFeatureId;
  const familyScope = '?scope=' + familyVariant + '&student_id=' + learner;
  const baseHref = staffReports ? '/areas/reports/remarks' : progress ? '/areas/reports/progress' + familyScope
    : staff ? '/areas/assessments/' + staffVariant : '/areas/assessments/results' + familyScope;
  const catalog: WorkspaceUiCatalog = { revision: 'fixture-assessments', features: [{
    ...(staffReports ? staffReportReleases(feature, baseHref, 'Reports & remarks')
      : progress ? familyReportReleases(feature, baseHref, 'Learner progress', familyVariant)
      : staff ? assessmentStaffBrowse(feature, baseHref, 'Assessments & marking', staffVariant)
      : assessmentFamilyBrowse(feature, baseHref, 'Learner results', familyVariant)),
    authorization: { source: 'workspace_surface', capability_keys: [staffReports ? 'reports.comment' : progress ? 'reports.view' : 'assessments.view'],
      scope_kinds: [staffReports ? 'institution' : staff ? 'self' : familyVariant] },
  }] };
  const manifest = { ui_features: catalog, areas: [{ key: reportScreen ? 'reports' : 'assessments', surfaces: [{
    key: staffReports ? 'remarks' : staff ? staffVariant : (progress ? 'progress:' : 'results:') + familyVariant + ':' + learner,
    label: 'Results', href: baseHref,
    scopes: staff ? [{ kind: staffReports ? 'institution' : 'self', id: school }] : [{ kind: familyVariant, id: learner }],
  }] }] };

  const requestPaths: string[] = [], alertUses: string[] = [];
  const inputs = new Map<string, (value: string) => void>();
  let href = initialHref, key = randomUUID(), detailState = 'loading', familyState = 'loading';
  const runtime = createWorkspaceUiController({
    current: () => ({ eligible: true, scope: 'live:assessment-fixture', href, key }), revision: randomUUID, sameHref: (a, b) => a === b,
  });
  function useWorkspaceUiSurface(surface?: WorkspaceUiSurface) {
    const mounted = useRef<WorkspaceUiSurface | undefined>(undefined);
    useLayoutEffect(() => { mounted.current = surface; runtime.refreshSurface(); });
    useLayoutEffect(() => runtime.registerSurface(() => mounted.current), []);
  }
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const text = ({ children, title, message }: React.PropsWithChildren<{ title?: string; message?: string }>) => React.createElement('div', null, title, message, children);
  const button = ({ children, title, onPress, disabled }: React.PropsWithChildren<{ title: string; onPress(): void; disabled: boolean }>) =>
    React.createElement('button', { onClick: onPress, disabled }, title, children);
  const row = ({ title, detail, onPress }: { title: string; detail: string; onPress?: () => void }) =>
    React.createElement(onPress ? 'button' : 'div', { ...(onPress ? { onClick: onPress } : {}) }, title, detail);
  const field = ({ onChangeText, value, label }: { onChangeText(value: string): void; value: string; label: string }) => {
    inputs.set(label, onChangeText);
    return React.createElement('input', { value, 'aria-label': label, readOnly: true });
  };
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: box, View: box },
    '../../../packages/contracts/src/workspace-normalizer': { normalizeWorkspaceManifest: () => manifest, assertWorkspaceManifestContext() {} },
    '../../../packages/contracts/src/workspace-ui-protocol': protocol,
    '../../../packages/contracts/src/result-presentation': presentations, '../../../packages/contracts/src/workspace-ui-navigation': navigation,
    '../auth/SessionProvider': { useSession: () => ({ user: { id: actor }, schoolId: school, scopeKey: 'live:assessment-fixture', environment: { mode: 'live' } }) },
    '../lib/query': { useApi: (path: string | null) => {
      if (!path) return {};
      requestPaths.push(path);
      if (path === '/api/v1/workspace') return { data: manifest };
      if (path.includes('/academic-reports/workspace/')) return { data: reports };
      if (path.includes('/academic-reports/batches/')) {
        if (detailState === 'loading') return { isPending: true };
        if (detailState === 'denied') return { isError: true, error: Object.assign(new Error('Fixture report permission denied'), { status: 403 }) };
        const report = reports.batches.find(item => path.includes(item.id))!;
        const detail: ReportBatchDetail = { batch: { ...report, class_section_id: reportClass, academic_year: '2026-27', generated_by: publisher,
          review_note: 'Private release review note', publication_note: '' }, students: [], subjects: [], components: [] };
        return { data: detail };
      }
      if (path.includes('/workspace/')) return { data: { mode: variant === 'manage' ? 'admin' : 'staff', assessments: fixtures } };
      if (path.includes('/academic-reports/')) {
        assert.equal(new URL(path, 'https://fixture.test').searchParams.get('student_id'), learner);
        if (progress && familyState === 'loading') return { isPending: true, dataUpdatedAt: 0 };
        return { data: { student: progress && familyState === 'family-denied' ? { ...student, id: publisher } : student,
          reports: progress && familyState !== 'family-withdrawn' ? [termReport] : [] }, dataUpdatedAt: 1 };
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
      return { data: { assessment: item, results: [learnerResult], publications: [], viewer_role: 'examiner' } };
    } },
    '../lib/api': { getApiOrigin: () => 'https://fixture.test', captureApiContext: () => ({ assertCurrent() {} }) },
    '../lib/back-policy': { sameCampusHref: (left: string, right: string) => left === right },
    '../lib/use-operation-context': { useOperationContext: () => () => () => {} },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ locked: false, run: () => assert.fail('Browse cannot dispatch a write') }) },
    '../lib/browser-temporal': {}, '../lib/assessment-schedule-amendments': {}, '../lib/assessment-operations': {},
    '../lib/assessment-authoring': { assessmentWorkspacePath: (id: string) => '/api/v1/schools/' + id + '/assessments/workspace/?academic_context=offering_v1' },
    '../lib/academic-report-context': reportContext, '../lib/academic-report-policy': reportPolicy, '../lib/report-attention': attention,
    '../lib/academic-report-command': {}, './ResourcesScreen': { DomainPages: box },
    './reports/useAcademicReportCommand': { useAcademicReportCommand: () => ({ locked: false, run: () => assert.fail('Browse cannot dispatch a write') }) },
    '../lib/use-report-attention': { useReportAttention: (proof: unknown) => { if (proof) alertUses.push('notification acknowledgement'); } },
    '../lib/workspace-ui-controls': controls, './assessments/AssessmentBrowseControls': browse, '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface },
    '../ui/icon-semantics': { iconForDestination: () => 'school' },
    '../ui/BackNavigation': { ScreenBack: button, useCampusNavigation: () => ({}), useScreenExitGuard() {} }, '../ui/Alert': { Alert: { alert: () => assert.fail('Must not trigger manual confirmation') } },
    '../ui/components': { Button: button, Empty: text, Field: field, Loading: () => text({ title: 'Loading' }), Notice: text, Page: text, Row: row, SearchField: field, Section: text },
    '../ui/DomainControls': { ChoiceMenu: box, ControlButton: button, Disclosure: text, Facts: box, InfoDisclosure: text, SegmentedControl: box },
    '../ui/theme': { useTheme: () => ({ colors: { muted: '#000' } }) },
    './reports/PrintMarksheetControls': { PrintMarksheetControls: box }, './reports/AcademicReportForms': { PolicyDetails: box },
    './AssessmentScheduleAmendmentScreen': {}, './AssessmentAuthoringScreen': {}, './AssessmentExamDayScreen': {}, './AssessmentEvidenceScreen': {},
    './assessments/AssessmentViews': { AssessmentPages: box, AssessmentResultRow: box, AssessmentStatus: box, PublishedResultRow: button,
      PublishedResultSummary: ({ value }: { value: string }) => text({ title: value }) },
  };
  const exports = {} as typeof import('../src/features/AssessmentsScreen');
  const reportExports = {} as typeof import('../src/features/ReportsScreen');
  const resolveImport = (name: string) => { assert.ok(name in mocks, 'Unexpected import: ' + name); return mocks[name]; };
  runInNewContext(compiled, { exports, URLSearchParams, require: resolveImport });
  mocks['./AssessmentsScreen'] = exports;
  if (reportScreen) runInNewContext(compiledReports, { exports: reportExports, URLSearchParams, require: resolveImport });
  const manualNavigate = (destination: string) => { href = destination; key = randomUUID(); };
  const render = async () => {
    await act(async () => root.render(href === initialHref ? text({ title: 'Attendance' }) :
      React.createElement(reportScreen ? reportExports.ReportsScreen : exports.AssessmentsScreen, { href, onNavigate: manualNavigate })));
    runtime.sync();
  };
  runtime.registerNavigator((next, _signal, commit) => { commit(); manualNavigate(next); },
    (id, route) => navigation.workspaceUiOpenMatchesHref(id, route, catalog), () => catalog);
  let lease = runtime.capture()!;
  const admit = (command: WorkspaceUiCommand, studentId = staff ? undefined : learner) =>
    runtime.prepareCapabilityStep(command, lease, scopeHash, studentId, staffReports ? '3' : undefined);
  const inspect = () => admit({ id: randomUUID(), kind: 'inspect', feature })!.execute();
  try {
    await render();
    await exercise({
      document: dom.window.document, runtime, render, href: () => href, requestPaths,
      async open() {
        const opening = admit({ id: randomUUID(), kind: 'open', feature, href: baseHref })!.execute();
        await render();
        assert.equal((await opening).outcome.status, 'verified');
      },
      inspect,
      prepare: command => admit({ ...command, id: randomUUID(), kind: 'act', feature })!,
      async update(change) {
        if (change === 'retake') { runtime.takeOver(); lease = runtime.capture()!; }
        else if (change.startsWith('family-')) familyState = change;
        else detailState = change;
        await render();
      },
      async fill(label, value) { assert.ok(inputs.has(label)); await act(async () => inputs.get(label)!(value)); },
      alertUses,
    });
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    Object.assign(globalThis, previous);
  }
}

test('mounted assessment browsing waits for exact read-only detail and protects local edits', async () => {
  await withMounted('staff', async host => {
    await host.open();
    let basis = (await host.inspect()).workspace!;
    assert.equal(basis.controls.filter(control => control.kind === 'row').length, 10);
    const next = host.prepare({ controlId: 'next-assessment-page', observationRevision: basis.revision });
    let running!: ReturnType<typeof next.execute>;
    await act(async () => { running = next.execute(); });
    assert.match((await running).workspace!.controls.find(control => control.id === 'assessment-list')!.value as string, /Page 2 of 2/);
    basis = (await host.inspect()).workspace!;
    const toggle = host.prepare({ controlId: 'toggle-assessment-search', observationRevision: basis.revision });
    await act(async () => { running = toggle.execute(); });
    basis = (await running).workspace!;
    const stale = host.prepare({ controlId: 'assessment-search', observationRevision: basis.revision, value: 'Overwrite manual text' });
    await host.fill('Find an assessment', testTitle);
    assert.equal((await stale.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(host.document.querySelector('input[aria-label="Find an assessment"]')?.getAttribute('value'), testTitle);
    basis = (await host.inspect()).workspace!;
    assert.doesNotMatch(JSON.stringify(basis), /Fixture Algebra Quiz/);
    const queued = host.prepare({ controlId: 'assessment-row-1', observationRevision: basis.revision });
    await host.update('retake');
    assert.equal((await queued.execute()).outcome.status, 'stopped');
    assert.equal(host.href(), staffHref);
    basis = (await host.inspect()).workspace!;
    const press = host.prepare({ controlId: 'assessment-row-1', observationRevision: basis.revision });
    const opening = press.execute();
    await host.render();
    assert.equal(host.runtime.ready(staffFeatureId), false);
    assert.match(host.href(), /projection_only=1/);
    await host.update('loaded');
    const detail = await opening;
    assert.equal(detail.outcome.status, 'verified');
    assert.notEqual(detail.outcome.after?.owner.instance, press.source.owner.instance);
    assert.ok(host.requestPaths.some(path => path.endsWith('/' + fixtures[0]!.id + '/?projection_only=1')));
    assert.doesNotMatch(JSON.stringify(detail), /Private coordinator instructions|Private Learner/);
    basis = detail.workspace!;
    const back = host.prepare({ controlId: 'back-to-assessments', observationRevision: basis.revision });
    await host.fill('Workflow note', 'Keep this private assessment draft');
    assert.equal((await back.execute()).outcome.status, 'blocked_before_dispatch');
    basis = (await host.inspect()).workspace!;
    assert.equal(basis.controls.find(control => control.id === 'back-to-assessments')?.enabled, false);
    assert.doesNotMatch(JSON.stringify(basis), /Keep this private assessment draft/);
    assert.match(host.href(), /assessment=/);
    assert.ok(host.document.body.textContent?.includes(testTitle));
    assert.equal(host.alertUses.length, 0);
  });
});

test('mounted family list opens only the current learner’s exact publication and hides private results', async () => {
  await withMounted('family', async host => {
    await host.update('family-ready');
    await host.open();
    const listing = (await host.inspect()).workspace!;
    assert.equal(listing.controls.find(control => control.id === 'published-assessment-1')?.enabled, true);
    assert.doesNotMatch(JSON.stringify(listing), /Fixture Algebra Quiz|Private Learner|94[.]67/);
    const stale = host.prepare({ controlId: 'published-assessment-1', observationRevision: listing.revision });
    await host.update('family-denied');
    assert.equal((await stale.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(host.href(), familyHref);
    await host.update('family-ready');
    const fresh = (await host.inspect()).workspace!;
    const press = host.prepare({ controlId: 'published-assessment-1', observationRevision: fresh.revision });
    const opening = press.execute();
    await host.render();
    const detail = await opening;
    assert.equal(detail.outcome.status, 'verified');
    assert.notEqual(detail.outcome.after?.owner.instance, press.source.owner.instance);
    assert.equal(new URL(host.href(), 'https://fixture.test').searchParams.get('publication_id'), release);
    assert.match(host.document.body.textContent ?? '', /Private learner feedback/);
    assert.doesNotMatch(JSON.stringify(detail), /Private learner feedback|94[.]67|Private Learner|Fixture Algebra Quiz/);
    assert.equal(host.alertUses.length, 0);
    await host.update('family-withdrawn');
    assert.equal((await host.inspect()).outcome.status, 'blocked_before_dispatch');
  });
});

test('mounted Reports opens an exact staff release from a paged list and preserves a manual review note', async () => {
  await withMounted('staff-reports', async host => {
    await host.open();
    let basis = (await host.inspect()).workspace!;
    assert.equal(basis.controls.filter(control => control.kind === 'row').length, 8);
    assert.doesNotMatch(JSON.stringify(basis), /Fixture term report|Fixture class/);
    const previous = host.prepare({ controlId: 'next-release-page', observationRevision: basis.revision });
    let changing!: ReturnType<typeof previous.execute>;
    await act(async () => { changing = previous.execute(); });
    const paged = await changing;
    assert.equal(paged.outcome.status, 'verified');
    basis = paged.workspace!;
    assert.match(basis.controls.find(control => control.id === 'release-list')?.value as string, /Page 2 of 2/);
    const press = host.prepare({ controlId: 'release-row-1', observationRevision: basis.revision });
    const opening = press.execute();
    await host.render();
    assert.equal(host.runtime.ready('reports.remarks'), false);
    const detailHref = new URL(host.href(), 'https://fixture.test');
    const selected = reports.batches[8]!;
    assert.equal(detailHref.searchParams.get('batch'), selected.id);
    assert.equal(detailHref.searchParams.get('release_page'), '2');
    await host.update('loaded');
    const opened = await opening;
    assert.equal(opened.outcome.status, 'verified');
    assert.notEqual(opened.outcome.after?.owner.instance, press.source.owner.instance);
    assert.ok(host.requestPaths.some(path => path.endsWith('/academic-reports/batches/' + selected.id + '/')));
    assert.doesNotMatch(JSON.stringify(opened.workspace), /Private release review note|Fixture term report/);
    const back = host.prepare({ controlId: 'back-to-releases', observationRevision: opened.workspace!.revision });
    const retained = host.prepare({ controlId:'release-review-note',observationRevision:opened.workspace!.revision,value:'Assistant queued note' });
    assert.equal(opened.workspace?.controls.find(control => control.id==='release-review-note')?.enabled,true);
    const note = 'Unsent private note';
    await host.fill('Required review or publication note', note);
    assert.equal((await retained.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal((await back.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(host.document.querySelector('input[aria-label="Required review or publication note"]')?.getAttribute('value'), note);
    const draft = (await host.inspect()).workspace!;
    assert.equal(draft.controls.find(control => control.id === 'back-to-releases')?.enabled, false);
    assert.equal(draft.controls.find(control => control.id === 'release-review-note')?.enabled, false);
    assert.equal(draft.controls.find(control => control.id === 'review-report-release')?.enabled, false);
    assert.doesNotMatch(JSON.stringify(draft), /Unsent private note/);
    assert.equal(host.href(), detailHref.pathname + detailHref.search);
    assert.deepEqual(host.alertUses, []);
    await host.fill('Required review or publication note', '');
    const clear = (await host.inspect()).workspace!;
    const returnToList = host.prepare({ controlId: 'back-to-releases', observationRevision: clear.revision });
    const returning = returnToList.execute();
    await host.render();
    const returned = await returning;
    assert.equal(returned.outcome.status, 'verified');
    assert.match(host.href(), /release_page=2$/);
    const filter = host.prepare({ controlId: 'release-status', value: 'reviewed', observationRevision: returned.workspace!.revision });
    let filtering!: ReturnType<typeof filter.execute>;
    await act(async () => { filtering = filter.execute(); });
    await host.render();
    const reviewed = await filtering;
    assert.equal(reviewed.outcome.status, 'verified');
    assert.match(host.href(), /status=reviewed$/);
    assert.match(reviewed.workspace?.controls.find(control => control.id === 'release-list')?.value as string, /4 matching releases. Page 1 of 1/);
  });
});

test('mounted Progress opens an exact family term report without acknowledging an alert or exposing results', async () => {
  await withMounted('progress', async host => {
    await host.update('family-ready');
    await host.open();
    const list = (await host.inspect()).workspace!;
    assert.equal(list.controls.find(control => control.id === 'term-report-1')?.enabled, true);
    assert.equal(list.controls.some(control => control.id.startsWith('published-assessment')), false);
    assert.doesNotMatch(JSON.stringify(list), /Fixture progress card|Private Learner|92[.]15/);
    const change = host.prepare({ controlId: 'result-kind', value: 'term', observationRevision: list.revision });
    let filtered!: ReturnType<typeof change.execute>;
    await act(async () => { filtered = change.execute(); });
    const filteredResult = await filtered;
    assert.equal(filteredResult.outcome.status, 'verified');
    const stale = host.prepare({ controlId: 'term-report-1', observationRevision: filteredResult.workspace!.revision });
    const baseHref = host.href();
    await host.update('family-denied');
    assert.equal((await stale.execute()).outcome.status, 'blocked_before_dispatch');
    assert.equal(host.href(), baseHref);
    await host.update('family-ready');
    const fresh = (await host.inspect()).workspace!;
    const press = host.prepare({ controlId: 'term-report-1', observationRevision: fresh.revision });
    const opening = press.execute();
    await host.render();
    const detail = await opening;
    assert.equal(detail.outcome.status, 'verified');
    assert.notEqual(detail.outcome.after?.owner.instance, press.source.owner.instance);
    const query = new URL(host.href(), 'https://fixture.test').searchParams;
    assert.equal(query.get('report_batch_id'), termReport.batch_id);
    assert.equal(query.get('student_id'), learner);
    assert.equal(query.get('result_kind'), 'term');
    assert.match(host.document.body.textContent ?? '', /Private term progress note/);
    assert.doesNotMatch(JSON.stringify(detail), /Private term progress note|92[.]15|Private Learner|Fixture progress card/);
    assert.deepEqual(host.alertUses, []);
    await host.update('family-withdrawn');
    assert.equal((await host.inspect()).outcome.status, 'blocked_before_dispatch');
  });
});

test('a manual assessment row still opens the ordinary detail with no Assistant owner', async () => {
  await withMounted('staff', async host => {
    await host.open();
    await host.update('loaded');
    const ordinaryRow = Array.from(host.document.querySelectorAll('button')).find(button => button.textContent?.includes(testTitle));
    assert.ok(ordinaryRow);
    await act(async () => ordinaryRow.click());
    await host.render();
    assert.ok(host.requestPaths.some(path => path.endsWith('/' + fixtures[0]!.id + '/')));
    assert.doesNotMatch(host.href(), /projection_only/);
    assert.equal(host.runtime.activeCapability(scopeHash), undefined);
    assert.match(host.document.body.textContent ?? '', /Private coordinator instructions/);
  });
});

test('management and self-result variants mount their separate routes with the same browse adapters', async () => {
  await withMounted('manage', async host => {
    await host.open();
    const inspection = await host.inspect();
    assert.equal(inspection.outcome.status, 'verified');
    assert.equal(inspection.outcome.after?.owner.definition.variant, 'manage');
    assert.equal(host.href(), '/areas/assessments/manage');
    assert.match(host.document.body.textContent ?? '', /Plan assessment/);
    assert.doesNotMatch(JSON.stringify(inspection.workspace), /Plan assessment|Create assessment cycle/);
  });
  await withMounted('self', async host => {
    await host.update('family-ready');
    await host.open();
    const inspection = await host.inspect();
    assert.equal(inspection.outcome.status, 'verified');
    assert.equal(inspection.outcome.after?.owner.definition.variant, 'self');
    assert.match(host.href(), /scope=self/);
    assert.equal(inspection.workspace?.controls.find(control => control.id === 'published-assessment-1')?.enabled, true);
  });
});
