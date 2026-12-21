import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { countLabel, personInitials, workspaceDateLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { DiscardRetainedPeopleReview } from './people/DiscardRetainedPeopleReview';
import { discardPeopleReview } from '../lib/discard-people-review';
import { useEnrollmentAcademicSetup } from '../lib/use-enrollment-academic-setup';
import { academicSetupStartHref, acceptedProgrammeIntake, isAcademicSetupReturn, programmeIntakeEndpoint, programmeIntakeRefreshPath } from '../lib/academic-setup-entry';
import { peopleEditorCanRetain, peopleEditorHasChanges } from '../lib/people-editor-policy';
import { usePeopleEditorGuard, usePeopleSourceWriter } from './people/usePeopleEditorGuard';
import { useOperationContext } from '../lib/use-operation-context';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import React, { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { invitationEntryLink } from '../auth/invitation-entry';
import { Alert } from '../ui/Alert';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, captureApiContext, getApiOrigin, readCurrentSession } from '../lib/api';
import { useNativePendingAction } from '../lib/native-pending-action';
import { peopleAffiliationLabel, peopleEmploymentLabel, invitationStatus, isPeopleDate, mayInvitePerson, peopleContact, peopleDates, peopleMemberIds, peopleNameFields, peopleReason, type PeopleAffiliation, type PeopleCapabilities } from '../lib/people-policy';
import { useApi } from '../lib/query';
import { checkNewPeopleReviewExpiry, enrollmentChangeInput, enrollmentChoiceLabel, enrollmentInput, enrollmentPeriodLabel, guardianAuthorityBelongsToPerson, guardianAuthorityInput, peopleReviewExpired, validatePeopleReview, workProfileInput, type EnrollmentAction, type EnrollmentChangeReview, type EnrollmentHistory, type EnrollmentLifecycle, type EnrollmentOption, type EnrollmentReview, type GuardianAuthority, type WorkOnboardingItem, type WorkProfile } from '../lib/people-lifecycle';
import { usePeopleReview } from '../lib/people-review';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';
import { usePeopleCreate } from '../lib/use-people-create';
import { NativePeopleBulkAdd } from './people/NativePeopleBulkAdd';
import { useRefreshWorkDepartments, WorkDepartmentField, workDepartmentInput, type WorkDepartment } from './WorkDepartmentField';
import type { AcademicProgrammeCatalogue } from '../../../packages/contracts/src/wire/features/learning/programmeApi';
import { academicCalendarChoiceLabel, suggestAcademicCalendar } from '../lib/academic-calendar-choice';
import type { AcademicIntakeWindow, ProgrammeIntake, ProgrammeIntakeSelection } from '../../../packages/contracts/src/wire/features/people/participationApi';
export { NativePeopleBulkAdd as NativePeopleBulkCreate } from './people/NativePeopleBulkAdd';

type Props = { href: string; onNavigate: (href: string) => void; retrySource?(): void };
type Person = { id: string; label: string; archived_at?: string | null; affiliations?: string[]; has_account?: boolean; account_state?: 'active' | 'inactive' | 'not_linked'; is_you?: boolean; pending_invitation?: { id: string; expires_at: string; state: 'pending' | 'expired' } };
type PersonDetail = Person & { first_name: string; last_name: string; revision: number; capabilities?: PeopleCapabilities; affiliation_sources: Array<{ affiliation: string; source: string }>; profile?: { contact_email: string; contact_phone: string }; source_profiles?: Array<{ id: string; kind: string; label: string; href: string }> };
type Group = { id: string; source_id: string; kind: 'participation' | 'class' | 'organization'; name: string; member_count: number; parent?: { id: string; name: string } | null; programme_name?: string | null; href: string | null };
type GroupDetail = { id: string; name: string; revision: number; member_count: number; member_ids?: string[]; total: number; page_size: number; members: Array<{ person_id: string; label: string; starts_on?: string; ends_on?: string | null }>; parent?: { id: string; name: string; starts_on?: string } | null; source_href?: string | null; programme_intake?: ProgrammeIntake; capabilities?: { can_manage: boolean }; parent_history?: Array<{ id: string; parent_name: string | null; starts_on: string; ends_on: string | null }> };
type Connection = { id: string; revision: number; type: 'mentor_of' | 'guardian_of'; direction: string; related_person: { id: string; label: string }; starts_on: string | null; ends_on: string | null; source_kind: string; source_href: string | null; can_end: boolean; history?: Array<{ revision: number; effective_on: string; reason: string }> };
type Invitation = { id: string; person_id: string | null; school_id: string; email: string; expires_at: string; accepted_at: string | null; revoked_at: string | null; delivery?: string | null };
type PeoplePage<T> = { results: T[]; page: number; page_size: number; total: number; capabilities?: { can_invite?: boolean; can_manage_enrollment?: boolean } };
type Writer = ReturnType<typeof useNativePendingAction<unknown>>;
type ContextProps = Props & { schoolId: string; writer: Writer };
const rootOf = (school: string) => `/api/v1/schools/${encodeURIComponent(school)}/people`;
const pageOf = (value: string | null) => Math.max(1, Number.parseInt(value ?? '1', 10) || 1);
const queryOf = (href: string) => new URLSearchParams(href.split('?')[1] ?? '');
function hrefWith(href: string, values: Record<string, string>) { const query = queryOf(href); for (const [key, value] of Object.entries(values)) { if (value) query.set(key, value); else query.delete(key); } return `${href.split('?')[0]}${query.size ? `?${query}` : ''}`; }
function access(person: Person) { return person.archived_at ? 'Archived' : person.account_state === 'inactive' ? 'App account inactive' : person.has_account ? `App account${person.is_you ? ' · You' : ''}` : person.pending_invitation ? `Invitation ${person.pending_invitation.state}` : 'No app account'; }
function groupDescription(group: Group) {
  const category = group.programme_name || (group.kind === 'participation' ? 'Participation group' : group.kind === 'organization' ? 'Organization' : 'Class');
  return `${countLabel(group.member_count, 'member')} · ${category}${group.parent ? `\nWithin ${group.parent.name}` : ''}`;
}
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : 'This could not be confirmed.';
function Pagination({ page, total, size, onPage }: { page: number; total: number; size: number; onPage: (page: number) => void }) { const { colors } = useTheme(); const pages = Math.max(1, Math.ceil(total / Math.max(1, size))); return pages > 1 || page > 1 ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}><ControlButton title="Previous" disabled={page <= 1} onPress={() => onPage(page - 1)} /><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Page {page} of {pages}</Text><ControlButton title="Next" disabled={page >= pages} onPress={() => onPage(page + 1)} /></View> : null; }
function Pending({ writer, onNavigate }: { writer: Writer; onNavigate: Props['onNavigate'] }) {
  return <>{writer.error ? <Notice tone="danger" message={writer.error} /> : null}{writer.resumeHref ? <Button title="Return to retained People action" kind="secondary" onPress={() => onNavigate(writer.resumeHref!)} /> : writer.action ? <Button title={writer.action.phase === 'accepted' ? 'Refresh saved records' : writer.action.replayPolicy === 'same_request' ? 'Retry identical retained request' : 'Inspect saved records'} busy={writer.busy} onPress={() => void writer.recover()} /> : null}<DiscardRetainedPeopleReview writer={writer} /></>;
}

export function PeopleScreen(props: Props) {
  const { schoolId, scopeKey, user } = useSession();
  if (!schoolId || !user) return <Page title="People"><Empty title="Choose a campus" message="People and groups follow your active campus." /></Page>;
  const query = queryOf(props.href), path = props.href.split('?')[0];
  const sourceId = path === '/areas/people/records' ? query.get('student') : query.get('context') === 'work' && path.startsWith('/more/setup/responsibilities/') ? path.split('/').at(-1) : null;
  if (sourceId) return <SourcePerson key={`${scopeKey}:${props.href}`} {...props} schoolId={schoolId} sourceId={sourceId} kind={path === '/areas/people/records' ? 'student' : 'staff'} />;
  return <PeopleWorkspace key={`${scopeKey}:${props.href}`} {...props} schoolId={schoolId} />;
}

