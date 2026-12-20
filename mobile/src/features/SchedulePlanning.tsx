import { workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { TimeZoneChoice } from '../ui/InstitutionGeographyFields';
import { courseContactHoursLabel } from '../lib/learning-academic-context';
import { timetableCampusRoute } from '../lib/timetable-class-campus';
import { useWorkspaceCampusView } from '../ui/WorkspaceCampusContext';
import { CampusFilter } from '../ui/CampusFilter';
import { ChoiceList, ScheduleTimeField, WeekdayPicker, scheduleHref } from './ScheduleControls';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { ActivityCatalogue, ActivityPlanPage, ActivityPlan, ActivityPlanInput, ActivityPurpose } from '../../../packages/contracts/src/wire/features/activities/api';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, captureApiContext, getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { nativeCalendarDay, nativeCalendarShiftDay, nativeCalendarValidDate } from '../lib/native-calendar';
import { activityClassChoiceLabel, activityTeachingPeriodLabel, activityTeachingPeriods, scheduleActivityDateRange, scheduleActivityTimeRange, scheduleActivityReviewLocale, scheduleActivityRecurrence, scheduleActivityLocation, scheduleActivityFields, scheduleActivityParticipants, scheduleActivityLeadChoices, scheduleActivityInput, scheduleCourseFixedZone, scheduleSameZone, scheduleActivityRefreshPath, scheduleActivityRoot, validScheduleActivity } from '../lib/schedule-planning-policy';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, SegmentedControl } from '../ui/DomainControls';
import { ScheduleAcademic } from './ScheduleAcademic';
import { ScheduleDailyPlan } from './ScheduleDailyPlan';
import { NativePlaceCreate } from './CanonicalSpaceCreate';

type Props = { href: string; onNavigate: (href: string) => void; schoolId: string; timeZone?: string };
const labels: Record<ActivityPurpose, string> = { teaching: 'Teaching', duty: 'Duty', training: 'Training', meeting: 'Meeting', other: 'Other activity' };
const qOf = (href: string) => new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? '');

function activityTimeZoneLabel(timeZone: string) {
  if (typeof timeZone === 'string' && timeZone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone });
      return `Time zone · ${workspaceTimeZoneLabel(timeZone)}`;
    } catch { /* An invalid or unsupported value cannot describe the wall times. */ }
  }
  return 'Time zone unavailable';
}

