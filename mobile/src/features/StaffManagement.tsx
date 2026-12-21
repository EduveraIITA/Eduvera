import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { coverOfferState, coverTimeLabel } from '../lib/staff-leave-presentation';
import { staffCodeLabel, workspaceDateLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { peopleEmploymentLabel } from '../lib/people-policy';
import { useEffect, useRef, useState } from 'react';
import { runFromScopedRead } from '../lib/scoped-read-policy';
import type { AdminStaffWorkspace, LeaveReviewRouting, LeaveReviewReadiness, CoveragePolicy, CoverageTask, LeavePolicy, OnboardingItem, StaffProfile } from '../../../packages/contracts/src/wire/features/staff-operations/api';
import * as Crypto from 'expo-crypto';
import { useApi } from '../lib/query';
import { useSession } from '../auth/SessionProvider';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { Button, Empty, Field, ListGroup, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts } from '../ui/DomainControls';
import { DomainPages, DomainText } from './DomainScreenSupport';
import { EventToggle } from './EventFields';
import { useStaffCommands, CommandStatus, useStaffAttention } from './StaffCommands';
import { StaffOnboardingScreen, staffOnboardingHref } from './StaffOnboardingScreen';
import { StaffCsvImportScreen, staffCsvHref } from './StaffCsvImportScreen';
import { StaffRoles } from './StaffRoles';
import { StaffLeaveAuthoritySetup } from './StaffLeaveAuthoritySetup';
type Commands = ReturnType<typeof useStaffCommands>;
type Props = { readPaused?: boolean; readError?: string; href: string; onNavigate(href: string): void; schoolId: string; data: AdminStaffWorkspace; refreshing: boolean; refresh(): Promise<unknown> };
const label = workspaceStatusLabel, name = (profile: Pick<StaffProfile, 'first_name' | 'last_name'>) => `${profile.first_name} ${profile.last_name}`.trim();
export function useStaffSourceCommands(base: string, refresh: () => Promise<unknown>, source: string, paused = false): Commands {
  const commands = useStaffCommands(base, refresh, source), latest = useRef({ paused, run: commands.run }); latest.current = { paused, run: commands.run };
  return { ...commands, blocked: commands.blocked || paused, run: input => runFromScopedRead(() => latest.current, input, false) };
}
export function StaffReadNotice({ error, retry }: { error?: string; retry(): Promise<unknown> }) { return error ? <><Notice tone="warning" message="The latest work source could not refresh. Your edits are kept; saving is paused until this source is confirmed." /><ControlButton title="Retry current work source" onPress={() => void retry()} /></> : null; }
export function StaffAdminWorkspace({ href, onNavigate, schoolId, data, refreshing, refresh, readPaused, readError }: Props) {
  const params = new URLSearchParams(href.split('?')[1] ?? ''), coverage = href.split('?')[0].endsWith('/coverage'), section = coverage ? 'coverage' : params.get('section') === 'leave' ? 'policies' : params.get('section') ?? 'directory', base = `/api/v1/schools/${encodeURIComponent(schoolId)}/staff`, commands = useStaffSourceCommands(base, refresh, href, readPaused);
  const focusedCover = data.coverage_tasks.find(item => item.id === params.get('coverage')), exactCover = !!focusedCover && ['accepted', 'declined'].includes(focusedCover.status) && String(focusedCover.revision) === params.get('coverage_revision');
  useStaffAttention(href, exactCover);
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [editingPolicy, setEditingPolicy] = useState<string | null>(null);
  const profileId = /^\/more\/setup\/responsibilities\/([0-9a-f-]{36})\/?$/i.exec(href.split('?')[0])?.[1], profile = data.profiles.find(item => item.id === profileId), shown = data.profiles.filter(item => `${name(item)} ${item.staff_code} ${item.designation}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())), current = Math.min(page, Math.max(1, Math.ceil(shown.length / 15)));
  if (!profileId && section === 'import') {
    return <StaffCsvImportScreen href={href} schoolId={schoolId} readPaused={readPaused} occupiedCodes={data.profiles.map(item => item.staff_code)} onNavigate={onNavigate} />;
  }
  if (!profileId && section === 'onboarding') {
    return <StaffOnboardingScreen href={href} schoolId={schoolId} readPaused={readPaused} onNavigate={onNavigate} />;
  }
  return <Page title={coverage ? 'Leave coverage' : profile ? name(profile) : section === 'policies' ? 'Leave settings' : section === 'roles' ? 'Roles and permissions' : 'People and responsibilities'} refreshing={refreshing} onRefresh={() => { void refresh(); }}>
    <ScreenBack preferFallback title={profile ? 'Back to staff directory' : coverage ? 'Back to responsibilities' : 'Back to institution setup'} disabled={commands.busy} fallbackHref={profile ? '/more/setup/responsibilities' : coverage ? '/areas/responsibilities' : '/more/setup/institution'} /><CommandStatus commands={commands} /><StaffReadNotice error={readError} retry={refresh} />{params.get('attention_notification_id') && params.get('coverage') && !exactCover ? <Notice tone="warning" message="This cover attention item no longer matches its exact current response and revision. It was not marked as opened." /> : null}
    {data.leave_review_readiness && !profileId && section === 'policies' ? <StaffLeaveRouting readiness={data.leave_review_readiness} base={base} commands={commands} allowAuthoritySetup /> : null}
    <ChoiceMenu label="Staff management" value={section} options={[{ value: 'directory', label: 'Staff directory' }, { value: 'roles', label: 'Roles and permissions' }, { value: 'policies', label: 'Leave settings' }, { value: 'coverage', label: 'Leave coverage' }]} disabled={commands.busy} onChange={value => onNavigate(value === 'coverage' ? '/areas/responsibilities/coverage' : `/more/setup/responsibilities?section=${value}`)} />
    {profileId && !profile ? <Empty title="This staff profile is unavailable in the current campus" /> : profile ? <StaffProfileDetail profile={profile} data={data} base={base} commands={commands} onNavigate={onNavigate} balancesCurrent={!refreshing && !readPaused && !readError} /> : section === 'coverage' ? <StaffCoverageBoard data={data} base={base} commands={commands} focusId={params.get('coverage')} onNavigate={onNavigate} /> : section === 'roles' ? <StaffRoles data={data} base={base} commands={commands} onNavigate={onNavigate} /> : section === 'policies' ? <>
      <Section title="Leave policies"><ControlButton title="Add leave policy" disabled={commands.blocked || editingPolicy !== null} onPress={() => setEditingPolicy('new')} /><ListGroup inset>{data.policies.map((policy, index) => <Row key={policy.id} variant="plain" separator={index > 0} title={policy.name} detail={`${policy.code} · ${policy.annual_allowance} days · ${policy.academic_year}`} status={policy.is_active ? policy.is_statutory ? 'Active · statutory' : 'Active' : 'Inactive'} onPress={() => { if (!commands.blocked && editingPolicy === null) setEditingPolicy(policy.id); }} />)}</ListGroup>{editingPolicy !== null ? <StaffPolicyForm key={editingPolicy} source={data.policies.find(item => item.id === editingPolicy)} year={data.academic_year} years={data.leave_policy_years ?? (data.academic_year ? [data.academic_year] : [])} base={base} commands={commands} onClose={() => setEditingPolicy(null)} /> : null}</Section>
      {data.coverage_policy ? <StaffCoveragePolicy source={data.coverage_policy} data={data} base={base} commands={commands} /> : null}
    </> : <Section title="Staff directory"><SearchField label="Find a staff member" placeholder="Name, code or role" value={search} onChangeText={value => { setSearch(value); setPage(1); }} /><ListGroup inset>{shown.slice((current - 1) * 15, current * 15).map((person, index) => <Row key={person.id} variant="plain" separator={index > 0} title={name(person)} detail={`${staffCodeLabel(person.staff_code)} · ${person.designation}${person.department ? ` · ${person.department}` : ''}`} status={label(person.status)} statusTone={person.status === 'active' ? 'positive' : 'muted'} attentionHref={`/more/setup/responsibilities/${encodeURIComponent(person.id)}`} onPress={() => onNavigate(`/more/setup/responsibilities/${encodeURIComponent(person.id)}`)} />)}</ListGroup>{!shown.length ? <Empty title="No matching staff profiles" /> : null}{shown.length > 15 ? <DomainPages page={current} hasMore={current * 15 < shown.length} onChange={setPage} /> : null}<ControlButton title="Add or attach a campus person" onPress={() => onNavigate(staffOnboardingHref)} /><ControlButton title="Import staff from CSV" onPress={() => onNavigate(staffCsvHref)} /><ControlButton title="Review staff invitations" onPress={() => onNavigate(`/more/setup/people/invitations?from=staff&role=staff&school=${encodeURIComponent(schoolId)}`)} /></Section>}
  </Page>;
}
function StaffProfileDetail({ profile, data, base, commands, onNavigate, balancesCurrent }: { profile: StaffProfile; data: AdminStaffWorkspace; base: string; commands: Commands; onNavigate(href: string): void; balancesCurrent: boolean }) {
  const [checksDirty, setChecksDirty] = useState(false), [activating, setActivating] = useState(false);
  useEffect(() => { if (profile.status !== 'onboarding') setActivating(false); }, [profile.status]);
  const employmentChecks = data.onboarding_items.filter(item => item.staff_profile_id === profile.id);
  const balances = data.balances.filter(item => item.staff_profile_id === profile.id);
  const roles = <StaffRoles profile={profile} data={data} base={base} commands={commands}
    employmentChecks={employmentChecks} checksDirty={checksDirty} onActivationChange={setActivating} />;
  return <>
    <Section title="Work profile">
      <Facts items={[
        { label: 'Staff code', value: staffCodeLabel(profile.staff_code) },
        { label: 'Designation', value: profile.designation },
        { label: 'Department', value: profile.department || 'Not recorded' },
        { label: 'Employment', value: peopleEmploymentLabel(profile.employment_type) },
        { label: 'Status', value: label(profile.status) },
      ]} />
      {profile.email || profile.phone ? <Row title="Contact" detail={[profile.email, profile.phone].filter(Boolean).join(' · ')} /> : null}
    </Section>
    {profile.status === 'onboarding' ? roles : null}
    <Section title="Employment setup checks">
      <Notice message="Record only checks actually completed against campus sources. Clearing a required item can change work eligibility and future coverage." />
      <OnboardingChecks key={profile.id} items={employmentChecks} profile={profile} base={base}
        commands={{ ...commands, blocked: commands.blocked || activating }} onDirtyChange={setChecksDirty} />
    </Section>
    {balances.length || balancesCurrent ? <Section title="Leave balances">
      {balances.length ? <ListGroup>{balances.map(balance =>
        <Row key={balance.policy_id} title={balance.name} detail={`${balance.academic_year ? `${balance.academic_year}\n` : ''}${Number(balance.annual_allowance) + Number(balance.adjustments) - Number(balance.used)} days before pending requests\n${balance.used} used · ${balance.pending} pending · ${balance.adjustments} adjustments`} />)}</ListGroup>
        : <Empty title="No active leave balances" />}
    </Section> : null}
    <BalanceAdjustment profile={profile} data={data} base={base} commands={commands} />
    {profile.status !== 'onboarding' ? roles : null}
    <ControlButton title="Open person profile" onPress={() => onNavigate(`/more/setup/responsibilities/${profile.id}?context=work`)} />
  </>;
}

function OnboardingChecks({ items, profile, base, commands, onDirtyChange }: { items: OnboardingItem[]; profile: StaffProfile; base: string; commands: Commands; onDirtyChange(dirty: boolean): void }) {
  const [basis,setBasis]=useState(profile.revision);
  const [edits, setEdits] = useState<Record<string, { completed: boolean; note: string }>>({});
  const updates = items.flatMap(item => {
    const change = edits[item.id];
    return change && (change.completed !== !!item.completed_at || change.note.trim() !== item.note)
      ? [{ item_id: item.id, completed: change.completed, note: change.note.trim() }] : [];
  });
  const stale=profile.revision!==basis&&updates.length>0;
  useEffect(() => { onDirtyChange(!!updates.length); return () => onDirtyChange(false); }, [updates.length, onDirtyChange]);
  useEffect(()=>{if(!updates.length)setBasis(profile.revision);},[updates.length,profile.revision]);
  useScreenExitGuard({ dirty: !commands.pending && !!updates.length, blocked: commands.busy,
    title: 'Leave employment checks?', message: 'Unsaved employment check changes will be lost.' });
  const save = () => Alert.alert('Save these employment checks?', `${name(profile)}\n${updates.map(change =>
    `${items.find(item => item.id === change.item_id)?.label} · ${change.completed ? 'Complete' : 'Incomplete'}`).join('\n')}`, [
    { text: 'Keep reviewing', style: 'cancel' },
    { text: 'Save checks', onPress: () => { void commands.run({
      operation: 'onboarding', method: 'PATCH', path: `${base}/profiles/${encodeURIComponent(profile.id)}/onboarding/`,
      label: 'Employment setup checks', body: { items: updates, expected_revision: basis },
    }).then(saved => { if (saved) setEdits({}); }); } },
  ]);
  return <>{stale?<><Notice tone="warning" message="The work profile changed elsewhere. Your edits are kept. Review the current checks before saving."/>
    <ControlButton title="Review current checks with these edits" disabled={commands.blocked} onPress={()=>setBasis(profile.revision)}/></>:null}
  {items.map(item => {
    const current = edits[item.id] ?? { completed: !!item.completed_at, note: item.note };
    const update = (patch: Partial<typeof current>) => setEdits(previous => ({ ...previous, [item.id]: { ...current, ...patch } }));
    return <Disclosure key={item.id} defaultOpen={!item.completed_at} title={`${current.completed ? 'Completed' : 'Pending'} · ${item.label}${item.required ? ' · Required' : ''}`}>
      <EventToggle label={`Complete ${item.label}`} value={current.completed} disabled={commands.blocked} onChange={completed => update({ completed })} />
      <Field label={`Verification note · ${item.label}`} value={current.note} placeholder="e.g. Verified the current record with the office" maxLength={500} multiline editable={!commands.blocked} onChangeText={note => update({ note })} />
    </Disclosure>;
  })}{items.length ? <Button title="Review employment checks" disabled={commands.blocked || stale || !updates.length} onPress={save} /> : <Empty title="No employment checks are required" />}</>;
}
function BalanceAdjustment({ profile, data, base, commands }: { profile: StaffProfile; data: AdminStaffWorkspace; base: string; commands: Commands }) {
  const [policyId, setPolicyId] = useState(''), [days, setDays] = useState(''), [reason, setReason] = useState(''), amount = Number(days), valid = /^-?\d+(?:\.\d{1,2})?$/.test(days) && amount !== 0 && Math.abs(amount) <= 366, balance = data.balances.find(item => item.staff_profile_id === profile.id && item.policy_id === policyId);
  useScreenExitGuard({ dirty: !commands.pending && (!!days || !!reason), blocked: commands.busy, title: 'Leave balance adjustment?', message: 'Unsaved adjustment details will be lost.' });
  return <Disclosure title="Adjust leave balance"><ChoiceMenu label="Leave policy" value={policyId} options={data.policies.filter(policy => policy.is_active).map(policy => ({ value: policy.id, label: `${policy.name} · ${policy.academic_year}` }))} disabled={commands.blocked} onChange={setPolicyId} /><Field label="Days to add or subtract" value={days} maxLength={8} editable={!commands.blocked} keyboardType="numbers-and-punctuation" onChangeText={setDays} /><Field label="Approved opening balance or correction reason" value={reason} maxLength={500} multiline editable={!commands.blocked} onChangeText={setReason} />{balance && valid ? <Notice message={`Available before pending requests: ${Number(balance.annual_allowance) + Number(balance.adjustments) - Number(balance.used)} → ${Number(balance.annual_allowance) + Number(balance.adjustments) - Number(balance.used) + amount} days.`} /> : null}<Button title="Review balance adjustment" disabled={commands.blocked || !policyId || !valid || reason.trim().length < 8} onPress={() => Alert.alert('Record this leave balance adjustment?', `${name(profile)} · ${data.policies.find(item => item.id === policyId)?.name} · ${data.policies.find(item => item.id === policyId)?.academic_year}\n${amount > 0 ? '+' : ''}${amount} days\n${reason.trim()}`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Record adjustment', onPress: () => { void commands.run({ operation: 'balance', path: `${base}/balance-adjustments/`, label: 'Leave balance adjustment', body: { staff_profile_id: profile.id, policy_id: policyId, days: amount, reason: reason.trim() } }).then(saved => { if (saved) { setDays(''); setReason(''); } }); } }])} /></Disclosure>;
}
function StaffPolicyForm({ source, year, years, base, commands, onClose }: { source?: LeavePolicy; year: string; years: string[]; base: string; commands: Commands; onClose(): void }) {
  const [policyYear, setPolicyYear] = useState(source?.academic_year ?? year);
  const [basis] = useState(source);
  const [code, setCode] = useState(source?.code ?? ''), [nameValue, setName] = useState(source?.name ?? '');
  const [allowance, setAllowance] = useState(source?.annual_allowance ?? ''), [carry, setCarry] = useState(source?.carry_forward_limit ?? '0');
  const [documentDays, setDocumentDays] = useState(source?.requires_document_after_days ?? '');
  const [paid, setPaid] = useState(source?.is_paid ?? true), [statutory, setStatutory] = useState(source?.is_statutory ?? false), [enabled, setEnabled] = useState(source?.is_active ?? true);
  const stale = basis && source?.revision !== basis.revision, locked = commands.blocked || stale;
  const dayValues = [allowance, carry, ...(documentDays ? [documentDays] : [])];
  const valid = policyYear.trim().length >= 4 && policyYear.trim().length <= 20 && code.trim().length >= 2 && nameValue.trim().length >= 2 &&
    dayValues.every(value => /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) <= 366) &&
    (!documentDays || Number(documentDays) > 0);
  const showValidation = !valid && !locked && !!(code.trim() && nameValue.trim() && allowance);
  useScreenExitGuard({ dirty: !commands.pending, blocked: commands.busy, title: 'Leave policy changes?', message: 'Unsaved policy details will be lost.' });

  function review() {
    if (!valid || locked) return;
    Alert.alert(source ? 'Save this leave policy revision?' : 'Create this leave policy?',
      `${nameValue.trim()} · ${policyYear.trim()}\nAllowance ${allowance} · Carry forward ${carry}\n${paid ? 'Paid' : 'Unpaid'} · ${statutory ? 'Statutory' : 'Campus policy'} · ${enabled ? 'Active' : 'Inactive'}`, [
        { text: 'Keep reviewing', style: 'cancel' },
        { text: 'Save policy', onPress: () => {
          void commands.run({ operation: 'policy', method: source ? 'PATCH' : 'POST', path: `${base}/leave-policies/${source ? `${source.id}/` : ''}`, label: 'Leave policy',
            body: { academic_year: policyYear.trim(), code: code.trim().toUpperCase(), name: nameValue.trim(), annual_allowance: Number(allowance), carry_forward_limit: Number(carry), requires_document_after_days: documentDays ? Number(documentDays) : null, is_paid: paid, is_statutory: statutory, is_active: enabled, ...(basis ? { expected_revision: basis.revision } : {}) },
          }).then(saved => { if (saved) onClose(); });
        } },
      ]);
  }

  return <Section title={source ? 'Edit leave policy' : 'New leave policy'}>
    {stale ? <Notice tone="warning" message="This policy changed. Close this form and review the current source." /> : null}
    {source ? <Facts items={[{ label: 'Policy year', value: policyYear }]} /> : years.length > 0 ? <ChoiceMenu label="Policy year" showLabel value={policyYear} options={[{ value: '', label: 'Choose a year' }, ...years.map(value => ({ value, label: value }))]} disabled={locked} onChange={setPolicyYear} /> : <Field label="Policy year" value={policyYear} placeholder="e.g. 2027 or 2026-27" maxLength={20} editable={!locked} onChangeText={setPolicyYear} />}
    <Field label="Policy code" value={code} placeholder="e.g. ANNUAL" maxLength={24} editable={!locked && !source} autoCapitalize="characters" onChangeText={setCode} />
    <Field label="Policy name" value={nameValue} placeholder="e.g. Annual leave" maxLength={100} editable={!locked} onChangeText={setName} />
    <Field label="Annual allowance (days)" value={allowance} placeholder="e.g. 12" keyboardType="decimal-pad" editable={!locked} onChangeText={setAllowance} />
    <Field label="Carry-forward limit (days)" value={carry} placeholder="e.g. 0" keyboardType="decimal-pad" editable={!locked} onChangeText={setCarry} />
    <Field label="Document required after days (optional)" value={documentDays} placeholder="e.g. 3" keyboardType="decimal-pad" editable={!locked} onChangeText={setDocumentDays} />
    <EventToggle label="Paid leave" value={paid} disabled={locked} onChange={setPaid} />
    <EventToggle label="Statutory policy" value={statutory} disabled={locked} onChange={setStatutory} />
    <EventToggle label="Policy is active" value={enabled} disabled={locked} onChange={setEnabled} />
    {showValidation ? <Notice variant="plain" message="Use a code and name of at least 2 characters, allowances from 0 to 366, and a positive document threshold when required." /> : null}
    <Button title="Review leave policy" disabled={locked || !valid} onPress={review} />
    <ControlButton title="Close policy form" disabled={commands.busy} onPress={() => Alert.alert('Close this policy form?', 'Unsaved policy entries will be cleared.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Close form', onPress: onClose }])} />
  </Section>;
}
export function StaffCoverageBoard({ data, base, commands, focusId, onNavigate }: { data: AdminStaffWorkspace; base: string; commands: Commands; focusId?: string | null; onNavigate(href: string): void }) {
  const [history, setHistory] = useState(false), [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const focused = focusId ? data.coverage_tasks.find(task => task.id === focusId) : undefined;
  if (focusId) return <Section title="Cover decision">{focused ? <CoverageOffer key={focused.id} task={focused} data={data} base={base} commands={commands} /> : <Empty title="This cover item is unavailable in the current campus" />}<Button title="All cover work" kind="secondary" onPress={() => onNavigate('/areas/responsibilities/coverage')} /></Section>;
  const tasks = data.coverage_tasks.filter(task => (history ? !['open', 'offered', 'declined'].includes(task.status) : ['open', 'offered', 'declined'].includes(task.status)) && `${task.title} ${task.class_name} ${task.absent_first_name} ${task.absent_last_name}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())), current = Math.min(page, Math.max(1, Math.ceil(tasks.length / 10)));
  return <Section title="Cover work"><Notice message={`${data.coverage_tasks.filter(task => coverOfferState(task).canOffer).length} need cover · ${data.coverage_tasks.filter(task => coverOfferState(task).canRespond).length} awaiting a colleague’s reply. A cover offer does not establish acceptance or physical presence.`} /><ChoiceMenu label="Coverage view" value={history ? 'history' : 'current'} options={[{ value: 'current', label: 'Current cover work' }, { value: 'history', label: 'Resolved history' }]} onChange={value => { setHistory(value === 'history'); setPage(1); }} /><SearchField label="Find a cover activity" placeholder="Class, activity or colleague" value={search} onChangeText={value => { setSearch(value); setPage(1); }} />{tasks.slice((current - 1) * 10, current * 10).map(task => <CoverageOffer key={task.id} task={task} data={data} base={base} commands={commands} />)}{!tasks.length ? <Empty title="No cover work in this view" /> : null}{tasks.length > 10 ? <DomainPages page={current} hasMore={current * 10 < tasks.length} onChange={setPage} /> : null}</Section>;
}
function CoverageOffer({ task, data, base, commands }: { task: CoverageTask; data: AdminStaffWorkspace; base: string; commands: Commands }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const [basis, setBasis] = useState(task.revision), [selection, setSelection] = useState(''), [note, setNote] = useState(''), candidates = data.profiles.filter(profile => profile.status === 'active' && profile.user_id && profile.id !== task.absent_staff_profile_id), stale = basis !== task.revision;
  const offer = coverOfferState(task);
  useScreenExitGuard({ dirty: !commands.pending && (!!selection || !!note), blocked: commands.busy, title: 'Leave cover offer?', message: 'The unsent colleague selection and handover note will be lost.' });
  return <Disclosure title={`${task.title || task.subject_name || 'Cover activity'} · ${workspaceDateLabel(task.duty_date, { locale })} · ${offer.overdue ? 'Response overdue' : offer.expired ? 'Offer expired' : offer.withdrawn ? 'Offer withdrawn' : label(task.status)}`} defaultOpen={offer.canOffer}><Row title={`${task.absent_first_name} ${task.absent_last_name} is away`} detail={[task.class_name, coverTimeLabel(task), task.location, task.handover_note].filter(Boolean).join('\n')} />{task.replacement_staff_profile_id ? <Notice message={`${task.status === 'offered' ? 'Offered to' : offer.expired || offer.withdrawn ? 'Previous offer' : 'Replacement'} ${task.replacement_first_name ?? ''} ${task.replacement_last_name ?? ''}${task.response_note ? ` · ${task.response_note}` : ''}`} /> : null}{offer.withdrawn ? <Notice tone="warning" message="The previous configured offer was withdrawn. Review a new cover arrangement." /> : offer.expired || offer.overdue ? <Notice tone="warning" message="The previous response window closed. Review a new cover arrangement." /> : offer.deadline ? <Notice message={`Response due ${offer.deadline}`} /> : null}{task.fallback_label ? <Notice tone="warning" message={`Recorded fallback: ${task.fallback_label}. ${task.fallback_supervisor_first_name ?? ''} ${task.fallback_supervisor_last_name ?? ''}`} /> : null}{stale ? <><Notice tone="warning" message="This cover item changed. Review its current reply before another offer." /><ControlButton title="Use current cover item revision" disabled={commands.blocked} onPress={() => setBasis(task.revision)} /></> : null}{offer.canOffer ? <><ChoiceMenu label="Colleague to offer cover" value={selection} options={candidates.map(profile => ({ value: profile.id, label: `${name(profile)} · ${profile.designation}` }))} disabled={commands.blocked || stale} onChange={setSelection} /><Field label="Cover offer note" placeholder="e.g. Lesson notes are ready" value={note} maxLength={500} multiline editable={!commands.blocked && !stale} onChangeText={setNote} /><Button title="Review cover offer" disabled={commands.blocked || stale || !candidates.some(profile => profile.id === selection)} onPress={() => Alert.alert('Offer this cover activity?', `${task.title} · ${[workspaceDateLabel(task.duty_date, { locale }), coverTimeLabel(task)].filter(Boolean).join(' · ')}\n${name(candidates.find(profile => profile.id === selection)!)}\n${note.trim()}\nThe colleague must accept before this is confirmed cover.`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Offer cover', onPress: () => { void commands.run({ operation: 'coverageOffer', path: `${base}/coverage-tasks/${encodeURIComponent(task.id)}/assign/`, label: 'Cover offer', body: { replacement_staff_profile_id: selection, note: note.trim(), expected_revision: basis } }).then(saved => { if (saved) { setSelection(''); setNote(''); } }); } }])} /></> : null}</Disclosure>;
}
export function StaffCoveragePolicy({ source, data, base, commands }: { source: CoveragePolicy; data: AdminStaffWorkspace; base: string; commands: Commands }) {
  const [basis, setBasis] = useState(source), [enabled, setEnabled] = useState(source.enabled), [deadline, setDeadline] = useState(String(source.deadline_minutes_before)), [fallback, setFallback] = useState(source.fallback_kind), [fallbackLabel, setLabel] = useState(source.fallback_label), [supervisor, setSupervisor] = useState(source.supervisor_staff_profile_id ?? ''), stale = source.revision !== basis.revision, eligible = data.profiles.filter(profile => profile.status === 'active' && profile.user_id), locked = commands.blocked || stale;
  useScreenExitGuard({ dirty: !commands.pending && JSON.stringify([enabled, deadline, fallback, fallbackLabel, supervisor]) !== JSON.stringify([basis.enabled, String(basis.deadline_minutes_before), basis.fallback_kind, basis.fallback_label, basis.supervisor_staff_profile_id ?? '']), blocked: commands.busy, title: 'Leave cover fallback rules?', message: 'Unsaved fallback rule changes will be lost.' });
  return <Disclosure title="Cover fallback policy"><Notice message="This campus policy handles unresolved cover at its configured deadline. It does not create staff acceptance or evidence of physical supervision." />{stale ? <><Notice tone="warning" message="The fallback policy changed. Review its current source before saving." /><ControlButton title="Discard edits and load current fallback policy" disabled={commands.blocked} onPress={() => Alert.alert('Load current fallback policy?', 'Unsaved fallback changes will be cleared.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Load current', onPress: () => { setBasis(source); setEnabled(source.enabled); setDeadline(String(source.deadline_minutes_before)); setFallback(source.fallback_kind); setLabel(source.fallback_label); setSupervisor(source.supervisor_staff_profile_id ?? ''); } }])} /></> : null}<EventToggle label="Enable cover fallback policy" value={enabled} disabled={locked} onChange={setEnabled} /><Field label="Deadline before activity (minutes)" value={deadline} maxLength={4} keyboardType="number-pad" editable={!locked} onChangeText={setDeadline} /><ChoiceMenu label="Fallback arrangement" value={fallback} options={['independent_study', 'physical_activity', 'library_period', 'merge_class', 'cancelled_period'].map(value => ({ value, label: label(value) }))} disabled={locked} onChange={value => setFallback(value as CoveragePolicy['fallback_kind'])} /><Field label="Campus wording for fallback" value={fallbackLabel} maxLength={120} editable={!locked} onChangeText={setLabel} /><ChoiceMenu label="Fallback supervisor (optional)" value={supervisor} options={[{ value: '', label: 'No assigned supervisor' }, ...eligible.map(profile => ({ value: profile.id, label: name(profile) }))]} disabled={locked} onChange={setSupervisor} /><Button title="Review fallback policy" disabled={locked || !/^\d+$/.test(deadline) || Number(deadline) > 1440 || fallbackLabel.trim().length < 3 || !!supervisor && !eligible.some(profile => profile.id === supervisor)} onPress={() => Alert.alert('Save this cover fallback policy?', `${enabled ? 'Enabled' : 'Disabled'} · ${deadline} minutes before activity\n${fallbackLabel.trim()}\n${supervisor ? name(eligible.find(profile => profile.id === supervisor)!) : 'No assigned supervisor'}`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Save fallback policy', onPress: () => { void commands.run({ operation: 'coveragePolicy', method: 'PATCH', path: `${base}/coverage-policy/`, label: 'Coverage fallback policy', body: { enabled, deadline_minutes_before: Number(deadline), fallback_kind: fallback, fallback_label: fallbackLabel.trim(), supervisor_staff_profile_id: supervisor || null, expected_revision: basis.revision } }); } }])} /></Disclosure>;
}

export function StaffLeaveRouting({ readiness, base, commands, allowAuthoritySetup = false }: { readiness: LeaveReviewReadiness; base: string; commands: Commands; allowAuthoritySetup?: boolean }) {
  const [open, setOpen] = useState(false), query = useApi<LeaveReviewRouting>(open && readiness.can_configure ? `${base}/leave-review-routing/` : null);
  if (readiness.state === 'ready') return null;
  return <Section title="Leave review setup"><Notice tone="warning" message={readiness.reason === 'No confirmed decision route is effective for staff leave.' ? 'Choose who reviews staff leave requests before staff can apply.' : readiness.reason ?? 'Confirm the reviewer before staff can apply.'} />{readiness.can_configure ? <><ControlButton title="Review current leave-review arrangement" disabled={commands.blocked} onPress={() => setOpen(true)} />{open ? query.isPending ? <Notice message="Checking the current reviewer and authority source…" /> : query.isError || !query.data ? <Empty title="Leave-review setup could not load" message={query.error?.message} onRetry={() => { void query.refetch(); }} /> : query.data.can_configure && query.data.expected && query.data.reviewer ? <><Row title={query.data.reviewer.name} detail="Existing leave-decision authority holder. This confirmation enables request delivery; it does not create authority or automatic decisions." /><Button title="Review enabling review requests" disabled={commands.blocked} onPress={() => Alert.alert('Enable these leave review requests?', `${query.data!.reviewer!.name} will receive staff leave review requests under the current verified authority arrangement.`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Confirm review delivery', onPress: () => { void commands.run({ operation: 'routing', path: `${base}/leave-review-routing/`, label: 'Leave-review delivery confirmation', body: { command_id: Crypto.randomUUID(), expected: query.data!.expected, confirmed: true } }).then(saved => { if (saved) setOpen(false); }); } }])} /></> : <Notice message={query.data.reason ?? 'The current review arrangement cannot be configured by this account.'} /> : null}</> : null}{allowAuthoritySetup && readiness.state === 'unavailable' ? <StaffLeaveAuthoritySetup base={base} commands={commands} /> : null}</Section>;
}