/** Inline creation retains the canonical People writer and explicit name-match review. */
export function NativePeopleCreate({ href, onCreated, onClose }: { href: string; onCreated: (person: { id: string; label: string; revision: number }) => void; onClose: () => void }) {
  const session = useSession();
  if (!session.schoolId || !session.user || session.environment.unavailable) return <Empty title="Confirm your current campus before adding a person" />;
  return <InlinePeopleCreator key={session.scopeKey} href={href} schoolId={session.schoolId} onCreated={onCreated} onClose={onClose} />;
}
function InlinePeopleCreator({ href, schoolId, onCreated, onClose }: { href: string; schoolId: string; onCreated: (person: { id: string; label: string; revision: number }) => void; onClose: () => void }) {
  const { onNavigate } = useCampusNavigation(href), {writer: sourceWriter,directory,created} = usePeopleCreate(href,schoolId);
  const writer = usePeopleSourceWriter(sourceWriter, !!directory.error);
  const done = () => { if (created.current) onCreated(created.current); else onClose(); };
  if (directory.isPending) return <Loading label="Checking permission to add people…" />;
  if (!peopleEditorCanRetain(directory.data, directory.error) || directory.data?.capabilities?.can_manage_enrollment !== true) return <Empty title="Adding people is unavailable with your current access" message={directory.error?.message} onRetry={() => { void directory.refetch(); }} />;
  return <>{directory.error ? <Notice tone="warning" message="Current People access could not refresh. Your draft is kept; creation is paused." /> : null}{directory.error ? <ControlButton title="Retry People access" onPress={() => void directory.refetch()} /> : null}<Pending writer={writer} onNavigate={onNavigate} />{writer.action ? <ControlButton title="Recover the original People action" busy={writer.busy} disabled={writer.resumeHref !== null} onPress={() => { void writer.recover().then(saved => { if (saved && created.current) onCreated(created.current); }); }} /> : null}<CreatePerson schoolId={schoolId} writer={writer} onClose={done} onNavigate={onNavigate} onSelected={onCreated} /></>;
}
function SourcePerson(props: Props & { schoolId: string; sourceId: string; kind: 'student' | 'staff' }) {
  const source = useApi<{ person_id: string }>(`${rootOf(props.schoolId)}/resolve-person?${new URLSearchParams({ source_kind: props.kind, source_id: props.sourceId })}`), guardian = queryOf(props.href).get('guardian');
  if (source.isPending) return <Page title="Campus profile"><Loading /></Page>;
  if (!peopleEditorCanRetain(source.data, source.error) || !source.data?.person_id) return <Page title="Campus profile"><Empty title="This source profile is unavailable" message={source.error?.message} onRetry={() => void source.refetch()} /></Page>;
  return <PeopleWorkspace {...props} sourcePaused={!!source.error} retrySource={() => void source.refetch()} href={hrefWith('/areas/people/participants', { person_id: source.data.person_id, edit: guardian ? 'guardian_authority' : props.kind === 'student' ? 'enrollment_record' : 'work_record', ...(guardian ? { guardian } : {}) })} />;
}
function PeopleWorkspace(props: Props & { schoolId: string; sourcePaused?: boolean }) {
  const { user, environment, scopeKey } = useSession(), client = useQueryClient();
  const query = queryOf(props.href), segments = props.href.split('?')[0].split('/').filter(Boolean);
  const pathPerson = segments[segments.indexOf('participants') + 1];
  const personId = query.get('person_id') || (segments.includes('participants') ? pathPerson : null);
  const groupId = query.get('group_id') || (segments.includes('groups') ? segments[segments.indexOf('groups') + 1] : null);
  const navigation = useCampusNavigation(props.href);
  const [workProfileSaved, setWorkProfileSaved] = useState(false);
  const [savedIntake, setSavedIntake] = useState<string | null>(null);
  const recoveryPath = personId ? `${rootOf(props.schoolId)}/participants/${encodeURIComponent(personId)}` : `${rootOf(props.schoolId)}/participants?page=1`;
  const pendingWriter = useNativePendingAction<PersonDetail | PeoplePage<Person>>({captureOperation: useOperationContext(JSON.stringify([props.href, recoveryPath])),  scope: { actorId: user!.id, schoolId: props.schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'people', ownerHref: props.href, refreshPath: recoveryPath, resolveRefreshPath: programmeIntakeRefreshPath, accepted: async (value, assertCurrent, action) => {
    const intakeId = acceptedProgrammeIntake(value, action);
    if (intakeId) {
      await client.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' });
      assertCurrent();
      client.setQueryData(['campus', scopeKey, action.refreshPath + '?page=1'], value);
      setSavedIntake(intakeId);
      return;
    }
    const addingWork = query.get('edit') === 'add_work' && action.method === 'POST' &&
      action.endpoint === `/api/v1/schools/${encodeURIComponent(props.schoolId)}/staff/profiles/` && action.source?.sourceId === personId;
    if (addingWork && (!value || !('id' in value) || value.id !== personId || !value.source_profiles?.some(profile => profile.kind === 'work'))) {
      throw new Error('The saved work profile could not be verified on this person.');
    }
    await client.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' }); assertCurrent(); client.setQueryData(['campus', scopeKey, recoveryPath], value);
    if (addingWork) { setWorkProfileSaved(true); return; }
    await client.refetchQueries({ queryKey: ['campus', scopeKey], type: 'active', predicate: query => query.state.status === 'success' && typeof query.queryKey[2] === 'string' && (query.queryKey[2].startsWith(rootOf(props.schoolId)) || query.queryKey[2].startsWith('/api/v1/people/') || query.queryKey[2] === `/api/v1/schools/${encodeURIComponent(props.schoolId)}/staff/workspace/`) }, { throwOnError: true }); assertCurrent(); } });
  useEffect(() => {
    if (workProfileSaved && !pendingWriter.action && !pendingWriter.busy) {
      navigation.complete(hrefWith(props.href, { edit: '' }));
    }
  }, [workProfileSaved, pendingWriter.action, pendingWriter.busy, navigation.complete, props.href]);
  useEffect(() => {
    if (!savedIntake || pendingWriter.action || pendingWriter.busy) return;
    navigation.complete(hrefWith('/areas/people/participants', { view: 'groups', group_id: savedIntake, from_academic_start: '1' }));
  }, [savedIntake, pendingWriter.action, pendingWriter.busy, navigation.complete]);
  const pausedWriter = usePeopleSourceWriter(pendingWriter, !!props.sourcePaused);
  const writer = props.sourcePaused ? { ...pausedWriter, error: pausedWriter.error || 'The original person source could not refresh. Your edits are kept; retry the source before saving.' } : pausedWriter;
  if (environment.unavailable) return <Page title="People"><Empty title="Simulation unavailable" message="Return to Live or recover this Simulation before opening People." /></Page>;
  if (personId) return <PersonProfile {...props} writer={writer} id={personId} />;
  if (groupId) return <GroupProfile {...props} writer={writer} id={groupId} />;
  return <Directory {...props} writer={writer} />;
}

function Directory({ href, onNavigate, schoolId, writer: sourceWriter }: ContextProps) {
  const navigation = useCampusNavigation(href);
  const query = queryOf(href), page = pageOf(query.get('page')), groups = query.get('view') === 'groups' || href.split('?')[0].endsWith('/groups');
  const [search, setSearch] = useState(query.get('search') ?? '');
  const base = rootOf(schoolId), suffix = new URLSearchParams({ search: query.get('search') ?? '', page: String(page) });
  // This successful directory capability is returned by the canonical sis.manage owner.
  const peopleSuffix = new URLSearchParams(suffix);
  for (const key of ['affiliation', 'class_section_id', 'enrollment_state', 'record_state']) {
    const value = query.get(key);
    if (value) peopleSuffix.set(key, value);
  }
  const people = useApi<PeoplePage<Person>>(`${base}/participants?${groups ? 'page=1' : peopleSuffix}`);
  const enrollmentOptions = useApi<{ results: EnrollmentOption[] }>(!groups && query.get('affiliation') === 'learner'
    ? `/api/v1/people/enrollment-options?school_id=${encodeURIComponent(schoolId)}` : null);
  const classes = [...new Map((enrollmentOptions.data?.results ?? []).map(option =>
    [option.class_section_id, { value: option.class_section_id, label: option.class_name }])).values()];
  const updateFilter = (key: string, value: string) => onNavigate(hrefWith(href, { [key]: value, page: '' }));
  const groupList = useApi<PeoplePage<Group>>(groups ? `${base}/group-catalogue?${suffix}` : null);
  const writer = usePeopleSourceWriter(sourceWriter, !!people.error || groups && !!groupList.error);
  const result = groups ? groupList : people, canCreate = peopleEditorCanRetain(people.data, people.error) && people.data?.capabilities?.can_manage_enrollment === true;
  const edit = query.get('edit'), close = () => onNavigate(hrefWith(href, { edit: '' }));
  const academicOrigin = isAcademicSetupReturn(href);
  const chooser = hrefWith(href, { edit: 'add_options' });
  const open = (mode: string) => onNavigate(hrefWith(href, { edit: mode }));
  const staffAccess = useApi<{ mode: string }>(edit === 'add_options' && canCreate
    ? `/api/v1/schools/${encodeURIComponent(schoolId)}/staff/workspace/` : null);
  const canAddStaff = staffAccess.isSuccess && !staffAccess.isError && staffAccess.data?.mode === 'admin';
  if (edit === 'add_options' && canCreate) return <Page title="Add people" avoidDockOverlap>
    <ScreenBack title="People & groups" preferFallback fallbackHref={hrefWith(href, { edit: '' })} />
    <Pending writer={writer} onNavigate={onNavigate} />
    <ListGroup inset borderless>
      {canAddStaff ? <Row variant="plain" icon="staff"
        title="Add staff" detail="Set up work and a campus placement for someone new or already in People."
        onPress={writer.locked ? undefined : () => onNavigate('/more/setup/responsibilities?section=onboarding&from_people_add=1')} /> : null}
      <Row variant="plain" separator={canAddStaff} icon="import"
        title="Import people" detail="Add multiple people from Excel, CSV, TSV or pasted rows."
        onPress={writer.locked ? undefined : () => open('add')} />
      <Row variant="plain" separator icon="person" title="Add a campus person"
        detail="Add one person to the directory, such as a visitor or contractor."
        onPress={writer.locked ? undefined : () => open('add_person')} />
    </ListGroup>
  </Page>;
  if (edit === 'add' && canCreate) return <Page title="Import people" avoidDockOverlap>
    <DiscardRetainedPeopleReview writer={writer} />
    <ScreenBack title={academicOrigin ? 'Academic setup' : 'Add people'} preferFallback fallbackHref={academicOrigin ? academicSetupStartHref : chooser} disabled={writer.busy} />
    <NativePeopleBulkAdd href={href} onDone={academicOrigin ? () => onNavigate(academicSetupStartHref) : close}
      onClose={() => onNavigate(academicOrigin ? academicSetupStartHref : chooser)} />
  </Page>;
  if (edit === 'create_intake' && academicOrigin && groups) return <Page title="Add a programme intake" avoidDockOverlap>
    <ScreenBack title="Academic setup" preferFallback fallbackHref={academicSetupStartHref} disabled={writer.busy} />
    <Pending writer={writer} onNavigate={onNavigate} />
    {people.isPending ? <Loading /> : !canCreate ? <Empty title="People management access could not be confirmed" message={people.error?.message} />
      : <ProgrammeIntakeFields schoolId={schoolId} writer={writer} onNavigate={onNavigate} />}
  </Page>;
  if (edit === 'add_person' && canCreate) return <Page title="Add a campus person" header={null} avoidDockOverlap>
    <ScreenBack title="Add people" preferFallback fallbackHref={chooser} disabled={writer.busy} />
    <NativePeopleCreate href={href} onCreated={() => navigation.complete(hrefWith(href, { edit: '' }))} onClose={() => onNavigate(chooser)} />
  </Page>;
  return <Page title="People & groups" refreshing={result.isRefetching} onRefresh={() => void result.refetch()}>
    <Pending writer={writer} onNavigate={onNavigate} />
    {people.error || groupList.error ? <><Notice tone="warning" message="The latest directory could not refresh. Your draft is kept; saving is paused." /><ControlButton title="Retry People directory" onPress={() => { void people.refetch(); if (groups) void groupList.refetch(); }} /></> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}><View style={{ flex: 1, minWidth: 170 }}><SegmentedControl label="People directory view" value={groups ? 'groups' : 'people'} options={[{ value: 'people', label: 'People' }, { value: 'groups', label: 'Groups' }]} onChange={value => onNavigate(hrefWith('/areas/people/participants', { view: value === 'groups' ? 'groups' : '', page: '' }))} /></View>{canCreate && !edit ? <ControlButton title={groups ? 'Create group' : 'Add people'} kind="primary" disabled={writer.locked} onPress={() => onNavigate(hrefWith(href, { edit: groups ? 'create_group' : 'add_options' }))} /> : null}</View>
    {edit === 'create_group' && canCreate ? <GroupEditor schoolId={schoolId} writer={writer} onClose={close} /> : null}
    <SearchField label={groups ? 'Find a group' : 'Find a person'} value={search} onChangeText={value => setSearch(value.slice(0, 80))} placeholder={groups ? 'Group name' : 'Name, admission or staff ID'} onSubmit={() => onNavigate(hrefWith(href, { search: search.trim(), page: '' }))} onClear={() => { setSearch(''); onNavigate(hrefWith(href, { search: '', page: '' })); }} />
    {!groups ? <View style={{ gap: 8 }}>
      <ChoiceMenu label="Directory status" variant="surface" value={query.get('record_state') ?? 'current'} options={[
          { value: 'current', label: 'Current directory' }, { value: 'archived', label: 'Archived people' }
        ]} onChange={value => updateFilter('record_state', value)} />
      <ChoiceMenu label="People type" variant="surface" value={query.get('affiliation') ?? ''} options={[
        { value: '', label: 'All people' }, ...['learner', 'worker', 'guardian', 'contractor', 'visitor', 'other'].map(value => ({ value, label: peopleAffiliationLabel(value) }))
      ]} onChange={value => onNavigate(hrefWith(href, { affiliation: value, class_section_id: '', enrollment_state: '', page: '' }))} />
      {query.get('affiliation') === 'learner' ? <>
        <ChoiceMenu label="Enrollment status" variant="surface" value={query.get('enrollment_state') ?? ''} options={[
          { value: '', label: 'All enrollment statuses' }, { value: 'current', label: 'Currently enrolled' }, { value: 'former', label: 'Former learners' }
        ]} onChange={value => onNavigate(hrefWith(href, { enrollment_state: value, class_section_id: value === 'former' ? '' : (query.get('class_section_id') ?? ''), page: '' }))} />
        {query.get('enrollment_state') !== 'former' && classes.length ? <ChoiceMenu label="Class or cohort" variant="surface"
          value={query.get('class_section_id') ?? ''} options={[{ value: '', label: 'All classes and cohorts' }, ...classes]}
          onChange={value => updateFilter('class_section_id', value)} /> : null}
      </> : null}
    </View> : null}
    {result.isPending ? <Loading /> : result.isError ? <Empty title={`${groups ? 'Groups' : 'People'} could not load`} message={result.error.message} onRetry={() => void result.refetch()} /> : !result.data?.results.length ? <Empty title={search ? 'No matches' : groups ? 'No groups available' : 'No people available'} message={search || query.get('affiliation') ? 'Try another name or change the filters.' : 'Your current campus access determines what appears here.'} /> : <Section title={`${groups ? countLabel(result.data.total, 'group') : countLabel(result.data.total, 'person', 'people')}`}><ListGroup><View style={{ paddingHorizontal: 16 }}>{groups ? groupList.data?.results.map((group, index) => <Row key={group.id} variant="plain" separator={index > 0} icon={group.kind === 'class' ? 'classes' : group.kind === 'organization' ? 'organization' : 'groups'} title={group.name} detail={groupDescription(group)} attentionHref={hrefWith('/areas/people/participants', { view: 'groups', group_id: group.source_id, group_kind: group.kind })} onPress={() => onNavigate(hrefWith('/areas/people/participants', { view: 'groups', group_id: group.source_id, group_kind: group.kind }))} />) : people.data?.results.map((person, index) => <Row key={person.id} variant="plain" separator={index > 0} icon="person" title={person.label} detail={[...new Set((person.affiliations ?? []).map(peopleAffiliationLabel))].join(' · ') || 'Campus person'} status={access(person)} attentionHref={hrefWith(href, { person_id: person.id, edit: '' })} onPress={() => onNavigate(hrefWith(href, { person_id: person.id, edit: '' }))} />)}</View></ListGroup></Section>}
    {result.data ? <Pagination page={result.data.page ?? page} total={result.data.total} size={result.data.page_size} onPage={next => onNavigate(hrefWith(href, { page: String(next) }))} /> : null}
  </Page>;
}

function PersonProfile({ href, onNavigate, schoolId, writer: sourceWriter, id, retrySource }: ContextProps & { id: string }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const { environment } = useSession(), { colors } = useTheme();
  const base = `${rootOf(schoolId)}/participants/${encodeURIComponent(id)}`, person = useApi<PersonDetail>(base);
  const [connectionPage, setConnectionPage] = useState(1), [groupPage, setGroupPage] = useState(1), [ending, setEnding] = useState<Connection | null>(null);
  const connections = useApi<PeoplePage<Connection>>(peopleEditorCanRetain(person.data, person.error) && !person.data?.archived_at ? `${base}/connections?page=${connectionPage}` : null);
  const groups = useApi<PeoplePage<{ id: string; name: string; kind: string; starts_on: string | null; ends_on: string | null; href: string }>>(peopleEditorCanRetain(person.data, person.error) && !person.data?.archived_at ? `${base}/groups?page=${groupPage}` : null);
  const edit = queryOf(href).get('edit'), current = peopleEditorCanRetain(person.data, person.error) ? person.data : undefined, caps = current?.capabilities ?? {};
  const retainConnections = peopleEditorCanRetain(connections.data, connections.error);
  const navigationBlocked = sourceWriter.busy;
  const writer = usePeopleSourceWriter(sourceWriter, !!person.error || (['mentor', 'guardian', 'guardian_authority'].includes(edit ?? '') || !!ending) && !!connections.error);
  const rememberedView = queryOf(href).get('profile_view');
  const [profileRecordEditing, setProfileRecordEditing] = useState(false);
  useEffect(() => { setProfileRecordEditing(false); }, [id, edit]);
  const [profileView, setProfileView] = useState(['mentor', 'guardian', 'guardian_authority'].includes(edit ?? '') ? 'connections' : edit ? 'overview' : rememberedView === 'connections' || rememberedView === 'groups' ? rememberedView : 'overview');
  const changeEdit = (next: string) => { setEnding(null); onNavigate(hrefWith(href, { edit: next, guardian: '', profile_view: profileView })); };
  const backHref = edit ? hrefWith(href, { edit: '', guardian: '', profile_view: profileView }) : (() => { const query = queryOf(href); ['person_id', 'edit', 'group_id', 'group_kind', 'guardian', 'profile_view'].forEach(key => query.delete(key)); return `/areas/people/participants${query.size ? `?${query}` : ''}`; })();
  if (current?.archived_at) return <Page title={current.label}>
    <ScreenBack title="Back to People" fallbackHref={backHref} />
    <Pending writer={writer} onNavigate={onNavigate} />
    <Notice message="Archived campus person. The record and its history are retained." />
    <Facts items={[{ label: 'Archived', value: workspaceDateLabel(current.archived_at, { locale }) },
      ...(current.profile?.contact_email ? [{ label: 'Email', value: current.profile.contact_email }] : []),
      ...(current.profile?.contact_phone ? [{ label: 'Phone', value: current.profile.contact_phone }] : [])]} />
  </Page>;
  return <Page avoidDockOverlap={!!edit} title={current?.label ?? 'Person'} refreshing={person.isRefetching} onRefresh={() => { retrySource?.(); void person.refetch(); void connections.refetch(); void groups.refetch(); }}>
    <ScreenBack preferFallback={!!edit} title={edit ? 'Back to profile' : 'Back to people'} disabled={navigationBlocked} fallbackHref={backHref} />{ending ? <ScreenBack title="Back to profile" priority={1} disabled={navigationBlocked} onPress={() => setEnding(null)} /> : null}<Pending writer={writer} onNavigate={onNavigate} />
    {person.isPending ? <Loading /> : !current ? <Empty title="Profile unavailable" message={person.error?.message} onRetry={() => void person.refetch()} /> : <>
      {person.error ? <><Notice tone="warning" message="The latest profile could not refresh. Your edits are kept; saving is paused until the source is confirmed." /><ControlButton title="Retry profile refresh" onPress={() => { retrySource?.(); void person.refetch(); }} /></> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}><View accessible={false} style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: colors.positiveSoft, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 20, fontWeight: '700', color: colors.positive }}>{personInitials(current.label)}</Text></View><View style={{ flex: 1, gap: 4 }}><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{[...new Set((current.affiliations ?? current.affiliation_sources?.map(source => source.affiliation) ?? []).map(peopleAffiliationLabel))].join(' · ') || 'Campus person'}</Text><Text style={{ color: colors.ink, fontSize: 14, lineHeight: 21 }}>{access(current)}</Text></View></View>
      <SegmentedControl label="Person profile views" minimumOptionWidth={112} value={profileView} options={[{ value: 'overview', label: 'Overview' }, { value: 'connections', label: 'Connections', ...(connections.data ? { count: connections.data.total } : {}) }, { value: 'groups', label: 'Groups', ...(groups.data ? { count: groups.data.total } : {}) }]} disabled={writer.locked || !!ending || (!!edit && (!['enrollment_record', 'work_record'].includes(edit) || profileRecordEditing))} onChange={setProfileView} />
      <View style={{ display: profileView === 'overview' ? 'flex' : 'none', gap: 12 }} accessibilityElementsHidden={profileView !== 'overview'} importantForAccessibility={profileView === 'overview' ? 'auto' : 'no-hide-descendants'}>
      <Section title="Contact details">{current.profile?.contact_email || current.profile?.contact_phone ? <Facts items={[...(current.profile?.contact_email ? [{ label: 'Email', value: current.profile.contact_email }] : []), ...(current.profile?.contact_phone ? [{ label: 'Phone', value: current.profile.contact_phone }] : [])]} /> : <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>No contact details recorded.</Text>}{!edit && !ending && caps.can_edit_profile ? <ControlButton title="Edit contact details" disabled={writer.locked} onPress={() => changeEdit('contact')} /> : null}</Section>
      {!edit && !ending ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{caps.can_correct_name ? <ControlButton title="Correct name" disabled={writer.locked} onPress={() => changeEdit('name')} /> : null}{mayInvitePerson(current, caps, environment.mode) ? <ControlButton title={current.pending_invitation ? 'Manage app invitation' : 'Invite to app'} disabled={writer.locked} onPress={() => changeEdit('access')} /> : null}</View> : null}
      {(edit === 'name' && caps.can_correct_name || edit === 'contact' && caps.can_edit_profile) ? <PersonEditor key={`${edit}:${id}`} schoolId={schoolId} person={current} mode={edit as 'name' | 'contact'} writer={writer} onClose={() => changeEdit('')} /> : null}
      {edit === 'access' && mayInvitePerson(current, caps, environment.mode) ? <AppInvitation schoolId={schoolId} person={current} writer={writer} onClose={() => changeEdit('')} /> : null}
      {!edit && caps.can_enroll && !current.source_profiles?.some(source => source.kind === 'learning') ? <Button title="Enroll this person" kind="secondary" disabled={writer.locked} onPress={() => changeEdit('enroll')} /> : null}
      {!edit && caps.can_add_work_profile && !current.source_profiles?.some(source => source.kind === 'work') ? <Button title="Add work profile" kind="secondary" disabled={writer.locked} onPress={() => changeEdit('add_work')} /> : null}
      {edit === 'enroll' && caps.can_enroll ? <EnrollmentEditor schoolId={schoolId} person={current} writer={writer} onNavigate={onNavigate} onClose={() => changeEdit('')} /> : null}
      {edit === 'add_work' && caps.can_add_work_profile ? <WorkProfileEditor schoolId={schoolId} person={current} writer={writer} onClose={() => changeEdit('')} /> : null}
      {edit === 'enrollment_record' && current.source_profiles?.find(source => source.kind === 'learning') ? <EnrollmentRecord schoolId={schoolId} person={current} studentId={current.source_profiles.find(source => source.kind === 'learning')!.id} writer={writer} onEditingChange={setProfileRecordEditing} onClose={() => changeEdit('')} /> : null}
      {edit === 'work_record' && current.source_profiles?.find(source => source.kind === 'work') ? <WorkRecord schoolId={schoolId} person={current} profileId={current.source_profiles.find(source => source.kind === 'work')!.id} writer={writer} onEditingChange={setProfileRecordEditing} onClose={() => changeEdit('')} /> : null}
      {!edit && !current.has_account && !current.pending_invitation && !current.source_profiles?.length && environment.mode === 'live' ?
        <ControlButton title="Archive unused person" disabled={writer.locked} onPress={() => changeEdit('archive')} /> : null}
      {edit === 'archive' ? <ArchivePerson schoolId={schoolId} person={current} writer={writer} onClose={() => changeEdit('')} /> : null}
      {current.source_profiles?.length ? <Section title="Profiles"><ListGroup inset>{current.source_profiles.map((source, index) => <Row key={`${source.kind}:${source.href}`} variant="plain" separator={index > 0} title={source.label} detail={source.kind === 'work' ? undefined : source.kind === 'learning' ? 'Learning profile' : 'Family profile'} onPress={() => source.kind === 'learning' ? changeEdit('enrollment_record') : source.kind === 'work' ? changeEdit('work_record') : onNavigate(source.href)} />)}</ListGroup></Section> : null}
      </View>
      <View style={{ display: profileView === 'groups' ? 'flex' : 'none' }} accessibilityElementsHidden={profileView !== 'groups'} importantForAccessibility={profileView === 'groups' ? 'auto' : 'no-hide-descendants'}>
      <Section title="Groups">{groups.isPending ? <Loading /> : groups.isError ? <Empty title="Groups could not load" message={groups.error.message} onRetry={() => void groups.refetch()} /> : !groups.data?.results.length ? <Empty title="No visible groups" /> : groups.data.results.map(group => <Row key={group.id} title={group.name} detail={`${group.kind.replaceAll('_', ' ')}${group.starts_on ? ` · From ${workspaceDateLabel(group.starts_on, { locale })}` : ''}${group.ends_on ? ` to ${workspaceDateLabel(group.ends_on, { locale })}` : ''}`} attentionHref={group.href} onPress={() => onNavigate(group.href)} />)}{groups.data ? <Pagination page={groupPage} total={groups.data.total} size={groups.data.page_size} onPage={setGroupPage} /> : null}</Section>
      </View>
      <View style={{ display: profileView === 'connections' ? 'flex' : 'none' }} accessibilityElementsHidden={profileView !== 'connections'} importantForAccessibility={profileView === 'connections' ? 'auto' : 'no-hide-descendants'}>
      <Section title="Connections">
      {edit === 'guardian_authority' && queryOf(href).get('guardian') ? <GuardianAuthorityEditor person={current} schoolId={schoolId} relationshipId={queryOf(href).get('guardian')!} writer={writer} onClose={() => changeEdit('')} /> : null}
        {!edit && !ending && !connections.isError ? <>{caps.can_manage_connections ? <Button title="Add mentoring connection" kind="secondary" disabled={writer.locked} onPress={() => changeEdit('mentor')} /> : null}{caps.can_link_guardian ? <Button title="Add family connection" kind="secondary" disabled={writer.locked} onPress={() => changeEdit('guardian')} /> : null}</> : null}
        {retainConnections && (edit === 'mentor' && caps.can_manage_connections || ending && connections.data?.results.some(item => item.id === ending.id && item.revision === ending.revision && item.can_end)) ? <ConnectionEditor key={ending?.id ?? 'new'} schoolId={schoolId} person={current} connection={ending ?? undefined} writer={writer} onClose={() => { setEnding(null); changeEdit(''); }} /> : null}
        {edit === 'guardian' && caps.can_link_guardian && retainConnections ? <GuardianEditor schoolId={schoolId} person={current} writer={writer} onClose={() => changeEdit('')} /> : null}
        {connections.isPending ? <Loading /> : connections.isError ? <Empty title="Connections could not load" message={connections.error.message} onRetry={() => void connections.refetch()} /> : !connections.data?.results.length ? <Empty title="No visible connections" /> : connections.data.results.map(connection => <View key={connection.id}><Row title={connection.related_person.label} detail={`${connection.type === 'mentor_of' ? connection.direction === 'outgoing' ? 'Mentee' : 'Mentor' : connection.direction === 'outgoing' ? 'Learner' : 'Guardian'}${connection.starts_on ? ` · From ${connection.starts_on}` : ''}${connection.ends_on ? ` to ${connection.ends_on}` : ''}`} attentionHref={hrefWith('/areas/people/participants', { person_id: connection.related_person.id })} onPress={() => onNavigate(hrefWith('/areas/people/participants', { person_id: connection.related_person.id }))} />{connection.history?.length ? <Disclosure title="Connection history">{connection.history.map(item => <Row key={item.revision} variant="plain" title={item.effective_on} detail={item.reason} />)}</Disclosure> : null}{connection.source_kind === 'guardian' ? <Button title="Review leave-signing permission" kind="secondary" disabled={writer.locked || !!edit} onPress={() => onNavigate(hrefWith(href, { edit: 'guardian_authority', guardian: connection.id, profile_view: 'connections' }))} /> : connection.source_href ? <Button title="Review connection authority" kind="secondary" onPress={() => onNavigate(connection.source_href!)} /> : caps.can_manage_connections && connection.type === 'mentor_of' && connection.can_end ? <Button title={`End mentoring with ${connection.related_person.label}`} kind="secondary" disabled={writer.locked || !!edit} onPress={() => setEnding(connection)} /> : null}</View>)}{connections.data ? <Pagination page={connectionPage} total={connections.data.total} size={connections.data.page_size} onPage={setConnectionPage} /> : null}
      </Section>
      </View>
    </>}
  </Page>;
}

