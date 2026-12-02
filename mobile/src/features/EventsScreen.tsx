import { iconForDestination } from '../ui/icon-semantics';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { useLayoutEffect, useMemo, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { Alert } from '../ui/Alert';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { workspaceUiFeatureForRoute } from '../../../packages/contracts/src/workspace-ui-navigation';
import { useSession } from '../auth/SessionProvider';
import { captureApiContext } from '../lib/api';
import { assertNativeEvent, eventDetailRead, eventUuid, resolveNativeEventRoute, type NativeEvent, type NativeEventRoute } from '../lib/event-policy';
import { useApi } from '../lib/query';
import { useEventWriter } from '../lib/use-event-command';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure, Facts, InfoDisclosure } from '../ui/DomainControls';
import { DomainText } from './ResourcesScreen';
import { useTheme } from '../ui/theme';
import { EventCancellation, EventEditor } from './EventEditor';
import { EventFinancePanel } from './EventFinance';
import { EventDateField, EventPending, eventLabel as nice, eventMoney as money } from './EventFields';
import { EventRegister } from './EventRegister';
import { useEventAdminCommand, EventAdminStatus } from './EventAdminCommand';
import { EventConsentAuthorities, EventDraftDiscard, EventRulesScreen } from './EventAdministration';
import { EventAttention } from './EventAttention';
import { eventBrowseInstant, useEventDetailBrowse, useEventListBrowse } from './EventBrowseControls';

type Props = { href: string; onNavigate(href: string): void };
type OwnerProps = Props & { schoolId: string; route: NativeEventRoute; workspaceFeature?: string };
const qOf = (href: string) => new URLSearchParams(href.split('?')[1] ?? '');
function hrefWith(href: string, values: Record<string, string>) { const q = qOf(href); for (const [key, value] of Object.entries(values)) { if (value) q.set(key, value); else q.delete(key); } return `${href.split('?')[0]}${q.size ? `?${q}` : ''}`; }
export function nativeEventWindow(status: string, startsAt: string, now: string | number) { const starts = Date.parse(startsAt), current = typeof now === 'number' ? now : Date.parse(now); return status === 'published' && Number.isFinite(starts) && Number.isFinite(current) && current < starts; }

