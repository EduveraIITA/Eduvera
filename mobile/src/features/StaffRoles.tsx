import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { workspaceDateLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { useState } from 'react';
import { View } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { AdminStaffWorkspace, OnboardingItem, StaffProfile } from '../../../packages/contracts/src/wire/features/staff-operations/api';
import type { AccessRole, RoleAssignment, RoleContext } from '../../../packages/contracts/src/wire/features/staff-operations/access-api';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { Button, Empty, Field, ListGroup, Notice, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure } from '../ui/DomainControls';
import { EventDateField, EventToggle } from './EventFields';
import { DomainPages, DomainText } from './DomainScreenSupport';
import { feesDay } from './FeesCommandPolicy';
import type { useStaffCommands } from './StaffCommands';
type Commands = ReturnType<typeof useStaffCommands>;
function assignmentDates({ starts_on, ends_on }: Pick<RoleAssignment, 'starts_on' | 'ends_on'>, locale?: string | null) {
  return `${workspaceDateLabel(starts_on, { locale })} to ${ends_on ? workspaceDateLabel(ends_on, { locale }) : 'no fixed end'}`;
}

export function StaffRoles({ profile, data, base, commands, employmentChecks, checksDirty, onActivationChange, onNavigate }: {
  profile?: StaffProfile;
  data: AdminStaffWorkspace;
  base: string;
  commands: Commands;
  employmentChecks?: readonly OnboardingItem[];
  checksDirty?: boolean;
  onActivationChange?(active: boolean): void;
  onNavigate?(href: string): void;
}) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const [editor, setEditor] = useState<{ role?: AccessRole; copy?: AccessRole } | null>(null), [search, setSearch] = useState(''), [page, setPage] = useState(1), [assigning, setAssigning] = useState(false), [managing, setManaging] = useState<string | null>(null), roles = data.access_roles ?? [], shown = roles.filter(role => `${role.name} ${role.description}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())), current = Math.min(page, Math.max(1, Math.ceil(shown.length / 12))), assignments = (data.role_assignments ?? []).filter(item => item.staff_profile_id === profile?.id), assignment = assignments.find(item => `${item.source_kind}:${item.source_id}` === managing);
  const required = employmentChecks?.filter(item => item.required && !item.completed_at) ?? [];
  const canActivate = profile?.status === 'onboarding' && required.length > 0 &&
    (!required.some(item => item.item_key === 'account_access') || !!profile.user_id);
  const [activation, setActivation] = useState<{ revision: number; checks: readonly OnboardingItem[] } | null>(null);
  const closeAssignment = () => { setAssigning(false); setActivation(null); onActivationChange?.(false); };
  return <Section title={profile ? 'Roles and assignments' : 'Roles and allowed actions'}>{profile ? <>
    <ControlButton title={canActivate ? 'Activate and assign role' : 'Assign role'} disabled={commands.blocked || assigning || !!managing ||
      (profile.status !== 'active' && (!canActivate || checksDirty))} onPress={() => {
      if (canActivate) { setActivation({ revision: profile.revision, checks: required }); onActivationChange?.(true); }
      setAssigning(true);
    }} />
    {assigning ? <AssignRole key={profile.id} profile={profile} data={data} base={base} commands={commands} activation={activation} onClose={closeAssignment} /> : null}
    {!profile.user_id ? <Notice message="Assignments can be planned now. App access requires an accepted invitation." /> : null}
    <ListGroup>{assignments.map(item => <Row key={`${item.source_kind}:${item.source_id}`} title={item.role_name} detail={`${item.scope_label}${item.subject_name ? ` · ${item.subject_name}` : ''}\n${assignmentDates(item, locale)}`} status={workspaceStatusLabel(item.display_status)} onPress={() => { if (!commands.blocked && !assigning) setManaging(`${item.source_kind}:${item.source_id}`); }} />)}</ListGroup>{!assignments.length ? <Empty title="No access assignments returned" /> : null}
    {assignment ? <ManageRoleAssignment key={managing!} assignment={assignment} data={data} base={base} commands={commands} onClose={() => setManaging(null)} /> : null}
    <Notice message="Assign staff when planning an event, assessment or journey. Those assignments also appear here." />
  </> : editor && data.role_options
    ? <RoleEditor key={editor.role?.id ?? editor.copy?.id ?? 'new'} data={data} base={base} commands={commands}
      role={editor.role} copy={editor.copy} onClose={() => setEditor(null)} />
    : <>
      <ControlButton title="Create role" disabled={commands.blocked || !data.role_options} onPress={() => setEditor({})} />
      <SearchField label="Find a role" placeholder="Role name or description" value={search} onChangeText={value => { setSearch(value); setPage(1); }} />
      <ListGroup>{shown.slice((current - 1) * 12, current * 12).map(role => <Row key={role.id} title={role.name}
        detail={`${data.role_options?.contexts.find(context => context.code === role.context_kind)?.label ?? role.context_kind} · ${role.permissions.length} allowed ${role.permissions.length === 1 ? 'action' : 'actions'} · ${role.assignment_count} ${role.assignment_count === 1 ? 'assignment' : 'assignments'}\n${role.description}`}
        status={role.source_kind === 'system' ? 'Built in' : 'Campus role'} onPress={() => {
          if (!commands.blocked) setEditor(role.source_kind === 'system' ? { copy: role } : { role });
        }} />)}</ListGroup>
      {shown.length > 12 ? <DomainPages page={current} hasMore={current * 12 < shown.length} onChange={setPage} /> : null}
      {onNavigate ? <CareTeamRoleLink onNavigate={onNavigate} /> : null}
    </>}</Section>;
}
function CareTeamRoleLink({ onNavigate }: { onNavigate(href: string): void }) {
  const { user, schoolId, environment } = useSession();
  const query = useApi<unknown>(schoolId && user ? '/api/v1/workspace' : null);
  try {
    if (!query.data || query.isError || !user || !schoolId) return null;
    const manifest = normalizeWorkspaceManifest(query.data);
    assertWorkspaceManifestContext(manifest, { actorUserId: user.id, institutionId: schoolId, environment });
    const concerns = manifest.areas.find(area => area.key === 'care')?.surfaces.find(surface => surface.key === 'concerns');
    if (!concerns?.capabilities.includes('restricted_care.team.manage')) return null;
  } catch { return null; }
  return <Row title="Counsellor appointments" detail="Set up intake responsibilities and review protected case access in Student care."
    attentionHref={'/areas/care/concerns?section=team'} onPress={() => onNavigate('/areas/care/concerns?section=team')} />;
}
function RoleEditor({ data, base, commands, role, copy, onClose }: { data: AdminStaffWorkspace; base: string; commands: Commands; role?: AccessRole; copy?: AccessRole; onClose(): void }) {
  const options = data.role_options!, presets = options.operational_presets ?? [], [basis] = useState(role);
  const [startingPoint, setStartingPoint] = useState(copy?.id ?? '');
  const [name, setName] = useState(role?.name ?? (copy ? `${copy.name} — custom` : ''));
  const [description, setDescription] = useState(role?.description ?? copy?.description ?? '');
  const [context, setContext] = useState<RoleContext>(role?.context_kind ?? copy?.context_kind ?? options.contexts[0]?.code ?? 'class');
  const [selected, setSelected] = useState<string[]>(role?.permissions ?? copy?.permissions ?? []);
  const [attested, setAttested] = useState(false);
  const current = data.access_roles?.find(item => item.id === basis?.id);
  const stale = !!basis && (basis.revision !== current?.revision || basis.assignment_count !== current.assignment_count);
  const locked = commands.blocked || stale;
  const scope = options.contexts.find(item => item.code === context);
  const available = options.permissions.filter(item => scope?.permissions.includes(item.code));
  const changedPermissions = !!basis && [...selected].sort().join('|') !== [...basis.permissions].sort().join('|');
  const impact = changedPermissions && !!basis && basis.assignment_count > 0;
  const templateId = startingPoint && !startingPoint.startsWith('preset:') ? startingPoint : null;
  const preset = presets.find(item => `preset:${item.code}` === startingPoint);
  useScreenExitGuard({ dirty: !commands.pending, blocked: commands.busy, title: 'Leave role editor?', message: 'Unsaved role and permission changes will be lost.' });

  function startFrom(value: string) {
    const existing = data.access_roles?.find(item => item.is_active && item.id === value);
    const draft = presets.find(item => `preset:${item.code}` === value);
    const source = draft ?? existing;
    setStartingPoint(value);
    setAttested(false);
    setSelected(source ? [...source.permissions] : []);
    if (!source) return;
    setContext(source.context_kind);
    setName(draft ? draft.name : `${source.name} — custom`);
    setDescription(source.description);
  }
  function toggle(code: string, checked: boolean) {
    setAttested(false);
    setSelected(previous => checked
      ? [...new Set([...previous.filter(item => !(code === 'assessments.mark' && item === 'assessments.moderate') && !(code === 'assessments.moderate' && item === 'assessments.mark')), code, ...(options.prerequisites[code] ?? [])])]
      : previous.filter(item => item !== code && !options.prerequisites[item]?.includes(code)));
  }
  function review() {
    const details = [name.trim(), scope?.label, ...selected.map(code => options.permissions.find(item => item.code === code)?.label ?? code),
      basis ? `${basis.assignment_count} current assignments use this role.` : 'Assign this role from a staff profile after saving.'].filter(Boolean).join('\n');
    Alert.alert('Save this role?', details, [
      { text: 'Keep reviewing', style: 'cancel' },
      { text: 'Save role', onPress: () => { void commands.run({
        operation: 'role', method: basis ? 'PATCH' : 'POST', path: `${base}/access-roles/${basis ? `${basis.id}/` : ''}`,
        label: 'Campus role', body: { name: name.trim(), description: description.trim(), context_kind: context, permissions: selected,
          ...(basis ? { expected_revision: basis.revision, expected_assignment_count: basis.assignment_count } : { template_id: templateId }) },
      }).then(saved => { if (saved) onClose(); }); } },
    ]);
  }
  const actionToggles = available.map(item => <EventToggle key={item.code}
    label={`${item.label}${item.description ? ` · ${item.description}` : ''}`}
    value={selected.includes(item.code)} disabled={locked} onChange={checked => toggle(item.code, checked)} />);
  return <Section title={role ? 'Edit campus role' : copy ? 'Customise built-in role' : 'Create campus role'}>
    {stale ? <Notice tone="warning" message="The role or its assigned people changed. Close and review its current impact before saving." /> : null}
    {!role ? <ChoiceMenu label="Start from" showLabel value={startingPoint} options={[
      { value: '', label: 'Blank role' },
      ...presets.map(item => ({ value: `preset:${item.code}`, label: item.name })),
      ...(data.access_roles ?? []).filter(item => item.is_active).map(item => ({ value: item.id, label: `${item.name} · existing role` })),
    ]} disabled={locked} onChange={startFrom} /> : null}
    {preset && context === 'institution' ? <DomainText>This role applies across the institution. Review its actions before assigning it.</DomainText> : null}
    <Field label="Role name" value={name} placeholder="e.g. Facilities coordinator" maxLength={100} editable={!locked} onChangeText={setName} />
    <Field label="Description (optional)" value={description} placeholder="e.g. Coordinates shared facilities" multiline maxLength={500} editable={!locked} onChangeText={setDescription} />
    <ChoiceMenu label="Applies to" showLabel value={context} options={options.contexts.map(item => ({ value: item.code, label: item.label }))}
      disabled={locked || !!role} onChange={value => { setContext(value as RoleContext); setStartingPoint(''); setSelected([]); setAttested(false); }} />
    <Section title="Allowed actions">
      {preset ? <>
        {selected.length ? <DomainText>{available.filter(item => selected.includes(item.code)).map(item => item.label).join(' · ')}</DomainText>
          : <DomainText>Choose at least one action for this role.</DomainText>}
        <Disclosure title="Change allowed actions">{actionToggles}</Disclosure>
      </> : actionToggles}
    </Section>
    {impact ? <EventToggle label={`Apply these access changes to ${basis.assignment_count} current assignments`}
      value={attested} disabled={locked} onChange={setAttested} /> : null}
    <Button title="Review role and access changes" disabled={locked || name.trim().length < 2 || !selected.length ||
      selected.some(code => !available.some(item => item.code === code)) || impact && !attested} onPress={review} />
    <ControlButton title="Close role editor" disabled={commands.busy} onPress={() => Alert.alert('Close role editor?', 'Unsaved role changes will be cleared.',
      [{ text: 'Keep editing', style: 'cancel' }, { text: 'Close editor', onPress: onClose }])} />
  </Section>;
}
function AssignRole({ profile, data, base, commands, activation, onClose }: {
  profile: StaffProfile;
  data: AdminStaffWorkspace;
  base: string;
  commands: Commands;
  activation: { revision: number; checks: readonly OnboardingItem[] } | null;
  onClose(): void;
}) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const { environment } = useSession();
  const now = environment.mode === 'simulation' ? Date.parse(environment.virtual_clock?.now ?? '') : Date.now();
  const roles = (data.access_roles ?? []).filter(role => role.is_active && ['institution', 'class', 'campus', 'building', 'department'].includes(role.context_kind));
  const [scopeFilter, setScopeFilter] = useState(''), [roleId, setRoleId] = useState(''), [scope, setScope] = useState(''), [subject, setSubject] = useState('');
  const scopeChoices = (data.role_options?.contexts ?? []).filter(item => roles.some(role => role.context_kind === item.code));
  const matchingRoles = roles.filter(role => !scopeFilter || role.context_kind === scopeFilter);
  const scopeName = (code: RoleContext) => scopeChoices.find(item => item.code === code)?.label ?? code;
  const [defaultStart] = useState(() => data.campus_today ?? '');
  const [from, setFrom] = useState(defaultStart), [until, setUntil] = useState('');
  const role = matchingRoles.find(item => item.id === roleId);
  const context = role?.context_kind;
  const isLocation = context === 'campus' || context === 'building';
  const isDepartment = context === 'department';
  const timetableTarget = isLocation || isDepartment;
  const scoped = context === 'class' || timetableTarget;
  const targets = timetableTarget ? (data.timetable_role_targets ?? []).filter(item => item.kind === context) : data.references.classes;
  const choices = targets.map(item => ({ value: item.id, label: 'label' in item ? item.label : item.name,
    ...('staff_fingerprint' in item ? { fingerprint: item.staff_fingerprint, staffCount: item.staff_count } : {}),
  }));
  const selected = choices.find(item => item.value === scope);
  const selectedSubject = data.references.subjects.find(item => item.id === subject);
  const memberCount = selected?.staffCount ?? 0;
  const staffLabel = `${memberCount} current staff member${memberCount === 1 ? '' : 's'}`;
  const [checksConfirmed, setChecksConfirmed] = useState(false);
  const stale = !!activation && (profile.revision !== activation.revision || profile.status !== 'onboarding');
  const locked = commands.blocked || !Number.isFinite(now) || (activation ? stale : profile.status !== 'active');
  useScreenExitGuard({ dirty: !commands.pending && !!(roleId || scope || subject || from !== defaultStart || until || checksConfirmed), blocked: commands.busy, title: 'Leave role assignment?', message: 'Unsaved role, scope and date choices will be lost.' });
  function review() {
    if (locked || activation && !checksConfirmed || !role || !feesDay(from) || until && (!feesDay(until) || until < from) || scoped && !selected || isDepartment && !memberCount || subject && !selectedSubject) return;
    const details = [
      `${profile.first_name} ${profile.last_name}`,
      role.name,
      selected ? `${scopeName(role.context_kind)} · ${selected.label}` : 'Entire institution',
      context === 'class' ? selectedSubject?.name ?? 'All subjects' : null,
      isDepartment ? `Published lessons for ${staffLabel}` : null,
      `${workspaceDateLabel(from, { locale })} to ${until ? workspaceDateLabel(until, { locale }) : 'no fixed end'}`,
      ...(activation ? ['Employment checks confirmed:', ...activation.checks.map(item => item.label)] : []),
    ].filter(Boolean).join('\n');
    const assignment = {
      role_id: role.id, expected_role_revision: role.revision, scope_id: scoped ? scope : null,
      ...(timetableTarget ? { scope_kind: context } : {}),
      ...(isDepartment ? { department_staff_fingerprint: selected?.fingerprint } : {}),
      subject_id: context === 'class' ? subject || null : null,
      starts_on: from, ends_on: until || null,
    };
    Alert.alert(activation ? 'Activate this staff member and assign the role?' : 'Assign this role and access?', details, [
      { text: 'Keep reviewing', style: 'cancel' },
      { text: activation ? 'Activate and assign' : 'Assign role', onPress: () => {
        const action = activation ? commands.run({
          operation: 'activateRole', path: `${base}/profiles/${profile.id}/activation-role/`, label: 'Activate and assign role',
          body: { command_id: Crypto.randomUUID(), expected_revision: activation.revision,
            completed_check_ids: activation.checks.map(item => item.id), assignment },
        }) : commands.run({
          operation: 'assignRole', path: `${base}/role-assignments/`, label: 'Role assignment',
          body: { ...assignment, staff_profile_id: profile.id },
        });
        void action.then(saved => { if (saved) onClose(); });
      } },
    ]);
  }
  return <Section title={activation ? `Activate and assign · ${profile.first_name}` : `Assign role · ${profile.first_name}`}>
    {stale ? <Notice tone="warning" message="This Work Profile changed. Close and review its current status and checks again." /> : null}
    {activation ? <Section title="Required employment checks">
      <View style={{ gap: 6 }}>{activation.checks.map(item => <DomainText key={item.id}>{item.label}</DomainText>)}</View>
      <EventToggle label="I verified all of these employment checks" value={checksConfirmed} disabled={locked} onChange={setChecksConfirmed} />
    </Section> : null}
    <ChoiceMenu showLabel label="Role scope" value={scopeFilter}
      options={[{value:'',label:'All scopes'}, ...scopeChoices.map(item => ({value:item.code,label:item.label}))]}
      disabled={locked} onChange={value => { setScopeFilter(value); setRoleId(''); setScope(''); setSubject(''); }} />
    <ChoiceMenu showLabel label="Role" value={roleId}
      options={matchingRoles.map(item => ({value:item.id,label:scopeFilter ? item.name : `${item.name} · ${scopeName(item.context_kind)}`}))} disabled={locked}
      onChange={value => { setRoleId(value); setScope(''); setSubject(''); }} />
    {scoped ? <ChoiceMenu showLabel label={context === 'campus' ? 'Campus' : context === 'building' ? 'Building' : isDepartment ? 'Department' : 'Class'}
      value={scope} options={choices} disabled={locked} onChange={setScope} /> : null}
    {context === 'class' ? <ChoiceMenu showLabel label="Subject" value={subject}
      options={[{ value: '', label: 'All subjects' }, ...data.references.subjects.map(item => ({ value: item.id, label: item.name }))]}
      disabled={locked} onChange={setSubject} /> : null}
    {context === 'institution' ? <Notice message="Institution roles apply across all campuses in this workspace." /> : null}
    {isLocation && !choices.length ? <Notice message="Add an active site or building in Campus Setup before assigning this role." /> : null}
    {isDepartment && !choices.length ? <Notice message="Add a department in Organization before assigning this role." /> : null}
    {isDepartment && selected ? <Notice message={selected.staffCount
      ? `Covers published lessons for ${staffLabel}. Covering staff added later requires a new appointment.`
      : 'Add active staff to this department in Organization before assigning this role.'} /> : null}
    <EventDateField label="Role starts · campus calendar" dateOnly value={from || null} now={Number.isFinite(now) ? now : 0} disabled={locked} onChange={setFrom} />
    <EventDateField label="Role ends (optional)" dateOnly value={until || null} now={Number.isFinite(now) ? now : 0} disabled={locked} onChange={setUntil} />
    {role ? <Disclosure title="Allowed actions">{role.permissions.map(code => <Row key={code} title={data.role_options?.permissions.find(item => item.code === code)?.label ?? code} />)}</Disclosure> : null}
    <Button title={activation ? "Review activation and role" : "Review role assignment"} disabled={locked || !!activation && !checksConfirmed || !role || !feesDay(from) || !!until && (!feesDay(until) || until < from)
      || scoped && !selected || isDepartment && !memberCount || !!subject && !selectedSubject} onPress={review} />
    <ControlButton title="Close assignment form" disabled={commands.busy} onPress={() => Alert.alert('Close role assignment?', 'Unsaved choices will be cleared.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Close form', onPress: onClose }])} />
  </Section>;
}
function ManageRoleAssignment({ assignment, data, base, commands, onClose }: { assignment: RoleAssignment; data: AdminStaffWorkspace; base: string; commands: Commands; onClose(): void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const [basis] = useState(assignment), [roleId, setRoleId] = useState(assignment.role_id), [reason, setReason] = useState(''), stale = assignment.revision !== basis.revision || assignment.role_id !== basis.role_id || assignment.status !== basis.status, roles = (data.access_roles ?? []).filter(role => role.is_active && role.context_kind === assignment.context_kind), locked = commands.blocked || stale;
  useScreenExitGuard({ dirty: !commands.pending && (!!reason || roleId !== basis.role_id), blocked: commands.busy, title: 'Leave assignment changes?', message: 'Unsaved role changes will be lost.' });
  return <Section title="Manage this assignment"><Row title={basis.role_name} detail={`${basis.scope_label}\n${assignmentDates(basis, locale)}`} />{stale ? <Notice tone="warning" message="The assignment changed. Close and review its current role and status." /> : null}<ChoiceMenu label="Role" showLabel value={roleId} options={roles.map(item => ({ value: item.id, label: item.name }))} disabled={locked || basis.status !== 'active'} onChange={setRoleId} /><Button title="Review assignment access change" disabled={locked || !basis.user_id || roleId === basis.role_id || basis.status !== 'active'} onPress={() => Alert.alert('Change access on this assignment?', `${basis.role_name} → ${roles.find(item => item.id === roleId)?.name}\n${basis.scope_label}`, [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Change assigned role', onPress: () => { void commands.run({ operation: 'changeRole', path: `${base}/role-assignments/change-role/`, label: 'Assignment access change', body: { source_kind: basis.source_kind, source_id: basis.source_id, user_id: basis.user_id, role_id: roleId, expected_role_id: basis.role_id, expected_revision: basis.revision } }).then(saved => { if (saved) onClose(); }); } }])} />{['assignment', 'class_assignment'].includes(basis.source_kind) && ['active', 'offered'].includes(basis.status) ? <Disclosure title="End this assignment"><Field label="Reason for ending assignment" value={reason} maxLength={500} multiline editable={!locked} onChangeText={setReason} /><Button title="Review ending assignment" kind="danger" disabled={locked || reason.trim().length < 4} onPress={() => Alert.alert('End this exact assignment?', `${basis.role_name} · ${basis.scope_label}\n${reason.trim()}`, [{ text: 'Keep assignment', style: 'cancel' }, { text: 'End assignment', style: 'destructive', onPress: () => { void commands.run({ operation: basis.source_kind === 'class_assignment' ? 'endClass' : 'revokeAssignment', path: basis.source_kind === 'class_assignment' ? `${base}/role-assignments/end-class/` : `${base}/responsibilities/${encodeURIComponent(basis.source_id)}/revoke/`, label: 'End assignment', body: { ...(basis.source_kind === 'class_assignment' ? { source_id: basis.source_id } : {}), expected_revision: basis.revision, reason: reason.trim() } }).then(saved => { if (saved) onClose(); }); } }])} /></Disclosure> : <Notice message="End operational staffing from its event, assessment or journey planning screen." />}<ControlButton title="Close assignment review" disabled={commands.busy} onPress={() => Alert.alert('Close assignment review?', 'Unsaved role or reason changes will be cleared.', [{ text: 'Keep reviewing', style: 'cancel' }, { text: 'Close review', onPress: onClose }])} /></Section>;
}
