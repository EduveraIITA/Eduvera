import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { LearningAssignmentHandovers } from './LearningAssignmentHandovers';
import { LearningAssignmentComposer } from './LearningAssignmentComposer';
import { LearningClassPractice } from './LearningPractice';
import { LearningWorkLink } from './LearningWorkLink';
import { LearningPersonalDiary } from './LearningDiary';
import { learningResourceEnvelope, learningSessionMaterials, learningWorkRefreshPath } from '../lib/learning-session-policy';
import { learningAuthoringObsolete } from '../lib/learning-authoring-policy';
import { LearningOfferingsHub, LearningOfferingPanel } from './LearningOfferings';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform, Switch, Text, View } from 'react-native';
import { Alert } from '../ui/Alert';
import DateTimePicker from '@react-native-community/datetimepicker';
import { TemporalField } from '../ui/TemporalField';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import { pickPrivateFile, readPrivateFile, removePrivateFile } from '../lib/private-file';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import type { WorkspaceUiFeature } from '../../../packages/contracts/src/workspace-ui';
import { workspaceAssignmentResponse, workspaceUiId } from '../../../packages/contracts/src/workspace-ui-protocol';
import { workspaceUiDeclaredOwnerMatchesHref, workspaceUiFeatureForRoute } from '../../../packages/contracts/src/workspace-ui-navigation';
import type { TeachingSessionItem as Session, TeachingSessionDetail as SessionDetail, TeachingMaterial } from '../../../packages/contracts/src/wire/features/teaching-sessions/api';
import type { AssignmentList, AssignmentFile, AssignmentWork, AssignmentClassDetail as AssignmentClass } from '../../../packages/contracts/src/wire/features/learning/assignmentApi';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, captureApiContext, downloadCampusFile, getApiOrigin } from '../lib/api';
import { sameCampusHref } from '../lib/back-policy';
import { useNativePendingAction, type NativePendingInput } from '../lib/native-pending-action';
import { useApi } from '../lib/query';
import { useOperationContext } from '../lib/use-operation-context';
import { workspaceUiEffectPress, workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import type { WorkspaceUiReviewAction } from '../lib/workspace-ui-runtime';
import { LearningElectiveChange } from './LearningElectiveChange';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { ControlButton, Disclosure, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { DomainText } from './ResourcesScreen';
import { useTheme } from '../ui/theme';
import { useWorkspaceUiSurface } from '../ui/WorkspaceUiProvider';
import { assignmentBrowseBack, assignmentBrowseDetailMatches, assignmentBrowseListMatches, assignmentBrowsePageControls,
  assignmentBrowsePageLimit, isAssignmentBrowseScope, publishedAssignmentMatches } from './LearningAssignmentBrowseControls';
import { assignmentDraftBasis, assignmentDraftInput, assignmentDraftManifest, assignmentSubmitInput, assignmentSubmitReceiptMatches,
  assignmentWorkReceiptMatches, type AssignmentWorkOwner } from './LearningAssignmentWorkControls';

type Props = { href: string; onNavigate: (href: string) => void };
type PickedFile = { uri: string; name: string; type: string; size: number; hash: string };
type Identity = { kind: 'session' | 'assignment'; sourceId: string; revision: number; fingerprint?: string };
const qOf = (href: string) => new URLSearchParams(href.split('?')[1] ?? '');
function hrefWith(href: string, values: Record<string, string>) { const q = qOf(href); for (const [key, value] of Object.entries(values)) { if (value) q.set(key, value); else q.delete(key); } return `${href.split('?')[0]}${q.size ? `?${q}` : ''}`; }
const nice = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'This action could not be confirmed.';
const pageOf = (value: string | null) => Math.max(1, Number.parseInt(value ?? '1', 10) || 1);
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
export function nativeTeachingSelection(q: URLSearchParams) {
  const kinds = [q.has('session_id'), q.has('occurrence_id'), q.has('class_section_id') || q.has('period_number')].filter(Boolean).length;
  if (!kinds) return null;
  if (kinds !== 1) return false;
  const session = q.get('session_id')?.trim(), occurrence = q.get('occurrence_id')?.trim(), classId = q.get('class_section_id')?.trim(), period = Number(q.get('period_number'));
  return session ? { session_id: session } : occurrence ? { occurrence_id: occurrence } : classId && Number.isSafeInteger(period) && period > 0 ? { class_section_id: classId, period_number: String(period) } : false;
}
export function nativeLearningFile(name: string, size: number) { return Number.isSafeInteger(size) && size > 0 && size <= 5 * 1024 * 1024 && /\.(pdf|png|jpe?g|txt|csv|md|py|js|ts|java|c|cpp|html|css)$/i.test(name); }
export function nativeLearningObsolete(error: unknown, commandId: string, identity: Identity) {
  const outer = object(error), fields = object(object(object(outer?.details)?.error)?.fields), proof = object(fields?.[identity.kind === 'session' ? 'lesson_obsolete' : 'assignment_obsolete']);
  if (outer?.status !== 409 || !proof || proof.confirmation !== 'permanently_inapplicable' || proof.command_id !== commandId || proof.source_id !== identity.sourceId || proof.expected_revision !== identity.revision || proof.handler !== (identity.kind === 'session' ? 'learning.sessions' : 'learning.assignments')) return false;
  if (identity.kind === 'session' && proof.code === 'learning.session_source_changed') return proof.receipt_state === 'conflicted' && proof.reviewed_source_fingerprint === identity.fingerprint && typeof proof.current_source_fingerprint === 'string' && proof.current_source_fingerprint !== identity.fingerprint;
  return proof.receipt_state === 'absent' && Number.isSafeInteger(proof.current_revision) && Number(proof.current_revision) >= identity.revision && (identity.kind === 'session' ? proof.code === 'learning.session_revision_obsolete' && Number(proof.current_revision) > identity.revision : proof.code === 'assignment_revision_obsolete' && Number(proof.current_revision) > identity.revision || proof.code === 'assignment_state_obsolete' && ['instructions_published', 'attempt_reviewed'].includes(String(proof.reason)));
}
function useLearningWrite<T>(refresh: () => Promise<T>, ownerHref: string, refreshPath: string) {
  const { user, schoolId, environment } = useSession();
  const captureOperation = useOperationContext(JSON.stringify([ownerHref, refreshPath]));
  const callback = useRef<((next: T) => void) | null>(null);
  const writer = useNativePendingAction<T>({ scope: { actorId: user!.id, schoolId: schoolId!, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'learning', ownerHref, refreshPath,
    resolveRefreshPath: learningWorkRefreshPath,
    obsolete: learningAuthoringObsolete, captureOperation,
    accepted: async (_latest, assertCurrent) => { const next = await refresh(); assertCurrent(); callback.current?.(next); callback.current = null; } });
  const recovery = writer.obsolete ? 'obsolete' : writer.action?.phase === 'accepted' ? 'accepted' : writer.action ? 'unknown' : 'none';
  return { ...writer, recovery, inspectOnly: writer.action?.replayPolicy === 'inspect_only',
    run: (identity: Identity, input: NativePendingInput, onAccepted: (next: T) => void) => { if (writer.locked) return Promise.resolve(false); callback.current = onAccepted; return writer.run({ ...input, source: identity, serverKey: input.multipart ? undefined : input.serverKey === undefined ? 'command_id' : input.serverKey }); } };
}
async function chooseFile() {
  const transport = captureApiContext();
  const selected = await pickPrivateFile('*/*', 5 * 1024 * 1024);
  try {
    transport.assertCurrent();
    if (!selected) return null;
    const file = await readPrivateFile(selected.uri, 5 * 1024 * 1024), size = file.size;
    if (!nativeLearningFile(selected.name, size)) throw new Error('Choose a PDF, PNG, JPEG or UTF-8 text/code file up to 5 MiB.');
    const bytes = file.bytes; transport.assertCurrent(); if (bytes.byteLength !== size) throw new Error('The selected file changed while it was being read. Choose it again.'); const hash = Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes)), value => value.toString(16).padStart(2, '0')).join(''); transport.assertCurrent();
    return { uri: file.uri, name: selected.name, type: selected.type || 'application/octet-stream', size, hash } satisfies PickedFile;
  } catch (cause) { if (selected) await removePrivateFile(selected.uri).catch(() => {}); throw cause; }
}

