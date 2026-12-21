import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { iconForDestination } from '../ui/icon-semantics';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import type { AcademicReportWorkspace, GradingSchemeDetail, ReportBatchDetail, ReportCommentUpdate } from '../../../packages/contracts/src/academic-reports';
import { creditNumber, reportPrimaryResult, resultNumber } from '../../../packages/contracts/src/result-presentation';
import { useSession } from '../auth/SessionProvider';
import { academicReportRoute, reportBatchMatches, reportHref, reportQuery, reportRelationships, reportRelationshipKey, reportSchemeMatches, reportWorkspaceMatches, resolveReportRelationship } from '../lib/academic-report-policy';
import { academicOfferingHref, academicReportWorkspacePath, reportContextKind, reportLearnerCommentEndpoint } from '../lib/academic-report-context';
import { reportCommandKind, type ReportCommand } from '../lib/academic-report-command';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { useApi } from '../lib/query';
import { captureApiContext } from '../lib/api';
import { Alert } from '../ui/Alert';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { NativeFamilyResults } from './AssessmentsScreen';
import { DomainPages, DomainText } from './DomainScreenSupport';
import { PolicyDetails, ReportPolicyForm, ReportSchemeForm, ReportSubjectForm } from './reports/AcademicReportForms';
import { useAcademicReportCommand, type AcademicReportWriter } from './reports/useAcademicReportCommand';
import { PublishedPrintControls, type PrintRequest } from './reports/PrintMarksheetControls';
import { loadPublishedReportPacket, loadTranscriptPacket, reportPrintPacketSize } from '../lib/published-marksheet';

