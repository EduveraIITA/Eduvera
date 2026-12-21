import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import type { LearningOfferingAcademicInput, LearningOfferingDetail, LearningOfferingList, OfferingPerson } from '../../../packages/contracts/src/wire/features/learning/offeringApi';
import type { ParticipantDetail, ParticipantPage } from '../../../packages/contracts/src/wire/features/people/participationApi';
import { useSession } from '../auth/SessionProvider';
import { countLabel, workspaceDateLabel } from '../lib/workspace-labels';
import { apiFetch, captureApiContext } from '../lib/api';
import { useApi } from '../lib/query';
import { useLearningCommand } from '../lib/learning-write';
import { usePeopleCreate } from '../lib/use-people-create';
import { learningOfferingCreation, learningOfferingEffectiveDate, learningOfferingPeople, learningOfferingRefreshPath, learningOfferingSetupOnly, learningOfferingStart } from '../lib/learning-offering-policy';
import { academicSetupStartHref, isAcademicSetupReturn } from '../lib/academic-setup-entry';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ControlButton, Disclosure, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { NativePeopleCreate, NativePeopleBulkCreate } from './PeopleScreen';
import { academicNumberLabel, courseContactHoursLabel, courseContextDraft, courseContextInput } from '../lib/learning-academic-context';
import { AcademicProgrammeCatalogueScreen } from './AcademicProgrammeCatalogue';
import { CourseContextFields, CourseContextFacts, LearningCourseContext } from './LearningCourseContext';

type Props = { href: string; onNavigate: (href: string) => void };
type Surface = { key: string; label: string; href: string; description?: string | null };
type Command = ReturnType<typeof useLearningCommand<LearningOfferingDetail>>;
const root = '/api/v1/learning/offerings/';
const qOf = (href: string) => new URLSearchParams(href.split('?')[1] ?? '');
const pageOf = (value: string | null) => Math.min(10000, Math.max(1, Number.parseInt(value ?? '1', 10) || 1));
const emptyCourseContext = courseContextDraft();
const groupHref = (id: string) => `/areas/messages/assignments?${new URLSearchParams({ scope: 'offering', offering_id: id })}`;
function hrefWith(href: string, values: Record<string, string>) { const q = qOf(href); for (const [key, value] of Object.entries(values)) value ? q.set(key, value) : q.delete(key); return href.split('?')[0] + (q.size ? `?${q}` : ''); }
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'The current people could not be checked.';
const validDetail = (value: LearningOfferingDetail, id?: string) => !!value && (!id || value.id === id) && Number.isSafeInteger(value.revision) && value.revision > 0 && Array.isArray(value.enrollments);
function retainedBody(write: Command) { try { return write.action?.payload.kind === 'json' ? JSON.parse(write.action.payload.body) as Record<string, unknown> : null; } catch { return null; } }
function Pending({ write, onNavigate }: { write: Command; onNavigate: Props['onNavigate'] }) {
  return <>{write.error ? <Notice tone="danger" message={write.error} /> : null}{write.resumeHref ? <Button title="Return to retained learning action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : write.action ? <><Notice message="The original group action is retained. Resolve it before changing the group or its people." /><Button title={write.action.phase === 'accepted' ? 'Refresh saved group' : 'Retry identical group action'} busy={write.busy} onPress={() => void write.recover()} /></> : null}</>;
}
function Pages({ page, hasMore, disabled, onPage }: { page: number; hasMore: boolean; disabled?: boolean; onPage: (page: number) => void }) {
  return page > 1 || hasMore ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}><ControlButton title="Previous" disabled={disabled || page <= 1} onPress={() => onPage(page - 1)} /><ControlButton title={`Page ${page} · Next`} disabled={disabled || !hasMore} onPress={() => onPage(page + 1)} /></View> : null;
}