function DateControl({ date, onChange }: { date: string; onChange: (date: string) => void }) { const [open, setOpen] = useState(false), { dark, colors } = useTheme(); const value = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), 12); if (Platform.OS === 'web') return <TemporalField label="Select learning date" mode="date" value={date} onChange={onChange} />; return Platform.OS === 'ios' || open ? <DateTimePicker mode="date" display={Platform.OS === 'ios' ? 'compact' : 'default'} value={value} themeVariant={dark ? 'dark' : 'light'} accentColor={colors.action} accessibilityLabel="Select learning date" onChange={(_event, next) => { setOpen(false); if (next) onChange(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`); }} /> : <Button title={`Choose date · ${date}`} kind="secondary" onPress={() => setOpen(true)} />; }
function PageButtons({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (page: number) => void }) { return page > 1 || hasMore ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}><ControlButton title="Previous" disabled={page <= 1} onPress={() => onPage(page - 1)} /><DomainText>Page {page}</DomainText><ControlButton title="Next" disabled={!hasMore} onPress={() => onPage(page + 1)} /></View> : null; }

export function LearningScreen(props: Props) {
  const { schoolId, scopeKey, user, environment } = useSession(), path = props.href.split('?')[0], q = qOf(props.href);
  const assignments = path.includes('/assignments');
  // The app shell already owns the manifest refresh. Assignment navigation
  // uses that shared cache and verifies readiness through the pure domain reads.
  const query = useApi<unknown>(schoolId ? '/api/v1/workspace' : null, assignments ? { staleTime: Infinity, refetchInterval: false } : undefined);
  const manifest = useMemo(() => { try { if (!query.data || !schoolId || !user) return null; const value = normalizeWorkspaceManifest(query.data); assertWorkspaceManifestContext(value, { actorUserId: user.id, institutionId: schoolId, environment }); return value; } catch { return null; } }, [query.data, schoolId, user?.id, environment]);
  if (!schoolId) return <Page title="Learning"><Empty title="Choose a campus" /></Page>;
  if (environment.unavailable) return <Page title="Learning"><Empty title="This selected campus world is unavailable" message="Restore its current environment before opening learning work." /></Page>;
  if (query.isPending) return <Page title="Learning"><Loading /></Page>;
  if (query.isError || !manifest) return <Page title="Learning"><Empty title="Learning access could not be confirmed" message={query.error?.message} onRetry={() => void query.refetch()} /></Page>;
  const todayParts = new Intl.DateTimeFormat('en-CA', { timeZone: manifest.context.time_zone ?? 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(environment.virtual_clock?.now ?? Date.now()));
  const todayPart = (kind: string) => todayParts.find(part => part.type === kind)?.value;
  const date = q.get('date') ?? `${todayPart('year')}-${todayPart('month')}-${todayPart('day')}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00Z`)) || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date) return <Page title="Learning"><Empty title="This learning date is invalid" message="Open a current date from Calendar or Timetable." /><Button title="Open Calendar" kind="secondary" onPress={() => props.onNavigate('/areas/calendar')} /></Page>;
  if (path.includes('/session')) return <TeachingSessions key={`${scopeKey}:${props.href}`} {...props} date={date} />;
  const prefix = assignments ? 'assignments' : 'diary', surfaces = manifest.areas.flatMap(area => area.surfaces).filter(surface => surface.key.startsWith(`${prefix}:`));
  const scope = q.get('scope'), id = scope === 'class' ? q.get('class_section_id') : scope === 'offering' ? q.get('offering_id') : scope === 'person' ? q.get('person_id') : q.get('student_id');
  const workspaceFeature = assignments && !query.isFetching ? workspaceUiFeatureForRoute(manifest.ui_features, 'assignments-browse', props.href) : undefined;
  if (assignments && scope === 'review_handover') return <LearningAssignmentHandovers key={`${scopeKey}:review-handovers:${props.href}`} {...props} />;
  if (assignments && scope === 'elective_change') return <LearningElectiveChange key={`${scopeKey}:elective:${props.href}`} {...props} />;
  const expected = `${prefix}:${scope}:${id}`;
  if (assignments && !scope && !id) return <LearningOfferingsHub {...props} surfaces={surfaces} />;
  if (assignments && scope === 'offering' && id) return <LearningOfferingPanel key={`${scopeKey}:offering:${id}`} id={id} {...props} renderContent={(header, offeringReady) => <Assignments {...props} schoolId={schoolId} scope={scope} identityId={id} header={header} workspaceFeature={workspaceFeature} parentReady={offeringReady} />} />;
  if (assignments && scope === 'person' && id) return <Assignments key={`${scopeKey}:person:${id}`} {...props} schoolId={schoolId} scope={scope} identityId={id} workspaceFeature={workspaceFeature} />;
  if (!scope && !id) return <Page title={assignments ? 'Assignments' : 'Diary & practice'}><Section title="Available to you">{surfaces.filter(surface => surface.key !== 'assignments:setup').map(surface => <Row key={surface.key} title={surface.label} detail={surface.description} icon="learning" onPress={() => props.onNavigate(surface.href)} />)}{!surfaces.length ? <Empty title="No learning context is currently available" /> : null}</Section></Page>;
  if (!id || !surfaces.some(surface => surface.key === expected)) return <Page title="Learning"><Empty title="This learning context is unavailable" message="The exact class, learning group or relationship is no longer available. No different learner was selected." /><Button title="Open Areas" kind="secondary" onPress={() => props.onNavigate('/areas')} /></Page>;
  return assignments ? <Assignments key={`${scopeKey}:${scope}:${id}`} {...props} schoolId={schoolId} scope={scope!} identityId={id} workspaceFeature={workspaceFeature} /> : scope === 'class' ? <LearningClassPractice key={`${scopeKey}:${scope}:${id}`} href={props.href} classId={id} /> : <LearningPersonalDiary key={`${scopeKey}:${scope}:${id}:${date}`} href={props.href} studentId={id} self={scope === 'self'} date={date}
    workspaceFeature={workspaceUiFeatureForRoute(manifest.ui_features, 'diary-relationship', props.href)?.feature_id} />;
}

function TeachingSessions({ href, onNavigate, date }: Props & { date: string }) {
  const q = qOf(href), selection = nativeTeachingSelection(q), page = pageOf(q.get('page')), historyPage = pageOf(q.get('history_page'));
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(`${date}T12:00:00Z`)) && new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) === date;
  const list = useApi<{ date: string; items: Session[]; total_pages: number }>(validDate && selection === null ? `/api/v1/learning/sessions?${new URLSearchParams({ date, page: String(page) })}` : null);
  const detailParams = new URLSearchParams({ date, history_page: String(historyPage) });
  if (selection && !('session_id' in selection)) for (const [key, value] of Object.entries(selection)) if (value) detailParams.set(key, value);
  const detail = useApi<SessionDetail>(validDate && selection ? 'session_id' in selection ? `/api/v1/learning/sessions/${encodeURIComponent(selection.session_id!)}?${detailParams}` : `/api/v1/learning/sessions/open?${detailParams}` : null);
  if (!validDate || selection === false) return <Page title="Teaching sessions"><Empty title="This session link is incomplete" message="Open the exact current session from Timetable." /><Button title="Open timetable" kind="secondary" onPress={() => onNavigate('/areas/timetable/schedule')} /></Page>;
  if (selection) return detail.isPending ? <Page title="Teaching session"><Loading /></Page> : detail.isError || !detail.data || detail.data.session.date !== date || 'session_id' in selection && detail.data.session.id !== selection.session_id ? <Page title="Teaching session"><Empty title="This session is unavailable" message={detail.error?.message} onRetry={() => void detail.refetch()} /></Page> : <SessionWorkspace key={detail.data.session.id} {...{ href, onNavigate }} initial={detail.data} refresh={async () => { const result = await detail.refetch({ throwOnError: true }); if (!result.data || result.data.session.id !== detail.data!.session.id || result.data.session.date !== date) throw new Error('The saved session did not match this source.'); return result.data; }} historyPage={historyPage} />;
  return <Page title="Teaching sessions" subtitle={date} refreshing={list.isRefetching} onRefresh={() => void list.refetch()}><DateControl date={date} onChange={value => onNavigate(hrefWith(href, { date: value, page: '' }))} />{list.isPending ? <Loading /> : list.isError || list.data?.date !== date ? <Empty title="Teaching sessions could not load" message={list.error?.message} onRetry={() => void list.refetch()} /> : list.data.items.length ? <Section title="Sessions"><ListGroup><View style={{ paddingHorizontal: 16 }}>{list.data.items.map((session, index) => <Row key={session.id} variant="plain" separator={index > 0} title={session.title} detail={`${session.group_label} · ${session.starts_at} – ${session.ends_at}\n${session.place_label ?? 'Place not assigned'}`} status={session.state === 'cancelled' ? 'Cancelled' : nice(session.lesson_state)} onPress={() => onNavigate(session.href)} />)}</View></ListGroup></Section> : <Empty title="No sessions for this date" message="Your assigned sessions and shared lesson records appear here." />}<PageButtons page={page} hasMore={page < (list.data?.total_pages ?? 1)} onPage={value => onNavigate(hrefWith(href, { page: String(value) }))} /></Page>;
}
function SessionWorkspace({ href, onNavigate, initial, refresh, historyPage }: Props & { initial: SessionDetail; refresh: () => Promise<SessionDetail>; historyPage: number }) {
  const [source, setSource] = useState(initial), [topic, setTopic] = useState(initial.lesson.topic), [notes, setNotes] = useState(initial.lesson.learner_notes), [preparation, setPreparation] = useState(initial.lesson.preparation ?? ''), [reason, setReason] = useState('');
  const [resourceOpen, setResourceOpen] = useState(false), [kind, setKind] = useState<'link' | 'text' | 'file'>('link'), [title, setTitle] = useState(''), [resourceText, setResourceText] = useState(''), [url, setUrl] = useState(''), [shared, setShared] = useState(true), [file, setFile] = useState<PickedFile | null>(null), [localError, setLocalError] = useState('');
  const [lessonOpen, setLessonOpen] = useState(false), [replacing,setReplacing] = useState<TeachingMaterial | null>(null);
  const materialVersions = learningSessionMaterials(initial);
  const closeResource = () => { setResourceOpen(false); setReplacing(null); setTitle(''); setResourceText(''); setUrl(''); setFile(null); };
  const requestCloseResource = () => { if (write.busy) return; const transport = captureApiContext(); Alert.alert('Discard this resource version?', 'Only saved resource versions will be retained.', [{ text: 'Keep editing', style: 'cancel' },{ text: 'Discard version', style: 'destructive', onPress: () => { try { transport.assertCurrent(); closeResource(); } catch {} } }]); };
  const openResource = (material: TeachingMaterial | null) => { setReplacing(material); setKind(material?.kind ?? 'link'); setTitle(material?.title ?? ''); setResourceText(material?.body ?? ''); setUrl(material?.url ?? ''); setShared(material?.shared ?? true); setFile(null); setResourceOpen(true); setLessonOpen(false); };
  useEffect(() => () => { if (file) void removePrivateFile(file.uri).catch(() => {}); }, [file?.uri]);
  const { colors } = useTheme(), write = useLearningWrite(refresh, href, `/api/v1/learning/sessions/${encodeURIComponent(initial.session.id)}?date=${encodeURIComponent(initial.session.date)}`);
  const ownsAction = !write.action || !new URL(write.action.endpoint,'https://thatcampus.invalid').pathname.endsWith('/work');
  const dirty = topic !== source.lesson.topic || notes !== source.lesson.learner_notes || preparation !== (source.lesson.preparation ?? '');
  useScreenExitGuard({ dirty: (dirty || resourceOpen) && !write.action, blocked: write.busy, title: 'Leave unsaved session work?', message: 'Only saved lesson records and resources will be kept.' });
  const changed = initial.lesson.revision > source.lesson.revision || initial.session.source_fingerprint !== source.session.source_fingerprint;
  const disabled = write.locked || changed || !initial.capabilities.can_manage || initial.session.state !== 'expected';
  const instructor = initial.capabilities.can_read_preparation, reported = initial.lesson.state === 'reported';
  useEffect(() => { if (!dirty && !write.locked && !resourceOpen && initial !== source) { setSource(initial); setTopic(initial.lesson.topic); setNotes(initial.lesson.learner_notes); setPreparation(initial.lesson.preparation ?? ''); } }, [initial, dirty, write.locked, resourceOpen]);
  const accept = (next: SessionDetail) => { setSource(next); setTopic(next.lesson.topic); setNotes(next.lesson.learner_notes); setPreparation(next.lesson.preparation ?? ''); setReason(''); };
  const envelope = () => ({ expected_revision: source.lesson.revision, source_fingerprint: source.session.source_fingerprint });
  const identity = () => ({ kind: 'session' as const, sourceId: source.session.id, revision: source.lesson.revision, fingerprint: source.session.source_fingerprint });
  const root = `/api/v1/learning/sessions/${encodeURIComponent(source.session.id)}`, suffix = `?date=${encodeURIComponent(source.session.date)}`;
  const saveLesson = (state: 'prepared' | 'reported') => { const body = { ...envelope(), preparation, topic, learner_notes: notes, state, ...(reason.trim() ? { reason: reason.trim() } : {}) }; void write.run(identity(), { endpoint: `${root}/lesson${suffix}`, method: 'PUT', body }, accept); };
  const reviewCurrent = async () => { try { const current = await refresh(); if (!current.capabilities.can_manage || current.session.state !== 'expected') throw new Error('Your authority to update this session is no longer available.'); Alert.alert('Review current session', `${current.session.title} · Saved lesson revision ${current.lesson.revision}\nChoose how to continue with your local text.`, [{ text: 'Keep reading', style: 'cancel' }, { text: 'Use saved text', onPress: () => { accept(current); write.reviewed(); } }, { text: 'Keep local text', onPress: () => { setSource(current); write.reviewed(); } }]); } catch (cause) { setLocalError(errorText(cause)); } };
  const addResource = async () => { if (disabled || !title.trim()) return; setLocalError(''); try { if (kind === 'link') { const parsed = new URL(url); if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Enter a valid http or https address without credentials.'); } if (kind === 'file' && !file) throw new Error('Choose a supported file first.'); const values = learningResourceEnvelope(source,{ materialId: Crypto.randomUUID(), title, shared, replaces: replacing }); const selected = file; await write.run(identity(), kind === 'file' ? { endpoint: `${root}/materials/files${suffix}`, multipart: { fields: values, file: selected! } } : { endpoint: `${root}/materials${suffix}`, body: { ...values, kind, ...(kind === 'link' ? { url: url.trim() } : { body: resourceText }) } }, next => { accept(next); setResourceOpen(false); setReplacing(null); setTitle(''); setResourceText(''); setUrl(''); if (selected) { void removePrivateFile(selected.uri).catch(() => {}) } setFile(null); }); } catch (cause) { setLocalError(errorText(cause)); } };
  return <Page title={initial.session.title} subtitle={`${initial.session.date} · ${initial.session.group_label}`}><ScreenBack title={resourceOpen ? 'Teaching session' : 'Back to teaching sessions'} onPress={resourceOpen ? closeResource : undefined} disabled={write.busy} fallbackHref={`/areas/timetable/session?date=${initial.session.date}`} /><DomainText>{initial.session.state === 'cancelled' ? 'Cancelled' : reported ? 'Reported' : instructor && initial.lesson.state === 'prepared' ? 'Prepared' : 'Scheduled'}</DomainText><Facts items={[{ label: 'Time', value: `${initial.session.starts_at} – ${initial.session.ends_at} · ${initial.session.timezone}` }, { label: 'Place', value: initial.session.place_label ?? 'Not assigned' }, { label: 'Teacher', value: initial.session.teacher_name ?? 'Not assigned' }]} />{initial.availability_reason ? <Notice message={initial.availability_reason} tone="warning" /> : null}{write.resumeHref ? <Button title="Return to retained learning action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : null}{write.error || localError ? <Notice message={write.error || localError} tone="danger" /> : null}{ownsAction && (write.recovery === 'unknown' || write.recovery === 'accepted') ? <Button title={write.recovery === 'unknown' ? write.inspectOnly ? 'Inspect saved state' : 'Retry identical action' : 'Refresh saved session'} busy={write.busy} onPress={() => void write.recover()} /> : null}{changed || write.recovery === 'obsolete' ? <><Notice message="The saved session changed. Your local text remains here until you review the current version." tone="warning" /><Button title="Review current session" kind="secondary" disabled={write.busy} onPress={() => void reviewCurrent()} /></> : null}
    {initial.previous_lesson ? <Section title={`Previous lesson · ${initial.previous_lesson.date}`}><Row title={initial.previous_lesson.topic || 'No recorded topic'} detail={initial.previous_lesson.learner_notes} onPress={() => onNavigate(initial.previous_lesson!.href)} /></Section> : null}
    <Section title="Lesson record">
      {reported || instructor && initial.lesson.state === 'prepared' ? <><Row variant="plain" title={initial.lesson.topic || 'No topic recorded'} detail={initial.lesson.learner_notes || undefined} /><DomainText>{reported ? `Instructor reported${initial.lesson.reported_at ? ` · ${new Date(initial.lesson.reported_at).toLocaleString()}` : ''}` : 'Prepared privately · not reported as taught'}</DomainText></> : <DomainText>No lesson has been reported yet.</DomainText>}
      {instructor && initial.lesson.preparation ? <Disclosure title="Teacher preparation"><Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>{initial.lesson.preparation}</Text><DomainText>Private to authorized instructors.</DomainText></Disclosure> : null}
      {initial.capabilities.can_manage ? <ControlButton title={lessonOpen ? 'Close lesson form' : dirty ? 'Continue unsaved lesson' : reported ? 'Correct lesson' : 'Record lesson'} disabled={write.locked || resourceOpen} onPress={() => setLessonOpen(!lessonOpen)} /> : null}
      <InfoDisclosure title="What this record means"><DomainText>The topic and learner notes are the instructor’s report. Attendance, assignment submission and teaching completion are separate records.</DomainText></InfoDisclosure>
    </Section>
    {initial.capabilities.can_manage ? <View style={{ display: lessonOpen ? 'flex' : 'none' }} accessibilityElementsHidden={!lessonOpen} importantForAccessibility={lessonOpen ? 'auto' : 'no-hide-descendants'}><Section title={reported ? 'Correct the saved lesson' : 'Record this lesson'}>
      {initial.capabilities.can_read_preparation ? <Disclosure title="Instructor preparation"><Field label="Instructor preparation" value={preparation} onChangeText={setPreparation} multiline maxLength={20000} editable={!disabled} /></Disclosure> : null}
      <Field label="Topic" value={topic} onChangeText={setTopic} maxLength={500} editable={!disabled} /><Field label="Notes shared with learners" value={notes} onChangeText={setNotes} multiline maxLength={12000} editable={!disabled} />
      {source.lesson.revision > 0 ? <Field label="Correction reason" value={reason} onChangeText={setReason} multiline maxLength={1000} editable={!disabled} /> : null}
      {dirty ? <DomainText>Unsaved lesson text is kept while you stay on this session.</DomainText> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}><ControlButton title="Save preparation" disabled={disabled} onPress={() => saveLesson('prepared')} /><ControlButton title="Report lesson taught" kind="primary" disabled={disabled || !topic.trim()} onPress={() => Alert.alert('Report this lesson taught?', 'This records your attributed report. Attendance and assignment completion remain separate.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Save lesson report', onPress: () => saveLesson('reported') }])} /></View>
    </Section></View> : null}
    <Section title="Resources">{materialVersions.current.length ? materialVersions.current.map(material => <Row key={material.id} title={material.title} detail={`${material.shared ? 'Shared with participants' : 'Authorized instructors only'}${material.original_name ? `\n${material.original_name} · ${Math.ceil((material.size_bytes ?? 0) / 1024)} KB` : ''}${material.body ? `\n${material.body}` : ''}`} onPress={material.kind === 'file' && material.download_href && !material.source_content_omitted ? () => void downloadCampusFile(material.download_href!, material.original_name ?? material.title).catch(cause => setLocalError(errorText(cause))) : material.kind === 'link' && material.url ? () => { try { const parsed = new URL(material.url!); if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('This resource address is unsupported.'); void Linking.openURL(parsed.toString()).catch(cause => setLocalError(errorText(cause))); } catch (cause) { setLocalError(errorText(cause)); } } : undefined}>{material.source_content_omitted ? <Notice message="These source bytes were omitted from this Simulation. A Live download was not substituted." tone="warning" /> : null}{initial.capabilities.can_manage ? <ControlButton title="New resource version" disabled={disabled || dirty} onPress={() => openResource(material)} /> : null}</Row>) : <Empty title="No session resources yet" />}{initial.capabilities.can_manage ? <ControlButton title={resourceOpen ? 'Close resource form' : 'Add resource'} disabled={write.locked || dirty} onPress={() => resourceOpen ? requestCloseResource() : openResource(null)} /> : null}{materialVersions.earlier.length ? <Disclosure title={`Earlier resource versions · ${materialVersions.earlier.length}`}>{materialVersions.earlier.map(material => <Row key={material.id} title={material.title} detail={`${material.kind} · Retained earlier version · ${new Date(material.created_at).toLocaleString()}`} onPress={material.kind === 'file' && material.download_href && !material.source_content_omitted ? () => void downloadCampusFile(material.download_href!,material.original_name ?? material.title).catch(cause => setLocalError(errorText(cause))) : undefined}>{material.body ? <DomainText>{material.body}</DomainText> : null}{material.kind === 'link' && material.url ? <ControlButton title="Open earlier link" onPress={() => { try { const parsed = new URL(material.url!); if (!['http:','https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('This resource address is unsupported.'); void Linking.openURL(parsed.href).catch(cause => setLocalError(errorText(cause))); } catch (cause) { setLocalError(errorText(cause)); } }} /> : null}{material.source_content_omitted ? <Notice message="These source bytes were omitted from this Simulation." /> : null}</Row>)}</Disclosure> : null}</Section>
    {resourceOpen ? <Section title={replacing ? 'New resource version' : 'Add a resource'}>{replacing ? <Notice message={`Replacing ${replacing.title}. The earlier version stays in history.`} /> : null}<SegmentedControl label="Resource kind" value={kind} options={[{ value: 'link', label: 'Link' }, { value: 'text', label: 'Text or code' }, { value: 'file', label: 'File' }]} disabled={disabled} onChange={value => setKind(value as typeof kind)} /><Field label="Resource title" value={title} onChangeText={setTitle} maxLength={180} editable={!disabled} />{kind === 'link' ? <Field label="Web address" value={url} onChangeText={setUrl} keyboardType="url" maxLength={1000} placeholder="https://" editable={!disabled} /> : kind === 'text' ? <Field label="Text or code" value={resourceText} onChangeText={setResourceText} multiline maxLength={20000} editable={!disabled} /> : <><Button title={file ? `Selected: ${file.name}` : 'Choose file'} kind="secondary" disabled={disabled} onPress={() => void chooseFile().then(selected => { if (selected) { setFile(selected); if (!title) setTitle(selected.name); } }).catch(cause => setLocalError(errorText(cause)))} /><Notice message="PDF, PNG, JPEG or UTF-8 text/code · Up to 5 MiB per file. Uploading a resource does not submit an assignment." /></>}<View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}><Switch value={shared} onValueChange={setShared} disabled={disabled} accessibilityLabel="Share with session participants" /><Text style={{ flex: 1, color: colors.ink, fontSize: 16 }}>Share with session participants</Text></View><Button title="Save resource" disabled={disabled || !title.trim() || kind === 'text' && !resourceText.trim() || kind === 'file' && !file || kind === 'link' && !url.trim()} busy={write.busy} onPress={() => void addResource()} /></Section> : null}
    <LearningWorkLink href={href} source={initial} blocked={dirty || resourceOpen} onRefresh={async () => { const value = await refresh(); accept(value); return value; }} />
    <Section title="Related work">{Object.entries(initial.related).filter(([, action]) => action).map(([kind, action]) => <Row key={kind} title={action!.label} detail={kind === 'attendance' && initial.related.attendance?.grain === 'daily_class' ? 'Daily register · separate from this lesson record' : undefined} onPress={() => onNavigate(action!.href)} />)}{initial.associated_work?.map(work => <Row key={work.id} title={work.title} detail={work.due_at ? `Due ${new Date(work.due_at).toLocaleString()}` : undefined} onPress={() => onNavigate(work.href)} />)}</Section>
    <Disclosure title="Lesson history" defaultOpen={historyPage > 1}>{initial.history.items.filter(entry => instructor || entry.state === 'reported').map(entry => <Row key={entry.revision} variant="plain" title={`Revision ${entry.revision} · ${nice(entry.state)}`} detail={`${entry.topic}\n${entry.actor_name} · ${new Date(entry.recorded_at).toLocaleString()}${entry.reason ? `\n${entry.reason}` : ''}`} />)}<PageButtons page={historyPage} hasMore={initial.history.has_more} onPage={page => onNavigate(hrefWith(href, { history_page: String(page) }))} /></Disclosure>
  </Page>;
}

function Assignments({ href, onNavigate, schoolId, scope, identityId, header, workspaceFeature, parentReady = true }: Props & {
  schoolId: string; scope: string; identityId: string; header?: React.ReactNode; workspaceFeature?: WorkspaceUiFeature; parentReady?: boolean;
}) {
  const q = qOf(href), page = pageOf(q.get('page')), id = q.get('assignment'), person = scope === 'person' || scope === 'offering', learnerId = scope === 'class' || scope === 'offering' ? q.get('learner') : identityId;
  const listParams = new URLSearchParams({ page: String(page), [scope === 'class' ? 'class_section_id' : scope === 'offering' ? 'offering_id' : scope === 'person' ? 'person_id' : 'student_id']: identityId });
  const list = useApi<AssignmentList>(`/api/v1/learning/assignments/?${listParams}`, workspaceFeature && !id ? { staleTime: 0 } : undefined);
  const path = id ? `/api/v1/learning/assignments/${encodeURIComponent(id)}/${learnerId ? `${person ? 'people' : 'work'}/${encodeURIComponent(learnerId)}/` : ''}` : '';
  const detail = useApi<AssignmentWork | AssignmentClass>(id ? `${path}?page=${page}` : null, workspaceFeature && id ? { staleTime: 0 } : undefined);
  const title = detail.data?.item?.title ?? 'Assignments';
  const composing = q.get('create') === 'assignment' || q.get('edit') === 'assignment';
  const assignmentDestination = (value: string) => hrefWith(href, { assignment: value, learner: '', page: '' });
  const pageDestination = (value: number) => hrefWith(href, { page: String(value) });
  const backDestination = assignmentDestination('');
  const owner = workspaceFeature && isAssignmentBrowseScope(scope) && workspaceFeature.definition?.variant === scope && !composing &&
    !q.has('learner') && page <= assignmentBrowsePageLimit ? { feature: workspaceFeature, scope } : undefined;
  const read = id ? detail : list;
  const loading = !parentReady || read.isPending || read.isFetching;
  const classDetail = detail.data && 'progress' in detail.data ? detail.data : undefined;
  const workDetail = detail.data && !('progress' in detail.data) ? detail.data : undefined;
  const mountedList = owner && !id && !loading && !list.isError && assignmentBrowseListMatches(list.data, owner.scope, identityId, page) ? list.data : undefined;
  const publishedRows = owner && mountedList ? mountedList.items.flatMap((item, index) => {
    if (!publishedAssignmentMatches(item, owner.scope, schoolId, identityId) || mountedList.items.filter(candidate => candidate.id === item.id).length !== 1) return [];
    const destination = assignmentDestination(item.id);
    if (!workspaceUiDeclaredOwnerMatchesHref(owner.feature, destination)) return [];
    return [workspaceUiPress({ id: `assignment-row-${index + 1}`, label: `Published assignment in row ${index + 1}`, kind: 'row',
      sourceKey: `${item.id}:${item.revision}`, acceptsDestination: next => sameCampusHref(next, destination),
      onPress: ({ navigate }) => navigate(assignmentDestination(item.id)),
      verify: next => sameCampusHref(next.href, destination) && next.controls.some(control => control.id === 'assignment-detail') })];
  }) : [];
  const validDetail = owner && id && !loading && !detail.isError && assignmentBrowseDetailMatches(detail.data, owner.scope, schoolId, identityId, id, page);
  // Keep learner detail registration with the draft owner, which can see dirty
  // or retained work. Staff overview never registers individual learner rows.
  const registerHere = owner && (!validDetail || !workDetail);
  useWorkspaceUiSurface(registerHere ? {
    feature: owner.feature.feature_id, href, title: id ? 'Published assignment detail' : 'Assignments',
    state: loading ? 'loading' : mountedList || validDetail ? 'ready' : 'blocked',
    controls: mountedList ? [
      workspaceUiSummary({ id: 'assignment-list', label: 'Published assignments', kind: 'table', summary: `${publishedRows.length} published assignments shown on page ${page}.` }),
      ...publishedRows, ...assignmentBrowsePageControls(owner.feature, page, mountedList.has_more, pageDestination, 'assignment-list'),
    ] : validDetail && classDetail ? [
      workspaceUiSummary({ id: 'assignment-detail', label: 'Published assignment detail', kind: 'dialog',
        summary: `${classDetail.progress.needs_review} to review. ${classDetail.progress.submitted} of ${classDetail.progress.total} submitted. Page ${page}.` }),
      ...assignmentBrowsePageControls(owner.feature, page, classDetail.progress.has_more, pageDestination, 'assignment-detail'),
      assignmentBrowseBack(backDestination, `${classDetail.item.id}:${classDetail.item.revision}`),
    ] : [],
  } : undefined);
  if (composing) {
    if (!list.data || id && !detail.data) return <Page title="Assignment draft">{list.isError || detail.isError ? <Empty title="The current assignment context could not load" onRetry={() => { void list.refetch(); if (id) void detail.refetch(); }} /> : <Loading />}</Page>;
    const initial = id && detail.data && 'progress' in detail.data && detail.data.can_edit && detail.data.item.state === 'draft' ? detail.data.item : undefined;
    if (!list.data.can_create || id && !initial) return <Page title="Assignment draft"><Empty title="This assignment draft cannot currently be edited" /></Page>;
    return <LearningAssignmentComposer key={id ?? 'new-assignment'} href={href} parentHref={hrefWith(href,{ create: '', edit: '' })} list={{ ...list.data, can_create: list.data.can_create && !list.isError && !detail.isError }} initial={initial} />;
  }
  if (id) return detail.isPending ? <Page title={title}><Loading /></Page> : detail.isError || !detail.data ? <Page title={title}><Empty title="Assignment unavailable" message={detail.error?.message} onRetry={() => void detail.refetch()} /></Page> : 'progress' in detail.data ? <Page title={title}><ScreenBack title="Back to assignments" fallbackHref={backDestination} /><Row title="Instructions" detail={detail.data.item.instructions} />{detail.data.can_edit && detail.data.item.state === 'draft' ? <Button title="Edit and publish draft" onPress={() => onNavigate(hrefWith(href,{ edit: 'assignment' }))} /> : null}<Notice message={`${detail.data.progress.needs_review} to review · ${detail.data.progress.submitted} of ${detail.data.progress.total} submitted`} /><Section title="Learner work">{detail.data.progress.items.map(learner => <Row key={learner.id} title={learner.name} status={nice(learner.status)} onPress={detail.data!.can_review ? () => onNavigate(hrefWith(href, { learner: learner.id, page: '' })) : undefined} />)}</Section><PageButtons page={page} hasMore={detail.data.progress.has_more} onPage={value => onNavigate(pageDestination(value))} /></Page> : <AssignmentWorkspace key={`${id}:${learnerId ?? 'self'}`} {...{ href, onNavigate, backDestination }} initial={detail.data} path={path} workspaceFeature={validDetail ? owner?.feature : undefined} refresh={async () => { const result = await detail.refetch({ throwOnError: true }); if (!result.data || 'progress' in result.data || result.data.item.id !== id) throw new Error('The saved assignment did not match this work.'); return result.data; }} />;
  return <Page title="Assignments" subtitle={list.data?.offering?.name ?? list.data?.class_section?.label ?? list.data?.learner?.name ?? list.data?.student?.name} refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>{header}{list.data?.can_create && !list.isError ? <Button title="New assignment" onPress={() => onNavigate(hrefWith(href,{ create: 'assignment', assignment: '', learner: '' }))} /> : null}{list.isPending ? <Loading /> : list.isError ? <Empty title="Assignments could not load" message={list.error.message} onRetry={() => void list.refetch()} /> : list.data?.items.length ? <Section title="Assignments"><ListGroup><View style={{ paddingHorizontal: 16 }}>{list.data.items.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={item.title} detail={item.state === 'draft' ? 'Private assignment draft' : item.due_at ? `Due ${new Date(item.due_at).toLocaleString()}` : 'No due date'} status={nice(item.state)} icon="learning" onPress={() => onNavigate(assignmentDestination(item.id))} />)}</View></ListGroup></Section> : <Empty title="No assignments published in this context" />}<PageButtons page={page} hasMore={list.data?.has_more === true} onPage={value => onNavigate(pageDestination(value))} /></Page>;
}
function AssignmentWorkspace({ href, onNavigate, initial, path, refresh, backDestination, workspaceFeature }: Props & {
  initial: AssignmentWork; path: string; refresh: () => Promise<AssignmentWork>; backDestination: string; workspaceFeature?: WorkspaceUiFeature;
}) {
  const [source, setSource] = useState(initial), [body, setBody] = useState(initial.draft?.body ?? ''), [feedback, setFeedback] = useState(''), [decision, setDecision] = useState<'reviewed' | 'request_changes'>('reviewed'), [localError, setLocalError] = useState('');
  const [assistantBusy, setAssistantBusy] = useState(false);
  const latestInputs = useRef({ body, feedback }), assistantBody = useRef<string | undefined>(undefined), manualVersion = useRef(0);
  const assignmentFlight = useRef(false), filePicker = useRef(false), humanReview = useRef(false), alive = useRef(true);
  latestInputs.current = { body, feedback };
  const { colors } = useTheme();
  const { scopeKey, schoolId, environment } = useSession(), cache = useQueryClient();
  const readPath = `${path}?page=${qOf(href).get('page') ?? '1'}`;
  const captureAction = useOperationContext(JSON.stringify([href, readPath]));
  const write = useLearningWrite(refresh, href, readPath), dirty = body !== (source.draft?.body ?? '');
  const changeBody = (value: string, assistant = false) => {
    latestInputs.current.body = value;
    assistantBody.current = assistant ? value : undefined;
    if (!assistant) manualVersion.current++;
    setBody(value);
  };
  const changeFeedback = (value: string) => { latestInputs.current.feedback = value; setFeedback(value); };
  const conflict = (initial.draft?.revision ?? 0) > (source.draft?.revision ?? 0) || initial.item.revision > source.item.revision || initial.attempts[0]?.id !== source.attempts[0]?.id;
  const learner = initial.learner ?? initial.student, disabled = write.locked || conflict || assistantBusy;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!dirty && !feedback && !write.locked && initial !== source && initial.item.revision >= source.item.revision &&
        (initial.draft?.revision ?? 0) >= (source.draft?.revision ?? 0)) {
      assistantBody.current = undefined;
      setSource(initial);
      setBody(initial.draft?.body ?? '');
    }
  }, [initial, dirty, feedback, write.locked, source]);
  const accept = (next: AssignmentWork) => { assistantBody.current = undefined; setSource(next); setBody(next.draft?.body ?? ''); setFeedback(''); };
  const identity = (revision = source.draft?.revision ?? 0) => ({ kind: 'assignment' as const, sourceId: source.item.id, revision });
  const save = () => {
    if (assignmentFlight.current || humanReview.current || filePicker.current) return;
    void write.run(identity(), { endpoint: path, method: 'PUT', body: assignmentDraftInput(body, source.draft?.revision ?? 0) }, accept);
  };
  const attach = async () => {
    if (assignmentFlight.current || humanReview.current || filePicker.current) return;
    filePicker.current = true;
    manualVersion.current++;
    setLocalError('');
    try {
      const transport = captureApiContext(), selected = await chooseFile(); transport.assertCurrent();
      if (!selected) return;
      const values = { expected_revision: source.draft?.revision ?? 0, file_id: Crypto.randomUUID() };
      await write.run(identity(), { endpoint: `${path}files/`, multipart: { fields: values, file: selected } }, next => { accept(next); void removePrivateFile(selected.uri).catch(() => {}); });
    } catch (cause) { setLocalError(errorText(cause)); }
    finally { filePicker.current = false; }
  };
  const reviewCurrent = async () => { try { const latest = await refresh(); Alert.alert('Review current assignment', `${latest.item.title} · ${nice(latest.state)}\nYour local text is retained until you choose.`, [{ text: 'Keep this view', style: 'cancel' }, { text: 'Use saved work', onPress: () => { accept(latest); write.reviewed(); } }, ...(latest.can_write ? [{ text: 'Keep my response', onPress: () => { setSource(latest); write.reviewed(); } }] : [])]); } catch (cause) { setLocalError(errorText(cause)); } };
  const download = (file: AssignmentFile) => void downloadCampusFile(`${path}files/${encodeURIComponent(file.id)}/`, file.original_name).catch(cause => setLocalError(errorText(cause)));

  const scope = workspaceFeature?.definition?.variant;
  const assignmentOwner: AssignmentWorkOwner | undefined = environment.mode === 'live' && schoolId && initial.learner &&
    (scope === 'self' || scope === 'person') && workspaceFeature?.controls.some(control => control.control_id === 'assignment-response')
    ? { scope, learnerId: initial.learner.id, schoolId, assignmentId: initial.item.id } : undefined;
  const basis = assignmentOwner && assignmentDraftBasis(source, assignmentOwner);
  const currentBasis = assignmentOwner && assignmentDraftBasis(initial, assignmentOwner);
  // The published detail can render before its retained writer knows whether an
  // earlier command is pending. Wait for that guard before advertising work.
  const workHydrating = !!assignmentOwner && !!currentBasis && initial.can_write === true && write.ready === false;
  const writable = !!basis && !!currentBasis && basis.revision === currentBasis.revision && basis.manifestHash === currentBasis.manifestHash &&
    !disabled && initial.can_write === true && source.can_write === true && source.item.revision === initial.item.revision;
  const canReviewSubmit = writable && initial.can_submit === true && !dirty && basis.revision > 0 && (!!body.trim() || source.files.length > 0);
  const currentWork = useRef({ writable, canReviewSubmit, revision: source.item.revision, basis });
  currentWork.current = { writable, canReviewSubmit, revision: source.item.revision, basis };
  const available = () => !write.isLocked() && !filePicker.current && !humanReview.current && !assignmentFlight.current;
  const contextKind = scope === 'person' ? 'learning_offering' : 'class_term';
  const verifiedSave = useRef<number | undefined>(undefined);
  const sourceKey = JSON.stringify([source.item.id, source.item.revision, basis?.revision, basis?.manifestHash, source.attempts[0]?.id]);
  const hash = (text: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);

  function checkSource(assertOperation: () => void, invocation: Pick<WorkspaceUiReviewAction, 'assertCurrent' | 'signal'>) {
    assertOperation();
    invocation.assertCurrent();
    if (!alive.current || invocation.signal.aborted || AppState.currentState !== 'active') throw new Error('This assignment action is no longer current.');
  }
  function checkDraft(expectedBody: string, version: number) {
    const current = currentWork.current;
    if (!basis || !current.writable || current.revision !== source.item.revision || current.basis?.revision !== basis.revision ||
        current.basis.manifestHash !== basis.manifestHash || latestInputs.current.body !== expectedBody || manualVersion.current !== version ||
        latestInputs.current.feedback || write.isLocked() || filePicker.current) throw new Error('The assignment draft changed. Your work is retained.');
  }
  async function readCurrentBasis(owner: AssignmentWorkOwner, expectedRevision: number, manifestHash: string, assertCurrent: () => void, signal: AbortSignal) {
    const fresh = await apiFetch<AssignmentWork>(readPath, { signal });
    assertCurrent();
    const draft = assignmentDraftBasis(fresh, owner);
    if (!draft || !fresh.can_write || fresh.item.revision !== source.item.revision || draft.revision !== expectedRevision ||
        draft.manifestHash !== manifestHash) throw new Error('The saved assignment or its exact draft changed. Review the current work.');
    return fresh;
  }
  function installFreshWork(fresh: AssignmentWork, expectedBody: string, version: number) {
    cache.setQueryData(['campus', scopeKey, readPath], fresh);
    setSource(fresh);
    if (latestInputs.current.body === expectedBody && manualVersion.current === version) {
      assistantBody.current = undefined;
      latestInputs.current.body = fresh.draft?.body ?? '';
      setBody(latestInputs.current.body);
      return true;
    }
    return false;
  }
  function showSubmitReview(response: string, files: AssignmentFile[], confirm: () => void, dismiss: () => void) {
    const preview = response.trim() ? `${response.slice(0, 250)}${response.length > 250 ? '…' : ''}\n` : '';
    Alert.alert('Submit this exact attempt?', `${preview}${files.length} attached files. Submitted text and files are retained unchanged; another attempt opens only when the reviewer requests changes.`, [
      { text: 'Keep editing', style: 'cancel', onPress: dismiss },
      { text: 'Submit assignment', onPress: confirm },
    ], { cancelable: true, onDismiss: dismiss });
  }
  function manualSubmit() {
    if (!available()) return;
    humanReview.current = true;
    showSubmitReview(body, source.files, () => {
      if (!humanReview.current) return;
      humanReview.current = false;
      if (assignmentFlight.current || filePicker.current) return;
      void write.run(identity(), { endpoint: `${path}submit/`, body: assignmentSubmitInput(source.draft?.revision ?? 0, Crypto.randomUUID()) }, accept);
    }, () => { humanReview.current = false; });
  }
  function stageSubmit(invocation: WorkspaceUiReviewAction) {
    const { review, signal, claim } = invocation;
    if (review.kind !== 'assignment_submit' || signal.aborted || !assignmentOwner || !basis || !canReviewSubmit || !available() ||
        review.assignmentId !== assignmentOwner.assignmentId || review.learnerId !== assignmentOwner.learnerId ||
        review.contextKind !== contextKind || review.expectedAssignmentRevision !== source.item.revision ||
        review.expectedDraftRevision !== basis.revision || review.manifestHash !== basis.manifestHash ||
        !workspaceUiId(review.actionId) || !workspaceUiId(review.attemptId)) return;
    const expires = Date.parse(review.expiresAt);
    if (!Number.isFinite(expires) || expires <= Date.now()) return;
    const assertOperation = captureAction(), version = manualVersion.current;
    const assertCurrent = () => checkSource(assertOperation, invocation);
    const assertReview = () => {
      assertCurrent();
      checkDraft(body, version);
      if (!currentWork.current.canReviewSubmit || expires <= Date.now()) throw new Error('This assignment review is no longer current.');
    };
    return () => new Promise<undefined>((resolve, reject) => {
      assertReview();
      assignmentFlight.current = true;
      let decided = false;
      const once = () => {
        if (decided) return false;
        decided = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        return true;
      };
      const stop = () => { if (once()) { assignmentFlight.current = false; resolve(undefined); } };
      const dismiss = () => {
        if (!once()) return;
        assignmentFlight.current = false;
        if (signal.aborted) resolve(undefined);
        else void invocation.dismiss().then(() => resolve(undefined), reject);
      };
      const confirm = async () => {
        if (!once()) return;
        try {
          assertReview();
          const current = await readCurrentBasis(assignmentOwner, basis.revision, basis.manifestHash, assertReview, signal);
          if (current.can_submit !== true || await hash(assignmentDraftManifest(basis.body, current.files)) !== basis.manifestHash) {
            throw new Error('The current assignment or saved submission manifest changed.');
          }
          assertReview();
          const pending = invocation.send(`${path}submit/`, { method: 'POST', body: JSON.stringify({
            ...assignmentSubmitInput(basis.revision, review.attemptId), command_id: review.actionId,
            expected_assignment_revision: review.expectedAssignmentRevision, expected_manifest_hash: review.manifestHash, workspace_review: claim,
          }) });
          setAssistantBusy(true);
          setLocalError('');
          const proof = assignmentSubmitReceiptMatches(await pending, assignmentOwner, basis.revision + 1, review.attemptId, review.manifestHash);
          if (!proof) throw new Error('The exact submitted attempt could not be confirmed. Check the saved Assistant result.');
          assertCurrent();
          const fresh = await apiFetch<AssignmentWork>(readPath, { signal });
          assertCurrent();
          const attempt = fresh.attempts?.find(value => value.id === review.attemptId);
          if (!assignmentDraftBasis(fresh, assignmentOwner) || attempt?.manifest_hash !== review.manifestHash ||
              attempt.attempt_number !== proof.attemptNumber || attempt.submitted_at !== proof.submittedAt) {
            throw new Error('The exact submitted attempt could not be loaded. Check the saved Assistant result.');
          }
          installFreshWork(fresh, body, version);
          resolve(undefined);
        } catch (cause) {
          if (!signal.aborted && alive.current) setLocalError(errorText(cause));
          reject(cause);
        } finally {
          assignmentFlight.current = false;
          if (alive.current) setAssistantBusy(false);
        }
      };
      const timer = setTimeout(dismiss, Math.max(0, expires - Date.now()));
      signal.addEventListener('abort', stop, { once: true });
      showSubmitReview(basis.body, source.files, () => void confirm(), dismiss);
    });
  }

  useScreenExitGuard({ dirty: (dirty || !!feedback) && !write.action, blocked: write.busy || assistantBusy, title: 'Leave unsaved work?', message: 'Only saved work is retained. Private drafts are visible only to the learner.' });
  useWorkspaceUiSurface(workspaceFeature ? () => ({
    feature: workspaceFeature.feature_id, href, title: 'Published assignment detail', state: workHydrating ? 'loading' : 'ready',
    controls: [workspaceUiSummary({ id: 'assignment-detail', label: 'Published assignment detail', kind: 'dialog', summary: 'The exact published assignment is visible.' }),
      assignmentBrowseBack(backDestination, JSON.stringify([initial.item.id, initial.item.revision, initial.draft?.revision, initial.attempts[0]?.id]),
        !write.locked && !dirty && !feedback && !conflict && latestInputs.current.body === body &&
        latestInputs.current.feedback === feedback && !assistantBusy && !write.isLocked() && !filePicker.current && !humanReview.current),
      ...(assignmentOwner && basis ? [
        ...(source.item.submission_mode === 'files' ? [] : [workspaceUiInput({
          id: 'assignment-response', label: 'Your response', kind: 'text', value: body, sourceKey,
          enabled: writable && !basis.body && !body && manualVersion.current === 0 && latestInputs.current.body === body,
          onChange(value, action) {
            action.assertCurrent();
            if (!available() || !workspaceAssignmentResponse(value) || value === body || latestInputs.current.body !== body ||
                manualVersion.current !== 0 || body) return false;
            changeBody(value, true);
            return true;
          },
        })]),
        workspaceUiEffectPress({
          id: 'save-assignment-draft', label: 'Save draft', sourceKey,
          enabled: writable && dirty && assistantBody.current === body && latestInputs.current.body === body && !feedback,
          async onPress(invocation) {
            const { admission, claim, signal } = invocation;
            if (admission.kind !== 'assignment_draft_save' || !available() || !writable || !dirty || assistantBody.current !== body ||
                admission.assignmentId !== assignmentOwner.assignmentId || admission.learnerId !== assignmentOwner.learnerId ||
                admission.contextKind !== contextKind || admission.expectedAssignmentRevision !== source.item.revision ||
                admission.expectedDraftRevision !== basis.revision || admission.manifestHash !== basis.manifestHash) return false;
            const assertOperation = captureAction(), version = manualVersion.current;
            const assertCurrent = () => checkSource(assertOperation, invocation);
            const assertReady = () => { assertCurrent(); checkDraft(body, version); if (assistantBody.current !== body) throw new Error('Your current response needs fresh review.'); };
            assignmentFlight.current = true;
            verifiedSave.current = undefined;
            try {
              assertReady();
              const authoredHash = await hash(body);
              assertReady();
              if (authoredHash !== admission.bodyHash) return false;
              const current = await readCurrentBasis(assignmentOwner, basis.revision, basis.manifestHash, assertReady, signal);
              const expectedSaved = await hash(assignmentDraftManifest(body, current.files));
              assertReady();
              const pending = invocation.send(path, { method: 'PUT', body: JSON.stringify({
                ...assignmentDraftInput(body, basis.revision), command_id: admission.commandId, expected_assignment_revision: admission.expectedAssignmentRevision,
                expected_manifest_hash: admission.manifestHash, workspace_effect: claim,
              }) });
              setAssistantBusy(true);
              setLocalError('');
              if (!assignmentWorkReceiptMatches(await pending, assignmentOwner, basis.revision + 1)) return false;
              invocation.recordOwningReceipt();
              assertCurrent();
              const fresh = await apiFetch<AssignmentWork>(readPath, { signal });
              assertCurrent();
              const saved = assignmentDraftBasis(fresh, assignmentOwner);
              if (saved?.revision !== basis.revision + 1 || saved.body !== body || saved.manifestHash !== expectedSaved) return false;
              verifiedSave.current = saved.revision;
              return installFreshWork(fresh, body, version);
            } catch (cause) {
              if (!signal.aborted && alive.current) setLocalError(errorText(cause));
              throw cause;
            } finally {
              assignmentFlight.current = false;
              if (alive.current) setAssistantBusy(false);
            }
          },
          verify: next => sameCampusHref(next.href, href) && verifiedSave.current === basis.revision + 1 &&
            currentWork.current.basis?.revision === verifiedSave.current && next.controls.some(control => control.id === 'assignment-detail'),
        }),
        { id: 'review-submit-assignment', label: 'Review & submit attempt', kind: 'button' as const, sourceKey, enabled: canReviewSubmit, stageReview: stageSubmit },
      ] : []),
    ],
  }) : undefined);
  return <Page title={initial.item.title} subtitle={learner?.name}><ScreenBack title="Back to assignment list" disabled={write.busy} fallbackHref={backDestination} /><Notice message={nice(initial.state)} /><Row title="Instructions" detail={initial.item.instructions} /><Notice message={`${initial.item.due_at ? `Due ${new Date(initial.item.due_at).toLocaleString()}` : 'No due date'}${initial.item.cutoff_at ? ` · Submissions close ${new Date(initial.item.cutoff_at).toLocaleString()}` : ' · Late submission remains available where permitted'}`} />{write.resumeHref ? <Button title="Return to retained learning action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : null}{write.error || localError ? <Notice tone="danger" message={write.error || localError} /> : null}{write.recovery === 'unknown' || write.recovery === 'accepted' ? <Button title={write.recovery === 'unknown' ? write.inspectOnly ? 'Inspect saved state' : 'Retry identical action' : 'Refresh saved work'} busy={write.busy} onPress={() => void write.recover()} /> : null}{conflict || write.recovery === 'obsolete' ? <><Notice tone="warning" message="Saved work changed. Your local text is retained. Review the current version before continuing." /><Button title="Review current work" kind="secondary" disabled={write.busy} onPress={() => void reviewCurrent()} /></> : null}
    {initial.can_write ? <Section title="Your private draft">{initial.item.submission_mode !== 'files' ? <Field label="Your response" value={body} onChangeText={changeBody} multiline maxLength={12000} editable={!disabled} /> : null}<Notice message={dirty ? 'Unsaved text' : source.draft?.updated_at ? `Saved ${new Date(source.draft.updated_at).toLocaleString()}` : 'Your draft has not been saved yet.'} />{source.files.map(file => <Row key={file.id} title={file.original_name} detail={`${Math.ceil(file.size_bytes / 1024)} KB`} onPress={() => download(file)}><Button title="Remove from draft" kind="secondary" disabled={disabled} onPress={() => { const values = { expected_revision: source.draft?.revision ?? 0 }; void write.run(identity(), { endpoint: `${path}files/${encodeURIComponent(file.id)}/`, method: 'DELETE', body: values }, accept); }} /></Row>)}<View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}><Button title="Save draft" kind="secondary" disabled={disabled} busy={write.busy} onPress={save} />{initial.item.submission_mode !== 'text' ? <Button title="Attach file" kind="secondary" disabled={disabled || dirty || !source.draft?.revision || source.files.length >= 3} onPress={() => void attach()} /> : null}<Button title="Review & submit attempt" disabled={disabled || dirty || !source.draft?.revision || initial.can_submit === false || !body.trim() && !source.files.length} onPress={manualSubmit} /></View>{initial.item.submission_mode !== 'text' ? <Notice message="Save your draft before attaching files. Up to 3 files per attempt · 5 MiB each · PDF, images or UTF-8 text/code. Uploading does not submit an attempt." /> : null}</Section> : <Notice message="Only the learner can write or submit a private draft. Submitted attempts and feedback are shown according to your current access." />}
    <Section title="Submitted attempts">{initial.attempts.length ? initial.attempts.map(attempt => <Section key={attempt.id} title={`Attempt ${attempt.attempt_number}`}><Notice message={`${new Date(attempt.submitted_at).toLocaleString()}${attempt.late ? ' · Submitted late' : ''}`} />{attempt.body ? <Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>{attempt.body}</Text> : null}{attempt.files.map(file => <Row key={file.id} title={file.original_name} detail={`${Math.ceil(file.size_bytes / 1024)} KB`} onPress={() => download(file)} />)}{attempt.review ? <Row title={attempt.review.decision === 'request_changes' ? 'Changes requested' : 'Reviewed'} detail={`${attempt.review.feedback}\n${new Date(attempt.review.reviewed_at).toLocaleString()}`} /> : <Notice message="Submitted · Awaiting the named reviewer" />}<Disclosure title="Submission receipt"><Row variant="plain" title={`Attempt ${attempt.id}`} detail={`SHA-256 ${attempt.manifest_hash}`} /></Disclosure></Section>) : <Empty title="No submitted attempts yet" />}</Section>
    {initial.can_review && initial.attempts[0] ? <Section title={`Review attempt ${initial.attempts[0].attempt_number}`}><Field label="Feedback" value={feedback} onChangeText={changeFeedback} multiline maxLength={4000} editable={!disabled} /><SegmentedControl label="Assignment review decision" value={decision} options={[{ value: 'reviewed', label: 'Reviewed' }, ...(initial.can_request_changes !== false && (initial.item.max_attempts === null || initial.attempts[0].attempt_number < initial.item.max_attempts) ? [{ value: 'request_changes', label: 'Request changes' }] : [])]} disabled={disabled} onChange={value => setDecision(value as typeof decision)} /><Button title={decision === 'reviewed' ? 'Finish review' : 'Send revision request'} disabled={disabled || !feedback.trim()} onPress={() => { const latest = source.attempts[0]!; const values = { expected_revision: latest.attempt_number, attempt_id: latest.id, review_id: Crypto.randomUUID(), decision, feedback }; void write.run(identity(latest.attempt_number), { endpoint: `${path}review/`, body: values }, accept); }} /></Section> : null}{initial.submission_blocked_reason ? <Notice message={initial.submission_blocked_reason} tone="warning" /> : null}
  </Page>;
}

