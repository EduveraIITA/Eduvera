import { campusPlacementReturn } from '../lib/campus-placement-route';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { diningInput } from '../../../packages/contracts/src/dining-time';
import type { InstitutionSetup } from '../../../packages/contracts/src/institution';
import { useSession } from '../auth/SessionProvider';
import { getApiOrigin } from '../lib/api';
import { useNativePendingAction, type NativePendingAction } from '../lib/native-pending-action';
import { useApi } from '../lib/query';
import { useOperationClock } from '../lib/use-operation-clock';
import { useOperationContext } from '../lib/use-operation-context';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, LabeledSwitch, SegmentedControl } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, Loading, Notice, Page, SearchField, Section } from '../ui/components';
import { useRefreshWorkDepartments, WorkDepartmentField, workDepartmentInput, type WorkDepartment } from './WorkDepartmentField';

export const staffOnboardingHref = '/more/setup/responsibilities?section=onboarding';

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function staffIntakeProfileId(value: unknown, action: NativePendingAction) {
  const receipt = record(value), profile = record(receipt?.profile), placement = record(receipt?.campus_placement);
  const input = action.payload.kind === 'json' ? record(JSON.parse(action.payload.body)) : null;
  const existing = record(input?.person), person = record(input?.new_person), requested = record(input?.campus_placement);
  const profileId = profile?.id;
  if (!input || !requested || (!existing && !person) || !receipt || !profile || !placement ||
      receipt.command_id !== action.clientId || receipt.invitation !== null ||
      typeof profileId !== 'string' || !idPattern.test(profileId) ||
      typeof receipt.person_id !== 'string' || !idPattern.test(receipt.person_id) ||
      profile.person_id !== receipt.person_id || profile.school_id !== action.scope.schoolId ||
      placement.staff_profile_id !== profileId || placement.school_id !== action.scope.schoolId || placement.is_primary !== true ||
      placement.campus_id !== requested.campus_id || placement.effective_from !== requested.effective_from ||
      profile.staff_code !== input.staff_code || profile.designation !== input.designation ||
      (input.department !== undefined && profile.department !== input.department) ||
      profile.staff_kind !== input.staff_kind || profile.employment_type !== input.employment_type ||
      (existing && (receipt.person_id !== existing.id || action.source?.revision !== existing.expected_revision)) ||
      (person && (profile.first_name !== person.first_name || profile.last_name !== person.last_name || profile.user_id !== null))) {
    throw new Error('The exact staff and campus placement receipt could not be verified.');
  }
  return profileId;
}

type Candidate = { id: string; label: string };
type PersonDetail = Candidate & { revision: number; source_profiles?: Array<{ kind: string }> };
const directory = '/more/setup/responsibilities';