function ArchivePerson({ schoolId, person, writer, onClose }: { schoolId: string; person: PersonDetail; writer: Writer; onClose(): void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  return <Section title="Archive person">
    <Notice message="Archive an unused directory entry. People linked to campus operations must first be managed through their owning records." />
    <Field label="Reason" placeholder="e.g. Duplicate unused entry" value={reason} onChangeText={setReason} maxLength={500} editable={!writer.locked} />
    {error ? <Notice tone="danger" message={error} /> : null}
    <Button title="Archive person" kind="secondary" disabled={writer.locked || reason.trim().length < 3} onPress={() => {
      try {
        void writer.run({ endpoint: `${rootOf(schoolId)}/participants/${encodeURIComponent(person.id)}/archive`, body: {
          expected_revision: person.revision, expected_label: person.label, reason: peopleReason(reason),
        }, serverKey: 'idempotency_key', source: { kind: 'person', sourceId: person.id, revision: person.revision } });
      } catch (cause) { setError(errorMessage(cause)); }
    }} />
    <Button title="Cancel" kind="secondary" disabled={writer.locked} onPress={onClose} />
  </Section>;
}
function PersonEditor({ schoolId, person, mode, writer, onClose }: { schoolId: string; person: PersonDetail; mode: 'name' | 'contact'; writer: Writer; onClose(): void }) {
  const [name, setName] = useState(person.label), [email, setEmail] = useState(person.profile?.contact_email ?? ''), [phone, setPhone] = useState(person.profile?.contact_phone ?? ''), [reason, setReason] = useState(''), [error, setError] = useState(''), [revision] = useState(person.revision);
  const [baseline] = useState({ name: person.label, email: person.profile?.contact_email ?? '', phone: person.profile?.contact_phone ?? '', reason: '' });
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, person.id, mode]), busy: writer.busy, dirty: peopleEditorHasChanges(baseline, { name, email, phone, reason }), onError: setError });
  async function save() { try { const body = { ...(mode === 'name' ? peopleNameFields(name) : peopleContact(email, phone)), expected_revision: revision, reason: peopleReason(reason) }; setError(''); if (await writer.run({ endpoint: `${rootOf(schoolId)}/participants/${encodeURIComponent(person.id)}${mode === 'contact' ? '/profile' : ''}`, method: 'PATCH', body, serverKey: 'idempotency_key', source: { kind: 'person', sourceId: person.id, revision } })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } }
  return <Section title={mode === 'name' ? 'Correct name' : 'Edit contact details'}>{mode === 'name' ? <Field label="Name" value={name} onChangeText={setName} maxLength={Math.max(150, person.label.length)} editable={!writer.locked} autoCapitalize="words" /> : <><Field label="Contact email (optional)" placeholder="name@example.com" value={email} onChangeText={setEmail} maxLength={254} keyboardType="email-address" editable={!writer.locked} /><Field label="Contact phone (optional)" placeholder="e.g. +91 98765 43210" value={phone} onChangeText={setPhone} maxLength={32} keyboardType="phone-pad" editable={!writer.locked} /></>}<Field label="Reason for change" value={reason} onChangeText={setReason} multiline maxLength={500} editable={!writer.locked} />{mode === 'name' && name.length > 150 ? <Notice tone="warning" message="The saved name is shown in full. A corrected name must have 150 characters or fewer." /> : null}<Notice message="This changes the campus person. Account identity, operational permissions and published snapshots are managed separately." />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Save correction" disabled={writer.locked || reason.trim().length < 3 || mode === 'name' && name.trim() === person.label} onPress={() => void save()} /><Button title="Cancel" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}

function CreatePerson({ schoolId, writer, onClose, onNavigate, onSelected }: { schoolId: string; writer: Writer; onClose(): void; onNavigate: Props['onNavigate']; onSelected?: (person: { id: string; label: string; revision: number }) => void }) {
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [phone, setPhone] = useState(''), [affiliation, setAffiliation] = useState<PeopleAffiliation | ''>('');
  const [check, setCheck] = useState<{ name: string; total: number; matches: Array<{ id: string; label: string; revision: number; affiliations: string[] }>; truncated: boolean } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, 'person-creation']), busy: writer.busy || busy, dirty: !!(name || email || phone || affiliation), onError: setError });
  async function review() { setBusy(true); setError(''); try { const context = captureApiContext(); const fields = peopleNameFields(name); peopleContact(email, phone); const result = await apiFetch<{ results: Array<{ row_id: string; name: string; total: number; matches: NonNullable<typeof check>['matches']; truncated: boolean }> }>(`${rootOf(schoolId)}/participants/name-check`, { method: 'POST', body: JSON.stringify({ names: [{ row_id: 'native-person', name: fields.first_name }] }) }); context.assertCurrent(); const row = result.results.find(item => item.row_id === 'native-person' && item.name === fields.first_name); if (!row) throw new Error('The name check was incomplete. Review again.'); setCheck(row); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  async function save() { try { if (!check || check.name !== name.trim()) throw new Error('Review the current name first.'); const contact = peopleContact(email, phone); if (await writer.run({ endpoint: `${rootOf(schoolId)}/participants`, body: { ...peopleNameFields(name), ...(contact.contact_email ? { contact_email: contact.contact_email } : {}), ...(contact.contact_phone ? { contact_phone: contact.contact_phone } : {}), ...(affiliation ? { affiliation } : {}) }, serverKey: 'idempotency_key' })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } }
  async function useExisting(match: NonNullable<typeof check>['matches'][number]) { const context = captureApiContext(); setBusy(true); try { const current = await apiFetch<PersonDetail>(`${rootOf(schoolId)}/participants/${encodeURIComponent(match.id)}`); context.assertCurrent(); if (current.id !== match.id || current.revision !== match.revision) throw new Error('This person changed. Review the name matches again before choosing them.'); editor.complete(() => { if (onSelected) onSelected({ id: current.id, label: current.label, revision: current.revision }); else onNavigate(`/areas/people/participants/${encodeURIComponent(current.id)}`); }); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  return <Section title="Add a campus person"><Field label="Name" placeholder="e.g. Priya Sharma" value={name} onChangeText={value => { setName(value); setCheck(null); }} autoCapitalize="words" maxLength={150} editable={!writer.locked && !busy} /><Field label="Contact email (optional)" placeholder="name@example.com" value={email} onChangeText={setEmail} maxLength={254} keyboardType="email-address" editable={!writer.locked && !busy} /><Field label="Contact phone (optional)" placeholder="e.g. +91 98765 43210" value={phone} onChangeText={setPhone} maxLength={32} keyboardType="phone-pad" editable={!writer.locked && !busy} /><Notice message="A person can participate without enrollment or an app account. A descriptive connection does not grant authority." /><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(['', 'learner', 'worker', 'guardian', 'contractor', 'visitor', 'other'] as const).map(value => <Button key={value || 'none'} title={value ? peopleAffiliationLabel(value) : 'No label'} kind={affiliation === value ? 'primary' : 'secondary'} disabled={writer.locked || busy} onPress={() => setAffiliation(value)} />)}</View>{error ? <Notice tone="danger" message={error} /> : null}{!check ? <Button title="Review name" disabled={writer.locked || !name.trim()} busy={busy} onPress={() => void review()} /> : <><Notice message={check.total ? `${countLabel(check.total, 'person', 'people')} ${check.total === 1 ? 'has' : 'have'} this name. Review an existing person or explicitly create a separate person.` : 'No matching campus name was found. This check does not establish identity.'} />{check.matches.map(match => <Row key={match.id} title={match.label} detail={[...new Set(match.affiliations.map(peopleAffiliationLabel))].join(' · ') || 'Campus person'} onPress={() => !writer.locked && !busy && void useExisting(match)} />)}{check.truncated ? <Notice message="Only five matches are shown. Search People to review the remaining matches." /> : null}<Button title={check.total ? 'Create a separate person' : 'Create person'} disabled={writer.locked || busy} onPress={() => check.total ? Alert.alert('Create a separate campus person?', 'Existing name matches will remain separate. An identical name does not establish identity.', [{ text: 'Review matches', style: 'cancel' }, { text: 'Create separate person', onPress: () => void save() }]) : void save()} /></>}<Button title="Cancel" kind="secondary" disabled={writer.locked || busy} onPress={() => editor.leave(onClose)} /></Section>;
}

function PersonPicker({ schoolId, selected, onChange, excludeId, multiple = false, disabled = false }: { schoolId: string; selected: Record<string, string>; onChange(value: Record<string, string>): void; excludeId?: string; multiple?: boolean; disabled?: boolean }) {
  const [draft, setDraft] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const result = useApi<PeoplePage<Person>>(`${rootOf(schoolId)}/participants?${new URLSearchParams({ search, page: String(page) })}`);
  return <><Field label="Find a campus person" value={draft} onChangeText={setDraft} maxLength={80} editable={!disabled} onSubmitEditing={() => { setSearch(draft.trim()); setPage(1); }} /><Button title="Find people" kind="secondary" disabled={disabled} onPress={() => { setSearch(draft.trim()); setPage(1); }} /><Notice message={`${Object.keys(selected).length} selected across all pages${!multiple && Object.values(selected)[0] ? ` · ${Object.values(selected)[0]}` : ''}`} />{result.isPending ? <Loading /> : result.isError ? <Empty title="People could not load" message={result.error.message} onRetry={() => void result.refetch()} /> : <>{result.data?.results.filter(person => person.id !== excludeId).map(person => <Button key={person.id} title={`${selected[person.id] ? 'Selected: ' : ''}${person.label}`} kind={selected[person.id] ? 'primary' : 'secondary'} disabled={disabled} onPress={() => { const next = multiple ? { ...selected } : {}; if (selected[person.id]) delete next[person.id]; else next[person.id] = person.label; onChange(next); }} />)}{result.data ? <Pagination page={page} total={result.data.total} size={result.data.page_size} onPage={setPage} /> : null}</>}</>;
}

function ConnectionEditor({ schoolId, person, connection, writer, onClose }: { schoolId: string; person: PersonDetail; connection?: Connection; writer: Writer; onClose(): void }) {
  const [selected, setSelected] = useState<Record<string, string>>({}), [start, setStart] = useState(''), [end, setEnd] = useState(''), [reason, setReason] = useState(''), [error, setError] = useState('');
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, person.id, connection?.id ?? 'new-mentor']), busy: writer.busy, dirty: !!(Object.keys(selected).length || start || end || reason), onError: setError });
  async function save() { try { const reasonValue = peopleReason(reason); if (connection) { if (!isPeopleDate(end) || connection.starts_on && end < connection.starts_on) throw new Error('Choose a valid last day on or after the connection starts.'); } else if (Object.keys(selected).length !== 1) throw new Error('Choose one person to mentor.'); const body = connection ? { expected_revision: connection.revision, ends_on: end, reason: reasonValue } : { type: 'mentor_of', target_person_id: Object.keys(selected)[0], ...peopleDates(start, end), reason: reasonValue }; if (await writer.run({ endpoint: connection ? `${rootOf(schoolId)}/connections/${encodeURIComponent(connection.id)}` : `${rootOf(schoolId)}/participants/${encodeURIComponent(person.id)}/connections`, method: connection ? 'PATCH' : 'POST', body, serverKey: 'idempotency_key', ...(connection ? { source: { kind: 'person_connection', sourceId: connection.id, revision: connection.revision } } : {}) })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } }
  return <Section title={connection ? 'End mentoring connection' : 'Add mentoring connection'}><Notice message={connection ? `End the link with ${connection.related_person.label}; earlier history remains available.` : `${person.label} will mentor the selected person. This descriptive link does not grant access or responsibility.`} />{!connection ? <><PersonPicker schoolId={schoolId} selected={selected} onChange={setSelected} excludeId={person.id} disabled={writer.locked} /><Field label="Starts on (YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={start} onChangeText={setStart} editable={!writer.locked} maxLength={10} /></> : null}<Field label={connection ? 'Last day (YYYY-MM-DD)' : 'Last day (optional, YYYY-MM-DD)'} value={end} onChangeText={setEnd} editable={!writer.locked} maxLength={10} /><Field label="Reason" value={reason} onChangeText={setReason} editable={!writer.locked} multiline maxLength={500} />{error ? <Notice tone="danger" message={error} /> : null}<Button title={connection ? 'End connection' : 'Save mentoring connection'} disabled={writer.locked || reason.trim().length < 3} onPress={() => void save()} /><Button title="Cancel" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}

function GuardianEditor({ schoolId, person, writer, onClose }: { schoolId: string; person: PersonDetail; writer: Writer; onClose(): void }) {
  const [original] = useState(person);
  const learner = original.source_profiles?.find(source => source.kind === 'learning');
  const [selected, setSelected] = useState<Record<string, string>>({}), [relationship, setRelationship] = useState<'guardian' | 'mother' | 'father'>('guardian'), [primary, setPrimary] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, person.id, 'guardian']), busy: writer.busy || busy, dirty: !!(Object.keys(selected).length || relationship !== 'guardian' || primary), onError: setError });
  async function save() { setBusy(true); setError(''); try { const context = captureApiContext(); const selectedId = Object.keys(selected)[0]; if (!selectedId) throw new Error('Choose a campus person.'); const other = await apiFetch<PersonDetail>(`${rootOf(schoolId)}/participants/${encodeURIComponent(selectedId)}`); context.assertCurrent(); if (other.id !== selectedId) throw new Error('The selected person could not be verified.'); const studentId = learner?.id ?? other.source_profiles?.find(source => source.kind === 'learning')?.id; if (!studentId) throw new Error('The selected person has no learner record. Complete enrollment before linking this contact.'); const guardian = learner ? other : original; if (await writer.run({ endpoint: '/api/v1/people/guardian-links', body: { school_id: schoolId, student_id: studentId, person: { id: guardian.id, expected_revision: guardian.revision }, relationship, is_primary: primary }, serverKey: 'idempotency_key', source: { kind: 'person', sourceId: guardian.id, revision: guardian.revision } })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  return <Section title="Add family connection"><Notice message={learner ? `Choose a guardian for ${person.label}. Contact relationship, leave signing, collection authority and app access are separate.` : `Record ${person.label} as guardian of an enrolled learner. This adds no leave-signing, collection or app authority.`} /><PersonPicker schoolId={schoolId} selected={selected} onChange={setSelected} excludeId={person.id} disabled={writer.locked || busy} /><View style={{ gap: 8 }}>{(['guardian', 'mother', 'father'] as const).map(value => <Button key={value} title={value} kind={relationship === value ? 'primary' : 'secondary'} disabled={writer.locked || busy} onPress={() => setRelationship(value)} />)}</View><Button title={primary ? 'Primary contact: yes' : 'Primary contact: no'} kind="secondary" disabled={writer.locked || busy} onPress={() => setPrimary(!primary)} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Save family connection" busy={busy} disabled={writer.locked || !Object.keys(selected).length} onPress={() => void save()} /><Button title="Cancel" kind="secondary" disabled={writer.locked || busy} onPress={() => editor.leave(onClose)} /></Section>;
}

function GroupProfile({ href, onNavigate, schoolId, writer: sourceWriter, id }: ContextProps & { id: string }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const query = queryOf(href), kind = query.get('group_kind') ?? query.get('kind') ?? 'participation', page = pageOf(query.get('group_page')), native = kind === 'class' || kind === 'organization';
  const base = rootOf(schoolId), group = useApi<GroupDetail>(native ? `${base}/group-catalogue/${kind}/${encodeURIComponent(id)}?page=${page}` : `${base}/participation-groups/${encodeURIComponent(id)}?page=${page}`);
  const [showHistory, setShowHistory] = useState(false), [historyPage, setHistoryPage] = useState(1);
  const history = useApi<PeoplePage<{ id: string; label: string; starts_on: string; ends_on: string | null; revision: number }>>(!native && showHistory && group.isSuccess ? `${base}/participation-groups/${encodeURIComponent(id)}/history?page=${historyPage}` : null);
  const current = peopleEditorCanRetain(group.data, group.error) ? group.data : undefined, edit = query.get('edit'), close = () => onNavigate(hrefWith(href, { edit: '' }));
  const writer = usePeopleSourceWriter(sourceWriter, !!group.error || !current);
  return <Page title={current?.name ?? 'Group'} subtitle={current ? countLabel(current.member_count, 'member') : 'Campus group'} refreshing={group.isRefetching} onRefresh={() => void group.refetch()}>
    <ScreenBack title={isAcademicSetupReturn(href) ? 'Academic setup' : 'Back to groups'}
      preferFallback={isAcademicSetupReturn(href)} fallbackHref={isAcademicSetupReturn(href) ? academicSetupStartHref : '/areas/people/participants?view=groups'} /><Pending writer={writer} onNavigate={onNavigate} />
    {group.isPending ? <Loading /> : !current ? <Empty title="Group unavailable" message={group.error?.message} onRetry={() => void group.refetch()} /> : <>
      {group.error ? <><Notice tone="warning" message="The latest group could not refresh. Your edits are kept; saving is paused until the source is confirmed." /><ControlButton title="Retry group refresh" onPress={() => void group.refetch()} /></> : null}
      {current.programme_intake ? <Facts items={[
        { label: 'Programme', value: current.programme_intake.programme_name },
        { label: 'Intake', value: current.programme_intake.intake_label },
        ...(current.programme_intake.campus_name ? [{ label:'Campus',value:current.programme_intake.campus_name }] : []),
        ...(current.programme_intake.intake_window ? [{ label:'Intake window',value:intakeWindowLabel(current.programme_intake.intake_window, locale) }] : []),
        ...(current.programme_intake.starting_stage ? [{ label: 'Starting stage', value: current.programme_intake.starting_stage }] : []),
      ]} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{!native && current.capabilities?.can_manage && !edit ? <ControlButton title={current.programme_intake && !current.member_count ? 'Add members' : 'Edit dated members'} disabled={writer.locked} onPress={() => onNavigate(hrefWith(href, { edit: 'members' }))} /> : null}{current.source_href ? <ControlButton title="Open group source" onPress={() => onNavigate(current.source_href!)} /> : null}</View>
      {native && current.parent ? <Facts items={[{ label: 'Parent group', value: current.parent.name }]} /> : null}
      {!native && current.capabilities?.can_manage && edit === 'members' ? <GroupEditor schoolId={schoolId} group={current} writer={writer} onClose={close} /> : !native && current.capabilities?.can_manage && edit === 'parent' ? <GroupParentEditor schoolId={schoolId} group={current} writer={writer} onClose={close} /> : null}
      <Section title="Members">{current.members.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{current.members.map((member, index) => <Row key={member.person_id} variant="plain" separator={index > 0} title={member.label} detail={member.starts_on ? `From ${member.starts_on}${member.ends_on ? ` to ${member.ends_on}` : ''}` : undefined} attentionHref={`/areas/people/participants/${encodeURIComponent(member.person_id)}`} onPress={() => onNavigate(`/areas/people/participants/${encodeURIComponent(member.person_id)}`)} />)}</View></ListGroup> : <Empty title="No members on this page" />}<Pagination page={page} total={current.total} size={current.page_size} onPage={next => onNavigate(hrefWith(href, { group_page: String(next) }))} /></Section>
      {!native ? <>
        <Section title="Structure"><Facts items={[{ label: 'Parent group', value: current.parent ? `${current.parent.name}${current.parent.starts_on ? ` · From ${current.parent.starts_on}` : ''}` : 'No parent group' }]} />{current.capabilities?.can_manage && !edit ? <ControlButton title="Change group structure" disabled={writer.locked} onPress={() => onNavigate(hrefWith(href, { edit: 'parent' }))} /> : null}{current.parent_history?.length ? <Disclosure title="Structure history">{current.parent_history.map(item => <Row key={item.id} variant="plain" title={item.parent_name ?? 'No parent'} detail={`${item.starts_on}${item.ends_on ? ` to ${item.ends_on}` : ' onwards'}`} />)}</Disclosure> : null}</Section>
        <ControlButton title={showHistory ? 'Hide membership history' : 'Membership history'} onPress={() => setShowHistory(!showHistory)} />
        {showHistory ? <Section title="Membership history">{history.isPending ? <Loading /> : history.isError ? <Empty title="History unavailable" message={history.error.message} onRetry={() => void history.refetch()} /> : <ListGroup><View style={{ paddingHorizontal: 16 }}>{history.data?.results.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={item.label} detail={`${item.starts_on}${item.ends_on ? ` to ${item.ends_on}` : ' onwards'}`} />)}</View></ListGroup>}{history.data ? <Pagination page={historyPage} total={history.data.total} size={history.data.page_size} onPage={setHistoryPage} /> : null}</Section> : null}
      </> : null}
      <InfoDisclosure title="About group membership"><Notice message="Membership describes a connection. Operational authority and app access are managed separately. Published activities retain their captured roster until a plan change is published." /></InfoDisclosure>
    </>}
  </Page>;
}

function intakeWindowLabel(window: AcademicIntakeWindow, locale?: string | null) {
  return academicCalendarChoiceLabel(window) + '\n' +
    workspaceDateLabel(window.starts_on, { locale }) + ' – ' + workspaceDateLabel(window.ends_on, { locale });
}

function ProgrammeIntakeFields({ schoolId, writer, onNavigate }: Pick<ContextProps, 'schoolId' | 'writer' | 'onNavigate'>) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const programmes = useApi<AcademicProgrammeCatalogue>('/api/v1/learning/offerings/programmes/?include_intake=1', { staleTime:0 });
  const [programmeId, setProgrammeId] = useState(''), [intake, setIntake] = useState(''), [stage, setStage] = useState('');
  const [campusId, setCampusId] = useState(''), [selectedCalendar, setSelectedCalendar] = useState<string>(), [periodId, setPeriodId] = useState('');
  const [review, setReview] = useState<{ selection: ProgrammeIntakeSelection; programme: string; campus?: string; window?: AcademicIntakeWindow }>();
  const [submitted, setSubmitted] = useState(false), [error, setError] = useState('');
  const guard = usePeopleEditorGuard({ source: schoolId + ':programme-intake', busy: writer.busy,
    dirty: !writer.action && !submitted && !!(programmeId || intake || stage || campusId || periodId), onError: setError });
  if (programmes.isPending) return <Loading />;
  const catalogue = programmes.isSuccess && !programmes.isError && programmes.data?.school_id === schoolId ? programmes.data : null;
  if (!catalogue) return <Empty title="Programme access could not be confirmed" message={programmes.error?.message} onRetry={() => void programmes.refetch()} />;
  if (!catalogue.programmes.length) return <><Empty title="Add a programme first" />
    <Button title="Add programme" onPress={() => onNavigate('/areas/messages/assignments?view=programmes&programme=new&from_academic_start=1&then=intake')} />
  </>;
  if (writer.action) return null;
  const programme = catalogue.programmes.find(item => item.id === programmeId);
  const references = catalogue.intake_references;
  const campus = references?.campuses.find(item => item.id === campusId);
  const suggested = suggestAcademicCalendar(campus?.default_calendar_id,programme?.default_calendar_id);
  const calendarId = selectedCalendar ?? suggested.calendarId ?? '';
  const periods = references?.periods.filter(item => item.calendar_id === calendarId) ?? [];
  const period = periods.find(item => item.id === periodId);
  const staleSelection = !!(campusId && !campus || periodId && !period);
  const staleReview = !!(review?.window && (review.window.id !== period?.id || review.window.revision !== period.revision));
  const disabled = writer.locked || !programme || !intake.trim() || staleSelection || staleReview;
  const resetCalendar = () => { setSelectedCalendar(undefined); setPeriodId(''); };
  const calendarName = (id: string | null | undefined) => catalogue.named_calendars?.find(item => item.id === id)?.name;

  if (review) {
    const { selection } = review;
    return <>
      <Facts items={[{ label:'Programme',value:review.programme }, { label:'Intake',value:selection.intake_label },
        ...(review.campus ? [{label:'Campus',value:review.campus}] : []),
        ...(review.window ? [{label:'Intake window',value:intakeWindowLabel(review.window, locale)}] : []),
        ...(selection.starting_stage ? [{label:'Starting stage',value:selection.starting_stage}] : [])]} />
      {staleSelection || staleReview ? <Notice tone="warning" message="The campus or intake window changed. Edit the details and review the current selection." /> : null}
      <Notice message="Add members after saving. People join courses through their own enrolments." />
      <Button title="Create intake" disabled={disabled} busy={writer.busy} onPress={() => {
        if (disabled) return;
        setSubmitted(true);
        void writer.run({ endpoint: programmeIntakeEndpoint(schoolId), serverKey:'idempotency_key', replayPolicy:'same_request',
          body:{name:selection.intake_label,programme_intake:selection} }).then(saved => { if (!saved) setSubmitted(false); });
      }} />
      <ControlButton title="Keep editing" disabled={writer.locked} onPress={() => setReview(undefined)} />
    </>;
  }

  return <>
    <ChoiceMenu label="Programme" showLabel value={programmeId}
      options={[{value:'',label:'Choose a programme'}, ...catalogue.programmes.map(item => ({value:item.id,label:item.name}))]}
      disabled={writer.locked} onChange={value => {setProgrammeId(value);resetCalendar();}} />
    <Field label="Intake name" placeholder="e.g. September 2026 intake" value={intake} onChangeText={setIntake} editable={!writer.locked} maxLength={100} />
    <Field label="Starting stage · optional" placeholder="e.g. Year 1" value={stage} onChangeText={setStage} editable={!writer.locked} maxLength={100} />
    {references?.campuses.length ? <ChoiceMenu label="Campus · optional" showLabel wrapSelectedLabel value={campusId}
      options={[{value:'',label:'No specific campus'}, ...references.campuses.map(item => ({value:item.id,label:item.name}))]}
      disabled={writer.locked} onChange={value => {setCampusId(value);resetCalendar();}} /> : null}
    {programme && references && catalogue.named_calendars?.length ? <Section title="Intake window · optional">
      {suggested.conflict ? <Notice variant="plain" message={
        `${programme.name} uses ${calendarName(programme.default_calendar_id)}. ${campus?.name} uses ${calendarName(campus?.default_calendar_id)}. Choose the calendar for this intake window.`
      } /> : null}
      <ChoiceMenu label="Academic calendar" showLabel wrapSelectedLabel value={calendarId}
        options={[{value:'',label:'Choose a named calendar'}, ...catalogue.named_calendars.map(item => ({value:item.id,label:item.name}))]}
        disabled={writer.locked} onChange={value => {setSelectedCalendar(value);setPeriodId('');}} />
      {calendarId ? periods.length ? <ChoiceMenu label="Intake window" showLabel wrapSelectedLabel value={periodId}
        options={[{value:'',label:'No intake window'}, ...periods.map(item => ({value:item.id,label:intakeWindowLabel(item, locale).replace('\n',' · ')}))]}
        disabled={writer.locked} onChange={setPeriodId} />
        : <Notice variant="plain" message="This calendar has no active intake windows." /> : null}
    </Section> : null}
    {staleSelection ? <Notice tone="warning" message="Choose a current campus or intake window." /> : null}
    {error ? <Notice tone="warning" message={error} /> : null}
    <Button title="Review intake" disabled={disabled} onPress={() => {
      if (!programme || disabled) return;
      setReview({programme:programme.name,campus:campus?.name,window:period,selection:{
        programme_id:programme.id,intake_label:intake.trim(),starting_stage:stage.trim() || null,
        ...(campus ? {campus_id:campus.id} : {}),
        ...(period ? {intake_period_id:period.id,intake_period_revision:period.revision} : {}),
      }});
    }} />
    <ControlButton title="Cancel" disabled={writer.locked} onPress={() => guard.leave(() => onNavigate(academicSetupStartHref))} />
  </>;
}

function GroupEditor({ schoolId, group, writer, onClose }: { schoolId: string; group?: GroupDetail; writer: Writer; onClose(): void }) {
  const [name, setName] = useState(''), [start, setStart] = useState(''), [end, setEnd] = useState(''), [error, setError] = useState('');
  const [revision] = useState(group?.revision);
  const [selected, setSelected] = useState<Record<string, string>>(() => Object.fromEntries((group?.member_ids ?? []).map(id => [id, group?.members.find(item => item.person_id === id)?.label ?? 'Campus person'])));
  const completeSelection = !group || !!group.member_ids && group.member_ids.length === group.member_count;
  const [baseline] = useState(() => ({ name: '', start: '', end: '', members: [...(group?.member_ids ?? [])].sort() }));
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, group?.id ?? 'new-group', 'members']), busy: writer.busy, dirty: peopleEditorHasChanges(baseline, { name, start, end, members: Object.keys(selected).sort() }), onError: setError });
  async function save() { try { if (!completeSelection) throw new Error('The full membership was not returned. Refresh before editing; current members will not be silently removed.'); const person_ids = peopleMemberIds(Object.keys(selected)); if (!isPeopleDate(start)) throw new Error('Choose a valid start date.'); if (!group && !name.trim()) throw new Error('Enter a group name.'); const body = group ? { person_ids, effective_on: start, expected_revision: revision } : { name: name.trim(), person_ids, ...peopleDates(start, end) }; if (await writer.run({ endpoint: `${rootOf(schoolId)}/participation-groups${group ? `/${encodeURIComponent(group.id)}/members` : ''}`, method: group ? 'PATCH' : 'POST', body, serverKey: 'idempotency_key', ...(group ? { source: { kind: 'participation_group', sourceId: group.id, revision: revision! } } : {}) })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } }
  return <Section title={group ? 'Edit dated group members' : 'Create reusable group'}>{!completeSelection ? <Notice tone="danger" message="The complete saved membership is unavailable. Editing is blocked to prevent removing people from unseen pages." /> : null}{!group ? <Field label="Group name" value={name} onChangeText={setName} editable={!writer.locked} maxLength={150} /> : null}<Field label={group ? 'Change from (YYYY-MM-DD)' : 'Membership starts (YYYY-MM-DD)'} value={start} onChangeText={setStart} editable={!writer.locked} maxLength={10} />{!group ? <Field label="Last day (optional, YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={end} onChangeText={setEnd} editable={!writer.locked} maxLength={10} /> : null}<PersonPicker schoolId={schoolId} selected={selected} onChange={setSelected} multiple disabled={writer.locked || !completeSelection} /><Notice message="A reusable group does not enroll people or grant app permissions. Earlier memberships and published rosters remain recorded. Keep at least one member." />{error ? <Notice tone="danger" message={error} /> : null}<Button title={group ? 'Save dated membership' : 'Create group'} disabled={writer.locked || !completeSelection || !Object.keys(selected).length || !start} onPress={() => void save()} /><Button title="Cancel" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}

function GroupParentEditor({ schoolId, group, writer, onClose }: { schoolId: string; group: GroupDetail; writer: Writer; onClose(): void }) {
  const [parent, setParent] = useState(group.parent?.id ?? ''), [parentName, setParentName] = useState(group.parent?.name ?? ''), [draft, setDraft] = useState(''), [search, setSearch] = useState(''), [page, setPage] = useState(1), [date, setDate] = useState(''), [reason, setReason] = useState(''), [error, setError] = useState(''), [revision] = useState(group.revision);
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, group.id, 'parent']), busy: writer.busy, dirty: parent !== (group.parent?.id ?? '') || !!date || !!reason, onError: setError });
  const choices = useApi<PeoplePage<{ id: string; name: string }>>(`${rootOf(schoolId)}/participation-groups?${new URLSearchParams({ search, page: String(page) })}`);
  async function save() { try { if (!isPeopleDate(date)) throw new Error('Choose a valid effective date.'); if (parent === group.id) throw new Error('A group cannot contain itself.'); if (await writer.run({ endpoint: `${rootOf(schoolId)}/participation-groups/${encodeURIComponent(group.id)}/parent`, body: { parent_group_id: parent || null, effective_on: date, reason: peopleReason(reason), expected_revision: revision }, serverKey: 'idempotency_key', source: { kind: 'participation_group', sourceId: group.id, revision } })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } }
  return <Section title="Change group structure"><Notice message={`Selected parent: ${parentName || 'No parent'}. Containment describes structure; it does not include subgroup members or grant authority.`} /><Button title="No parent group" kind="secondary" disabled={writer.locked} onPress={() => { setParent(''); setParentName(''); }} /><Field label="Find a parent group" value={draft} onChangeText={setDraft} maxLength={80} editable={!writer.locked} /><Button title="Find groups" kind="secondary" disabled={writer.locked} onPress={() => { setSearch(draft.trim()); setPage(1); }} />{choices.isPending ? <Loading /> : choices.isError ? <Empty title="Groups unavailable" message={choices.error.message} onRetry={() => void choices.refetch()} /> : <>{choices.data?.results.filter(item => item.id !== group.id).map(item => <Button key={item.id} title={item.name} kind={parent === item.id ? 'primary' : 'secondary'} disabled={writer.locked} onPress={() => { setParent(item.id); setParentName(item.name); }} />)}{choices.data ? <Pagination page={page} total={choices.data.total} size={choices.data.page_size} onPage={setPage} /> : null}</>}<Field label="Effective from (YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={date} onChangeText={setDate} maxLength={10} editable={!writer.locked} /><Field label="Reason" value={reason} onChangeText={setReason} maxLength={500} multiline editable={!writer.locked} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Save group structure" disabled={writer.locked || !date || reason.trim().length < 3} onPress={() => void save()} /><Button title="Cancel" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}

