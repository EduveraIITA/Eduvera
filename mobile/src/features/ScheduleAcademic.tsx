import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { academicCalendarChoiceLabel } from '../lib/academic-calendar-choice';
import { ScheduleRoomField } from './ScheduleRoomField';
import { useWorkspaceCampusView } from '../ui/WorkspaceCampusContext';
import { CampusFilter } from '../ui/CampusFilter';
import { timetableCampusParams, timetableCampusRoute, timetableClassChoices } from '../lib/timetable-class-campus';
import { academicYearInput, academicYearLabel, academicYearReuseOptions } from '../lib/academic-year';
import { AcademicPlannerLesson } from './AcademicPlannerLesson';
import { RecurringTimetableGrid, recurringWeekdays } from './RecurringTimetableGrid';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import type { SchedulePeriod } from '../../../packages/contracts/src/schedule-period';
import { workspaceDateLabel } from '../lib/workspace-labels';
import type { ScheduleScreen as AcademicData, ScheduleVersion } from '../../../packages/contracts/src/wire/features/schedule-planning/api';
import { buildDayTimings } from '../../../packages/contracts/src/schedule-timings';
import { useSession } from '../auth/SessionProvider';
import { getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useNativePendingAction, type NativePendingInput } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { academicDateRange, academicScheduleRead, academicScheduleRefreshPath, cleanSchedulePeriod, validateSchedulePeriods, verifyPreparedAcademicYear, verifySavedRecurringPeriodLinks } from '../lib/schedule-academic-policy';
import { nativeCalendarShiftDay, nativeCalendarValidDate } from '../lib/native-calendar';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, SegmentedControl } from '../ui/DomainControls';
import { ChoiceList, ScheduleTeacherField, ScheduleTimeField, scheduleHref } from './ScheduleControls';

