import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import type { WorkspaceContext } from '../../../packages/contracts/src/workspace';
import { useWorkspaceCampusView } from '../ui/WorkspaceCampusContext';
import { CampusFilter } from '../ui/CampusFilter';
import { timetableCampusParams, timetableCampusRoute, timetableClassChoices } from '../lib/timetable-class-campus';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { DayPeriod, DayPlan, PeriodInput, PlanOptions } from '../../../packages/contracts/src/wire/features/day-plans/api';
import { useSession } from '../auth/SessionProvider';
import { getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { cleanDayPeriod, dayPlanOptions, dayPlanRead, dayPlanRefreshPath, validDayPlan, validateDayPeriods } from '../lib/schedule-day-policy';
import { nativeCalendarDay, nativeCalendarValidDate } from '../lib/native-calendar';
import { academicPlannerReturn } from '../lib/academic-planner-policy';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, SegmentedControl } from '../ui/DomainControls';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { ScheduleRoomField } from './ScheduleRoomField';
import { ScheduleTeacherField, ScheduleTimeField, scheduleHref } from './ScheduleControls';

type Props = { href: string; schoolId: string; onNavigate: (href: string) => void; timeZone?: string };
export function ScheduleDailyPlan(props: Props) {
  const { environment } = useSession();
  const q = new URLSearchParams(props.href.split('#')[0]!.split('?')[1] ?? '');
  const classId = q.get('class') ?? '';
  const campus = useWorkspaceCampusView(timetableCampusParams(q, Boolean(classId)));
  const requestedDate = q.get('date');
  const campusClockPath = !requestedDate && campus.campusId
    ? `/api/v1/workspace?${new URLSearchParams({ campus_id: campus.campusId, projection_only: '1' })}` : null;
  const clock = useApi<{ context: WorkspaceContext }>(campusClockPath);
  if (campusClockPath && !clock.data && clock.isPending) return <Page title="Daily Plan"><Loading /></Page>;
  const campusDay = clock.data?.context.institution_id === props.schoolId && clock.data.context.campus_id === campus.campusId
    ? clock.data.context.local_date : null;
  if (campusClockPath && (clock.isError || !campusDay)) return <Page title="Daily Plan">
    <ScreenBack title="Back to timetable planning" fallbackHref="/areas/timetable/planning" />
    <Empty title="The campus date is unavailable" onRetry={() => void clock.refetch()} />
  </Page>;
  let today = '';
  try { today = nativeCalendarDay(environment.mode === 'simulation' ? environment.virtual_clock?.now ?? '' : Date.now(), props.timeZone ?? environment.virtual_clock?.time_zone ?? 'UTC'); } catch { /* No hidden wall-clock fallback in Simulation. */ }
  const date = requestedDate ?? campusDay ?? today;
  if (!nativeCalendarValidDate(date)) return <Page title="Daily Plan"><Empty title="Choose a valid current campus date" /></Page>;
  return <DailyPlanContext key={date} {...props} campus={campus} date={date} classId={classId} />;
}
function DailyPlanContext({ href, schoolId, onNavigate, campus, date, classId }: Props & {
  campus: ReturnType<typeof useWorkspaceCampusView>; date: string; classId: string;
}) {
  const returnHref=academicPlannerReturn(new URLSearchParams(href.split('#')[0]!.split('?')[1]??'').get('return_to'),classId,date,schoolId);
  const optionsPath = dayPlanOptions(schoolId, date), options = useApi<PlanOptions>(optionsPath), selected = !options.isError ? options.data?.classes.find(item => item.id === classId) : undefined, q = new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? ''), id = q.get('plan') ?? selected?.plan_id ?? undefined;
  const detail = useApi<DayPlan>(id ? dayPlanRead(schoolId, id) : null), plan = id && !detail.isError && validDayPlan(detail.data, schoolId, id) && detail.data.class_section_id === classId && detail.data.date === date ? detail.data : undefined;
  const { user, environment, scopeKey } = useSession(), cache = useQueryClient(), [accepted, setAccepted] = useState<DayPlan | null>(null), [message, setMessage] = useState(''), [generation, setGeneration] = useState(0);
  const captureOperation = useOperationContext(JSON.stringify([href, 'day_plan', schoolId, classId, date, id ?? schoolId]));
  const write = useNativePendingAction<DayPlan>({ scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'schedule', ownerHref: href, refreshPath: id ? dayPlanRead(schoolId, id) : optionsPath, resolveRefreshPath: dayPlanRefreshPath, captureOperation,
    accepted: async (value, assertCurrent, action) => { const expectedId = new URL(action.refreshPath, 'https://thatcampus.invalid').pathname.split('/').at(-1)!; const sentCampus = action.payload.kind === 'json' ? JSON.parse(action.payload.body).planning_campus_id : undefined;
      if (!validDayPlan(value, schoolId, expectedId) || value.class_section_id !== classId || value.date !== date ||
        (sentCampus !== undefined && value.planning_campus_id !== sentCampus)) {
        throw new Error('The saved Daily Plan did not match the class, date and campus in this request.');
      } await cache.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' }); assertCurrent(); setAccepted(value); } });
  useEffect(() => { if (!accepted || write.action || write.busy) return; cache.setQueryData(['campus', scopeKey, dayPlanRead(schoolId, accepted.id)], accepted); setMessage('Daily Plan change saved.'); setGeneration(value => value + 1); setAccepted(null); onNavigate(scheduleHref(href, { date, plan: accepted.id })); }, [accepted, write.action, write.busy, href, date, onNavigate, schoolId, scopeKey, cache]);
  const campusId = campus.campusId ?? '';
  const campusRoute = timetableCampusRoute(campusId, campus.followsShared);
  const choices = options.data?.class_campus_date === date ? options.data.campuses : undefined;
  const allClasses = options.data?.classes ?? [];
  const classes = timetableClassChoices(allClasses, choices, campusId, selected?.id);
  const selectedCampus = choices?.find(choice => choice.id === campusId);
  const canChoosePlanningCampus = Boolean(selectedCampus && options.data?.supports_planning_campus);
  if (canChoosePlanningCampus) {
    classes.push(...allClasses.filter(row => !row.campus_id && row.id !== selected?.id)
      .map(row => ({ value: row.id, label: `${row.name} · No assigned campus` })));
  }
  const planningCampus = canChoosePlanningCampus && selected && !selected.campus_id && !id ? selectedCampus : undefined;
  const formatCampusId = plan?.planning_campus_id ?? selected?.campus_id ?? planningCampus?.id ?? (classId ? undefined : campus.campusId);
  const { locale } = useInstitutionCalendarPreferences(schoolId, formatCampusId ?? undefined);
  const changeCampus = (id: string) => {
    const next = campus.selectCampus(id);
    onNavigate(scheduleHref(href, { campus_id: next.campus_id ?? '', campus_context: next.campus_context ?? 'exact', class: '', plan: '', return_to: '' }));
  };
  const run = (action: 'start' | 'save' | 'publish' | 'discard', body: Record<string, unknown> = {}) => { if (write.locked || !selected || action === 'start' && selected.term_ambiguous) return; void write.run({ endpoint: action === 'start' ? '/api/v1/day-plans' : `/api/v1/day-plans/${plan!.id}/${action}`, body: { school_id: schoolId, ...(action === 'start' ? { class_section_id: classId, date, ...(planningCampus ? { planning_campus_id: planningCampus.id } : {}) } : { expected_revision: plan!.revision }), ...body }, serverKey: 'idempotency_key', source: { kind: 'day_plan', sourceId: action === 'start' ? schoolId : plan!.id, revision: action === 'start' ? 0 : plan!.revision } }); };
  return <Page title="Daily Plan" subtitle="One-day timetable changes" refreshing={options.isRefetching || detail.isRefetching} onRefresh={() => { void options.refetch(); if (id) void detail.refetch(); }}><ScreenBack title={returnHref?'Back to dated lesson':'Back to timetable planning'} disabled={write.busy} fallbackHref={scheduleHref(returnHref ?? '/areas/timetable/planning', campusRoute)} /><TemporalField locale={locale} variant="surface" label="Plan date" mode="date" value={date} disabled={write.locked} onChange={value => onNavigate(scheduleHref(href, { ...campusRoute, date: value, class: '', plan: '', return_to: '' }))} />
    {write.error ? <Notice tone="danger" message={write.error} /> : null}{write.resumeHref ? <Button title="Return to retained schedule action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : write.action ? <Button title={write.action.phase === 'accepted' ? 'Refresh saved Daily Plan' : 'Retry identical Daily Plan action'} busy={write.busy} onPress={() => void write.recover()} /> : null}{message ? <Notice tone="success" message={message} /> : null}
    {options.isPending ? <Loading /> : options.isError || !options.data ? <Empty title="Daily Plan options are unavailable" message={options.error?.message} onRetry={() => void options.refetch()} /> : <>{choices || campusId ? <CampusFilter variant="surface" campuses={choices} value={campusId} disabled={write.locked} onChange={changeCampus} /> : null}
      {selected && campusId && selected.campus_id && selected.campus_id !== campusId ? <Notice message="The linked class is outside the selected campus filter." /> : null}
      <ChoiceMenu label="Class or batch" showLabel variant="surface" value={selected?.id ?? ''} options={[{ value: '', label: 'Choose a class or batch' }, ...classes]} disabled={write.locked} onChange={value => onNavigate(scheduleHref(href, { ...timetableCampusRoute(campusId, false), date, class: value, plan: '', return_to: '' }))} />{options.data.context.label ? <Notice tone={options.data.context.is_instructional === false ? "warning" : "info"} message={options.data.context.label} /> : null}
      {!classId ? classes.length ? null : <Empty title={campusId ? "No classes match the selected campus" : "No classes on this date"} /> : !selected ? <Empty title="This class is unavailable on the selected date" /> : id && detail.isPending ? <Loading /> : id && !plan ? <Empty title="This exact Daily Plan is unavailable" message={detail.error?.message} onRetry={() => void detail.refetch()} /> : plan ? <DailyPlanWork key={`${plan.id}:${generation}`} plan={plan} options={options.data} locale={locale} disabled={write.locked} busy={write.busy} run={run} /> : selected.term_ambiguous ? <><Notice tone="warning" message="More than one teaching period covers this date. Choose the planning term for this class." />
        <ControlButton title="Open class settings" disabled={write.locked}
          onPress={() => onNavigate('/more/setup/institution/academics?' + new URLSearchParams({
            academic_catalog: 'classes', academic_edit: selected.id, from_daily_plan_date: date,
          }))} /></> : <>{planningCampus ? <Notice message={`Campus for this day only: ${planningCampus.name}.`} /> : null}<PublishedDay places={options.data.period_places} periods={options.data.schedule.filter(period => period.class_section_id === classId)} /><Button title="Prepare one-day draft" disabled={write.locked || options.data.context.is_instructional === false} busy={write.busy} onPress={() => run('start')} /></>}
    </>}
  </Page>;
}
function DailyPlanWork({ plan: latest, options, locale, disabled: globalDisabled, busy, run }: { plan: DayPlan; options: PlanOptions; locale: string | null; disabled: boolean; busy: boolean; run: (action: 'start' | 'save' | 'publish' | 'discard', body?: Record<string, unknown>) => void }) {
  const [plan, setPlan] = useState(latest), version = plan.versions.find(version => version.version === plan.draft_version), [periods, setPeriods] = useState(plan.periods.map(cleanDayPeriod)), [notice, setNotice] = useState(version?.notice ?? ''), [reason, setReason] = useState(version?.reason ?? ''), [editing, setEditing] = useState<number | null>(null), [newPeriod, setNewPeriod] = useState(false), [review, setReview] = useState(false), [error, setError] = useState(''), stale = latest.revision !== plan.revision, disabled = globalDisabled || stale;
  const termIssues = latest.term_window_issues ?? [];
  const clockIssue = latest.clock_issue;
  const savedPeriods = new Map(plan.periods.map(period => [period.period_number, period]));
  const zoneLabel = (period: PeriodInput) => {
    const saved = savedPeriods.get(period.period_number);
    return saved && period.space_id === saved.space_id && period.starts_at.slice(0, 5) === saved.starts_at.slice(0, 5)
      && period.ends_at.slice(0, 5) === saved.ends_at.slice(0, 5) ? saved.operating_clock?.timezone : undefined;
  };
  const roomLabels = new Map(options.period_places?.map(place => [place.id, place.label]));
  const roomLabel = (period: PeriodInput) => (period.space_id && roomLabels.get(period.space_id)) || period.room;
  const teacherLabel = (period: PeriodInput) => period.teacher_person_id
    ? options.offline_teachers?.find(teacher => teacher.id === period.teacher_person_id)?.name
    : options.teachers.find(teacher => teacher.id === period.teacher_user_id)?.name;

  const dirty = JSON.stringify(periods) !== JSON.stringify(plan.periods.map(cleanDayPeriod)) || notice !== (version?.notice ?? '') || reason !== (version?.reason ?? '');
  useScreenExitGuard({ dirty: (dirty || editing !== null) && !globalDisabled, blocked: busy, title: 'Leave this one-day draft?', message: 'Only saved periods and explanations remain in the Daily Plan.' });
  return <>{stale ? <><Notice tone="warning" message="The saved Daily Plan changed. Review the current periods before creating a new action." /><Button title="Use current Daily Plan" disabled={globalDisabled} onPress={() => { setPlan(latest); setPeriods(latest.periods.map(cleanDayPeriod)); setNotice(latest.versions.find(version => version.version === latest.draft_version)?.notice ?? ''); setReason(latest.versions.find(version => version.version === latest.draft_version)?.reason ?? ''); setEditing(null); setReview(false); }} /></> : null}<Facts items={[{ label: 'Date', value: workspaceDateLabel(plan.date, { locale }) }, ...(plan.context.planning_campus_name ? [{ label: 'Planning campus', value: plan.context.planning_campus_name }] : []), { label: 'Current schedule', value: plan.published_version ? 'One-day plan published' : 'Repeating timetable applies' }, { label: 'Draft', value: plan.draft_version ? 'Ready to edit' : 'None' }]} />{!plan.draft_version ? <><PublishedDay places={options.period_places} periods={plan.published_version ? plan.published_periods : options.schedule.filter(period => period.class_section_id === plan.class_section_id)} />
    <Button title="Prepare another one-day draft" disabled={disabled || options.context.is_instructional === false} onPress={() => run('start')} /></> : <>
    <Section title="Draft periods"><ListGroup inset borderless>{periods.map((period, index) => <Row key={`${period.period_number}:${index}`} variant="plain" separator={index > 0} title={`P${period.period_number} · ${period.title}`} detail={[`${period.starts_at} – ${period.ends_at}`, zoneLabel(period), teacherLabel(period), roomLabel(period)].filter(Boolean).join(' · ')} status={period.cancelled ? 'Cancelled in draft' : 'Planned'} statusTone={period.cancelled ? 'danger' : undefined} onPress={disabled ? undefined : () => { setNewPeriod(false); setEditing(index); }} />)}</ListGroup><Button title="Add period" kind="secondary" disabled={disabled || periods.length >= 24 || editing !== null} onPress={() => { const next = { subject_id: null, period_number: Math.max(0, ...periods.map(period => period.period_number)) + 1, starts_at: '09:00', ends_at: '09:45', title: '', slot_type: 'class' as const, room: '', space_id: null, teacher_user_id: null, cancelled: false, materials: [] }; setPeriods(old => [...old, next]); setNewPeriod(true); setEditing(periods.length); }} /></Section>
    {editing !== null && periods[editing] ? <DayPeriodEditor key={editing} initial={periods[editing]} options={options} disabled={disabled} onSave={period => { setPeriods(old => old.map((item, index) => index === editing ? period : item)); setNewPeriod(false); setEditing(null); setReview(false); }} onRemove={() => { setPeriods(old => old.filter((_, index) => index !== editing)); setNewPeriod(false); setEditing(null); setReview(false); }} onClose={() => { if (newPeriod) setPeriods(old => old.filter((_, index) => index !== editing)); setNewPeriod(false); setEditing(null); }} /> : null}
    <Field placeholder="e.g. Room changed for today" label="Notice for the affected people" value={notice} onChangeText={setNotice} maxLength={1200} multiline editable={!disabled} /><Field placeholder="e.g. Teacher unavailable" label="Reason for this one-day change" value={reason} onChangeText={setReason} maxLength={500} multiline editable={!disabled} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Save Daily Plan draft" disabled={disabled || !dirty} busy={busy} onPress={() => { try { const checked = validateDayPeriods(periods, options); if (plan.published_version && reason.trim().length < 3) throw new Error('Explain the change to the already published plan.'); run('save', { periods: checked, notice: notice.trim(), reason: reason.trim() }); } catch (cause) { setError((cause as Error).message); } }} />
    {clockIssue ? <Notice tone="warning" message={clockIssue} /> : null}
    {plan.conflicts.length ? <Section title="Conflicts to resolve">{plan.conflicts.map((conflict, index) => <Notice key={index} tone="warning" message={`Period ${conflict.period_number} · ${conflict.type} conflict with ${conflict.class_name}, period ${conflict.other_period}`} />)}</Section> : null}
    {termIssues.length ? <Section title="Outside term dates">{termIssues.map(issue => <Notice key={issue.period_number} tone="warning"
      message={issue.starts_on <= issue.ends_on
        ? `Period ${issue.period_number} · ${issue.campus_name ?? 'Institution'} · ${workspaceDateLabel(issue.starts_on, { locale })} – ${workspaceDateLabel(issue.ends_on, { locale })}`
        : `Period ${issue.period_number} · ${issue.campus_name ?? 'Institution'} has no days in this term.`} />)}</Section> : null}
    {review ? <Section title="Publish this exact Daily Plan?"><Notice message={`${workspaceDateLabel(plan.date, { locale })} · ${plan.periods.length} ${plan.periods.length === 1 ? 'period' : 'periods'}. Affected people receive the saved notice. Conflicts are checked again before publishing; existing attendance stays in place.`} /><Button title="Confirm and publish one-day changes" disabled={disabled || dirty || !!clockIssue || !!plan.conflicts.length || termIssues.length > 0} busy={busy} onPress={() => run('publish')} /><ControlButton title="Keep draft" disabled={disabled} onPress={() => setReview(false)} /></Section> : <Button title="Review one-day publication" disabled={disabled || dirty || !periods.length || !!clockIssue || termIssues.length > 0} onPress={() => setReview(true)} />}
    <Disclosure title="Discard one-day draft"><Notice message="The previously published day, or the applicable repeating schedule, remains unchanged." /><Button title="Discard this one-day draft" kind="danger" disabled={disabled} onPress={() => run('discard')} /></Disclosure>
  </>}<Disclosure title="Version history">{plan.versions.map(version => <Row key={version.version} variant="plain" title={`Version ${version.version} · ${version.state}`} detail={`${version.notice}\n${version.reason}\n${version.author} · ${new Date(version.created_at).toLocaleString()}`} />)}</Disclosure></>;
}
function PublishedDay({ periods, places }: { periods: DayPeriod[]; places: PlanOptions['period_places'] }) {
  const labels = new Map(places?.map(place => [place.id, place.label]));
  const roomLabel = (period: PeriodInput) => (period.space_id && labels.get(period.space_id)) || period.room;
  return <Section title="Current published day">{periods.length ? <ListGroup inset borderless>{periods.map((period, index) => <Row key={period.id} variant="plain" separator={index > 0}
    title={`P${period.period_number} · ${period.title}`}
    detail={[`${period.starts_at.slice(0, 5)} – ${period.ends_at.slice(0, 5)}`, period.operating_clock?.timezone ?? period.operating_timezone, period.teacher_name, roomLabel(period)].filter(Boolean).join(' · ')}
    status={period.cancelled ? 'Cancelled' : undefined} statusTone="danger" />)}</ListGroup> : <Empty title="No periods scheduled" />}</Section>;
}

function DayPeriodEditor({ initial, options, disabled, onSave, onRemove, onClose }: { initial: PeriodInput; options: PlanOptions; disabled: boolean; onSave: (period: PeriodInput) => void; onRemove: () => void; onClose: () => void }) {
  const [period, setPeriod] = useState(initial), [materials, setMaterials] = useState(initial.materials.join('\n')), [error, setError] = useState(''), set = <K extends keyof PeriodInput>(key: K, value: PeriodInput[K]) => setPeriod(old => ({ ...old, [key]: value }));
  return <Section title="Edit day period"><Field placeholder="e.g. 1" label="Period number" value={String(period.period_number)} keyboardType="number-pad" onChangeText={value => set('period_number', Number(value))} editable={!disabled} /><Field placeholder="e.g. Mathematics" label="Title" value={period.title} onChangeText={value => set('title', value)} maxLength={120} editable={!disabled} /><SegmentedControl label="Period type" value={period.slot_type} options={[{ value: 'class', label: 'Teaching' }, { value: 'break', label: 'Break' }, { value: 'activity', label: 'Activity' }]} disabled={disabled} onChange={value => setPeriod(previous => ({ ...previous, slot_type: value as PeriodInput['slot_type'], ...(value !== 'class' && previous.teacher_person_id ? { teacher_person_id: null } : {}) }))} /><ScheduleTimeField label="Starts" value={period.starts_at} disabled={disabled} onChange={value => set('starts_at', value)} /><ScheduleTimeField label="Ends" value={period.ends_at} disabled={disabled} onChange={value => set('ends_at', value)} /><ScheduleTeacherField selection={period} teachers={options.teachers} offlineTeachers={options.offline_teachers}
      allowOffline={period.slot_type === 'class'} disabled={disabled} onChange={teacher => setPeriod(previous => ({ ...previous, ...teacher }))} /><ChoiceMenu label="Subject" showLabel value={period.subject_id ?? ''} options={[{ value: '', label: 'No subject' }, ...options.subjects.map(subject => ({ value: subject.id, label: subject.name }))]} disabled={disabled} onChange={value => set('subject_id', value || null)} /><ScheduleRoomField places={options.period_places} spaceId={period.space_id} room={period.room} disabled={disabled}
      onPlace={(space_id, room) => setPeriod(old => ({ ...old, space_id, room }))} onRoom={value => set('room', value)} />
    {!options.period_places && period.space_id ? <ControlButton title="Remove room link" disabled={disabled} onPress={() => set('space_id', null)} /> : !options.period_places && initial.space_id ? <ControlButton title="Restore room link" disabled={disabled} onPress={() => set('space_id', initial.space_id)} /> : null}<SegmentedControl label="This period" value={period.cancelled ? 'cancelled' : 'planned'} options={[{ value: 'planned', label: 'Planned' }, { value: 'cancelled', label: 'Cancelled' }]} disabled={disabled} onChange={value => set('cancelled', value === 'cancelled')} /><Field placeholder="e.g. Workbook" label="Planned materials · one name per line" value={materials} onChangeText={setMaterials} multiline maxLength={1451} editable={!disabled} />{error ? <Notice tone="danger" message={error} /> : null}<Button title="Use this day period" disabled={disabled} onPress={() => { try { const result = { ...period, materials: materials.split('\n').map(value => value.trim()).filter(Boolean) }; validateDayPeriods([result], options); onSave(result); } catch (cause) { setError((cause as Error).message); } }} /><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title="Remove period" kind="danger" disabled={disabled} onPress={onRemove} /><ControlButton title="Cancel editing" disabled={disabled} onPress={onClose} /></View></Section>;
}
