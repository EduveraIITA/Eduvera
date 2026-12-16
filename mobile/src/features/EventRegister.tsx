import { useEventAdminCommand, EventAdminStatus } from './EventAdminCommand';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { useEffect, useState } from 'react';
import type { EventObservationWindow } from '../../../packages/contracts/src/wire/features/campusEventObservationWindow';
import { Text, View } from 'react-native';
import { Alert } from '../ui/Alert';
import { useSession } from '../auth/SessionProvider';
import { captureApiContext } from '../lib/api';
import { changeEventObservation, eventObservationRecords, type EventObservation } from '../lib/event-policy';
import { useApi } from '../lib/query';
import { workspaceEvidenceTimestampLabel } from '../lib/workspace-labels';
import { useEventWriter } from '../lib/use-event-command';
import { Button, Empty, Field, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';
import { TemporalField } from '../ui/TemporalField';
import { EventDateField, EventPending, eventLabel } from './EventFields';

interface RegisterRow { student_id: string; student_name: string; attendance_status: string; note: string; readiness_blockers: string[]; readiness_contradiction_note: string | null; checked_in_at: string | null; checked_out_at: string | null }
interface Register { time_zone?: string; observation_policy?: EventObservationWindow & { campus_revision?: number | null }; event: { id: string; title: string }; session: { id: string; title: string; revision: number; state: string; attendance_mode: string }; rows: RegisterRow[]; permissions: { can_take_attendance: boolean; can_lock: boolean; can_reopen: boolean; attendance_disabled_reason?: string | null; lock_disabled_reason?: string | null } }
interface HistoryItem {
  id: string | number; student_name: string; revision: number; previous_status: string | null; new_status: string;
  reason: string | null; changed_by_name: string; created_at: string;
  previous_checked_in_at: string | null; new_checked_in_at: string | null;
  previous_checked_out_at: string | null; new_checked_out_at: string | null;
}
interface History { event: { id: string }; session: { id: string }; time_zone?: string; items: HistoryItem[] }

function historyDetail(item: HistoryItem, timeZone?: string) {
  const timestamp = (value: string) => workspaceEvidenceTimestampLabel(value, timeZone);
  const observed = (label: string, before: string | null, after: string | null) =>
    before !== after ? (after ? `${label} observed · ${timestamp(after)}` : `${label} cleared`) : null;
  return [
    `Revision ${item.revision}${item.previous_status ? ` · Previously ${eventLabel(item.previous_status).toLowerCase()}` : ''}`,
    observed('Check-in', item.previous_checked_in_at, item.new_checked_in_at),
    observed('Check-out', item.previous_checked_out_at, item.new_checked_out_at),
    item.reason,
    `Recorded by ${item.changed_by_name} · ${timestamp(item.created_at)}`,
  ].filter(Boolean).join('\n');
}
const registerReasons: Readonly<Record<string, string>> = {
  event_not_published: 'Publish the event before recording attendance.',
  attendance_not_enabled: 'Attendance is off for this session.',
  register_locked: 'The register is finalized.',
  not_attendance_taker: 'Only assigned attendance staff can update this register.',
  attendance_window_not_open: 'Attendance entry is not open yet.',
  outside_attendance_window: 'The staff entry window has closed.',
  session_not_ended: 'You can finalize after the session ends.',
  lock_window_closed: 'The staff finalization window has closed.',
  attendance_incomplete: 'Record an attendance decision for every participant before finalizing.',
  checkout_incomplete: 'Finish recording check-outs before finalizing.',
};

export function EventRegister({ href, onNavigate, schoolId, eventId, sessionId }: { href: string; onNavigate(href: string): void; schoolId: string; eventId: string; sessionId: string }) {
  const { environment } = useSession(), { colors } = useTheme(), root = `/api/v1/campus-events/${encodeURIComponent(eventId)}/sessions/${encodeURIComponent(sessionId)}`, path = `${root}/roster?school_id=${encodeURIComponent(schoolId)}`;
  const query = useApi<Register>(path), [historyOpen, setHistoryOpen] = useState(false), history = useApi<History>(historyOpen ? `${root}/attendance/history?school_id=${encodeURIComponent(schoolId)}` : null);
  const [edits, setEdits] = useState<Record<string, EventObservation>>({}), [basis, setBasis] = useState<{ revision: number; timeZone?: string } | null>(null), [reason, setReason] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1), [historyPage, setHistoryPage] = useState(1), [error, setError] = useState('');
  const originalWriter = useEventWriter(schoolId, href, path, async assertCurrent => { assertCurrent(); setEdits({}); setBasis(null); setReason(''); }), admin = useEventAdminCommand(schoolId, href), writer = { ...originalWriter, locked: originalWriter.locked || admin.locked, busy: originalWriter.busy || admin.busy };
  const data = !query.isError && query.data?.event.id === eventId && query.data.session.id === sessionId && Number.isSafeInteger(query.data.session.revision) && query.data.session.revision > 0 && new Set(query.data.rows.map(item => item.student_id)).size === query.data.rows.length ? query.data : undefined;
  const observation = data?.observation_policy;
  const stale = basis !== null && (data?.session.revision !== basis.revision || data.time_zone !== basis.timeZone), now = environment.mode === 'simulation' ? environment.virtual_clock?.now : Date.now();
  const filtered = data?.rows.filter(row => row.student_name.toLocaleLowerCase().includes(search.toLocaleLowerCase())) ?? [], currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 15)));
  function change(row: RegisterRow, patch: Partial<EventObservation>) { if (!data) return; setBasis(value => value ?? { revision: data.session.revision, timeZone: data.time_zone }); setEdits(old => ({ ...old, [row.student_id]: changeEventObservation(row, old[row.student_id], patch) })); }
  async function save(action: 'attendance' | 'lock' | 'reopen') {
    if (!data || writer.locked || stale) return; setError('');
    try { const context = captureApiContext(); const rev = basis?.revision ?? data.session.revision; if (action === 'attendance' && !data.permissions.can_take_attendance || action === 'lock' && !data.permissions.can_lock || action === 'reopen' && !data.permissions.can_reopen) throw new Error('Current authority for this exact register action could not be confirmed.'); if (action !== 'attendance' && reason.trim().length < 3) throw new Error('Record a reason of at least 3 characters.'); await writer.run({ endpoint: `${root}/attendance${action === 'attendance' ? '' : `/${action}`}`, body: { expected_revision: rev, ...(action === 'attendance' ? { records: eventObservationRecords(edits, data.rows), ...(reason.trim() ? { reason: reason.trim() } : {}) } : { reason: reason.trim() }) }, serverKey: 'idempotency_key', source: { kind: 'event_session', sourceId: sessionId, revision: rev } }); context.assertCurrent(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The event observations could not be confirmed.'); }
  }
  const backHref = (() => { const path = href.split('?')[0]!.split('/sessions/')[0]!, q = new URLSearchParams(href.split('?')[1] ?? ''); q.delete('session_id'); q.delete('event_id'); return `${path}${q.size ? `?${q}` : ''}`; })();
  useScreenExitGuard({ dirty: (Object.keys(edits).length > 0 || !!reason.trim()) && !writer.action, blocked: writer.busy, title: 'Leave unsaved event observations?', message: 'Local edits will be discarded. A retained submitted action remains recoverable.' });
  const verifiedHistory = history.data?.event.id === eventId && history.data.session.id === sessionId ? history.data : undefined;
  const currentHistoryPage = verifiedHistory ? Math.min(historyPage, Math.max(1, Math.ceil(verifiedHistory.items.length / 15))) : historyPage;
  useEffect(() => { if (verifiedHistory && historyPage !== currentHistoryPage) setHistoryPage(currentHistoryPage); }, [verifiedHistory, historyPage, currentHistoryPage]);
  return <Page title={data?.session.title ?? 'Event register'} subtitle={data?.event.title} refreshing={query.isRefetching} onRefresh={() => { void query.refetch(); }}>
    <ScreenBack title="Back to event" disabled={writer.busy} fallbackHref={backHref} />
    <EventPending writer={writer} onNavigate={onNavigate} /><EventAdminStatus writer={admin} />{error ? <Notice tone="danger" message={error} /> : null}
    {query.isPending ? <Loading /> : query.isError || !data ? <Empty title="This event register is unavailable" message={query.error?.message ?? 'The exact event and session were not confirmed.'} onRetry={() => { void query.refetch(); }} /> : <>
      <Notice message={`${eventLabel(data.session.state)} · Not recorded means no observation has been accepted.`} />{data.permissions.attendance_disabled_reason ? <Notice message={registerReasons[data.permissions.attendance_disabled_reason] ?? 'Attendance entry is unavailable.'} tone="warning" /> : null}{stale ? <Notice message="This register changed. Your local edits are kept; review saved records before continuing." tone="warning" /> : null}
      {Object.keys(edits).length ? <Button title="Discard local edits and load saved" kind="secondary" disabled={writer.locked} onPress={() => Alert.alert('Discard local observations?', 'The current saved register will be loaded.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Load saved', onPress: () => { setEdits({}); setBasis(null); void query.refetch(); } }])} /> : null}
      {observation && Number.isInteger(observation.observation_hours_before) && Number.isInteger(observation.observation_hours_after) ?
        <Notice message={`Observation window · ${observation.observation_hours_before} hr before to ${observation.observation_hours_after} hr after this session · ${observation.campus_revision ? 'Campus rule' : 'Institution default'}`} /> : null}
      <SearchField label="Find participant" value={search} placeholder="Participant name" onChangeText={value => { setSearch(value); setPage(1); }} />
      <Section title="Participants">{filtered.slice((currentPage - 1) * 15, currentPage * 15).map(row => { const draft = edits[row.student_id], status = draft?.status ?? row.attendance_status, physical = ['present', 'late', 'checked_out'].includes(status), observedAt = draft ? draft.observed_at : status === 'checked_out' ? row.checked_out_at : row.checked_in_at, statuses = ['not_recorded', 'present', 'late', 'excused', 'no_show', ...(data.session.attendance_mode === 'check_in_out' ? ['checked_out'] : [])], selectorRepresentsStatus = data.permissions.can_take_attendance && !writer.locked && !stale && statuses.includes(status); return <View key={row.student_id} style={{ padding: 16, borderRadius: 20, backgroundColor: colors.row, gap: 8 }}><Text style={{ color: colors.ink, fontSize: 17, fontWeight: '600' }}>{row.student_name}</Text>{!selectorRepresentsStatus ? <Text style={{ color: colors.muted, fontSize: 14 }}>{eventLabel(status)}</Text> : null}{row.readiness_blockers.length ? <Notice message={`Readiness needs review: ${row.readiness_blockers.map(eventLabel).join(', ')}. Missing preparation is separate from observed attendance.`} tone="warning" /> : null}{data.permissions.can_take_attendance ? <>
        <ChoiceMenu label={`Observation for ${row.student_name}`} value={status} options={statuses.map(value => ({ value, label: eventLabel(value) }))} disabled={writer.locked || stale} onChange={value => change(row, { status: value, ...(!['present', 'late', 'checked_out'].includes(value) ? { observed_at: null, readiness_contradiction_note: '' } : {}) })} />
        <Field label="Observation note" value={draft?.note ?? row.note} placeholder="e.g. Arrived after the session began" maxLength={500} editable={!writer.locked && !stale} onChangeText={value => change(row, { note: value })} />
        {physical && now !== undefined ? (data.time_zone ? <TemporalField key={status === 'checked_out' ? 'check-out' : 'check-in'} label={`Observed at · ${data.time_zone}`} mode="datetime" timeZone={data.time_zone} resolveRepeatedTimes initialDate={new Date(now)} value={observedAt ?? ''} disabled={writer.locked || stale} onChange={value => change(row, { observed_at: value })} /> : <EventDateField label="Observed at · Device time" value={observedAt} now={now} disabled={writer.locked || stale} onChange={value => change(row, { observed_at: value })} />) : null}
        {physical && row.readiness_blockers.length ? <Field label="Observed readiness exception explanation" value={draft?.readiness_contradiction_note ?? row.readiness_contradiction_note ?? ''} maxLength={500} multiline editable={!writer.locked && !stale} onChangeText={value => change(row, { readiness_contradiction_note: value })} /> : null}
      </> : null}</View>; })}{!filtered.length ? <Empty title="No matching participants" /> : null}</Section>
      {filtered.length > 15 ? <><Button title="Previous participants" kind="secondary" disabled={currentPage <= 1} onPress={() => setPage(currentPage - 1)} /><Button title="Next participants" kind="secondary" disabled={currentPage * 15 >= filtered.length} onPress={() => setPage(currentPage + 1)} /></> : null}
      {data.permissions.can_take_attendance || data.permissions.can_lock || data.permissions.can_reopen ? <Field label="Correction or finalization reason" value={reason} onChangeText={setReason} multiline maxLength={500} editable={!writer.locked} /> : null}
      {data.permissions.can_take_attendance && Object.keys(edits).length ? <Button title="Save observed event attendance" disabled={writer.locked || stale} onPress={() => { void save('attendance'); }} /> : null}
      {data.permissions.lock_disabled_reason && data.permissions.lock_disabled_reason !== data.permissions.attendance_disabled_reason ? <Notice message={registerReasons[data.permissions.lock_disabled_reason] ?? 'Finalization is unavailable.'} /> : null}
      {data.permissions.can_lock ? <Button title="Finalize event register" disabled={writer.locked || !!Object.keys(edits).length || reason.trim().length < 3} onPress={() => Alert.alert('Finalize this register?', 'Current observations and their history will be retained.', [{ text: 'Keep open', style: 'cancel' }, { text: 'Finalize', onPress: () => { void save('lock'); } }])} /> : null}
      {data.permissions.can_reopen ? <Button title="Reopen register" kind="secondary" disabled={writer.locked || !!Object.keys(edits).length || reason.trim().length < 3} onPress={() => { void save('reopen'); }} /> : null}
      <Button title={historyOpen ? 'Hide change history' : 'Read change history'} kind="secondary" onPress={() => setHistoryOpen(!historyOpen)} />
      {historyOpen ? <Section title="Event observation history">{history.isPending ? <Loading /> : history.isError || !verifiedHistory ? <Empty title="History unavailable" message={history.error?.message} onRetry={() => { void history.refetch(); }} /> : <>{verifiedHistory.items.slice((currentHistoryPage - 1) * 15, currentHistoryPage * 15).map(item => <Row key={item.id} title={`${item.student_name} · ${eventLabel(item.new_status)}`} detail={historyDetail(item, verifiedHistory.time_zone)} />)}{!verifiedHistory.items.length ? <Empty title="No recorded changes" /> : null}{verifiedHistory.items.length > 15 ? <><Button title="Previous changes" kind="secondary" disabled={currentHistoryPage <= 1} onPress={() => setHistoryPage(currentHistoryPage - 1)} /><Button title="Next changes" kind="secondary" disabled={currentHistoryPage * 15 >= verifiedHistory.items.length} onPress={() => setHistoryPage(currentHistoryPage + 1)} /></> : null}</>}</Section> : null}
    </>}
  </Page>;
}