function AppInvitation({ schoolId, person, writer, onClose }: { schoolId: string; person: PersonDetail; writer: Writer; onClose(): void }) {
  const [email, setEmail] = useState(''), [error, setError] = useState('');
  const pending = person.pending_invitation;
  const path = pending ? `/api/v1/schools/${encodeURIComponent(schoolId)}/invitations/${encodeURIComponent(pending.id)}/` : null;
  const invitation = useApi<Invitation>(path), current = invitation.data;
  const verified = current && current.id === pending?.id && current.person_id === person.id && current.school_id === schoolId;
  const status = current ? invitationStatus(current) : pending?.state ?? '';
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, person.id, 'app-invitation']), busy: writer.busy, dirty: !pending && !!email, onError: setError });
  async function invite() { try { const address = peopleContact(email, '').contact_email.toLowerCase(); if (!address) throw new Error('Enter the recipient email.'); if (await writer.run({ endpoint: `/api/v1/schools/${encodeURIComponent(schoolId)}/invitations/`, body: { email: address, role: 'member', person_id: person.id }, serverKey: 'idempotency_key' })) editor.complete(onClose); } catch (cause) { setError(errorMessage(cause)); } }
  async function manage(action: 'resend' | 'revoke') { if (!verified || !path) return; if (await writer.run({ endpoint: `${path}${action}/`, body: {}, serverKey: null, replayPolicy: 'inspect_only' })) { await invitation.refetch(); } }
  async function copyJoinLink() {
    if (!verified || invitation.isError || status !== 'Pending' || writer.locked) return;
    try {
      const context = captureApiContext();
      const copied = await Clipboard.setStringAsync(invitationEntryLink(Platform.OS === 'web' ? window.location.origin : getApiOrigin(), current.email),
        { inputFormat: Clipboard.StringFormat.PLAIN_TEXT, android: { isSensitive: true } });
      context.assertCurrent();
      if (!copied) throw new Error('The join link could not be copied.');
      Alert.alert('Join link copied', 'The invited person enters the one-time code from their email.');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  return <Section title={pending ? 'App invitation' : 'Invite to app'}><Notice message="App access starts after the recipient accepts. Sending email does not establish acceptance or grant operational permissions." />{pending ? invitation.isPending ? <Loading /> : invitation.isError ? <Empty title="Invitation unavailable" message={invitation.error.message} onRetry={() => void invitation.refetch()} /> : !verified ? <Notice tone="danger" message="This invitation does not match the selected campus person. Refresh People before continuing." /> : <><Row title={status === 'Accepted' ? 'App account linked' : `Invitation ${status.toLowerCase()}`} detail={`${current.email}\nExpires ${new Date(current.expires_at).toLocaleString()}`} /><Notice message={current.delivery === 'queued' || current.delivery === 'sending' ? 'Email delivery is in progress.' : current.delivery === 'email_accepted' ? 'The email provider accepted the invitation email. Recipient acceptance is separate.' : current.delivery === 'failed' ? 'Email delivery failed. Review the address before resending.' : current.delivery === 'unknown' ? 'Email delivery is unconfirmed. Check before resending.' : 'Check invitation delivery in the web app when a manual invitation handoff is needed.'} />{status === 'Pending' ? <Button title="Copy join link" kind="secondary" disabled={writer.locked} onPress={() => void copyJoinLink()} /> : null}{status === 'Pending' || status === 'Expired' ? <><Button title="Resend invitation email" disabled={writer.locked || current.delivery === 'queued' || current.delivery === 'sending'} onPress={() => Alert.alert('Resend invitation email?', `Send a new invitation email to ${current.email}?`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Resend', onPress: () => void manage('resend') }])} /><Button title="Revoke invitation" kind="danger" disabled={writer.locked} onPress={() => Alert.alert('Revoke this invitation?', 'This invitation will no longer activate app access.', [{ text: 'Keep invitation', style: 'cancel' }, { text: 'Revoke', style: 'destructive', onPress: () => void manage('revoke') }])} /></> : null}</> : <><Field label="Recipient email" placeholder="name@example.com" value={email} onChangeText={setEmail} keyboardType="email-address" maxLength={254} editable={!writer.locked} /><Button title="Send invitation" disabled={writer.locked || !email.trim()} onPress={() => Alert.alert('Send app invitation?', `Invite ${person.label} using ${email.trim()}?`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Send invitation', onPress: () => void invite() }])} /></>}{error ? <Notice tone="danger" message={error} /> : null}<Button title="Close" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}