function Pending({ write, onNavigate }: { write: ReturnType<typeof useNativePendingAction<ActivityPlan>>; onNavigate: Props['onNavigate'] }) { return <>{write.error ? <Notice tone="danger" message={write.error} /> : null}{write.resumeHref ? <Button title="Return to retained schedule action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : write.action ? <><Notice message="The exact original schedule request is retained. Resolve it before changing its intent." /><Button title={write.action.phase === 'accepted' ? 'Refresh saved plan' : 'Retry identical schedule action'} busy={write.busy} onPress={() => void write.recover()} /></> : null}</>; }

export function SchedulePlanning(props: Props) {
  const q = qOf(props.href), academic = props.href.split('#')[0]!.split('?')[0]?.endsWith('/settings') || q.get('source') === 'academic' || q.has('class') || q.has('period');
  const catalogue = useApi<ActivityCatalogue>(academic ? null : scheduleActivityRoot(props.schoolId) + '/catalogue');
  if (props.href.split('#')[0]!.split('?')[0]?.endsWith('/day')) return <ScheduleDailyPlan {...props} />;
  if (academic) return <ScheduleAcademic {...props} />;
  if (catalogue.isPending) return <Page title="Plan timetable"><Loading /></Page>;
  if (catalogue.isError || !catalogue.data || catalogue.data.school_id !== props.schoolId) return <Page title="Plan timetable"><Empty title="Planning access could not be confirmed" message={catalogue.error?.message} onRetry={() => void catalogue.refetch()} /></Page>;
  return <ActivityPlanning {...props} catalogue={catalogue.data} />;
}
function ActivityPlanning({ href, onNavigate, schoolId, catalogue }: Props & { catalogue: ActivityCatalogue }) {
  const { environment } = useSession(), q = qOf(href), requested = q.get('date');
  let today = ''; try { today = nativeCalendarDay(environment.mode === 'simulation' ? environment.virtual_clock?.now ?? '' : Date.now(), catalogue.timezone); } catch { /* Require the selected world's clock. */ }
  const date = requested && nativeCalendarValidDate(requested) ? requested : today, id = q.get('plan'), creating = q.has('create'), page = Math.max(1, Number.parseInt(q.get('page') ?? '1', 10) || 1);
  const campus = useWorkspaceCampusView(q, catalogue.can_manage);
  const campusId = campus.campusId ?? '';
  const changeCampus = (id: string) => {
    const selected = campus.selectCampus(id);
    onNavigate(scheduleHref(href, { campus_id: selected.campus_id ?? '', campus_context: selected.campus_context ?? '', page: '' }));
  };
  const plans = useApi<ActivityPlanPage>(!creating && !id && nativeCalendarValidDate(date) ? `${scheduleActivityRoot(schoolId)}/plans?${new URLSearchParams({
    from: date, until: nativeCalendarShiftDay(date, 6), page: String(page), ...(campusId ? { campus_id: campusId } : {}),
  })}` : null);
  if (!nativeCalendarValidDate(date) || requested && !nativeCalendarValidDate(requested)) return <Page title="Plan timetable"><Empty title="Campus date could not be confirmed" /></Page>;
  if (creating && (id || !['activity', 'attendance'].includes(q.get('create') ?? '')) || q.getAll('plan').length > 1 || q.getAll('create').length > 1 || q.getAll('offering_id').length > 1 || q.has('offering_id') && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(q.get('offering_id') ?? '') || id && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return <Page title="Plan timetable"><Empty title="This plan link is incomplete" /></Page>;
  if (creating) return <ActivityPlanForm key={`new:${date}`} {...{ href, onNavigate, schoolId, catalogue, date }} />;
  if (id) return <ActivityPlanDetail key={id} {...{ href, onNavigate, schoolId, catalogue, date }} id={id} />;
  const campusMismatch = Boolean(plans.data && campusId && plans.data.campus_id !== campusId);
  const search = q.get('search') ?? '', items = !campusMismatch ? plans.data?.items.filter(item => `${item.title} ${labels[item.purpose] ?? ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())) ?? [] : [];
  return <Page title="Plan timetable" subtitle="Sessions, duties and other activities" refreshing={plans.isRefetching} onRefresh={() => void plans.refetch()}>
    {catalogue.can_manage ? <Button title="Plan an activity" onPress={() => onNavigate(scheduleHref(href, { create: 'activity', plan: '', page: '' }))} /> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}><ControlButton title="Schedule settings" onPress={() => onNavigate(scheduleHref('/areas/timetable/planning/settings', timetableCampusRoute(campusId, campus.followsShared)))} /><ControlButton title="Published timetable" onPress={() => onNavigate(`/areas/timetable/schedule?${new URLSearchParams({ date, ...(campusId ? { campus_id: campusId } : {}), ...(campus.followsShared ? { campus_context: 'shared' } : {}) })}`)} /></View>
    <Section title="Find plans">
    {!plans.isError && !campusMismatch ? <CampusFilter campuses={plans.data?.campuses} value={campusId} disabled={plans.isPending}
      onChange={changeCampus} /> : campusId
        ? <ControlButton title="Show all campuses" onPress={() => changeCampus('')} /> : null}
    <TemporalField label="Week starting" mode="date" value={date} onChange={value => onNavigate(scheduleHref(href, { date: value, page: '' }))} />
    {search || (plans.data?.items.length ?? 0) > 5 ? <SearchField label="Find a loaded plan" placeholder="Title or purpose" value={search} onChangeText={value => onNavigate(scheduleHref(href, { search: value }))} /> : null}
    </Section>
    {plans.isPending ? <Loading /> : plans.isError || !plans.data || campusMismatch ? <Empty title="Plans could not load" message={campusMismatch ? "The selected campus could not be confirmed." : plans.error?.message} onRetry={() => void plans.refetch()} /> : <><Section title="Plans in this week">{items.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{items.map((plan, index) => <Row key={plan.id} variant="plain" separator={index > 0} title={plan.title} detail={`${labels[plan.purpose] ?? plan.purpose} · ${scheduleActivityDateRange(plan, plan.academic_presentation?.locale)}\n${scheduleActivityTimeRange(plan, plan.academic_presentation?.locale)}`} status={plan.state === 'draft' ? 'Draft' : plan.state === 'published' ? 'Published' : 'Cancelled'} statusTone={plan.state === 'draft' ? 'muted' : plan.state === 'published' ? 'positive' : 'danger'} onPress={() => onNavigate(scheduleHref(href, { plan: plan.id, plan_revision: String(plan.revision) }))} />)}</View></ListGroup> : <Empty title="No matching plans in this week" />}</Section>{page > 1 || page < plans.data.total_pages ? <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><ControlButton title="Previous plans" disabled={page <= 1} onPress={() => onNavigate(scheduleHref(href, { page: String(page - 1) }))} /><ControlButton title="Next plans" disabled={page >= plans.data.total_pages} onPress={() => onNavigate(scheduleHref(href, { page: String(page + 1) }))} /></View> : null}</>}
    <Notice variant="plain" message="Drafts do not change the published timetable. We check for conflicts before publishing." />
  </Page>;
}
function useActivityWrite({ href, onNavigate, schoolId }: Props, refreshPath: string, sourceId: string) {
  const { user, environment, scopeKey } = useSession(), cache = useQueryClient(), [saved, setSaved] = useState<ActivityPlan | null>(null);
  // The retained command owns its reviewed revision. An accepted cache update
  // may advance that revision before journal cleanup without changing identity.
  const captureOperation = useOperationContext(JSON.stringify([href, 'activity_plan', schoolId, sourceId]));
  const write = useNativePendingAction<ActivityPlan>({ scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'schedule', ownerHref: href, refreshPath, resolveRefreshPath: scheduleActivityRefreshPath, captureOperation,
    accepted: async (value, assertCurrent, action) => { const id = action.refreshPath.split('/').at(-1); if (!validScheduleActivity(value, schoolId, id)) throw new Error('The saved activity read did not match this source.'); await cache.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' }); assertCurrent(); cache.setQueryData(['campus', scopeKey, action.refreshPath], value); setSaved(value); } });
  useEffect(() => { if (saved && !write.action && !write.busy) { onNavigate(scheduleHref(href, { create: '', plan: saved.id, plan_revision: String(saved.revision), edit: '', page: '' })); setSaved(null); } }, [saved, write.action, write.busy, href, onNavigate]);
  return { ...write, saved };
}
function ActivityPlanDetail(props: Props & { catalogue: ActivityCatalogue; date: string; id: string }) {
  const { href, onNavigate, schoolId, catalogue, id, date } = props, path = `${scheduleActivityRoot(schoolId)}/plans/${encodeURIComponent(id)}`, query = useApi<ActivityPlan>(path), q = qOf(href);
  const [intent, setIntent] = useState<'publish' | 'cancel' | 'revise' | null>(null), [intentRevision, setIntentRevision] = useState<number | null>(null), [reason, setReason] = useState(''), [changeDate, setChangeDate] = useState(date), [localError, setLocalError] = useState('');
  const write = useActivityWrite(props, path, id), plan = !query.isError && validScheduleActivity(query.data, schoolId, id) ? query.data : undefined, expected = q.get('plan_revision'), stale = !!plan && (expected !== null && String(plan.revision) !== expected || !!intent && intentRevision !== plan.revision);
  useScreenExitGuard({ dirty: !!reason && !write.action && !write.saved, blocked: write.busy, title: 'Leave this schedule change?', message: 'Unsent changes will be lost. Existing published plans and attendance remain.' });
  if (plan && q.get('edit') === '1') return <ActivityPlanForm {...props} initial={plan} />;
  const act = (action: 'publish' | 'cancel' | 'revise') => { if (!plan || write.locked || !catalogue.can_manage || stale) return; if (action !== 'publish' && (reason.trim().length < 3 || reason.length > 500)) { setLocalError('Explain the change in 3 to 500 characters.'); return; } if (action === 'revise' && !nativeCalendarValidDate(changeDate)) { setLocalError('Choose the change date.'); return; } void write.run({ endpoint: `${path}/${action}`, body: { expected_revision: plan.revision, ...(action !== 'publish' ? { reason: reason.trim() } : {}), ...(action === 'revise' ? { starts_on: changeDate } : {}) }, serverKey: 'idempotency_key', source: { kind: 'activity_plan', sourceId: plan.id, revision: plan.revision } }); };
  const participants = plan ? scheduleActivityParticipants(plan, catalogue.classes) : '';
  return <Page title={plan?.title ?? 'Timetable plan'}><ScreenBack title="Back to plans" disabled={write.busy} fallbackHref={scheduleHref(href, { plan: '', plan_revision: '', edit: '' })} /><Pending {...{ write, onNavigate }} />{localError ? <Notice tone="danger" message={localError} /> : null}{query.isPending ? <Loading /> : !plan ? <Empty title="This plan is unavailable" message={query.error?.message} onRetry={() => void query.refetch()} /> : <>
    {stale ? <><Notice tone="warning" message="This plan changed since the saved link or action review. Review its current version before editing." /><Button title="Review current plan" onPress={() => { setIntentRevision(plan.revision); onNavigate(scheduleHref(href, { plan_revision: String(plan.revision) })); }} /></> : null}
    <Facts variant="plain" items={[{ label: 'Activity', value: `${labels[plan.purpose]} · ${plan.state === 'draft' ? 'Draft' : plan.state === 'published' ? 'Published' : 'Cancelled'}` }, { label: 'Dates', value: scheduleActivityDateRange(plan, plan.academic_presentation?.locale) }, { label: 'Repeats', value: scheduleActivityRecurrence(plan) }, { label: 'Time', value: scheduleActivityTimeRange(plan, plan.academic_presentation?.locale) }, { label: 'Attendance', value: plan.attendance_mode === 'none' ? 'Not required' : 'Participant register' }, { label: 'Location', value: scheduleActivityLocation(plan, catalogue.spaces) }]} />
    {plan.description ? <Notice message={plan.description} /> : null}{plan.offering_id ? <Facts variant="plain" items={[{label:plan.academic_context ? plan.academic_presentation?.terminology.subject ?? 'Course' : 'Learning group',value:plan.academic_context ? `${plan.academic_context.course_code} · ${plan.academic_context.subject_name}` : catalogue.offerings?.find(item=>item.id===plan.offering_id)?.name ?? 'Learning group'},{label:'Roster',value: plan.lab_batch_id ? plan.lab_batch_name ?? 'Selected lab batch' : 'Dated learning enrollment'}]} /> : null}{plan.person_ids.length || plan.group_ids.length ? <Section title="People and groups">{[...catalogue.people.filter(person => plan.person_ids.includes(person.id)), ...catalogue.groups.filter(group => plan.group_ids.includes(group.id))].map(person => <Row key={person.id} title={person.label} variant="plain" />)}</Section> : null}
    {plan.academic_presentation?.vocabulary_conflicts.length || plan.academic_presentation?.format_conflict ? <Disclosure title="Display preferences">
      {plan.academic_presentation.vocabulary_conflicts.length ? <Notice variant="plain" message="This course uses its programme wording where it differs from campus wording." /> : null}
      {plan.academic_presentation.format_conflict ? <Notice variant="plain" message="Dates on this plan use the campus format." /> : null}
    </Disclosure> : null}
    {plan.source === 'academic' && plan.source_href ? <Button title="Open academic timetable" onPress={() => onNavigate(plan.source_href!)} /> : null}
    {!intent && catalogue.can_manage && plan.can_edit && plan.state === 'draft' ? <Button title="Review publication" disabled={write.locked || stale} onPress={() => { setIntent('publish'); setIntentRevision(plan.revision); }} /> : null}
    {!intent && catalogue.can_manage && plan.can_edit && plan.state === 'draft' ? <ControlButton title="Edit draft" disabled={write.locked || stale} onPress={() => onNavigate(scheduleHref(href, { edit: '1' }))} /> : null}
    {!intent && catalogue.can_manage && plan.pending_revision_id ? <Button title="Continue change draft" disabled={write.locked} onPress={() => onNavigate(scheduleHref(href, { plan: plan.pending_revision_id!, plan_revision: '', edit: '1' }))} /> : null}
    {plan.superseded_on ? <Notice message={`This version is replaced from ${plan.superseded_on}. Prior expectations and attendance remain in history.`} /> : null}
    {plan.replacement_windows?.length ? <Disclosure title={`Scheduled changes · ${plan.replacement_window_count ?? plan.replacement_windows.length}`}>{plan.replacement_windows.map(window => <Row key={window.replacement_plan_id} title={`Change from ${window.from}`} detail={window.until ? `Original plan resumes ${window.until}, subject to other published changes.` : 'Replaces remaining dates'} onPress={() => onNavigate(scheduleHref(href, { plan: window.replacement_plan_id, plan_revision: '' }))} />)}</Disclosure> : null}
    {!intent && catalogue.can_manage && plan.source === 'activity' && plan.state === 'published' ? <View style={{ gap: 8 }}>{!plan.pending_revision_id && plan.can_plan_change ? <ControlButton title="Plan a dated change" disabled={write.locked || stale} onPress={() => { setIntent('revise'); setIntentRevision(plan.revision); setReason(''); }} /> : null}<ControlButton title="Cancel this plan version" kind="danger" disabled={write.locked || stale} onPress={() => { setIntent('cancel'); setIntentRevision(plan.revision); setReason(''); }} /></View> : null}
    {intent === 'publish' ? <Section title="Publish this activity?"><Notice variant="plain" message={`Participants: ${participants}.\nWe’ll check your access and schedule conflicts before publishing.`} /><Button title="Confirm and publish activity" busy={write.busy} disabled={write.locked || stale} onPress={() => act('publish')} /><ControlButton title="Keep draft" disabled={write.locked} onPress={() => setIntent(null)} /></Section> : intent ? <Section title={intent === 'revise' ? 'Prepare a change draft' : 'Cancel this plan version'}><Notice message={intent === 'revise' ? 'The current plan remains published until the new dated draft is reviewed and published.' : 'Future expectations from this version stop. Existing attendance and separately published changes remain.'} />{intent === 'revise' ? <TemporalField label="Change from" mode="date" value={changeDate} onChange={setChangeDate} disabled={write.locked || stale} /> : null}<Field placeholder="e.g. The schedule has changed" label="Reason" value={reason} onChangeText={setReason} maxLength={500} multiline editable={!write.locked && !stale} /><Button title={intent === 'revise' ? 'Prepare change draft' : 'Confirm cancellation'} kind={intent === 'cancel' ? 'danger' : 'primary'} busy={write.busy} disabled={write.locked || stale || reason.trim().length < 3} onPress={() => act(intent)} /><ControlButton title="Keep current plan" disabled={write.locked} onPress={() => { setIntent(null); setReason(''); setLocalError(''); }} /></Section> : null}
  </>}</Page>;
}

function initialActivity(catalogue: ActivityCatalogue, date: string, attendance: boolean): ActivityPlanInput { return { title: '', purpose: 'other', description: '', timezone: catalogue.timezone, starts_on: date, ends_on: date, recurrence: 'once', weekdays: [], starts_at: '09:00', ends_at: '10:00', end_day_offset: 0, space_id: null, person_ids: [], group_ids: [], lead_person_id: null, recorder_person_id: null, reviewer_person_id: null, attendance_mode: attendance ? 'roll_call' : 'none', class_section_id: null, term_id: null, subject_id: null, location_kind: 'unspecified', location_label: '', location_url: '' }; }
function ActivityPlanForm(props: Props & { catalogue: ActivityCatalogue; date: string; initial?: ActivityPlan }) {
  const { href, onNavigate, schoolId, catalogue, date, initial: latest } = props, [initial, setInitial] = useState(latest), [values, setValues] = useState<ActivityPlanInput>(() => initial ? scheduleActivityFields(initial) : (() => { const value = initialActivity(catalogue,date,qOf(href).get('create') === 'attendance'), offering = catalogue.offerings?.find(item => item.id === qOf(href).get('offering_id')), context = offering?.academic_context; if (!offering) return qOf(href).get('offering_id') ? {...value,purpose:'teaching' as const,offering_id:qOf(href).get('offering_id')} : value; const starts = context && (date < context.starts_on || date > context.ends_on) ? context.starts_on : date; return {...value,title:offering.name,purpose:'teaching' as const,offering_id:offering.id,lead_person_id:offering.current_instructor?.person_id ?? null,recorder_person_id:catalogue.recorders.find(person=>person.id===offering.current_instructor?.person_id)?.id ?? null,starts_on:starts,ends_on:starts}; })()), [review, setReview] = useState(false), [localError, setLocalError] = useState('');
  const base = scheduleActivityRoot(schoolId), path = initial ? `${base}/plans/${initial.id}` : `${base}/plans`, write = useActivityWrite(props, initial ? path : `${base}/catalogue`, latest?.id ?? initial?.id ?? schoolId), restored = useRef(false), stale = !!initial && (!latest || latest.revision !== initial.revision || latest.id !== initial.id);
  const { user, environment, scopeKey } = useSession(), cache = useQueryClient(), alive = useRef(true), [addingPlace, setAddingPlace] = useState(false), [createdPlaceId, setCreatedPlaceId] = useState<string | null>(null), [checkingPlace, setCheckingPlace] = useState(false);
  const [showOtherLeads, setShowOtherLeads] = useState(false);
  const capturePlaceOperation = useOperationContext(JSON.stringify([href, 'activity_place_setup', schoolId, latest?.id ?? initial?.id ?? schoolId]));
  const placeJournal = useNativePendingAction<unknown>({ scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'resources', ownerHref: href, refreshPath: `/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`, captureOperation: capturePlaceOperation });
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (placeJournal.action?.ownerHref === href && placeJournal.action.source?.kind === 'canonical_space_creation') setAddingPlace(true); }, [placeJournal.action, href]);
  useEffect(() => { if (restored.current || !write.ready) return; restored.current = true; if (write.action?.ownerHref === href && write.action.payload.kind === 'json') { try { const body = JSON.parse(write.action.payload.body); if (typeof body.title === 'string') { setValues(scheduleActivityFields(body as ActivityPlanInput)); setReview(true); } } catch { /* Journal validation owns corrupt storage. */ } } }, [write.ready, write.action, href]);
  const dirty = JSON.stringify(values) !== JSON.stringify(initial ? scheduleActivityFields(initial) : initialActivity(catalogue, date, qOf(href).get('create') === 'attendance')), disabled = write.locked || stale || !catalogue.can_manage || !!latest && (!latest.can_edit || latest.state !== 'draft');
  useScreenExitGuard({ dirty: dirty && !write.action && !write.saved && !addingPlace, blocked: write.busy || checkingPlace, title: 'Leave this schedule draft?', message: 'Only saved drafts are retained. Published plans remain unchanged.' });
  const set = <K extends keyof ActivityPlanInput>(key: K, value: ActivityPlanInput[K]) => { setValues(old => ({ ...old, [key]: value })); setReview(false); setLocalError(''); };
  const changeLocation = (location_kind: NonNullable<ActivityPlanInput['location_kind']>, space_id: string | null, references = catalogue) => {
    setValues(old => {
      const next = { ...old, location_kind, space_id };
      if (location_kind !== old.location_kind && location_kind !== 'on_campus' && location_kind !== 'online') next.location_url = '';
      if (!references.offerings?.find(item => item.id === old.offering_id)?.academic_context) {
        const roomZone = references.spaces.find(space => space.id === space_id)?.timezone;
        return roomZone && space_id !== old.space_id ? { ...next, timezone: roomZone } : next;
      }
      const fixedZone = scheduleCourseFixedZone(next, references);
      const enteringRemote = fixedZone === null && (old.space_id || old.location_kind === 'unspecified');
      return { ...next, timezone: fixedZone || (enteringRemote ? references.timezone : old.timezone) };
    });
    setReview(false);
    setLocalError('');
  };
  const save = () => { if (disabled) return; try { const body = scheduleActivityInput(values, catalogue); void write.run({ endpoint: path, method: initial ? 'PUT' : 'POST', body: { ...body, ...(initial ? { expected_revision: initial.revision } : {}) }, serverKey: 'idempotency_key', source: { kind: 'activity_plan', sourceId: initial?.id ?? schoolId, revision: initial?.revision ?? 0 } }); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : 'Review the current choices.'); } };
  const acceptPlace = async (id: string) => { if (checkingPlace) return; setCreatedPlaceId(id); setCheckingPlace(true); setLocalError(''); try { const context = captureApiContext(), current = await apiFetch<ActivityCatalogue>(`${base}/catalogue`); context.assertCurrent(); if (!alive.current) return; if (current.school_id !== schoolId || !current.can_manage || !current.can_create_places || !current.spaces.some(space => space.id === id)) throw new Error('The created place is saved, but its current planning access could not be confirmed. Retry this read.'); cache.setQueryData(['campus', scopeKey, `${base}/catalogue`], current); changeLocation('on_campus', id, current); setAddingPlace(false); setCreatedPlaceId(null); setReview(false); } catch (cause) { if (alive.current) setLocalError(cause instanceof Error ? cause.message : 'The saved place could not be checked.'); } finally { if (alive.current) setCheckingPlace(false); } };
  if (addingPlace) return <Page title="Add campus place">{createdPlaceId ? <>{localError ? <Notice tone="warning" message={localError} /> : null}{checkingPlace ? <Loading label="Checking the saved place in this timetable…" /> : <Button title="Check the saved place" onPress={() => void acceptPlace(createdPlaceId)} />}<ControlButton title="Return to activity draft" disabled={checkingPlace} onPress={() => { setAddingPlace(false); setCreatedPlaceId(null); }} /></> : <NativePlaceCreate returnTitle="Back to activity draft" href={href} disabled={disabled || !catalogue.can_create_places} onCreated={space => { void acceptPlace(space.id); }} onClose={() => setAddingPlace(false)} />}</Page>;
  const reviewLocale = scheduleActivityReviewLocale(values, catalogue);
  const courseContext = catalogue.offerings?.find(offering => offering.id === values.offering_id)?.academic_context;
  const contactHours = courseContext?.contact_hours;
  const fixedCourseZone = courseContext ? scheduleCourseFixedZone(values, catalogue) : null;
  const showSchedulingZone = courseContext ? fixedCourseZone === null : !values.space_id;
  const needsClockReview = fixedCourseZone !== null && fixedCourseZone !== undefined && !scheduleSameZone(values.timezone, fixedCourseZone);
  const periods = activityTeachingPeriods(catalogue, values.class_section_id);
  const participantGroups = values.group_ids.filter(id => id !== 'class:' + values.class_section_id);
  const teachingPeriod = periods.find(period => period.id === values.term_id);
  const leadChoices = scheduleActivityLeadChoices(catalogue, values.offering_id);
  const instructorId = catalogue.offerings?.find(item => item.id === values.offering_id)?.current_instructor?.person_id;
  const staffLeadIds = new Set(catalogue.people.filter(person => person.affiliations.includes('worker')).map(person => person.id));
  const preferredLeads = leadChoices.filter(person => staffLeadIds.has(person.id) || person.id === instructorId || person.id === values.lead_person_id);
  const availableLeads = showOtherLeads ? leadChoices : preferredLeads;
  const batchGroups = catalogue.groups.filter(group => group.kind === 'group');
  const labBatchName = batchGroups.find(group => group.id === 'group:' + values.lab_batch_id)?.label;
  const resetLabBatch = catalogue.supports_course_lab_batches ? { lab_batch_id: null } : {};

  return <Page title={initial ? 'Edit activity draft' : 'Plan an activity'}><ScreenBack title="Back to timetable plans" disabled={write.busy} fallbackHref={scheduleHref(href, { create: '', edit: '' })} /><Pending {...{ write, onNavigate }} />{localError && (review || write.action) ? <Notice tone="danger" message={localError} /> : null}
    {stale ? <><Notice tone="warning" message="The saved activity changed. Local choices remain until you review the current version." />{latest ? <><Button title="Use saved activity" disabled={write.locked} onPress={() => { setInitial(latest); setValues(scheduleActivityFields(latest)); setReview(false); }} /><ControlButton title="Keep my choices and review again" disabled={write.locked || !latest.can_edit || latest.state !== 'draft'} onPress={() => { setInitial(latest); setReview(false); }} /></> : null}</> : null}
    {write.action ? <Notice message="The original reviewed activity and key are retained. Recovery does not rebuild its people or timings." /> : review ? <><Facts variant="plain" items={[{ label: 'Title', value: values.title }, { label: 'Activity type', value: labels[values.purpose] }, ...(teachingPeriod ? [{ label: 'Teaching period', value: activityTeachingPeriodLabel(teachingPeriod) }] : []), ...(values.lab_batch_id ? [{ label: 'Lab batch', value: labBatchName ?? 'Unavailable' }] : []), { label: 'Dates', value: scheduleActivityDateRange(values, reviewLocale) }, { label: 'Repeats', value: scheduleActivityRecurrence(values) }, { label: 'Location', value: scheduleActivityLocation(values, catalogue.spaces) }, { label: 'Time', value: scheduleActivityTimeRange(values, reviewLocale) }, { label: values.offering_id ? 'Learning roster' : 'People / groups', value: values.offering_id ? catalogue.offerings?.find(item => item.id === values.offering_id)?.name ?? 'Learning group unavailable' : scheduleActivityParticipants({ ...values, lab_batch_name: labBatchName }, catalogue.classes) }]} /><Notice variant="plain" message="This saves a draft. You can review it before publishing." /><Button title="Save activity draft" disabled={disabled} busy={write.busy} onPress={save} /><ControlButton title="Keep editing" disabled={write.locked} onPress={() => setReview(false)} /></> : <>
      <Section title="Activity"><Field placeholder="e.g. Science workshop" label="Title" value={values.title} onChangeText={value => set('title', value)} maxLength={160} editable={!disabled} /><ChoiceMenu label="Activity type" showLabel value={values.purpose} options={catalogue.purposes.map(value => ({ value, label: labels[value] }))} disabled={disabled} onChange={value => { set('purpose', value as ActivityPurpose); if (value !== 'teaching') { set('offering_id', null); set('class_section_id', null); set('term_id', null); set('subject_id', null); if (catalogue.supports_course_lab_batches) set('lab_batch_id', null); } }} />
      {values.purpose === 'teaching' ? <><ChoiceMenu label="Learning group or course" showLabel value={values.offering_id ?? ''} options={[{value:'',label:'Choose participants below'},...(catalogue.offerings ?? []).map(item => ({value:item.id,label:item.academic_context ? `${item.academic_context.course_code} · ${item.name}` : item.name}))]} disabled={disabled} onChange={id => { const offering = catalogue.offerings?.find(item => item.id === id), context = offering?.academic_context; setValues(old => ({...old,offering_id:id || null,...resetLabBatch,...(offering ? {person_ids:[],group_ids:[],class_section_id:null,term_id:null,subject_id:null,lead_person_id:offering?.current_instructor?.person_id ?? null,recorder_person_id:catalogue.recorders.find(person=>person.id===offering?.current_instructor?.person_id)?.id ?? null,...(context ? {timezone:scheduleCourseFixedZone(old,catalogue) || old.timezone,starts_on:old.starts_on < context.starts_on || old.starts_on > context.ends_on ? context.starts_on : old.starts_on,ends_on:old.recurrence === 'weekly' ? context.ends_on : old.starts_on < context.starts_on || old.starts_on > context.ends_on ? context.starts_on : old.starts_on} : {})} : {})})); setReview(false); }} />{values.offering_id ? <Notice message={catalogue.offerings?.some(item=>item.id===values.offering_id) ? "The group’s enrollment on each session date supplies its participants. Publication freezes the reviewed roster; later enrollment changes use a reviewed schedule revision." : "The requested learning group is no longer available. Choose a current group or select other participants explicitly."} /> : null}</> : null}
      {values.purpose === 'teaching' && !values.offering_id ? <><ChoiceMenu label="Class · optional" showLabel wrapSelectedLabel value={values.class_section_id ?? ''} options={[{ value: '', label: 'No academic class' }, ...catalogue.classes.map(item => ({ value: item.id, label: activityClassChoiceLabel(item) }))]} disabled={disabled} onChange={value => {
          const available = activityTeachingPeriods(catalogue, value);
          setValues(old => ({ ...old, class_section_id: value || null,
            term_id: available.some(period => period.id === old.term_id) ? old.term_id : null,
            subject_id: value ? old.subject_id : null,
            group_ids: old.group_ids.filter(id => id !== 'class:' + value) }));
          setReview(false); setLocalError('');
        }} />{values.class_section_id ? <><ChoiceMenu label="Teaching period" showLabel wrapSelectedLabel value={values.term_id ?? ''} options={periods.map(item => ({ value: item.id, label: activityTeachingPeriodLabel(item) }))} disabled={disabled} onChange={value => set('term_id', value)} /><ChoiceMenu label="Subject · optional" showLabel value={values.subject_id ?? ''} options={[{ value: '', label: 'General teaching' }, ...catalogue.subjects.map(item => ({ value: item.id, label: item.label }))]} disabled={disabled} onChange={value => set('subject_id', value || null)} /></> : null}</> : null}
      {courseContext && catalogue.supports_course_lab_batches ? <Disclosure title="Lab batch" defaultOpen={!!values.lab_batch_id}>
        <ChoiceMenu label="Lab participants" showLabel value={values.lab_batch_id ?? ''} disabled={disabled}
          options={[{ value: '', label: 'Whole course' },
            ...(values.lab_batch_id && !labBatchName ? [{ value: values.lab_batch_id, label: 'Selected batch unavailable' }] : []),
            ...batchGroups.map(group => ({ value: group.id.slice('group:'.length), label: group.label }))]}
          onChange={id => set('lab_batch_id', id || null)} />
        <Notice message={batchGroups.length ? 'Only learners enrolled in the course and in the selected group on the session date will be included.' : 'Create a group such as A1 in People & groups, then select it here.'} />
      </Disclosure> : null}
      {contactHours ? <Facts items={[{ label: 'Course hours per week', value: courseContactHoursLabel(contactHours) }]} /> : null}
      </Section><Section title="When"><TemporalField label="Starts on" mode="date" value={values.starts_on} disabled={disabled} onChange={value => { set('starts_on', value); if (values.recurrence === 'once') set('ends_on', value); }} /><SegmentedControl label="Repeat" value={values.recurrence} options={[{ value: 'once', label: 'Once' }, { value: 'weekly', label: 'Weekly' }]} disabled={disabled} onChange={value => { set('recurrence', value as 'once' | 'weekly'); if (value === 'once') { set('ends_on', values.starts_on); set('weekdays', []); } }} />
      {values.recurrence === 'weekly' ? <><WeekdayPicker selected={values.weekdays} disabled={disabled} onChange={ids => set('weekdays', ids)} /><TemporalField label={catalogue.offerings?.find(item=>item.id===values.offering_id)?.academic_context ? "Last date · within course term" : "Last date · optional"} mode="date" value={values.ends_on ?? ''} disabled={disabled} onChange={value => set('ends_on', value)} />{values.ends_on && !catalogue.offerings?.find(item=>item.id===values.offering_id)?.academic_context ? <ControlButton title="Repeat without a last date" disabled={disabled} onPress={() => set('ends_on', null)} /> : null}</> : null}
      {showSchedulingZone ? <TimeZoneChoice label="Scheduling time zone"
        value={values.timezone} onChange={zone => set('timezone', zone)} disabled={disabled} /> :
        <Notice variant="plain" message={activityTimeZoneLabel(values.timezone)} />}
      {needsClockReview && fixedCourseZone ? <><Notice tone="warning" message={`This course uses ${fixedCourseZone}. Check the dates and times before saving.`} />
        <ControlButton title="Use this time zone" disabled={disabled} onPress={() => set('timezone', fixedCourseZone)} /></> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}><View style={{ flex: 1, minWidth: 140 }}><ScheduleTimeField label="Starts at" value={values.starts_at} disabled={disabled} onChange={value => set('starts_at', value)} /></View><View style={{ flex: 1, minWidth: 140 }}><ScheduleTimeField label="Ends at" value={values.ends_at} disabled={disabled} onChange={value => set('ends_at', value)} /></View></View><SegmentedControl label="End day" value={String(values.end_day_offset)} options={[{ value: '0', label: 'Same day' }, { value: '1', label: 'Next day' }]} disabled={disabled} onChange={value => set('end_day_offset', Number(value) as 0 | 1)} />
      </Section><Section title="People and place">{!values.offering_id ? <><ChoiceList label={`People · ${values.person_ids.length}`} options={catalogue.people} ids={values.person_ids} disabled={disabled} limit={500} onChange={ids => set('person_ids', ids)} />{catalogue.people_truncated ? <Notice tone="warning" message="The source catalogue includes the first 2,000 people. Choose a current group if the required person is outside this list." /> : null}<ChoiceList label={`Groups · ${participantGroups.length}`} options={catalogue.groups.filter(group => group.id !== 'class:' + values.class_section_id)} ids={participantGroups} disabled={disabled} limit={50} onChange={ids => set('group_ids', ids)} /></> : null}
      <ChoiceMenu label="Location" showLabel value={values.location_kind ?? 'unspecified'} options={[{ value: 'unspecified', label: 'Not specified' }, { value: 'on_campus', label: 'On campus or hybrid' }, { value: 'online', label: 'Online' }, { value: 'off_site', label: 'Off site' }]} disabled={disabled} onChange={value => changeLocation(value as NonNullable<ActivityPlanInput['location_kind']>, value === 'on_campus' ? values.space_id : null)} />
      {values.location_kind === 'on_campus' ? <>
        <ChoiceMenu label="Campus place" showLabel wrapSelectedLabel value={values.space_id ?? ''} options={catalogue.spaces.map(space => ({ value: space.id, label: space.label }))} disabled={disabled} onChange={value => changeLocation('on_campus', value || null)} />
        {catalogue.can_create_places ? <ControlButton title="Add a campus place" disabled={disabled} onPress={() => setAddingPlace(true)} /> : null}
      </> : null}
      {values.location_kind === 'online' || values.location_kind === 'off_site' ? <Field placeholder={values.location_kind === 'online' ? "e.g. Video meeting" : "e.g. City library"} label="Location or meeting name" value={values.location_label ?? ''} onChangeText={value => set('location_label', value)} maxLength={200} editable={!disabled} /> : null}
      {values.location_kind === 'online' || values.location_kind === 'on_campus' ? <Field placeholder="https://example.com/meeting" label="Joining link · optional" value={values.location_url ?? ''} onChangeText={value => set('location_url', value)} maxLength={1000} keyboardType="url" editable={!disabled} /> : null}
      </Section><Disclosure title="Attendance and responsibility"><ChoiceMenu label="Activity lead · optional" showLabel value={values.lead_person_id ?? ''} options={[{ value: '', label: 'No named lead' }, ...availableLeads.map(person => ({ value: person.id, label: person.label }))]} disabled={disabled} onChange={value => set('lead_person_id', value || null)} />
      {preferredLeads.length < leadChoices.length ? <ControlButton title={showOtherLeads ? 'Show staff leads' : 'Include other people'} disabled={disabled}
        onPress={() => setShowOtherLeads(value => !value)} /> : null}<SegmentedControl label="Attendance" value={values.attendance_mode} options={[{ value: 'none', label: 'Not required' }, { value: 'roll_call', label: 'Participant register' }]} disabled={disabled} onChange={value => set('attendance_mode', value as 'none' | 'roll_call')} />{values.attendance_mode === 'roll_call' ? <><ChoiceMenu label="Attendance recorder" showLabel value={values.recorder_person_id ?? ''} options={catalogue.recorders.map(person => ({ value: person.id, label: person.label }))} disabled={disabled} onChange={value => set('recorder_person_id', value)} /><ChoiceMenu label="Attendance reviewer" showLabel value={values.reviewer_person_id ?? ''} options={catalogue.reviewers.map(person => ({ value: person.id, label: person.label }))} disabled={disabled} onChange={value => set('reviewer_person_id', value)} /><Notice message="Attendance roles require an active app account and attendance permission. Other people can still join the activity." /></> : null}</Disclosure>
      <Disclosure title="More activity details"><Field placeholder="e.g. Bring your project notes" label="Description" value={values.description} onChangeText={value => set('description', value)} multiline maxLength={1000} editable={!disabled} />{!courseContext && !showSchedulingZone ? <TimeZoneChoice value={values.timezone}
        onChange={zone => set('timezone', zone)} disabled={disabled} /> : null}</Disclosure>
      {localError ? <Notice tone="danger" message={localError} /> : null}<Button title="Review draft" disabled={disabled} onPress={() => { try { scheduleActivityInput(values, catalogue); setLocalError(''); setReview(true); } catch (cause) { setLocalError(cause instanceof Error ? cause.message : 'Review the current choices.'); } }} />
    </>}
  </Page>;
}
