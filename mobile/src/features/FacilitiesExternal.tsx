import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RepairDetail } from '../../../packages/contracts/src/wire/features/facilities/facilitiesApi';
import type { RecordedCommand } from '../lib/recorded-command';
import { useSession } from '../auth/SessionProvider';
import { apiFetch } from '../lib/api';
import { useApi } from '../lib/query';
import { facilitiesContinueJob, facilitiesEndBody, facilitiesExternalBody, facilitiesPeople, type FacilitiesChoice, type FacilitiesJobContinuation } from '../lib/facilities-operations';
import { useOperationContext } from '../lib/use-operation-context';
import { useOperationClock } from '../lib/use-operation-clock';
import { Alert } from '../ui/Alert';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { LabeledSwitch, ChoiceMenu, ControlButton, Facts } from '../ui/DomainControls';
import { Empty, Field, Loading, Notice, SearchField, Section } from '../ui/components';
import { TemporalField } from '../ui/TemporalField';
import { DomainPages, DomainText, domainDate, type RecordedWrite } from './DomainScreenSupport';
import { NativePeopleCreate } from './PeopleScreen';
import { OperationsWorkInvitation } from './OperationsWorkInvitation';

const accessStates = { scheduled: 'Scheduled', awaiting_sign_in: 'Awaiting sign-in', ready: 'Ready to accept', active: 'Job connected', expired: 'Access expired', ended: 'Access ended' };
export function FacilitiesExternalAccess({ root, repair, write, lastAccepted, href, onNavigate, onEditing }: { root: string; repair: RepairDetail; write: RecordedWrite; lastAccepted: RecordedCommand | null; href: string; onNavigate(href: string): void; onEditing(value: boolean): void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const session = useSession(), cache = useQueryClient(), source = `${root}/repairs/${repair.id}`, capture = useOperationContext(source), clock = useOperationClock(source);
  const [mode, setMode] = useState<'grant' | 'end' | 'invite' | null>(null), [choosing, setChoosing] = useState(false), [person, setPerson] = useState<FacilitiesChoice | null>(null), [until, setUntil] = useState(''), [instructions, setInstructions] = useState(''), [sharePhotos, setSharePhotos] = useState(false), [reason, setReason] = useState(''), [revision, setRevision] = useState(repair.revision), [endId, setEndId] = useState(''), [preparing, setPreparing] = useState(false), [error, setError] = useState(''), [continuation, setContinuation] = useState<FacilitiesJobContinuation | null>(null);
  const pending = useRef(false), continuationRef = useRef(continuation), lastKey = useRef(lastAccepted?.key); continuationRef.current = continuation;
  const access = repair.external_access, changed = !!mode && mode !== 'invite' && revision !== repair.revision;
  const clear = () => { setMode(null); setChoosing(false); setPerson(null); setInstructions(''); setReason(''); setUntil(''); setSharePhotos(false); setContinuation(null); continuationRef.current = null; };
  useEffect(() => { onEditing(!!mode || !!continuation || preparing); return () => onEditing(false); }, [mode, continuation, preparing, onEditing]);
  useScreenExitGuard({ blocked: write.busy || preparing, dirty: !choosing && (mode === 'grant' && (!!person || !!until || !!instructions.trim() || sharePhotos) || mode === 'end' && !!reason.trim()), onLeave: clear });
  const fresh = async () => { const assertCurrent = capture(), page = new URLSearchParams(href.split('?')[1] ?? '').get('history_page') ?? '1', current = await apiFetch<RepairDetail>(`${source}?history_page=${page}`); assertCurrent(); if (current.id !== repair.id) throw new Error('The current repair identity changed.'); cache.setQueryData(['campus', session.scopeKey, `${source}?history_page=${page}`], current); return { current, assertCurrent }; };
  const refreshInvitationSource = async () => { const { current, assertCurrent } = await fresh(); assertCurrent(); if (!access || current.external_access?.id !== access.id || current.external_access.person.id !== access.person.id || !current.external_access.can_manage) throw new Error('This exact technician assignment is no longer available to manage.'); };
  useEffect(() => {
    if (!lastAccepted || lastAccepted.sourceId !== repair.id || lastKey.current === lastAccepted.key) return;
    lastKey.current = lastAccepted.key;
    if (mode === 'grant' && lastAccepted.path === `${source}/external-access`) { setInstructions(''); setUntil(''); setSharePhotos(false); setMode(person?.hasAppAccess === false && session.environment.mode === 'live' ? 'invite' : null); }
    else if (mode === 'end' && lastAccepted.path === `${source}/external-access/${endId}/end`) { setReason(''); setMode(null); }
  }, [lastAccepted?.key, repair.id, mode, endId, source, person?.hasAppAccess, session.environment.mode]);
  useEffect(() => {
    const intent = continuationRef.current;
    if (!intent || write.busy || write.pending || pending.current) return;
    const body = facilitiesContinueJob(intent, lastAccepted, repair); if (!body) return;
    pending.current = true; continuationRef.current = null; setContinuation(null);
    void (async () => { try { const assertCurrent = capture(); assertCurrent(); await write.run({ sourceId: repair.id, path: `${source}/actions`, body }); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Access was connected. Review the job before accepting responsibility.'); } finally { pending.current = false; } })();
  }, [lastAccepted?.key, repair.revision, write.busy, write.pending, capture, preparing, continuation]);
  const open = (next: 'grant' | 'end' | 'invite') => { setMode(next); setRevision(repair.revision); setError(''); if (next === 'grant') { setPerson(null); setInstructions(repair.problem); setUntil(''); setSharePhotos(false); } else if (next === 'end') { setReason(''); setEndId(access?.id ?? ''); } };
  const review = async () => { try { const { current } = await fresh(); if (mode === 'end' && current.external_access?.id !== endId) throw new Error('The original assignment changed. Close this form and review the current technician before a new choice.'); if (mode === 'grant' && !current.can_invite_external) throw new Error('The current repair no longer allows a technician to be invited.'); setRevision(current.revision); setSharePhotos(false); setError(''); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The current repair is unavailable.'); } };
  const save = async () => {
    if (write.locked || pending.current || changed || !mode || mode === 'invite') return;
    pending.current = true; setPreparing(true); setError('');
    try { const { current, assertCurrent } = await fresh(); if (current.revision !== revision) throw new Error('The repair changed. Your entries are kept; review its current source.'); if (mode === 'grant') { if (!person) return; const options = await apiFetch(`${root}/options?${new URLSearchParams({ repair_id: repair.id, person_id: person.id })}`); assertCurrent(); const now = await clock.read(); assertCurrent(); const body = facilitiesExternalBody(current, person, { revision, endsAt: until, instructions, sharedPhotoIds: sharePhotos ? current.photos.map(photo => photo.id) : [] }, now, options); await write.run({ sourceId: repair.id, path: `${source}/external-access`, body }); } else { const body = facilitiesEndBody(current, endId, revision, reason); assertCurrent(); await write.run({ sourceId: repair.id, path: `${source}/external-access/${endId}/end`, body }); } }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The technician action could not be reviewed.'); } finally { pending.current = false; setPreparing(false); }
  };
  const acceptJob = async () => {
    if (write.locked || pending.current) return; pending.current = true; setPreparing(true); setError('');
    try { const { current, assertCurrent } = await fresh(), grant = current.external_access; if (current.revision !== repair.revision || !current.external_view || !grant || grant.id !== access?.id || !grant.can_activate && !current.allowed_actions.accept) throw new Error('Review this exact current job before accepting it.'); assertCurrent(); if (grant.can_activate) { const intent = { repairId: current.id, accessId: grant.id, revision: current.revision }; continuationRef.current = intent; setContinuation(intent); await write.run({ sourceId: repair.id, path: `${source}/external-access/${grant.id}/activate`, body: { expected_revision: current.revision } }); } else await write.run({ sourceId: repair.id, path: `${source}/actions`, body: { expected_revision: current.revision, action: 'accept', note: '' } }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The job could not be accepted.'); } finally { pending.current = false; setPreparing(false); }
  };
  const close = () => { if (mode === 'grant' && (person || until || instructions.trim()) || mode === 'end' && reason.trim()) Alert.alert('Discard technician changes?', 'Your unsaved entries will be discarded. Any retained exact command remains available for receipt recovery.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: clear }]); else clear(); };
  const locked = write.locked || preparing, currentAssignment = !!access && access.state !== 'ended';
  const clockDate = Number.isFinite(Date.parse(clock.now)) ? new Date(clock.now) : undefined;
  const expiryLabel = `Access until · ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
  if (repair.recovery_only || repair.access_transferred) return null;
  if (mode === 'invite' && access) return <OperationsWorkInvitation href={href} schoolId={session.schoolId!} person={access.person} context={{ kind: 'facility_repair', source_id: repair.id, access_id: access.id }} sourceRevision={repair.revision} invitationId={access.invitation?.id} refreshSource={refreshInvitationSource} disabled={write.locked} onClose={() => setMode(null)} onNavigate={onNavigate} />;
  return <Section title={repair.external_view ? 'Your job access' : 'Technician access'}>
    {access ? <><Facts items={[{ label: 'Technician', value: access.person.label }, { label: 'Access', value: accessStates[access.state] }, { label: 'Until', value: domainDate(access.ends_at, undefined, locale) }]} /><DomainText>This repair only. Work acceptance, permission to enter a room and the campus check remain separate.</DomainText></> : null}
    {repair.external_view && (access?.can_activate || repair.allowed_actions.accept) ? <><DomainText>Accepting connects this exact shared access and records your responsibility. It does not report that work has started.</DomainText><ControlButton title="Accept job" kind="primary" busy={write.busy || preparing} disabled={locked || !!continuation} onPress={() => void acceptJob()} />{continuation ? <Notice message="This acceptance has separate access and responsibility receipts. An uncertain access result must be checked before responsibility can be accepted." /> : null}</> : null}
    {!repair.external_view && !mode ? <>{!currentAssignment && repair.can_invite_external ? <ControlButton title="Invite technician" disabled={locked} onPress={() => open('grant')} /> : null}{access?.can_manage && currentAssignment ? <ControlButton title={access.state === 'expired' ? 'End assignment' : 'End technician access'} kind="danger" disabled={locked} onPress={() => open('end')} /> : null}{access?.can_manage && (access.invitation || !access.person.has_app_access) && currentAssignment ? <ControlButton title={access.invitation ? 'Manage app invitation' : 'Send app invitation'} disabled={locked} onPress={() => open('invite')} /> : null}{currentAssignment && access?.can_manage ? <DomainText>End this assignment before inviting a different technician. Ending access does not delete their account or other work.</DomainText> : null}</> : null}
    {mode === 'grant' || mode === 'end' ? <><ScreenBack title="Back to repair" priority={10} onPress={clear} />
      {changed ? <><Notice tone="warning" message="The repair changed. Your entries are kept; review the current assignment and source before saving." /><ControlButton title="Review current repair with these entries" disabled={locked} onPress={() => void review()} /></> : null}
      {mode === 'grant' ? <>
        <DomainText>Access is for this repair only. Choose when it ends, up to one year from now.</DomainText>
        <ControlButton title={person?.label ?? 'Choose technician'} disabled={locked} onPress={() => setChoosing(true)} />
        <Field label="Instructions shared with this technician" value={instructions} placeholder="For example, check in at reception before visiting the repair location" onChangeText={setInstructions} maxLength={2000} multiline editable={!locked} />
        <TemporalField label={expiryLabel} rowLabel={expiryLabel} mode="datetime" value={until} onChange={setUntil} disabled={locked || !clockDate} minimumDate={clockDate} initialDate={clockDate} />
        {clock.error ? <><Notice tone="warning" message={clock.error} /><ControlButton title="Refresh campus time" onPress={() => void clock.read().catch(cause => setError(String(cause)))} /></> : null}
        {repair.photos.length ? <LabeledSwitch label="Explicitly share the current report photos" value={sharePhotos} disabled={locked} onChange={setSharePhotos} /> : null}
        {person?.hasAppAccess === false ? <DomainText>{session.environment.mode === 'simulation' ? 'This run rehearses source access only. Real app invitations and account changes remain in Live.' : 'Save the job access first, then send the separate app invitation. Recipient acceptance remains required.'}</DomainText> : null}
        <ControlButton title="Share job access" kind="primary" disabled={locked || changed || !person || !until || instructions.trim().length < 3} busy={preparing || write.busy} onPress={() => void save()} />
      </> : <><Field label="Reason for ending access" value={reason} onChangeText={setReason} multiline maxLength={2000} editable={!locked} /><ControlButton title="End technician access" kind="danger" disabled={locked || changed || reason.trim().length < 3} busy={preparing || write.busy} onPress={() => Alert.alert('End this technician assignment?', 'This ends access to this repair. Their account and other work remain separate.', [{ text: 'Keep access', style: 'cancel' }, { text: 'End access', style: 'destructive', onPress: () => void save() }])} /></>}
      <ControlButton title="Cancel technician change" disabled={write.busy || preparing} onPress={close} />
    </> : null}
    {choosing ? <TechnicianPicker {...{ root, repair, href, write }} onClose={() => setChoosing(false)} onSelected={value => { setPerson(value); setChoosing(false); }} /> : null}
    {error ? <Notice tone="warning" message={error} /> : null}
  </Section>;
}
function TechnicianPicker({ root, repair, href, write, onSelected, onClose }: { root: string; repair: RepairDetail; href: string; write: RecordedWrite; onSelected(person: FacilitiesChoice): void; onClose(): void }) {
  const [search, setSearch] = useState(''), [submitted, setSubmitted] = useState(''), [page, setPage] = useState(1), [adding, setAdding] = useState(false), [error, setError] = useState('');
  const capture = useOperationContext(`${root}/repairs/${repair.id}/technician`), query = useApi<unknown>(`${root}/options?${new URLSearchParams({ repair_id: repair.id, search: submitted, page: String(page) })}`);
  let people: ReturnType<typeof facilitiesPeople> = [], malformed = '';
  if (query.data && !query.error) { try { people = facilitiesPeople(query.data); } catch (cause) { malformed = cause instanceof Error ? cause.message : 'People could not be verified.'; } }
  const created = async (person: { id: string }) => { try { const assertCurrent = capture(), options = await apiFetch(`${root}/options?${new URLSearchParams({ repair_id: repair.id, person_id: person.id })}`); assertCurrent(); const selected = facilitiesPeople(options).find(value => value.id === person.id); if (!selected) throw new Error('Find the saved person in the current technician list before sharing.'); onSelected({ id: selected.id, label: selected.label, revision: selected.revision, hasAppAccess: selected.has_app_access }); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The saved person could not be checked.'); setAdding(false); } };
  if (adding) return <><ScreenBack title="Back to technicians" priority={30} onPress={() => setAdding(false)} /><NativePeopleCreate href={href} onCreated={person => void created(person)} onClose={() => setAdding(false)} /></>;
  return <Section title="Choose technician"><ScreenBack title="Back to access" priority={20} onPress={onClose} /><SearchField label="Find a person" placeholder="Person’s name" value={search} onChangeText={setSearch} disabled={write.locked} onSubmit={() => { setSubmitted(search.trim()); setPage(1); }} /><ControlButton title="Add or reuse a person" disabled={write.locked} onPress={() => setAdding(true)} />{query.isPending ? <Loading /> : query.error || malformed ? <Empty title="People unavailable" message={query.error?.message || malformed} onRetry={() => void query.refetch()} /> : <><ChoiceMenu label="Technician" value="" options={[{ value: '', label: 'Choose a campus person' }, ...people.map(person => ({ value: person.id, label: `${person.label} · ${person.has_app_access ? 'App connected' : 'Needs invitation'}` }))]} showLabel disabled={write.locked} onChange={id => { const person = people.find(value => value.id === id); if (person) onSelected({ id: person.id, label: person.label, revision: person.revision, hasAppAccess: person.has_app_access }); }} />{!people.length ? <Empty title="No matching people" /> : null}<DomainPages page={page} hasMore={!!(query.data as { pagination?: { people_has_more?: boolean } } | undefined)?.pagination?.people_has_more} disabled={write.locked} onChange={setPage} /></>}{error ? <Notice tone="warning" message={error} /> : null}<ControlButton title="Close choices" disabled={write.locked} onPress={onClose} /></Section>;
}