function EnrollmentOptionsPicker({ options, selected, onChoose, disabled }: { options: EnrollmentOption[]; selected: string; onChoose(option: EnrollmentOption): void; disabled: boolean }) {
  const [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const filtered = options.filter(option => enrollmentChoiceLabel(option).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / 15)));
  return <><Field label="Find a class and term" value={search} onChangeText={value => { setSearch(value); setPage(1); }} editable={!disabled} maxLength={80} />{filtered.slice((currentPage - 1) * 15, currentPage * 15).map(option => <Button key={`${option.class_section_id}:${option.term_id}`} title={enrollmentChoiceLabel(option)} kind={selected === `${option.class_section_id}:${option.term_id}` ? 'primary' : 'secondary'} disabled={disabled} onPress={() => onChoose(option)} />)}{!filtered.length ? <Empty title="No matching class" /> : null}<Pagination page={currentPage} total={filtered.length} size={15} onPage={setPage} /></>;
}
function EnrollmentEditor({ schoolId, person, writer: sourceWriter, onNavigate, onClose }: { schoolId: string; person: PersonDetail; writer: Writer; onNavigate(href: string): void; onClose(): void }) {
  const options = useApi<{ results: EnrollmentOption[] }>(`/api/v1/people/enrollment-options?school_id=${encodeURIComponent(schoolId)}`);
  const writer = usePeopleSourceWriter(sourceWriter, !!options.error);
  const setup = useEnrollmentAcademicSetup(schoolId, options.isSuccess && !options.isError && !options.data.results.length);
  return <Section title={`Enroll ${person.label}`}>{options.error && peopleEditorCanRetain(options.data, options.error) ? <><Notice tone="warning" message="The latest class choices could not refresh. Your enrollment draft is kept; saving is paused." /><ControlButton title="Retry enrollment choices" onPress={() => void options.refetch()} /></> : null}{options.isPending ? <Loading /> : !peopleEditorCanRetain(options.data, options.error) ? <Empty title="Enrollment options unavailable" message={options.error?.message} onRetry={() => void options.refetch()} /> : !options.data?.results.length ? <><Notice message="Create an active term and class in Academic setup before enrollment." />{setup.available ? <ControlButton title="Open Academic setup" disabled={writer.locked} onPress={() => onNavigate('/more/setup/institution/academics')} /> : null}</> : <EnrollmentFormNative schoolId={schoolId} person={person} options={options.data!.results} writer={writer} onClose={onClose} />}</Section>;
}
function useEnrollmentReviewExpiry(schoolId: string) {
  const { user, environment } = useSession(), [expiredReviewId, setExpiredReviewId] = useState<string | null>(null);
  return {
    expired(review: { id: string; expires_at: string } | undefined) { return !!review && (expiredReviewId === review.id || environment.mode === 'live' && peopleReviewExpired(review.expires_at, Date.now())); },
    async check(review: { id: string; expires_at: string }, assertCurrent: () => void) {
      if (!user) throw new Error('Confirm your account before committing this review.');
      const expired = await checkNewPeopleReviewExpiry(review.expires_at, { actorId: user.id, schoolId, environment }, { assertCurrent, readSession: () => readCurrentSession() });
      assertCurrent(); setExpiredReviewId(expired ? review.id : null); return expired;
    },
  };
}
function EnrollmentFormNative({ schoolId, person, options, writer, onClose }: { schoolId: string; person: PersonDetail; options: EnrollmentOption[]; writer: Writer; onClose(): void }) {
  const { scopeKey } = useSession();
  const retained = usePeopleReview<EnrollmentReview>({ scopeKey, kind: 'enrollment_review', schoolId, personId: person.id }), expiry = useEnrollmentReviewExpiry(schoolId);
  const [basis] = useState(person), [admission, setAdmission] = useState(''), [birth, setBirth] = useState(''), [optionId, setOptionId] = useState(''), [roll, setRoll] = useState(''), [date, setDate] = useState(''), [busy, setBusy] = useState(false), [verified, setVerified] = useState(false), [error, setError] = useState('');
  const option = options.find(item => `${item.class_section_id}:${item.term_id}` === optionId), review = retained.saved?.review, expired = expiry.expired(review), blocked = writer.locked || busy || !retained.ready || retained.blocked, stale = review ? review.input.person.expected_revision !== person.revision : basis.revision !== person.revision;
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, person.id, 'enrollment']), busy: writer.busy || busy, dirty: !review && !!(admission || birth || optionId || roll || date), onError: setError });
  async function preview() { setBusy(true); setError(''); try { const context = captureApiContext(); if (!option) throw new Error('Choose a class and term.'); const body = enrollmentInput({ schoolId, personId: person.id, revision: basis.revision, admission, birth, enrolledOn: date, roll, option }); const result = await apiFetch<EnrollmentReview>('/api/v1/people/enrollment-reviews', { method: 'POST', body: JSON.stringify(body) }); context.assertCurrent(); if (!validatePeopleReview(result, 'enrollment_review', schoolId, person.id) || !Object.entries(body).every(([key, value]) => JSON.stringify(result.input[key as keyof typeof result.input]) === JSON.stringify(value))) throw new Error('The review did not match the exact submitted enrollment. Review the details again.'); await retained.retain(result); context.assertCurrent(); setVerified(false); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  async function commit() { const saved = retained.saved; if (!saved || !verified || stale || writer.locked || busy) return; setBusy(true); setError(''); try { const context = captureApiContext(); if (await expiry.check(saved.review, context.assertCurrent)) { setVerified(false); return; } context.assertCurrent(); const success = await writer.run({ endpoint: `/api/v1/people/enrollment-reviews/${encodeURIComponent(saved.review.id)}/commit`, body: {}, serverKey: 'review_id', source: { kind: 'enrollment_review', sourceId: saved.review.id, revision: 0, fingerprint: saved.fingerprint } }); context.assertCurrent(); if (success) { await retained.clear(context.assertCurrent); context.assertCurrent(); editor.complete(onClose); } } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  const calendarChoice = review && options.find(item => item.class_section_id === review.input.class_section_id && item.term_id === review.input.term_id);
  return <>{!retained.ready ? <Loading /> : null}{retained.error || error ? <Notice tone="danger" message={error || retained.error} /> : null}{stale ? <Notice tone="warning" message="This person changed after these details were opened. Return to the profile and review their current record before creating a new enrollment." /> : null}{review ? <Section title="Review enrollment">{expired ? <Notice tone="warning" message="This enrollment review expired. Your reviewed details are kept. Discard the review and request a fresh review before saving." /> : null}<Row title={person.label} detail={`Admission ${review.input.admission_number}\n${review.class_name} · ${calendarChoice ? enrollmentPeriodLabel(calendarChoice) : review.term_name} · Roll ${review.input.roll_number}\nEnrolled from ${review.input.enrolled_on}${review.input.date_of_birth ? `\nBirth date ${review.input.date_of_birth}` : ''}`} />{review.warnings.map(warning => <Notice key={warning} tone="warning" message={warning} />)}<Notice message={`Review expires ${new Date(review.expires_at).toLocaleString()}. The service rechecks current authority, identity, placement and expiry when saving. App access and attendance marks are not created.`} /><Button title={verified ? 'Details verified' : 'I have verified these enrollment details'} kind={verified ? 'primary' : 'secondary'} disabled={blocked || stale || expired} onPress={() => setVerified(!verified)} /><Button title="Confirm enrollment" disabled={blocked || stale || expired || !verified} onPress={() => void commit()} /><Button title="Discard pending review" kind="secondary" disabled={!!writer.action || busy || writer.busy} onPress={() => {
      const context = captureApiContext(); setBusy(true); setError('');
      void discardPeopleReview('enrollment-reviews', review.id, context.assertCurrent).then(async status => {
        if (status === 'committed') throw new Error('This enrollment already saved. Refresh the current record.');
        await retained.clear(context.assertCurrent); setVerified(false);
      }).catch(cause => setError(errorMessage(cause))).finally(() => setBusy(false));
    }} /></Section> : <><Field label="Admission number" value={admission} onChangeText={setAdmission} maxLength={64} editable={!blocked && !stale} autoCapitalize="characters" /><Field label="Birth date (optional, YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={birth} onChangeText={setBirth} maxLength={10} editable={!blocked && !stale} /><EnrollmentOptionsPicker options={options} selected={optionId} disabled={blocked || stale} onChoose={next => { setOptionId(`${next.class_section_id}:${next.term_id}`); setRoll(next.next_roll <= 32767 ? String(next.next_roll) : ''); setDate(next.today < next.starts_on ? next.starts_on : next.today > next.ends_on ? next.ends_on : next.today); }} /><Field label="Roll number" value={roll} onChangeText={setRoll} keyboardType="number-pad" maxLength={5} editable={!blocked && !stale} /><Field label="Enrolled from (YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={date} onChangeText={setDate} maxLength={10} editable={!blocked && !stale} /><Notice message="This attaches learning records to the same person. Add any family contact from Connections afterward; signing and collection authority remain separate." /><Button title="Review enrollment" disabled={blocked || stale || !option} onPress={() => void preview()} /></>}</>;
}
function EnrollmentRecord({ schoolId, person, studentId, writer: sourceWriter, onEditingChange, onClose }: { schoolId: string; person: PersonDetail; studentId: string; writer: Writer; onEditingChange(editing: boolean): void; onClose(): void }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const lifecycle = useApi<EnrollmentLifecycle>(`/api/v1/people/students/${encodeURIComponent(studentId)}/enrollment-lifecycle?school_id=${encodeURIComponent(schoolId)}`), options = useApi<{ results: EnrollmentOption[] }>(`/api/v1/people/enrollment-options?school_id=${encodeURIComponent(schoolId)}`);
  const [editing, setEditing] = useState(false);
  const writer = usePeopleSourceWriter(sourceWriter, !!lifecycle.error || !!options.error);
  const retainLifecycle = peopleEditorCanRetain(lifecycle.data, lifecycle.error), retainOptions = peopleEditorCanRetain(options.data, options.error);
  return <Section title="Enrollment">{lifecycle.isPending ? <Loading /> : !retainLifecycle || !lifecycle.data ? <Empty title="Enrollment unavailable" message={lifecycle.error?.message} onRetry={() => void lifecycle.refetch()} /> : <>{lifecycle.error || options.error ? <Notice tone="warning" message="The latest enrollment source could not refresh. Your edits are kept and saving is paused." /> : null}{lifecycle.error || options.error ? <ControlButton title="Retry enrollment source" onPress={() => { void lifecycle.refetch(); void options.refetch(); }} /> : null}{lifecycle.data.profile ? <Facts items={[
    { label: 'Admission ID', value: lifecycle.data.profile.admission_number },
    ...(lifecycle.data.profile.date_of_birth ? [{ label: 'Date of birth', value: workspaceDateLabel(lifecycle.data.profile.date_of_birth, { locale }) }] : []),
    ...(lifecycle.data.profile.blood_group ? [{ label: 'Blood group', value: lifecycle.data.profile.blood_group }] : []),
    ...(lifecycle.data.profile.emergency_contact ? [{ label: 'Emergency contact', value: lifecycle.data.profile.emergency_contact }] : []),
  ]} /> : null}{lifecycle.data.current ? <Row title={lifecycle.data.current.class_name} detail={`${lifecycle.data.current.term_name} · Roll ${lifecycle.data.current.roll_number}\nFrom ${workspaceDateLabel(lifecycle.data.current.enrolled_on, { locale })}`} status="Current enrollment" /> : <Notice message="There is no current enrollment. The learner identity and earlier records remain available." />}{lifecycle.data.current && !editing ? <Button title="Change enrollment" kind="secondary" disabled={writer.locked} onPress={() => { onEditingChange(true); setEditing(true); }} /> : null}{editing && lifecycle.data.current ? options.isPending ? <Loading /> : !retainOptions ? <Empty title="Classes could not load" message={options.error?.message} onRetry={() => void options.refetch()} /> : <EnrollmentChangeEditor schoolId={schoolId} person={person} studentId={studentId} current={lifecycle.data.current} today={lifecycle.data.today} options={options.data?.results ?? []} writer={writer} onClose={() => { setEditing(false); onEditingChange(false); }} onSaved={async () => { await lifecycle.refetch({ throwOnError: true }); setEditing(false); onEditingChange(false); }} /> : null}<Section title="Enrollment history">{lifecycle.data.history.map(item => <Row key={item.id} title={`${item.class_name} · ${item.term_name}`} status={item.effective_from && item.effective_from > lifecycle.data!.today ? 'Upcoming' : undefined} detail={`Roll ${item.roll_number} · From ${workspaceDateLabel(item.effective_from ?? item.enrolled_on, { locale })}${item.inactive_from ? ` · Previous placement ends before ${workspaceDateLabel(item.inactive_from, { locale })}` : ''}${item.exit_kind ? `\n${item.exit_kind.replaceAll('_', ' ')}${item.exit_reason ? ` · ${item.exit_reason}` : ''}` : ''}`} />)}</Section></>}</Section>;
}
function EnrollmentChangeEditor({ schoolId, person, studentId, current, today, options, writer, onClose, onSaved }: { schoolId: string; person: PersonDetail; studentId: string; current: EnrollmentHistory; today: string; options: EnrollmentOption[]; writer: Writer; onClose(): void; onSaved(): Promise<void> }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const { scopeKey } = useSession(), retained = usePeopleReview<EnrollmentChangeReview>({ scopeKey, kind: 'enrollment_change_review', schoolId, personId: person.id, studentId }), expiry = useEnrollmentReviewExpiry(schoolId);
  const [basis] = useState(current), [action, setAction] = useState<EnrollmentAction>('move_class'), [targetId, setTargetId] = useState(''), [roll, setRoll] = useState(''), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [verified, setVerified] = useState(false), [error, setError] = useState('');
  const targets = options.filter(option => option.term_id === basis.term_id && option.class_section_id !== basis.class_section_id), review = retained.saved?.review, expired = expiry.expired(review), stale = (review?.input.expected_enrollment_id ?? basis.id) !== current.id || (review?.input.expected_revision ?? basis.revision) !== current.revision, blocked = writer.locked || busy || !retained.ready || retained.blocked;
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, studentId, 'enrollment-change']), busy: writer.busy || busy, dirty: !review && (action !== 'move_class' || !!targetId || !!roll || !!reason), onError: setError });
  async function preview() { setBusy(true); setError(''); try { const context = captureApiContext(); const body = enrollmentChangeInput({ schoolId, current: basis, today, action, reason, target: targets.find(option => option.class_section_id === targetId), roll }); const result = await apiFetch<EnrollmentChangeReview>(`/api/v1/people/students/${encodeURIComponent(studentId)}/enrollment-change-reviews`, { method: 'POST', body: JSON.stringify(body) }); context.assertCurrent(); if (!validatePeopleReview(result, 'enrollment_change_review', schoolId, person.id, studentId) || !Object.entries(body).every(([key, value]) => JSON.stringify(result.input[key as keyof typeof result.input]) === JSON.stringify(value))) throw new Error('The impact review did not match this exact enrollment change.'); await retained.retain(result); context.assertCurrent(); setVerified(false); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  async function commit() { const saved = retained.saved; if (!saved || !verified || stale || writer.locked || busy) return; setBusy(true); setError(''); try { const context = captureApiContext(); if (await expiry.check(saved.review, context.assertCurrent)) { setVerified(false); return; } context.assertCurrent(); const success = await writer.run({ endpoint: `/api/v1/people/enrollment-change-reviews/${encodeURIComponent(saved.review.id)}/commit`, body: {}, serverKey: 'review_id', source: { kind: 'enrollment_change_review', sourceId: saved.review.id, revision: 0, fingerprint: saved.fingerprint } }); context.assertCurrent(); if (success) { await retained.clear(context.assertCurrent); context.assertCurrent(); editor.complete(onSaved); } } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }
  return <Section title="Review enrollment change">{expired ? <Notice tone="warning" message="This impact review expired. Your reviewed change is kept. Discard the review and request a fresh impact review before saving." /> : null}{retained.error || error ? <Notice tone="danger" message={error || retained.error} /> : null}{stale ? <Notice tone="warning" message="The current enrollment changed. Cancel and review the saved placement before proposing another change." /> : null}{review ? <><Row title={review.input.action === 'move_class' ? 'Move class' : review.input.action === 'withdraw' ? 'Withdraw' : 'Transfer out'} detail={`${review.current.class_name}${review.target ? ` → ${review.target.class_name}` : ''}\nEffective ${workspaceDateLabel(review.input.effective_on, { locale })}\n${review.input.reason}`} /><Notice tone="warning" message={`${review.impact.submitted_registers} submitted attendance registers return to draft. ${review.impact.assessments} upcoming assessment records and ${review.impact.transport_assignments + review.impact.departure_plans} transport/departure records remain connected. Review their owning areas when follow-up is needed.`} /><Notice message={`Previous attendance, results, fees and relationships remain in history. This does not revoke accounts, signing or collection authority. Review expires ${new Date(review.expires_at).toLocaleString()}.`} /><Button title={verified ? 'Impact reviewed' : 'I have reviewed the impact and reason'} kind={verified ? 'primary' : 'secondary'} disabled={blocked || stale || expired} onPress={() => setVerified(!verified)} /><Button title="Confirm enrollment change" disabled={blocked || stale || expired || !verified} onPress={() => void commit()} /><Button title="Discard pending review" kind="secondary" disabled={!!writer.action || busy || writer.busy} onPress={() => {
      const context = captureApiContext(); setBusy(true); setError('');
      void discardPeopleReview('enrollment-change-reviews', review.id, context.assertCurrent).then(async status => {
        if (status === 'committed') throw new Error('This enrollment already saved. Refresh the current record.');
        await retained.clear(context.assertCurrent); setVerified(false);
      }).catch(cause => setError(errorMessage(cause))).finally(() => setBusy(false));
    }} /></> : <><View style={{ gap: 8 }}>{(['move_class', 'withdraw', 'transfer_out'] as const).map(value => <Button key={value} title={value === 'move_class' ? 'Move to another class' : value === 'withdraw' ? 'Withdraw' : 'Transfer out'} kind={action === value ? 'primary' : 'secondary'} disabled={blocked || stale} onPress={() => setAction(value)} />)}</View>{action === 'move_class' ? <><EnrollmentOptionsPicker options={targets} selected={targets.find(option => option.class_section_id === targetId) ? `${targetId}:${basis.term_id}` : ''} disabled={blocked || stale} onChoose={option => { setTargetId(option.class_section_id); setRoll(option.next_roll <= 32767 ? String(option.next_roll) : ''); }} /><Field label="New roll number" placeholder="e.g. 12" value={roll} onChangeText={setRoll} keyboardType="number-pad" maxLength={5} editable={!blocked && !stale} />{!targets.length ? <Notice message="No other class is available in this term. Next-term promotion remains in its owning academic workflow." /> : null}</> : null}<Field label="Reason" value={reason} onChangeText={setReason} multiline maxLength={500} editable={!blocked && !stale} /><Notice message={`This change takes effect on the campus date ${workspaceDateLabel(today, { locale })}. Future changes are not scheduled by this action.`} /><Button title="Review impact" disabled={blocked || stale || reason.trim().length < 3} onPress={() => void preview()} /></>}<Button title="Cancel change" kind="secondary" disabled={writer.locked || busy} onPress={() => editor.leave(onClose)} /></Section>;
}
function WorkProfileEditor({ schoolId, person, writer, onClose }: { schoolId: string; person: PersonDetail; writer: Writer; onClose(): void }) {
  const refreshDepartments = useRefreshWorkDepartments(schoolId);
  const [basis] = useState(person), [code, setCode] = useState(''), [kind, setKind] = useState<WorkProfile['staff_kind']>('teaching'), [designation, setDesignation] = useState(''), [department, setDepartment] = useState<WorkDepartment>(null), [employment, setEmployment] = useState<WorkProfile['employment_type']>('unspecified'), [joined, setJoined] = useState(''), [error, setError] = useState('');
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, person.id, 'work-profile']), busy: writer.busy, dirty: !!(code || designation || department || joined || kind !== 'teaching' || employment !== 'unspecified'), onError: setError });
  const stale = basis.revision !== person.revision;
  async function save() {
    setError('');
    try {
      const context = captureApiContext();
      const selectedDepartment = workDepartmentInput(department);
      const body = workProfileInput(person.id, basis.revision, { code, kind, designation, department: selectedDepartment.department, employment, joined });
      const saved = await writer.run({ endpoint: `/api/v1/schools/${encodeURIComponent(schoolId)}/staff/profiles/`,
        body: { ...body, ...selectedDepartment }, serverKey: 'idempotency_key',
        source: { kind: 'person', sourceId: person.id, revision: basis.revision } });
      context.assertCurrent();
      if (!saved && selectedDepartment.organization_department) refreshDepartments();
    } catch (cause) { setError(errorMessage(cause)); }
  }
  return <Section title="Add work profile"><Notice message="Employment details attach to this same person. No invitation, account, role or operational permission is created." />{stale ? <Notice tone="warning" message="This person changed. Return to their current profile before adding employment details." /> : null}<Field label="Staff code" placeholder="e.g. ST-001" value={code} onChangeText={setCode} maxLength={40} editable={!writer.locked && !stale} /><Field label="Position" placeholder="e.g. Lab assistant" value={designation} onChangeText={setDesignation} maxLength={120} editable={!writer.locked && !stale} /><WorkDepartmentField schoolId={schoolId} value={department} onChange={setDepartment} disabled={writer.locked || stale} /><Section title="Team">{(['teaching', 'non_teaching'] as const).map(value => <Button key={value} title={value === 'teaching' ? 'Teaching' : 'Non-teaching'} kind={kind === value ? 'primary' : 'secondary'} disabled={writer.locked || stale} onPress={() => setKind(value)} />)}</Section><Section title="Employment">{(['unspecified', 'full_time', 'part_time', 'contract'] as const).map(value => <Button key={value} title={peopleEmploymentLabel(value)} kind={employment === value ? 'primary' : 'secondary'} disabled={writer.locked || stale} onPress={() => setEmployment(value)} />)}</Section><Field label="Joining date (optional, YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={joined} onChangeText={setJoined} maxLength={10} editable={!writer.locked && !stale} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Create work profile" disabled={writer.locked || stale || !code.trim() || designation.trim().length < 2} onPress={() => void save()} /><Button title="Cancel" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}
