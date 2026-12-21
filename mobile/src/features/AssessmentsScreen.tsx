import { AssessmentMarksCsv } from './AssessmentMarksCsv';
import { AssessmentDraftDetailsEditor } from './AssessmentDraftDetailsEditor';
import { AssessmentCycleManager } from './AssessmentCycleManager';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { countLabel, workspaceDateLabel, workspaceEvidenceTimestampLabel } from '../lib/workspace-labels';
import { assessmentContextLabel, assessmentResultsSummary } from '../lib/assessment-presentation';
import { AssessmentScheduleAmendmentScreen } from './AssessmentScheduleAmendmentScreen';
import { formatCampusDateTime } from '../lib/browser-temporal';
import { mayAmendExamSchedule } from '../lib/assessment-schedule-amendments';
import { iconForDestination } from '../ui/icon-semantics';
import { useOperationContext } from '../lib/use-operation-context';
import { assessmentWorkspacePath, examRoomLocationLabel } from '../lib/assessment-authoring';
import { TemporalField } from '../ui/TemporalField';
import { ClassTestTimingFields } from './assessments/ClassTestTimingFields';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Alert } from '../ui/Alert';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import type { AssessmentDetail as Detail, AssessmentWorkspace, FamilyResults as FamilyResultsWire, OwnAssessmentResults } from '../../../packages/contracts/src/assessments';
import type { FamilyReportCards, OwnReportCards } from '../../../packages/contracts/src/academic-reports';
import { assessmentPrimaryResult, creditNumber, policyDescription, reportPrimaryResult, resultNumber } from '../../../packages/contracts/src/result-presentation';
import { useSession } from '../auth/SessionProvider';
import { captureApiContext, getApiOrigin } from '../lib/api';
import { sameCampusHref } from '../lib/back-policy';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useApi } from '../lib/query';
import { academicOfferingHref } from '../lib/academic-report-context';
import { assessmentResultRelationships, reportRelationshipKey, resolveAssessmentResultRelationship } from '../lib/academic-report-policy';
import { publishedOwnReportAttentionProof, publishedReportAttentionProof } from '../lib/report-attention';
import { useReportAttention } from '../lib/use-report-attention';
import { Button, Empty, Field, LinkButton, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, InfoDisclosure } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';
import { PrintMarksheetControls, PrintTranscriptControls } from './reports/PrintMarksheetControls';
import { PolicyDetails } from './reports/AcademicReportForms';
import { AssessmentAuthoringScreen } from './AssessmentAuthoringScreen';
import { AssessmentExamDay } from './AssessmentExamDayScreen';
import { AssessmentEvidenceScreen } from './AssessmentEvidenceScreen';
import { assessmentDraftTimeInput,assessmentLifecycleInput,assessmentOperationAcceptedPath,assessmentOperationSaved,assessmentResultsInput } from '../lib/assessment-operations';
import { AssessmentPages, AssessmentResultRow, AssessmentStatus, PublishedResultRow, PublishedResultSummary } from './assessments/AssessmentViews';

type Props = { href: string; onNavigate: (href: string) => void };
type ResultDraft = { result_id: string; outcome: string; marks: string; grade: string; feedback: string; expected_revision: number; reason: string };
const queryOf = (href: string) => new URLSearchParams(href.split('?')[1] ?? '');
function hrefWith(href: string, values: Record<string, string>) { const q = queryOf(href); for (const [key, value] of Object.entries(values)) { if (value) q.set(key, value); else q.delete(key); } return `${href.split('?')[0]}${q.size ? `?${q}` : ''}`; }
function initialPage(value: string | null) { const page = Number(value); return Number.isSafeInteger(page) && page > 0 ? page : 1; }
const nice = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'The action was not confirmed.';
const assessmentStatuses = ['all', 'draft', 'scheduled', 'marking', 'submitted', 'moderated', 'published', 'cancelled'];
const assessmentStatusLabel = (value: string) => value === 'all' ? 'All assessments' : value === 'submitted' ? 'To review' : value === 'moderated' ? 'Ready to publish' : nice(value);
export function nativeAssessmentMark(value: string, maximum: string) {
  const parsed = value.trim();
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(parsed)) throw new Error('Enter valid marks with at most two decimal places.');
  const number = Number(parsed), limit = Number(maximum);
  if (!Number.isFinite(limit) || limit <= 0 || number > limit) throw new Error('Marks must be within this assessment’s maximum.');
  return number;
}

export function AssessmentsScreen(props: Props) {
  const { schoolId, scopeKey, user, environment } = useSession();
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const manifestQuery = useApi<unknown>(schoolId ? '/api/v1/workspace' : null);
  const manifest = useMemo(() => { try { if (!manifestQuery.data || !schoolId || !user) return null; const value = normalizeWorkspaceManifest(manifestQuery.data); assertWorkspaceManifestContext(value, { actorUserId: user.id, institutionId: schoolId, environment }); return value; } catch { return null; } }, [manifestQuery.data, schoolId, user?.id, environment]);
  if (!schoolId) return <Page title="Assessments"><Empty title="Choose a campus" /></Page>;
  if (manifestQuery.isPending) return <Page title="Assessments"><Loading /></Page>;
  if (manifestQuery.isError || !manifest) return <Page title="Assessments"><Empty title="Assessment access could not be confirmed" message={manifestQuery.error?.message} onRetry={() => void manifestQuery.refetch()} /></Page>;
  const surfaces = manifest.areas.find(area => area.key === 'assessments')?.surfaces ?? [], q = queryOf(props.href), path = props.href.split('?')[0];
  if (path === '/areas/assessments' && surfaces.some(item => item.key === 'manage')) {
    return <AssignedAssessments key={`${scopeKey}:landing`} {...props} href={`/areas/assessments/manage${q.size ? `?${q}` : ""}`} schoolId={schoolId} landingLinks={surfaces.filter(item => item.key !== 'manage')} />;
  }
  if (path === '/areas/assessments') return <Page title="Assessments">{surfaces.length ? <ListGroup inset>{surfaces.map((surface, index) => <Row key={surface.key} variant="plain" separator={index > 0} title={surface.label} detail={surface.description} icon={iconForDestination(surface.href)} iconDestination={surface.href} attentionHref={academicOfferingHref(surface.href, props.href)} onPress={() => props.onNavigate(academicOfferingHref(surface.href, props.href))} />)}</ListGroup> : <Empty title="No assessment work is currently available" />}</Page>;
  if (path.endsWith('/results') || path === '/areas/results') {
    const resultHref = path === '/areas/results' ? `/areas/assessments/results${q.size ? `?${q}` : ''}` : props.href;
    const options = assessmentResultRelationships(manifest), relationship = resolveAssessmentResultRelationship(manifest, resultHref), explicit = q.has('scope') || q.has('student_id') || q.has('person_id');
    if (relationship) return <NativeFamilyResults locale={locale} timeZone={manifest.context.time_zone ?? undefined} key={`${scopeKey}:${reportRelationshipKey(relationship)}`} {...props} href={resultHref} schoolId={schoolId} {...(relationship.kind === 'mine' ? { personId: relationship.personId } : { studentId: relationship.studentId })} label={relationship.label} relationships={options.map(option => ({ value: reportRelationshipKey(option), label: option.label, href: option.href }))} />;
    return <Page title="Results">{!explicit && options.length ? <Section title="Whose results?">{options.map(option => <Row key={reportRelationshipKey(option)} title={option.label} icon={iconForDestination(option.href)} iconDestination={option.href} attentionHref={academicOfferingHref(option.href, props.href)} onPress={() => props.onNavigate(academicOfferingHref(option.href, props.href))} />)}</Section> : <Empty title="This result account is unavailable" message="The exact selected learner is no longer in your current relationships." />}<ScreenBack title="Back to assessments" fallbackHref={'/areas/assessments'} /></Page>;
  }
  const surface = path.endsWith('/manage') ? 'manage' : path.endsWith('/assigned') ? 'assigned' : '';
  if (!surface || !surfaces.some(item => item.key === surface)) return <Page title="Assessments"><Empty title="This assessment workspace is unavailable" /><ScreenBack title="Back to assessments" fallbackHref={'/areas/assessments'} /></Page>;
  return <AssignedAssessments key={`${scopeKey}:${surface}`} {...props} schoolId={schoolId} />;
}

