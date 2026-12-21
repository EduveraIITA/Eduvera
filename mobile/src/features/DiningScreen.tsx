import { workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { DiningMenuInput } from './DiningMenuInput';
import { DiningParticipation } from './DiningParticipation';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { DiningAvailabilityPage } from '../../../packages/contracts/src/wire/features/calendar/diningAvailability';
import type { DiningAction, DiningHistory, DiningIssue, DiningIssueDetail, DiningOptions, DiningRef, DiningService, DiningSession, DiningSessionDetail, DiningWorkspace } from '../../../packages/contracts/src/wire/features/dining/diningApi';
import type { DiningPlan, DiningPlanDetail, DiningPlanPage, DiningResolvedDate } from '../../../packages/contracts/src/wire/features/dining/diningPlanApi';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { sameCampusHref } from '../lib/back-policy';
import { useOperationClock } from '../lib/use-operation-clock';
import { OperationsTimeField } from './OperationsTimeField';
import { useOperationContext } from '../lib/use-operation-context';
import { diningCalendarDate } from '../lib/dining-operations';
import { reviewedDiningSource, diningObservedCount, diningOpeningOutsideHours } from '../lib/dining-session-operations';
import { Alert } from '../ui/Alert';
import { DiningResponsibility } from './DiningResponsibility';
import { apiFetch, captureApiContext } from '../lib/api';
import { acceptedRecordedResult, useRecordedCommand, type RecordedCommand } from '../lib/recorded-command';
import { DiningDateWorkspace } from './DiningDate';
import { DiningChoices } from './DiningChoices';
import { DiningWeeklyEditor, DiningWeeklyView, type DiningWeeklyDraft } from './DiningWeekly';
import { diningTimezoneLabel, useDiningTime, useDiningTimezone } from './DiningTimeFields';
import { ZonedTimeField, RecordedZonedTimeField } from '../ui/ZonedTimeField';
import { DiningDateNavigation } from './DiningDateNavigation';
import { diningInput, diningInstant } from '../../../packages/contracts/src/dining-time';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { LabeledSwitch, ChoiceMenu, ControlButton, Disclosure, Facts, SegmentedControl } from '../ui/DomainControls';
import { CommandFeedback, DomainPages, DomainText, domainDate, domainHref, domainParams, type DomainScreenProps, type RecordedWrite } from './DomainScreenSupport';

const labels: Record<string, string> = { save: 'Save draft', publish: 'Publish menu & hours', publish_changes: 'Publish changes', open: 'Open serving', pause: 'Pause serving', resume: 'Resume serving', end: 'End serving', cancel: 'Cancel service', count: 'Record cumulative total', correct_count: 'Correct total', reassign: 'Change operator', accept: 'Accept handling', resolve: 'Resolve shortage', reopen: 'Reopen shortage' };
const state = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
function localDate(instant: string, zone: string) {
  try{const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
  return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value ?? '').join('-');}catch{return '';}
}
const diningViews = [{ value: 'today', label: 'By date' }, { value: 'services', label: 'Services' }];
function diningAvailabilityHref(item: DiningAvailabilityPage['items'][number], to: (changes: Record<string, string | undefined>) => string) {
  const id = item.source_kind === 'session' ? item.session_id : item.plan_id;
  if (!item.href.startsWith('/areas/dining?') || !id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id)) return;
  const date = item.local_date;
  const route = item.source_kind === 'session' ? `/areas/dining?session_id=${id}` :
    diningCalendarDate(date) && date >= '1900-01-01' && date <= '2200-12-31' ? `/areas/dining?series_id=${id}&date=${date}` : undefined;
  if (!route || !sameCampusHref(item.href, route)) return;
  return item.source_kind === 'session' ? to({ session_id: id }) : to({ series_id: id, date });
}
export function DiningScreen(props: DomainScreenProps) {
  const { schoolId, scopeKey } = useSession();
  return schoolId ? <DiningBody key={scopeKey} {...props} schoolId={schoolId} /> : <Page title="Dining"><Empty title="Choose a campus" /></Page>;
}
function DiningBody({ href, onNavigate, schoolId }: DomainScreenProps & { schoolId: string }) {
  const { scopeKey } = useSession(), client = useQueryClient(), params = domainParams(href);
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/dining`;
  const serviceId = params.get('service_id'), sessionId = params.get('session_id'), issueId = params.get('issue_id'), planId = params.get('plan_id'), seriesId = params.get('series_id');
  const action = params.get('action'), historyPage = Math.max(1, Number(params.get('history_page')) || 1), servicePage = Math.max(1, Number(params.get('service_page')) || 1);
  const [accepted,setAccepted]=useState<RecordedCommand|null>(null),[completedHref,setCompletedHref]=useState('');const {complete}=useCampusNavigation(href);
  const to = (changes: Record<string, string | undefined>) => domainHref('/areas/dining', params, changes);
  const change = (changes: Record<string, string | undefined>) => onNavigate(to(changes));
  const backHref = issueId ? to({ issue_id: undefined, history_page: undefined }) : to({
    service_id: undefined, session_id: undefined, issue_id: undefined, plan_id: undefined, series_id: undefined, action: undefined, history_page: undefined,
  });
  const write = useRecordedCommand({ captureOperation: useOperationContext(JSON.stringify([href, root])), scopeKey, root, domain: 'dining', onAccepted: async command => {
    const context = captureApiContext(),receipt=await apiFetch<{state:string;result?:unknown}>(command.confirmationPath!);context.assertCurrent();if(receipt.state!=='accepted'||!await acceptedRecordedResult(command,receipt.result))throw new Error('The exact Dining command receipt is not confirmed.');
    const body=JSON.parse(command.body) as {action?:string};
    if(body.action==='reassign'||command.path.endsWith('/recover')){const queue=await apiFetch<DiningWorkspace>(`${root}/workspace?view=services&search=&page=1`);context.assertCurrent();if(!Array.isArray(queue.services))throw new Error('The responsibility was saved; the current Dining queue could not refresh.');client.removeQueries({queryKey:['campus',scopeKey],predicate:q=>typeof q.queryKey[2]==='string'&&q.queryKey[2].startsWith(`${root}/${command.kind}s/${command.sourceId}`)});await client.invalidateQueries({queryKey:['campus',scopeKey],refetchType:'none'});context.assertCurrent();setAccepted(command);setCompletedHref('/areas/dining?view=services');return;}
    await client.invalidateQueries({ queryKey: ['campus', scopeKey] }); context.assertCurrent();
    if(command.path.includes('/dates/')&&command.kind==='plan'){const current=await resolved.refetch({throwOnError:true});context.assertCurrent();if(!current.data)throw new Error('The saved dated cancellation could not refresh.');setAccepted(command);return;}
    const current=await apiFetch<{id:string;revision:number}>(`${root}/${command.kind==='issue'?'issues':command.kind+'s'}/${command.sourceId}`);context.assertCurrent();if(current.id!==command.sourceId||!Number.isInteger(current.revision)||current.revision<1)throw new Error('The exact saved Dining source could not refresh.');setAccepted(command);
    setCompletedHref(domainHref('/areas/dining',params,{ [`${command.kind}_id`]: command.sourceId, action: undefined, series_id: undefined, history_page: undefined,
      ...(command.kind === 'service' ? { session_id: undefined, issue_id: undefined, plan_id: undefined } : command.kind === 'session' ? { issue_id: undefined, plan_id: undefined } : {}) }));
  } });
  const service = useApi<DiningService>(serviceId && !sessionId && !issueId && !planId && !seriesId ? `${root}/services/${encodeURIComponent(serviceId)}?page=${servicePage}&history_page=${historyPage}` : null);
  const session = useApi<DiningSessionDetail>(sessionId && !issueId ? `${root}/sessions/${encodeURIComponent(sessionId)}?history_page=${historyPage}&page=${Math.max(1, Number(params.get('issues_page')) || 1)}` : null);
  const issue = useApi<DiningIssueDetail>(issueId ? `${root}/issues/${encodeURIComponent(issueId)}?history_page=${historyPage}` : null);
  const plan = useApi<DiningPlanDetail>(planId && !sessionId && !issueId && !seriesId ? `${root}/plans/${encodeURIComponent(planId)}?history_page=${historyPage}` : null);
  const date = params.get('date') ?? '';
  const resolved = useApi<DiningResolvedDate>(seriesId && /^\d{4}-\d{2}-\d{2}$/.test(date) && !sessionId && !issueId ? `${root}/plans/${encodeURIComponent(seriesId)}/dates/${encodeURIComponent(date)}` : null);
  let content: React.ReactNode;
  if (action === 'new_service') content = <ServiceForm root={root} write={write} />;
  else if (issueId) content = issue.isPending ? <Loading /> : !issue.data ? <Empty title="This shortage could not be loaded" message={issue.error?.message} onRetry={() => { void issue.refetch(); }} /> : 'recovery_only' in issue.data && issue.data.recovery_only ? <DiningResponsibility key={issueId} root={root} source={issue.data} kind="issue" write={write} readError={issue.error?.message} /> : <IssueView key={issueId} root={root} issue={issue.data as DiningIssue} write={write} accepted={accepted} readError={issue.error?.message} onRetry={() => void issue.refetch()} historyPage={historyPage} change={change} />;
  else if (sessionId) content = session.isPending ? <Loading /> : !session.data ? <Empty title="This dining record could not be loaded" message={session.error?.message} onRetry={() => { void session.refetch(); }} /> : session.data.recovery_only ? <DiningResponsibility key={sessionId} root={root} source={session.data} kind="session" write={write} readError={session.error?.message} /> : <SessionView key={sessionId} root={root} session={session.data} write={write} accepted={accepted} readError={session.error?.message} onRetry={() => void session.refetch()} historyPage={historyPage} change={change} />;
  else if (seriesId) content = !/^\d{4}-\d{2}-\d{2}$/.test(date) ? <Empty title="Choose a valid dining date" message="Open a dated menu from Calendar or Dining." /> : resolved.isPending ? <Loading /> : !resolved.data ? <Empty title="The dated menu could not be loaded" message={resolved.error?.message} onRetry={() => { void resolved.refetch(); }} /> : <>{resolved.error?<Empty title="The dated menu could not refresh" message={`${resolved.error.message} Your unsaved action is kept.`} onRetry={()=>void resolved.refetch()}/>:null}<View style={resolved.error?{display:'none'}:undefined}><DiningDateWorkspace root={root} seriesId={seriesId} localDate={date} resolved={resolved.data} write={{...write,locked:write.locked||!!resolved.error}} accepted={accepted} sessionContent={resolved.data.origin==='session'?<SessionView key={resolved.data.session.id} root={root} session={resolved.data.session} write={write} accepted={accepted} readError={resolved.error?.message} onRetry={()=>void resolved.refetch()} historyPage={historyPage} change={change}/>:undefined}/></View></>;
  else if (planId) content = plan.isPending ? <Loading /> : plan.error || !plan.data ? <Empty title="The weekly menu could not be loaded" message={plan.error?.message} onRetry={() => { void plan.refetch(); }} /> : <DiningWeeklyView root={root} plan={plan.data} write={write} accepted={accepted} change={change} history={!plan.data.recovery_only?<DiningHistoryView entries={plan.data.history} page={historyPage} hasMore={plan.data.history_pagination.has_more} onPage={page=>change({history_page:String(page)})}/>:undefined}/>;
  else if (serviceId) content = service.isPending ? <Loading /> : service.error || !service.data ? <Empty title="This service could not be loaded" message={service.error?.message} onRetry={() => { void service.refetch(); }} /> : action === 'new_session' ? <SessionForm root={root} service={service.data} write={write} accepted={accepted}/> : action === 'edit_service' ? <ServiceForm root={root} initial={service.data} write={write} /> : <ServiceView root={root} service={service.data} write={write} historyPage={historyPage} servicePage={servicePage} change={change} to={to} onNavigate={onNavigate} />;
  else content = <DiningList root={root} params={params} change={change} onNavigate={onNavigate} write={write} to={to} />;
  useScreenExitGuard({blocked:write.busy});useEffect(()=>{if(completedHref&&!write.busy&&!write.pending){setCompletedHref('');complete(completedHref);}},[completedHref,write.busy,write.pending,complete]);
  const title = action === 'new_service' ? 'Add dining service' : action === 'new_session' ? 'Plan menu & hours'
    : issueId ? 'Dining issue' : sessionId || seriesId ? 'Serving session' : planId ? 'Menu plan'
      : serviceId && !service.error && service.data?.id === serviceId ? service.data.name : 'Dining';
  const navigationTitle = serviceId && !action && !issueId && !sessionId && !seriesId && !planId ? 'Service' : undefined;
  return <Page avoidDockOverlap={!!action} title={title} navigationTitle={navigationTitle}>
    <CommandFeedback write={write} />
    {serviceId || sessionId || issueId || planId || seriesId || action ? <ScreenBack title={issueId ? 'Back to dining date' : 'Back to dining'} disabled={write.busy} fallbackHref={backHref} /> : null}
    {content}
  </Page>;
}
function DiningList({ root, params, change, onNavigate, write, to }: { root: string; params: URLSearchParams; change: (values: Record<string, string | undefined>) => void; onNavigate: DomainScreenProps['onNavigate']; write: RecordedWrite; to(values: Record<string, string | undefined>): string }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const time = useDiningTime(`${root}:directory`), timezone = time.timezone;
  const today = time.now && timezone ? localDate(time.now, timezone) : '';
  const requestedDate=params.get('date'),date=requestedDate?(diningCalendarDate(requestedDate)?requestedDate:''):today;
  const view = params.get('view') === 'services' ? 'services' : 'today', page = Math.max(1, Number(params.get('page')) || 1), search = params.get('search') ?? '';
  const [draft, setDraft] = useState(search);
  const list = useApi<DiningWorkspace>(view === 'services' ? `${root}/workspace?${new URLSearchParams({ view, ...(date ? {date} : {}), search, page: String(page) })}` : null);
  const availability = useApi<DiningAvailabilityPage>(view === 'today' && !!today && !!date ? `${root}/availability?${new URLSearchParams({ from: date, until: date, page: String(page) })}` : null);
  const selected = view === 'today' ? availability : list;
  const hasMore = view === 'today' ? page < (availability.data?.total_pages ?? 1) : Boolean(list.data?.pagination.has_more);
  return <>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 200 }}><SegmentedControl label="Dining views" value={view} options={diningViews} onChange={value => change({ view: value, page: undefined })} /></View>
      {view === 'services' && list.data?.can_manage ? <ControlButton title="Add service" kind="primary" disabled={write.locked} onPress={() => change({ action: 'new_service' })} /> : null}
    </View>
    {view === 'today' ? today&&date ? <><DiningDateNavigation date={date} today={today} onChange={value => change({ date: value, page: undefined })} /><DomainText>{diningTimezoneLabel(timezone)}</DomainText></> : null : <SearchField label="Find a dining service" placeholder="Find a service" value={draft} onChangeText={setDraft} onSubmit={() => change({ search: draft.trim(), page: undefined })} onClear={() => { setDraft(''); change({ search: undefined, page: undefined }); }} />}
    {view==='today'&&requestedDate&&!date&&today?<ControlButton title="Use current campus date" onPress={()=>change({date:today,page:undefined})}/>:null}
    {view === 'today' && requestedDate && !date ? <Empty title="Choose a valid dining date" />
      : view === 'today' && time.pending ? <Loading label="Checking the campus date…" />
      : view === 'today' && (!today || time.error) ? <Empty title="The campus date could not be confirmed" message={time.error} onRetry={() => void time.retry()} /> : selected.isPending ? <Loading /> : selected.error ? <Empty title="Dining could not be loaded" message={selected.error.message} onRetry={() => { void selected.refetch(); }} /> : view === 'today' ? <>
      {availability.data?.warnings?.map(warning => <Notice key={`${warning.plan_id}:${warning.local_date}`} tone="warning" message={`Published dining hours need clock-time review for ${warning.local_date}.`} />)}
      {availability.data?.items.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{availability.data.items.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={`${item.label} · ${item.service_name}`} detail={`${domainDate(item.starts_at, item.timezone, locale)} – ${domainDate(item.ends_at, item.timezone, locale)} · ${workspaceTimeZoneLabel(item.timezone)}${item.space_label ? `\n${item.space_label}` : ''}${item.menu_text ? `\n${item.menu_text}` : ''}`} status={state(item.state)} icon="dining" onPress={() => onNavigate(diningAvailabilityHref(item, to) ?? item.href)} />)}</View></ListGroup> : <><Empty title="No published service for this date" message="Browse dining services to find their menus and serving hours." /><ControlButton title="Browse services" kind="primary" onPress={() => change({ view: 'services', page: undefined })} /></>}
    </> : list.data?.services.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{list.data.services.map((service, index) => <Row key={service.id} variant="plain" separator={index > 0} title={service.name} detail={`${service.place?.label ?? service.coordinator.label}\n${service.menu_mode === 'reference' || service.operations_mode === 'reference' ? 'Includes existing-system reference' : 'Operated here'}`} status={service.active ? 'Active' : 'Inactive'} icon="dining" onPress={() => change({ service_id: service.id })} />)}</View></ListGroup> : <Empty title={search ? 'No matching services' : 'Start with one service'} message="Operate a canteen, lunch club or mess here, or retain an existing-system reference." />}
    <DomainPages page={page} hasMore={hasMore} onChange={page => change({ page: String(page) })} />
  </>;
}
function DiningHistoryView({ entries, page, hasMore, onPage }: { entries?: DiningHistory[]; page: number; hasMore?: boolean; onPage: (page: number) => void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  return entries?.length || page > 1 ? <Disclosure title="Dining history" defaultOpen={page > 1}>{entries?.map(item => <Row key={item.id} variant="plain" title={state(item.action ?? 'Update')} detail={`${item.actor_label} · ${domainDate(item.recorded_at, undefined, locale)}${item.note || item.reason ? `\n${item.note ?? item.reason}` : ''}`} />)}<DomainPages page={page} hasMore={Boolean(hasMore)} onChange={onPage} /></Disclosure> : null;
}
function ServiceView({ root, service, write, historyPage, servicePage, change, to, onNavigate }: { root: string; service: DiningService; write: RecordedWrite; historyPage: number; servicePage: number; change: (values: Record<string, string | undefined>) => void; to(values: Record<string, string | undefined>): string; onNavigate: DomainScreenProps['onNavigate'] }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const [planPage, setPlanPage] = useState(1);
  const plans = useApi<DiningPlanPage<DiningPlanDetail>>(service.menu_mode === 'native' || service.operations_mode === 'native' ? `${root}/plans?service_id=${encodeURIComponent(service.id)}&page=${planPage}` : null);
  const toSession = (id: string) => to({ service_id: undefined, service_page: undefined, session_id: id });
  const openSource = async () => { try { const url = new URL(service.source?.url ?? ''); if (url.protocol === 'https:' && !url.username && !url.password) await Linking.openURL(url.href); } catch { /* Invalid references remain visible as source text. */ } };
  return <><DiningParticipation root={root} kind="service" id={service.id} disabled={write.locked}/>
    <Facts items={[
      { label: 'Status', value: service.active ? 'Active' : 'Inactive' }, { label: 'Place', value: service.place?.label ?? 'Chosen per date' },
      { label: 'Coordinator', value: service.coordinator.label },
      ...(service.menu_mode === service.operations_mode ? [{label:'Service records',value:service.menu_mode==='native'?'Managed here':'Existing system'}] : [{label:'Menus',value:service.menu_mode==='native'?'Managed here':'Existing system'},{label:'Serving',value:service.operations_mode==='native'?'Managed here':'Existing system'}]),
    ]} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{service.allowed_actions.includes('create_session') ? <ControlButton title="Plan menu & date" kind="primary" disabled={write.locked} onPress={() => change({ action: 'new_session' })} /> : null}{service.allowed_actions.includes('edit') ? <ControlButton title="Edit service" kind="secondary" disabled={write.locked} onPress={() => change({ action: 'edit_service' })} /> : null}</View>
    {service.source ? <Section title="Existing system"><DomainText>{service.source.label ?? 'Recorded source'}{service.source.reference ? ` · ${service.source.reference}` : ''}</DomainText><DomainText>This is a reference, with no live sync.</DomainText>{service.source.url?.startsWith('https://') ? <Button title="Open existing system" kind="secondary" onPress={() => { void openSource(); }} /> : null}</Section> : null}
    {plans.data?.items.length ? <Section title="Weekly menus">
      <ListGroup inset>{plans.data.items.map((plan, index) => <Row key={plan.id} variant="plain" separator={index > 0}
        title={plan.recovery_only ? 'Weekly menu responsibility needs review' : plan.label} status={state(plan.state)} onPress={() => change({ plan_id: plan.id })} />)}</ListGroup>
      <DomainPages page={planPage} hasMore={planPage < plans.data.total_pages} onChange={setPlanPage} />
    </Section> : plans.error ? <Notice tone="warning" message="Weekly menus could not be included. Refresh before treating this service view as complete." /> : null}
    <Section title="Dated service records">
      {service.sessions?.length ? <ListGroup inset>{service.sessions.map((session, index) => <Row key={session.id} variant="plain" separator={index > 0}
        title={session.label} detail={[domainDate(session.starts_at, session.timezone ?? undefined, locale), session.place?.label].filter(Boolean).join(' · ')} status={state(session.state)} icon="dining" attentionHref={toSession(session.id)} onPress={() => onNavigate(toSession(session.id))} />)}</ListGroup>
        : <DomainText>No dated records on this page.</DomainText>}
      <DomainPages page={servicePage} hasMore={Boolean(service.sessions_pagination?.has_more)} onChange={page => change({ service_page: String(page) })} />
    </Section>
    <DiningHistoryView entries={service.history} page={historyPage} hasMore={service.history_pagination?.has_more} onPage={page => change({ history_page: String(page) })} />
  </>;
}
function ServiceForm({ root, initial, write }: { root: string; initial?: DiningService; write: RecordedWrite }) {
  const [name, setName] = useState(initial?.name ?? ''), [coordinator, setCoordinator] = useState<DiningRef | null>(initial?.coordinator ?? null), [place, setPlace] = useState<DiningRef | null>(initial?.place ?? null);
  const [reference, setReference] = useState(initial?.menu_mode === 'reference' || initial?.operations_mode === 'reference'), [sourceLabel, setSourceLabel] = useState(initial?.source?.label ?? ''), [sourceUrl, setSourceUrl] = useState(initial?.source?.url ?? ''), [reason, setReason] = useState('');
  const [picking, setPicking] = useState<'people' | 'spaces' | null>(null), [active, setActive] = useState(initial?.active ?? true), [error, setError] = useState('');
  const options = useApi<DiningOptions>(`${root}/options?${initial ? `service_id=${encodeURIComponent(initial.id)}` : ''}`);
  const responsible = coordinator ?? options.data?.actor;
  const save = () => {
    setError(''); if (!responsible || name.trim().length < 2 || reference && !sourceLabel.trim() || initial && reason.trim().length < 3) return;
    if (reference && sourceUrl) { try { const url = new URL(sourceUrl); if (url.protocol !== 'https:' || url.username || url.password) throw new Error(); } catch { setError('Use an HTTPS link without a username or password.'); return; } }
    void write.run({ sourceId: initial?.id, kind: 'service', path: `${root}/services`, body: { ...(initial ? { id: initial.id } : {}), expected_revision: initial?.revision ?? 0, name: name.trim(), coordinator_person_id: responsible.id, space_id: place?.id ?? null, menu_mode: initial?.menu_mode ?? (reference ? 'reference' : 'native'), operations_mode: initial?.operations_mode ?? (reference ? 'reference' : 'native'), source_label: reference ? sourceLabel.trim() : '', source_url: reference && sourceUrl ? sourceUrl.trim() : null, source_reference: initial?.source?.reference ?? '', source_observed_at: null, reason: reason.trim(), active } });
  };
  if (picking) return <DiningChoices root={root} kind={picking} context={initial ? { service_id: initial.id } : undefined}
    write={write} onClose={() => setPicking(null)} onSelected={choice => {
      if (picking === 'people') setCoordinator(choice);
      else setPlace(choice);
      setPicking(null);
    }} />;
  return <Section title={initial ? 'Edit service' : 'Start one service'}>
    <Field label="Service name" value={name} onChangeText={setName} editable={!write.locked} placeholder="e.g. Canteen or hostel mess" maxLength={100} />
    {!initial ? <LabeledSwitch label="Use an existing system as a reference" value={Boolean(reference)} onChange={setReference} disabled={write.locked} /> : null}
    <Button title={`Responsible · ${responsible?.label ?? 'Choose a person'}`} kind="secondary" disabled={write.locked} onPress={() => setPicking('people')} /><Button title={`Usual place · ${place?.label ?? 'Optional'}`} kind="secondary" disabled={write.locked} onPress={() => setPicking('spaces')} />
    {reference ? <><Field label="Existing system name" value={sourceLabel} onChangeText={setSourceLabel} placeholder="e.g. Dining portal" editable={!write.locked} maxLength={160} /><Field label="HTTPS link · optional" value={sourceUrl} onChangeText={setSourceUrl} placeholder="https://example.com/menu" editable={!write.locked} keyboardType="url" maxLength={1500} /><DomainText>This is a reference, with no API connection or live sync.</DomainText></> : null}
    {initial ? <><LabeledSwitch label="Available for new dates" value={active} onChange={setActive} disabled={write.locked} /><Field label="Reason" value={reason} onChangeText={setReason} editable={!write.locked} multiline maxLength={1000} /></> : null}
    {options.error ? <Notice tone="danger" message="Current choices could not load. Refresh before saving." /> : null}{error ? <Notice tone="danger" message={error} /> : null}
    <Button title="Save service" busy={write.busy} disabled={write.locked || options.isPending || Boolean(options.error) || !responsible || name.trim().length < 2 || reference && !sourceLabel.trim() || Boolean(initial && reason.trim().length < 3)} onPress={save} />
  </Section>;
}
function SessionForm({ root, service, write, accepted }: { root: string; service: DiningService; write: RecordedWrite; accepted: RecordedCommand | null }) {
  const time = useDiningTime(`${root}/services/${service.id}/menu`);
  const [label, setLabel] = useState(''), [menu, setMenu] = useState('');
  const [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [startFold, setStartFold] = useState(''), [endFold, setEndFold] = useState('');
  const [operator, setOperator] = useState(service.coordinator), [place, setPlace] = useState(service.place);
  const [picking, setPicking] = useState<'people' | 'spaces' | null>(null);
  const [weekly, setWeekly] = useState<false | 'weekly' | 'daily'>(false);
  const editedTimes = useRef(false), seededTimezone = useRef('');
  const timezone = place && service.supports_venue_timezone ? place.timezone ?? '' : time.timezone;
  useEffect(() => {
    if (!time.now || !timezone || seededTimezone.current === timezone) return;
    seededTimezone.current = timezone;
    if (!editedTimes.current) {
      setStart(diningInput(time.now, timezone));
      setEnd(diningInput(new Date(Date.parse(time.now) + 3600000), timezone));
    }
    setStartFold('');
    setEndFold('');
  }, [time.now, timezone]);
  useScreenExitGuard({
    blocked: write.busy,
    dirty: !weekly && !picking && (editedTimes.current || !!label || !!menu || operator.id !== service.coordinator.id || place?.id !== service.place?.id),
    onLeave: () => { setLabel(''); setMenu(''); editedTimes.current = false; },
  });
  let startsAt = '', endsAt = '';
  try { startsAt = diningInstant(start, timezone, startFold); endsAt = diningInstant(end, timezone, endFold); } catch {}
  const duration = Date.parse(endsAt) - Date.parse(startsAt);
  const valid = label.trim().length >= 2 && duration > 0 && duration <= 86400000;
  if (weekly) return <DiningWeeklyEditor {...{ root, service, write, accepted, timezone }} preset={weekly}
    draft={{ label, start, end, menu, operator, place }} onClose={() => setWeekly(false)}
    onOnce={draft => {
      editedTimes.current = true;
      setLabel(draft.label); setStart(draft.start); setEnd(draft.end); setMenu(draft.menu);
      setOperator(draft.operator); setPlace(draft.place); setWeekly(false);
    }} />;
  return <Section title={service.name}>
    <ChoiceMenu showLabel label="Repeat" value="once"
      options={[{ value: 'once', label: 'Once' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]}
      disabled={write.locked || !start || !end || !timezone || !service.allowed_actions.includes('create_plan')}
      onChange={value => { if (value === 'weekly' || value === 'daily') setWeekly(value); }} />
    <Field label="Date label" placeholder="e.g. Foundation Day" value={label} onChangeText={setLabel} maxLength={100} editable={!write.locked} />
    <ControlButton title={`Serving place · ${place?.label ?? 'Optional'}`} disabled={write.locked} onPress={() => setPicking('spaces')} />
    {place ? <ControlButton title="No serving place" disabled={write.locked} onPress={() => setPlace(null)} /> : null}
    {picking ? <DiningChoices root={root} kind={picking} context={{ service_id: service.id }} write={write}
      onClose={() => setPicking(null)} onSelected={value => {
        if (picking === 'people') setOperator(value); else setPlace(value);
        setPicking(null);
      }} /> : null}
    <ZonedTimeField label="Serving starts" value={start}
      onChange={value => { editedTimes.current = true; setStart(value); setStartFold(''); }}
      timezone={timezone} fold={startFold} onFold={setStartFold} disabled={write.locked} />
    <ZonedTimeField label="Serving ends" value={end}
      onChange={value => { editedTimes.current = true; setEnd(value); setEndFold(''); }}
      timezone={timezone} fold={endFold} onFold={setEndFold} disabled={write.locked} />
    <ControlButton title={`Responsible operator · ${operator.label}`} disabled={write.locked} onPress={() => setPicking('people')} />
    {service.menu_mode === 'native' ? <DiningMenuInput value={menu} onChange={setMenu} disabled={write.locked} />
      : <DomainText>Menus stay in the existing system. This date records serving availability only.</DomainText>}
    <Notice message="This saves a draft for review. Publication does not open serving or reserve a venue." />
    {time.error || (!timezone && place) ? <Notice tone="warning" message={time.error || 'Select a current serving place to confirm its time zone.'} /> : null}
    <ControlButton title="Save draft" kind="primary" busy={write.busy}
      disabled={write.locked || !valid || !service.allowed_actions.includes('create_session')}
      onPress={() => void write.run({
        kind: 'session', path: `${root}/sessions`, body: {
          expected_revision: 0, service_id: service.id, service_expected_revision: service.revision,
          label: label.trim(), operator_person_id: operator.id, space_id: place?.id ?? null,
          starts_at: startsAt, ends_at: endsAt, menu_text: service.menu_mode === 'native' ? menu.trim() : '',
          ...(service.supports_venue_timezone ? { expected_venue_timezone: timezone } : {}),
        },
      })} />
  </Section>;
}
function SessionView({ root, session, write, accepted, readError, onRetry, historyPage, change }: { root: string; session: DiningSession; write: RecordedWrite; accepted: RecordedCommand | null; readError?: string; onRetry?(): void; historyPage: number; change(values: Record<string, string | undefined>): void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const { timezone } = useDiningTimezone();
  const displayZone = session.timezone || timezone || 'UTC';
  const clock = useOperationClock(`${root}/sessions/${session.id}`), capture = useOperationContext(`${root}/sessions/${session.id}:${readError ?? ''}`);
  const [basis, setBasis] = useState(session), [action, setAction] = useState<DiningAction | 'report_issue' | null>(null), [note, setNote] = useState(''), [confirmed, setConfirmed] = useState(false), [count, setCount] = useState(String(session.count_total ?? 0)), [observed, setObserved] = useState('');
  const [menu, setMenu] = useState(session.menu_text), [start, setStart] = useState(session.starts_at), [end, setEnd] = useState(session.ends_at), [person, setPerson] = useState<DiningRef>(session.coordinator), [picking, setPicking] = useState(false), [title, setTitle] = useState(''), [preparing, setPreparing] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), acceptedKey = useRef(accepted?.key), observedSeed = useRef('');
  useEffect(() => { if (clock.now && !observedSeed.current) { setObserved(clock.now); observedSeed.current = clock.now; } }, [clock.now, observed]);
  useEffect(() => { if (accepted?.key && acceptedKey.current !== accepted.key && accepted.kind === 'session' && accepted.sourceId === session.id && !write.busy && !write.pending) { acceptedKey.current = accepted.key; setAction(null); setConfirmed(false); setNote(''); setTitle(''); } }, [accepted?.key, write.busy, write.pending]);
  const stale = !!action && basis.revision !== session.revision, counting = action === 'count' || action === 'correct_count', editing = action === 'save' || action === 'publish_changes', needsClock = counting || action === 'open';
  const outsideHours = action === 'open' && !!clock.now && (Date.parse(clock.now) < Date.parse(basis.starts_at) || Date.parse(clock.now) >= Date.parse(basis.ends_at));
  const needsReason = outsideHours || ['correct_count', 'pause', 'end', 'cancel', 'publish_changes'].includes(action ?? ''), locked = write.locked || preparing || !!readError;
  const dirty = !!action && (note.trim() || title.trim() || confirmed || counting && (count !== String(basis.count_total ?? 0) || observed !== observedSeed.current) || editing && (menu !== basis.menu_text || start !== basis.starts_at || end !== basis.ends_at));
  useScreenExitGuard({ blocked: write.busy || preparing, dirty: !!dirty && !write.pending, title: 'Leave this dining action?', message: 'Your unsaved note, count or menu changes will be discarded.' });
  const valid = action && action !== 'reassign' && !stale && session.allowed_actions.includes(action) && confirmed && (!needsReason || note.trim().length >= 3) && (!needsClock || !!clock.now && (!counting || !!observed)) && (!counting || /^\d+$/.test(count) && Number(count) <= 10000000 && (action === 'correct_count' || Number(count) >= (basis.count_total ?? 0))) && (!editing || Date.parse(end) > Date.parse(start) && Date.parse(end) - Date.parse(start) <= 86400000) && (action !== 'report_issue' || title.trim().length >= 2);
  const begin = (next: DiningAction | 'report_issue') => { if (locked) return; setBasis(session); setAction(next); setConfirmed(false); setNote(''); setTitle(''); setCount(String(session.count_total ?? 0)); setMenu(session.menu_text); setStart(session.starts_at); setEnd(session.ends_at); if (clock.now) { setObserved(clock.now); observedSeed.current = clock.now; } setPerson(next === 'reassign' ? session.operator : session.coordinator); setError(''); };
  const close = () => dirty ? Alert.alert('Discard this unsaved dining action?', 'The saved menu and observations remain unchanged.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard action', style: 'destructive', onPress: () => setAction(null) }]) : setAction(null);
  const send = async () => {
    if (!action || !valid || locked || pending.current) return; pending.current = true; setPreparing(true); setError('');
    try {
      const assertCurrent = capture(), now = needsClock ? await clock.read() : '', current = await apiFetch<DiningSessionDetail>(`${root}/sessions/${session.id}`); assertCurrent(); reviewedDiningSource(basis, current, action);
      const report = action === 'report_issue', body: Record<string, unknown> = { expected_revision: basis.revision, ...(report ? { title: title.trim(), note: note.trim(), handler_person_id: person.id } : { action, note: note.trim() }) };
      if (counting) Object.assign(body, diningObservedCount(basis, count, observed, now, action === 'correct_count'));
      if (action === 'open') diningOpeningOutsideHours(basis.starts_at, basis.ends_at, now, note);
      if (editing) Object.assign(body, { menu_text: menu.trim(), starts_at: start, ends_at: end, space_id: basis.place?.id ?? null });
      await write.run({ kind: report ? 'issue' : 'session', sourceId: report ? undefined : basis.id, path: `${root}/sessions/${basis.id}/${report ? 'issues' : 'actions'}`, body });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The current dining action could not be verified.'); } finally { pending.current = false; setPreparing(false); }
  };
  const nextActions = (['publish', 'save', 'publish_changes', 'open', 'pause', 'resume', 'end', 'cancel', 'count', 'correct_count', 'reassign'] as DiningAction[]).filter(value => session.allowed_actions.includes(value));
  const primaryAction = (['publish', 'publish_changes', 'open', 'resume', 'count', 'save'] as const).find(value => nextActions.includes(value));
  const secondaryActions = nextActions.filter(value => value !== primaryAction);
  const menuSection = <Section title={session.state === 'draft' ? 'Menu · draft' : 'Menu'}>
    <DomainText>{session.menu_mode === 'reference' ? 'Menu stays in the existing system.' : session.menu_text || 'No menu entered yet.'}</DomainText>
  </Section>;
  const canReportIssue = session.allowed_actions.includes('report_issue') && !action;
  const issuesPage = session.issues_pagination?.page ?? 1;
  const moreIssues = Boolean(session.issues_pagination?.has_more);
  return <>{readError ? <Empty title="Current dining access could not refresh" message={`${readError} Your unsaved entries are kept.`} onRetry={onRetry} /> : null}<View style={readError ? { display: 'none' } : { gap: 16 }}>
    <Row title={`${session.label} · ${session.service.label}`} detail={`${domainDate(session.starts_at, displayZone, locale)} – ${domainDate(session.ends_at, displayZone, locale)}\n${diningTimezoneLabel(displayZone)}\n${session.place?.label ?? 'Place not set'}\nOperator · ${session.operator.label}`} status={state(session.state)} icon="dining" />
    {session.route_unavailable ? <Notice tone="warning" message="Responsibility needs review. No substitute operator is assumed." /> : null}
    {!nextActions.length ? menuSection : null}
    <DiningParticipation root={root} kind="session" id={session.id} disabled={locked}/>
    {session.operations_mode === 'native' ? <Section title="Recorded serving total"><Row title={session.count_receipt_id ? String(session.count_total) : 'Not recorded'} detail="Cumulative meals handed over. This does not identify diners or create charges." /></Section> : null}
    {!action ? nextActions.length ? <Section title="Serving actions">
      {primaryAction ? <Button title={labels[primaryAction]!} disabled={locked} onPress={() => begin(primaryAction)} /> : null}
      {secondaryActions.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {secondaryActions.map(value => <ControlButton key={value} title={labels[value]!} disabled={locked} onPress={() => begin(value)} />)}
      </View> : null}
    </Section> : null : action === 'reassign' ? <DiningResponsibility root={root} source={session} kind="session" write={write} readError={readError} onClose={() => setAction(null)} /> : <Section title={action === 'report_issue' ? 'Report a shortage' : labels[action] ?? state(action)}>
      {stale ? <><Notice tone="warning" message="The saved record changed. Your entries are retained; review its current menu, count and responsibility before continuing." /><ControlButton title="Use current source and keep my entries" disabled={locked} onPress={() => { setBasis(session); setConfirmed(false); }} /></> : null}
      {action === 'report_issue' ? <Field label="What is short or unavailable?" value={title} onChangeText={value => { setTitle(value); setConfirmed(false); }} editable={!locked} maxLength={160} /> : null}
      {editing ? <>
        {basis.timezone ? <>
          <RecordedZonedTimeField label="Serving starts" initial={basis.starts_at} timezone={basis.timezone}
            onChange={value => { setStart(value); setConfirmed(false); }} disabled={locked} />
          <RecordedZonedTimeField label="Serving ends" initial={basis.ends_at} timezone={basis.timezone}
            onChange={value => { setEnd(value); setConfirmed(false); }} disabled={locked} />
        </> : <>
          <OperationsTimeField now={clock.now} label="Serving starts" value={start}
            onChange={value => { setStart(value); setConfirmed(false); }} disabled={locked} />
          <OperationsTimeField now={clock.now} label="Serving ends" value={end}
            onChange={value => { setEnd(value); setConfirmed(false); }} disabled={locked} />
        </>}
        {basis.menu_mode === 'native' ? <DiningMenuInput value={menu} onChange={value => { setMenu(value); setConfirmed(false); }} disabled={locked} /> : null}
      </> : null}
      {counting ? <><Field label="Cumulative meals served" value={count} onChangeText={value => { setCount(value); setConfirmed(false); }} editable={!locked} keyboardType="number-pad" /><OperationsTimeField now={clock.now} label="Observed at" value={observed} maximumDate={clock.now ? new Date(clock.now) : undefined} onChange={value => { setObserved(value); setConfirmed(false); }} disabled={locked || !clock.now} /><Notice message="Record the total for this date, rather than additional meals. A correction retains the earlier count receipt." /></> : null}
      {action === 'report_issue' ? <><Button title={`Shortage handler · ${person.label}`} kind="secondary" disabled={locked} onPress={() => setPicking(true)} />{picking ? <DiningChoices root={root} kind="people" context={{ session_id: session.id }} write={write} onClose={() => setPicking(false)} onSelected={next => { setPerson(next); setConfirmed(false); setPicking(false); }} /> : null}</> : null}
      {outsideHours ? <Notice tone="warning" message="This is outside published serving hours. Explain why serving is opening now." /> : null}
      {needsClock && (!clock.now || clock.error) ? <><Notice tone="warning" message={clock.error || 'Confirm the selected campus clock before this action.'} /><ControlButton title="Refresh campus clock" disabled={locked} onPress={() => { void clock.read().catch(cause => setError(String(cause))); }} /></> : null}
      <Field label={needsReason ? 'Reason' : 'Note · optional'} value={note} onChangeText={value => { setNote(value); setConfirmed(false); }} editable={!locked} multiline maxLength={2000} />
      <LabeledSwitch label={counting ? 'I reviewed this cumulative total and observation time.' : 'I reviewed this menu, timing and responsibility.'} value={confirmed} onChange={setConfirmed} disabled={locked || stale} />
      {error ? <Notice tone="warning" message={error} /> : null}
      <Button title={action === 'report_issue' ? 'Send shortage report' : labels[action] ?? 'Save'} busy={write.busy || preparing} disabled={locked || !valid} onPress={() => void send()} /><ControlButton title="Cancel action" disabled={write.busy || preparing} onPress={close} />
    </Section>}
    {nextActions.length ? menuSection : null}
    {session.issues?.length || canReportIssue || moreIssues || issuesPage > 1 ? <Section title="Shortages & problems">
      {session.issues?.length ? <ListGroup inset>{session.issues.map((issue, index) => <Row key={issue.id} variant="plain" separator={index > 0}
        title={issue.title} detail={issue.handler.label} status={state(issue.state)} onPress={() => change({ issue_id: issue.id })} />)}</ListGroup> : null}
      {canReportIssue ? <ControlButton title="Report shortage" disabled={locked} onPress={() => begin('report_issue')} /> : null}
      <DomainPages page={issuesPage} hasMore={moreIssues} onChange={page => change({ issues_page: String(page) })} />
    </Section> : null}
    <DiningHistoryView entries={session.history} page={historyPage} hasMore={session.history_pagination?.has_more} onPage={page => change({ history_page: String(page) })} />
  </View></>;
}
function IssueView({ root, issue, write, accepted, readError, onRetry, historyPage, change }: { root: string; issue: DiningIssue; write: RecordedWrite; accepted: RecordedCommand | null; readError?: string; onRetry?(): void; historyPage: number; change(values: Record<string, string | undefined>): void }) {
  const [basis, setBasis] = useState(issue), [action, setAction] = useState<'accept' | 'resolve' | 'reopen' | 'reassign' | null>(null), [note, setNote] = useState(''), [confirmed, setConfirmed] = useState(false), [preparing, setPreparing] = useState(false), [error, setError] = useState('');
  const acceptedKey = useRef(accepted?.key), pending = useRef(false), capture = useOperationContext(`${root}/issues/${issue.id}:${readError ?? ''}`), locked = write.locked || preparing || !!readError, stale = !!action && basis.revision !== issue.revision;
  useEffect(() => { if (accepted?.key && acceptedKey.current !== accepted.key && accepted.kind === 'issue' && accepted.sourceId === issue.id && !write.busy && !write.pending) { acceptedKey.current = accepted.key; setAction(null); setConfirmed(false); setNote(''); } }, [accepted?.key, write.busy, write.pending]);
  useScreenExitGuard({ blocked: preparing || write.busy, dirty: !write.pending && !!(note.trim() || confirmed), title: 'Leave shortage action?', message: 'The unsaved note and decision will be discarded.' });
  const valid = action && action !== 'reassign' && confirmed && !stale && issue.allowed_actions.includes(action) && (action === 'accept' || note.trim().length >= 3);
  const send = async () => { if (!valid || locked || pending.current) return; pending.current = true; setPreparing(true); setError(''); try { const assertCurrent = capture(), fresh = await apiFetch<DiningIssueDetail>(`${root}/issues/${issue.id}`); assertCurrent(); reviewedDiningSource(basis, fresh, action!); await write.run({ sourceId: basis.id, kind: 'issue', path: `${root}/issues/${basis.id}/actions`, body: { expected_revision: basis.revision, action, note: note.trim() } }); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The current shortage could not be verified.'); } finally { pending.current = false; setPreparing(false); } };
  return <>{readError ? <Empty title="Current shortage access could not refresh" message={`${readError} Your unsaved note is kept.`} onRetry={onRetry} /> : null}<View style={readError ? { display: 'none' } : undefined}>
    <Row title={issue.title} detail={`${issue.detail ?? issue.note ?? ''}\nHandler · ${issue.handler.label}\nReported by ${issue.reporter.label}`} status={state(issue.state)} icon="dining" />
    {issue.route_unavailable ? <Notice tone="warning" message="Responsibility needs review. No new handler is assumed." /> : null}
    {!action ? (['accept', 'resolve', 'reopen', 'reassign'] as const).filter(value => issue.allowed_actions.includes(value)).map(value => <Button key={value} title={value === 'reassign' ? 'Change handler' : labels[value]!} kind={value === 'accept' ? 'primary' : 'secondary'} disabled={locked} onPress={() => { setBasis(issue); setAction(value); setConfirmed(false); setNote(''); }} />) : action === 'reassign' ? <DiningResponsibility root={root} source={issue} kind="issue" write={write} readError={readError} onClose={() => setAction(null)} /> : <Section title={labels[action]!}>
      {stale ? <><Notice tone="warning" message="This report changed. Your note is kept; review the current report before continuing." /><ControlButton title="Use current report and keep my note" disabled={locked} onPress={() => { setBasis(issue); setConfirmed(false); }} /></> : null}
      <Field label={action === 'accept' ? 'Note · optional' : 'What changed?'} value={note} onChangeText={value => { setNote(value); setConfirmed(false); }} editable={!locked} multiline maxLength={2000} />
      <LabeledSwitch label="I reviewed this shortage and the next step." value={confirmed} onChange={setConfirmed} disabled={locked || stale} />
      {error ? <Notice tone="warning" message={error} /> : null}<Button title={labels[action]!} busy={write.busy || preparing} disabled={locked || !valid} onPress={() => void send()} /><ControlButton title="Cancel action" disabled={write.busy || preparing} onPress={() => note.trim() || confirmed ? Alert.alert('Discard this unsaved shortage action?', 'The saved report remains unchanged.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard action', style: 'destructive', onPress: () => setAction(null) }]) : setAction(null)} />
    </Section>}
    <DiningHistoryView entries={issue.history} page={historyPage} hasMore={issue.history_pagination?.has_more} onPage={page => change({ history_page: String(page) })} />
  </View></>;
}
