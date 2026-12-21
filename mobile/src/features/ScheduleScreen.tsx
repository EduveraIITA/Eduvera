import { workspaceDateLabel } from '../lib/workspace-labels';
import { timetableCampusParams, timetableCampusRoute } from '../lib/timetable-class-campus';
import { ScreenBack } from '../ui/BackNavigation';
import { useMemo, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import type { WorkspaceManifest } from '../../../packages/contracts/src/workspace';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { nativeRelationshipTimetableMatches, nativeRelationshipTimetablePath, nativeScheduleAttendanceDestination, nativeScheduleDestination, nativeScheduleOptions, nativeScheduleSourceAccess, resolveNativeScheduleAccess, type NativeScheduleAccess } from '../lib/schedule-access';
import { Button, Empty, LinkButton, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { useWorkspaceCampusView } from '../ui/WorkspaceCampusContext';
import { CampusFilter } from '../ui/CampusFilter';
import { ControlButton, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';
import { CalendarScreen } from './CalendarScreen';
import { iconForDestination } from '../ui/Icon';
import { SchedulePlanning } from './SchedulePlanning';
import { AcademicScheduleScreen } from './AcademicScheduleScreen';
import { ScheduleChoices, ScheduleDateNavigation } from './ScheduleControls';
import { nativeCalendarShiftDay, nativeCalendarWeekStart } from '../lib/native-calendar';
import { PublishedScheduleGrid, scheduleInterval } from './PublishedScheduleGrid';

type Props = { href: string; onNavigate: (href: string) => void };
type Occurrence = { id: string; title: string; purpose: string; starts_at: string; ends_at: string; local_date: string; timezone: string; space_label: string | null; campus_name?: string; state: string; attendance_mode?: string; can_open_register?: boolean; source: string; source_href?: string; teaching_session_href?: string; location_label?: string; location_kind?: string; location_url?: string; participants: Array<{ person_id: string; label: string; attendance_expected?: boolean }> };
type OccurrencePage = { items: Occurrence[]; page: number; page_size: number; total: number; total_pages: number; timezone?: string; scope_view?: true; campus_id?: string | null; campuses?: Array<{ id: string; name: string }> };
type CampusDay = { id: string; date: string; is_instructional: boolean; label: string; reason?: string };
function dateInZone(now: Date, zone: string) { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now); const part = (key: string) => parts.find(value => value.type === key)?.value; return `${part('year')}-${part('month')}-${part('day')}`; }
function validDate(value: string | null): value is string { return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value; }
function hrefWith(href: string, values: Record<string, string | undefined>) { const query = new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? ''); for (const [key, value] of Object.entries(values)) { if (value) query.set(key, value); else query.delete(key); } return `${href.split('#')[0]!.split('?')[0]}${query.size ? `?${query}` : ''}`; }
function interval(item: Occurrence, locale: string | null) { try { const format = new Intl.DateTimeFormat(locale ?? undefined, { timeZone: item.timezone, hour: 'numeric', minute: '2-digit' }); return `${format.format(new Date(item.starts_at))} – ${format.format(new Date(item.ends_at))}`; } catch { return 'Time unavailable'; } }
export function ScheduleScreen(props: Props) {
  const { schoolId, scopeKey, user, environment } = useSession();
  const manifest = useApi<unknown>(schoolId ? '/api/v1/workspace' : null);
  const resolved = useMemo(() => {
    try { if (!manifest.data || !schoolId || !user) return null; const value = normalizeWorkspaceManifest(manifest.data); assertWorkspaceManifestContext(value, { actorUserId: user.id, institutionId: schoolId, environment }); return value; } catch { return null; }
  }, [manifest.data, schoolId, user?.id, environment]);
  const title = props.href.startsWith('/areas/timetable') ? 'Timetable' : 'Calendar';
  const options = resolved ? nativeScheduleOptions(resolved, props.href) : [];
  const selected = resolved ? resolveNativeScheduleAccess(resolved, props.href) : null;
  const query = new URLSearchParams(props.href.split('#')[0]!.split('?')[1] ?? '');
  if (!schoolId) return <Page title={title}><Empty title="Choose a campus" message="Your agenda follows your active campus." /></Page>;
  if (manifest.isPending) return <Page title={title}><Loading /></Page>;
  if (manifest.isError || !resolved) return <Page title={title}><Empty title="Schedule access could not be confirmed" message={manifest.error?.message} onRetry={() => void manifest.refetch()} /></Page>;
  if (props.href.split('#')[0]!.split('?')[0]?.startsWith('/areas/timetable/planning')) {
    const requestedSchool = new URLSearchParams(props.href.split('#')[0]!.split('?')[1] ?? '').get('school');
    if (requestedSchool && requestedSchool !== schoolId) return <Page title="Timetable planning"><Empty title="This planning link belongs to another campus" message="Select that campus explicitly before opening its planning work." /></Page>;
    const surface = resolved.areas.find(area => area.key === 'timetable')?.surfaces.find(surface => surface.key === 'planning');
    return surface ? <SchedulePlanning key={`${scopeKey}:planning`} {...props} schoolId={schoolId} timeZone={environment.virtual_clock?.time_zone ?? resolved.context.time_zone ?? 'UTC'} /> : <Page title="Timetable planning"><Empty title="Planning is unavailable with your current responsibilities" message="Planning details are available to the people responsible for scheduling." /></Page>;
  }
  if (!selected) {
    const canChoose = !query.has('student_id') && !query.has('surface') && (!query.has('scope') || ['self', 'dependent'].includes(query.get('scope')!));
    const choices = canChoose ? options.filter(option => !query.has('scope') || option.kind === query.get('scope')) : [];
    return <Page title={title}>{choices.length ? <Section title="Choose a schedule">{choices.map(option => <Row key={option.surface.key} icon={iconForDestination(option.surface.href, 'timetable')} iconDestination={option.surface.href} title={option.surface.label} detail={option.surface.description} attentionHref={nativeScheduleDestination(option.surface.href, query)} onPress={() => props.onNavigate(nativeScheduleDestination(option.surface.href, query))} />)}</Section> : <Empty title="This schedule is unavailable" message="The selected responsibility or relationship is no longer in your current campus access." onRetry={() => void manifest.refetch()} />}</Page>;
  }
  const zone = environment.virtual_clock?.time_zone ?? resolved.context.time_zone ?? 'UTC';
  if (props.href.split('#')[0]!.split('?')[0] === '/areas/calendar') return <CalendarScreen key={`${scopeKey}:${selected.surface.key}`} {...props} manifest={resolved} options={options} selected={selected} onRefreshAccess={() => { void manifest.refetch(); }} />;
  const common = { ...props, schoolId, selected, options, zone };
  if(selected.kind==='assigned'&&query.get('source')==='academic')return <AcademicScheduleScreen key={`${scopeKey}:${props.href}`} {...props} schoolId={schoolId} timeZone={zone} choices={options} selected={selected}/>;
  return selected.kind === 'self' || selected.kind === 'dependent'
    ? <RelationshipAgenda key={`${scopeKey}:${selected.surface.key}:${props.href}`} {...common} manifest={resolved} />
    : <Agenda key={`${scopeKey}:${selected.surface.key}:${props.href}`} {...common} manifest={resolved} />;
}
type AgendaProps = Props & { schoolId: string; selected: NativeScheduleAccess; options: NativeScheduleAccess[]; zone: string };
type PublishedPeriod = { id: string; campus_id?: string | null; campus_name?: string | null; weekday: number; period_number: number; starts_at: string; ends_at: string; display_title: string; room: string; subject: { name: string } | null; teacher: { name: string } | null; cancelled?: boolean; materials?: string[]; notice?: string; date?: string | null };
type RelationshipTimetable = { campuses?: Array<{ id: string; name: string }>; student: { id: string; user?: { display_name?: string }; current_enrollment?: { term?: { name?: string } } }; class_name: string; mode: 'day' | 'week'; selected_date: string; days: Array<{ weekday: number; weekday_label: string; periods: PublishedPeriod[] }>; day_plan?: { id: string; date: string; version: number; notice: string; cancelled_periods: number } | null; schedule_source?: { id: string; revision: number; starts_on: string; ends_on: string } | null };
function RelationshipAgenda({ href, onNavigate, schoolId, selected, options, zone, manifest }: AgendaProps & { manifest: WorkspaceManifest }) {
  const { environment } = useSession(), { colors } = useTheme();
  const params = new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? '');
  const today = dateInZone(new Date(environment.virtual_clock?.now ?? Date.now()), zone), date = validDate(params.get('date')) ? params.get('date')! : today;
  const periodId = params.get('period_id') ?? '';
  const week = params.get('view') === 'week';
  const timetable = useApi<RelationshipTimetable>(nativeRelationshipTimetablePath(selected, date));
  const days = useApi<{ results: CampusDay[] }>(`/api/v1/calendar/days/?${new URLSearchParams({ school_id: schoolId, from: date, to: date })}`);
  const authorized = !timetable.isError && timetable.data?.selected_date === date && nativeRelationshipTimetableMatches(timetable.data, selected);
  const data = authorized ? timetable.data : undefined, weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
  const campus = useWorkspaceCampusView(timetableCampusParams(params,
    Boolean(periodId || params.has('day_plan_id') || params.has('schedule_id'))));
  const campusId = campus.campusId ?? '';
  const { locale, weekStart } = useInstitutionCalendarPreferences(schoolId, campusId || undefined);
  const campusRoute = timetableCampusRoute(campusId, campus.followsShared);
  const displayedDays = data?.days.filter(day => week || day.weekday === weekday) ?? [];
  const chosenPeriod = displayedDays.flatMap(day => day.periods).find(period => period.id === periodId);
  const visible = displayedDays.map(day => ({
    ...day, periods: day.periods.filter(period => !campusId || period.campus_id === campusId),
  })).filter(day => day.periods.length > 0);
  const changeCampus = (id: string) => onNavigate(hrefWith(href, {
    ...campus.selectCampus(id), period_id: '', day_plan_id: '', day_plan_revision: '', schedule_id: '', schedule_revision: '',
    attention_notification_id: '',
  }));
  const dateDestination = (value: string) => hrefWith(href, { ...campusRoute, date: value, period_id: '', occurrence_id: '', calendar_page: '', page: '', calendar_change_id: '', calendar_change_kind: '', calendar_revision: '', calendar_record_revision: '', attention_notification_id: '' });
  const changeDate = (value: string) => onNavigate(dateDestination(value));
  const viewDestination = (view: string) => hrefWith(href, { view });
  const periodDestination = (id: string) => hrefWith(href, { ...campusRoute, period_id: id });
  const other = manifest.areas.find(area => area.key === 'calendar')?.surfaces.find(surface => surface.key === `calendar:${selected.kind}:${selected.studentId}`);
  const firstDay = nativeCalendarWeekStart(locale, weekStart);
  const weekDays = Array.from({ length: 7 }, (_, offset) => (firstDay + offset) % 7 || 7);
  const periodTime = (period: PublishedPeriod) => `${period.starts_at.slice(0, 5)} – ${period.ends_at.slice(0, 5)}`;
  const periodLabel = (period: PublishedPeriod) => period.display_title || period.subject?.name || `Period ${period.period_number}`;
  return <Page title="Timetable" subtitle={`${selected.relationshipLabel ?? (selected.kind === 'self' ? 'My schedule' : 'Learner schedule')}${data?.class_name ? ` · ${data.class_name}` : ''}`} refreshing={timetable.isRefetching || days.isRefetching} onRefresh={() => { void timetable.refetch(); void days.refetch(); }}>
    <ScheduleChoices href={href} onNavigate={onNavigate} options={options} selected={selected} />
    <CampusFilter campuses={data?.campuses} value={campusId} onChange={changeCampus} />
    <ScheduleDateNavigation date={date} today={today} step={week ? 7 : 1} onChange={changeDate} />
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}><View style={{ flex: 1, minWidth: 160 }}><SegmentedControl label="Timetable view" value={week ? 'week' : 'day'} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} onChange={value => onNavigate(viewDestination(value))} /></View>{other ? <ControlButton title={chosenPeriod ? "Calendar" : "Month calendar"} onPress={() => onNavigate(chosenPeriod ? nativeScheduleDestination(other.href, params) : hrefWith(nativeScheduleDestination(other.href, params), {view:'month',sessions:'1',type:'sessions'}))} /> : null}</View>
    <Text style={{ color: colors.muted, fontSize: 14 }}>{workspaceDateLabel(date, { weekday: true, locale })} · {zone}</Text>
    {days.isError ? <Empty title="Campus dates could not load" message={days.error.message} onRetry={() => void days.refetch()} /> : days.data?.results.map(day => <Notice key={day.id} tone={day.is_instructional ? 'info' : 'warning'} message={`${day.is_instructional ? 'Campus date' : 'Campus closure'} · ${day.label}${day.reason ? `\n${day.reason}` : ''}`} />)}
    {timetable.isPending ? <Loading /> : timetable.isError || !data ? <Empty title="This learner's published schedule could not load" message={timetable.error?.message ?? 'The response did not match the exact selected learner. Refresh this schedule.'} onRetry={() => void timetable.refetch()} /> : <>
      {data.day_plan?.date === date ? <Notice tone="warning" message={`Updated school day · version ${data.day_plan.version}\n${data.day_plan.notice || 'A revised schedule has been published.'}${data.day_plan.cancelled_periods ? `\n${data.day_plan.cancelled_periods} periods cancelled` : ''}`} /> : null}
      {chosenPeriod ? <Section title={periodLabel(chosenPeriod)}>
        {campusId && chosenPeriod.campus_id !== campusId ? <Notice message="The linked period is outside the selected campus filter." /> : null}
        <ScreenBack title="Back to periods" fallbackHref={hrefWith(href, { period_id: '' })} />
        <ListGroup inset>
          <Row variant="plain" title="When" detail={`${periodTime(chosenPeriod)} · ${zone}`} status={chosenPeriod.cancelled ? 'Cancelled' : 'Published'} />
          <Row variant="plain" separator title="Room" detail={[chosenPeriod.campus_name, chosenPeriod.room].filter(Boolean).join(' · ') || 'Not assigned'} />
          {chosenPeriod.teacher ? <Row variant="plain" separator title="Teacher" detail={chosenPeriod.teacher.name} /> : null}
        </ListGroup>
        {chosenPeriod.notice ? <Notice message={chosenPeriod.notice} /> : null}
        {chosenPeriod.materials?.length ? <Section title="Materials">{chosenPeriod.materials.map((material, index) => <Row key={`${index}:${material}`} title={material} />)}</Section> : null}
      </Section> : week && visible.length ? <PublishedScheduleGrid days={weekDays.map(day => ({
        key: String(day), label: new Intl.DateTimeFormat(locale ?? 'en-IN', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + day % 7))),
        items: (visible.find(item => item.weekday === day)?.periods ?? []).map(period => ({ id: period.id,
          title: periodLabel(period), time: periodTime(period), ...scheduleInterval(period.starts_at,period.ends_at), detail: [period.room, !campusId ? period.campus_name : '', period.teacher?.name].filter(Boolean).join(' · '),
          cancelled: period.cancelled, onPress: () => onNavigate(periodDestination(period.id)) })),
      }))} /> : visible.length ? visible.map(day => <Section key={day.weekday} title={week ? day.weekday_label : 'Published periods'}>{day.periods.length ? day.periods.map(period => <Row key={period.id} icon="timetable" title={periodLabel(period)} detail={`${periodTime(period)}${period.room ? ` · ${period.room}` : ''}${!campusId && period.campus_name ? ` · ${period.campus_name}` : ''}${period.teacher ? `\n${period.teacher.name}` : ''}${period.notice ? `\n${period.notice}` : ''}`} status={period.cancelled ? 'Cancelled' : `Period ${period.period_number}`} attentionHref={periodDestination(period.id)} onPress={() => onNavigate(periodDestination(period.id))} />) : <Empty title="No published periods" />}</Section>) : <Empty title={campusId ? "No published periods at the selected campus" : "No published periods on this date"} />}
      {data.schedule_source ? <Notice message={`Published schedule revision ${data.schedule_source.revision} · ${workspaceDateLabel(data.schedule_source.starts_on, { locale })} – ${workspaceDateLabel(data.schedule_source.ends_on, { locale })}`} /> : null}
      <InfoDisclosure title="About the timetable"><Text style={{ color: colors.muted, fontSize: 14 }}>The timetable shows the published plan. Attendance is recorded separately.</Text></InfoDisclosure>
    </>}
  </Page>;
}
function Agenda({ href, onNavigate, schoolId, selected: access, options, zone, manifest }: AgendaProps & { manifest: WorkspaceManifest }) {
  const { environment } = useSession(), { colors } = useTheme();
  const query = new URLSearchParams(href.split('#')[0]!.split('?')[1] ?? '');
  const today = zone ? dateInZone(new Date(environment.virtual_clock?.now ?? Date.now()), zone) : undefined;
  const requested = query.get('date'), date = validDate(requested) ? requested : today;
  const week = query.get('view') === 'week';
  const calendar = access.kind === 'assigned' ? nativeScheduleOptions(manifest,'/areas/calendar').find(option=>option.kind==='assigned')?.surface : undefined;
  const page = Math.max(1, Number.parseInt(query.get('calendar_page') ?? query.get('page') ?? '1', 10) || 1);
  const campus = useWorkspaceCampusView(query);
  const scoped = access.kind === 'scope-area';
  const campusId = scoped ? query.get('campus_id') ?? '' : campus.campusId ?? '';
  const selectedId = query.get('occurrence_id') ?? '';
  const projectionOnly = query.getAll('projection_only').length === 1 && query.get('projection_only') === '1';
  const [linkError, setLinkError] = useState('');
  const { locale, weekStart } = useInstitutionCalendarPreferences(schoolId, campusId || undefined);
  const firstDay = nativeCalendarWeekStart(locale, weekStart);
  const dayNumber = date ? new Date(`${date}T12:00:00Z`).getUTCDay() : firstDay;
  const from = date && week ? nativeCalendarShiftDay(date, -((dayNumber - firstDay + 7) % 7)) : date;
  const until = from && week ? nativeCalendarShiftDay(from, 6) : from;
  const occurrences = useApi<OccurrencePage>(date ? `/api/v1/schools/${encodeURIComponent(schoolId)}/activities/occurrences?${new URLSearchParams({
    from: from!, until: until!, page: String(page), page_size: week ? '100' : '25', state: 'expected', campus_view: '1', ...(campusId ? { campus_id: campusId } : {}), ...(projectionOnly ? { projection_only: '1' } : {}), ...(scoped ? { scope_view: '1' } : {}),
  })}` : null);
  const days = useApi<{ results: CampusDay[] }>(date && !scoped ? `/api/v1/calendar/days/?${new URLSearchParams({ school_id: schoolId, from: date, to: date })}` : null);
  const campusUnconfirmed = Boolean(occurrences.data && (campusId && occurrences.data.campus_id !== campusId || scoped && !occurrences.data.scope_view));
  const data = !campusUnconfirmed && !occurrences.isError ? occurrences.data : undefined;
  const selected = data?.items.find(item => item.id === selectedId);
  const dateDestination = (next: string) => hrefWith(href, { date: next, calendar_page: '', page: '', occurrence_id: '' });
  const changeDate = (next: string) => onNavigate(dateDestination(next));
  const rowDestination = (id: string) => hrefWith(href, { occurrence_id: id });
  const pageDestination = (next: number) => hrefWith(href, { calendar_page: String(next), page: '' });
  const scopeQuery = () => { const result = new URLSearchParams(query); result.delete('occurrence_id'); result.delete('calendar_page'); result.delete('page'); result.delete('campus_id'); result.delete('campus_context'); return result; };
  const sourceHref = (target: string) => { const current = scopeQuery(), next = new URLSearchParams(target.split('?')[1] ?? ''); for (const [key, value] of current) if (!next.has(key)) next.set(key, value); return `${target.split('?')[0]}${next.size ? `?${next}` : ''}`; };
  const target = selected?.source_href ? sourceHref(selected.source_href) : '';
  const sourceAccess = target ? nativeScheduleSourceAccess(manifest, target) : null;
  const attendance = selected ? nativeScheduleAttendanceDestination(manifest, selected) : null;
  const occurrencePlace = (item: Occurrence) => [item.campus_name, item.space_label || item.location_label].filter(Boolean).join(' › ');
  const changeCampus = (value: string) => onNavigate(hrefWith(href, {
    ...(scoped ? { campus_id: value } : campus.selectCampus(value)), occurrence_id: '', calendar_page: '', page: '',
  }));
  return <Page title="Timetable" subtitle={access.surface.label} refreshing={occurrences.isRefetching || days.isRefetching} onRefresh={() => { void occurrences.refetch(); void days.refetch(); }}>
    <ScheduleChoices href={href} onNavigate={onNavigate} options={options} selected={access} />
    {!occurrences.isError && !campusUnconfirmed
      ? <CampusFilter campuses={data?.campuses} value={campusId} disabled={occurrences.isPending} onChange={changeCampus}
        allLabel={scoped ? 'All assigned areas' : undefined} />
      : campusId ? <ControlButton title={scoped ? "Show all assigned areas" : "Show all campuses"} onPress={() => changeCampus('')} /> : null}
    {!date ? <Empty title="Campus time could not load" /> : <>
      <ScheduleDateNavigation date={date} today={today!} step={week ? 7 : 1} onChange={changeDate} />
      <View style={{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8}}><View style={{flex:1,minWidth:160}}><SegmentedControl label="Timetable view" value={week ? 'week' : 'day'} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]}
        onChange={value => onNavigate(hrefWith(href, { view: value, occurrence_id: '', calendar_page: '', page: '' }))} /></View>{calendar?<ControlButton title="Month calendar" onPress={()=>onNavigate(hrefWith(nativeScheduleDestination(calendar.href,query),{view:'month',sessions:'1',type:'sessions'}))}/>:null}</View>
      {zone ? <Text style={{ color: colors.muted, fontSize: 14 }}>Today uses {zone}</Text> : null}
      {!scoped && (days.isPending ? <Loading /> : days.isError ? <Empty title="Campus dates could not load" message={days.error.message} onRetry={() => void days.refetch()} /> : days.data?.results.map(day => <Notice key={day.id} tone={day.is_instructional ? 'info' : 'warning'} message={`${day.is_instructional ? 'Campus date' : 'Campus closure'} · ${day.label}${day.reason ? `\n${day.reason}` : ''}`} />))}
      {selected ? <Section title={selected.title}><ScreenBack title="Back to agenda" fallbackHref={hrefWith(href, { occurrence_id: '' })} /><Facts items={[{ label: 'When', value: `${workspaceDateLabel(selected.local_date, { locale })} · ${interval(selected, locale)} · ${selected.timezone}` }, { label: 'Place', value: occurrencePlace(selected) || (selected.location_kind === 'online' ? 'Online' : 'Not assigned') }, ...(!scoped ? [{ label: 'Attendance', value: selected.attendance_mode === 'none' ? 'Not required' : attendance?.summary ?? (selected.can_open_register ? 'Register unavailable' : 'Managed by the appointed attendance team') }] : [])]} />{attendance ? <Button title={attendance.label} onPress={() => onNavigate(selected.source === 'academic' ? attendance.href : sourceHref(attendance.href))} /> : null}{selected.teaching_session_href ? <Button title="Open teaching session" kind="secondary" onPress={() => onNavigate(sourceHref(selected.teaching_session_href!))} /> : null}{sourceAccess === 'available' ? <Button title={selected.source === 'event' ? 'Open event' : selected.source === 'examination' ? 'Open examination' : 'Open source details'} kind="secondary" onPress={() => onNavigate(target)} /> : sourceAccess === 'planning_restricted' ? <Notice variant="plain" message="Planning details are available to the people responsible for scheduling." /> : null}{selected.location_url ? <Button title="Open joining link" kind="secondary" onPress={() => { setLinkError(''); try { const url = new URL(selected.location_url!); if (!['https:', 'http:'].includes(url.protocol)) throw new Error('The joining link is not a supported web address.'); void Linking.openURL(url.toString()).catch(() => setLinkError('The joining link could not be opened.')); } catch (cause) { setLinkError(cause instanceof Error ? cause.message : 'The joining link is invalid.'); } }} /> : null}{linkError ? <Notice tone="danger" message={linkError} /> : null}{!scoped ? <InfoDisclosure title={`Scheduled people · ${selected.participants.length}`}>{selected.participants.length ? selected.participants.map((person, index) => <Row key={person.person_id} variant="plain" separator={index > 0} title={person.label} detail={person.attendance_expected === false ? 'Activity lead' : undefined} />) : <Empty title="No scheduled people visible" />}</InfoDisclosure> : null}<InfoDisclosure title="About the timetable"><Text style={{ color: colors.muted, fontSize: 14 }}>The timetable shows the published plan. Attendance is recorded separately.</Text></InfoDisclosure></Section> : <Section title="Scheduled activities">{occurrences.isPending ? <Loading /> : occurrences.isError || campusUnconfirmed ? <Empty title="Activities could not load" message={campusUnconfirmed ? "The selected campus could not be confirmed." : occurrences.error?.message} onRetry={() => void occurrences.refetch()} /> : !data?.items.length ? <Empty title="No published activities on this date" message={page > 1 ? 'Return to the first page or choose another date.' : campusId ? 'Try another date or choose All campuses.' : undefined} />  : week ? <PublishedScheduleGrid days={Array.from({ length: 7 }, (_, offset) => {
        const day = nativeCalendarShiftDay(from!, offset);
        return { key: day, label: workspaceDateLabel(day, { weekday: true, locale }),
          items: data.items.filter(item => item.local_date === day).map(item => ({ id: item.id, title: item.title,
            time: interval(item, locale), ...scheduleInterval(item.starts_at,item.ends_at,item.timezone), detail: occurrencePlace(item), onPress: () => onNavigate(rowDestination(item.id)) })) };
      })} /> : <ListGroup>{data.items.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} icon="timetable" title={item.title} detail={`${interval(item, locale)}${item.timezone !== zone ? ` · ${item.timezone}` : ''} · ${item.purpose.replaceAll('_', ' ')}${occurrencePlace(item) ? `\n${occurrencePlace(item)}` : ''}`} attentionHref={rowDestination(item.id)} onPress={() => onNavigate(rowDestination(item.id))} />)}</ListGroup>}{(data?.total_pages ?? 1) > 1 || page > 1 ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><LinkButton title="Previous activities" disabled={page <= 1} onPress={() => onNavigate(pageDestination(page - 1))} /><Text style={{ color: colors.muted, alignSelf: 'center' }}>Page {page} of {data?.total_pages ?? '…'}</Text><LinkButton title="Next activities" disabled={page >= (data?.total_pages ?? 1)} onPress={() => onNavigate(pageDestination(page + 1))} /></View> : null}</Section>}
    </>}
  </Page>;
}