export function EventsScreen(props: Props) {
  const { schoolId, scopeKey, user, environment } = useSession(), query = useApi<unknown>(schoolId ? '/api/v1/workspace' : null);
  const manifest = useMemo(() => { try { if (!query.data || !schoolId || !user) return null; const value = normalizeWorkspaceManifest(query.data); assertWorkspaceManifestContext(value, { actorUserId: user.id, institutionId: schoolId, environment }); return value; } catch { return null; } }, [query.data, schoolId, user?.id, environment]);
  if (!schoolId) return <Page title="Events & activities"><Empty title="Choose a campus" /></Page>;
  if (environment.unavailable) return <Page title="Events & activities"><Empty title="This Simulation is unavailable" message="Return to Live or recover the selected Simulation before continuing." /></Page>;
  if (query.isPending) return <Page title="Events & activities"><Loading /></Page>;
  if (query.isError || !manifest) return <Page title="Events & activities"><Empty title="Event access could not be confirmed" message={query.error?.message} onRetry={() => { void query.refetch(); }} /></Page>;
  const surfaces = manifest.areas.find(area => area.key === 'events')?.surfaces ?? [];
  if (props.href.split('?')[0] === '/areas/events') return <Page title="Events & activities"><Section title="Available to you">{surfaces.length ? surfaces.map(surface => <Row key={surface.key} title={surface.label} detail={surface.description} icon={iconForDestination(surface.href)} iconDestination={surface.href} onPress={() => props.onNavigate(surface.href)} />) : <Empty title="No event workspace is currently available" />}</Section></Page>;
  const route = resolveNativeEventRoute(props.href, surfaces);
  if (!route) return <Page title="Events & activities"><Empty title="This exact event context is unavailable" message="The selected relationship or responsibility is no longer confirmed. Choose its current Events workspace." /><ScreenBack title="Back to events" fallbackHref={'/areas/events'} /></Page>;
  if (route.kind === 'manage' && !route.eventId && qOf(props.href).get('view') === 'settings') return <EventRulesScreen key={`${scopeKey}:rules`} schoolId={schoolId} href={props.href} onNavigate={props.onNavigate} />;
  const key = `${scopeKey}:${props.href}`;
  const workspaceFeature = environment.mode === 'live' && !query.isFetching
    ? workspaceUiFeatureForRoute(manifest.ui_features, 'event-browse', props.href)?.feature_id : undefined;
  if (route.editor) return <EventEditor key={key} {...props} schoolId={schoolId} route={route} />;
  if (route.sessionId && route.eventId) return <EventRegister key={key} {...props} schoolId={schoolId} eventId={route.eventId} sessionId={route.sessionId} />;
  const owner: OwnerProps = { ...props, schoolId, route, ...(workspaceFeature ? { workspaceFeature } : {}) };
  return route.eventId ? <EventDetail key={key} {...owner} /> : <EventList key={key} {...owner} />;
}
function EventList({ href, onNavigate, schoolId, route, workspaceFeature }: OwnerProps) {
  const { environment } = useSession(), q = qOf(href);
  const appliedFrom = q.get('from'), appliedUntil = q.get('to'), cursor = q.get('cursor'), status = q.get('status') ?? 'all';
  const [from, setFrom] = useState(appliedFrom), [until, setUntil] = useState(appliedUntil), [filterError, setFilterError] = useState('');
  const [expanded, setExpanded] = useState(!!appliedFrom || !!appliedUntil);
  const [manualEdit, setManualEdit] = useState(false), [fromEditing, setFromEditing] = useState(false), [untilEditing, setUntilEditing] = useState(false);
  const [manualDateRoute, setManualDateRoute] = useState<string | null>(null);
  const values = new URLSearchParams({ school_id: schoolId, limit: '10', ...(route.studentId ? { student_id: route.studentId } : {}), ...Object.fromEntries(['cursor', 'status', 'from', 'to'].flatMap(key => q.get(key) ? [[key, q.get(key)!]] : [])) }), path = `/api/v1/campus-events?${values}`;
  const query = useApi<{ items: NativeEvent[]; next_cursor: string | null }>(path);
  const originalWriter = useEventWriter(schoolId, href, path), admin = useEventAdminCommand(schoolId, href);
  const writer = { ...originalWriter, locked: originalWriter.locked || admin.locked, busy: originalWriter.busy || admin.busy };
  const now = environment.mode === 'simulation' ? environment.virtual_clock?.now : Date.now();
  const items = query.data?.items;
  const validItems = Array.isArray(items) && items.every(event => {
    try {
      assertNativeEvent(event, schoolId);
      return !route.studentId || event.viewer_participants.length === 1 && event.viewer_participants[0]?.student_id === route.studentId;
    } catch { return false; }
  });
  const nextCursor = query.data?.next_cursor ?? null;
  const verifiedPaging = validItems && items.length <= 10 && new Set(items.map(item => item.id)).size === items.length &&
    (!nextCursor || nextCursor === items.at(-1)?.id && eventUuid(nextCursor));
  const hasDraft = from !== appliedFrom || until !== appliedUntil;
  const editingDates = fromEditing || untilEditing;
  const applied = !!appliedFrom || !!appliedUntil || !!cursor;
  const editable = now !== undefined && !writer.busy && !editingDates && !(hasDraft && manualEdit);
  useScreenExitGuard({ dirty: hasDraft && manualEdit, blocked: writer.busy, title: 'Leave event date filters?',
    message: 'Apply the selected dates before leaving to keep those filters.', draftSignature: JSON.stringify([from, until]) });
  useLayoutEffect(() => {
    if (!manualDateRoute) return;
    setManualDateRoute(null);
    onNavigate(manualDateRoute);
  }, [manualDateRoute, onNavigate]);
  const validDates = (!from || Number.isFinite(Date.parse(from))) && (!until || Number.isFinite(Date.parse(until))) &&
    (!from || !until || Date.parse(from) <= Date.parse(until));

  const toList = (changes: Record<string, string>) => hrefWith(href, changes);
  const toEvent = (id: string) => hrefWith(href, { event_id: id });
  function changeDate(field: 'from' | 'until', value: string, manual = false) {
    if (manual) setManualEdit(true);
    setFilterError('');
    if (field === 'from') setFrom(value);
    else setUntil(value);
  }
  function applyDates(navigate: (href: string) => boolean | void) {
    setFilterError('');
    if (!validDates) {
      setFilterError('Choose a valid date range with its end on or after its start.');
      return false;
    }
    return navigate(toList({ from: from ?? '', to: until ?? '', cursor: '' })) !== false;
  }
  function resetDateDraft() {
    setFrom(null);
    setUntil(null);
    setManualEdit(false);
    setFilterError('');
  }
  function clearDates(navigate: (href: string) => boolean | void) {
    if (applied) return navigate(toList({ from: '', to: '', cursor: '' })) !== false;
    resetDateDraft();
    return true;
  }
  function commitManualDates(href: string) {
    setManualEdit(false);
    setManualDateRoute(href);
  }
  const statusChoices = ['all', 'published', 'completed', 'cancelled', ...(!route.studentId ? ['draft'] : [])]
    .map(value => ({ value, label: value === 'all' ? 'All events' : nice(value) }));
  const selectStatus = (value: string, navigate: (href: string) => boolean | void) =>
    navigate(toList({ status: value === 'all' ? '' : value, cursor: '' })) !== false;
  function openEvent(id: string, navigate: (href: string) => boolean | void, managed: boolean) {
    if (managed) return navigate(toEvent(id)) !== false;
    const params = qOf(href);
    params.delete('cursor');
    return navigate(`${route.base}/${encodeURIComponent(id)}${params.size ? `?${params}` : ''}`) !== false;
  }
  const dates = {
    expanded, editable, hasDraft, valid: validDates && (!from || eventBrowseInstant(from)) && (!until || eventBrowseInstant(until)),
    applied, from, until, toggle: () => setExpanded(value => !value),
    edit: (field: 'from' | 'until', value: string) => changeDate(field, value), apply: applyDates, clear: clearDates, reset: resetDateDraft,
  };
  useEventListBrowse({
    feature: workspaceFeature, href, state: query.isPending || query.isFetching && !query.isError ? 'loading'
      : query.isError || !verifiedPaging ? 'blocked' : 'ready',
    enabled: editable, status, statusChoices, cursor, nextCursor, items: items ?? [], dates, toList, toEvent,
    selectStatus, openEvent: (id, navigate) => openEvent(id, navigate, true),
  });
  return <Page title="Events & activities" refreshing={query.isRefetching} onRefresh={() => { void query.refetch(); }}>
    <ScreenBack title="Back to event areas" fallbackHref={'/areas/events'} /><EventPending writer={writer} onNavigate={onNavigate} /><EventAdminStatus writer={admin} />{route.kind === 'manage' ? <ControlButton title="Event attendance rules" disabled={writer.busy} onPress={() => onNavigate(`${route.base}?view=settings`)} /> : null}
    <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}><ChoiceMenu label="Event status" value={status} options={statusChoices} onChange={value => selectStatus(value, onNavigate)} />{route.kind === 'manage' ? <ControlButton title="Plan a new event" kind="primary" disabled={writer.locked} onPress={() => onNavigate(`${route.base}/new`)} /> : null}</View>
    {now !== undefined ? <Disclosure title="Date range" expanded={expanded} onExpandedChange={setExpanded}><EventDateField label="From" value={from} now={now} onChange={value => changeDate('from', value, true)} onEditingChange={setFromEditing} /><EventDateField label="Until" value={until} now={now} onChange={value => changeDate('until', value, true)} onEditingChange={setUntilEditing} />{filterError ? <Notice tone="danger" message={filterError} /> : null}<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title="Apply date range" onPress={() => { applyDates(commitManualDates); }} /><ControlButton title="Clear date range" onPress={() => { clearDates(commitManualDates); }} /></View></Disclosure> : null}
    {query.isPending ? <Loading /> : query.isError || !validItems ? <Empty title="Events could not load" message={query.error?.message ?? 'The returned event list did not match this exact campus and relationship.'} onRetry={() => { void query.refetch(); }} /> : query.data?.items.length ? <Section title="Events"><ListGroup><View style={{ paddingHorizontal: 16 }}>{query.data.items.map((event, index) => <Row key={event.id} variant="plain" separator={index > 0} title={event.title} detail={`${new Date(event.starts_at).toLocaleString()}\n${event.venue}`} status={nice(event.status)} icon="events" onPress={() => { openEvent(event.id, onNavigate, false); }} />)}</View></ListGroup></Section> : <Empty title="No events in this view" />}
    {q.has('cursor') ? <ControlButton title="First events" onPress={() => onNavigate(hrefWith(href, { cursor: '' }))} /> : null}{query.data?.next_cursor ? <ControlButton title="More events" onPress={() => onNavigate(hrefWith(href, { cursor: query.data!.next_cursor! }))} /> : null}
  </Page>;
}
function EventDetail({ href, onNavigate, schoolId, route, workspaceFeature }: OwnerProps) {
  const { environment, memberships } = useSession(), { colors } = useTheme(), eventId = route.eventId!, studentId = route.studentId, q = qOf(href), read = eventDetailRead(schoolId, eventId, studentId), query = useApi<NativeEvent>(read);
  const originalWriter = useEventWriter(schoolId, href, read), admin = useEventAdminCommand(schoolId, href), writer = { ...originalWriter, locked: originalWriter.locked || admin.locked, busy: originalWriter.busy || admin.busy }, { complete } = useCampusNavigation(href), [note, setNote] = useState(''), [cancelOpen, setCancelOpen] = useState(false), [error, setError] = useState('');
  let event: NativeEvent | undefined, proofError = '';
  if (!query.isError && query.data) try { assertNativeEvent(query.data, schoolId, eventId); if (studentId && (query.data.viewer_participants.length !== 1 || query.data.viewer_participants[0]?.student_id !== studentId)) throw new Error('The returned event does not match this exact learner.'); event = query.data; } catch (cause) { proofError = cause instanceof Error ? cause.message : 'The event could not be confirmed.'; }
  const personal = !!studentId, responseOpen = event ? nativeEventWindow(event.status, event.starts_at, environment.mode === 'simulation' ? environment.virtual_clock?.now ?? '' : Date.now()) : false;
  async function action(path: string, body: Record<string, unknown>, eventRevision?: number) { setError(''); try { const context = captureApiContext(); await writer.run({ endpoint: path, body, serverKey: 'idempotency_key', ...(eventRevision !== undefined ? { source: { kind: 'event', sourceId: eventId, revision: eventRevision } } : {}) }); context.assertCurrent(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The event action could not be confirmed.'); } }
  const listQuery = qOf(href); ['event_id', 'session_id', 'attention_notification_id', 'focus', 'event_revision', 'withdrawal_id', 'refund_id'].forEach(key => listQuery.delete(key));
  const backHref = `${route.base}${listQuery.size ? `?${listQuery}` : ''}`;
  useScreenExitGuard({ dirty: !!note.trim() && !writer.action, blocked: writer.busy, title: 'Leave event consent?', message: 'The unsaved consent note will be lost.', draftSignature: note });
  useEventDetailBrowse({
    feature: workspaceFeature, href, event, backHref,
    state: query.isPending || query.isFetching && !query.isError ? 'loading' : query.isError || !event ? 'blocked' : 'ready',
    canReturn: !writer.busy && !writer.action && !admin.pending && !note.trim() && !cancelOpen,
  });
  return <Page title={event?.title ?? 'Event'} subtitle={event ? nice(event.event_type) : undefined} refreshing={query.isRefetching} onRefresh={() => { void query.refetch(); }}>
    <ScreenBack title="Back to events" disabled={writer.busy} fallbackHref={backHref} /><EventPending writer={writer} onNavigate={onNavigate} /><EventAdminStatus writer={admin} onDiscarded={() => complete(route.base)} />{error ? <Notice tone="danger" message={error} /> : null}
    {query.isPending ? <Loading /> : query.isError || !event ? <Empty title="This event is unavailable" message={query.error?.message ?? proofError} onRetry={() => { void query.refetch(); }} /> : <>
      <EventAttention event={event} schoolId={schoolId} href={href} studentId={studentId} />
      <>{event.status === 'cancelled' ? <Notice message="Cancelled" tone="warning" /> : <DomainText>{nice(event.status)}</DomainText>}</><Facts items={[{ label: 'Starts', value: new Date(event.starts_at).toLocaleString() }, { label: 'Ends', value: new Date(event.ends_at).toLocaleString() }, { label: 'Place', value: event.venue }]} />{event.description ? <Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>{event.description}</Text> : null}{event.cancellation_reason ? <Notice message={event.cancellation_reason} tone="warning" /> : null}
      {event.payment_required ? <Notice message={`Participation fee ${money(event.payment_amount_paise ?? 0)}. Acceptance, consent and verified payment remain separate.`} /> : null}
      {event.viewer_participants.map(person => <Section key={person.student_id} title={person.student_name}>
        <Row title="Participation" detail={`${nice(person.participation_requirement)} · Response ${nice(person.rsvp_status)}`} />
        {event!.requires_rsvp && event!.permissions.can_rsvp && !(event!.payment_required && person.fee_invoice_id) ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(['accepted', 'declined'] as const).map(status => <Button key={status} title={status === 'accepted' ? 'Accept invitation' : 'Decline invitation'} kind={person.rsvp_status === status ? 'primary' : 'secondary'} disabled={writer.locked || person.rsvp_status === status} onPress={() => Alert.alert(status === 'accepted' ? 'Accept this event invitation?' : 'Decline this event invitation?', `${person.student_name} · ${event!.title}${event!.payment_required && status === 'accepted' ? `\nParticipation fee ${money(event!.payment_amount_paise ?? 0)}. This does not record payment.` : ''}`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm response', onPress: () => { void action(`/api/v1/campus-events/${encodeURIComponent(eventId)}/rsvp`, { student_id: person.student_id, status, expected_revision: person.rsvp_revision }); } }])} />)}</View> : null}
        {event!.payment_required && person.fee_invoice_id ? <Notice message="A fee obligation has already been posted. Review its current finance record below; use the paid-place withdrawal workflow when offered." /> : null}
        {event!.requires_guardian_consent ? <><Row title="Consent" detail={nice(person.consent_status)} status={nice(person.consent_readiness)} />{event!.permissions.can_consent ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(person.consent_status === 'granted' ? ['withdrawn'] : ['granted', 'denied']).map(status => <Button key={status} title={status === 'granted' ? 'Grant consent' : status === 'denied' ? 'Do not consent' : 'Withdraw consent'} kind={status === 'granted' ? 'primary' : 'secondary'} disabled={writer.locked} onPress={() => Alert.alert(`${nice(status)} consent?`, `Record your event-specific decision for ${person.student_name}.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Confirm decision', onPress: () => { void action(`/api/v1/campus-events/${encodeURIComponent(eventId)}/consent`, { student_id: person.student_id, status, note: note.trim(), expected_revision: person.consent_revision }); } }])} />)}</View> : <Notice message="A currently authorized guardian must record this event’s consent." />}</> : null}
        {event!.payment_required ? <Row title="Payment status" detail={nice(person.payment_status)} onPress={personal && person.fee_invoice_id ? () => onNavigate(`/areas/fees/account?${new URLSearchParams({ scope: q.get('scope')!, student_id: person.student_id, invoice: person.fee_invoice_id! })}`) : undefined} /> : null}
        {event!.checklist.length ? <Section title="Preparation checklist">{event!.checklist.map(item => <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}><Switch value={person.checklist_completed_item_ids.includes(item.id!)} disabled={writer.locked || !personal || !responseOpen} accessibilityLabel={`${item.label}${item.required ? ' · Required' : ''}`} onValueChange={completed => { void action(`/api/v1/campus-events/${encodeURIComponent(eventId)}/checklist/${encodeURIComponent(item.id!)}`, { student_id: person.student_id, completed }); }} /><Text style={{ flex: 1, fontSize: 16, color: colors.ink }}>{item.label}{item.required ? ' · Required' : ''}</Text></View>)}<Notice message="Preparation is your declaration. It does not establish a verified physical observation." /></Section> : null}
      </Section>)}
      {event.permissions.can_consent ? <Field label="Consent note (optional)" value={note} onChangeText={setNote} multiline maxLength={500} editable={!writer.locked} /> : null}
      <Section title="Sessions">{event.sessions.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{event.sessions.map((session, index) => <Row key={session.id} variant="plain" separator={index > 0} title={session.title} detail={`${new Date(session.starts_at).toLocaleString()} – ${new Date(session.ends_at).toLocaleString()}\n${session.venue}`} status={session.attendance_mode === 'none' ? 'Attendance not required' : `${session.counts.recorded} recorded · ${nice(session.state)}`} onPress={!personal && session.attendance_mode !== 'none' ? () => onNavigate(`${route.base}/${encodeURIComponent(eventId)}/sessions/${encodeURIComponent(session.id)}/attendance`) : undefined} />)}</View></ListGroup> : <Empty title="No sessions listed" />}</Section>
      {!personal && memberships.some(item => item.school_id === schoolId && item.role === 'admin') ? <EventConsentAuthorities event={event} writer={admin} disabled={originalWriter.locked} /> : null}
      {!personal ? <EventDraftDiscard event={event} writer={admin} disabled={originalWriter.locked} onDiscarded={() => complete(route.base)} /> : null}
      {!personal && event.staff.length ? <Section title="Event team"><ListGroup><View style={{ paddingHorizontal: 16 }}>{event.staff.map((person, index) => <Row key={`${person.user_id}:${person.role}`} variant="plain" separator={index > 0} title={person.name} detail={nice(person.role)} />)}</View></ListGroup></Section> : null}
      {!personal && event.permissions.can_edit ? <ControlButton title="Edit event and programme draft" disabled={writer.locked} onPress={() => onNavigate(`${route.base}/${encodeURIComponent(eventId)}/edit`)} /> : null}
      {!personal && event.permissions.can_cancel && !cancelOpen ? <Button title="Review event cancellation" kind="danger" disabled={writer.locked} onPress={() => setCancelOpen(true)} /> : null}
      {cancelOpen ? <EventCancellation event={event} writer={writer} onClose={() => setCancelOpen(false)} /> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{event.permissions.can_publish ? <Button title="Publish event" disabled={writer.locked} onPress={() => Alert.alert('Publish this event?', 'The saved audience, duties and event terms will become available. Publication can post the owning fee obligations; it does not record payment.', [{ text: 'Keep draft', style: 'cancel' }, { text: 'Publish', onPress: () => { void action(`/api/v1/campus-events/${encodeURIComponent(eventId)}/publish`, { expected_revision: event!.revision }, event!.revision); } }])} /> : null}{event.permissions.can_complete ? <Button title="Complete event" disabled={writer.locked} onPress={() => Alert.alert('Complete this event?', 'Current event registers and their history remain retained.', [{ text: 'Keep open', style: 'cancel' }, { text: 'Complete', onPress: () => { void action(`/api/v1/campus-events/${encodeURIComponent(eventId)}/complete`, { expected_revision: event!.revision }, event!.revision); } }])} /> : null}</View>
      {event.payment_required && event.permissions.can_view_finance_details ? <EventFinancePanel event={event} schoolId={schoolId} studentId={studentId} href={href} onNavigate={onNavigate} /> : null}
      <InfoDisclosure title="What these event records mean"><DomainText>Participation, consent, payment and observed attendance remain separate. Event attendance does not directly change academic attendance.</DomainText></InfoDisclosure>
    </>}
  </Page>;
}