type Props = { href: string; onNavigate(href: string): void };
const nice = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const date = (value: string | null, locale?: string | null, timeZone?: string) => value ? workspaceDateLabel(value, { locale, timeZone }) : 'Not published';
const accessLost = (cause: unknown) => [401, 403, 404, 410].includes(Number((cause as { status?: number } | null)?.status));
const releaseStatuses = ['all', 'draft', 'reviewed', 'published', 'cancelled'];
const releasePageSize = 8;
function releasePageFromHref(href: string) {
  const page = Number(reportQuery(href).get('release_page'));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function ReportsScreen(props: Props) {
  const { schoolId, user, environment, scopeKey } = useSession();
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const workspace = useApi<unknown>(schoolId ? '/api/v1/workspace' : null);
  if (!schoolId || !user) return <Page title="Reports"><Empty title="Choose a campus" /></Page>;
  if (environment.unavailable) return <Page title="Reports"><Notice tone="warning" message="This selected world is unavailable. Recover it before opening reports." /></Page>;
  if (workspace.isPending) return <Page title="Reports"><Loading /></Page>;
  if (workspace.isError && (!workspace.data || accessLost(workspace.error))) return <Page title="Reports"><Empty title="Report access could not be confirmed" message={workspace.error.message} onRetry={() => void workspace.refetch()} /></Page>;
  let manifest;
  try { manifest = normalizeWorkspaceManifest(workspace.data); assertWorkspaceManifestContext(manifest, { actorUserId: user.id, institutionId: schoolId, environment }); }
  catch (cause) { return <Page title="Reports"><Empty title="Report access could not be confirmed" message={cause instanceof Error ? cause.message : 'The current workspace does not match this account and selected world.'} onRetry={() => void workspace.refetch()} /></Page>; }
  const path = props.href.split('?')[0], area = manifest.areas.find(item => item.key === 'reports');
  if (path === '/areas/reports') return <Page title="Reports" subtitle="Learning reports and authorized remarks"><ScreenBack fallbackHref="/areas" title="Back to areas" /><Section title="Available to you">{area?.surfaces.length ? area.surfaces.map(surface => <Row key={surface.key} title={surface.label} detail={surface.description} icon={iconForDestination(surface.href)} iconDestination={surface.href} attentionHref={academicOfferingHref(surface.href, props.href)} onPress={() => props.onNavigate(academicOfferingHref(surface.href, props.href))} />) : <Empty title="No report work is currently available" />}</Section></Page>;
  if (path === '/areas/reports/progress') {
    const relationship = resolveReportRelationship(manifest, props.href), options = reportRelationships(manifest), q = reportQuery(props.href), explicit = q.has('scope') || q.has('student_id') || q.has('person_id');
    if (relationship) return <NativeFamilyResults locale={locale} timeZone={manifest.context.time_zone ?? undefined} key={`${scopeKey}:${reportRelationshipKey(relationship)}`} {...props} schoolId={schoolId} {...(relationship.kind === 'mine' ? { personId: relationship.personId } : { studentId: relationship.studentId })} label={relationship.label} owningArea="reports" relationships={options.map(option => ({ value: reportRelationshipKey(option), label: option.label, href: option.href }))} />;
    return <Page title="Progress reports"><ScreenBack fallbackHref="/areas/reports" title="Back to reports" />{!explicit && options.length ? <Section title="Whose progress?">{options.map(option => <Row key={reportRelationshipKey(option)} title={option.label} attentionHref={option.href} onPress={() => props.onNavigate(option.href)} />)}</Section> : <Empty title="This report account is unavailable" message="The exact learner and relationship could not be verified. No other learner was selected." />}</Page>;
  }
  if (path !== '/areas/reports/remarks' || !area?.surfaces.some(surface => surface.key === 'remarks' && surface.href.split('?')[0] === path)) return <Page title="Reports"><ScreenBack fallbackHref="/areas/reports" title="Back to reports" /><Empty title="This report workspace is unavailable" /></Page>;
  return <AcademicReports locale={locale} timeZone={manifest.context.time_zone ?? undefined} key={scopeKey} {...props} schoolId={schoolId} authorityError={workspace.error?.message} />;
}

function AcademicReports({ locale, timeZone, href, onNavigate, schoolId, authorityError }: Props & { locale?: string | null; timeZone?: string; schoolId: string; authorityError?: string; }) {
  const navigation = useCampusNavigation(href);
  const { user } = useSession();
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/academic-reports`, route = academicReportRoute(href);
  const workspace = useApi<AcademicReportWorkspace>(academicReportWorkspacePath(root));
  const batch = useApi<ReportBatchDetail>(route?.batchId ? `${root}/batches/${encodeURIComponent(route.batchId)}/` : null), scheme = useApi<GradingSchemeDetail>(route?.schemeId ? `${root}/schemes/${encodeURIComponent(route.schemeId)}/` : null);
  const [dirty, setDirty] = useState(false), [subjectOpen, setSubjectOpen] = useState(false), [receipt, setReceipt] = useState<ReportCommand | null>(null), [page, setPage] = useState(() => releasePageFromHref(href));
  const [schemeEditorEpoch, setSchemeEditorEpoch] = useState(0);
  const [completion, setCompletion] = useState<{ target: string; replace: boolean; context: ReturnType<typeof captureApiContext> } | null>(null);
  const setFormDirty = useCallback((value: boolean) => setDirty(value), []);
  const accepted = async (command: ReportCommand) => {
    const context = captureApiContext(); context.assertCurrent();
    await workspace.refetch({ throwOnError: true });
    if (route?.batchId) await batch.refetch({ throwOnError: true }); if (route?.schemeId) await scheme.refetch({ throwOnError: true });
    context.assertCurrent();
    const kind = reportCommandKind(command)!, result = command.result as { id: string };
    setReceipt(command);
    if (kind.action === 'create' || kind.action === 'generate') { setDirty(false); const target = reportHref(href, { create: '', policy: '', scheme: kind.kind === 'scheme' ? result.id : '', batch: kind.kind === 'batch' ? result.id : '', view: kind.kind === 'policy' ? 'policies' : kind.kind === 'scheme' ? 'schemes' : 'releases' }); setCompletion({ target, replace: kind.action === 'create', context }); }
    if (kind.action === 'subject') { setSubjectOpen(false); setDirty(false); }
  };
  const writer = useAcademicReportCommand(href, accepted);
  useEffect(() => {
    if (!completion || writer.busy || writer.pending || writer.blocked) return;
    try { completion.context.assertCurrent(); if (completion.replace) navigation.complete(completion.target); else onNavigate(completion.target); } catch { /* The accepted source remains authoritative in its original world. */ }
    setCompletion(null);
  }, [completion, writer.busy, writer.pending, writer.blocked, navigation.complete, onNavigate]);
  useScreenExitGuard({ blocked: writer.busy, dirty, title: 'Leave report changes?', message: 'Unsaved report edits will be discarded. A retained sent action stays available for exact confirmation.', onLeave: () => { setDirty(false); } });
  const navigate = (target: string) => { if (writer.busy) return; if (dirty) Alert.alert('Leave report changes?', 'Unsaved report edits will be discarded. Any retained sent action stays available for exact confirmation.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Leave', style: 'destructive', onPress: () => { setDirty(false); setSubjectOpen(false); if (route?.create === 'scheme') setSchemeEditorEpoch(value => value + 1); onNavigate(target); } }]); else { setSubjectOpen(false); onNavigate(target); } };
  const data = workspace.data, validWorkspace = data && reportWorkspaceMatches(data, schoolId), lost = accessLost(workspace.error), detailLost = accessLost(route?.batchId ? batch.error : route?.schemeId ? scheme.error : null);
  const releaseStatus = route?.status ?? 'all';
  const releases = validWorkspace ? data.batches : [];
  const matchingReleases = releases.filter(item => releaseStatus === 'all' || item.status === releaseStatus);
  const releasePages = Math.max(1, Math.ceil(matchingReleases.length / releasePageSize));
  const releasePage = Math.min(page, releasePages);
  const visibleReleases = matchingReleases.slice((releasePage - 1) * releasePageSize, releasePage * releasePageSize);
  const statusChoices = releaseStatuses.map(value => ({ value, label: value === 'all' ? 'All releases' : value === 'draft' ? 'To review' : value === 'reviewed' ? 'Ready to publish' : nice(value), count: releases.filter(item => value === 'all' || item.status === value).length }));
  const statusDestination = (value: string) => reportHref(href, { status: value, release_page: '' });
  const changeStatus = <T,>(value: string, follow: (destination: string) => T) => {
    const result = follow(statusDestination(value));
    if (result !== false) setPage(1);
    return result;
  };
  const releaseDestination = (id: string, guided: boolean) => reportHref(href, { batch: id, scheme: '', ...(guided ? { release_page: String(releasePage) } : {}) });
  const openRelease = <T,>(id: string, follow: (destination: string) => T, guided = false) => follow(releaseDestination(id, guided));
  if (!route) return <Page title="Reports & remarks"><ScreenBack fallbackHref="/areas/reports" title="Back to reports" /><Empty title="This report selection is invalid" message="Choose one release or scheme. Duplicate or mixed selectors are not substituted." /></Page>;
  const exactBatch = validWorkspace && !lost && !detailLost && route.batchId && batch.data
    && reportBatchMatches(batch.data, route.batchId, data, schoolId) ? batch.data.batch : undefined;
  const exactScheme = validWorkspace && !lost && !detailLost && data.mode === 'admin' && route.schemeId && scheme.data
    && reportSchemeMatches(scheme.data, route.schemeId, data, schoolId) ? scheme.data.scheme : undefined;
  const title = route.create === 'policy' ? 'New grading policy' : route.create === 'scheme' ? 'New report scheme'
    : exactBatch?.scheme_name ?? exactScheme?.name ?? (route.batchId ? 'Report release' : route.schemeId ? 'Grading scheme' : 'Reports & remarks');
  const subtitle = exactBatch ? `${exactBatch.class_name} · ${exactBatch.term_name}` : exactScheme ? `${exactScheme.class_name} · ${exactScheme.term_name}` : undefined;
  const sourceError = !!authorityError || !!workspace.error || !!(route.batchId && batch.error || route.schemeId && scheme.error), disabled = sourceError || writer.locked;
  const fallback = route.batchId || route.schemeId || route.create ? reportHref(href, { batch: '', scheme: '', create: '', policy: '', attention_notification_id: '' }) : '/areas';
  const sourcePolicy = data?.policies?.find(policy => policy.id === route.sourcePolicyId);
  const admin = data?.mode === 'admin';
  return <Page title={title} subtitle={subtitle} refreshing={workspace.isRefetching || batch.isRefetching || scheme.isRefetching} onRefresh={() => { void workspace.refetch(); if (route.batchId) void batch.refetch(); if (route.schemeId) void scheme.refetch(); }}>
    <ScreenBack fallbackHref={fallback} title={route.batchId || route.schemeId || route.create ? "Back to reports" : "Areas"} titleWhenReturningToFallback={!!route.schemeId} />
    {writer.error && route.create !== 'policy' ? <Notice tone="warning" message={writer.error} /> : null}
    {writer.pending ? <Section title={writer.pending.phase === 'accepted' ? 'Saved action needs refresh' : 'Confirm earlier action'}><Notice message="Confirm the earlier report action before making another change." />{writer.pending.ownerHref === href ? <ControlButton title={writer.pending.phase === 'accepted' ? 'Retry saved-source refresh' : 'Confirm exact earlier action'} busy={writer.busy} disabled={writer.busy || writer.blocked} onPress={() => void writer.recover(href)} /> : <ControlButton title="Open retained action" kind="secondary" onPress={() => navigate(writer.pending!.ownerHref)} />}</Section> : null}
    {sourceError && !lost && !detailLost ? <Notice tone="warning" message={`The latest report source could not refresh. Your current editor remains here, and saving is blocked. ${authorityError ?? workspace.error?.message ?? batch.error?.message ?? scheme.error?.message ?? ''}`} /> : null}
    {workspace.isPending ? <Loading /> : !validWorkspace || lost ? <Empty title="Reports could not load" message={workspace.error?.message ?? 'The current report workspace could not be verified.'} onRetry={() => void workspace.refetch()} /> : detailLost ? <Empty title="This report is no longer available" message={(route.batchId ? batch.error : scheme.error)?.message} onRetry={() => { if (route.batchId) void batch.refetch(); else void scheme.refetch(); }} /> : route.batchId ? batch.isPending ? <Loading /> : batch.data && reportBatchMatches(batch.data, route.batchId, data, schoolId) ? <ReportBatch locale={locale} timeZone={timeZone} key={route.batchId} detail={batch.data} workspace={data} schoolId={schoolId} href={href} root={root} writer={writer} disabled={sourceError} canCoordinate={admin} receipt={receipt} onDirtyChange={setFormDirty} onRevise={() => onNavigate(reportHref(href,{batch:'',scheme:batch.data!.batch.scheme_id,release_page:''}))} /> : <Empty title="This exact report release is unavailable" message={batch.error?.message ?? 'No different release was selected.'} onRetry={() => void batch.refetch()} /> : route.schemeId ? !admin ? <Empty title="Grading scheme management is unavailable" /> : scheme.isPending ? <Loading /> : scheme.data && reportSchemeMatches(scheme.data, route.schemeId, data, schoolId) ? <>
      <ReportScheme locale={locale} key={route.schemeId} detail={scheme.data} reportCount={data.schemes.find(item => item.id === route.schemeId)?.report_count ?? 0} href={href} root={root} writer={writer} disabled={sourceError || subjectOpen} onAddSubject={() => setSubjectOpen(true)} onDirtyChange={setFormDirty} />
      {subjectOpen && data.mode === 'admin' ? <ReportSubjectForm key={`${route.schemeId}:subject`} detail={scheme.data} data={data} root={root} href={href} writer={writer} disabled={sourceError} onDirtyChange={setFormDirty} /> : null}
    </> : <Empty title="This exact grading scheme is unavailable" message={scheme.error?.message ?? 'No different scheme was selected.'} onRetry={() => void scheme.refetch()} /> : route.create ? !admin || data.mode !== 'admin' ? <Empty title="Report configuration is unavailable" /> : route.create === 'policy' ? route.sourcePolicyId && !sourcePolicy ? <Empty title="This source policy version is unavailable" /> : <ReportPolicyForm key={`policy:${route.sourcePolicyId ?? 'new'}`} root={root} href={href} writer={writer} source={sourcePolicy} disabled={sourceError} onDirtyChange={setFormDirty} /> : <ReportSchemeForm locale={locale ?? null} key={`new-scheme:${schemeEditorEpoch}`} root={root} href={href} writer={writer} data={data} disabled={sourceError} onDirtyChange={setFormDirty} onOpenPolicies={() => navigate(reportHref(href, { create: '', policy: '', scheme: '', batch: '', view: 'policies' }))} /> : <>
      {admin ? <SegmentedControl label="Report workspace" value={route.view} disabled={writer.busy} options={[{ value: 'releases', label: 'Releases', count: data.batches.length }, { value: 'schemes', label: 'Schemes', count: data.schemes.length }, { value: 'policies', label: 'Policies', count: data.policies?.length ?? 0 }]} onChange={value => { setPage(1); navigate(reportHref(href, { view: value, status: 'all' })); }} /> : null}
      {admin && route.view !== 'releases' ? <Notice variant="plain" message="Published report releases include PDF downloads and printing. Open Releases to access the published reports." /> : null}
      {route.view !== 'releases' && !admin ? <Empty title="This report configuration is unavailable" /> : route.view === 'policies' ? <>
        <ControlButton title="New grading policy" disabled={disabled} onPress={() => navigate(reportHref(href, { create: 'policy', policy: '' }))} />
        {(data.policies ?? []).slice((page - 1) * 8, page * 8).map(policy => <Disclosure key={policy.id} title={`${policy.name} · ${nice(policy.status)}`}><Facts items={[{ label: 'Version', value: `${policy.code} · ${policy.version}` }]} /><InfoDisclosure title="Calculation and grade bands"><PolicyDetails configuration={policy.configuration} /></InfoDisclosure><ControlButton title="Create new version" kind="secondary" disabled={disabled} onPress={() => navigate(reportHref(href, { create: 'policy', policy: policy.id }))} />{policy.status === 'draft' ? <ControlButton title="Activate policy" disabled={disabled} onPress={() => Alert.alert('Activate this policy?', 'Activation freezes this calculation and its grade bands for future assessments and reports.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Activate', onPress: () => void writer.run({ ownerHref: href, endpoint: `${root}/policies/${encodeURIComponent(policy.id)}/activate/`, body: { expected_revision: policy.revision, note: 'Grade bands, calculation and result format reviewed.' } }) }])} /> : null}</Disclosure>)}
        {!data.policies?.length ? <Empty title="No grading policies" message="Create a draft policy, review its calculation, then activate it." /> : null}<DomainPages page={page} hasMore={page * 8 < (data.policies?.length ?? 0)} onChange={setPage} />
      </> : route.view === 'schemes' ? <><ControlButton title="New report scheme" disabled={disabled} onPress={() => navigate(reportHref(href, { create: 'scheme' }))} /><Section title="Grading schemes">{data.schemes.length ? <ListGroup inset>{data.schemes.slice((page - 1) * 8, page * 8).map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={item.name} detail={`${item.class_name} · ${item.term_name}`} status={nice(item.status)} statusTone="muted" onPress={() => navigate(reportHref(href, { scheme: item.id, batch: '' }))} />)}</ListGroup> : <Empty title="No grading schemes" />}</Section><DomainPages page={page} hasMore={page * 8 < data.schemes.length} onChange={setPage} /></> : <>
        <ChoiceMenu label="Release status" value={route.status} options={statusChoices} onChange={value => changeStatus(value, navigate)} />
        <Section title="Report releases">{visibleReleases.length ? <ListGroup inset>{visibleReleases.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={item.scheme_name} detail={`${item.class_name} · Release ${item.sequence}`} status={nice(item.status)} statusTone="muted" onPress={() => openRelease(item.id, navigate)} />)}</ListGroup> : <><Empty title={data.batches.length ? 'No releases with this status' : 'No report releases yet'} message={data.batches.length ? 'Choose another status to see saved releases.' : admin ? (data.schemes.length ? 'Open a report scheme to prepare a release.' : 'Create a report scheme to choose the class, grading policy and results.') : 'Published reports will appear here with PDF and print options.'} />{admin && !data.batches.length ? <ControlButton title={data.schemes.length ? 'Open report schemes' : 'Set up report scheme'} kind="primary" disabled={disabled} onPress={() => navigate(reportHref(href, { view: 'schemes', status: 'all', create: data.schemes.length ? '' : 'scheme' }))} /> : null}</>}</Section><DomainPages page={releasePage} hasMore={releasePage < releasePages} onChange={setPage} />
      </>}
    </>}
  </Page>;
}

function ReportScheme({ locale, detail, reportCount, href, root, writer, disabled, onAddSubject, onDirtyChange }: { locale?: string | null; detail: GradingSchemeDetail; reportCount: number; href: string; root: string; writer: AcademicReportWriter; disabled: boolean; onAddSubject(): void; onDirtyChange(dirty: boolean): void }) {
  const course = reportContextKind(detail.scheme) === 'learning_offering', selectedCourses = detail.scheme.offering_ids ?? [], missingPlans = selectedCourses.filter(id => !detail.subjects.some(subject => subject.offering_id === id));
  const [correction, setCorrection] = useState(''), [draftRevision, setDraftRevision] = useState<number | null>(null), revision = draftRevision ?? detail.scheme.revision, stale = draftRevision !== null && draftRevision !== detail.scheme.revision, locked = disabled || writer.locked || stale;
  const window = detail.scheme.grading_window;
  const windowBlocksGeneration = !reportCount && !!window && !['open', 'past'].includes(detail.grading_window_state ?? '');
  useEffect(() => { onDirtyChange(!!correction); return () => onDirtyChange(false); }, [correction, onDirtyChange]);
  return <>
    <Facts items={[{ label: 'Status', value: nice(detail.scheme.status) }, { label: 'Review', value: detail.scheme.review_mode === 'independent' ? 'Independent reviewer' : 'Owner review' }]} />
    {window ? <Notice message={detail.grading_window_state === 'upcoming'
      ? `Report generation opens ${workspaceDateLabel(window.starts_on, { locale })} · ${window.time_zone}`
      : detail.grading_window_state
        ? `Grading window · ${workspaceDateLabel(window.starts_on, { locale })} – ${workspaceDateLabel(window.ends_on, { locale })} · ${window.time_zone}`
        : 'Report timing is unavailable. Refresh before generating the first release.'} /> : null}
    {course && detail.scheme.status === 'draft' ? <Notice message={`${selectedCourses.length - missingPlans.length} of ${selectedCourses.length} selected courses have a grading plan.${missingPlans.length ? ' Add the remaining course plans before activation.' : ' Review the mapped assessments and weights before activation.'}`} /> : null}
    {stale && correction ? <Notice tone="warning" message="This grading scheme changed. Review the latest source before using your correction reason." /> : null}
    {detail.scheme.status === 'draft' ? <View style={{ gap: 12 }}><ControlButton title={course ? 'Add course plan' : 'Add subject plan'} disabled={locked} onPress={onAddSubject} /><ControlButton title="Activate grading scheme" disabled={locked || !detail.subjects.length || course && missingPlans.length > 0} onPress={() => Alert.alert('Activate this grading scheme?', 'The reviewed policy and published assessment mapping will be frozen for report generation.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Activate', onPress: () => void writer.run({ ownerHref: href, endpoint: `${root}/schemes/${encodeURIComponent(detail.scheme.id)}/activate/`, body: { expected_revision: detail.scheme.revision, note: 'Grading structure checked and activated.' } }) }])} /></View> : detail.scheme.status === 'active' ? <Section title={reportCount ? 'Corrected release' : 'Generate report release'}>{reportCount ? <Field label="Correction reason" placeholder="e.g. A published assessment mark was corrected." value={correction} maxLength={500} multiline editable={!writer.locked && !disabled} onChangeText={value => { setDraftRevision(current => current ?? detail.scheme.revision); setCorrection(value); }} /> : null}<ControlButton title="Generate draft reports" kind="primary" disabled={locked || windowBlocksGeneration || !!reportCount && correction.trim().length < 3} busy={writer.busy} onPress={() => void writer.run({ ownerHref: href, endpoint: `${root}/schemes/${encodeURIComponent(detail.scheme.id)}/generate/`, body: { expected_revision: revision, correction_reason: correction.trim() } })} /></Section> : null}
    <Section title={course ? 'Course plans' : 'Subject plans'}>{detail.subjects.map(subject => <Disclosure key={subject.id} title={`${subject.course_code ? `${subject.course_code} · ` : ''}${subject.subject_name}`}><Facts items={[{ label: 'Course code', value: subject.course_code ?? 'Not applicable' }, { label: 'Credits', value: subject.credits == null ? 'Not applicable' : creditNumber(subject.credits) }, { label: 'Pass', value: detail.scheme.result_policy ? 'Frozen policy' : subject.pass_percentage != null ? `${subject.pass_percentage}%` : 'Not configured' }]} />{detail.components.filter(component => component.scheme_subject_id === subject.id).map(component => <Row key={component.id} title={`${component.name} · ${component.weight_percentage}%`} detail={component.assessment_titles.join(' · ') || 'Published source unavailable'} variant="plain" separator />)}</Disclosure>)}{!detail.subjects.length ? <Empty title="No subject plans" message="Map published assessments for the selected report audience and term before activation." /> : null}</Section>
    {detail.scheme.result_policy ? <InfoDisclosure title="Frozen grading policy"><Row title={`${detail.scheme.result_policy.name} · v${detail.scheme.result_policy.version}`} variant="plain" /><PolicyDetails configuration={detail.scheme.result_policy.configuration} /></InfoDisclosure> : <InfoDisclosure title="Grade bands">{detail.bands.map(band => <Row key={band.id} title={`${band.code} · ${band.label}`} detail={`${band.minimum_percentage}–${band.maximum_percentage}%`} variant="plain" />)}</InfoDisclosure>}
  </>;
}

type Remark = { teacher: string; principal: string; commentRevision: number; batchRevision: number };
function ReportBatch({ locale, timeZone, detail, workspace, schoolId, href, root, writer, disabled, canCoordinate, receipt, onDirtyChange, onRevise }: { locale?: string | null; timeZone?: string; detail: ReportBatchDetail; workspace: AcademicReportWorkspace; schoolId: string; href: string; root: string; writer: AcademicReportWriter; disabled: boolean; canCoordinate: boolean; onRevise(): void; receipt: ReportCommand | null; onDirtyChange(dirty: boolean): void; }) {
  const [drafts, setDrafts] = useState<Record<string, Remark>>({}), [note, setNote] = useState<{ value: string; revision: number; status: string } | null>(null), [query, setQuery] = useState(''), [page, setPage] = useState(1);
  const dirty = Object.keys(drafts).length > 0, staleNote = !!note && (note.revision !== detail.batch.revision || note.status !== detail.batch.status), locked = disabled || writer.locked;
  const { id:batchId, revision:batchRevision, status:batchStatus } = detail.batch;
  const changeNote = (value: string) => setNote(current => ({
    value, revision: current?.revision ?? batchRevision, status: current?.status ?? batchStatus,
  }));
  function showReportReview(action: 'review' | 'publish', exactNote: string, confirm: () => void, dismiss?: () => void) {
    const publish = action === 'publish';
    const message = publish
      ? 'This immutable release and its remarks become available to the authorized learners and guardians.'
      : `${detail.batch.scheme_name} · Release ${detail.batch.sequence}

Review note
${exactNote}`;
    Alert.alert(publish ? 'Publish these reports?' : 'Review this release?',message,[
      { text:'Cancel',style:'cancel',onPress:dismiss },
      { text:publish ? 'Publish' : 'Review',onPress:confirm },
    ],{ cancelable:true,onDismiss:dismiss });
  }
  useEffect(() => { onDirtyChange(dirty || !!note?.value); return () => onDirtyChange(false); }, [dirty, note?.value, onDirtyChange]);
  useEffect(() => {
    if (!receipt) return; const kind = reportCommandKind(receipt); if (kind?.target !== detail.batch.id) return;
    if (kind.kind === 'comments') { const result = receipt.result as ReportCommentUpdate, body = JSON.parse(receipt.body) as { expected_batch_revision: number }; setDrafts(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== result.id).map(([id, value]) => [id, result.batch_revision === body.expected_batch_revision + 1 && value.batchRevision === body.expected_batch_revision ? { ...value, batchRevision: result.batch_revision } : value]))); if (result.batch_revision === body.expected_batch_revision + 1) setNote(current => current?.revision === body.expected_batch_revision ? { ...current, revision: result.batch_revision } : current); }
    else setNote(null);
  }, [receipt, detail.batch.id]);
  const learners = detail.students.filter(student => `${student.first_name} ${student.last_name} ${student.admission_number ?? ''} ${student.roll_number ?? ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), currentPage = Math.min(page, Math.max(1, Math.ceil(learners.length / 8)));
  const visibleLearners = learners.slice((currentPage - 1) * 8, currentPage * 8);
  const [packet, setPacket] = useState(0);
  const packetCount = Math.ceil(detail.students.length / reportPrintPacketSize);
  const currentPacket = Math.max(0, Math.min(packet, packetCount - 1));
  const packetStart = currentPacket * reportPrintPacketSize;
  const packetIds = detail.students.slice(packetStart, packetStart + reportPrintPacketSize).map(student => student.id);
  const pdfPath = (kind: 'report'|'transcript', ids: readonly string[]) => {
    const params = new URLSearchParams({kind,revision:String(batchRevision)});
    for (const id of ids) params.append('report_id',id);
    return `${root}/batches/${encodeURIComponent(batchId)}/pdf/?${params}`;
  };
  const printSelection = (ids: readonly string[]) => (request: PrintRequest) =>
    loadPublishedReportPacket({ ...request, batchId, batchRevision, reportIds: ids, workspace });
  const transcripts = (selection: readonly ReportBatchDetail['students'][number][]) => (request: PrintRequest) =>
    loadTranscriptPacket({...request,batchId,batchRevision,learners:selection.map(student=>({reportId:student.id,personId:student.person_id!}))});
  const change = (student: ReportBatchDetail['students'][number], patch: Partial<Pick<Remark, 'teacher' | 'principal'>>) => setDrafts(current => ({ ...current, [student.id]: { ...(current[student.id] ?? { teacher: student.class_teacher_comment, principal: student.principal_comment, commentRevision: student.comment_revision, batchRevision: detail.batch.revision }), ...patch } }));
  const discard = (id: string) => setDrafts(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));
  const act = (action: 'review' | 'publish') => {
    if (!note || staleNote || dirty || locked || note.value.trim().length < 3) return;
    showReportReview(action,note.value.trim(),() => void writer.run({ ownerHref:href,
      endpoint:`${root}/batches/${encodeURIComponent(batchId)}/actions/${action}/`,
      body:{ expected_revision:note.revision,note:note.value.trim() } }));
  };
  return <>
    <DomainText>Release {detail.batch.sequence} · {nice(detail.batch.status)}</DomainText>
    <Facts items={[{ label: 'Learners', value: String(detail.students.length) }, { label: 'Complete', value: String(detail.students.filter(student => student.outcome === 'complete').length) }, { label: 'Incomplete', value: String(detail.students.filter(student => student.outcome === 'incomplete').length) }]} />
    {canCoordinate && batchStatus === 'published' ? <ControlButton title="Prepare a revised release" disabled={locked} onPress={onRevise} /> : null}
    {detail.batch.correction_reason ? <Notice message={`Correction: ${detail.batch.correction_reason}`} /> : null}
    {canCoordinate && ['draft', 'reviewed'].includes(detail.batch.status) ? <Section title={detail.batch.status === 'draft' ? 'Review release' : 'Publish release'}><Field label="Required review or publication note" value={note?.value ?? ''} maxLength={1000} multiline editable={!locked} onChangeText={value => changeNote(value)} />{dirty ? <Notice message="Save or discard unsaved remarks before reviewing or publishing." /> : null}{staleNote ? <><Notice tone="warning" message="This release changed. Your note has not been applied." /><ControlButton title="Use latest release" kind="secondary" disabled={writer.busy} onPress={() => setNote(null)} /></> : null}<ControlButton title={detail.batch.status === 'draft' ? 'Review batch' : 'Publish reports'} disabled={locked || dirty || staleNote || (note?.value.trim().length ?? 0) < 3} busy={writer.busy} onPress={() => act(detail.batch.status === 'draft' ? 'review' : 'publish')} /></Section> : null}
    {batchStatus === 'published' && packetIds.length ? <Section title="Export published reports">
      {packetCount > 1 ? <ChoiceMenu label="Reports to export" value={String(currentPacket)} options={Array.from({ length: packetCount }, (_, index) => ({
        value: String(index),
        label: `Learners ${index * reportPrintPacketSize + 1}–${Math.min((index + 1) * reportPrintPacketSize, detail.students.length)}`,
      }))} disabled={locked} onChange={value => setPacket(Number(value))} /> : null}
      <DomainText>{packetIds.length === 1 ? '1 published report' : `${packetIds.length} published reports`} · Each learner starts on a new page.</DomainText>
      <PublishedPrintControls schoolId={schoolId} labels={['Print reports', 'Save reports as PDF']} disabled={locked} load={printSelection(packetIds)} pdfPath={pdfPath('report',packetIds)} />
    </Section> : null}
    <SearchField label="Find learner" placeholder="Name, roll or admission no." value={query} onChangeText={value => { setQuery(value); setPage(1); }} />
    {canCoordinate && batchStatus==='published' && visibleLearners.length>1 && visibleLearners.every(student=>student.person_id) ?
      <InfoDisclosure title={`Export transcripts for these ${visibleLearners.length} learners`}>
        <PublishedPrintControls schoolId={schoolId} labels={['Print transcripts', 'Save transcripts as PDF']} disabled={locked} load={transcripts(visibleLearners)} pdfPath={pdfPath('transcript',visibleLearners.map(student=>student.id))} />
      </InfoDisclosure> : null}
    <Section title={`${learners.length} learners`}>{visibleLearners.map(student => {
      const commentEndpoint = reportLearnerCommentEndpoint(root, detail.batch, student), course = reportContextKind(detail.batch) === 'learning_offering';
      const draft = drafts[student.id], stale = !!draft && (draft.commentRevision !== student.comment_revision || draft.batchRevision !== detail.batch.revision), immutable = detail.batch.status !== 'draft', primary = reportPrimaryResult(student, detail.batch.result_policy), format = detail.batch.result_policy?.configuration.result_format;
      return <Disclosure key={student.id} title={`${student.roll_number == null ? '' : `${student.roll_number} · `}${student.first_name} ${student.last_name} · ${student.outcome === 'withheld' ? 'Withheld' : primary.value}`}>
        <Facts items={[{ label: 'Admission', value: student.admission_number || 'Not recorded' }, { label: 'Outcome', value: nice(student.outcome) }, { label: primary.label, value: student.outcome === 'withheld' ? 'Withheld' : primary.value }, ...(student.cgpa != null ? [{ label: 'CGPA', value: student.outcome === 'withheld' ? 'Withheld' : resultNumber(student.cgpa, detail.batch.result_policy) }] : [])]} />
        {batchStatus === 'published' ? <PublishedPrintControls schoolId={schoolId} labels={['Print this report', 'Save this report as PDF']} disabled={locked} load={printSelection([student.id])} pdfPath={pdfPath('report',[student.id])} /> : null}
        {canCoordinate && batchStatus==='published' && student.person_id ? <InfoDisclosure title="Export academic transcript">
          <PublishedPrintControls schoolId={schoolId} labels={['Print transcript', 'Save transcript as PDF']} disabled={locked} load={transcripts([student])} pdfPath={pdfPath('transcript',[student.id])} />
        </InfoDisclosure> : null}
        {student.gpa_unavailable_reason || student.cgpa_unavailable_reason ? <Notice message={`Calculation unavailable: ${nice(student.cgpa_unavailable_reason ?? student.gpa_unavailable_reason ?? '')}. Missing results have not been converted to zero.`} /> : null}
        {detail.subjects.filter(subject => subject.report_student_id === student.id).map(subject => {
          const withheld = student.outcome === 'withheld' || subject.outcome === 'withheld';
          return <Disclosure key={subject.id} title={subject.subject_name}>
            <Facts items={[{ label: 'Outcome', value: nice(subject.outcome) }, { label: 'Result', value: withheld ? 'Withheld' : format === 'grade' ? subject.grade || 'Not recorded' : format === 'gpa' ? `${subject.grade_points == null ? 'Unknown' : resultNumber(subject.grade_points, detail.batch.result_policy)} grade points` : subject.percentage != null ? `${resultNumber(subject.percentage, detail.batch.result_policy)}%` : 'Not recorded' }, { label: 'Grade', value: withheld ? 'Withheld' : subject.grade || 'Not recorded' }, { label: 'Pass', value: withheld ? 'Withheld' : subject.passed === null ? 'Not determined' : subject.passed ? 'Pass' : 'Below pass' }, ...(subject.course_code ? [{ label: 'Course code', value: subject.course_code }] : []), ...(subject.credits != null ? [{ label: 'Credits', value: creditNumber(subject.credits) }] : [])]} />
            {detail.components.filter(component => component.report_subject_id === subject.id).map(component => <Row key={component.id} title={`${component.component_name} · ${component.weight_percentage}% weight`} detail={withheld ? `${nice(component.outcome)} · result withheld` : component.percentage != null ? `${component.percentage}% · ${nice(component.outcome)}` : nice(component.outcome)} variant="plain" separator />)}
          </Disclosure>;
        })}
        {!immutable || draft ? <Section title="Remarks"><Field label={course ? 'Course remark' : 'Class teacher remark'} value={draft?.teacher ?? student.class_teacher_comment} maxLength={1000} multiline editable={!locked && !immutable} onChangeText={teacher => change(student, { teacher })} />{canCoordinate ? <Field label={course ? 'Institution remark' : 'Principal remark'} value={draft?.principal ?? student.principal_comment} maxLength={1000} multiline editable={!locked && !immutable} onChangeText={principal => change(student, { principal })} /> : student.principal_comment ? <Row title="Principal" detail={student.principal_comment} variant="plain" /> : null}{draft && (stale || immutable) ? <Notice tone="warning" message="The saved remarks or release changed. Your unsaved remarks have not been applied." /> : null}<ControlButton title="Save remarks" disabled={locked || immutable || stale || !draft || !commentEndpoint} busy={writer.busy} onPress={() => { if (draft && commentEndpoint) void writer.run({ ownerHref: href, endpoint: commentEndpoint, method: 'PUT', body: { expected_revision: draft.commentRevision, expected_batch_revision: draft.batchRevision, class_teacher_comment: draft.teacher, principal_comment: draft.principal } }); }} />{draft ? <ControlButton title={stale || immutable ? 'Use saved remarks' : 'Discard changes'} kind="secondary" disabled={writer.busy} onPress={() => discard(student.id)} /> : null}</Section> : student.class_teacher_comment || student.principal_comment ? <Section title="School remarks">{student.class_teacher_comment ? <Row title="Class teacher" detail={student.class_teacher_comment} variant="plain" /> : null}{student.principal_comment ? <Row title="Principal" detail={student.principal_comment} variant="plain" /> : null}</Section> : null}
      </Disclosure>;
    })}{!learners.length ? <Empty title="No learners match this search" /> : null}</Section>
    <DomainPages page={currentPage} hasMore={currentPage * 8 < learners.length} onChange={setPage} />
    <InfoDisclosure title="Record details"><Facts items={[{ label: 'Generated', value: date(detail.batch.generated_at, locale, timeZone) }, { label: 'Published', value: date(detail.batch.published_at, locale, timeZone) }, { label: 'Revision', value: String(detail.batch.revision) }, { label: 'Review note', value: detail.batch.review_note || 'Not recorded' }, { label: 'Publication note', value: detail.batch.publication_note || 'Not recorded' }]} />{detail.batch.result_policy ? <PolicyDetails configuration={detail.batch.result_policy.configuration} /> : null}</InfoDisclosure>
  </>;
}
