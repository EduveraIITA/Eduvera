import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import * as Crypto from 'expo-crypto';
import type { TeacherAttendanceResponse } from '../../../packages/contracts/src/wire/features/operations/api';
import { AttendanceOfflineStatus, useAttendanceOfflineContinuity, type AttendanceOfflineScreen } from './AttendanceOfflineSync';
import { Alert } from '../ui/Alert';
import type { WorkspaceAreaSurface, WorkspaceManifest } from '../../../packages/contracts/src/workspace';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, captureApiContext, getApiOrigin } from '../lib/api';
import { academicAttendanceHistoryLabels, academicAttendanceHistoryPath, academicAttendanceHref, academicAttendancePath, academicAttendanceSource, academicRosterPage, academicStatusLabels, assertAcademicAttendanceAccess, isDailyAttendanceProjection, normalizeAcademicAttendanceDetail, normalizeAcademicAttendanceHistory, type AcademicAttendanceDetail, type AcademicAttendanceSource, type AcademicAttendanceStatus } from '../lib/academic-attendance';
import { useApi, useCampusReadInterval } from '../lib/query';
import { attendanceOnlineWriteAvailable } from '../lib/attendance-offline-store';
import { useAcademicRegisterAction } from '../lib/use-academic-register-action';
import { useAcademicSessionCommand } from '../lib/use-academic-session-command';
import type { AcademicSessionMark } from '../lib/academic-session-command';
import { Button, Empty, Field, LinkButton, Loading, Notice, Page, usePageScroll } from '../ui/components';
import { AttendanceDateBar, AttendanceSearch } from '../ui/AttendanceControls';
import { AttendanceClassReports, AttendanceSessionExport } from './AttendanceClassReports';
import { ControlButton, Disclosure, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { AttendanceParticipantRow } from '../ui/AttendanceParticipantRow';
import { useTheme } from '../ui/theme';
import { AttendanceSheet } from './attendance/AttendanceSheet';
import { CreateAttendanceQuestion,useAttendanceQuestionRecovery } from './AttendanceInsightsScreen';
import { ChoiceMenu } from '../ui/DomainControls';
import { AttendancePhotoScreen } from './AttendancePhotoScreen';
import { syntheticAttendancePreviewAllowed, syntheticAttendancePortraits } from '../lib/academic-attendance-synthetic-preview';
import { AcademicAttendanceRoster } from './AcademicAttendanceRoster';

export interface AcademicAttendanceScreenProps {
  href: string;
  onNavigate: (href: string) => void;
  manifest: WorkspaceManifest;
  source: AcademicAttendanceSource;
  downloadedOnly?: boolean;
  onRefreshAccess?(): void;
}
const message = (cause: unknown) => cause instanceof Error ? cause.message : 'This academic register could not be verified.';
const statusOptions = (Object.entries(academicStatusLabels) as Array<[AcademicAttendanceStatus, string]>).map(([value, label]) => ({ value, label }));
function moment(value: string) { if (!value) return ''; try { return new Date(value).toLocaleString(); } catch { return value; } }
function day(value: string) { try { return new Date(`${value}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); } catch { return value; } }

/** Academic source adapter; session writes recover only through exact keyed receipts. */
export function AcademicAttendanceScreen({ href, onNavigate, manifest, source, downloadedOnly = false, onRefreshAccess }: AcademicAttendanceScreenProps) {
  const { schoolId, user, environment, scopeKey, status: sessionStatus } = useSession();
  const focused = useIsFocused(), offline = useAttendanceOfflineContinuity();
  const { complete } = useCampusNavigation(href);
  const access = useMemo(() => {
    try { if (!schoolId || !user) throw new Error('Choose your account and campus before opening attendance.'); const requested = academicAttendanceSource(href); if (!requested || academicAttendanceHref(requested) !== academicAttendanceHref(source)) throw new Error('The academic source changed. Open the current register again.'); return { surface: assertAcademicAttendanceAccess(manifest, source, { actorUserId: user.id, institutionId: schoolId, environment },href.split('?')[0] === '/areas/attendance/coordination' ? 'coordination' : 'registers'), error: '' }; }
    catch (cause) { return { surface: null, error: message(cause) }; }
  }, [manifest, source, href, schoolId, user?.id, environment]);
  const path = academicAttendancePath(source);
  const liveInterval=useCampusReadInterval(path,60_000);
  const projection = !!access.surface && isDailyAttendanceProjection(access.surface);
  const query = useQuery<unknown,Error>({queryKey: ['campus',scopeKey,path,...(projection ? ['projection'] : [])],queryFn: ({signal}) => source.kind === 'daily_class' && !projection && !offline.blocked ? offline.load(source.classSectionId,source.date,() => apiFetch<TeacherAttendanceResponse>(path,{signal})) : apiFetch<unknown>(path,{signal}),enabled: focused && !!access.surface && sessionStatus === 'authenticated' && !environment.unavailable && (source.kind !== 'daily_class' || projection || offline.ready),staleTime: 15_000,retry: false,refetchInterval:liveInterval});
  const { downloadedRegister, pending: captures } = offline;
  const raw = useMemo(() => {
    if (!downloadedOnly) return query.data;
    if (source.kind !== 'daily_class' || projection || sessionStatus !== 'authenticated') return null;
    try { return downloadedRegister(source.classSectionId, source.date); } catch { return null; }
  }, [downloadedOnly, query.data, source, projection, sessionStatus, downloadedRegister, captures, offline.ready, offline.blocked]);
  const refresh = () => {
    if (downloadedOnly) onRefreshAccess?.();
    void query.refetch();
  };
  const resolved = useMemo(() => {
    try { return { data: raw && access.surface && schoolId ? normalizeAcademicAttendanceDetail(raw, source, schoolId, access.surface) : null, error: '' }; }
    catch (cause) { return { data: null, error: message(cause) }; }
  }, [raw, source, schoolId, access.surface]);
  if (access.error) return <Page title="Attendance"><Empty title="This register is unavailable" message={access.error} /><ScreenBack title="Back to registers" fallbackHref="/areas/attendance/registers" /></Page>;
  if (query.isPending && !resolved.data && !downloadedOnly) return <Page title="Attendance"><Loading label="Opening academic register…" /></Page>;
  const accessLost = query.isError && [401,403,404].includes(Number((query.error as {status?: number})?.status));
  if (accessLost || resolved.error || !resolved.data) return <Page title="Attendance">
    <Empty title="The academic register could not be opened" message={resolved.error || query.error?.message || 'Refresh to confirm the exact source register.'} onRetry={refresh} />
    {source.kind === 'daily_class' && !projection && !accessLost && offline.blocked
      ? <AttendanceOfflineStatus offline={offline} classSectionId={source.classSectionId} date={source.date} onReload={() => void query.refetch()} /> : null}
    <ScreenBack title="Back to registers" fallbackHref="/areas/attendance/registers" />
  </Page>;
  return <Page title={resolved.data.session?.subjectName || resolved.data.className}
    subtitle={resolved.data.session ? `${resolved.data.className} · Attendance` : 'Daily attendance'}
    refreshing={query.isRefetching} onRefresh={refresh}>
    <AcademicRegisterReview key={`${scopeKey}:${academicAttendancePath(source)}:${projection}`} href={href} onNavigate={onNavigate} raw={raw as AttendanceOfflineScreen} readFailure={query.isError && !downloadedOnly ? query.error.message : ''} canAskQuestion={!downloadedOnly && !projection && manifest.areas.find(area => area.key === 'attendance')?.capabilities.includes('followups.manage') === true} data={resolved.data} source={source} surface={access.surface!} offline={offline} onDateChange={(date, discarded) => (discarded ? complete : onNavigate)(source.kind === 'daily_class' ? academicAttendanceHref({ ...source, date }).replace('/areas/attendance/registers',href.split('?')[0]!) : `/areas/attendance/registers?${new URLSearchParams({ date })}`)} onRefresh={refresh} refreshing={query.isRefetching} />
  </Page>;
}

function AcademicRegisterReview({ data, source, surface, onDateChange, onRefresh, refreshing,href,onNavigate,canAskQuestion,readFailure,raw,offline }: { offline: ReturnType<typeof useAttendanceOfflineContinuity>; raw: AttendanceOfflineScreen; data: AcademicAttendanceDetail; source: AcademicAttendanceSource; surface: WorkspaceAreaSurface; onDateChange: (date: string, discarded?: boolean) => void; onRefresh: () => void; refreshing: boolean;href: string;onNavigate(href: string): void;canAskQuestion: boolean;readFailure: string }) {
  const { environment, user } = useSession(), { colors } = useTheme(), scrollToTop = usePageScroll(), focused = useIsFocused();
  const active = useRef(focused); active.current = focused;
  useEffect(() => () => { active.current = false; },[]);
  const projection = isDailyAttendanceProjection(surface);
  const devicePending = !projection && source.kind === 'daily_class' && offline.hasPending(source.classSectionId,source.date);
  const offlineSnapshot = source.kind === 'daily_class' && raw.offline_snapshot === true;
  const fixtureScope = JSON.stringify({ schoolId: data.schoolId, classId: data.classId, date: data.date, learnerIds: data.roster.map(row => row.id) });
  const previewEnabled = syntheticAttendancePreviewAllowed(typeof __DEV__ !== 'undefined' && __DEV__, Platform.OS, typeof window === 'undefined' ? null : window.location)
    && data.schoolId === 'e206b59e-65f7-427d-a24a-dc45e0eaf8f0' && data.classId === 'bfc9288d-b4e2-4084-97e8-e75d2fbcb758' && !offlineSnapshot;
  const [preview, setPreview] = useState<{ scope: string; portraits: Record<string, string> } | null>(null);
  useEffect(() => {
    if (!previewEnabled) return;
    const controller = new AbortController();
    void fetch('/test-fixtures/attendance-50/manifest.json', { signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error('Fixture unavailable'); return response.json(); })
      .then(value => { const portraits = syntheticAttendancePortraits(value, JSON.parse(fixtureScope)); if (portraits && !controller.signal.aborted) setPreview({ scope: fixtureScope, portraits }); })
      .catch(() => {});
    return () => controller.abort();
  }, [previewEnabled, fixtureScope]);
  const syntheticPortraits = previewEnabled && preview?.scope === fixtureScope ? preview.portraits : null;

  const toMarks = (detail: AcademicAttendanceDetail): AcademicSessionMark[] => detail.roster.map(row => ({ student_id: row.id, status: row.status, remarks: row.remarks }));
  const [basis, setBasis] = useState(data), [marks, setMarks] = useState(() => toMarks(data)), [reason, setReason] = useState(''), [notice, setNotice] = useState(''), [noticeTone,setNoticeTone] = useState<'success' | 'warning'>('success');
  const [search, setSearch] = useState(''), [onlyUnrecorded, setOnlyUnrecorded] = useState(false), [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(() => Math.floor(Math.max(0, data.roster.findIndex(row => source.studentId?.toLowerCase() === row.id.toLowerCase())) / 8) + 1), [historyOpen, setHistoryOpen] = useState(false), [historyPage, setHistoryPage] = useState(1), [originalOpen, setOriginalOpen] = useState(false), [originalPage, setOriginalPage] = useState(1);
  const [captureSource,setCaptureSource] = useState<'live_app' | 'paper' | 'office'>(new URLSearchParams(href.split('?')[1] ?? '').get('source') === 'paper' ? 'paper' : 'live_app'), [sourceReference,setSourceReference] = useState(''), [unlockReason,setUnlockReason] = useState(''), [unlockOpen,setUnlockOpen] = useState(false), [evidenceOpen,setEvidenceOpen] = useState(false), [evidenceNotes,setEvidenceNotes] = useState<Record<string,string>>({});
  const sourceOperation=useRef(false),[deviceSaving,setDeviceSaving]=useState(false);
  const [questionStudent,setQuestionStudent] = useState(''),[photoOpen,setPhotoOpen]=useState(false),[photoSessionId,setPhotoSessionId]=useState('');
  const savedQuestion = useAttendanceQuestionRecovery(href);
  const retainedQuestion = projection ? null : savedQuestion;
  const resumedQuestion = useRef('');
  useEffect(() => {if(retainedQuestion && resumedQuestion.current !== retainedQuestion.key){resumedQuestion.current = retainedQuestion.key;setQuestionStudent(retainedQuestion.studentId);}},[retainedQuestion?.key]);
  const origin = getApiOrigin();
  const scope = useMemo(() => ({ actorId: user!.id, schoolId: data.schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin }), [user?.id, data.schoolId, environment.mode, environment.namespace_id, origin]);
  const write = useAcademicSessionCommand(scope, source.kind === 'scheduled_session' ? source.sessionId : null, surface, accepted => { setBasis(accepted); setMarks(toMarks(accepted)); setReason(''); setPhotoSessionId(''); setNotice('Session attendance saved.'); onRefresh(); }, href);
  const action = useAcademicRegisterAction(scope,source,surface,(accepted,receipt) => { setBasis(accepted); setMarks(toMarks(accepted)); setReason(''); setUnlockReason(''); setUnlockOpen(false); setEvidenceNotes({}); setSourceReference(''); if(receipt.status === 'accepted')setPhotoSessionId(''); setNoticeTone(receipt.status === 'accepted' ? 'success' : 'warning'); setNotice(receipt.message); onRefresh(); }, href);
  const busy = write.busy || action.busy || offline.busy || deviceSaving, pending = write.pending || action.pending || devicePending, locked = write.locked || action.locked || !!readFailure || deviceSaving || devicePending || source.kind === 'daily_class' && !attendanceOnlineWriteAvailable(offline, source.classSectionId, source.date);
  const canReview = surface.capabilities.includes('attendance.review');
  const changed = marks.some(mark => { const saved = basis.roster.find(row => row.id === mark.student_id); return !saved || saved.status !== mark.status || saved.remarks.trim() !== mark.remarks.trim(); });
  const dirty = changed || !!reason.trim() || !!unlockReason.trim() || Object.values(evidenceNotes).some(value => !!value.trim()) || !!sourceReference.trim() || !!photoSessionId, conflict = data.register.revision > basis.register.revision && dirty;
  const editable = basis.availability.canMark && data.availability.canMark && basis.register.state !== 'locked' && !locked && !conflict && !questionStudent && !photoOpen;
  useEffect(() => { if (!dirty && !pending && !busy && !questionStudent && data.register.revision >= basis.register.revision) { setBasis(data); setMarks(toMarks(data)); } }, [data, dirty, pending, busy,questionStudent]);
  const discard = (after?: () => void) => Alert.alert('Load saved attendance?', 'Your unsent marks and notes will be replaced with the current saved register.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Load saved', style: 'destructive', onPress: () => { const current = data.register.revision >= basis.register.revision ? data : basis; setBasis(current); setMarks(toMarks(current)); setReason(''); setUnlockReason(''); setEvidenceNotes({}); setSourceReference(''); setPhotoSessionId(''); setNotice(''); if (after) { after(); } } }]);
  useScreenExitGuard({ dirty: dirty && !pending, blocked: busy, title: 'Leave unsaved attendance?', message: 'Your unsent marks and notes will be lost. A retained submitted action remains recoverable.' });
  const canShowHistory = historyOpen && !offlineSnapshot;
  const history = useApi<unknown>(canShowHistory ? academicAttendanceHistoryPath(source) : null);
  const historyProof = useMemo(() => { try { return { rows: history.data ? normalizeAcademicAttendanceHistory(history.data, source, basis) : [], error: '' }; } catch (cause) { return { rows: [], error: message(cause) }; } }, [history.data, source, basis]);
  const displayed = basis.roster.map(row => { const mark = marks.find(item => item.student_id === row.id); return pending ? row : { ...row, status: mark?.status ?? null, remarks: mark?.remarks ?? row.remarks }; });
  const roster = academicRosterPage(displayed, search, onlyUnrecorded, page), recorded = displayed.filter(row => row.status !== null).length;
  const status = basis.register.state === 'locked' ? 'Final' : basis.register.state === 'submitted' ? 'Submitted' : 'Draft';
  const sessionOptions = statusOptions.filter(option => source.kind === 'daily_class' || option.value !== 'half_day');
  const update = (id: string, change: { status?: AcademicAttendanceStatus | null; remarks?: string }) => { if (!editable) return; setNotice(''); setMarks(rows => rows.map(row => row.student_id === id ? { ...row, ...change } : row)); };
  const markAll = () => { if (!editable) return; Alert.alert(`Mark all ${basis.roster.length} learners present?`, 'This changes every learner in this register, including other pages. Use only for attendance you observed. You can change any mark before submitting.', [{ text: 'Keep current marks', style: 'cancel' }, { text: 'Mark all present', onPress: () => { setNotice(''); setMarks(rows => rows.map(row => ({ ...row, status: 'present' }))); } }]); };
  const saveOnDevice = async () => {
    const guard = captureApiContext();
    if(sourceOperation.current)return;sourceOperation.current=true;setDeviceSaving(true);
    try {
      if (!active.current || source.kind !== 'daily_class' || !editable || pending || !offline.ready || offline.blocked || raw.register.revision !== basis.register.revision) throw new Error('Confirm the current roster and finish any retained action before saving device observations.');
      const records = marks.map(row => { if (!row.status) throw new Error('Review one attendance status for every learner.'); return {...row,status: row.status}; });
      guard.assertCurrent();
      const saved = await offline.prepareOfflineCapture(raw,{records,expected_revision: basis.register.revision,idempotency_key: Crypto.randomUUID(),...(reason.trim() ? {reason: reason.trim()} : {}),...(photoSessionId ? {photo_session_id: photoSessionId} : {}),source: captureSource,source_reference: sourceReference,observed_at: environment.virtual_clock?.now ?? new Date().toISOString()});
      guard.assertCurrent(); if (!active.current) return;
      const detail = normalizeAcademicAttendanceDetail(saved,source,basis.schoolId,surface); setBasis(detail);setMarks(toMarks(detail));setReason('');setSourceReference('');setPhotoSessionId('');setNoticeTone('warning');setNotice('Saved securely on this device. These observations are not submitted attendance.');onRefresh();
    } catch(cause) { try { guard.assertCurrent(); if(active.current) { setNoticeTone('warning');setNotice(message(cause)); } } catch {} } finally {sourceOperation.current=false;if(active.current)setDeviceSaving(false);}
  };
  const runRegisterAction: typeof action.run = async (...args) => {
    try {
      if (offlineSnapshot) throw new Error('Reconnect and load the current school register before changing it.');
      if (source.kind === 'daily_class') offline.assertOnlineAvailable(source.classSectionId, source.date);
      return await action.run(...args);
    } catch (cause) {
      setNoticeTone('warning');
      setNotice(message(cause));
      return false;
    }
  };
  const submit = async () => {
    if (sourceOperation.current || offlineSnapshot || devicePending || !editable) return;
    sourceOperation.current = true;
    setNotice('');
    try {
      if (source.kind === 'daily_class') {
        await runRegisterAction('daily_capture', basis, { records: marks, reason, captureSource, sourceReference,
          ...(photoSessionId ? { photoSessionId } : {}), observedAt: environment.virtual_clock?.now ?? new Date().toISOString() });
      } else {
        await write.submit(basis, marks, reason, photoSessionId || undefined);
      }
    } finally { sourceOperation.current = false; }
  };
  const finalize = () => Alert.alert('Finalize this register?','Teachers cannot correct a final register until an authorized reviewer reopens it.',[{ text: 'Keep submitted',style: 'cancel' },{ text: 'Finalize register',onPress: () => { void runRegisterAction('finalize',basis,{}); } }]);
  const decide = (id: string,accepted: boolean) => { if (changed || reason.trim()) { setNotice('Save or discard register edits before reviewing a check-in.'); return; } void action.run(accepted ? 'evidence_accept' : 'evidence_reject',basis,{ evidenceId: id,reason: evidenceNotes[id] ?? '' }); };
  const changePage = (next: number) => { setPage(next); scrollToTop(); };
  const historyPages = Math.max(1, Math.ceil(historyProof.rows.length / 8)), currentHistoryPage = Math.min(historyPage, historyPages);
  const pendingMarks = write.pending ? (JSON.parse(write.pending.body) as { records: Array<{ student_id: string; status: AcademicAttendanceStatus; remarks: string }> }).records : [];
  const actionBody = action.pending ? JSON.parse(action.pending.body) as {records?: Array<{student_id: string;status: AcademicAttendanceStatus;remarks: string}>;reason?: string;note?: string;source_reference?: string;observed_at?: string} : null;
  const retainedMarks = actionBody?.records ?? pendingMarks;
  const originalPages = Math.max(1, Math.ceil(retainedMarks.length / 8)), currentOriginalPage = Math.min(originalPage, originalPages);
  const selectDate = (next: string) => { if (next === basis.date || pending || busy) return; if (dirty) discard(() => onDateChange(next, true)); else onDateChange(next); };
  const questionOptions = basis.roster.filter(row => row.attendanceId && row.attendanceRevision && ['absent','late','half_day'].includes(row.status ?? ''));
  const questionPerson = questionOptions.find(row => row.id === questionStudent) ?? (retainedQuestion && retainedQuestion.studentId === questionStudent ? {id: retainedQuestion.studentId,name: basis.roster.find(row => row.id === retainedQuestion.studentId)?.name ?? 'Original learner',attendanceId: retainedQuestion.attendanceId,attendanceRevision: retainedQuestion.revision,status: retainedQuestion.status as AcademicAttendanceStatus} : undefined);
  if(photoOpen) return <AttendancePhotoScreen href={href} basis={{...basis,roster:displayed}} source={source} surface={surface} disabled={locked || !!pending || conflict || !!readFailure} onNavigate={onNavigate} onClose={()=>setPhotoOpen(false)} onApply={(records,id)=>{setMarks(current=>current.map(mark=>({...mark,...records.find(row=>row.student_id===mark.student_id)})));setPhotoSessionId(id);setPhotoOpen(false);setNoticeTone('success');setNotice('Photo review added to your unsent draft. Review the marks and submit the register to record attendance.');}}/>;
  return <>
    {projection ? <Notice variant="plain" message="You can view this register and its history." /> : null}
    {source.kind === 'daily_class' && !projection ? <AttendanceOfflineStatus offline={offline} classSectionId={source.classSectionId} date={source.date} onReload={onRefresh} /> : null}
    {offlineSnapshot && !devicePending ? <Notice tone="warning" message="Showing the signed roster saved on this device. Review observations and use Save on device; online submission requires a fresh school read." /> : null}
    {readFailure ? <Notice tone="warning" message={`The register could not refresh. Your unsent marks and notes are retained; new actions are disabled until a fresh read succeeds. ${readFailure}`} /> : null}
    <View style={styles.toolbar}>
      <Text style={[styles.body, styles.context, { color: colors.muted }]}>
        {[status, basis.session ? day(basis.date) : basis.term, basis.session?.periodNumber ? `Period ${basis.session.periodNumber}` : '',
          basis.session ? `${basis.session.startsAt.slice(0, 5)}–${basis.session.endsAt.slice(0, 5)}` : '', basis.room].filter(Boolean).join(' · ')}
      </Text>
      {!offlineSnapshot ? <LinkButton title="History" onPress={() => { setHistoryPage(1); setHistoryOpen(true); }} /> : null}
    </View>
    {source.kind === 'daily_class'
      ? <AttendanceDateBar date={basis.date} onChange={selectDate} disabled={busy || !!pending || !!questionStudent} />
      : <LinkButton title="Other registers" disabled={busy || !!pending} onPress={() => {
        onNavigate(`/areas/attendance/registers?${new URLSearchParams({ date: basis.date })}`);
      }} />}
        {!offlineSnapshot && !projection ? source.kind === 'daily_class' ? <AttendanceClassReports classId={source.classSectionId}
      schoolId={basis.schoolId} date={basis.date} disabled={!!readFailure || busy || !!pending || dirty} />
      : <><AttendanceSessionExport detail={basis} disabled={!!readFailure || busy || !!pending || dirty} /><AttendanceClassReports classId={basis.classId} schoolId={basis.schoolId} date={basis.date} scope="session" disabled={!!readFailure || busy || !!pending || dirty}/></> : null}
<View style={[styles.toolbar, styles.progress, { borderColor: colors.border }]}>
      <Text accessibilityLiveRegion="polite" style={[styles.body, { color: colors.ink }]}>
        {recorded} of {basis.roster.length} marked{dirty && !pending ? ' · Unsaved' : ''}
      </Text>
      <View style={styles.tools}>
        <LinkButton title={filtersOpen ? 'Hide filters' : 'Find & filter'} expanded={filtersOpen} onPress={() => {
          setFiltersOpen(!filtersOpen);
          if (filtersOpen) { setSearch(''); setOnlyUnrecorded(false); setPage(1); }
        }} />
        {basis.availability.canMark ? <LinkButton title="Mark all present" disabled={!editable || !basis.roster.length} onPress={markAll} /> : null}
      </View>
    </View>
    {filtersOpen ? <><AttendanceSearch label="Search learners" placeholder="Name, admission no. or roll" value={search} onChangeText={value => { setSearch(value.slice(0, 120)); setPage(1); }} /><SegmentedControl label="Filter learners" value={onlyUnrecorded ? 'unrecorded' : 'all'} options={[{ value: 'all', label: 'All', count: basis.roster.length }, { value: 'unrecorded', label: 'Not recorded', count: basis.roster.length - recorded }]} onChange={value => { setOnlyUnrecorded(value === 'unrecorded'); setPage(1); }} /></> : null}
    {basis.availability.reason ? <Notice message={basis.availability.reason} tone="warning" /> : null}
    {basis.pendingEvidence ? <><Notice tone="warning" message={`${basis.pendingEvidence} attendance ${basis.pendingEvidence === 1 ? 'report awaits' : 'reports await'} a decision.`} />{source.kind === 'scheduled_session' && canReview ? <ControlButton title={evidenceOpen ? 'Hide check-in reports' : 'Review check-in reports'} onPress={() => setEvidenceOpen(!evidenceOpen)} /> : null}</> : null}
    {evidenceOpen && source.kind === 'scheduled_session' && canReview ? <View style={styles.retained}>{basis.evidenceRows?.map(report => <View key={report.id} style={[styles.history,{ borderColor: colors.border }]}><Text style={[styles.name,{ color: colors.ink }]}>{report.name || 'Learner check-in'}</Text><Text style={[styles.body,{ color: colors.muted }]}>{report.admissionNumber} · {report.captureChannel} · {moment(report.observedAt)}</Text><Field label="Verification note" value={evidenceNotes[report.id] ?? ''} maxLength={500} editable={!locked && !changed} onChangeText={value => setEvidenceNotes(current => ({ ...current,[report.id]: value }))} /><View style={styles.toolbar}><Button title="Accept report" disabled={locked || changed || (evidenceNotes[report.id]?.trim().length ?? 0) < 3} onPress={() => decide(report.id,true)} /><Button title="Reject report" kind="secondary" disabled={locked || changed || (evidenceNotes[report.id]?.trim().length ?? 0) < 3} onPress={() => decide(report.id,false)} /></View></View>)}</View> : null}
    {canReview ? <View style={styles.retained}>{basis.register.state === 'submitted' && !basis.register.autoFinalizeAt ? <Button title="Finalize register" kind="secondary" disabled={locked || dirty || !!basis.pendingEvidence || !!questionStudent} onPress={finalize} /> : null}{basis.register.autoFinalizeAt ? <Notice message={`Automatic finalization is scheduled for ${moment(basis.register.autoFinalizeAt)}.`} /> : null}{basis.register.state === 'locked' ? <><ControlButton title={unlockOpen ? 'Close reopening note' : 'Reopen for correction'} disabled={busy || !!pending || !!questionStudent} onPress={() => setUnlockOpen(!unlockOpen)} />{unlockOpen ? <><Field label="Why does this final register need correction?" value={unlockReason} maxLength={500} editable={!locked && !questionStudent} onChangeText={setUnlockReason} /><Button title="Reopen register" disabled={locked || !!questionStudent || unlockReason.trim().length < 3} onPress={() => { void runRegisterAction('reopen',basis,{ reason: unlockReason }); }} /></> : null}</> : null}</View> : null}
    {source.kind === 'daily_class' && canReview && basis.availability.canMark ? <Disclosure title={`Observation source · ${captureSource === 'paper' ? 'Paper' : captureSource === 'office' ? 'Office' : 'App'}`}
      defaultOpen={captureSource !== 'live_app'}><SegmentedControl label="Attendance observation source" value={captureSource} options={[{ value: 'live_app',label: 'Observed in app' },{ value: 'paper',label: 'Paper register' },{ value: 'office',label: 'Office report' }]} onChange={value => setCaptureSource(value as typeof captureSource)} disabled={locked || !!questionStudent} />{captureSource !== 'live_app' ? <Field label="Source reference" value={sourceReference} maxLength={160} editable={!locked && !questionStudent} placeholder="Register or report reference" onChangeText={setSourceReference} /> : null}</Disclosure> : null}
    {basis.cameraAssisted && surface.capabilities.includes('photo.use') && basis.availability.canMark ? <Button title={photoSessionId ? 'Review another authorized photo' : 'Photo-assisted review'} kind="secondary" disabled={!editable || !!pending || offlineSnapshot} onPress={()=>setPhotoOpen(true)}/> : null}
    {photoSessionId ? <Notice message="Reviewed photo suggestions are in this local draft. Submit the register to record the reviewed attendance."/> : null}
    {basis.latestCapture && basis.latestCapture.status !== 'accepted' ? <Notice tone="warning" message={`Last observation: ${basis.latestCapture.status}. This is not an accepted attendance decision.`} /> : null}
    {action.error ? <Notice tone="danger" message={action.error} /> : null}
    {action.pending ? <View style={styles.retained}><Notice tone="warning" message={action.pending.phase === 'received' ? action.pending.receipt?.message ?? 'The original receipt is retained. Refresh its register to finish recovery.' : 'The exact academic action is retained. Recovery preserves its original source, reviewed revision, marks, note, observed time and key.'} /><Button title={action.pending.phase === 'received' ? 'Refresh received action' : 'Retry original action'} disabled={projection && action.pending.phase !== 'received'} busy={action.busy} onPress={() => void action.recover()} /><InfoDisclosure title="Original retained action"><Text style={[styles.body,{color: colors.muted}]}>{action.pending.kind === 'daily_capture' ? `${retainedMarks.length} learner observations` : action.pending.kind === 'finalize' ? 'Finalize register' : action.pending.kind === 'reopen' ? 'Reopen register for correction' : action.pending.kind === 'evidence_accept' ? 'Accept check-in report' : 'Reject check-in report'} · Reviewed revision {action.pending.expectedRevision}{actionBody?.observed_at ? `\nObserved ${moment(actionBody.observed_at)}` : ''}{actionBody?.source_reference ? `\nSource reference: ${actionBody.source_reference}` : ''}{actionBody?.reason || actionBody?.note ? `\n${actionBody.reason || actionBody.note}` : ''}</Text>{retainedMarks.slice((currentOriginalPage-1)*8,currentOriginalPage*8).map(mark => <AttendanceParticipantRow key={mark.student_id} participant={{id: mark.student_id,name: basis.roster.find(row => row.id === mark.student_id)?.name ?? 'Learner from retained roster'}} status={mark.status} remarks={mark.remarks} disabled readOnly statusOptions={sessionOptions} />)}{originalPages>1 ? <View style={styles.toolbar}><LinkButton title="Previous original marks" disabled={currentOriginalPage<=1} onPress={() => setOriginalPage(currentOriginalPage-1)} /><Text style={[styles.caption,{color: colors.muted}]}>{currentOriginalPage} of {originalPages}</Text><LinkButton title="Next original marks" disabled={currentOriginalPage>=originalPages} onPress={() => setOriginalPage(currentOriginalPage+1)} /></View> : null}</InfoDisclosure></View> : null}
    {conflict && !pending ? <><Notice tone="warning" message="The saved register changed while you were editing. Your local marks were kept. Load saved attendance and review it before submitting a new correction." /><LinkButton title="Load saved attendance" onPress={() => discard()} /></> : null}
    {notice ? <Notice tone={noticeTone} message={notice} /> : null}
    {write.error ? <Notice tone="danger" message={write.error} /> : null}
    {write.pending ? <View style={styles.retained}><Notice tone={write.pending.phase === 'accepted' ? 'success' : 'warning'} message={write.pending.phase === 'accepted' ? 'The original submission was accepted. Refresh its saved record to finish local recovery.' : `The original ${pendingMarks.length}-learner submission from revision ${write.pending.expectedRevision} is not confirmed. Last reviewed saved rows are shown below. Retry sends its unchanged marks and original key.`} /><Button title={write.pending.phase === 'accepted' ? 'Refresh accepted submission' : 'Retry original submission'} busy={write.busy} onPress={() => void write.recover()} /><LinkButton title="Original submission details" expanded={originalOpen} onPress={() => setOriginalOpen(!originalOpen)} />{originalOpen ? <>
      {pendingMarks.slice((currentOriginalPage - 1) * 8, currentOriginalPage * 8).map(mark => <AttendanceParticipantRow key={mark.student_id} participant={{ id: mark.student_id, name: basis.roster.find(row => row.id === mark.student_id)?.name ?? `Learner ${mark.student_id}` }} status={mark.status} remarks={mark.remarks} disabled readOnly statusOptions={sessionOptions} />)}
      {originalPages > 1 ? <View style={styles.toolbar}><LinkButton title="Previous original marks" disabled={currentOriginalPage <= 1} onPress={() => setOriginalPage(currentOriginalPage - 1)} /><Text style={[styles.caption, { color: colors.muted }]}>{currentOriginalPage} of {originalPages}</Text><LinkButton title="Next original marks" disabled={currentOriginalPage >= originalPages} onPress={() => setOriginalPage(currentOriginalPage + 1)} /></View> : null}
    </> : null}</View> : null}
    {syntheticPortraits ? <Notice message="Synthetic photo preview · Local development fixture" /> : null}
    <AcademicAttendanceRoster syntheticPortraits={syntheticPortraits} rows={roster.rows} options={sessionOptions} editable={editable} readOnly={!basis.availability.canMark || !!pending}
      focusedStudentId={source.studentId} paged={roster.pages > 1} onChange={update} />
    {!roster.rows.length ? <Empty title={basis.roster.length ? 'No matching learners' : 'No learners in this register'} message={basis.roster.length ? 'Clear the search or show all learners.' : 'No learners are currently listed for this class and date.'} /> : null}
    {roster.pages > 1 ? <View style={styles.toolbar}><LinkButton title="Previous" disabled={roster.page <= 1} onPress={() => changePage(roster.page - 1)} /><Text style={[styles.caption, { color: colors.muted }]}>Page {roster.page} of {roster.pages}</Text><LinkButton title="Next" disabled={roster.page >= roster.pages} onPress={() => changePage(roster.page + 1)} /></View> : null}
    {basis.availability.canMark && !pending ? <>
      {basis.register.state === 'submitted' && changed ? <Field label="Correction reason" value={reason} onChangeText={value => { setReason(value); }} maxLength={500} editable={editable} placeholder="Reason for correction" /> : null}
      <View style={[styles.footer, { backgroundColor: colors.row }]}>
        {!offlineSnapshot ? <Button title={basis.register.state === 'submitted' ? 'Submit correction' : 'Submit register'}
          disabled={!editable || recorded !== basis.roster.length || !basis.roster.length || basis.register.state === 'submitted' && (!changed || reason.trim().length < 3)}
          busy={busy} onPress={() => void submit()} /> : null}
        {source.kind === 'daily_class' ? <Button title="Save on device" kind={offlineSnapshot ? 'primary' : 'secondary'}
          disabled={!editable || !offline.ready || offline.blocked || raw.register.revision !== basis.register.revision || recorded !== basis.roster.length || !basis.roster.length || basis.register.state === 'submitted' && (!changed || reason.trim().length < 3)}
          busy={busy} onPress={() => void saveOnDevice()} /> : null}
      </View>
    </> : null}
    {dirty && !pending ? <LinkButton title="Discard local edits" onPress={() => discard()} /> : null}
    {source.kind === 'daily_class' && canAskQuestion && !dirty && !pending && questionOptions.length && !questionPerson && !retainedQuestion ? <InfoDisclosure title="Ask about a saved attendance decision"><ChoiceMenu label="Learner to ask about" value={questionStudent} options={[{value: '',label: 'Choose a saved absence or late arrival'},...questionOptions.map(row => ({value: row.id,label: `${row.name} · ${academicStatusLabels[row.status!]}`}))]} onChange={setQuestionStudent} /></InfoDisclosure> : null}
    {retainedQuestion && !questionPerson ? <Button title="Review retained attendance question" kind="secondary" onPress={() => setQuestionStudent(retainedQuestion.studentId)} /> : null}
    {questionPerson ? <CreateAttendanceQuestion key={questionPerson.id} href={href} onNavigate={onNavigate} disabled={data.register.revision !== basis.register.revision || !!readFailure} onClose={() => setQuestionStudent('')} student={{id: questionPerson.id,name: questionPerson.name,attendanceId: questionPerson.attendanceId!,status: questionPerson.status!,date: basis.date,revision: questionPerson.attendanceRevision!}} /> : null}
    <InfoDisclosure title="Register details">
      <Text style={[styles.body, { color: colors.muted }]}>Unmarked learners remain not recorded. Submit the register to save your marks.</Text>
      {basis.register.submittedAt ? <Text style={[styles.caption, { color: colors.muted }]}>Submitted{basis.register.submittedBy ? ` by ${basis.register.submittedBy}` : ''} · {moment(basis.register.submittedAt)}</Text> : null}
      {basis.register.lockedAt ? <Text style={[styles.caption, { color: colors.muted }]}>Finalized · {moment(basis.register.lockedAt)}</Text> : null}
      <LinkButton title={refreshing ? 'Refreshing…' : 'Reload saved register'} disabled={refreshing || busy} onPress={onRefresh} />
    </InfoDisclosure>
    <AttendanceSheet visible={canShowHistory} title="Attendance change history" onClose={() => setHistoryOpen(false)}>{canShowHistory ? history.isPending ? <Loading label="Loading register history…" /> : history.error || historyProof.error ? <Empty title="History could not be opened" message={historyProof.error || history.error?.message} onRetry={() => void history.refetch()} /> : !historyProof.rows.length ? <Text style={[styles.body, { color: colors.muted }]}>No submissions or corrections have been recorded.</Text> : <>
      {historyProof.rows.slice((currentHistoryPage - 1) * 8, currentHistoryPage * 8).map(item => <View key={item.id} style={[styles.history, { borderColor: colors.border }]}><Text style={[styles.name, { color: colors.ink }]}>{academicAttendanceHistoryLabels[item.kind]} · revision {item.revision}</Text><Text style={[styles.body, { color: colors.muted }]}>{item.detail}</Text><Text style={[styles.caption, { color: colors.muted }]}>{[item.actor, moment(item.at)].filter(Boolean).join(' · ')}</Text></View>)}
      {historyPages > 1 ? <View style={styles.toolbar}><LinkButton title="Previous history" disabled={currentHistoryPage <= 1} onPress={() => setHistoryPage(currentHistoryPage - 1)} /><Text style={[styles.caption, { color: colors.muted }]}>{currentHistoryPage} of {historyPages}</Text><LinkButton title="Next history" disabled={currentHistoryPage >= historyPages} onPress={() => setHistoryPage(currentHistoryPage + 1)} /></View> : null}
    </> : null}</AttendanceSheet>
    <ScreenBack title="Back to registers" disabled={busy} fallbackHref="/areas/attendance/registers" />
  </>;
}
const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  context: { flex: 1, minWidth: 144 },
  progress: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  body: { fontSize: 14, lineHeight: 21 }, caption: { fontSize: 12, lineHeight: 18 },
  name: { fontSize: 16, lineHeight: 23, fontWeight: '600' }, roster: { gap: 12 }, history: { paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: 12, borderRadius: 16 }, retained: { gap: 8 },
});