export function StaffOnboardingScreen({ href, schoolId, readPaused, onNavigate }: {
  href: string; schoolId: string; readPaused?: boolean; onNavigate(href: string): void;
}) {
  const { user, scopeKey, environment } = useSession(), queryClient = useQueryClient();
  const navigation = useCampusNavigation(href), clock = useOperationClock(href);
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}`;
  const endpoint = `${root}/staff/profiles/`;
  const placement = campusPlacementReturn(href, 'people');
  const [path, query] = href.split('?');
  const fromPeople = new URLSearchParams(query).getAll('from_people_add');
  const peopleReturn = path === directory && fromPeople.length === 1 && fromPeople[0] === '1'
    ? '/areas/people/participants?edit=add_options' : undefined;
  const returnHref = placement?.href ?? peopleReturn;
  const captureOperation = useOperationContext(href);
  const campusSetup = useApi<InstitutionSetup>(`${root}/institution-setup/`);
  const refreshDepartments = useRefreshWorkDepartments(schoolId);
  const [intent, setIntent] = useState<'new' | 'existing'>('new');
  const [search, setSearch] = useState(''), [submittedSearch, setSubmittedSearch] = useState('');
  const [personId, setPersonId] = useState(''), [reviewedPerson, setReviewedPerson] = useState<PersonDetail | null>(null);
  const [first, setFirst] = useState(''), [last, setLast] = useState(''), [distinct, setDistinct] = useState(false);
  const [code, setCode] = useState(''), [designation, setDesignation] = useState(''), [department, setDepartment] = useState<WorkDepartment>(null);
  const [kind, setKind] = useState('teaching'), [employment, setEmployment] = useState('unspecified');
  const [campusId, setCampusId] = useState(''), [date, setDate] = useState(''), [savedProfile, setSavedProfile] = useState('');
  const candidates = useApi<{ results: Candidate[] }>(intent === 'existing' && submittedSearch
    ? `${root}/people/participants?${new URLSearchParams({ search: submittedSearch })}` : null);
  const person = useApi<PersonDetail>(intent === 'existing' && personId ? `${root}/people/participants/${encodeURIComponent(personId)}` : null);
  const writer = useNativePendingAction({
    captureOperation, scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() },
    domain: 'people', ownerHref: href, refreshPath: `${root}/staff/workspace/`,
    resolveRefreshPath: (value, action) => {
      staffIntakeProfileId(value, action);
      return `${endpoint}intake/${action.clientId}/`;
    },
    accepted: async (value, assertCurrent, action) => {
      const id = staffIntakeProfileId(value, action);
      await queryClient.invalidateQueries({ queryKey: ['campus', scopeKey] });
      assertCurrent();
      setSavedProfile(id);
    },
  });
  useEffect(() => {
    if (savedProfile && !writer.action && !writer.busy) {
      navigation.complete(returnHref ?? `${directory}/${savedProfile}`);
    }
  }, [navigation.complete, returnHref, savedProfile, writer.action, writer.busy]);
  const campuses = campusSetup.data?.campuses.filter(campus => campus.status === 'active') ?? [];
  const campus = campuses.find(item => item.id === (campusId || placement?.campusId || (campuses.length === 1 ? campuses[0]?.id : '')));
  const effectiveDate = date || (campus && clock.now ? diningInput(clock.now, campus.timezone).slice(0, 10) : '');
  const personReady = !!reviewedPerson && !person.error && person.data?.id === reviewedPerson.id &&
    person.data.revision === reviewedPerson.revision && !person.data.source_profiles?.some(profile => profile.kind === 'work');
  const locked = writer.locked || !!readPaused || campusSetup.isError;
  const dirty = !!(first || last || code || designation || department || campusId || date || reviewedPerson || kind !== 'teaching' || employment !== 'unspecified');
  useScreenExitGuard({ dirty: dirty && !writer.action && !savedProfile, blocked: writer.busy,
    title: 'Leave staff onboarding?', message: 'Unsaved staff details will be lost.' });
  const canSave = !locked && !!campus && !!effectiveDate && /^[A-Za-z0-9][A-Za-z0-9/_-]{1,39}$/.test(code.trim()) &&
    designation.trim().length >= 2 && (intent === 'new' ? !!first.trim() : personReady);

  async function save() {
    if (!canSave || !campus) return;
    const saved = await writer.run({ endpoint, body: {
      ...(intent === 'new' ? { new_person: { first_name: first.trim(), last_name: last.trim(), ...(distinct ? { create_distinct: true } : {}) } }
        : { person: { id: reviewedPerson!.id, expected_revision: reviewedPerson!.revision } }),
      staff_code: code.trim(), designation: designation.trim(), ...workDepartmentInput(department), staff_kind: kind,
      employment_type: employment, joined_on: null,
      campus_placement: { campus_id: campus.id, effective_from: effectiveDate },
    }, serverKey: 'idempotency_key',
    ...(intent === 'existing' && reviewedPerson ? { source: { kind: 'person', sourceId: reviewedPerson.id, revision: reviewedPerson.revision } } : {}) });
    if (!saved && department && typeof department !== 'string') refreshDepartments();
  }

  return <Page title="Add staff member" avoidDockOverlap>
    <ScreenBack title={placement?.title ?? (peopleReturn ? "Add people" : "Back to staff directory")} preferFallback fallbackHref={returnHref ?? directory} disabled={writer.busy} />
    {writer.error ? <Notice tone="warning" message={writer.error} /> : null}
    {writer.resumeHref ? <Button title="Open retained People action" onPress={() => onNavigate(writer.resumeHref!)} /> : null}
    {writer.action && !writer.resumeHref ? <Button title={writer.action.phase === 'accepted' ? 'Confirm saved staff member' : 'Recover staff onboarding'}
      busy={writer.busy} onPress={() => void writer.recover()} /> : null}
    <Section title="Person">
      <SegmentedControl label="Person record" value={intent} disabled={locked} options={[
        { value: 'new', label: 'New person' }, { value: 'existing', label: 'Existing person' },
      ]} onChange={value => setIntent(value as typeof intent)} />
      {intent === 'new' ? <>
        <Field label="First name" placeholder="e.g. Asha" value={first} maxLength={100} editable={!locked} onChangeText={value => { setFirst(value); setDistinct(false); }} />
        <Field label="Last name (optional)" placeholder="e.g. Mehta" value={last} maxLength={100} editable={!locked} onChangeText={value => { setLast(value); setDistinct(false); }} />
        {/already exists/.test(writer.error) ? <LabeledSwitch label="I checked existing people. This is a different person." value={distinct} disabled={locked} onChange={setDistinct} /> : null}
      </> : <>
        <SearchField label="Find an existing person" value={search} placeholder="Person name" disabled={locked} onChangeText={setSearch}
          onSubmit={() => { setSubmittedSearch(search.trim().slice(0, 80)); setPersonId(''); setReviewedPerson(null); }} />
        {candidates.isFetching ? <Loading /> : null}
        {candidates.isError ? <Empty title="Could not search People" onRetry={() => void candidates.refetch()} /> : null}
        {candidates.data ? <ChoiceMenu showLabel label="Matching people" value={personId} disabled={locked}
          options={[{ value: '', label: candidates.data.results.length ? 'Choose a person' : 'No matching people' }, ...candidates.data.results.map(row => ({ value: row.id, label: row.label }))]}
          onChange={value => { setPersonId(value); setReviewedPerson(null); }} /> : null}
        {personId && person.isFetching ? <Loading /> : null}
        {personId && person.isError ? <Empty title="Could not load this person" onRetry={() => void person.refetch()} /> : null}
        {personId && person.data?.id === personId && !person.error ? person.data.source_profiles?.some(profile => profile.kind === 'work')
          ? <Notice message="This person already has a Work Profile. Open it in the staff directory." />
          : personReady ? <Notice message={`Selected person · ${person.data.label}`} />
            : <Button title={`Use ${person.data.label}`} kind="secondary" disabled={locked} onPress={() => setReviewedPerson(person.data!)} />
          : null}
      </>}
    </Section>
    <Section title="Work profile">
      <Field label="Staff code" placeholder="e.g. ST-001" value={code} onChangeText={setCode} maxLength={40} editable={!locked} />
      <Field label="Designation" placeholder="e.g. Lecturer" value={designation} onChangeText={setDesignation} maxLength={120} editable={!locked} />
      <WorkDepartmentField schoolId={schoolId} value={department} onChange={setDepartment} disabled={locked} />
      <ChoiceMenu showLabel label="Staff kind" value={kind} disabled={locked} onChange={setKind}
        options={[{ value: 'teaching', label: 'Teaching' }, { value: 'non_teaching', label: 'Non-teaching' }]} />
      <ChoiceMenu showLabel label="Employment" value={employment} disabled={locked} onChange={setEmployment}
        options={[{ value: 'unspecified', label: 'Not recorded' }, { value: 'full_time', label: 'Full time' },
          { value: 'part_time', label: 'Part time' }, { value: 'contract', label: 'Contract' }]} />
    </Section>
    <Section title="Primary campus">
      {campusSetup.isPending ? <Loading /> : campusSetup.isError ? <Empty title="Could not load campus choices" onRetry={() => void campusSetup.refetch()} /> : <>
        <ChoiceMenu showLabel label="Campus" value={campus?.id ?? ''} disabled={locked} onChange={value => { setCampusId(value); setDate(''); }}
          options={[{ value: '', label: 'Choose a campus' }, ...campuses.map(item => ({ value: item.id, label: item.name }))]} />
        {campus ? <TemporalField label="Effective from" mode="date" value={effectiveDate} disabled={locked} onChange={setDate} /> : null}
        {!campuses.length ? <Notice message="Create an active campus in Campus Setup before adding staff." /> : null}
      </>}
      <Notice message="Saving creates the Work Profile and campus placement. An app invitation is optional and can be sent separately." />
      <Button title="Save staff member" disabled={!canSave} busy={writer.busy} onPress={() => void save()} />
    </Section>
  </Page>;
}