type Props = { href: string; schoolId: string; onNavigate: (href: string) => void };
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function ScheduleAcademic({ href, schoolId, onNavigate }: Props) {
  const { complete } = useCampusNavigation(href);
  const [closureCampusId, setClosureCampusId] = useState<string>();
  const q = new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? ''), term = q.get('term') ?? undefined, path = academicScheduleRead(term), query = useApi<AcademicData>(path);
  const { user, environment, scopeKey } = useSession(), cache = useQueryClient(), [accepted, setAccepted] = useState<{ data: AcademicData; term?: string; version?: string; preparedYear: boolean } | null>(null), [message, setMessage] = useState(''), [generation, setGeneration] = useState(0), [acknowledgedLessonDraft,setAcknowledgedLessonDraft]=useState<string|null>(null),[acknowledgedLessonSave,setAcknowledgedLessonSave]=useState<{id:string;revision:number}|null>(null);
  const owningData = query.data?.school_id === schoolId ? query.data : undefined, requestedSource = q.get('version') ?? q.get('review'), linkedVersion = owningData?.versions.find(item => item.id === requestedSource), owningClassId = q.get('class') ?? linkedVersion?.class_section_id, owningDraft = owningData?.versions.find(item => item.class_section_id === owningClassId && item.state === 'draft');
  const captureOperation = useOperationContext(JSON.stringify([href, 'academic_schedule', schoolId, owningData?.selected_term_id ?? term ?? null, owningClassId ?? null, linkedVersion?.id ?? requestedSource ?? null, owningDraft?.id ?? schoolId]));
  const write = useNativePendingAction<AcademicData>({ scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'schedule', ownerHref: href, refreshPath: academicScheduleRead(query.data?.school_id === schoolId ? query.data.selected_term_id ?? term : term), resolveRefreshPath: academicScheduleRefreshPath, captureOperation,
    accepted: async (value, assertCurrent, action) => { if (!value || value.school_id !== schoolId || !Array.isArray(value.versions) || !Array.isArray(value.terms)) throw new Error('The academic schedule read did not match this institution.'); const read = new URL(action.refreshPath, 'https://thatcampus.invalid'), version = read.searchParams.get('version_id') ?? undefined, selectedTerm = read.searchParams.get('term_id') ?? undefined;
      if (selectedTerm && value.selected_term_id !== selectedTerm) throw new Error('The academic schedule read selected a different term.'); if (version && action.endpoint.endsWith('/discard') ? value.versions.some(item => item.id === version) : version && !value.versions.some(item => item.id === version)) throw new Error('The exact accepted version could not be verified.');
      verifyPreparedAcademicYear(value, action);
      verifySavedRecurringPeriodLinks(value, action, version);
      await cache.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' }); assertCurrent(); if(action.endpoint==='/api/v1/schedule-planning/drafts'&&version)setAcknowledgedLessonDraft(version);if(action.endpoint.endsWith('/save')&&action.source?.kind==='academic_schedule')setAcknowledgedLessonSave({id:action.source.sourceId,revision:action.source.revision}); setAccepted({ data: value, term: selectedTerm, version, preparedYear: action.endpoint === '/api/v1/schedule-planning/years' }); } });
  useEffect(() => {
    if (!accepted || write.action || write.busy) return;
    cache.setQueryData(['campus', scopeKey, academicScheduleRead(accepted.term)], accepted.data);
    if (!accepted.preparedYear && accepted.term === query.data?.selected_term_id && accepted.term !== term) {
      cache.setQueryData(['campus', scopeKey, path], accepted.data);
    }
    setMessage(accepted.preparedYear ? 'Academic year prepared. Review and activate its teaching periods when you are ready.' : 'The schedule change was saved.');
    setGeneration(value => value + 1);
    setAccepted(null);
    if (accepted.preparedYear && accepted.term && accepted.term !== term) {
      complete(scheduleHref(href, { term: accepted.term, settings: '', class: '', version: '', review: '', period: '' }));
    } else if (accepted.version && !accepted.data.versions.some(version => version.id === accepted.version)) {
      onNavigate(scheduleHref(href, { version: '', review: '', period: '' }));
    }
  }, [accepted, write.action, write.busy, scopeKey, cache, path, query.data?.selected_term_id, href, term, onNavigate, complete]);
  const data = query.data?.school_id === schoolId && (!term || query.data.selected_term_id === term) ? query.data : undefined, section = q.get('settings') ?? (href.split('#')[0]!.split('?')[0]?.endsWith('/settings') ? 'home' : 'pattern'), requestedVersion = q.get('version') ?? q.get('review'), exactVersion = data?.versions.find(version => version.id === requestedVersion), classId = q.get('class') ?? exactVersion?.class_section_id, selectedClass = data?.classes.find(item => item.id === classId);
  const campus = useWorkspaceCampusView(timetableCampusParams(q, Boolean(classId || requestedVersion)));
  const campusId = campus.campusId ?? '';
  const campusRoute = timetableCampusRoute(campusId, campus.followsShared);
  const classes = timetableClassChoices(data?.classes ?? [], data?.campuses, campusId, selectedClass?.id);
  const changeCampus = (id: string) => {
    const next = campus.selectCampus(id);
    onNavigate(scheduleHref(href, { campus_id: next.campus_id ?? '', campus_context: next.campus_context ?? 'exact',
      class: '', version: '', review: '', period: '', day: '' }));
  };
  const readLocked=write.locked||query.isError;
  const run = (input: NativePendingInput) => query.isError?Promise.resolve(false):write.run({ ...input, serverKey: input.replayPolicy === 'inspect_only' ? null : 'idempotency_key', body: input.replayPolicy === 'inspect_only' ? input.body : { ...input.body, school_id: schoolId } });
  return <Page avoidDockOverlap={section !== 'home'} title={section === 'year' ? 'Prepare academic year' : section === 'pattern' ? 'Class timetable' : section === 'coverage' ? 'Teaching time targets' : section === 'closures' ? 'Working days and holidays' : 'Schedule settings'} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}><ScreenBack title={section === 'home' ? 'Plan timetable' : 'Schedule settings'} preferFallback={section !== 'home'} titleWhenReturningToFallback disabled={write.busy} fallbackHref={scheduleHref(section === 'home' ? '/areas/timetable/planning' : '/areas/timetable/planning/settings', campusRoute)} />
    {write.error ? <Notice tone="danger" message={write.error} /> : null}{write.resumeHref ? <Button title="Return to retained schedule action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : write.action ? <Button title={write.action.phase === 'accepted' ? 'Refresh saved schedule' : write.action.replayPolicy === 'inspect_only' ? 'Inspect saved settings' : 'Retry identical schedule action'} busy={write.busy} onPress={() => void write.recover()} /> : null}{message ? <Notice tone="success" message={message} /> : null}{query.isError&&data?<Notice tone="warning" message="The current academic source could not be refreshed. Your local edits are kept; actions are paused until the exact source reloads."/>:null}
    {query.isPending ? <Loading /> : !data ? <Empty title="Academic settings are unavailable" message={query.error?.message ?? 'The response did not match the exact selected institution and term.'} onRetry={() => void query.refetch()} /> : !['home', 'year', 'closures', 'coverage', 'pattern'].includes(section) ? <Empty title="This academic settings link is unavailable" /> : <>
      {['home', 'pattern', 'coverage'].includes(section) && (data.campuses || campusId) ? <CampusFilter variant="surface" campuses={data.campuses} value={campusId} disabled={readLocked} onChange={changeCampus} /> : null}
      {selectedClass && campusId && selectedClass.campus_id !== campusId ? <Notice message="The linked class is outside the selected campus filter." /> : null}
      {(section !== 'year' || !!message) && data.terms.find(item => item.id === data.selected_term_id && !item.is_active) ? <View style={{ gap: 8 }}><Notice variant="plain" message="This teaching period is prepared. Activate it when you are ready to use it for enrollment and daily operations." /><ControlButton title="Review and activate teaching period" disabled={readLocked} onPress={() => { const selected = data.terms.find(item => item.id === data.selected_term_id)!; onNavigate(`/more/setup/institution/academics?${new URLSearchParams({ academic_catalog: 'terms', academic_edit: selected.id, ...(selected.calendar_id ? { calendar_id: selected.calendar_id } : {}) })}`); }} /></View> : null}
      {section !== 'year' ? <ChoiceMenu variant="surface" label="Term" showLabel wrapSelectedLabel value={data.selected_term_id ?? ''} options={data.terms.map(item => ({ value: item.id, label: `${academicCalendarChoiceLabel(item)}${item.is_active ? '' : ' · Prepared'}` }))} disabled={readLocked} onChange={value => onNavigate(scheduleHref(href, { ...campusRoute, term: value, class: '', version: '', review: '', period: '' }))} /> : null}
      {section === 'home' ? <Section title="Academic settings"><ListGroup inset borderless><Row variant="plain" icon="schedulePlanning" iconDestination="/areas/timetable/planning" title="Prepare academic year" detail="Set up terms and reuse an existing structure" attentionHref={scheduleHref(href, { settings: 'year' })} onPress={() => onNavigate(scheduleHref(href, { settings: 'year' }))} /><Row variant="plain" separator icon="calendar" iconDestination="/areas/timetable/planning" title="Working days and holidays" detail="Manage closures and teaching days" attentionHref={scheduleHref(href, { settings: 'closures' })} onPress={() => onNavigate(scheduleHref(href, { settings: 'closures' }))} /><Row variant="plain" separator icon="feedback" iconDestination="/areas/timetable/planning" title="Teaching time targets" detail="Review class and subject time" attentionHref={scheduleHref(href, { settings: 'coverage' })} onPress={() => onNavigate(scheduleHref(href, { settings: 'coverage' }))} /><Row variant="plain" separator icon="timetable" iconDestination="/areas/timetable/planning" title="Recurring class timetable" detail="Plan and publish a repeating schedule" attentionHref={scheduleHref(href, { ...campusRoute, settings: 'pattern', class: '', version: '', review: '', period: '' })} onPress={() => onNavigate(scheduleHref(href, { ...campusRoute, settings: 'pattern', class: '', version: '', review: '', period: '' }))} /><Row variant="plain" separator icon="schedule" iconDestination="/areas/timetable/planning" title="Daily Plan" detail="Change the timetable for one day" attentionHref={scheduleHref('/areas/timetable/planning/day', campusRoute)} onPress={() => onNavigate(scheduleHref('/areas/timetable/planning/day', campusRoute))} /></ListGroup></Section> : section === 'year' ? <AcademicYear key={generation} data={data} disabled={readLocked} busy={write.busy} onSave={body => void run({ endpoint: '/api/v1/schedule-planning/years', body, source: { kind: 'academic_year', sourceId: schoolId, revision: 0 } })} /> : section === 'closures' ? <AcademicClosures key={`${data.selected_term_id}:${generation}`} data={data} initialCampus={closureCampusId ?? campusId} onCampusChange={setClosureCampusId} onReview={() => setMessage('')} disabled={readLocked} busy={write.busy} run={run} /> : <>
        <ChoiceMenu label="Class or batch" showLabel value={selectedClass?.id ?? ''} options={[{ value: '', label: 'Choose a class or batch' }, ...classes]} disabled={readLocked} onChange={value => onNavigate(scheduleHref(href, { ...campusRoute, class: value, version: '', review: '', period: '' }))} />
        {requestedVersion && (!exactVersion || exactVersion.class_section_id !== selectedClass?.id) ? <Empty title="This exact timetable version is unavailable in the selected class and term" /> : classId && !selectedClass ? <Empty title="This class is no longer available in the current term" /> : !selectedClass ? classes.length ? null : <Empty title={campusId ? "No classes match the selected campus" : "No classes in this term"} /> : section === 'coverage' ? <AcademicTargets key={`${data.selected_term_id}:${selectedClass.id}:${generation}`} data={data} classId={selectedClass.id} disabled={readLocked} busy={write.busy} run={run} /> : q.has('period')&&q.has('date')?nativeCalendarValidDate(q.get('date')??'')?<AcademicPlannerLesson key={`${data.selected_term_id}:${selectedClass.id}:${q.get('date')}:${q.get('period')}`} data={data} date={q.get('date')!} classId={selectedClass.id} periodId={q.get('period')!} href={href} disabled={readLocked} busy={write.busy} campusRoute={campusRoute} acknowledgedDraftId={acknowledgedLessonDraft} acknowledgedSave={acknowledgedLessonSave} run={run}/>:<Empty title="This linked lesson has an invalid date"/> : <AcademicPattern key={`${data.selected_term_id}:${selectedClass.id}:${generation}`} data={data} selectedClass={selectedClass} campusRoute={campusRoute} disabled={readLocked} busy={write.busy} run={run} href={href} onNavigate={onNavigate} />}
      </>}
    </>}
  </Page>;
}
type FormProps = { data: AcademicData; disabled: boolean; busy: boolean };
type NewYearTerm = { name: string; starts_on: string; ends_on: string; source_term_id?: string };

function AcademicYear({ data, disabled, busy, onSave }: FormProps & { onSave: (body: Record<string, unknown>) => void }) {
  const { locale } = useInstitutionCalendarPreferences(data.school_id);
  const calendars = data.year_preparation?.calendars ?? [];
  const [calendarId, setCalendarId] = useState(() => {
    const current = data.terms.find(term => term.id === data.selected_term_id)?.calendar_id;
    return calendars.some(item => item.id === current) ? current! : '';
  });
  const [name, setName] = useState('');
  const [source, setSource] = useState('');
  const [terms, setTerms] = useState<NewYearTerm[]>([{ name: 'Term 1', starts_on: '', ends_on: '' }]);
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  const classYears = (data.year_preparation?.class_years ?? data.terms)
    .filter(item => (item.calendar_id ?? '') === calendarId).map(item => item.academic_year);
  const sourceOptions = academicYearReuseOptions(classYears);
  const matchingYears = new Set(classYears.filter(year => academicYearLabel(year) === source));
  const ambiguousSource = !!calendarId && !!source && matchingYears.size > 1;
  const sourceTerms = matchingYears.size === 1 ? data.terms.filter(term =>
    term.calendar_id === calendarId && matchingYears.has(term.academic_year)) : [];
  const calendar = calendars.find(item => item.id === calendarId);

  useScreenExitGuard({ dirty: !!name && !disabled, blocked: busy, title: 'Leave this academic year?', message: 'Only a saved preparation is retained.' });
  const changeTerm = (index: number, value: Partial<NewYearTerm>) =>
    setTerms(old => old.map((item, at) => at === index ? { ...item, ...value } : item));
  const chooseSource = (value: string) => {
    setSource(value);
    setTerms(old => old.map(({ source_term_id, ...term }) => term));
  };
  const prepare = () => {
    const year = academicYearInput(name);
    const sorted = [...terms].sort((a,b) => a.starts_on.localeCompare(b.starts_on));
    if (ambiguousSource) throw new Error('This source year has several saved class structures. Review it in Academic structure before copying.');
    if (calendarId && !calendar || source && !sourceOptions.some(item => item.value === source)
      || terms.some(term => term.source_term_id && !sourceTerms.some(item => item.id === term.source_term_id))) {
      throw new Error('Choose a current calendar, class year and timetable source.');
    }
    if (new Set(terms.map(term => term.name.trim())).size !== terms.length || sorted.some((term, index) =>
      !term.name.trim() || term.name.length > 100 || !nativeCalendarValidDate(term.starts_on) || !nativeCalendarValidDate(term.ends_on)
      || term.starts_on <= data.school_date || term.ends_on < term.starts_on || Date.parse(term.ends_on) - Date.parse(term.starts_on) > 370 * 86_400_000
      || index > 0 && sorted[index - 1]!.ends_on >= term.starts_on)) {
      throw new Error('Use distinct term names and future, non-overlapping date ranges of up to 371 days.');
    }
    return { academic_year:year, ...(calendarId ? { calendar_id:calendarId } : {}), ...(source ? { source_year:source } : {}),
      terms:terms.map(({ source_term_id, ...term }) => ({ ...term, name:term.name.trim(), ...(source_term_id ? { source_term_id } : {}) })) };
  };
  const submit = () => {
    try {
      const body = prepare();
      setError('');
      if (review) onSave(body);
      else setReview(true);
    } catch (cause) { setError((cause as Error).message); }
  };
  if (review) return <>
    <Facts items={[{ label:'Academic calendar', value:calendar?.name ?? 'Institution calendar' },
      { label:'Academic year', value:academicYearLabel(name) }, { label:'Reuse class structure', value:source || 'Start fresh' }]} />
    {terms.map((term,index) => <Row key={index} title={term.name.trim()}
      detail={`${workspaceDateLabel(term.starts_on, { locale })} – ${workspaceDateLabel(term.ends_on, { locale })}${calendarId && source ? ' · ' +
        (sourceTerms.find(item => item.id === term.source_term_id)?.name ?? 'No timetable draft') : ''}`} />)}
    <Notice message="Terms remain inactive. Copied timetables are drafts. Learners and holiday dates stay in their original year." />
    {error ? <Notice tone="danger" message={error} /> : null}
    <Button title="Prepare academic year" disabled={disabled} busy={busy} onPress={submit} />
    <ControlButton title="Keep editing" disabled={disabled} onPress={() => setReview(false)} />
  </>;
  return <>
    {calendars.length ? <ChoiceMenu label="Academic calendar" showLabel wrapSelectedLabel value={calendarId} disabled={disabled}
      options={[{ value:'', label:'Institution calendar' }, ...calendars.map(item => ({ value:item.id,label:item.name }))]}
      onChange={value => { setCalendarId(value); chooseSource(''); }} /> : null}
    <Field label="Academic year" value={name} onChangeText={setName} maxLength={9} editable={!disabled} placeholder="2027-28" />
    <ChoiceMenu label="Reuse class structure" showLabel value={source} options={[{ value:'',label:'Start fresh' }, ...sourceOptions]}
      disabled={disabled} onChange={chooseSource} />
    {terms.map((term,index) => <Section key={index} title={`Term ${index + 1}`}>
      <Field placeholder="e.g. Autumn term" label="Term name" value={term.name} onChangeText={value => changeTerm(index,{ name:value })}
        maxLength={100} editable={!disabled} />
      <TemporalField locale={locale} label="Starts on" mode="date" value={term.starts_on} disabled={disabled} onChange={value => changeTerm(index,{ starts_on:value })} />
      <TemporalField locale={locale} label="Ends on" mode="date" value={term.ends_on} disabled={disabled} onChange={value => changeTerm(index,{ ends_on:value })} />
      {calendarId && source && sourceTerms.length ? <ChoiceMenu label="Copy timetable from" showLabel wrapSelectedLabel
        value={term.source_term_id ?? ''} disabled={disabled}
        options={[{ value:'',label:'No timetable draft' }, ...sourceTerms.map(item => ({ value:item.id,label:item.name }))]}
        onChange={value => changeTerm(index,{ source_term_id:value || undefined })} /> : null}
      {index ? <ControlButton title="Remove term" disabled={disabled} onPress={() => setTerms(old => old.filter((_,at) => at !== index))} /> : null}
    </Section>)}
    {terms.length < 6 ? <ControlButton title="Add term" disabled={disabled}
      onPress={() => setTerms(old => [...old, { name:`Term ${old.length + 1}`, starts_on:'', ends_on:'' }])} /> : null}
    {error ? <Notice tone="danger" message={error} /> : null}
    <Button title="Review academic year" disabled={disabled} onPress={submit} />
  </>;
}
function AcademicPattern({ data, selectedClass, disabled: globalDisabled, busy, run, href, onNavigate, campusRoute }: FormProps & { campusRoute: ReturnType<typeof timetableCampusRoute>; selectedClass: AcademicData['classes'][number]; run: (input: NativePendingInput) => Promise<boolean>; href: string; onNavigate: Props['onNavigate'] }) {
  const { locale } = useInstitutionCalendarPreferences(data.school_id, selectedClass.campus_id ?? undefined);
  const q = new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? ''), periodId = q.get('period'), requestedDay = Number(q.get('day')), focused = [...data.versions.flatMap(version => version.periods.map(period => ({ ...period, classId: version.class_section_id }))), ...data.slots.map(period => ({ ...period, title: period.display_title, classId: period.class_section_id }))].find(period => period.id === periodId && period.classId === selectedClass.id && (!Number.isInteger(requestedDay) || requestedDay < 1 || requestedDay > 7 || period.weekday === requestedDay));
  const term = data.terms.find(term => term.id === data.selected_term_id), versions = data.versions.filter(version => version.class_section_id === selectedClass.id), latestDraft = versions.find(version => version.state === 'draft'), [draft, setDraft] = useState(latestDraft), tomorrow = nativeCalendarShiftDay(data.school_date, 1), [from, setFrom] = useState(draft?.starts_on ?? (term && term.starts_on > tomorrow ? term.starts_on : tomorrow)), [until, setUntil] = useState(draft?.ends_on ?? term?.ends_on ?? ''), [periods, setPeriods] = useState<SchedulePeriod[]>(draft?.periods.map(cleanSchedulePeriod) ?? []), [editing, setEditing] = useState<SchedulePeriod | null>(() => draft?.periods.find(period => period.id === periodId) ?? null), [day, setDay] = useState(focused?.weekday ?? (Number.isInteger(requestedDay) && requestedDay >= 1 && requestedDay <= 7 ? requestedDay : 1)), [targets, setTargets] = useState<string[]>([]), [review, setReview] = useState(false), [error, setError] = useState('');
  const stale = draft?.id !== latestDraft?.id || draft?.revision !== latestDraft?.revision, disabled = globalDisabled || stale, [copySource, setCopySource] = useState('');
  const dayOptions = recurringWeekdays.map((label, index) => ({ value: String(index + 1), label }));
  const dayNumbers = new Set(periods.filter(period => period.weekday === day).map(period => period.period_number));
  const nextPeriodNumber = Array.from({ length: 24 }, (_, index) => index + 1).find(number => !dayNumbers.has(number));
  const published = versions.filter(version => version.state === 'published' && !version.baseline);
  const regular = versions.find(version => version.state === 'published' && version.baseline)?.periods
    ?? data.slots.filter(slot => slot.class_section_id === selectedClass.id).map(slot => ({ ...slot, title: slot.display_title }));
  const chooseDay = (value: number) => { setDay(value); setTargets([]); };
  const dirty = !!draft && (from !== draft.starts_on || until !== draft.ends_on || JSON.stringify(periods) !== JSON.stringify(draft.periods.map(cleanSchedulePeriod)));
  useScreenExitGuard({ dirty: (dirty || !!editing) && !globalDisabled, blocked: busy, title: 'Leave this timetable draft?', message: 'Only saved periods and dates remain in the draft.' });
  const save = () => { try { academicDateRange(from, until, data); const checked = validateSchedulePeriods(periods, data); setError(''); void run({ endpoint: draft ? `/api/v1/schedule-planning/${draft.id}/save` : '/api/v1/schedule-planning/drafts', body: draft ? { expected_revision: draft.revision, starts_on: from, ends_on: until, periods: checked } : { term_id: term?.id, class_section_id: selectedClass.id, starts_on: from, ends_on: until, ...(copySource ? { source_id: copySource } : {}) }, source: { kind: 'academic_schedule', sourceId: draft?.id ?? data.school_id, revision: draft?.revision ?? 0 } }); } catch (cause) { setError((cause as Error).message); } };
  const shift = selectedClass.shift_starts_at && selectedClass.shift_ends_at ? {
    start: selectedClass.shift_starts_at.slice(0, 5), end: selectedClass.shift_ends_at.slice(0, 5),
  } : undefined;
  const termWindow = data.campus_term_windows?.find(window => window.campus_id === selectedClass.campus_id);
  const placedCampus = data.campuses?.find(campus => campus.id === selectedClass.campus_id);
  if (!term) return <Empty title="Choose an academic term" />;
  if (periodId && !focused) return <><Empty title="This exact period is unavailable in the linked class and day" /><ControlButton title="Review current class timetable" onPress={() => onNavigate(scheduleHref(href, { period: '', day: '' }))} /></>;
  return <>{focused && !draft?.periods.some(period => period.id === periodId) ? <Section title="Linked published period"><Row title={`P${focused.period_number} · ${focused.title}`} detail={`${days[focused.weekday - 1]} · ${focused.starts_at.slice(0, 5)} – ${focused.ends_at.slice(0, 5)}`} /><Notice message="This source period remains published. A new dated draft is reviewed separately." /></Section> : null}{stale ? <><Notice tone="warning" message="This timetable draft changed. Your local edits remain. Review the current saved draft before continuing." /><Button title="Use current saved draft" disabled={globalDisabled} onPress={() => { setDraft(latestDraft); setFrom(latestDraft?.starts_on ?? tomorrow); setUntil(latestDraft?.ends_on ?? term.ends_on); setPeriods(latestDraft?.periods.map(cleanSchedulePeriod) ?? []); setEditing(null); setReview(false); }} />{latestDraft && draft ? <ControlButton title="Keep my edits and review again" disabled={globalDisabled} onPress={() => { setDraft(latestDraft); setReview(false); }} /> : null}</> : null}<Section title={draft ? 'Draft timetable' : 'Prepare a dated timetable'}>{termWindow && placedCampus ? <Notice message={termWindow.starts_on <= termWindow.ends_on
    ? `${placedCampus.name} term window · ${workspaceDateLabel(termWindow.starts_on, { locale })} – ${workspaceDateLabel(termWindow.ends_on, { locale })}`
    : `${placedCampus.name} has no dates within the updated institution term. Review campus term windows.`} /> : null}{shift ? <Facts items={[{ label: 'Coaching shift · campus time', value: `${shift.start}–${shift.end}` }]} /> : null}<TemporalField locale={locale} label="Applies from" mode="date" value={from} disabled={disabled} onChange={value => { setFrom(value); setReview(false); }} /><TemporalField locale={locale} label="Through" mode="date" value={until} disabled={disabled} onChange={value => { setUntil(value); setReview(false); }} /><Notice message="Earlier dates remain unchanged. The regular timetable resumes after the end date. Today’s exceptions use Daily Plan." />{error ? <Notice tone="danger" message={error} /> : null}{!draft || dirty ? <Button title={draft ? 'Save draft changes' : 'Prepare timetable draft'} disabled={disabled || !!editing} busy={busy} onPress={save} /> : null}</Section>
    {!draft && data.versions.some(version => version.state === 'published' && !version.baseline && version.class_section_id !== selectedClass.id) ? <ChoiceMenu label="Reuse a published arrangement" showLabel value={copySource} options={[{ value: '', label: 'Current arrangement for this class' }, ...data.versions.filter(version => version.state === 'published' && !version.baseline && version.class_section_id !== selectedClass.id).map(version => ({ value: version.id, label: `${data.classes.find(item => item.id === version.class_section_id)?.name ?? 'Class'} · ${workspaceDateLabel(version.starts_on, { locale })}` }))]} disabled={disabled} onChange={setCopySource} /> : null}
    {draft ? <>{!periods.length ? <AcademicTimings room={selectedClass.room_number} shift={shift} disabled={disabled} onUse={rows => { setPeriods(rows); setReview(false); }} /> : null}<Section title="Draft week">{periods.length ? <RecurringTimetableGrid periods={periods} teachers={[...data.teachers, ...(data.recurring_staff_without_login ?? [])]} places={data.recurring_places} onEdit={disabled || editing ? undefined : period => { chooseDay(period.weekday); setEditing(period); }} /> : <Notice message="Add the first period or generate lesson timings." />}
        <ChoiceMenu label="Day for adding or copying periods" showLabel value={String(day)} options={dayOptions} disabled={disabled || !!editing} onChange={value => chooseDay(Number(value))} />
        <Button title="Add period" kind="secondary" disabled={disabled || !!editing || nextPeriodNumber === undefined} onPress={() => {
          if (nextPeriodNumber === undefined) return;
          setEditing({ id: Crypto.randomUUID(), weekday: day, period_number: nextPeriodNumber, starts_at: '09:00', ends_at: '09:45', title: '', slot_type: 'class', subject_id: null, teacher_user_id: null, room: selectedClass.room_number });
        }} />
      </Section>
      {editing ? <PeriodEditor key={editing.id} initial={editing} occupiedNumbers={new Set(periods.filter(item => item.weekday === editing.weekday && item.id !== editing.id).map(item => item.period_number))} data={data} disabled={disabled} onClose={() => setEditing(null)} onRemove={() => { setPeriods(old => old.filter(period => period.id !== editing.id)); setEditing(null); setReview(false); }} onSave={period => { setPeriods(old => [...old.filter(item => item.id !== period.id), period].sort((a, b) => a.weekday - b.weekday || a.period_number - b.period_number)); setEditing(null); setReview(false); }} /> : null}
      <Disclosure title="Copy this day"><Notice message="Replace periods on the explicitly selected weekdays." /><ChoiceList label="Replace days" options={days.flatMap((label, index) => index + 1 === day ? [] : [{ id: String(index + 1), label }])} ids={targets} disabled={disabled} onChange={setTargets} /><Button title="Copy to selected weekdays" kind="secondary" disabled={disabled || !!editing || !targets.length || !periods.some(period => period.weekday === day)} onPress={() => { setPeriods(old => [...old.filter(period => !targets.includes(String(period.weekday))), ...targets.flatMap(target => old.filter(period => period.weekday === day).map(period => ({ ...period, id: Crypto.randomUUID(), weekday: Number(target) })))].sort((a, b) => a.weekday - b.weekday || a.period_number - b.period_number)); setTargets([]); setReview(false); }} /></Disclosure>
      <Disclosure title="Teaching allocation">{data.subjects.filter(subject => periods.some(period => period.subject_id === subject.id)).map(subject => <Row key={subject.id} variant="plain" title={subject.name} detail={`${periods.filter(period => period.subject_id === subject.id).length} lessons per repeating week`} />)}</Disclosure>
      {review ? <Section title="Publish this exact timetable?"><Facts items={[{ label: 'Class', value: selectedClass.name }, { label: 'Dates', value: `${workspaceDateLabel(draft.starts_on, { locale })} – ${workspaceDateLabel(draft.ends_on, { locale })}` }, { label: 'Periods', value: String(draft.periods.length) }]} /><Notice message="Period times use the room’s campus, then the class’s campus, then the institution. We’ll check teacher, class and room availability for each date." /><Button title="Confirm and publish timetable" disabled={disabled || !!editing || dirty || !draft.periods.length || draft.periods.some(period => period.slot_type === 'class' && !period.teacher_user_id && !period.teacher_person_id)} busy={busy} onPress={() => void run({ endpoint: `/api/v1/schedule-planning/${draft.id}/publish`, body: { expected_revision: draft.revision }, source: { kind: 'academic_schedule', sourceId: draft.id, revision: draft.revision } })} /><ControlButton title="Keep editing" disabled={disabled} onPress={() => setReview(false)} /></Section> : <Button title="Review timetable publication" disabled={disabled || !!editing || dirty || !draft.periods.length} onPress={() => setReview(true)} />}
      <Disclosure title="Discard private draft"><Notice message="Discarding removes only this unpublished draft. Published arrangements remain unchanged." /><Button title="Discard this draft" kind="danger" disabled={disabled} onPress={() => void run({ endpoint: `/api/v1/schedule-planning/${draft.id}/discard`, body: { expected_revision: draft.revision }, source: { kind: 'academic_schedule', sourceId: draft.id, revision: draft.revision } })} /></Disclosure>
    </> : null}
    {published.length || regular.length ? <Section title="Published arrangements">
      {published.map((version, index) => <Disclosure key={version.id} title={`${workspaceDateLabel(version.starts_on, { locale })} – ${workspaceDateLabel(version.ends_on, { locale })} · Revision ${version.revision}`} defaultOpen={!draft && index === 0}>
        {version.operating_timezones?.length ? <Facts variant="plain" items={[{
          label: version.operating_timezones.length === 1 ? 'Time zone' : 'Time zones',
          value: version.operating_timezones.join(' · '),
        }]} /> : null}
        <RecurringTimetableGrid periods={version.periods} teachers={[...data.teachers, ...(data.recurring_staff_without_login ?? [])]} places={data.recurring_places} />
      </Disclosure>)}
      {regular.length ? <Disclosure title="Regular term timetable" defaultOpen={!draft && !published.length}>
        <RecurringTimetableGrid periods={regular} teachers={[...data.teachers, ...(data.recurring_staff_without_login ?? [])]} places={data.recurring_places} />
      </Disclosure> : null}
    </Section> : null}<ControlButton title="Open one-day changes" onPress={() => onNavigate(scheduleHref('/areas/timetable/planning/day', { ...campusRoute, date: data.school_date, class: selectedClass.id }))} />
  </>;
}
function AcademicTimings({ room, shift, disabled, onUse }: {
  room: string; shift?: { start: string; end: string }; disabled: boolean; onUse: (periods: SchedulePeriod[]) => void;
}) {
  const [start, setStart] = useState(shift?.start ?? '08:00');
  const [count, setCount] = useState(shift ? '1' : '6');
  const [minutes, setMinutes] = useState('45');
  const [breakAfter, setBreakAfter] = useState(shift ? '0' : '3');
  const [breakMinutes, setBreakMinutes] = useState('30');
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [error, setError] = useState('');
  const generate = () => {
    try {
      const periods = buildDayTimings({ start, count: Number(count), minutes: Number(minutes), breakAfter: Number(breakAfter),
        breakMinutes: Number(breakMinutes), days: selectedDays.map(Number), room }, Crypto.randomUUID);
      if (shift && periods.some(period => period.starts_at < shift.start || period.ends_at > shift.end)) {
        throw new Error('Fit the generated lessons within the saved coaching shift.');
      }
      setError('');
      onUse(periods);
    } catch (cause) { setError((cause as Error).message); }
  };
  return <Disclosure title="Generate empty lesson timings">
    <Notice message="Choose the actual teaching days. Generated slots remain a private draft; assign subjects and teachers before publishing." />
    <ScheduleTimeField label={shift ? 'First lesson starts' : 'School day starts'} value={start} disabled={disabled} onChange={setStart} />
    <Field placeholder="e.g. 6" label="Lessons per day" value={count} onChangeText={setCount} keyboardType="number-pad" editable={!disabled} />
    <Field placeholder="e.g. 45" label="Minutes per lesson" value={minutes} onChangeText={setMinutes} keyboardType="number-pad" editable={!disabled} />
    <Field placeholder="e.g. 3" label="Break after lesson · 0 for none" value={breakAfter} onChangeText={setBreakAfter} keyboardType="number-pad" editable={!disabled} />
    <Field placeholder="e.g. 15" label="Break minutes" value={breakMinutes} onChangeText={setBreakMinutes} keyboardType="number-pad" editable={!disabled} />
    <ChoiceList label="Teaching weekdays" options={days.map((label, index) => ({ id: String(index + 1), label }))} ids={selectedDays} disabled={disabled} onChange={setSelectedDays} />
    {error ? <Notice tone="danger" message={error} /> : null}
    <Button title="Use these lesson timings" kind="secondary" disabled={disabled || !selectedDays.length} onPress={generate} />
  </Disclosure>;
}
function PeriodEditor({ initial, occupiedNumbers, data, disabled, onSave, onRemove, onClose }: { initial: SchedulePeriod; occupiedNumbers: ReadonlySet<number>; data: AcademicData; disabled: boolean; onSave: (period: SchedulePeriod) => void; onRemove: () => void; onClose: () => void }) {
  const [period, setPeriod] = useState(initial), [error, setError] = useState(''), set = <K extends keyof SchedulePeriod>(key: K, value: SchedulePeriod[K]) => setPeriod(old => ({ ...old, [key]: value }));
  return <Section title="Edit period"><Field placeholder="e.g. 1" label="Period number" value={String(period.period_number)} keyboardType="number-pad" onChangeText={value => set('period_number', Number(value))} editable={!disabled} /><SegmentedControl label="Period type" value={period.slot_type} options={[{ value: 'class', label: 'Teaching' }, { value: 'break', label: 'Break' }, { value: 'activity', label: 'Activity' }]} disabled={disabled} onChange={value => setPeriod(previous => ({ ...previous, slot_type: value as SchedulePeriod['slot_type'], ...(value !== 'class' && previous.teacher_person_id ? { teacher_person_id: null } : {}) }))} /><Field placeholder="e.g. Mathematics" label="Title" value={period.title} onChangeText={value => set('title', value)} maxLength={120} editable={!disabled} /><ScheduleTimeField label="Starts" value={period.starts_at} disabled={disabled} onChange={value => set('starts_at', value)} /><ScheduleTimeField label="Ends" value={period.ends_at} disabled={disabled} onChange={value => set('ends_at', value)} /><ChoiceMenu label="Subject" showLabel value={period.subject_id ?? ''} options={[{ value: '', label: 'No subject' }, ...data.subjects.map(subject => ({ value: subject.id, label: subject.name }))]} disabled={disabled} onChange={value => { set('subject_id', value || null); if (value) set('title', data.subjects.find(subject => subject.id === value)?.name ?? period.title); }} /><ScheduleTeacherField selection={period} teachers={data.teachers} offlineTeachers={data.recurring_staff_without_login}
      allowOffline={period.slot_type === 'class'} disabled={disabled} onChange={teacher => setPeriod(previous => ({ ...previous, ...teacher }))} /><ScheduleRoomField places={data.recurring_places} spaceId={period.space_id} room={period.room} disabled={disabled}
    onRoom={value => set('room', value)} onPlace={(space_id, room) => setPeriod(value => ({...value, space_id, room}))} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Use this period" disabled={disabled} onPress={() => { try { validateSchedulePeriods([period], data); if (occupiedNumbers.has(period.period_number)) throw new Error('That period number is already in use on this day.'); onSave(period); } catch (cause) { setError((cause as Error).message); } }} /><ControlButton title="Remove period from draft" kind="danger" disabled={disabled} onPress={onRemove} /><ControlButton title="Cancel period editing" disabled={disabled} onPress={onClose} /></Section>;
}
function AcademicTargets({ data, classId, disabled, busy, run }: FormProps & { classId: string; run: (input: NativePendingInput) => Promise<boolean> }) {
  const [subject, setSubject] = useState(''), [minutes, setMinutes] = useState(''), [reason, setReason] = useState(''), [reviewedRevision, setReviewedRevision] = useState<number | null>(null), row = data.coverage.find(row => row.class_section_id === classId && row.subject_id === subject), [error, setError] = useState(''), stale = !!row && reviewedRevision !== (row.revision ?? 0);
  useScreenExitGuard({ dirty: !!reason && !disabled, blocked: busy, title: 'Leave this teaching target?', message: 'The unsent target and explanation will be lost.' });
  return <Section title="Teaching time targets">{!data.coverage.some(row => row.class_section_id === classId) ? <Empty title="No subject allocations available" /> : null}{data.coverage.filter(row => row.class_section_id === classId).map(row => <Row key={row.subject_id} title={data.subjects.find(subject => subject.id === row.subject_id)?.name ?? 'Subject'} detail={`${row.weekly_minutes} min/week · ${row.projected_minutes} projected min${row.target_minutes === null ? '' : ` · Target ${row.target_minutes} min`}`} onPress={disabled ? undefined : () => { setSubject(row.subject_id); setMinutes(String(row.target_minutes ?? '')); setReviewedRevision(row.revision ?? 0); setReason(''); }} />)}{row ? <>{stale ? <><Notice tone="warning" message={`This target changed. The current target is ${row.target_minutes ?? 'unset'} minutes. Your proposed target and reason remain.`} /><ControlButton title="Review current target and retain my proposal" disabled={disabled} onPress={() => setReviewedRevision(row.revision ?? 0)} /></> : null}<Field placeholder="e.g. 180" label="Target minutes" value={minutes} keyboardType="number-pad" onChangeText={setMinutes} editable={!disabled && !stale} /><Field placeholder="e.g. Explain the change" label="Reason" value={reason} onChangeText={setReason} multiline maxLength={500} editable={!disabled && !stale} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Save teaching target" disabled={disabled || stale} busy={busy} onPress={() => { if (stale || !Number.isSafeInteger(Number(minutes)) || Number(minutes) < 30 || Number(minutes) > 120000 || reason.trim().length < 3) { setError('Use 30 to 120,000 minutes and a reason of at least 3 characters.'); return; } void run({ endpoint: '/api/v1/principal/timetable/targets/', body: { term_id: data.selected_term_id, class_section_id: classId, subject_id: subject, target_minutes: Number(minutes), expected_revision: reviewedRevision, reason: reason.trim() }, replayPolicy: 'inspect_only', source: { kind: 'curriculum_target', sourceId: classId, revision: reviewedRevision ?? 0 } }); }} /></> : null}</Section>;
}
function AcademicClosures({ data, initialCampus, onCampusChange, onReview, disabled, busy, run }: FormProps & {
  initialCampus: string;
  onCampusChange: (id: string) => void;
  onReview: () => void;
  run: (input: NativePendingInput) => Promise<boolean>;
}) {
  const sites = data.campus_closure_sites ?? [];
  const initial = sites.find(site => site.id === initialCampus);
  const [campus, setCampus] = useState(initial?.id ?? '');
  const [from, setFrom] = useState(initial?.local_date ?? data.school_date);
  const [until, setUntil] = useState(initial?.local_date ?? data.school_date);
  const [label, setLabel] = useState(''), [kind, setKind] = useState('local_holiday'), [reason, setReason] = useState('');
  const [reviewing, setReviewing] = useState(false), [error, setError] = useState('');
  const [reviewedCampusRevision, setReviewedCampusRevision] = useState<number | undefined>();
  const [removing, setRemoving] = useState<{
    id: string; date: string; label: string; revision: number; is_instructional: boolean;
  } | null>(null);
  const site = sites.find(item => item.id === campus);
  const { locale } = useInstitutionCalendarPreferences(data.school_id, site?.id);
  const today = site?.local_date ?? data.school_date;
  const term = data.terms.find(item => item.id === data.selected_term_id);
  const scopeName = site?.name ?? 'Entire institution';
  const closures = site ? (data.campus_closures ?? []).filter(item => item.campus_id === site.id)
    .map(item => ({ ...item, is_instructional: false })) : data.calendar_exceptions;
  const scope = site ? { campus_id: site.id, expected_campus_revision: reviewedCampusRevision } : {};
  const rangeLabel = from === until ? workspaceDateLabel(from, { locale }) : `${workspaceDateLabel(from, { locale })} – ${workspaceDateLabel(until, { locale })}`;
  const confirmReview = () => {
    if (!term || !nativeCalendarValidDate(from) || !nativeCalendarValidDate(until) || from < today || from < term.starts_on
      || until > term.ends_on || until < from || Date.parse(until) - Date.parse(from) > 30 * 86400000
      || label.trim().length < 3 || reason.trim().length < 3) {
      setError('Choose dates within this term and enter a name and reason. You can close up to 31 days.');
      return;
    }
    setError('');
    setReviewedCampusRevision(site?.revision);
    onReview();
    setReviewing(true);
  };
  return <>
    {!reviewing && !removing ? <>
    {sites.length ? <ChoiceMenu label="Closure applies to" showLabel variant="surface" wrapSelectedLabel value={campus}
      disabled={disabled || reviewing || !!removing}
      options={[{ value: '', label: 'Entire institution' }, ...sites.map(item => ({ value: item.id, label: item.name }))]}
      onChange={id => {
        const date = sites.find(item => item.id === id)?.local_date ?? data.school_date;
        setCampus(id); onCampusChange(id); setFrom(date); setUntil(date); setError('');
      }} /> : null}
    {closures.length ? <Section title="Published closures">
      {closures.map(item => <Row key={item.id} title={item.label} detail={workspaceDateLabel(item.date, { locale })}
        status={item.is_instructional ? 'Teaching override' : undefined} onPress={disabled || reviewing || !!removing
          || item.is_instructional || item.date < today ? undefined : () => { setReviewedCampusRevision(site?.revision); onReview(); setRemoving(item); setReason(''); }} />)}
    </Section> : null}
    </> : null}
    {removing ? <Section title="Review removal">
      <Facts items={[{ label: 'Applies to', value: scopeName }, { label: 'Closure', value: removing.label },
        { label: 'Date', value: workspaceDateLabel(removing.date, { locale }) }]} />
      <Notice message="Teaching can resume if no other closure applies and attendance permits the change." />
      <Field placeholder="e.g. Building reopened" label="Reason" value={reason}
        onChangeText={setReason} maxLength={500} multiline editable={!disabled} />
      <Button title="Remove closure" kind="danger" disabled={disabled || reason.trim().length < 3} busy={busy}
        onPress={() => void run({
          endpoint: `/api/v1/principal/calendar/closures/${removing.date}/`, method: 'DELETE',
          body: { ...scope, ...(site ? { closure_id: removing.id } : {}), expected_revision: removing.revision, reason: reason.trim() },
          replayPolicy: site ? 'same_request' : 'inspect_only',
          source: { kind: site ? 'campus_teaching_closure' : 'school_closure', sourceId: site ? removing.id : removing.date, revision: removing.revision },
        })} />
      <ControlButton title="Keep closure" disabled={disabled} onPress={() => { setRemoving(null); setReason(''); }} />
    </Section> : reviewing ? <Section title="Review teaching closure">
      <Facts items={[{ label: 'Applies to', value: scopeName }, { label: 'Dates', value: rangeLabel }, { label: 'Closure', value: label.trim() }, { label: 'Reason', value: reason.trim() }]} />
      <Notice message={site
        ? 'Teaching at this campus will be cancelled. The other campuses keep their timetables.'
        : 'Teaching will be cancelled at every campus in this institution.'} />
      <Button title="Publish closure" disabled={disabled} busy={busy} onPress={() => term && void run({
        endpoint: '/api/v1/principal/calendar/closures/',
        body: { ...scope, term_id: term.id, starts_on: from, ends_on: until, kind, label: label.trim(), reason: reason.trim() },
        replayPolicy: site ? 'same_request' : 'inspect_only',
        source: { kind: site ? 'campus_teaching_closure' : 'school_closure', sourceId: site?.id ?? data.school_id, revision: 0 },
      })} />
      <ControlButton title="Edit closure" disabled={disabled} onPress={() => setReviewing(false)} />
    </Section> : <Section title="Add a closure">
      <TemporalField locale={locale} label="Starts on" mode="date" value={from} onChange={setFrom} disabled={disabled} />
      <TemporalField locale={locale} label="Ends on" mode="date" value={until} onChange={setUntil} disabled={disabled} />
      <ChoiceMenu label="Closure type" showLabel value={kind} options={[
        { value: 'public_holiday', label: 'Public holiday' }, { value: 'local_holiday', label: 'Local holiday' },
        { value: 'emergency_closure', label: 'Emergency closure' },
      ]} disabled={disabled} onChange={setKind} />
      <Field placeholder="e.g. Local holiday" label="Closure name" value={label} onChangeText={setLabel} maxLength={160} editable={!disabled} />
      <Field placeholder="e.g. Electrical maintenance" label="Reason" value={reason}
        onChangeText={setReason} maxLength={500} multiline editable={!disabled} />
      {error ? <Notice tone="danger" message={error} /> : null}
      <Button title="Review closure" disabled={disabled || !term || (site?.active === false)} onPress={confirmReview} />
    </Section>}
  </>;
}