function WorkRecord({ schoolId, person, profileId, writer: sourceWriter, onEditingChange, onClose }: { schoolId: string; person: PersonDetail; profileId: string; writer: Writer; onEditingChange(editing: boolean): void; onClose(): void }) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const workspace = useApi<{ mode: 'admin' | 'staff'; profiles?: WorkProfile[]; onboarding_items?: WorkOnboardingItem[] }>(`/api/v1/schools/${encodeURIComponent(schoolId)}/staff/workspace/`), [editingId, setEditingId] = useState('');
  const writer = usePeopleSourceWriter(sourceWriter, !!workspace.error);
  const retainWorkspace = peopleEditorCanRetain(workspace.data, workspace.error);
  const profile = workspace.data?.profiles?.find(item => item.id === profileId && item.person_id === person.id), items = workspace.data?.onboarding_items?.filter(item => item.staff_profile_id === profileId) ?? [];
  return <Section title="Work profile">{workspace.isPending ? <Loading /> : !retainWorkspace || workspace.data?.mode !== 'admin' || !profile ? <Empty title="Work profile unavailable" message={workspace.error?.message ?? 'The service did not confirm management access to this exact person’s work record.'} onRetry={() => void workspace.refetch()} /> : <>{workspace.error ? <Notice tone="warning" message="The latest work record could not refresh. Your verification note is kept and saving is paused." /> : null}{workspace.error ? <ControlButton title="Retry work record" onPress={() => void workspace.refetch()} /> : null}<Row title={profile.designation} detail={`${profile.staff_code} · ${profile.staff_kind === 'teaching' ? 'Teaching' : 'Non-teaching'}\n${profile.department || 'Department not recorded'}\nEmployment: ${peopleEmploymentLabel(profile.employment_type)}${profile.joined_on ? ` · Joined ${workspaceDateLabel(profile.joined_on, { locale })}` : ''}`} status={workspaceStatusLabel(profile.status)} /><Notice message="Employment checks determine work eligibility. They do not assign responsibilities or grant app access." /><Section title="Employment checks">{!workspace.error && Array.isArray(workspace.data.onboarding_items) && !items.length ? <Empty title="No employment checks recorded" /> : null}{items.map(item => <View key={item.id}><Row title={item.label} detail={`${item.required ? 'Required check' : 'Optional'}${item.note ? `\n${item.note}` : ''}`} status={item.completed_at ? `Recorded ${new Date(item.completed_at).toLocaleString()}` : 'Not yet recorded'} />{editingId === item.id ? <WorkCheckEditor schoolId={schoolId} person={person} profile={profile} item={item} writer={writer} onClose={() => { setEditingId(''); onEditingChange(false); }} onSaved={async () => { await workspace.refetch({ throwOnError: true }); setEditingId(''); onEditingChange(false); }} /> : <Button title={`Review ${item.label.toLowerCase()}`} kind="secondary" disabled={writer.locked || !!editingId} onPress={() => { onEditingChange(true); setEditingId(item.id); }} />}</View>)}</Section><Notice message="Use the relevant workflow to change a position or contract, record a departure, or deactivate an account. Checks do not make these changes." /></>}</Section>;
}
function WorkCheckEditor({ schoolId, person, profile, item, writer, onClose, onSaved }: { schoolId: string; person: PersonDetail; profile: WorkProfile; item: WorkOnboardingItem; writer: Writer; onClose(): void; onSaved(): Promise<void> }) {
  const [basis] = useState(profile), [completed, setCompleted] = useState(!!item.completed_at), [note, setNote] = useState(item.note), [error, setError] = useState('');
  const [initial] = useState({ completed: !!item.completed_at, note: item.note });
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, profile.id, item.id]), busy: writer.busy, dirty: peopleEditorHasChanges(initial, { completed, note }), onError: setError });
  const stale = basis.revision !== profile.revision, accountUnknown = item.item_key === 'account_access' && completed && (person.account_state !== 'active' || person.has_account !== true);
  async function save() { setError(''); try { const context = captureApiContext(); if (await writer.run({ endpoint: `/api/v1/schools/${encodeURIComponent(schoolId)}/staff/profiles/${encodeURIComponent(profile.id)}/onboarding/`, method: 'PATCH', body: { item_id: item.id, completed, note: note.trim(), expected_revision: basis.revision }, replayPolicy: 'inspect_only', source: { kind: 'staff_profile', sourceId: profile.id, revision: basis.revision } })) { context.assertCurrent(); editor.complete(onSaved); } } catch (cause) { setError(errorMessage(cause)); } }
  return <Section title="Record verified check">{stale ? <Notice tone="warning" message="The work record changed. Cancel and review the current saved check." /> : null}<Button title={completed ? 'Check completed: yes' : 'Check completed: no'} kind="secondary" disabled={writer.locked || stale} onPress={() => setCompleted(!completed)} /><Field label="Verification note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} editable={!writer.locked && !stale} />{accountUnknown ? <Notice tone="warning" message="Active app access has not been confirmed for this person. Leave this optional check incomplete; the service verifies account access separately." /> : null}<Notice message="Record only checks you have verified. Changing a required check can change current work eligibility and future coverage arrangements; earlier records remain retained." />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Save verified check" disabled={writer.locked || stale || accountUnknown} onPress={() => Alert.alert('Record this verified check?', `${item.label}: ${completed ? 'completed' : 'not completed'}. Current work eligibility will be recalculated by the service.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Save check', onPress: () => void save() }])} /><Button title="Cancel check" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}
function GuardianAuthorityEditor({ person, schoolId, relationshipId, writer: sourceWriter, onClose }: { person: PersonDetail; schoolId: string; relationshipId: string; writer: Writer; onClose(): void }) {
  const path = `/api/v1/people/guardian-relationships/${encodeURIComponent(relationshipId)}/leave-authority`;
  const authority = useApi<GuardianAuthority>(`${path}?school_id=${encodeURIComponent(schoolId)}`), [editing, setEditing] = useState(false);
  const writer = usePeopleSourceWriter(sourceWriter, !!authority.error);
  const current = peopleEditorCanRetain(authority.data, authority.error) ? authority.data : undefined;
  return <Section title="Guardian leave-signing permission">{authority.isPending ? <Loading /> : !current || current.id !== relationshipId || !guardianAuthorityBelongsToPerson(current, person.source_profiles ?? []) ? <Empty title="Authority review unavailable" message={authority.error?.message ?? 'The service did not confirm this exact relationship.'} onRetry={() => void authority.refetch()} /> : <>{authority.error ? <Notice tone="warning" message="The latest signing permission could not refresh. Your reviewed edits are kept and saving is paused." /> : null}{authority.error ? <ControlButton title="Retry signing permission" onPress={() => void authority.refetch()} /> : null}<Row title={current.guardian_name} detail={`Guardian of ${current.student_name}\n${current.enabled ? `Valid from ${current.valid_from ?? 'existing grant'}${current.valid_until ? ` through ${current.valid_until}` : ' · No end date'}` : 'New leave signatures are not permitted'}`} status={current.effective ? 'Permitted now' : current.enabled && current.valid_from && current.valid_from > current.today ? 'Scheduled grant' : current.enabled ? 'Grant expired' : 'Not permitted'} /><Notice message="Leave signing only. This does not grant collection authority or change app access. Previously signed requests and the family relationship remain recorded." />{current.source === 'legacy' ? <Notice message="This existing school setting has not yet been reverified here." /> : null}{!editing ? <Button title="Review permission change" kind="secondary" disabled={writer.locked} onPress={() => setEditing(true)} /> : <AuthorityChangeForm schoolId={schoolId} source={current} path={path} writer={writer} onClose={() => setEditing(false)} onSaved={async () => { await authority.refetch({ throwOnError: true }); setEditing(false); }} />}<Section title="Permission history">{current.history.length ? current.history.map(item => <Row key={item.id} title={item.result.enabled ? 'Grant recorded' : 'Permission revoked'} detail={`${item.result.enabled ? `From ${item.result.valid_from ?? 'existing grant'}${item.result.valid_until ? ` through ${item.result.valid_until}` : ''}\n` : ''}${item.reason}\n${item.actor_name} · ${new Date(item.recorded_at).toLocaleString()}`} />) : <Empty title="No recorded changes" />}</Section></>}</Section>;
}
function AuthorityChangeForm({ schoolId, source, path, writer, onClose, onSaved }: { schoolId: string; source: GuardianAuthority; path: string; writer: Writer; onClose(): void; onSaved(): Promise<void> }) {
  const [basis] = useState(source), [enabled, setEnabled] = useState(source.enabled), [start, setStart] = useState(source.today), [end, setEnd] = useState(source.valid_until && source.valid_until >= source.today ? source.valid_until : ''), [reason, setReason] = useState(''), [verified, setVerified] = useState(false), [review, setReview] = useState<ReturnType<typeof guardianAuthorityInput> | null>(null), [error, setError] = useState('');
  const [initial] = useState({ enabled: source.enabled, start: source.today, end: source.valid_until && source.valid_until >= source.today ? source.valid_until : '', reason: '' });
  const editor = usePeopleEditorGuard({ source: JSON.stringify([schoolId, source.id, 'leave-authority']), busy: writer.busy, dirty: peopleEditorHasChanges(initial, { enabled, start, end, reason }), onError: setError });
  const stale = basis.revision !== source.revision;
  function preview() { setError(''); try { setReview(guardianAuthorityInput({ schoolId, source: basis, enabled, start, end, reason, verified: true })); setVerified(false); } catch (cause) { setError(errorMessage(cause)); } }
  async function save() { if (!review || !verified || stale) return; setError(''); try { const context = captureApiContext(); if (await writer.run({ endpoint: path, body: { ...review }, serverKey: 'idempotency_key', source: { kind: 'guardian_relationship', sourceId: source.id, revision: basis.revision } })) { context.assertCurrent(); editor.complete(onSaved); } } catch (cause) { setError(errorMessage(cause)); } }
  return <Section title={review ? 'Confirm permission change' : 'Update leave-signing permission'}>{stale ? <Notice tone="warning" message="This permission changed. Cancel and review the current saved authority before a new decision." /> : null}{error ? <Notice tone="danger" message={error} /> : null}{review ? <><Notice tone="warning" message={`${review.enabled ? `Allow ${source.guardian_name} to sign leave requests for ${source.student_name} from ${review.valid_from}${review.valid_until ? ` through ${review.valid_until}` : ' with no end date'}` : `Revoke ${source.guardian_name}’s leave-signing permission for ${source.student_name} immediately`}\n${review.reason}`} /><Button title={verified ? 'School-approved authority verified' : 'I have verified this guardian’s authority with the school'} kind={verified ? 'primary' : 'secondary'} disabled={writer.locked || stale} onPress={() => setVerified(!verified)} /><Button title="Confirm permission" disabled={writer.locked || stale || !verified} onPress={() => void save()} /><Button title="Edit permission details" kind="secondary" disabled={writer.locked} onPress={() => { setReview(null); setVerified(false); }} /></> : <><Button title={enabled ? 'Allow leave signing' : 'Not permitted · revoke now'} kind="secondary" disabled={writer.locked || stale} onPress={() => setEnabled(!enabled)} />{enabled ? <><Field label="Valid from (YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={start} onChangeText={setStart} maxLength={10} editable={!writer.locked && !stale} /><Field label="Valid through (optional, YYYY-MM-DD)" placeholder="YYYY-MM-DD" value={end} onChangeText={setEnd} maxLength={10} editable={!writer.locked && !stale} /></> : <Notice message="Revocation takes effect immediately after confirmation." />}<Field label="School-verified reason" value={reason} onChangeText={setReason} multiline maxLength={500} editable={!writer.locked && !stale} placeholder="At least 10 characters; avoid unnecessary personal details" /><Button title="Review permission change" disabled={writer.locked || stale || reason.trim().length < 10} onPress={preview} /></>}<Button title="Cancel permission change" kind="secondary" disabled={writer.locked} onPress={() => editor.leave(onClose)} /></Section>;
}