export function LearningOfferingsHub({ href, onNavigate, surfaces }: Props & { surfaces: readonly Surface[] }) {
  const q = qOf(href), courses = q.get('view') === 'courses';
  const page = pageOf(q.get('groups_page')), classPage = pageOf(q.get('classes_page')), search = q.get('groups_search') ?? '';
  const [searchText, setSearchText] = useState(search);
  const router = useRouter();
  useEffect(() => setSearchText(search), [search]);
  const query = useApi<LearningOfferingList>(`${root}?${new URLSearchParams({ page: String(page), search, ...(courses ? { kind: 'course' } : {}) })}`, { staleTime: q.get('group_setup') === '1' ? 0 : undefined });
  if (q.get('view') === 'programmes') return <AcademicProgrammeCatalogueScreen href={href} onNavigate={onNavigate} />;
  if (q.get('group_setup') === '1') return <OfferingSetup {...{ href, onNavigate, courses }} source={query.isError ? undefined : query.data} onRetry={() => void query.refetch()} loading={query.isPending} error={query.error?.message} />;
  const data = query.data;
  const legacy = courses ? [] : surfaces.filter(surface => surface.key !== 'assignments:setup' && !surface.key.startsWith('assignments:offering:') &&
    (!search || `${surface.label} ${surface.description ?? ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())));
  const updateSearch = (value: string) => router.setParams({ groups_search: value, groups_page: '1', classes_page: '1' });
  return <Page title={courses ? 'Courses' : 'Learning groups'} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    <SegmentedControl label="Learning catalogue" value={courses ? 'courses' : 'groups'} options={[
      {value:'groups',label:'All groups'},{value:'courses',label:'Courses'},
    ]} onChange={view => router.setParams({view,groups_search:'',groups_page:'1',classes_page:'1'})} />
    <SearchField label={courses ? 'Find a course' : 'Find a learning group'}
      placeholder={courses ? 'Course, code or programme' : 'Group, class or course'} value={searchText}
      onChangeText={setSearchText} onSubmit={() => updateSearch(searchText.trim())} onClear={() => { setSearchText(''); updateSearch(''); }} />
    {query.isPending ? <Loading /> : query.isError || !data ? <Empty title={courses ? 'Courses could not load' : 'Learning groups could not load'} message={query.error?.message} onRetry={() => void query.refetch()} /> : <>
      {data.can_create ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Button title={courses ? 'Set up course' : 'Set up learning group'} onPress={() => onNavigate(hrefWith(href, { group_setup: '1' }))} />
        {courses && data.academic_references?.programmes ? <ControlButton title="Programmes" onPress={() => onNavigate('/areas/messages/assignments?view=programmes')} /> : null}
        {!courses ? <ControlButton title="Review handovers" onPress={() => onNavigate('/areas/messages/assignments?scope=review_handover')} /> : null}
      </View> : null}
      {data.actor_person && data.items.some(item => item.own_enrollment) ? <ControlButton title="My assignments" onPress={() => onNavigate(`/areas/messages/assignments?${new URLSearchParams({ scope: 'person', person_id: data.actor_person!.id })}`)} /> : null}
      {data.items.length ? <ListGroup inset>{data.items.map((item, index) => {
        const course = item.academic_context;
        const mayManage = item.can_manage || item.can_publish || item.can_review;
        const detail = course
          ? [[course.course_code,course.term_name,course.calendar_name].filter(Boolean).join(' · '),course.programme_name || course.programme_key].filter(Boolean).join('\n')
          : mayManage ? item.learner_count === undefined ? 'Teaching responsibility' : `${item.learner_count} learners` : 'Your learning group';
        return <Row key={item.id} variant="plain" separator={index > 0} title={item.name} detail={detail} icon="learning"
          onPress={mayManage ? () => onNavigate(groupHref(item.id)) : data.actor_person ? () => onNavigate(`/areas/messages/assignments?${new URLSearchParams({ scope: 'person', person_id: data.actor_person!.id })}`) : undefined} />;
      })}</ListGroup> : <Empty
        title={courses ? 'No courses found' : data.can_create && !search ? 'Start with one learning group' : 'No matching learning groups'}
        message={!search && !courses && data.can_create ? 'Choose learners and an instructor.' : undefined} />}
      <Pages page={page} hasMore={data.has_more} onPage={next => router.setParams({groups_page:String(next)})} />
      {legacy.length ? <Section title="Your classes and work"><ListGroup inset>{legacy.slice((classPage - 1) * 10, classPage * 10).map((surface, index) => <Row key={surface.key} variant="plain" separator={index > 0} title={surface.label} detail={surface.description} icon="learning" attentionHref={surface.href} onPress={() => onNavigate(surface.href)} />)}</ListGroup><Pages page={classPage} hasMore={classPage * 10 < legacy.length} onPage={next => router.setParams({classes_page:String(next)})} /></Section> : null}
    </>}
  </Page>;
}

function OfferingSetup({ href, onNavigate, courses, source, loading, error, onRetry }: Props & { courses:boolean; source?: LearningOfferingList; loading: boolean; error?: string; onRetry: () => void }) {
  const { schoolId, scopeKey } = useSession(), client = useQueryClient(), peopleCreation = usePeopleCreate(href,schoolId!);
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const navigation = useCampusNavigation(href);
  const fromAcademicStart = isAcademicSetupReturn(href);
  const offeringType = qOf(href).get('group_example');
  const type = courses ? { label: 'Course', example: 'Data Structures · Lab B' }
    : offeringType === 'batch' ? { label: 'Batch', example: 'JEE Main · Weekend batch' }
    : offeringType === 'workshop' ? { label: 'Workshop', example: 'Electrical Installation · March run' }
    : { label: 'Learning group', example: 'Saturday robotics' };
  const [includePeople, setIncludePeople] = useState(!fromAcademicStart);
  const setupOnly = source?.supports_setup_only === true && !includePeople;
  const [offeringId, setOfferingId] = useState(() => Crypto.randomUUID()), [name, setName] = useState(''), [people, setPeople] = useState<OfferingPerson[]>([]), [instructor, setInstructor] = useState<OfferingPerson | null>(null), [startsOn, setStartsOn] = useState(source?.today ?? '');
  const [isCourse, setIsCourse] = useState(courses), [course, setCourse] = useState(emptyCourseContext);
  const [picker, setPicker] = useState<'learners' | 'instructor' | null>(() => qOf(href).has('group_add_people') ? 'learners' : null), [review, setReview] = useState(false), [localError, setLocalError] = useState(''), [createdId, setCreatedId] = useState<string | null>(null), [restored, setRestored] = useState(false), [checking, setChecking] = useState(false);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const write = useLearningCommand<LearningOfferingDetail>({ ownerHref: href, refreshPath: `${root}${offeringId}/`, resolveRefreshPath: learningOfferingRefreshPath, onAccepted: async (value, assertCurrent, action) => { if (action.endpoint !== root || !action.source || !validDetail(value, action.source.sourceId)) throw new Error('The saved group did not match this creation.'); await client.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' }); assertCurrent(); setCreatedId(value.id); } });
  useEffect(() => { if (peopleCreation.writer.action?.ownerHref === href && peopleCreation.writer.action.endpoint.endsWith('/participants')) setPicker('learners'); },[peopleCreation.writer.action,href]);
  useEffect(() => { if (!startsOn && source?.today) setStartsOn(source.today); }, [source?.today, startsOn]);
  useEffect(() => { if (restored || !write.ready) return; const body = retainedBody(write); if (write.action?.ownerHref === href && write.action.endpoint === root && typeof body?.offering_id === 'string') {
    setOfferingId(body.offering_id); setName(typeof body.name === 'string' ? body.name : ''); setStartsOn(typeof body.starts_on === 'string' ? body.starts_on : '');
    setIsCourse(!!body.academic_context); setIncludePeople(body.setup_only !== true);
    if (body.academic_context && typeof body.academic_context === 'object') setCourse(courseContextDraft(body.academic_context as LearningOfferingAcademicInput));
    const ref = (value: unknown): OfferingPerson | null => { const person = value as Record<string, unknown> | null; return person && typeof person.id === 'string' && Number.isSafeInteger(person.expected_revision) ? { id: person.id, name: `Person ${person.id}`, revision: Number(person.expected_revision) } : null; };
    setPeople(Array.isArray(body.participants) ? body.participants.map(ref).filter((value): value is OfferingPerson => !!value) : []); setInstructor(ref(body.instructor)); setReview(true);
  } setRestored(true); }, [write.ready, write.action, restored, href]);
  useEffect(() => {
    if (!createdId || write.action || write.busy) return;
    navigation.complete(groupHref(createdId) + (fromAcademicStart ? '&from_academic_start=1' : ''));
  }, [createdId, write.action, write.busy, fromAcademicStart, navigation.complete]);
  const disabled = write.locked || checking || !source?.can_create, dirty = !!name || !!people.length || !!instructor || isCourse !== courses
    || (isCourse && JSON.stringify(course) !== JSON.stringify(emptyCourseContext)) || (!!startsOn && startsOn !== source?.today);
  useScreenExitGuard({ dirty: dirty && !write.action && !createdId, blocked: write.busy || checking, title: 'Leave this learning group?', message: 'Unsaved choices will be lost. Saved groups remain available.' });
  const reviewCurrentPeople = async () => { if (!schoolId || checking || write.busy) return; setChecking(true); setLocalError(''); try {
    const transport = captureApiContext(), ids = [...people.map(person => person.id), ...(instructor ? [instructor.id] : [])];
    const current = await Promise.all(ids.map(async id => { const person = await apiFetch<ParticipantDetail>(`/api/v1/schools/${encodeURIComponent(schoolId)}/people/participants/${encodeURIComponent(id)}`); transport.assertCurrent(); if (person.id !== id || !person.label?.trim() || !Number.isSafeInteger(person.revision) || person.revision < 1) throw new Error('A selected person is unavailable.'); return person; }));
    transport.assertCurrent(); if (!alive.current) return; const selectedInstructor = instructor ? current.at(-1) : null; if (selectedInstructor && (!selectedInstructor.has_account || selectedInstructor.account_state === 'inactive')) throw new Error('Choose an instructor with current active app access.');
    const refs = current.map(person => ({ id: person.id, name: person.label, revision: person.revision })); setPeople(refs.slice(0, people.length)); setInstructor(instructor ? refs.at(-1) ?? null : null); setReview(false); write.reviewed();
  } catch (cause) { if (alive.current) setLocalError(errorText(cause)); } finally { if (alive.current) setChecking(false); } };
  const body = () => {
    const identity = setupOnly ? learningOfferingSetupOnly(offeringId, name)
      : learningOfferingCreation(offeringId, name, people, instructor, startsOn, source?.today ?? '');
    return { ...identity, ...(isCourse ? { academic_context: courseContextInput(course, source?.academic_references) } : {}) };
  };
  const save = () => {
    if (disabled || !source) return;
    try {
      setLocalError('');
      void write.run({ endpoint: root, body: body(), source: { kind: 'offering', sourceId: offeringId, revision: 0 } });
    } catch (cause) { setLocalError(errorText(cause)); }
  };
  const reviewDraft = () => {
    try { body(); setLocalError(''); setReview(true); }
    catch (cause) { setLocalError(errorText(cause)); }
  };
  if (picker && schoolId) return <LearningPeoplePicker {...{ href, onNavigate }} schoolId={schoolId} instructor={picker === 'instructor'} selected={picker === 'instructor' ? instructor ? [instructor] : [] : people} excluded={picker === 'instructor' ? people.map(person => person.id) : instructor ? [instructor.id] : []} disabled={disabled} onCancel={() => { setPicker(null); }} onDone={selected => { if (picker === 'instructor') setInstructor(selected[0]!); else setPeople(selected); setPicker(null); setReview(false); }} />;
  const label = isCourse ? 'course' : type.label.toLocaleLowerCase();
  return <Page title={review ? `Review ${label}` : `Set up ${label}`}><ScreenBack title={fromAcademicStart ? 'Academic setup' : courses ? 'Courses' : 'Learning groups'} preferFallback={fromAcademicStart} disabled={write.busy} fallbackHref={fromAcademicStart ? academicSetupStartHref : hrefWith(href, { group_setup: '' })} /><Pending {...{ write, onNavigate }} />{localError ? <Notice tone="danger" message={localError} /> : null}
    {loading ? <Loading /> : !source ? <Empty title="Group setup access could not be confirmed" message={error} onRetry={onRetry} /> : !source.can_create ? <Notice tone="warning" message="Your current account cannot set up learning groups." /> : null}
    {write.obsolete ? <><Notice tone="warning" message="The owning service proved this original action inapplicable. Review current people before creating a new command." /><Button title="Review current people" busy={checking} disabled={write.busy} onPress={() => void reviewCurrentPeople()} /></> : null}
    {write.action ? null : review ? <>
      <Facts items={[{ label: 'Name', value: name }, ...(setupOnly ? []
        : [{ label: 'Instructor', value: instructor?.name ?? '' }, { label: 'Learners', value: String(people.length) }, { label: 'From', value: `${workspaceDateLabel(startsOn, { locale })} · ${source?.timezone ?? ''}` }])]} />
      {isCourse ? <CourseContextFacts draft={course} references={source?.academic_references} /> : null}
      {setupOnly ? <Notice message="You can add learners and appoint an instructor after saving." /> : <>
        <Section title="Learners">{people.map(person => <Row key={person.id} title={person.name} variant="plain" />)}</Section>
        <Notice message="The named instructor can publish assignments and review this group’s work. Learner app access is managed separately." />
      </>}
      <Button title={`Create ${label}`} disabled={disabled} busy={write.busy} onPress={save} />
      <ControlButton title="Keep editing" disabled={write.locked || checking} onPress={() => setReview(false)} />
    </> : <>
      <Field label={courses || isCourse ? 'Course name' : type.label === 'Learning group' ? 'Group name' : `${type.label} name`}
        value={name} onChangeText={setName} maxLength={150} editable={!disabled} placeholder={`e.g. ${type.example}`} />
      {courses ? <Section title="Course details"><CourseContextFields draft={course} references={source?.academic_references} disabled={disabled} onChange={setCourse} /></Section> :
      <Disclosure title="Connect to an academic course · optional"><ControlButton title={isCourse ? 'Keep as a basic learning group' : 'Add course details'} disabled={disabled} onPress={() => setIsCourse(!isCourse)} />{isCourse ? <CourseContextFields draft={course} references={source?.academic_references} disabled={disabled} onChange={setCourse} /> : <Notice message="A basic learning group needs no term or subject. Add course details when you want scheduling, attendance, assessments and reports to share its enrollment." />}</Disclosure>}
      {source?.supports_setup_only ? <ControlButton title={setupOnly ? 'Add learners and instructor now' : 'Add learners and instructor later'} disabled={disabled}
        onPress={() => { setIncludePeople(setupOnly); setLocalError(''); }} /> : null}
      {!setupOnly ? <>
        <Section title={`Learners${people.length ? ` · ${people.length}` : ''}`}><Button title={people.length ? 'Choose learners' : 'Choose existing people'} kind="secondary" disabled={disabled} onPress={() => setPicker('learners')} />{people.map(person => <Row key={person.id} variant="plain" title={person.name}><ControlButton title={`Remove ${person.name}`} disabled={disabled} onPress={() => setPeople(people.filter(item => item.id !== person.id))} /></Row>)}</Section>
        <Section title="Who will teach?"><Row title={instructor?.name ?? 'Choose an instructor'} detail="Can publish assignments and review this group’s work" onPress={disabled ? undefined : () => setPicker('instructor')} /></Section>
        <Disclosure title="Membership starts"><TemporalField locale={locale} label={`From · ${source?.timezone ?? 'campus time'}`} mode="date" value={startsOn} disabled={disabled} maximumDate={source?.today ? new Date(source.today + 'T23:59:59') : undefined} onChange={setStartsOn} /></Disclosure>
      </> : null}
      <Button title={`Review ${label}`} disabled={disabled || !name.trim() || !setupOnly && (!people.length || !instructor || !startsOn)} onPress={reviewDraft} />
    </>}
    <InfoDisclosure title="People and app access"><Notice message="Choose or add canonical campus people. Passive learners can join without an app account; instructors need active app access. Add one person or import a reviewed list here through the canonical People workflow." /></InfoDisclosure>
  </Page>;
}

type Change = { kind: 'enroll' | 'appoint'; people: OfferingPerson[] } | { kind: 'end'; target: 'enrollments' | 'instructors'; id: string; revision: number; name: string; startsOn?: string };
export function LearningOfferingPanel({ id, href, onNavigate, children, renderContent }: Props & { id: string; children?: ReactNode; renderContent?: (header: ReactNode, offeringReady: boolean) => ReactNode }) {
  const query = useApi<LearningOfferingDetail>(`${root}${encodeURIComponent(id)}/`), managing = qOf(href).get('group_manage') === '1';
  const courseSetup = qOf(href).get('course_setup') === '1', references = useApi<LearningOfferingList>(courseSetup ? root : null);
  if (query.isError && query.error && typeof query.error === 'object' && 'status' in query.error && [401,403,404,410].includes(Number(query.error.status))) return <Page title="Learning group"><Empty title="Current group access is unavailable" message={query.error.message} onRetry={() => void query.refetch()} /></Page>;
  if ((managing || courseSetup) && !query.isError && query.data?.id === id && !query.data.can_manage) return <Page title="Learning group"><Empty title="Group management access has changed" message="Open the group again using your current access. Any retained action stays saved for an authorized review." onRetry={() => void query.refetch()} /></Page>;
  if (courseSetup) return <LearningCourseContext {...{ href, onNavigate }} data={!query.isError ? query.data : undefined} references={!references.isError ? references.data?.academic_references : undefined} loading={query.isPending || references.isPending} error={query.error?.message || references.error?.message} onRetry={async () => { const [current,catalogue]=await Promise.all([query.refetch({throwOnError:true}),references.refetch({throwOnError:true})]); if(!current.data || !validDetail(current.data,id) || !catalogue.data?.academic_references) throw new Error('Current course setup could not be confirmed.'); return current.data; }} />;
  if (managing) return <OfferingManagement {...{ id, href, onNavigate }} data={!query.isError && query.data?.id === id ? query.data : undefined} loading={query.isPending} error={query.error?.message} refresh={async () => { const result = await query.refetch({ throwOnError: true }); if (!result.data || !validDetail(result.data, id)) throw new Error('The current group did not match.'); return result.data; }} />;
  if (query.isPending) return <Page title="Learning group"><Loading /></Page>;
  if (query.isError || !query.data || !validDetail(query.data, id)) return <Page title="Learning group"><Empty title="This group is unavailable" message={query.error?.message} onRetry={() => void query.refetch()} /></Page>;
  const data = query.data;
  const terms = data.academic_presentation?.terminology ?? { ...data.institution_terminology, ...data.academic_context?.programme_terminology };
  const locale = data.academic_presentation?.locale;
  const actions: Array<{ title: string; icon: string; destination: string }> = [
    { title: isAcademicSetupReturn(href) ? 'Academic setup' : 'All learning groups', icon: 'learning', destination: isAcademicSetupReturn(href) ? academicSetupStartHref : '/areas/messages/assignments' },
    ...(data.can_manage ? [
      { title: 'Manage group', icon: 'groups', destination: hrefWith(href, { group_manage: '1' }) },
      { title: 'Course details', icon: 'learning', destination: hrefWith(href, { course_setup: '1' }) },
    ] : []),
    ...(data.can_manage || data.can_publish || data.can_review ? [
      { title: 'Plan sessions', icon: 'timetable', destination: `/areas/timetable/planning?create=activity&offering_id=${encodeURIComponent(id)}` },
      ...(data.academic_context ? [
        ...(data.can_manage ? [{ title: 'Manage lab groups', icon: 'groups', destination: '/areas/people/participants?view=groups' }] : []),
        { title: 'Assessments', icon: 'assessments', destination: `/areas/assessments?offering_id=${encodeURIComponent(id)}` },
        { title: 'Reports', icon: 'reports', destination: `/areas/reports?offering_id=${encodeURIComponent(id)}` },
      ] : []),
    ] : []),
  ];
  const header = <Section title={data.can_publish || data.can_review ? data.name : data.academic_context ? 'Course information' : 'Group information'}>
    {data.academic_context ? <Facts items={[{label:terms.subject ?? 'Course',value:`${data.academic_context.course_code} · ${data.academic_context.subject_name}`},{label:terms.academic_period ?? 'Term',value:`${data.academic_context.term_name}${data.academic_context.calendar_name ? ' · ' + data.academic_context.calendar_name : ''} · ${academicNumberLabel(data.academic_context.credits, locale)} credits`}, { label: 'Teaching dates', value: `${workspaceDateLabel(data.academic_context.starts_on, { locale })} – ${workspaceDateLabel(data.academic_context.ends_on, { locale })}` }, ...(data.academic_context.contact_hours ? [{ label: 'Hours per week', value: courseContactHoursLabel(data.academic_context.contact_hours, locale) }] : []), ...(data.academic_context.programme_name ? [{ label: terms.programme ?? 'Programme', value: data.academic_context.programme_name }] : []), ...(data.academic_context.department_name ? [{ label: 'Department', value: data.academic_context.department_name }] : [])]} /> : null}
    <Section title="Actions"><ListGroup inset borderless>{actions.map((action, index) => <Row key={action.title} title={action.title} icon={action.icon} variant="plain" separator={index > 0} attentionHref={action.destination} onPress={() => onNavigate(action.destination)} />)}</ListGroup></Section>
  </Section>;
  return data.can_publish || data.can_review ? renderContent ? renderContent(header, !query.isFetching) : <>{header}{children}</> : <Page title={data.name}>{header}<Facts items={[{ label: 'Instructor', value: data.current_instructor?.name ?? 'Not appointed' }, { label: 'Learners', value: data.learner_count === undefined ? 'Your learning group' : String(data.learner_count) }]} /><Notice message={data.can_manage ? 'You can manage the group. Private submissions remain with their learner and assigned reviewer.' : 'Work and private submissions follow your current learning relationship.'} /></Page>;
}
function OfferingManagement({ id, href, onNavigate, data, loading, error, refresh }: Props & { id: string; data?: LearningOfferingDetail; loading: boolean; error?: string; refresh: () => Promise<LearningOfferingDetail> }) {
  const { schoolId, scopeKey } = useSession(), client = useQueryClient(), peopleCreation = usePeopleCreate(href,schoolId!);
  const { locale: institutionLocale } = useInstitutionCalendarPreferences(schoolId);
  const locale = data?.academic_presentation?.locale ?? institutionLocale;
  const [source, setSource] = useState(data), [picker, setPicker] = useState<'enroll' | 'appoint' | null>(() => qOf(href).has('group_add_people') ? 'enroll' : null), [change, setChange] = useState<Change | null>(null), [reason, setReason] = useState(''), [localError, setLocalError] = useState(''), [reviewing, setReviewing] = useState(false);
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const write = useLearningCommand<LearningOfferingDetail>({ ownerHref: href, refreshPath: `${root}${encodeURIComponent(id)}/`, resolveRefreshPath: learningOfferingRefreshPath, onAccepted: async (value, assertCurrent) => { if (!validDetail(value, id)) throw new Error('The saved group did not match this action.'); await client.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' }); assertCurrent(); client.setQueryData(['campus', scopeKey, `${root}${encodeURIComponent(id)}/`], value); setSource(value); setChange(null); setReason(''); } });
  useEffect(() => { if (peopleCreation.writer.action?.ownerHref === href && peopleCreation.writer.action.endpoint.endsWith('/participants')) setPicker('enroll'); },[peopleCreation.writer.action,href]);
  useEffect(() => { if (!change && !write.locked && data) setSource(data); }, [data, change, write.locked]);
  const directRoster = !data?.academic_context || data.enrollment_change_mode === 'initial_setup', rosterChange = change?.kind === 'enroll' || change?.kind === 'end' && change.target === 'enrollments';
  const datedEnrollment = Boolean(data?.supports_dated_enrollment && rosterChange);
  const today = source?.today ?? '';
  const earliestDate = change?.kind === 'end' && change.startsOn && change.startsOn > today ? change.startsOn : today;
  const effectiveDate = chosenDate ?? earliestDate;
  const reviewChange = (next: Change | null) => { setChange(next); setChosenDate(null); setLocalError(''); };
  const changed = !!source && !!data && data.revision !== source.revision, disabled = write.locked || reviewing || !data?.can_manage || changed || rosterChange && !directRoster;
  useScreenExitGuard({ dirty: !!change && !write.action, blocked: write.busy || reviewing, title: 'Leave this group change?', message: 'Unsaved choices will be lost. Accepted changes remain recorded.' });
  const reviewCurrent = async () => { setReviewing(true); setLocalError(''); try { const current = await refresh(); if (!current.can_manage) throw new Error('Your current account cannot manage this group.'); setSource(current); setChange(null); setPicker(null); setReason(''); write.reviewed(); } catch (cause) { setLocalError(errorText(cause)); } finally { setReviewing(false); } };
  const save = () => { if (disabled || !source || !change) return; try {
    const revision = change.kind === 'end' ? change.revision : source.revision;
    const endpoint = `${root}${encodeURIComponent(id)}/${change.kind === 'end' ? `${change.target}/${encodeURIComponent(change.id)}/end/` : change.kind === 'enroll' ? 'enrollments/' : 'instructors/'}`;
    const date = datedEnrollment ? learningOfferingEffectiveDate(effectiveDate, earliestDate) : source.today;
    const body = change.kind === 'end' ? (() => {
      if (reason.trim().length < 3 || reason.trim().length > 500) throw new Error('Add a reason from 3 to 500 characters.');
      return { expected_revision: revision, reason: reason.trim(), ...(datedEnrollment ? { ends_on: date } : {}) };
    })() : change.kind === 'enroll' ? {
      expected_revision: revision, participants: learningOfferingPeople(change.people, [source.current_instructor?.person_id ?? '']), starts_on: date,
    } : { expected_revision: revision, instructor: learningOfferingPeople(change.people, source.enrollments.map(person => person.person_id))[0]!, starts_on: source.today };
    setLocalError(''); void write.run({ endpoint, body, source: { kind: 'offering', sourceId: id, revision } });
  } catch (cause) { setLocalError(errorText(cause)); } };
  if (picker && schoolId) return <LearningPeoplePicker {...{ href, onNavigate }} schoolId={schoolId} instructor={picker === 'appoint'} selected={[]} excluded={picker === 'appoint' ? source?.enrollments.map(person => person.person_id) ?? [] : [...(source?.enrollments.map(person => person.person_id) ?? []), source?.current_instructor?.person_id ?? '']} disabled={disabled || picker === 'enroll' && !directRoster} onCancel={() => { setPicker(null); }} onDone={people => { reviewChange({ kind: picker, people }); setPicker(null); }} />;
  const endTitle = change?.kind === 'end' && change.target === 'enrollments' ? 'End registration' : 'End responsibility';
  return <Page title={change ? change.kind === 'end' ? endTitle : change.kind === 'appoint' ? 'Appoint instructor' : 'Add learners' : source?.name ?? 'Manage learning group'}><ScreenBack title="Back to assignments" disabled={write.busy || reviewing} fallbackHref={hrefWith(href, { group_manage: '' })} /><Pending {...{ write, onNavigate }} />{localError ? <Notice tone="danger" message={localError} /> : null}{loading ? <Loading /> : !data ? <Empty title="Current group access could not be confirmed" message={error} onRetry={() => void reviewCurrent()} /> : !data.can_manage ? <Notice tone="warning" message="Your current account cannot manage this group." /> : null}
    {changed || write.obsolete ? <><Notice tone="warning" message="The saved group changed. Review its current people and responsibility before continuing." /><Button title="Review current group" disabled={write.busy} busy={reviewing} onPress={() => void reviewCurrent()} /></> : null}
    {change ? <><Section title={change.kind === 'end' ? change.name : change.kind === 'appoint' ? change.people[0]!.name : countLabel(change.people.length, 'learner', 'learners')}>
      {change.kind !== 'end' ? change.people.map(person => <Row key={person.id} title={person.name} variant="plain" />) : null}
      {datedEnrollment ? <>
        <TemporalField locale={locale} mode="date" label={change.kind === 'end' ? 'First day out of the group' : 'First day in the group'}
          value={effectiveDate} onChange={setChosenDate} disabled={disabled} variant="surface"
          minimumDate={earliestDate ? new Date(earliestDate + 'T12:00:00') : undefined} />
        <Notice message="Already published sessions need a dated change in Timetable plans. Earlier attendance is kept." />
      </> : <Notice message={change.kind === 'end'
        ? change.target === 'instructors' ? 'Teaching access ends on the current campus date. Existing assignments are not transferred to a replacement.' : 'Registration ends on the current campus date. Submitted history remains. Rejoining does not reopen old assignments.'
        : change.kind === 'enroll' ? 'Included in future publications. Already published audiences stay unchanged.' : 'Can publish new assignments and review assigned work. Existing assignments keep their original reviewer.'} />}
      {change.kind === 'end' ? <Field label="Reason" placeholder="e.g. Moving to another group" value={reason} onChangeText={setReason} maxLength={500} multiline editable={!disabled} /> : null}
    </Section>
    <Button title={change.kind === 'end' ? datedEnrollment ? 'End registration' : 'End today' : change.kind === 'appoint' ? 'Appoint instructor' : 'Add learners'}
      disabled={disabled || change.kind === 'end' && reason.trim().length < 3} busy={write.busy} onPress={save} />
    <ControlButton title="Keep current group" disabled={write.locked || reviewing} onPress={() => { reviewChange(null); setReason(''); }} /></> : source ? <>
      <Section title="Instructor">{source.current_instructor ? <Row title={source.current_instructor.name} detail="Current teaching responsibility"><ControlButton title="End teaching responsibility" kind="danger" disabled={disabled} onPress={() => reviewChange({ kind: 'end', target: 'instructors', id: source.current_instructor!.id, revision: source.current_instructor!.revision, name: source.current_instructor!.name })} /></Row> : <Button title="Choose instructor" kind="secondary" disabled={disabled} onPress={() => setPicker('appoint')} />}</Section>
      <Section title={source.supports_dated_enrollment ? "Learners" : `Learners · ${source.enrollments.length}`}>{directRoster ? <Button title="Choose people" kind="secondary" disabled={disabled || source.enrollments.length >= 100} onPress={() => setPicker('enroll')} /> : <Notice message="This course has published work or timetable history. Use Change elective for a reviewed enrollment change; past records stay with their original course." />}{source.enrollments.map(person => <Row key={person.id} title={person.name} detail={`${person.starts_on > source.today ? "Starts" : "From"} ${workspaceDateLabel(person.starts_on, { locale })}${person.ends_on ? ` · Leaves ${workspaceDateLabel(person.ends_on, { locale })}` : ''}`}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title={`Open ${person.name}`} disabled={write.busy} onPress={() => onNavigate(`/areas/people/participants/${encodeURIComponent(person.person_id)}`)} />{source.academic_context ? <ControlButton title={`Change elective for ${person.name}`} disabled={disabled} onPress={() => onNavigate(`/areas/messages/assignments?${new URLSearchParams({scope:'elective_change',offering_id:id,person_id:person.person_id})}`)} /> : null}{directRoster && !person.ends_on ? <ControlButton title={`End registration for ${person.name}`} kind="danger" disabled={disabled} onPress={() => reviewChange({ kind: 'end', target: 'enrollments', id: person.id, revision: person.revision, name: person.name, startsOn: person.starts_on })} /> : null}</View></Row>)}{!source.enrollments.length ? <Empty title="No current learners" /> : null}</Section>
      {source.supports_dated_enrollment ? <ControlButton title="Open timetable plans" onPress={() => onNavigate('/areas/timetable/planning')} /> : null}
      <InfoDisclosure title="Current campus date"><Notice message={`${workspaceDateLabel(source.today, { locale })} · ${source.timezone}. Published work and submitted attempts retain their existing history.`} /></InfoDisclosure>
    </> : null}
  </Page>;
}

function LearningPeoplePicker({ href, onNavigate, schoolId, instructor, selected, excluded, disabled, onDone, onCancel }: Props & { schoolId: string; instructor: boolean; selected: OfferingPerson[]; excluded: string[]; disabled: boolean; onDone: (people: OfferingPerson[]) => void; onCancel: () => void }) {
  const [search, setSearch] = useState(''), [input, setInput] = useState(''), [page, setPage] = useState(1), [ids, setIds] = useState(selected.map(person => person.id)), [busy, setBusy] = useState(false), [error, setError] = useState(''), [adding,setAdding] = useState<'one'|'bulk'|null>(() => qOf(href).get('group_add_people') === 'bulk' ? 'bulk' : qOf(href).has('group_add_people') ? 'one' : null);
  const peopleCreation = usePeopleCreate(href,schoolId);
  useEffect(() => { if (!instructor && peopleCreation.writer.action?.ownerHref === href && peopleCreation.writer.action.endpoint.endsWith('/participants')) setAdding(value => value ?? 'one'); },[peopleCreation.writer.action,href,instructor]);
  const alive = useRef(true), inFlight = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const personRoot = `/api/v1/schools/${encodeURIComponent(schoolId)}/people/participants`, query = useApi<ParticipantPage>(`${personRoot}?${new URLSearchParams({ search, page: String(page) })}`);
  useScreenExitGuard({ blocked: busy, dirty: ids.join(',') !== selected.map(person => person.id).join(','), title: 'Leave person selection?', message: 'Unconfirmed selection changes will be lost.' });
  const finish = async () => { if (disabled || inFlight.current || !ids.length) return; inFlight.current = true; setBusy(true); setError(''); try {
    const transport = captureApiContext();
    const current = await Promise.all(ids.map(async id => { const person = await apiFetch<ParticipantDetail>(`${personRoot}/${encodeURIComponent(id)}`); transport.assertCurrent(); if (!alive.current) throw new Error('This person selection is no longer active.'); if (person.id !== id || !Number.isSafeInteger(person.revision) || person.revision < 1 || !person.label?.trim()) throw new Error('A selected person could not be confirmed.'); if (instructor && (!person.has_account || person.account_state === 'inactive')) throw new Error('The instructor needs current active app access.'); return { id: person.id, name: person.label, revision: person.revision }; }));
    transport.assertCurrent(); learningOfferingPeople(current, excluded); if (instructor && current.length !== 1) throw new Error('Choose one instructor.'); if (alive.current) onDone(current);
  } catch (cause) { if (alive.current) setError(errorText(cause)); } finally { inFlight.current = false; if (alive.current) setBusy(false); } };
  const useAddedPeople = (added: Array<{ id: string; label: string; revision: number }>) => {
    if (inFlight.current) return; inFlight.current = true; setBusy(true); setError('');
    const transport = captureApiContext(), selectedIds = [...new Set([...ids,...added.map(person => person.id)])];
    void Promise.all(selectedIds.map(async id => { const current = await apiFetch<ParticipantDetail>(`${personRoot}/${encodeURIComponent(id)}`); transport.assertCurrent(); if (current.id !== id || !current.label?.trim() || !Number.isSafeInteger(current.revision) || current.revision < 1 || excluded.includes(current.id)) throw new Error('A current person is not eligible for this learner selection.'); return { id: current.id, name: current.label, revision: current.revision }; })).then(next => { transport.assertCurrent(); if (!alive.current) return;
      learningOfferingPeople(next,excluded); onDone(next);
    }).catch(cause => { if(alive.current) setError(errorText(cause)); }).finally(() => { inFlight.current = false; if(alive.current) setBusy(false); });
  };
  if (!instructor && adding) return <Page title="Add learners"><ScreenBack priority={2} title="Choose learners" disabled={busy || peopleCreation.writer.busy} onPress={() => setAdding(null)} />{adding === 'bulk' ? <NativePeopleBulkCreate href={href} onClose={() => setAdding(null)} onDone={useAddedPeople} /> : <NativePeopleCreate href={href} onClose={() => setAdding(null)} onCreated={person => useAddedPeople([person])} />}{busy ? <Loading label="Checking confirmed people…" /> : null}{error ? <Notice tone="danger" message={error} /> : null}</Page>;
  return <Page title={instructor ? 'Choose instructor' : 'Choose learners'} subtitle={instructor ? 'One person with active app access' : `${ids.length} selected · up to 100 people`}><ScreenBack priority={1} title="Learning group" disabled={busy || peopleCreation.writer.busy} onPress={onCancel} /><ControlButton title="Cancel selection" disabled={busy} onPress={onCancel} /><SearchField label="Find a person" placeholder="Name or campus affiliation" value={input} onChangeText={setInput} onSubmit={() => { setSearch(input.trim()); setPage(1); }} onClear={() => { setInput(''); setSearch(''); setPage(1); }} disabled={busy || disabled} />{error ? <Notice tone="danger" message={error} /> : null}
    {!instructor && query.data?.capabilities?.can_manage_enrollment === true ? <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}><ControlButton title="Add a person" disabled={busy || disabled || ids.length >= 100} onPress={() => setAdding('one')} /><ControlButton title="Import reviewed people" disabled={busy || disabled || ids.length >= 100} onPress={() => setAdding('bulk')} /></View> : null}
    {query.isPending ? <Loading /> : query.isError || !query.data ? <Empty title="People could not load" message={query.error?.message} onRetry={() => void query.refetch()} /> : <><Section title="Campus people">{query.data.results.filter(person => !excluded.includes(person.id)).map(person => { const unavailable = instructor && (!person.has_account || person.account_state === 'inactive'), chosen = ids.includes(person.id); return <Row key={person.id} title={person.label} detail={unavailable ? 'Needs active app access' : person.is_you ? 'You' : person.affiliations.join(' · ') || 'Campus person'} status={chosen ? 'Selected' : undefined} onPress={busy || disabled || unavailable || !instructor && ids.length >= 100 && !chosen ? undefined : () => setIds(instructor ? [person.id] : chosen ? ids.filter(id => id !== person.id) : [...ids, person.id])} />; })}{!query.data.results.filter(person => !excluded.includes(person.id)).length ? <Empty title="No matching people" /> : null}</Section><Pages page={page} hasMore={page * query.data.page_size < query.data.total} disabled={busy || disabled} onPage={setPage} /></>}
    <Button title={instructor ? 'Use instructor' : `Use ${ids.length} ${ids.length === 1 ? 'person' : 'people'}`} disabled={disabled || !ids.length} busy={busy} onPress={() => void finish()} />
  </Page>;
}