export function NativeFamilyResults({ locale, timeZone, href, onNavigate, schoolId, studentId, personId, label, owningArea = 'assessments', relationships }: Props & { locale?: string | null; timeZone?: string; schoolId: string; studentId?: string; personId?: string; label: string; owningArea?: 'reports' | 'assessments'; relationships?: Array<{ value: string; label: string; href: string }> }) {
  const q = queryOf(href), assessmentId = q.get('assessment_id'), publicationId = q.get('publication_id'), reportId = q.get('report_batch_id');
  const target = personId && !studentId ? { personId } : studentId && !personId ? { studentId } : null;
  const suffix = target ? target.personId !== undefined ? `mine/?${new URLSearchParams({ person_id: target.personId })}` : `family/?${new URLSearchParams({ student_id: target.studentId })}` : null;
  const results = useApi<FamilyResultsWire | OwnAssessmentResults>(suffix ? `/api/v1/schools/${encodeURIComponent(schoolId)}/assessments/${suffix}` : null);
  const reports = useApi<FamilyReportCards | OwnReportCards>(suffix ? `/api/v1/schools/${encodeURIComponent(schoolId)}/academic-reports/${suffix}` : null);
  const [search, setSearch] = useState(q.get('result_search') ?? ''), [page, setPage] = useState(() => initialPage(q.get('result_page')));
  const [searchOpen, setSearchOpen] = useState(Boolean(q.get('result_search')));
  const [requestedYear, setYear] = useState(q.get('result_year') ?? '');
  const [kind, setKind] = useState(q.get('result_kind') === 'term' || q.get('result_kind') === 'assessment' ? q.get('result_kind')! : 'all');
  const resultData = results.data && Array.isArray(results.data.results) && (personId ? 'learner' in results.data && results.data.learner?.person_id === personId && results.data.learner.learner_id === personId : 'student' in results.data && results.data.student?.id === studentId) ? results.data : undefined;
  const reportData = reports.data && Array.isArray(reports.data.reports) && (personId ? 'learner' in reports.data && reports.data.learner?.person_id === personId && reports.data.learner.learner_id === personId : 'student' in reports.data && reports.data.student?.id === studentId) ? reports.data : undefined;
  const learner = resultData ? 'learner' in resultData ? resultData.learner : resultData.student : reportData ? 'learner' in reportData ? reportData.learner : reportData.student : undefined;
  const currentClass = resultData && 'student' in resultData ? resultData.student.class_name : null;
  const resultUnavailable = results.isError || !!results.data && !resultData, reportUnavailable = reports.isError || !!reports.data && !reportData;
  const invalidSelection = !target || !!personId && (q.get('scope') !== 'mine' || q.get('person_id') !== personId || q.has('student_id')) || !!studentId && (q.has('person_id') || q.has('student_id') && q.get('student_id') !== studentId || q.get('scope') === 'mine') || ['assessment_id', 'publication_id', 'report_batch_id', 'student_id', 'person_id', 'scope'].some(key => q.getAll(key).length > 1) || ['assessment_id', 'publication_id', 'report_batch_id'].some(key => q.has(key) && !q.get(key)) || !!(assessmentId || publicationId) && (!assessmentId || !publicationId || !!reportId);
  const exactResult = !resultUnavailable ? resultData?.results.find(result => result.id === assessmentId && result.publication_id === publicationId) : undefined;
  const exactReport = !reportUnavailable ? reportData?.reports.find(report => report.batch_id === reportId) : undefined;
  const years = [...new Set([...(resultUnavailable ? [] : resultData?.results.map(result => result.academic_year) ?? []), ...(reportUnavailable ? [] : reportData?.reports.map(report => report.academic_year) ?? [])])].filter(Boolean).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const year = requestedYear === 'all' || years.includes(requestedYear) ? requestedYear : exactReport?.academic_year ?? exactResult?.academic_year ?? years[0] ?? 'all';
  const needle = search.trim().toLocaleLowerCase();
  const visibleReports = reportUnavailable ? [] : reportData?.reports.filter(report => (year === 'all' || report.academic_year === year) && (!needle || [report.scheme_name, report.term_name, report.academic_year, ...report.subjects.map(subject => subject.subject_name)].some(value => value.toLocaleLowerCase().includes(needle)))) ?? [];
  const visibleResults = resultUnavailable ? [] : resultData?.results.filter(result => (year === 'all' || result.academic_year === year) && (!needle || [result.title, result.subject_name, result.cycle_name, result.term_name, result.academic_year, nice(result.assessment_kind)].some(value => value.toLocaleLowerCase().includes(needle)))) ?? [];
  const records = [...(kind === 'term' ? [] : visibleResults.filter(result => kind === 'assessment' || !visibleReports.some(report => report.subjects.some(subject => subject.assessment_ids?.includes(result.id)))).map(result => ({ key: `assessment:${result.publication_id}:${result.id}`, title: result.title, detail: `${result.term_name} · ${result.academic_year}`, publishedAt: result.published_at, result }))), ...(kind === 'assessment' ? [] : visibleReports.map(report => ({ key: `report:${report.batch_id}`, title: report.scheme_name, detail: `${report.term_name} · ${report.academic_year}`, publishedAt: report.published_at, report })))].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const pages = Math.max(1, Math.ceil(records.length / 10)), currentPage = Math.min(page, pages), selected = !!(assessmentId || publicationId || reportId);
  const resultPrimary = exactResult ? assessmentPrimaryResult(exactResult) : null, reportPrimary = exactReport ? reportPrimaryResult(exactReport) : null;
  const attentionProof = invalidSelection ? null : personId ? publishedOwnReportAttentionProof(href, personId, !resultUnavailable && resultData && 'learner' in resultData ? resultData : undefined, !reportUnavailable && reportData && 'learner' in reportData ? reportData : undefined)
    : publishedReportAttentionProof(href, studentId!, !resultUnavailable && resultData && 'student' in resultData ? resultData : undefined, !reportUnavailable && reportData && 'student' in reportData ? reportData : undefined);
  useReportAttention(attentionProof, Math.max(results.dataUpdatedAt, reports.dataUpdatedAt), onNavigate);
  const changeYear = (value: string) => { setYear(value); setPage(1); };
  const changeKind = (value: string) => { setKind(value); setPage(1); };
  const changeSearch = (value: string) => { setSearch(value); setPage(1); };
  const toggleSearch = () => { if (searchOpen) changeSearch(''); setSearchOpen(!searchOpen); };
  const yearChoices = [{ value: 'all', label: 'All years' }, ...years.map(value => ({ value, label: value }))];
  const kindChoices = [{ value: 'all', label: 'All results' }, { value: 'term', label: 'Term reports' }, { value: 'assessment', label: 'Assessments' }];
  const pageRecords = (value: number) => records.slice((value - 1) * 10, value * 10);
  const backDestination = hrefWith(href, { assessment_id: '', publication_id: '', report_batch_id: '', attention_notification_id: '' });
  const resultDestination = (id: string, release: string, keepSearch: boolean) => hrefWith(href, {
    result_year: year, result_kind: kind, result_search: keepSearch ? search : '', result_page: String(currentPage),
    assessment_id: id, publication_id: release, report_batch_id: '',
  });
  const launchResult = <T,>(id: string, release: string, navigate: (destination: string) => T, keepSearch: boolean) =>
    navigate(resultDestination(id, release, keepSearch));
  const reportDestination = (id: string, keepSearch: boolean) => hrefWith(href, {
    result_year: year, result_kind: kind, result_search: keepSearch ? search : '', result_page: String(currentPage),
    report_batch_id: id, assessment_id: '', publication_id: '',
  });
  const launchReport = <T,>(id: string, navigate: (destination: string) => T, keepSearch: boolean) => navigate(reportDestination(id, keepSearch));
  if (invalidSelection) return <Page title="Results & progress"><ScreenBack fallbackHref={`/areas/${owningArea}`} title={`Back to ${owningArea}`} /><Empty title="This published selection is invalid" message="Choose one exact report or assessment publication. No different publication was selected." /></Page>;
  return <Page title={exactResult?.title ?? exactReport?.scheme_name ?? 'Results'} subtitle={learner ? `${learner.first_name} ${learner.last_name}${currentClass ? ` · ${currentClass}` : ''}` : label} refreshing={results.isRefetching || reports.isRefetching} onRefresh={() => { void results.refetch(); void reports.refetch(); }}>
    <ScreenBack fallbackHref={selected ? backDestination : `/areas/${owningArea}`} title={selected ? 'Back to results' : `Back to ${owningArea}`} />
    {q.has('attention_notification_id') && selected && !attentionProof && !(reportId ? reports.isPending : results.isPending) ? <Notice tone="warning" message="This published result no longer matches the alert. It was not marked as opened." /> : null}
    {!selected && relationships && relationships.length > 1 ? <ChoiceMenu label="Learner" value={`${q.get('scope')}:${personId ?? studentId}`} options={relationships} onChange={value => { const option = relationships.find(item => item.value === value); if (option) onNavigate(option.href); }} /> : null}
    {selected ? (reportId ? reports.isPending : results.isPending) ? <Loading /> : exactResult && resultPrimary ? <>
      <PublishedResultSummary label={resultPrimary.label} value={resultPrimary.value} secondary={resultPrimary.secondary ? `Grade ${resultPrimary.secondary}` : nice(exactResult.outcome)} />
      <PrintMarksheetControls schoolId={schoolId} {...target} selection={{ kind: 'assessment', assessmentId: exactResult.id, publicationId: exactResult.publication_id }} />
      <Facts items={[{ label: 'Subject', value: exactResult.subject_name }, { label: 'Term', value: `${exactResult.term_name} · ${exactResult.academic_year}` }]} />
      {exactResult.feedback ? <Section title="Remarks"><Row title="Teacher" detail={exactResult.feedback} variant="plain" /></Section> : null}
      <InfoDisclosure title="Record details"><Facts items={[{ label: 'Release', value: String(exactResult.sequence) }, { label: 'Published', value: workspaceEvidenceTimestampLabel(exactResult.published_at, 'UTC') }, { label: 'Cycle', value: exactResult.cycle_name }, { label: exactResult.context_kind === 'learning_offering' ? 'Course' : 'Class', value: exactResult.class_name ?? 'Not recorded' }]} />{exactResult.result_policy ? <Row title={exactResult.result_policy.name} detail={`Version ${exactResult.result_policy.version} · ${policyDescription(exactResult.result_policy)}`} variant="plain" /> : null}</InfoDisclosure>
    </> : exactReport && reportPrimary ? <>
      <PublishedResultSummary label={reportPrimary.label} value={exactReport.outcome === 'withheld' ? 'Withheld' : reportPrimary.value} secondary={[exactReport.outcome !== 'withheld' && reportPrimary.secondary ? `Grade ${reportPrimary.secondary}` : '', nice(exactReport.outcome), exactReport.sequence > 1 ? 'Corrected release' : ''].filter(Boolean).join(' · ')} />
      <PrintMarksheetControls schoolId={schoolId} {...target} selection={{ kind: 'report', batchId: exactReport.batch_id }} />
      <Facts items={[{ label: 'Term', value: `${exactReport.term_name} · ${exactReport.academic_year}` }, { label: 'Subjects', value: `${exactReport.subjects.filter(subject => subject.outcome === 'complete').length} of ${exactReport.subjects.length} complete` }, ...(exactReport.cgpa != null ? [{ label: 'CGPA', value: exactReport.outcome === 'withheld' ? 'Withheld' : resultNumber(exactReport.cgpa, exactReport.result_policy) }] : [])]} />
      {exactReport.gpa_unavailable_reason || exactReport.cgpa_unavailable_reason ? <Notice message={`Calculation unavailable: ${nice(exactReport.cgpa_unavailable_reason ?? exactReport.gpa_unavailable_reason ?? '')}. Missing results were not converted to zero.`} /> : null}
      <Section title="Subjects"><ListGroup inset>{exactReport.subjects.map((subject, index) => <Row key={subject.id} variant="plain" separator={index > 0} title={subject.subject_name} detail={subject.outcome === 'withheld' || exactReport.outcome === 'withheld' ? 'Withheld' : [subject.course_code || null, subject.grade || null, !['grade', 'gpa'].includes(exactReport.result_policy?.configuration.result_format ?? '') && subject.percentage != null ? `${resultNumber(subject.percentage, exactReport.result_policy)}%` : null, exactReport.result_policy?.configuration.result_format === 'gpa' && subject.grade_points != null ? `${resultNumber(subject.grade_points, exactReport.result_policy)} grade points` : null, subject.credits != null ? `${creditNumber(subject.credits)} credits` : null, subject.passed === false ? 'Below pass' : subject.outcome !== 'complete' ? nice(subject.outcome) : null].filter(Boolean).join(' · ')} />)}</ListGroup></Section>
      {exactReport.class_teacher_comment || exactReport.principal_comment ? <Section title="Remarks">{exactReport.class_teacher_comment ? <Row title="Class teacher" detail={exactReport.class_teacher_comment} variant="plain" /> : null}{exactReport.principal_comment ? <Row title="Principal" detail={exactReport.principal_comment} variant="plain" /> : null}</Section> : null}
      <InfoDisclosure title="Record details"><Facts items={[{ label: 'Release', value: String(exactReport.sequence) }, { label: 'Published', value: workspaceEvidenceTimestampLabel(exactReport.published_at, 'UTC') }, ...(exactReport.class_section_id === null ? [] : [{ label: 'Class', value: exactReport.class_name ?? 'Not recorded' }])]} />{exactReport.correction_reason ? <Row title="Correction reason" detail={exactReport.correction_reason} variant="plain" /> : null}{exactReport.result_policy ? <><Row title={exactReport.result_policy.name} detail={`Version ${exactReport.result_policy.version} · ${policyDescription(exactReport.result_policy)}`} variant="plain" /><PolicyDetails configuration={exactReport.result_policy.configuration} />{exactReport.outcome !== 'withheld' ? exactReport.cumulative_sources?.map((source, index) => <Row key={index} title={source.course_code} detail={`Term ${source.term_index} · ${creditNumber(source.credits)} credits · ${source.outcome === 'withheld' || exactReport.subjects.some(subject => subject.id === source.report_subject_id && subject.outcome === 'withheld') ? 'Withheld' : `${source.grade_points == null ? 'Unknown' : resultNumber(source.grade_points, exactReport.result_policy)} points`} · ${source.included ? 'Included' : 'Superseded attempt'} · ${nice(source.outcome)} · Release ${source.batch_id.slice(0, 8).toUpperCase()}`} variant="plain" />) : null}</> : null}</InfoDisclosure>
    </> : <Empty title="This published result is unavailable" message={(reportId ? reports.error?.message : results.error?.message) ?? 'The exact publication no longer matches an available result. No different publication was selected.'} onRetry={() => { void results.refetch(); void reports.refetch(); }} /> : <>
      {resultUnavailable ? <Empty title="Assessment results could not load" message={results.error?.message ?? 'The returned learner does not match this exact result account.'} onRetry={() => void results.refetch()} /> : null}{reportUnavailable ? <Empty title="Term reports could not load" message={reports.error?.message ?? 'The returned learner does not match this exact report account.'} onRetry={() => void reports.refetch()} /> : null}
      {!reportUnavailable && !!reportData?.reports.length ? <InfoDisclosure title="Export academic transcript">
        <PrintTranscriptControls schoolId={schoolId} {...target} />
      </InfoDisclosure> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ChoiceMenu label="Academic year" value={year} options={yearChoices} onChange={changeYear} /><ChoiceMenu label="Result type" value={kind} options={kindChoices} onChange={changeKind} /><LinkButton title={searchOpen ? 'Close search' : 'Search'} expanded={searchOpen} onPress={toggleSearch} /></View>
      {searchOpen ? <SearchField label="Find a result" value={search} onChangeText={changeSearch} placeholder="Subject, assessment or report" /> : null}
      {results.isPending && reports.isPending ? <Loading /> : records.length ? <Section title={`${records.length} published ${records.length === 1 ? 'result' : 'results'}`}>{pageRecords(currentPage).map(record => {
        const result = 'result' in record ? record.result : undefined, report = 'report' in record ? record.report : undefined;
        const primary = result ? assessmentPrimaryResult(result) : reportPrimaryResult(report!);
        return <PublishedResultRow key={record.key} title={record.title} type={report ? 'Term report' : result!.subject_name} detail={record.detail} published={`Published ${workspaceDateLabel(record.publishedAt, { locale, timeZone })}${(result?.sequence ?? report?.sequence ?? 1) > 1 ? ' · Corrected' : ''}`} value={report?.outcome === 'withheld' ? 'Withheld' : primary.value} secondary={report?.outcome === 'withheld' ? undefined : primary.label === 'SGPA' || primary.label === 'Grade points' ? primary.label : primary.secondary ? `Grade ${primary.secondary}` : undefined} onPress={() => result ? launchResult(result.id, result.publication_id, onNavigate, true) : launchReport(report!.batch_id, onNavigate, true)} />;
      })}</Section> : !results.isPending && !reports.isPending ? <Empty title={search || year !== 'all' || kind !== 'all' ? 'No matching results' : 'No published results here'} message={search || kind !== 'all' ? 'Try another year, result type or search.' : 'Results appear after the campus publishes them.'} /> : <Loading />}
      <AssessmentPages page={currentPage} pages={pages} total={records.length} pageSize={10} onPage={setPage} />
    </>}
  </Page>;
}

function AssignedAssessments({ href, onNavigate, schoolId, landingLinks }: Props & { schoolId: string; landingLinks?: readonly { key: string; href: string; label: string; description?: string | null }[] }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const q = queryOf(href), selectedId = q.get('assessment'), cycleId = q.get('cycle'), cycleFilter = q.get('cycle_id') ?? '';
  const projection = !!selectedId && q.getAll('projection_only').length === 1 && q.get('projection_only') === '1';
  const workspace = useApi<AssessmentWorkspace>(assessmentWorkspacePath(schoolId));
  const detail = useApi<Detail>(selectedId ? `/api/v1/schools/${encodeURIComponent(schoolId)}/assessments/${encodeURIComponent(selectedId)}/${projection ? '?projection_only=1' : ''}` : null, projection ? { staleTime: 0 } : undefined);
  const [search, setSearch] = useState(''), [status, setStatus] = useState(q.get('status') ?? 'all'), [page, setPage] = useState(() => initialPage(q.get('assessment_page')));
  const [searchOpen, setSearchOpen] = useState(false);
  const items = workspace.isError ? [] : workspace.data?.assessments.filter(item => (!q.get('offering_id') || item.offering_id === q.get('offering_id')) && (!cycleFilter || item.cycle_id === cycleFilter) && (status === 'all' || item.status === status) && `${item.title} ${item.subject_name} ${item.class_name}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())) ?? [];
  const pages = Math.max(1, Math.ceil(items.length / 10)), currentPage = Math.min(page, pages);
  const invalidSelection = ['assessment','create','edit','offering_id','cycle','cycle_id'].some(key => q.getAll(key).length>1) || selectedId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(selectedId) || q.has('offering_id') && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(q.get('offering_id') ?? '');
  const changeSearch = (value: string) => { setSearch(value); setPage(1); };
  const changeStatus = (value: string) => { setStatus(value); setPage(1); };
  const toggleSearch = () => { if (searchOpen) changeSearch(''); setSearchOpen(!searchOpen); };
  const assessmentChoices = assessmentStatuses.map(value => ({ value, label: `${assessmentStatusLabel(value)} · ${workspace.data?.assessments.filter(item => value === 'all' || item.status === value).length ?? 0}` }));
  const openAssessment = (id: string) => onNavigate(hrefWith(href, { assessment: id, status, projection_only: '' }));
  const backDestination = hrefWith(href, { assessment: '', projection_only: '' });
  const pageItems = items.slice((currentPage - 1) * 10, currentPage * 10);
  const accessLost = detail.isError && [401,403,404].includes(Number((detail.error as {status?: number})?.status));
  const usableDetail = detail.data?.assessment?.id === selectedId && detail.data;
  if (invalidSelection) return <Page title="Assessments"><Empty title="Choose one exact assessment" /></Page>;
  if (selectedId && q.get('edit') === 'draft-details') return detail.isPending || workspace.isPending ? <Page title="Edit draft"><Loading /></Page> :
    usableDetail && !accessLost && workspace.data?.mode === 'admin' && usableDetail.assessment.status === 'draft'
      ? <AssessmentDraftDetailsEditor schoolId={schoolId} href={href} detail={usableDetail} policies={workspace.data.references.grading_policies ?? []}
          readError={detail.isError || workspace.isError} />
      : <Page title="Edit draft"><Empty title="The draft could not be confirmed" /></Page>;
  if (selectedId && ['schedule-amendment' ,'confirm-schedule'].includes(q.get('edit') ?? '')) return <AssessmentScheduleAmendmentScreen href={href} schoolId={schoolId} assessmentId={selectedId} confirm={q.get('edit') === 'confirm-schedule'} />;
  if (['assessment','class-test','cycle'].includes(q.get('create') ?? '') || q.get('edit') === 'arrangements' && !!selectedId) return <AssessmentAuthoringScreen href={href} schoolId={schoolId} mode={q.get('edit') === 'arrangements' ? 'arrangements' : q.get('create') === 'cycle' ? 'cycle' : 'assessment'} assessmentId={selectedId ?? undefined} />;
  if (cycleId) return workspace.data?.mode === 'admin' && workspace.data.cycles.some(cycle => cycle.id === cycleId) ?
    <AssessmentCycleManager schoolId={schoolId} href={href} cycle={workspace.data.cycles.find(cycle => cycle.id === cycleId)!}
      readError={workspace.isError} onNavigate={onNavigate} />
    : <Page title="Assessment cycle"><ScreenBack fallbackHref={hrefWith(href,{cycle:''})} title="Back to assessments" />
      {workspace.isPending ? <Loading /> : <Empty title="Assessment cycle unavailable" />}</Page>;
  if (selectedId) return detail.isPending ? <Page title="Assessment"><Loading /></Page> : accessLost || !usableDetail ? <Page title="Assessment"><ScreenBack title="Back to assessments" fallbackHref={backDestination} /><Empty title="Assessment unavailable" message={detail.error?.message ?? 'The returned assessment did not match this exact selection.'} onRetry={() => void detail.refetch()} /></Page> : <AssessmentDetail key={selectedId} {...{ href, onNavigate, schoolId, backDestination }} initial={usableDetail} timeZone={usableDetail.assessment.time_zone ?? workspace.data?.time_zone} staff={workspace.data?.mode === 'admin' ? workspace.data.references.staff : []} readFailure={detail.isError ? detail.error.message : ''} refresh={async () => { const transport = captureApiContext(); await detail.refetch({ throwOnError: true }); transport.assertCurrent(); await workspace.refetch(); transport.assertCurrent(); }} />;
  return <Page title={workspace.data?.mode === 'admin' ? 'Assessments' : 'Assessments & marking'} refreshing={workspace.isRefetching} onRefresh={() => void workspace.refetch()}>
    {!landingLinks ? <ScreenBack title="Back to assessments" fallbackHref={'/areas/assessments'} /> : null}
    {landingLinks?.length ? <ListGroup inset>{landingLinks.map(surface => <Row key={surface.key} variant="plain"
      title={surface.label} detail={surface.description ?? undefined} icon={iconForDestination(surface.href)}
      attentionHref={surface.href} onPress={() => onNavigate(surface.href)} />)}</ListGroup> : null}
    {workspace.isPending ? <Loading /> : workspace.isError ? <Empty title="Assessments could not load" message={workspace.error.message} onRetry={() => void workspace.refetch()} /> : <>
      {workspace.data?.mode === 'admin' || workspace.data?.mode === 'staff' && workspace.data.can_plan_class_test ? <View style={{flexDirection: 'row',flexWrap: 'wrap',gap: 8}}><Button title={workspace.data.mode === 'admin' ? 'Plan assessment' : 'Plan class test'} onPress={() => onNavigate(hrefWith(href,{create: workspace.data?.mode === 'admin' ? 'assessment' : 'class-test'}))} />{workspace.data.mode === 'admin' ? <ControlButton title="Create assessment cycle" onPress={() => onNavigate(hrefWith(href,{create: 'cycle'}))} /> : null}</View> : null}
      {workspace.data?.mode === 'admin' && workspace.data.references?.terms?.length === 0 ? <Section title="Set up the academic calendar">
        <Notice message="Add an academic term before planning an assessment cycle." />
        <ControlButton title="Open academic setup" onPress={() => onNavigate('/more/setup/institution/academics')} />
      </Section> : null}
      {workspace.data?.cycles?.length ? <View style={{gap: 8}}>
        <ChoiceMenu label="Assessment cycle" value={cycleFilter} options={[{value:'',label:'All cycles'}, ...workspace.data.cycles.map(cycle => ({value:cycle.id,label:`${cycle.name}${cycle.status === 'archived' ? ' · Archived' : ''}`}))]}
          onChange={value => onNavigate(hrefWith(href,{cycle_id:value,assessment_page:''}))} />
        {workspace.data.mode === 'admin' ? <Disclosure title="Manage assessment cycles">
          {workspace.data.cycles.map(cycle => <Row key={cycle.id} title={cycle.name} detail={`${cycle.term_name} · ${cycle.assessment_count} assessments`} status={nice(cycle.status)}
            attentionHref={hrefWith(href,{cycle:cycle.id})} onPress={() => onNavigate(hrefWith(href,{cycle:cycle.id}))} />)}
        </Disclosure> : null}
      </View> : null}
      {workspace.data?.assessments.length ? <>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <ChoiceMenu label="Filter assessments" value={status} options={assessmentChoices} onChange={changeStatus} />
          <LinkButton title={searchOpen ? 'Close search' : 'Search'} expanded={searchOpen} onPress={toggleSearch} />
        </View>
        {searchOpen ? <SearchField label="Find an assessment" value={search} onChangeText={changeSearch} placeholder="Title, subject or class" /> : null}
        <Section title="Assessments">{items.length ? <ListGroup inset>{pageItems.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={item.title} detail={`${item.class_name} · ${item.subject_name}\n${item.scheduled_at ? formatCampusDateTime(item.scheduled_at, item.time_zone ?? workspace.data?.time_zone, locale) : 'Not scheduled'}`} icon={iconForDestination(href)} iconDestination={href} onPress={() => openAssessment(item.id)}><AssessmentStatus value={item.status} /></Row>)}</ListGroup> : <Empty title="No assessments match this view" />}</Section>
        <AssessmentPages page={currentPage} pages={pages} total={items.length} pageSize={10} onPage={setPage} />
      </> : <Empty title="No assessments yet" />}
    </>}
  </Page>;
}

function AssessmentDetail({ href, onNavigate, schoolId, initial, staff, refresh, readFailure, backDestination, timeZone }: Props & {
  schoolId: string; initial: Detail; timeZone?: string; staff: Array<{ id: string; first_name: string; last_name: string; designation: string | null }>; refresh: () => Promise<void>; readFailure: string; backDestination: string;
}) {
  const [baseline, setBaseline] = useState(initial);
  const { locale: institutionLocale } = useInstitutionCalendarPreferences(schoolId);
  const venueCampusId = baseline.exam_operation?.space.campus_id;
  const { locale: campusLocale } = useInstitutionCalendarPreferences(venueCampusId ? schoolId : null, venueCampusId);
  const locale = campusLocale ?? institutionLocale;
  const { user, environment } = useSession(), { colors } = useTheme(), item = baseline.assessment;
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/assessments/${encodeURIComponent(item.id)}`;
  const [drafts, setDrafts] = useState<ResultDraft[]>(baseline.results.map(result => ({ result_id: result.id, outcome: result.outcome, marks: result.marks ?? '', grade: result.grade, feedback: result.feedback, expected_revision: result.revision, reason: '' })));
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [note, setNote] = useState(''), [reading, setReading] = useState(false), [error, setError] = useState('');
  const [draftTime, setDraftTime] = useState<{ scheduled: string; duration: string; reviewedTimeZone?: string | undefined } | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const [moderator, setModerator] = useState('');
  const [correcting,setCorrecting] = useState(false);
  const [examState,setExamState] = useState({dirty: false,pending: false});
  const captureOperation=useOperationContext(JSON.stringify([href,item.id]));
  const writer = useNativePendingAction<Detail>({ captureOperation,scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'assessments', ownerHref: href, refreshPath: `${root}/`,resolveRefreshPath: assessmentOperationAcceptedPath, accepted: async (value, assertCurrent,action) => { const latest = assessmentOperationSaved(value,action); if (latest.assessment.id !== item.id) throw new Error('The saved assessment did not match this action.'); await refresh(); assertCurrent(); setBaseline(latest); setDrafts(latest.results.map(result => ({ result_id: result.id, outcome: result.outcome, marks: result.marks ?? '', grade: result.grade, feedback: result.feedback, expected_revision: result.revision, reason: '' }))); setNote(''); setDraftTime(null); setDiscarding(false); } });
  const busy = writer.busy || reading, pending = writer.action;
  const changes = drafts.filter(draft => { const original = baseline.results.find(result => result.id === draft.result_id)!; return draft.outcome !== original.outcome || draft.marks !== (original.marks ?? '') || draft.grade !== original.grade || draft.feedback !== original.feedback; });
  const dirty = changes.length > 0;
  const ownsResults = pending?.ownerHref === href && pending.source?.kind === 'assessment_results',ownsWorkflow = pending?.ownerHref === href && pending.source?.kind === 'assessment_lifecycle';
  useScreenExitGuard({ dirty: dirty && !ownsResults || (!!note.trim() || !!draftTime) && !ownsWorkflow, blocked: busy, title: 'Leave this register?', message: 'Your unsaved result edits and workflow note will be lost. A retained submitted action remains recoverable.' });
  const remoteChanged = initial.assessment.revision > baseline.assessment.revision || initial.viewer_role !== baseline.viewer_role || initial.exam_operation?.sitting.revision !== baseline.exam_operation?.sitting.revision || initial.exam_operation?.viewer_assignment?.status !== baseline.exam_operation?.viewer_assignment?.status;
  const locked = writer.locked || reading || !!environment.unavailable || remoteChanged || !!readFailure || examState.dirty;
  useEffect(() => { if (busy || dirty || draftTime || note.trim() || pending || initial.assessment.revision < baseline.assessment.revision) return; setBaseline(initial); setDrafts(initial.results.map(result => ({ result_id: result.id, outcome: result.outcome, marks: result.marks ?? '', grade: result.grade, feedback: result.feedback, expected_revision: result.revision, reason: '' }))); }, [initial, busy, dirty, pending, note, draftTime]);
  const canCoordinate = baseline.viewer_role === 'admin';
  const gradingWindow = baseline.grading_window;
  const lateMarking = canCoordinate && item.status === 'scheduled' && gradingWindow?.state === 'past'
    && (!baseline.exam_operation || baseline.exam_operation.sitting.state === 'completed');

  const mayEditDraftTime = canCoordinate && (item.status === 'draft' || item.status === 'scheduled' && !!item.scheduled_at && Date.parse(item.scheduled_at) > Date.parse(environment.virtual_clock?.now ?? new Date().toISOString()))
    && !['exam', 'practical', 'viva'].includes(item.assessment_kind) && !!timeZone;
  const classTest = item.assessment_kind === 'class_test' && !!item.class_section_id;
  const saveDraftTime = () => {
    if (!draftTime || locked || !mayEditDraftTime || classTest && !draftTime.reviewedTimeZone || item.status === 'scheduled' && note.trim().length < 3) return;
    setError('');
    try {
      void writer.run(assessmentDraftTimeInput(baseline, schoolId, draftTime.scheduled, Number(draftTime.duration), draftTime.reviewedTimeZone, item.status === 'scheduled' ? note : undefined));
    } catch (cause) {
      setError(errorText(cause));
    }
  };
  const mayRecordResults = (canCoordinate || baseline.viewer_role === 'examiner') && user?.id !== item.moderator_user_id;
  const canMark = (item.status === 'marking' || item.status === 'published' && correcting) && mayRecordResults;
  const pilot = item.pilot_single_reviewer === true;
  const canModerate = pilot ? canCoordinate && baseline.pilot_review_available === true
    : baseline.viewer_role === 'moderator' || canCoordinate && user?.id === item.moderator_user_id;
  const alternateReviewers = staff.filter(person => person.id !== item.examiner_user_id && person.id !== item.submitted_by);
  const mayAssignModerator = pilot && canCoordinate && alternateReviewers.length > 0 && ['draft', 'scheduled', 'marking', 'submitted'].includes(item.status);
  const operation = baseline.exam_operation, preview = baseline.roster_preview;
  const roster = operation
    ? item.status === 'draft' && operation.sitting.state === 'planning'
      ? operation.readiness ? `${countLabel(operation.readiness.candidate_count, 'learner')} · Preview` : 'Preview unavailable'
      : `${countLabel(operation.candidates.length, 'learner')}${operation.candidates.length ? ' · Frozen' : ''}`
    : preview
      ? `${countLabel(preview.count, 'learner')} · ${preview.frozen ? 'Frozen' : 'Preview'} for ${workspaceDateLabel(preview.as_of, { locale })}`
      : item.status === 'draft' || item.status === 'scheduled'
        ? 'Set when marking opens'
        : countLabel(item.roster_count || baseline.results.length, 'learner');
  const act = (action: string, message: string) => { if (locked || dirty || draftTime) return; Alert.alert(message, action === 'cancel' ? 'This assessment will be cancelled and kept in its history.' : 'Review this change before continuing.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm', onPress: () => {try {void writer.run(assessmentLifecycleInput(baseline,schoolId,action,note.trim() || message,moderator,action === 'open-marking' && lateMarking ? note : undefined));}catch(cause){setError(errorText(cause));}} }]); };
  const save = () => { try { const records = changes.map(draft => { const original = baseline.results.find(result => result.id === draft.result_id)!; if (draft.outcome === 'unrecorded') throw new Error('Choose an explicit outcome for every changed result.'); if (original.outcome !== 'unrecorded' && draft.reason.trim().length < 3) throw new Error('Add a reason when correcting an existing result.'); return { ...draft,reason: original.outcome === 'unrecorded' ? 'Initial marks entry' : draft.reason.trim(), marks: draft.outcome === 'scored' ? nativeAssessmentMark(draft.marks, item.maximum_marks) : null }; }); if (records.length) void writer.run(assessmentResultsInput(baseline,schoolId,records)); } catch (cause) { setError(errorText(cause)); } };
  const update = (id: string, values: Partial<ResultDraft>) => setDrafts(current => current.map(draft => draft.result_id === id ? { ...draft, ...values } : draft));
  const rows = baseline.results.filter(result => `${result.first_name} ${result.last_name}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())), pages = Math.max(1, Math.ceil(rows.length / 15)), currentPage = Math.min(page, pages);
  const loadSaved = () => Alert.alert('Read saved assessment?', pending ? 'The retained action will remain locked. Reading current state does not prove its exact command outcome.' : 'Local unsaved marks will be replaced by the current saved record.', [{ text: 'Keep this view', style: 'cancel' }, { text: 'Read saved', onPress: () => { setReading(true); void refresh().then(() => { if (!pending) { setBaseline(initial); setDrafts(initial.results.map(result => ({ result_id: result.id, outcome: result.outcome, marks: result.marks ?? '', grade: result.grade, feedback: result.feedback, expected_revision: result.revision, reason: '' }))); } }).catch(cause => setError(errorText(cause))).finally(() => setReading(false)); } }]);
  const evidenceId = queryOf(href).get('evidence_result');
  if (evidenceId) return <AssessmentEvidenceScreen href={href} onNavigate={onNavigate} schoolId={schoolId} detail={baseline} resultId={evidenceId} refresh={refresh} readFailure={readFailure} />;
  return <Page title={item.title} subtitle={assessmentContextLabel(item.class_name, item.subject_name, item.cycle_name)} onRefresh={() => { if (dirty || pending) loadSaved(); else void refresh(); }} refreshing={busy}>
    <ScreenBack title="Back to assessments" disabled={busy} fallbackHref={backDestination} />
    <AssessmentStatus value={item.status} />
    {canCoordinate && item.status === 'scheduled' && gradingWindow ? <Notice message={
      gradingWindow.state === 'upcoming'
        ? `Marking opens ${workspaceDateLabel(gradingWindow.starts_on, { locale })} · ${gradingWindow.time_zone}`
        : gradingWindow.state === 'past'
          ? `The marking window ended ${workspaceDateLabel(gradingWindow.ends_on, { locale })}. A reason is required to open marking late.`
          : `Marking window open through ${workspaceDateLabel(gradingWindow.ends_on, { locale })} · ${gradingWindow.time_zone}`
    } /> : null}

    {operation && queryOf(href).get('projection_only') === '1' ? <ControlButton title="Open full examination details" disabled={busy || dirty || !!note.trim() || examState.dirty} onPress={() => onNavigate(hrefWith(href, { projection_only: '' }))} /> : null}
    {operation?.schedule_state === 'awaiting_confirmation' ? <Notice tone={operation.readiness?.can_schedule ? 'success' : 'warning'} message={operation.readiness?.can_schedule ? 'Ready for officer confirmation. Confirm the revised schedule before starting the sitting.' : 'Revised arrangements are published. The sitting is waiting for invigilation and schedule checks.'} /> : null}
    {readFailure ? <Notice tone="warning" message={`The saved assessment could not refresh. Your unsent entries remain here; new writes are disabled until a fresh read succeeds. ${readFailure}`} /> : null}
    {correcting && item.status === 'published' ? <><ScreenBack priority={1} title="Back to published result register" disabled={busy} onPress={() => {setCorrecting(false);setDrafts(baseline.results.map(result => ({result_id: result.id,outcome: result.outcome,marks: result.marks ?? '',grade: result.grade,feedback: result.feedback,expected_revision: result.revision,reason: ''})));}} /><Notice message="Corrections need independent moderation and a new release. The currently published result stays visible to families." /></> : null}
    <Facts items={[{ label: 'When & where', value: `${item.scheduled_at ? formatCampusDateTime(item.scheduled_at, operation?.time_zone ?? item.time_zone, locale) : 'Not scheduled'}${operation ? `\n${examRoomLocationLabel(operation.space)}` : item.venue ? `\n${item.venue}` : ''}` }, { label: 'Roster', value: roster }, { label: 'Maximum marks', value: item.maximum_marks }]} />
    <InfoDisclosure title="Assessment details">
      <Facts items={[{ label: 'Examiner', value: item.examiner_name }, { label: 'Moderator', value: item.moderator_name }]} />
    </InfoDisclosure>
    {item.instructions ? <Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>{item.instructions}</Text> : null}
    {item.result_policy ? <InfoDisclosure title="Grading policy"><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{item.result_policy.name} · Version {item.result_policy.version} · {policyDescription(item.result_policy)}. Grades and points are calculated from marks using this fixed policy.</Text></InfoDisclosure> : null}
    {pilot ? <Notice message={canCoordinate && !canModerate && item.status === 'submitted'
      ? 'An independent moderator must be assigned before this register can be reviewed.'
      : 'Single-reviewer pilot. A self-review requires a recorded audit note.'} /> : null}
    {mayAssignModerator && !pending && !dirty ? <Section title="Switch to independent review">
      <ChoiceMenu label="Independent moderator" value={moderator} options={alternateReviewers.map(person => ({
        value: person.id, label: `${person.first_name} ${person.last_name}`.trim() || person.designation || 'Staff member',
      }))} onChange={setModerator} disabled={locked} />
      <Field label="Moderator assignment note" value={note} onChangeText={setNote} editable={!locked} maxLength={1000} />
      <ControlButton title="Assign independent moderator" disabled={locked || !alternateReviewers.some(person => person.id === moderator) || note.trim().length < 3}
        onPress={() => act('assign-moderator', 'Assign this person to independently review the register?')} />
    </Section> : null}
    {item.moderation_note ? <Notice message={item.moderation_note} tone="warning" /> : null}{writer.resumeHref ? <ControlButton title="Return to retained assessment action" kind="secondary" onPress={() => onNavigate(writer.resumeHref!)} /> : null}{error || writer.error ? <Notice message={error || writer.error} tone="danger" /> : null}
    {remoteChanged ? <><Notice message="This assessment changed elsewhere. Your local edits are retained. Load the saved record before continuing." tone="warning" /><Button title="Load saved assessment" kind="secondary" disabled={busy} onPress={loadSaved} /></> : null}
    {pending ? <><Notice message="The earlier action is saved for recovery. Confirm its outcome before making another change." tone="warning" /><Button title={pending.phase === 'accepted' ? 'Refresh saved record' : pending.replayPolicy === 'inspect_only' ? 'Inspect saved record' : 'Retry identical request'} busy={busy} onPress={() => void writer.recover()} /><Button title="Load saved record" kind="secondary" disabled={busy} onPress={loadSaved} /></> : null}
    {draftTime && mayEditDraftTime && timeZone ? <Section title={item.status === 'scheduled' ? "Change scheduled time" : "Edit draft time"}>
      {item.assessment_kind === 'class_test' ? <Notice message="Choose a future school day and a period for this class and subject." /> : null}
      {classTest && item.class_section_id ? <ClassTestTimingFields schoolId={schoolId} classId={item.class_section_id} subjectId={item.subject_id} cycleId={item.cycle_id} value={draftTime.scheduled} reviewedZone={draftTime.reviewedTimeZone} fallbackZone={item.time_zone??timeZone} disabled={locked} onChange={(scheduled,reviewedTimeZone)=>setDraftTime(value=>value&&{...value,scheduled,reviewedTimeZone})} /> : <TemporalField label={`Date and time · ${timeZone}`} mode="datetime" timeZone={timeZone} value={draftTime.scheduled}
        onChange={scheduled => setDraftTime(value => value && { ...value, scheduled })} disabled={locked} />}
      <Field label="Duration in minutes" placeholder="e.g. 60" value={draftTime.duration}
        onChangeText={duration => setDraftTime(value => value && { ...value, duration })} keyboardType="number-pad" maxLength={4} editable={!locked} />
      {item.status === 'scheduled' ? <Field label="Reason for rescheduling" placeholder="e.g. Campus closure" value={note} onChangeText={setNote} maxLength={1000} editable={!locked} /> : null}
      <Button title={item.status === 'scheduled' ? "Save new time" : "Save draft time"} disabled={locked || item.status === 'scheduled' && note.trim().length < 3 || classTest && !draftTime.reviewedTimeZone || !draftTime.scheduled || !/^\d+$/.test(draftTime.duration) || Number(draftTime.duration) < 1 || Number(draftTime.duration) > 1440} onPress={saveDraftTime} />
      <ControlButton title="Cancel time edits" disabled={busy || !!pending} onPress={() => { setDraftTime(null); setNote(''); setError(''); }} />
    </Section> : null}
    {discarding && canCoordinate && ['draft','scheduled','marking'].includes(item.status) ? <Section title={item.status === 'draft' ? 'Discard draft' : 'Cancel assessment'}>
      <Field label={item.status === 'draft' ? "Reason for discarding draft" : "Cancellation reason"} value={note} onChangeText={setNote} maxLength={1000} editable={!locked} />
      <ControlButton title={item.status === 'draft' ? "Review discard" : "Review cancellation"} disabled={locked || note.trim().length < 3} onPress={() => act('cancel', item.status === 'draft' ? 'Discard this draft?' : 'Cancel this assessment?')} />
      <ControlButton title={item.status === 'draft' ? "Keep draft" : "Keep assessment"} disabled={busy || !!pending} onPress={() => { setDiscarding(false); setNote(''); }} />
    </Section> : null}
    {!dirty && !draftTime && !discarding && (canCoordinate && ['draft', 'scheduled', 'marking','moderated'].includes(item.status) || canModerate && item.status === 'submitted' || canMark && baseline.results.length > 0) ? <>
      {lateMarking ? <Field label="Reason for opening marking late" placeholder="e.g. Assessment rescheduled" value={note} onChangeText={setNote} maxLength={1000} editable={!locked} /> : canModerate && item.status === 'submitted' ? <Field label={pilot ? "Pilot review audit note" : "Review or correction note"} value={note} onChangeText={setNote} maxLength={1000} editable={!locked} /> : <Disclosure title="Workflow note (optional)"><Field label="Workflow note" value={note} onChangeText={setNote} maxLength={1000} editable={!locked} /></Disclosure>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {canCoordinate && mayAmendExamSchedule(baseline,environment.virtual_clock?.now ?? new Date().toISOString()) ? <ControlButton title="Change scheduled arrangements" disabled={locked || !!note.trim()} onPress={() => onNavigate(hrefWith(href,{edit:'schedule-amendment'}))} /> : null}
        {canCoordinate && operation?.schedule_state === 'awaiting_confirmation' ? <ControlButton title="Confirm revised schedule" disabled={locked || !!note.trim() || !operation.readiness?.can_schedule} onPress={() => onNavigate(hrefWith(href,{edit:'confirm-schedule'}))} /> : null}
        {canCoordinate && item.status === 'draft' ? <ControlButton title="Edit draft details and grading" disabled={locked || !!note.trim()} onPress={() => onNavigate(hrefWith(href,{edit:'draft-details'}))} /> : null}
        {canCoordinate && item.status === 'draft' && operation?.sitting.state === 'planning' ? <ControlButton title="Edit examination arrangements" disabled={locked || !!note.trim()} onPress={() => onNavigate(hrefWith(href,{edit: 'arrangements'}))} /> : null}
        {mayEditDraftTime ? <ControlButton title={item.status === 'scheduled' ? "Reschedule assessment" : "Edit draft time"} disabled={locked || !!note.trim()}
          onPress={() => { setError(''); setDraftTime({ scheduled: item.scheduled_at ?? '', duration: String(item.duration_minutes ?? 40) }); }} /> : null}
        {canCoordinate && ['draft','scheduled','marking'].includes(item.status) ? <ControlButton title={item.status === 'draft' ? "Discard draft" : "Cancel assessment"} disabled={locked} onPress={() => { setError(''); setDiscarding(true); }} /> : null}
        {canCoordinate && item.status === 'draft' ? <ControlButton title="Schedule assessment" kind="primary" disabled={locked || operation?.readiness?.can_schedule === false} onPress={() => act('schedule', 'Schedule this assessment?')} /> : null}
        {canCoordinate && item.status === 'scheduled' && (!operation || operation.sitting.state === 'completed') ? <ControlButton title={lateMarking ? "Open marking late" : "Open marking"} kind="primary" disabled={locked || gradingWindow?.state === 'upcoming' || lateMarking && note.trim().length < 3} onPress={() => act('open-marking', 'Open this result register for marking?')} /> : null}
        {canMark && baseline.results.length ? <ControlButton title="Submit for moderation" kind="primary" disabled={locked} onPress={() => act('submit', 'Submit this completed register for moderation?')} /> : null}
        {canModerate && item.status === 'submitted' ? <><ControlButton title={pilot ? "Approve pilot review" : "Approve register"} kind="primary" disabled={locked || pilot && note.trim().length < 3} onPress={() => act('approve', 'Approve this reviewed result register?')} /><ControlButton title="Return for correction" kind="secondary" disabled={locked || note.trim().length < 3} onPress={() => act('return', 'Return this register to its examiner?')} /></> : null}
        {canCoordinate && item.status === 'moderated' ? <ControlButton title="Publish results" kind="primary" disabled={locked} onPress={() => act('publish', 'Release these approved results to learners and guardians?')} /> : null}
      </View>
    </> : null}
    {operation ? <AssessmentExamDay href={href} onNavigate={onNavigate} schoolId={schoolId} detail={baseline} blocked={dirty || reading || !!note.trim() || !!readFailure} refresh={refresh} onStateChange={setExamState} /> : null}
    {baseline.viewer_role !== 'invigilator' ? <Section title="Results">
      {baseline.results.length && ['admin','examiner','moderator'].includes(baseline.viewer_role) ? <AssessmentMarksCsv schoolId={schoolId}
        detail={baseline} canMark={canMark && item.status === 'marking'} disabled={locked || dirty || busy}
        onImport={(rows, reason) => setDrafts(current => current.map(draft => {
          const incoming = rows.find(row => row.result_id === draft.result_id);
          return incoming ? { ...draft, ...incoming,reason } : draft;
        }))} /> : null}
      {item.status === 'published' && mayRecordResults && !correcting ? <ControlButton title="Correct published results" disabled={locked} onPress={() => setCorrecting(true)} /> : null}
      <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{assessmentResultsSummary(item.status, baseline.results, item.evidence_requirement)}</Text>
      <SearchField label="Find a learner" value={search} onChangeText={value => { setSearch(value); setPage(1); }} placeholder="Learner name" />
      {rows.length ? rows.slice((currentPage - 1) * 15, currentPage * 15).map(result => <View key={result.id} style={{gap: 6}}><AssessmentResultRow result={result} assessment={item} draft={drafts.find(row => row.result_id === result.id)!} editable={canMark} disabled={locked} onChange={values => update(result.id, values)} /><ControlButton title={result.evidence_count ? `View ${result.evidence_count} evidence files` : canMark ? "Add supporting evidence" : "Evidence files"} disabled={busy || dirty} onPress={() => onNavigate(hrefWith(href,{evidence_result: result.id}))} /></View>) : <Empty title="No learner results in this view" message={operation ? 'Results appear after the examination is complete and marking opens.' : 'The roster appears when marking opens.'} />}
      <AssessmentPages page={currentPage} pages={pages} total={rows.length} pageSize={15} onPage={setPage} />
      {canMark && dirty ? <><Notice message={`${changes.length} changed results · Not saved`} /><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title="Save results" kind="primary" busy={busy} disabled={locked} onPress={save} /><ControlButton title="Discard edits & load saved" kind="secondary" disabled={busy} onPress={loadSaved} /></View></> : null}
    </Section> : null}
    {baseline.publications.length ? <InfoDisclosure title="Publication history">{baseline.publications.map(publication => <Row key={publication.id} title={`Release ${publication.sequence}`} detail={`${workspaceEvidenceTimestampLabel(publication.published_at, timeZone)}\n${publication.reason}`} variant="plain" />)}</InfoDisclosure> : null}
  </Page>;
}
