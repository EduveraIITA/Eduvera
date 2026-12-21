import { normalizeWorkspaceManifest, assertWorkspaceManifestContext } from '../../../packages/contracts/src/workspace-normalizer';
import { SetupCommandStatus,useSetupCommand } from './SetupCommand';
import * as Crypto from 'expo-crypto';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { ResidentialOutingReview } from './ResidentialOutings';
import { AccommodationAccessChoice } from './AccommodationAccessChoice';
import { countLabel, resourceTagLabel } from '../lib/workspace-labels';
import { useAccommodationOptions } from '../lib/use-accommodation-options';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { nativeRouteHref } from '../lib/route-state';
import { NativePeopleBulkCreate } from './PeopleScreen';
import { useQueryClient } from '@tanstack/react-query';
import type { AccessMode, AccommodationOptions, AccommodationPage, AccommodationRef, AccommodationRoom, ArrangementBasis, RoomPlace, RoomPlaceStatus, StayAction, StayDetail, StayRecord } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { apiFetch, captureApiContext } from '../lib/api';
import { useRecordedCommand, type RecordedCommand } from '../lib/recorded-command';
import { useOperationClock } from '../lib/use-operation-clock';
import { OperationsTimeField } from './OperationsTimeField';
import { RecordedZonedTimeField } from '../ui/ZonedTimeField';
import { useOperationContext } from '../lib/use-operation-context';
import { accommodationInitialInterval, accommodationObservedTime, accommodationPlannedInterval, reviewedAccommodationRoom, reviewedAccommodationStay } from '../lib/accommodation-stay-operations';
import { Alert } from '../ui/Alert';
import { accommodationSetupKind, accommodationSetupResult, type AccommodationSetupAccepted } from '../lib/accommodation-setup';
import { AccommodationTypes, AccommodationRoomEditor, AccommodationPlaceEditor } from './AccommodationSetup';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { LabeledSwitch, ChoiceMenu, ControlButton, Disclosure, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { CommandFeedback, DomainPages, DomainText, domainDate, domainHref, domainParams, type DomainScreenProps, type RecordedWrite } from './DomainScreenSupport';

const actionLabels: Record<StayAction, string> = { accept: 'Accept offer', decline: 'Decline offer', record_response: 'Record resident response', move_in: 'Record move-in', move_out: 'Record move-out', extend: 'Propose new end date', change_end: 'Change end date', accept_extension: 'Accept new date', decline_extension: 'Decline new date', cancel: 'Withdraw arrangement', correct_move: 'Correct move record', reassign: 'Change responsibility', close: 'Close stay' };
const stateLabel = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');
export function AccommodationScreen(props: DomainScreenProps) {
  const { schoolId, scopeKey } = useSession();
  return schoolId ? <AccommodationBody key={scopeKey} {...props} schoolId={schoolId} /> : <Page title="Accommodation"><Empty title="Choose a campus" /></Page>;
}
function AccommodationBody({ href, onNavigate, schoolId }: DomainScreenProps & { schoolId: string }) {
  const { scopeKey } = useSession(), client = useQueryClient(), params = domainParams(href);
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/facilities/accommodation`, stayId = params.get('stay_id'), roomId = params.get('room_id');
  const [setup,setSetup]=useState<'room'|'types'|null>(null),[setupSaved,setSetupSaved]=useState<AccommodationSetupAccepted|null>(null),[completedHref,setCompletedHref]=useState(''),[acceptedStay,setAcceptedStay]=useState<RecordedCommand|null>(null);
  const {complete}=useCampusNavigation(href);
  const offering = params.get('offer') === '1', historyPage = Math.max(1, Number(params.get('history_page')) || 1);
  const change = (values: Record<string, string | undefined>) => onNavigate(domainHref('/areas/accommodation', params, values));
  const write = useRecordedCommand({ captureOperation: useOperationContext(JSON.stringify([href, root])), scopeKey, root, domain: 'accommodation', onAccepted: async command => {
    const context = captureApiContext();
    if(accommodationSetupKind(command.kind)){const proof=await apiFetch(command.confirmationPath!);context.assertCurrent();if((proof as {state?:unknown}).state!=='accepted'||!accommodationSetupResult(command,(proof as {result?:unknown}).result))throw new Error('This exact room setup receipt is not confirmed.');const body=JSON.parse(command.body) as {room_id?:string},options=command.kind==='room_type'?await apiFetch<AccommodationOptions>(`${root}/options?room_type_id=${command.sourceId}`):null;context.assertCurrent();const room=command.kind==='room'||command.kind==='place'?await apiFetch<AccommodationRoom>(`${root}/rooms/${command.kind==='room'?command.sourceId:body.room_id}`):null;context.assertCurrent();const record=command.kind==='room_type'?options?.room_types.find(t=>t.id===command.sourceId):command.kind==='room'?room:room?.places.find(p=>p.id===command.sourceId);if(!record||record.id!==command.sourceId||record.revision<Number(JSON.parse(command.body).expected_revision)+1)throw new Error('The saved setup record could not be refreshed exactly.');await client.invalidateQueries({queryKey:['campus',scopeKey]});context.assertCurrent();setSetupSaved({command,record});return;}
    const body=JSON.parse(command.body) as {action?:string};
    if(body.action==='reassign'){const queue=await apiFetch<AccommodationPage>(`${root}/workspace?view=stays&state=active&search=&page=1`);context.assertCurrent();if(queue.view!=='stays'||!Array.isArray(queue.stays))throw new Error('Responsibility was saved; the current stay queue could not refresh.');client.removeQueries({queryKey:['campus',scopeKey],predicate:q=>typeof q.queryKey[2]==='string'&&q.queryKey[2].startsWith(`${root}/stays/${command.sourceId}`)});await client.invalidateQueries({queryKey:['campus',scopeKey],refetchType:'none'});context.assertCurrent();setAcceptedStay(command);setCompletedHref('/areas/accommodation?view=stays');return;}
    await client.invalidateQueries({ queryKey: ['campus', scopeKey] }); context.assertCurrent();setAcceptedStay(command); setCompletedHref(domainHref('/areas/accommodation',params,{stay_id:command.sourceId,room_id:undefined,offer:undefined,history_page:undefined}));
  } });
  const stay = useApi<StayDetail>(stayId && !offering ? `${root}/stays/${encodeURIComponent(stayId)}?history_page=${historyPage}` : null);
  const room = useApi<AccommodationRoom>(roomId && !stayId && !offering ? `${root}/rooms/${encodeURIComponent(roomId)}` : null);
  useScreenExitGuard({blocked:write.busy});
  useEffect(()=>{if(completedHref&&!write.busy&&!write.pending){setCompletedHref('');complete(completedHref);}},[completedHref,write.busy,write.pending,complete]);
  const title = offering ? 'Assign room'
    : stayId ? (!stay.error && stay.data?.id === stayId && !stay.data.recovery_only ? stay.data.resident.label : 'Stay')
    : roomId ? (!room.error && room.data?.id === roomId ? room.data.space.label : 'Room') : 'Accommodation';
  return <Page avoidDockOverlap={offering || !!setup} title={title}>
    <CommandFeedback write={write} />
    {stayId || roomId || offering ? <ScreenBack title="Back to accommodation" priority={10} preferFallback disabled={write.busy} fallbackHref={domainHref('/areas/accommodation', params, { stay_id: undefined, room_id: undefined, offer: undefined, history_page: undefined })} /> : null}
    {setup==='types'?<AccommodationTypes root={root} write={write} saved={setupSaved} onClose={()=>setSetup(null)}/>:setup==='room'?<AccommodationRoomEditor root={root} href={href} write={write} saved={setupSaved} onClose={()=>setSetup(null)} onSaved={id=>{setSetup(null);setCompletedHref(domainHref('/areas/accommodation',params,{room_id:id,stay_id:undefined,offer:undefined}));}}/>:offering ? <StayOffer root={root} href={href} saved={setupSaved} initialRoomId={roomId ?? undefined} repairId={params.get('repair_id') ?? undefined} write={write} />
      : stayId ? stay.isPending ? <Loading /> : !stay.data ? <Empty title="This stay could not be loaded" message={stay.error?.message} onRetry={() => { void stay.refetch(); }} /> : <StayView key={stayId} root={root} stay={stay.data} write={write} accepted={acceptedStay} readError={stay.error?.message} onRetry={() => void stay.refetch()} onNavigate={onNavigate} historyPage={historyPage} change={change} />
        : roomId ? room.isPending ? <Loading /> : room.error || !room.data ? <Empty title="This room could not be loaded" message={room.error?.message} onRetry={() => { void room.refetch(); }} /> : <RoomView root={root} href={href} room={room.data} change={change} write={write} saved={setupSaved} />
          : <AccommodationList school={schoolId} href={href} onNavigate={onNavigate} root={root} params={params} change={change} write={write} onSetup={setSetup} />}
  </Page>;
}
function stayStatus(stay: Pick<StayRecord, 'state' | 'actual_move_in_at' | 'actual_move_out_at' | 'overstayed'>) {
  if (stay.overstayed) return 'Expected end passed · no move-out recorded';
  if (stay.state === 'accepted' && stay.actual_move_out_at) return 'Moved out';
  if (stay.state === 'accepted' && stay.actual_move_in_at) return 'Occupied';
  return stateLabel(stay.state);
}

function accommodationDisplayTime(roomZone?: string | null, locale?: string | null) {
  if (roomZone) return {
    label: `Room time · ${roomZone}`,
    format: (value: string) => domainDate(value, roomZone, locale),
  };
  let deviceZone: string | undefined;
  try {
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (timeZone) {
      new Intl.DateTimeFormat('en-IN', { timeZone });
      deviceZone = timeZone;
    }
  } catch {
    // Some platforms do not expose a usable device time zone.
  }
  return {
    label: deviceZone ? `Device time · ${deviceZone}` : 'Time zone · UTC',
    format: (value: string) => domainDate(value, deviceZone ?? 'UTC', locale),
  };
}

const allocationLabels: Record<AccommodationRoom['allocation_mode'], string> = {
  whole_room: 'Whole room · exclusive',
  shared: 'Shared sleeping places',
};

function occupancyLabel(room: AccommodationRoom) {
  if (room.occupied_places === undefined) return undefined;
  if (room.allocation_mode === 'whole_room') return room.occupied_places ? 'Room occupied' : 'No move-in recorded';
  return `${room.occupied_places} of ${room.sleeping_capacity} sleeping places occupied`;
}

function AccommodationList({ school, href, root, params, change, write, onSetup, onNavigate }: {school:string;href:string;onNavigate(value:string):void;onSetup(value:'room'|'types'):void; root: string; params: URLSearchParams; change: (values: Record<string, string | undefined>) => void; write: RecordedWrite }) {
  const { locale } = useInstitutionCalendarPreferences(school);
  const focusedOuting = params.get('outing');
  const view = params.get('view') === 'rooms' ? 'rooms' : 'stays', state = ['closed', 'all'].includes(params.get('state') ?? '') ? params.get('state')! : 'active';
  const search = params.get('search') ?? '', page = Math.max(1, Number(params.get('page')) || 1), [draft, setDraft] = useState(search);
  const router = useRouter();
  useEffect(() => setDraft(search), [search]);
  // List filters update their own route parameters. Record and editor links still use campus navigation.
  const updateFilters = (filters: {view?: string; state?: string; search?: string; page?: string}) => {
    if (!write.busy) router.setParams(filters);
  };
  const query = useApi<AccommodationPage>(`${root}/workspace?${new URLSearchParams({ view, state, search, page: String(page) })}`);
  if (query.isPending) return <Loading />;
  if (query.error || !query.data) return <Empty title="Accommodation could not be loaded" message={query.error?.message} onRetry={() => { void query.refetch(); }} />;
  const data = query.data;
  if (focusedOuting) return data.can_manage ? <>
    <ScreenBack title="Back to accommodation" preferFallback fallbackHref="/areas/accommodation?view=stays" />
    <Section title="Residential outing"><ResidentialOutingReview school={school} href={href} onNavigate={onNavigate} /></Section>
  </> : <Empty title="This outing is unavailable" />;
  if (data.view === 'rooms' && !data.can_manage) return <Empty title="Room setup belongs to its responsible team" message="Your own arrangements remain available in Stays." />;
  return <>
    {data.view === 'stays' || data.can_offer ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 120 }}>{data.view === 'stays' ? <DomainText>{data.totals.active} active{data.totals.offered ? ` · ${data.totals.offered} awaiting response` : ''}</DomainText> : null}</View>
      {data.can_offer ? <ControlButton title="Assign room" kind="primary" disabled={write.locked} onPress={() => change({ offer: '1' })} /> : null}
    </View> : null}
    {data.can_manage ? <SegmentedControl label="Accommodation views" value={data.view} options={[{ value: 'stays', label: 'Stays' }, { value: 'rooms', label: 'Rooms' }]} onChange={value => updateFilters({ view: value, page: '1' })} /> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <View style={{ flexGrow: 1, flexBasis: 240, minWidth: 0 }}><SearchField label={view === 'rooms' ? 'Find room' : 'Find stay'} placeholder={view === 'rooms' ? 'Campus, hostel, room or code' : 'Name, campus, hostel, room'} value={draft} onChangeText={setDraft} onSubmit={() => updateFilters({ search: draft.trim(), page: '1' })} onClear={() => { setDraft(''); updateFilters({ search: '', page: '1' }); }} /></View>
      <ChoiceMenu showLabel label="Accommodation status" value={state} options={[{ value: 'active', label: view === 'rooms' ? 'Active' : 'Open' }, { value: 'closed', label: view === 'rooms' ? 'Inactive' : 'Closed' }, { value: 'all', label: 'All' }]} onChange={value => updateFilters({ state: value, page: '1' })} />
    </View>
    {data.view === 'rooms' ? data.rooms.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{data.rooms.map((room, index) => <Row key={room.id} variant="plain" separator={index > 0} title={room.location_label ?? room.space.label} detail={`${room.room_type.label} · ${countLabel(room.sleeping_capacity, 'sleeping place')}\n${allocationLabels[room.allocation_mode]}`} status={room.active ? occupancyLabel(room) ?? 'Active residential use' : 'Inactive'} icon="accommodation" onPress={() => change({ room_id: room.id })} />)}</View></ListGroup> : <Empty title={search ? 'No matching rooms' : state === 'closed' ? 'No inactive rooms' : state === 'active' ? 'No active rooms' : 'No rooms to show'}
        message={!search && state === 'all' ? 'Use Room setup to register a residential room and its sleeping capacity.' : undefined} />
      : data.stays.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{data.stays.map((stay, index) => {
          const time = accommodationDisplayTime(stay.room_timezone, locale);
          return <Row key={stay.id} variant="plain" separator={index > 0} title={stay.resident.label} detail={`${stay.room_location_label ?? stay.room.label}${stay.place ? ` · ${stay.place.label}` : ''}\n${time.format(stay.planned_starts_at)} – ${time.format(stay.planned_ends_at)}\n${time.label}`} status={stayStatus(stay)} icon="accommodation" onPress={() => change({ stay_id: stay.id })} />;
        })}</View></ListGroup> : <Empty title={search ? 'No matching stays' : 'No stays in this view'} message="Offers, resident responses and actual moves stay together." />}
    {data.can_manage && view === 'stays' ? <Disclosure title="Residential outings"><ResidentialOutingReview school={school} href={href} onNavigate={onNavigate} /></Disclosure> : null}
    {data.can_manage?<Disclosure title="Room setup"><ControlButton title="Add room" disabled={write.locked} onPress={()=>onSetup('room')}/><ControlButton title="Room types" disabled={write.locked} onPress={()=>onSetup('types')}/></Disclosure>:null}
    <DomainPages page={data.pagination.page} hasMore={data.pagination.page * data.pagination.page_size < data.pagination.total} onChange={page => updateFilters({ page: String(page) })} />
  </>;
}
const bedStatus: Record<RoomPlaceStatus, { label: string; tone: 'muted' | 'positive' | 'warning' | 'link' }> = {
  occupied: { label: 'Occupied', tone: 'link' },
  reserved: { label: 'Reserved', tone: 'warning' },
  offer_pending: { label: 'Offer pending', tone: 'warning' },
  vacant: { label: 'Vacant', tone: 'positive' },
  inactive: { label: 'Inactive', tone: 'muted' },
  access_unsettled: { label: 'Access item unsettled', tone: 'warning' },
};
function RoomView({ root, href, room, change, write, saved }: {href:string;saved:AccommodationSetupAccepted|null; root: string; room: AccommodationRoom; change: (values: Record<string, string | undefined>) => void; write: RecordedWrite }) {
  const options = useAccommodationOptions(`${root}/options?room_id=${encodeURIComponent(room.id)}`),[edit,setEdit]=useState(false),[place,setPlace]=useState<RoomPlace|'new'|null>(null);
  if(edit)return <AccommodationRoomEditor {...{root,href,write,saved}} initial={room} onClose={()=>setEdit(false)} onSaved={()=>setEdit(false)}/>;
  if(place)return <AccommodationPlaceEditor {...{root,write,saved,room}} initial={place==='new'?undefined:place} onClose={()=>setPlace(null)}/>;
  return <>
    <Facts items={[
      { label: 'Room use', value: room.active ? 'Active residential use' : 'Inactive' },
      ...(room.location_label ? [{ label: 'Location', value: room.location_label }] : []),
      { label: 'Type', value: room.room_type.label }, { label: 'Sleeping capacity', value: String(room.sleeping_capacity) },
      ...(occupancyLabel(room) ? [{ label: 'Occupancy', value: occupancyLabel(room)! }] : []),
      { label: 'Allocation', value: allocationLabels[room.allocation_mode] },
    ]} />
    <DomainText>{room.allocation_mode === 'whole_room' ? 'One stay reserves this room exclusively.' : 'Each stay uses one sleeping place; named beds are optional.'}</DomainText>
    {options.data?.can_offer && room.active ? <Button title="Assign this room" disabled={write.locked} onPress={() => change({ offer: '1' })} /> : null}
    {options.data?.can_manage?<ControlButton title="Edit room use" disabled={write.locked} onPress={()=>setEdit(true)}/>:null}
    {room.allocation_mode === 'shared' ? <Section title="Named places">
      {room.places.length ? <DomainText>Bed status reflects the current room records. Assignments still check availability for the selected dates.</DomainText> : <DomainText>No individual beds have been named for this room.</DomainText>}
      {room.occupied_without_named_place ? <DomainText>{countLabel(room.occupied_without_named_place, 'move-in')} without a named bed.</DomainText> : null}
      {room.places.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {room.places.map(value => {
          const status = value.status ? bedStatus[value.status] : undefined;
          return <View key={value.id} style={{ flexBasis: 140, flexGrow: 1 }}>
            <Row title={value.label} detail={value.holding?.label}
              status={status?.label ?? (value.active && room.active ? 'Status unavailable' : 'Inactive')}
              statusTone={status?.tone ?? 'muted'}
              onPress={options.data?.can_manage && !write.locked ? () => setPlace(value) : undefined} />
          </View>;
        })}
      </View> : null}
      {options.data?.can_manage && room.active ? <ControlButton title="Add named place" disabled={write.locked} onPress={() => setPlace('new')} /> : null}
    </Section> : null}
    {options.data?.can_manage?<RoomMaintenance room={room} disabled={write.locked}/>:null}
    <InfoDisclosure title="Furnishings and resources">{room.furnishings.length ? room.furnishings.map(item => <Row key={item.id} variant="plain" title={item.label} detail={resourceTagLabel(item.asset_tag) || undefined} status={item.state ? stateLabel(item.state) : undefined} icon="resources" />) : <DomainText>No furnishings are recorded in this view. Room capacity does not imply an inventory.</DomainText>}{room.furnishings_has_more ? <DomainText>More furnishings exist in the owning resource records.</DomainText> : null}</InfoDisclosure>
    <Notice message="A room assignment does not record occupancy or issue a key. Sleeping capacity stays separate from classroom seating capacity." />
  </>;
}
function RoomMaintenance({room,disabled}:{room:AccommodationRoom;disabled:boolean}){
  const school=useSession().schoolId!,writer=useSetupCommand(school,`room-block:${room.id}`),clock=useOperationClock(`room-block:${room.id}`),time=accommodationDisplayTime(room.timezone);
  const [starts,setStarts]=useState(''),[ends,setEnds]=useState(''),[reason,setReason]=useState(''),[error,setError]=useState('');
  const locked=disabled||writer.locked;
  useEffect(()=>{const interval=accommodationInitialInterval(clock.now);if(interval){setStarts(value=>value||interval.starts);setEnds(value=>value||interval.ends);}},[clock.now]);
  function block(){
    try{setError('');if(reason.trim().length<3)throw new Error('Enter the maintenance reason.');const interval=accommodationPlannedInterval(starts,ends);
      void writer.run({operation:'accommodationRoomBlock',resource:room.id,method:'POST',body:{action:'block',command_id:Crypto.randomUUID(),block_id:Crypto.randomUUID(),expected_revision:0,...interval,reason:reason.trim()}}).then(result=>{if(result)setReason('');});
    }catch(cause){setError(cause instanceof Error?cause.message:'Review the maintenance interval.');}
  }
  return <Disclosure title="Maintenance blocks"><SetupCommandStatus writer={writer}/>
    {room.maintenance_blocks?.length?room.maintenance_blocks.map(value=><Row key={value.id} title={value.reason} detail={`${time.format(value.starts_at)} – ${time.format(value.ends_at)}`}
      status={!value.active?'Cancelled':Date.parse(value.ends_at)<=Date.parse(clock.now)?'Ended':'Blocked'}>{value.active&&Date.parse(value.ends_at)>Date.parse(clock.now)?<ControlButton title="Remove block" disabled={locked} onPress={()=>Alert.alert('Remove this maintenance block?','The room becomes available for new compatible arrangements.',[{text:'Keep block',style:'cancel'},{text:'Remove block',onPress:()=>void writer.run({operation:'accommodationRoomBlock',resource:room.id,method:'POST',body:{action:'cancel',command_id:Crypto.randomUUID(),block_id:value.id,expected_revision:value.revision,reason:'Maintenance block removed by operator'}})}])}/>:null}</Row>):<DomainText>No maintenance blocks recorded.</DomainText>}
    <Notice message="Block a vacant room for maintenance. Overlapping stays and offers must be resolved first."/>
    <OperationsTimeField label="Blocked from" now={clock.now} value={starts} onChange={setStarts} disabled={locked}/>
    <OperationsTimeField label="Blocked until" now={clock.now} value={ends} onChange={setEnds} disabled={locked}/>
    <Field label="Maintenance reason" placeholder="e.g. electrical work" value={reason} onChangeText={setReason} editable={!locked} maxLength={500}/>
    {error?<Notice message={error} tone="danger"/>:null}<Button title="Block room" disabled={locked||reason.trim().length<3||!starts||!ends} onPress={block}/>
  </Disclosure>;
}
function AccommodationChoices({ root, kind, appRequired, resident, context, write, onSelected, onClose }: { root: string; resident?: boolean; kind: 'people' | 'rooms' | 'spaces'; appRequired?: boolean; context?: Record<string, string>; write: RecordedWrite; onSelected: (person: AccommodationRef) => void; onClose: () => void }) {
  const [search, setSearch] = useState(''), [submitted, setSubmitted] = useState(''), [page, setPage] = useState(1),[adding,setAdding]=useState(false),[accepting,setAccepting]=useState(false),[message,setMessage]=useState('');
  const params=useLocalSearchParams<Record<string,string|string[]>>(),href=nativeRouteHref('areas',{...params,path:params.path??['accommodation']}).href,capture=useOperationContext(JSON.stringify([href,root,kind,context])),locked=write.locked||accepting;
  const [includeAllPeople, setIncludeAllPeople] = useState(false);
  const choices = new URLSearchParams({ search: submitted, page: String(page), ...context });
  if (resident && !includeAllPeople) choices.set('people_scope', 'resident');
  const query = useAccommodationOptions(`${root}/options?${choices}`);
  return <><View style={adding?{display:'none'}:undefined}><Section title={kind === 'rooms' ? 'Choose room' : kind === 'spaces' ? 'Choose place' : resident ? 'Choose resident' : 'Choose person'}><ScreenBack title="Back to arrangement" priority={30} onPress={onClose}/>
    {resident ? <SegmentedControl label="Resident choices" value={includeAllPeople ? 'all' : 'resident'} options={[
      { value: 'resident', label: 'Learners and residents' }, { value: 'all', label: 'All campus people' },
    ]} disabled={locked} onChange={value => { setIncludeAllPeople(value === 'all'); setPage(1); }} /> : null}
    {kind==='people'&&!appRequired&&(!resident||includeAllPeople)&&query.data?.can_add_people&&!query.error?<ControlButton title="Add people" disabled={locked} onPress={()=>setAdding(true)}/>:null}{message?<Notice message={message}/>:null}
    <SearchField label={kind === 'people' ? 'Search choices' : 'Find a campus location'} placeholder={kind === 'people' ? 'Find a person' : 'Campus, room or place code'}
      value={search} onChangeText={setSearch} disabled={locked} submitLabel="Search choices"
      onSubmit={() => { setSubmitted(search.trim()); setPage(1); }}
      onClear={() => { setSubmitted(''); setPage(1); }} />
    {query.isPending ? <Loading /> : query.error || !query.data ? <Empty title="Choices could not be loaded" message={query.error?.message} onRetry={() => { void query.refetch(); }} /> : <>
      {kind === 'rooms' ? query.data.rooms.filter(room => room.active).map(room => <Button key={room.id} title={`${room.location_label ?? room.space.label} · ${room.room_type.label}`} kind="secondary" disabled={locked} onPress={() => onSelected({ id: room.id, label: room.location_label ?? room.space.label })} />) : kind === 'spaces' ? query.data.spaces.map(place => <Button key={place.id} title={place.label} kind="secondary" disabled={locked} onPress={() => onSelected(place)} />) : query.data.people.filter(person => !appRequired || person.has_app).map(person => <Button key={person.id} title={person.label} kind="secondary" disabled={locked} onPress={() => onSelected(person)} />)}
      {resident && query.data.people.length === 0 ? <Empty title={includeAllPeople ? 'No matching people' : 'No matching learners or residents'}
        message={includeAllPeople ? undefined : 'Choose All campus people when arranging a stay for staff or a guest.'} /> : null}
      <DomainPages page={page} hasMore={kind === 'rooms' ? query.data.rooms_has_more : kind === 'spaces' ? query.data.spaces_has_more : query.data.people_has_more} disabled={locked} onChange={setPage} />
    </>}
    <Button title="Close choices" kind="secondary" disabled={locked} onPress={onClose} />
  </Section></View>{adding?<><ScreenBack title="Back to resident choices" priority={40} onPress={()=>setAdding(false)}/><NativePeopleBulkCreate href={href} onClose={()=>Alert.alert('Close adding people?','Unsaved import choices will be discarded. Already saved people remain in the campus.',[{text:'Keep editing',style:'cancel'},{text:'Close',onPress:()=>setAdding(false)}])} onDone={people=>{setAdding(false);setAccepting(true);void(async()=>{try{const assertCurrent=capture();if(people.length===1){const person=people[0]!,fresh=await apiFetch<AccommodationOptions>(`${root}/options?${new URLSearchParams({...context,person_id:person.id})}`);assertCurrent();const choice=fresh.people.find(row=>row.id===person.id);if(!fresh.can_add_people||!choice)throw new Error('The person was saved, but current accommodation choices did not confirm them. Refresh and choose a currently available person.');onSelected(choice);}else{await query.refetch({throwOnError:true});assertCurrent();setMessage(`${countLabel(people.length, 'person', 'people')} ready. Find the person to select.`);}}catch(cause){setMessage(cause instanceof Error?cause.message:'The saved people could not be selected.');}finally{setAccepting(false);}})();}}/></>:null}</>;
}
function StayOffer({ root, href, saved, initialRoomId, repairId, write }: { root: string; href:string;saved:AccommodationSetupAccepted|null;initialRoomId?: string; repairId?: string; write: RecordedWrite }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const clock=useOperationClock(`${root}:offer`),capture=useOperationContext(`${root}:offer`),now=clock.now;
  const [room, setRoom] = useState<AccommodationRef | null>(initialRoomId ? { id: initialRoomId, label: 'Selected room' } : null), [resident, setResident] = useState<AccommodationRef | null>(null), [coordinator, setCoordinator] = useState<AccommodationRef | null>(null), [recorder, setRecorder] = useState<AccommodationRef | null>(null);
  const [basis, setBasis] = useState<ArrangementBasis>('coordinator_allocation'), [access, setAccess] = useState<AccessMode | null>(null), [placeId, setPlaceId] = useState(''), [starts, setStarts] = useState(''), [ends, setEnds] = useState('');
  const [instructions, setInstructions] = useState(''), [origin, setOrigin] = useState(''), [reviewing, setReviewing] = useState(false), [confirmed, setConfirmed] = useState(false), [selecting, setSelecting] = useState<'room' | 'resident' | 'coordinator' | 'recorder' | null>(null);
  const options = useAccommodationOptions(`${root}/options?${new URLSearchParams({ ...(room ? { room_id: room.id } : {}), ...(repairId ? { repair_id: repairId } : {}) })}`);
  const selectedRoom = options.data?.rooms.find(value => value.id === room?.id), responsible = coordinator ?? options.data?.actor, moveRecorder = recorder ?? responsible;
  const roomZone = selectedRoom?.timezone;
  const hostelRules = options.data?.hostel_eligibility ?? [];
  const [eligibilityConfirmed, setEligibilityConfirmed] = useState(false);
  const [preparing,setPreparing]=useState(false),[addRoom,setAddRoom]=useState(false),[clockError,setClockError]=useState(''),[reviewFingerprint,setReviewFingerprint]=useState(''),seeded=useRef(false),pending=useRef(false),seedInterval=useRef({starts:'',ends:''});
  const locked=write.locked||preparing;
  useEffect(()=>{const interval=accommodationInitialInterval(now);if(interval&&!seeded.current){seeded.current=true;seedInterval.current=interval;setStarts(interval.starts);setEnds(interval.ends);}},[now]);
  useScreenExitGuard({blocked:write.busy||preparing,dirty:!addRoom&&!selecting&&!write.pending&&!!(resident||coordinator||recorder||instructions.trim()||origin.trim()||confirmed||access||placeId||room&&room.id!==initialRoomId||seeded.current&&(starts!==seedInterval.current.starts||ends!==seedInterval.current.ends)),title:'Leave this room arrangement?',message:'The unsaved people, dates and instructions will be discarded.'});
  const currentFingerprint=JSON.stringify([selectedRoom?.id,selectedRoom?.revision,roomZone,resident?.id,responsible?.id,moveRecorder?.id,basis,access,placeId,starts,ends,instructions,origin,hostelRules]),staleReview=reviewing&&reviewFingerprint!==currentFingerprint;
  const valid = !staleReview && !!now && !preparing && resident && selectedRoom && roomZone !== null && responsible && moveRecorder && access && Date.parse(ends) > Date.parse(starts) && options.data?.can_offer;
  const send=async()=>{if(!valid||!confirmed||(hostelRules.length&&!eligibilityConfirmed)||write.locked||pending.current)return;pending.current=true;setPreparing(true);setClockError('');try{const assertCurrent=capture();await clock.read();assertCurrent();const fresh=await apiFetch<AccommodationOptions>(`${root}/options?${new URLSearchParams({room_id:selectedRoom!.id,...(repairId?{repair_id:repairId}:{})})}`);assertCurrent();try {
        reviewedAccommodationRoom(selectedRoom!, fresh.rooms.find(value => value.id === selectedRoom!.id), fresh.can_offer);
      } catch (cause) {
        await options.refetch();
        assertCurrent();
        setReviewing(false);
        setConfirmed(false);
        throw cause;
      }
      if (JSON.stringify(fresh.hostel_eligibility ?? []) !== JSON.stringify(hostelRules)) {
        await options.refetch();
        assertCurrent();
        setEligibilityConfirmed(false);
        throw new Error('Hostel rules changed. Review the current arrangement before confirming.');
      }
      const eligibilityReview = hostelRules.map(({ hostel_id, revision }) => ({ hostel_id, revision }));
      const interval=accommodationPlannedInterval(starts,ends);await write.run({path:`${root}/stays`,body:{expected_revision:0,arrangement_basis:basis,resident_person_id:resident!.id,room_id:selectedRoom!.id,...(roomZone?{expected_room_timezone:roomZone}:{}),...(eligibilityReview.length?{hostel_eligibility_review:eligibilityReview}:{}),place_id:placeId||null,coordinator_person_id:responsible!.id,recorder_person_id:moveRecorder!.id,repair_id:repairId??null,origin_space_id:null,origin_note:origin.trim(),...interval,instructions:instructions.trim(),access_mode:access}});}catch(cause){setClockError(cause instanceof Error?cause.message:'The campus clock could not be confirmed.');}finally{pending.current=false;setPreparing(false);}};
  if (options.isPending) return <Loading />;
  if (options.error || !options.data || !options.data.can_offer) return <Empty title="Room assignment is unavailable" message={options.error?.message ?? 'Your current responsibility does not allow this arrangement.'} onRetry={() => { void options.refetch(); }} />;
  const time = accommodationDisplayTime(roomZone, locale);
  const choose = (person: AccommodationRef) => { if (selecting === 'room') { setRoom(person); setPlaceId(''); } else if (selecting === 'resident') setResident(person); else if (selecting === 'coordinator') setCoordinator(person); else setRecorder(person); setSelecting(null); setConfirmed(false); };
  return <><View style={selecting||addRoom?{display:'none'}:undefined}>
    {clock.error||clockError||!now?<><Notice tone="warning" message={clockError||clock.error||'Confirm the selected campus clock before planning dates.'}/><ControlButton title="Refresh campus clock" disabled={write.busy||preparing} onPress={()=>{void clock.read().catch(cause=>setClockError(String(cause)));}}/></>:null}
    {reviewing ? <Section title={basis === 'resident_offer' ? 'Review offer' : 'Review assignment'}>
      {staleReview?<><Notice tone="warning" message="The room, people or arrangement changed. Your entries are kept; review these current details before confirming."/><ControlButton title="Review current arrangement details" disabled={locked} onPress={()=>{setReviewFingerprint(currentFingerprint);setConfirmed(false);setEligibilityConfirmed(false);}}/></>:null}
      <DomainText>{time.label}</DomainText>
      <Row title={resident?.label ?? ''} detail={`${selectedRoom?.location_label ?? selectedRoom?.space.label}${placeId ? ` · ${selectedRoom?.places.find(place => place.id === placeId)?.label ?? ''}` : ''}\n${time.format(starts)} – ${time.format(ends)}\nCoordinator · ${responsible?.label}\nMove recorder · ${moveRecorder?.label}`} status={basis === 'resident_offer' ? 'Resident response required' : 'Coordinator allocation'} icon="accommodation" />
      <Notice message={basis === 'resident_offer' ? 'This holds a place for the resident to accept or decline. No move-in or key issue is recorded.' : 'This assigns the room under your authority. It does not claim resident consent, a physical move or key custody.'} />
      <DomainText>{access === 'no_tracked_item' ? 'No tracked access item is needed.' : access === 'existing_access' ? 'Existing access is retained; no temporary return is implied.' : 'A temporary tracked access item must be issued and returned through Resources.'}</DomainText>
      {hostelRules.length ? <Section title="Hostel eligibility">{hostelRules.map(rule => <Facts key={rule.hostel_id} items={[
        { label: 'Hostel', value: rule.label },
        ...(rule.minimum_age === null ? [] : [{ label: 'Minimum age', value: rule.minimum_age }]),
        ...(rule.maximum_age === null ? [] : [{ label: 'Maximum age', value: rule.maximum_age }]),
        ...(rule.gender_rule ? [{ label: 'Gender eligibility', value: rule.gender_rule }] : []),
        ...(rule.house_rule ? [{ label: 'House eligibility', value: rule.house_rule }] : []),
      ]} />)}<LabeledSwitch label="I checked that this resident meets the hostel rules." value={eligibilityConfirmed}
        onChange={setEligibilityConfirmed} disabled={locked || staleReview} /></Section> : null}
      <LabeledSwitch label="I reviewed the person, place, dates and responsibilities." value={confirmed} onChange={setConfirmed} disabled={locked} />
      <Button title={basis === 'resident_offer' ? 'Send offer' : 'Assign room'} busy={write.busy||preparing} disabled={write.locked || preparing || !confirmed || !valid || Boolean(hostelRules.length && !eligibilityConfirmed)} onPress={() => void send()} /><ScreenBack title="Back to choices" priority={1} disabled={locked} onPress={() => setReviewing(false)} />
    </Section> : <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title="Assign room" kind={basis === 'coordinator_allocation' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setBasis('coordinator_allocation')} /><Button title="Send an offer" kind={basis === 'resident_offer' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setBasis('resident_offer')} /></View>
      <Button title={`Resident · ${resident?.label ?? 'Choose a person'}`} kind="secondary" disabled={locked} onPress={() => setSelecting('resident')} /><Button title={`Room · ${selectedRoom?.location_label ?? selectedRoom?.space.label ?? room?.label ?? 'Choose a room'}`} kind="secondary" disabled={locked} onPress={() => setSelecting('room')} />
      {options.data.can_manage?<ControlButton title="Add room" disabled={locked} onPress={()=>setAddRoom(true)}/>:null}
      {selectedRoom?.places.filter(place => place.active).length ? <Section title="Named place · optional"><Button title="Any available sleeping place" kind={!placeId ? 'primary' : 'secondary'} disabled={locked} onPress={() => setPlaceId('')} />{selectedRoom.places.filter(place => place.active).map(place => <Button key={place.id} title={place.label} kind={placeId === place.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => setPlaceId(place.id)} />)}</Section> : null}
      {selectedRoom && now && seeded.current ? roomZone ? <View style={{ gap: 12 }}>
        <RecordedZonedTimeField key={`start:${roomZone}`} label="Planned from" initial={starts} timezone={roomZone}
          onChange={setStarts} disabled={locked} clockLabel="Room time" grouped />
        <RecordedZonedTimeField key={`end:${roomZone}`} label="Planned until" initial={ends} timezone={roomZone}
          onChange={setEnds} disabled={locked} clockLabel="Room time" grouped />
      </View> : roomZone === null ? <Notice tone="warning" message="The room time zone could not be confirmed. Review the room’s campus settings." /> : <>
        <DomainText>{time.label}</DomainText>
        <OperationsTimeField now={now} label="Planned from" precision="minute" value={starts} onChange={setStarts} disabled={locked} />
        <OperationsTimeField now={now} label="Planned until" precision="minute" value={ends} onChange={setEnds} disabled={locked} />
      </> : null}
      <Section title="Access arrangement"><DomainText>Choose an access option.</DomainText><AccommodationAccessChoice value={access} disabled={locked} onChange={setAccess} />{access === 'tracked_required' ? <DomainText>After saving, an authorized person can issue the item in Resources when it is handed over, then link it to the stay.</DomainText> : null}</Section>
      <Field label="Instructions · optional" value={instructions} onChangeText={setInstructions} editable={!locked} placeholder="e.g. Collect the room key from reception" multiline maxLength={2000} /><Field label="Original location · optional" value={origin} onChangeText={setOrigin} editable={!locked} placeholder="e.g. North campus, Room 12" maxLength={300} />
      <Button title={`Coordinator · ${responsible?.label ?? 'Choose a person'}`} kind="secondary" disabled={locked} onPress={() => setSelecting('coordinator')} /><Button title={`Move recorder · ${moveRecorder?.label ?? 'Choose a person'}`} kind="secondary" disabled={locked} onPress={() => setSelecting('recorder')} />
      
      <Button title={basis === 'resident_offer' ? 'Review offer' : 'Review assignment'} disabled={locked || !valid} onPress={() => {setReviewFingerprint(currentFingerprint);setConfirmed(false);setEligibilityConfirmed(false);setReviewing(true);}} />
    </>}
  </View>{selecting?<AccommodationChoices root={root} kind={selecting==='room'?'rooms':'people'} resident={selecting==='resident'} appRequired={selecting==='coordinator'||selecting==='recorder'} context={repairId?{repair_id:repairId}:undefined} write={write} onClose={()=>setSelecting(null)} onSelected={choose}/>:null}{addRoom?<AccommodationRoomEditor {...{root,href,write,saved}} returnTitle="Back to room arrangement" onClose={()=>setAddRoom(false)} onSaved={id=>{setAddRoom(false);pending.current=true;setPreparing(true);void(async()=>{try{const assertCurrent=capture(),fresh=await apiFetch<AccommodationOptions>(`${root}/options?${new URLSearchParams({room_id:id,...(repairId?{repair_id:repairId}:{})})}`);assertCurrent();const selected=fresh.rooms.find(value=>value.id===id&&value.active);if(!fresh.can_offer||!selected)throw new Error('The room was saved, but current allocation choices did not confirm it. Refresh and select a currently available room.');setRoom({id:selected.id,label:selected.location_label ?? selected.space.label});setPlaceId('');setConfirmed(false);}catch(cause){setClockError(cause instanceof Error?cause.message:'The saved room could not be selected.');}finally{pending.current=false;setPreparing(false);}})();}}/>:null}</>;
}
function StayView({ root, stay, write, accepted, readError, onRetry, onNavigate, historyPage, change }: { root: string; stay: StayDetail; write: RecordedWrite; accepted:RecordedCommand|null;readError?:string;onRetry?():void; onNavigate: DomainScreenProps['onNavigate']; historyPage: number; change: (values: Record<string, string | undefined>) => void }) {
  const session = useSession();
  const { locale } = useInstitutionCalendarPreferences(session.schoolId, stay.recovery_only ? undefined : stay.room?.campus_id);
  const manifest = useApi<unknown>(session.schoolId ? '/api/v1/workspace' : null);
  let hasFees = false;
  try {
    if (manifest.data && !manifest.isError && session.user && session.schoolId) {
      const current = normalizeWorkspaceManifest(manifest.data);
      assertWorkspaceManifestContext(current, { actorUserId: session.user.id, institutionId: session.schoolId, environment: session.environment });
      hasFees = Boolean(current.areas.find(area => area.key === 'fees')?.surfaces.some(surface => surface.key === 'ledger'));
    }
  } catch { /* current finance authority is unavailable */ }
  const [action, setAction] = useState<StayAction | 'link_access' | null>(null), [manage, setManage] = useState(false), [details, setDetails] = useState(false);
  const acceptedKey=useRef(accepted?.key);useEffect(()=>{if(accepted?.key&&acceptedKey.current!==accepted.key&&accepted.sourceId===stay.id&&!write.busy&&!write.pending){acceptedKey.current=accepted.key;setAction(null);}},[accepted?.key,write.busy,write.pending]);
  if (stay.recovery_only) return <><Empty title="Accommodation responsibility needs review" message="Private resident and room details are unavailable. Restore the missing responsibility through an authorized handoff." />{stay.allowed_actions.reassign ? <StayActionForm root={root} stay={stay} action="reassign" write={write} readError={readError} onClose={() => setAction(null)} /> : null}</>;
  const time = accommodationDisplayTime(stay.room_timezone, locale);
  const primary = (['accept', 'accept_extension', 'record_response', 'move_in', ...(stay.overstayed ? ['move_out' as const] : []), 'close'] as StayAction[]).find(value => stay.allowed_actions[value]);
  const secondary = (['decline', 'move_out', 'decline_extension', 'change_end', 'extend', 'cancel', 'correct_move', 'reassign'] as StayAction[]).filter(value => stay.allowed_actions[value] && value !== primary);
  return <>{readError?<Empty title="Current stay access could not refresh" message={`${readError} Your unsaved action is kept.`} onRetry={onRetry}/>:null}<View style={readError ? { display: 'none' } : { gap: 16 }}>
    <DomainText>{time.label}</DomainText>
    <Facts items={[
      { label: 'Status', value: stayStatus(stay) },
      { label: 'Room', value: [stay.room_location_label ?? stay.room.label, stay.place?.label].filter(Boolean).join(' · ') },
      stay.actual_move_out_at ? { label: 'Move-out recorded', value: time.format(stay.actual_move_out_at) }
        : stay.actual_move_in_at ? { label: 'Move-in recorded', value: time.format(stay.actual_move_in_at) }
          : { label: 'Planned start', value: time.format(stay.planned_starts_at) },
      { label: 'Planned end', value: time.format(stay.planned_ends_at) },
    ]} />
    {stay.can_transfer&&!action?<Disclosure title="Transfer room or bed"><StayTransfer root={root} stay={stay} write={write} onComplete={id=>{change({stay_id:id,history_page:undefined});}}/></Disclosure>:null}
    {hasFees && stay.can_transfer && !action ? <ControlButton title="Record accommodation charge" disabled={write.locked} onPress={() => onNavigate(`/areas/fees/ledger?view=charge&charge_person=${encodeURIComponent(stay.resident.id)}`)} /> : null}
    {stay.proposed_ends_at ? <Notice tone="warning" message={`New end proposed: ${time.format(stay.proposed_ends_at)}. The current arrangement stays until accepted.`} /> : null}
    {stay.overstayed ? <Notice tone="warning" message="No move-out is recorded. The expected end does not make this place empty." /> : null}
    {stay.route_unavailable ? <Notice tone="warning" message="A responsible person cannot receive the next step. An authorized handoff is needed." /> : null}
    {!action && primary ? <Button title={actionLabels[primary]} disabled={write.locked} onPress={() => setAction(primary)} /> : null}
    {!action && secondary.length ? <Disclosure title="Manage stay" expanded={manage} onExpandedChange={setManage}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{secondary.map(value => <ControlButton key={value} title={actionLabels[value]} disabled={write.locked} onPress={() => setAction(value)} />)}</View>
    </Disclosure> : null}
    {action === 'link_access' ? <LinkAccess root={root} stay={stay} write={write} onClose={() => setAction(null)} /> : action ? <StayActionForm key={action} root={root} stay={stay} action={action} write={write} readError={readError} onClose={() => setAction(null)} /> : null}
    {stay.access_mode === 'tracked_required' || stay.access_loans.length ? <Section title="Access items">
      <DomainText>{stay.access_settled ? 'Required temporary access is settled.' : stay.pending_access_loan ? 'The issue was saved in Resources. Link it to this stay.' : stay.access_loans.length ? 'Temporary items must be returned when the stay ends.' : 'Choose and issue the temporary item when you hand it over.'}</DomainText>
      {stay.access_loans.map(loan => <Row key={loan.id} title={loan.item.label} detail={loan.return_required ? 'Return required for this stay' : 'No temporary return required for this stay'} status={loan.outstanding ? `${loan.outstanding} outstanding` : 'Received back'} icon="resources" onPress={loan.can_open ? () => onNavigate(`/areas/resources?loan_id=${encodeURIComponent(loan.loan_id)}`) : undefined} />)}
      {stay.pending_access_loan ? <Row title={stay.pending_access_loan.item.label} status="Issued · link to stay" icon="resources"
        onPress={stay.pending_access_loan.can_open ? () => onNavigate(`/areas/resources?loan_id=${encodeURIComponent(stay.pending_access_loan!.loan_id)}`) : undefined} /> : null}
      {stay.allowed_actions.link_access && !action ? <>
        {stay.can_issue_access === true ? <ControlButton title="Issue temporary item" disabled={write.locked}
          onPress={() => onNavigate(`/areas/resources?${new URLSearchParams({ action: 'issue', access_stay_id: stay.id })}`)} /> : null}
        <Button title={stay.pending_access_loan ? 'Review and link saved issue' : 'Link existing access loan'} kind="secondary" disabled={write.locked} onPress={() => setAction('link_access')} />
      </> : null}
      {stay.actual_move_out_at && !stay.access_settled ? <Notice tone="warning" message="Move-out is recorded, but temporary access remains unresolved. The stay is not closed." /> : null}
    </Section> : null}
    {stay.repair ? <Section title="Related repair"><Row title={stay.repair.label} status={stateLabel(stay.repair.state)} onPress={stay.repair.href ? () => onNavigate(stay.repair!.href!) : undefined} /><DomainText>Repair verification, movement and key return are separate records.</DomainText></Section> : null}
    <Button title={details ? 'Hide arrangement details' : 'Arrangement details'} kind="secondary" onPress={() => setDetails(!details)} />
    {details ? <Section title="Arrangement details"><DomainText>{stay.arrangement_basis === 'coordinator_allocation' ? 'Assigned by coordinator' : 'Resident offer'}{`\nCoordinator · ${stay.coordinator.label}\nMove recorder · ${stay.recorder.label}`}{stay.instructions ? `\n${stay.instructions}` : ''}{stay.origin_space || stay.origin_note ? `\nOriginal location · ${stay.origin_space?.label ?? stay.origin_note}` : ''}{stay.destination_space || stay.destination_note ? `\nActual destination · ${stay.destination_space?.label ?? stay.destination_note}` : ''}</DomainText><Notice message="The room arrangement, resident’s response, move-in or move-out, key handovers and returns, and repair checks are recorded separately." />{stay.access_mode === 'existing_access' && stay.allowed_actions.link_access ? <Button title="Link existing access" kind="secondary" disabled={write.locked} onPress={() => setAction('link_access')} /> : null}</Section> : null}
    <Disclosure title="Stay history" defaultOpen={historyPage > 1}>{stay.history.map(entry => <Row key={entry.id} variant="plain" title={entry.movement_retracted ? 'Move record retracted' : stateLabel(entry.action)} detail={`${entry.actor_label} · Recorded ${time.format(entry.occurred_at)}${entry.observed_at ? `\nObserved ${time.format(entry.observed_at)}${entry.method ? ` · ${stateLabel(entry.method)}` : ''}` : ''}${entry.note ? `\n${entry.note}` : ''}`} />)}<DomainPages page={historyPage} hasMore={historyPage * stay.history_pagination.page_size < stay.history_pagination.total} onChange={page => change({ history_page: String(page) })} /></Disclosure>
  </View></>;
}
function StayTransfer({root,stay,write,onComplete}:{root:string;stay:Extract<StayDetail,{recovery_only:false}>;write:RecordedWrite;onComplete(id:string):void}){
  const school=useSession().schoolId!,writer=useSetupCommand(school,`accommodation-transfer:${stay.id}`),clock=useOperationClock(`accommodation-transfer:${stay.id}`);
  const [room,setRoom]=useState<AccommodationRef|null>(null),[place,setPlace]=useState(''),[note,setNote]=useState(''),[access,setAccess]=useState<AccessMode>('no_tracked_item'),
    [picking,setPicking]=useState(false),[confirmed,setConfirmed]=useState(false),[eligibility,setEligibility]=useState(false),[error,setError]=useState('');
  const options=useApi<AccommodationOptions>(room?`${root}/options?room_id=${encodeURIComponent(room.id)}`:null);
  const target=options.data?.rooms.find(row=>row.id===room?.id),rules=options.data?.hostel_eligibility??[],locked=write.locked||writer.locked;
  async function submit(){
    try{
      setError('');const observed=await clock.read();
      if(!target?.timezone||!confirmed||note.trim().length<3||rules.length&&!eligibility||Date.parse(stay.planned_ends_at)<=Date.parse(observed))throw new Error('Choose the reviewed destination and confirm the actual move while the stay is current.');
      const id=Crypto.randomUUID();
      const saved=await writer.run({operation:'accommodationTransfer',resource:stay.id,method:'POST',body:{expected_revision:stay.revision,move_out_command_id:Crypto.randomUUID(),close_command_id:Crypto.randomUUID(),new_stay_id:id,move_in_command_id:Crypto.randomUUID(),room_id:target.id,place_id:place||null,observed_at:observed,ends_at:stay.planned_ends_at,expected_room_timezone:target.timezone,note:note.trim(),observed:true,access_mode:access,...(rules.length?{hostel_eligibility_review:rules.map(rule=>({hostel_id:rule.hostel_id,revision:rule.revision}))}:{})}});
      if(saved)onComplete(id);
    }catch(cause){setError(cause instanceof Error?cause.message:'Review the room transfer.');}
  }
  return <Section title="Destination"><SetupCommandStatus writer={writer}/><Notice message="Use when the resident has actually moved. Existing temporary access must be settled before transfer. The current planned end date is retained."/>
    <Button title={room?.label??'Choose destination room'} kind="secondary" disabled={locked} onPress={()=>setPicking(true)}/>
    {picking?<AccommodationChoices root={root} kind="rooms" write={write} onClose={()=>setPicking(false)} onSelected={value=>{setRoom(value);setPlace('');setConfirmed(false);setEligibility(false);setPicking(false);}}/>:null}
    {target?.allocation_mode==='shared'&&target.places.length?<ChoiceMenu label="Bed" value={place} options={[{value:'',label:'Unnamed place'},...target.places.filter(item=>item.active).map(item=>({value:item.id,label:item.label}))]} disabled={locked} onChange={setPlace}/>:null}
    <ChoiceMenu label="New access" value={access} options={[{value:'no_tracked_item',label:'No tracked item'},{value:'existing_access',label:'Existing access'},{value:'tracked_required',label:'Temporary item · return required'}]} disabled={locked} onChange={value=>setAccess(value as AccessMode)}/>
    {rules.map(rule=><Facts key={rule.hostel_id} items={[{label:'Hostel',value:rule.label},{label:'Gender rule',value:rule.gender_rule||'None'},{label:'House rule',value:rule.house_rule||'None'},{label:'Ages',value:`${rule.minimum_age??'Any'} – ${rule.maximum_age??'Any'}`}]}/>)}
    {rules.length?<LabeledSwitch label="I reviewed the destination hostel eligibility" value={eligibility} onChange={setEligibility} disabled={locked}/>:null}
    <Field label="Transfer reason" placeholder="e.g. room repairs" value={note} onChangeText={setNote} editable={!locked} maxLength={300}/>
    <LabeledSwitch label="I observed the move to the new room or bed" value={confirmed} onChange={setConfirmed} disabled={locked}/>
    {error?<Notice message={error} tone="danger"/>:null}<Button title="Record confirmed transfer" disabled={locked||!target||!confirmed||note.trim().length<3||!!rules.length&&!eligibility} onPress={()=>void submit()}/>
  </Section>;
}
function StayActionForm({ root, stay:latestStay, action, write, readError, onClose }: { root: string; stay: StayDetail; action: StayAction; write: RecordedWrite; readError?:string; onClose: () => void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId, latestStay.recovery_only ? undefined : latestStay.room?.campus_id);
  const [stay,setBasis]=useState(latestStay),clock=useOperationClock(`${root}/stays/${latestStay.id}`),capture=useOperationContext(`${root}/stays/${latestStay.id}:${readError??''}`),now=clock.now;
  const [note, setNote] = useState(''), [confirmed, setConfirmed] = useState(false), [observed, setObserved] = useState(''), [ends, setEnds] = useState(stay.recovery_only ? '' : stay.planned_ends_at);
  const [method, setMethod] = useState<'in_person' | 'phone' | 'written'>('in_person'), [response, setResponse] = useState<'accept' | 'decline'>('accept'), [responseFor, setResponseFor] = useState<'offer' | 'extension'>(!stay.recovery_only && stay.proposed_ends_at ? 'extension' : 'offer');
  const [destination, setDestination] = useState(''), [responsibility, setResponsibility] = useState<'coordinator' | 'recorder'>('coordinator'), [person, setPerson] = useState<AccommodationRef | null>(null), [picking, setPicking] = useState(false), [receiptId, setReceiptId] = useState(''), [movement, setMovement] = useState<'move_in' | 'move_out'>('move_in'), [retract, setRetract] = useState(false), [error, setError] = useState('');
  const [preparing,setPreparing]=useState(false),pending=useRef(false),seeded=useRef(false),stale=stay.revision!==latestStay.revision||stay.recovery_only!==latestStay.recovery_only,locked=write.locked||preparing||!!readError;
  useEffect(()=>{if(now&&!seeded.current){seeded.current=true;setObserved(now);if(stay.recovery_only)setEnds(now);}},[now]);
  useScreenExitGuard({blocked:write.busy||preparing,dirty:!write.pending&&!!(note.trim()||confirmed||person||destination.trim()||receiptId),title:'Leave this stay action?',message:'The unsaved source note, observation and choices will be discarded.'});
  const observation = ['record_response', 'move_in', 'move_out', 'correct_move'].includes(action) && !(action === 'correct_move' && retract), changesEnd = action === 'extend' || action === 'change_end';
  const roomZone = stay.recovery_only ? null : stay.room_timezone;
  const needsNote = ['record_response', 'extend', 'change_end', 'cancel', 'correct_move', 'reassign'].includes(action), needsDestination = action === 'move_out' || action === 'correct_move' && movement === 'move_out' && !retract;
  const valid = !stale && !readError && !!now && latestStay.allowed_actions[action] && stay.allowed_actions[action] && confirmed && (!needsNote || note.trim().length >= 3) && (!needsDestination || destination.trim().length >= 3) && (action !== 'reassign' || person) && (action !== 'correct_move' || receiptId)
    && (!changesEnd || (!stay.recovery_only && Date.parse(ends) > Date.parse(stay.planned_starts_at)));
  const send = async () => {
    setError(''); if (!valid||locked||pending.current) return;pending.current=true;setPreparing(true);try{const assertCurrent=capture(),freshNow=await clock.read(),fresh=await apiFetch<StayDetail>(`${root}/stays/${stay.id}`);assertCurrent();reviewedAccommodationStay(stay,fresh,action);
    const body: Record<string, unknown> = { action, expected_revision: stay.revision, note: note.trim() };
    if (observation) Object.assign(body,{observed_at:accommodationObservedTime(observed,freshNow),method});
    if (changesEnd) {if(stay.recovery_only)throw new Error('Review the full current stay before changing its planned end.');accommodationPlannedInterval(stay.planned_starts_at,ends);body.ends_at=ends;}
    if (action === 'record_response') Object.assign(body, { response, response_for: responseFor });
    if (needsDestination) Object.assign(body, { destination_space_id: null, destination_note: destination.trim() });
    if (action === 'reassign' && person) body[`${responsibility}_person_id`] = person.id;
    if (action === 'correct_move') Object.assign(body, { supersedes_receipt_id: receiptId, movement, ...(retract ? { retract: true } : {}) });
    await write.run({ sourceId: stay.id, path: `${root}/stays/${encodeURIComponent(stay.id)}/actions`, body });
    }catch(cause){setError(cause instanceof Error?cause.message:'The current stay or campus clock could not be confirmed.');}finally{pending.current=false;setPreparing(false);}
  };
  const time = accommodationDisplayTime(undefined, locale);
  return <Section title={actionLabels[action]}>
    {stale?<><Notice tone="warning" message="This stay changed. Your entries are kept; review current responsibility and arrangement before saving."/><ControlButton title="Use current stay and keep my entries" disabled={locked} onPress={()=>{setBasis(latestStay);setConfirmed(false);}}/></>:null}
    {clock.error||!now?<><Notice tone="warning" message={clock.error||'Confirm the selected campus clock before recording this action.'}/><ControlButton title="Refresh campus clock" disabled={locked} onPress={()=>{void clock.read().catch(cause=>setError(String(cause)));}}/></>:null}
    {action === 'record_response' ? <><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title="Place offer" kind={responseFor === 'offer' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setResponseFor('offer')} />{!stay.recovery_only && stay.proposed_ends_at ? <Button title="Proposed end date" kind={responseFor === 'extension' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setResponseFor('extension')} /> : null}<Button title="Accepted" kind={response === 'accept' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setResponse('accept')} /><Button title="Declined" kind={response === 'decline' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setResponse('decline')} /></View><Notice message="You are recording an actual response with its source. You are not signing in as the resident." /></> : null}
    {observation ? <><OperationsTimeField now={clock.now} label={action === 'record_response' ? 'Response observed at' : 'Move observed at'} value={observed} onChange={value => { setObserved(value); setConfirmed(false); }} disabled={locked} maximumDate={now?new Date(now):undefined} /><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(['in_person', 'phone', 'written'] as const).map(value => <Button key={value} title={stateLabel(value)} kind={method === value ? 'primary' : 'secondary'} disabled={locked} onPress={() => setMethod(value)} />)}</View></> : null}
    {changesEnd ? <>{roomZone && !stay.recovery_only ? <RecordedZonedTimeField label={action === 'change_end' ? 'New planned end' : 'Proposed end'}
      initial={stay.planned_ends_at} timezone={roomZone} onChange={value => { setEnds(value); setConfirmed(false); }} disabled={locked} clockLabel="Room time" grouped />
      : <OperationsTimeField now={clock.now} label={action === 'change_end' ? 'New planned end' : 'Proposed end'} precision="minute" value={ends} onChange={value => { setEnds(value); setConfirmed(false); }} disabled={locked} />}<DomainText>{action === 'change_end' ? 'The assignment changes after a fresh capacity check. No resident response is recorded.' : 'The current end date remains until the resident responds.'}</DomainText></> : null}
    {action === 'correct_move' ? <><Section title="Move to correct"><DomainText>{time.label}</DomainText>{stay.history.filter(entry => ['move_in', 'move_out', 'correct_move', 'moved_in', 'moved_out', 'move_corrected', 'movement_corrected'].includes(entry.action) && !entry.movement_retracted).map(entry => <Button key={entry.id} title={`${stateLabel(entry.action)} · ${entry.observed_at ? time.format(entry.observed_at) : time.format(entry.occurred_at)}`} kind={receiptId === entry.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => { setReceiptId(entry.id); setMovement(entry.movement_kind ?? (entry.action.includes('out') ? 'move_out' : 'move_in')); if (entry.observed_at) setObserved(entry.observed_at); setConfirmed(false); }} />)}</Section><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title="Move-in" kind={movement === 'move_in' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setMovement('move_in')} /><Button title="Move-out" kind={movement === 'move_out' ? 'primary' : 'secondary'} disabled={locked} onPress={() => setMovement('move_out')} /></View><LabeledSwitch label="Retract a move that did not happen" value={retract} onChange={setRetract} disabled={locked} /><Notice message="Corrections retain the original evidence and recheck actual occupancy. Key custody and repair verification stay separate." /></> : null}
    {needsDestination ? <Field label="Actual destination" value={destination} onChangeText={setDestination} editable={!locked} placeholder="e.g. Returned to room" maxLength={300} /> : null}
    {action === 'reassign' ? <><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Button title="Coordinator" kind={responsibility === 'coordinator' ? 'primary' : 'secondary'} disabled={locked} onPress={() => { setResponsibility('coordinator'); setPerson(null); }} /><Button title="Move recorder" kind={responsibility === 'recorder' ? 'primary' : 'secondary'} disabled={locked} onPress={() => { setResponsibility('recorder'); setPerson(null); }} /></View><Button title={person?.label ?? 'Choose next person'} kind="secondary" disabled={locked} onPress={() => setPicking(true)} />{picking ? <AccommodationChoices root={root} kind="people" appRequired context={{ stay_id: stay.id }} write={write} onClose={() => setPicking(false)} onSelected={next => { setPerson(next); setPicking(false); }} /> : null}</> : null}
    {action === 'close' && !stay.recovery_only ? <Notice message={`${stay.actual_move_out_at ? 'Move-out is recorded.' : 'Move-out is not recorded.'} ${stay.access_settled ? 'Required access is settled.' : 'Temporary access is unresolved.'} The owning service rechecks every closure condition.`} /> : null}
    <Field label={needsNote ? 'Reason or actual source' : 'Note · optional'} value={note} onChangeText={value => { setNote(value); setConfirmed(false); }} editable={!locked} multiline maxLength={2000} />
    <LabeledSwitch label={action === 'accept' ? 'I accept this place and planned dates.' : action === 'accept_extension' ? 'I accept the proposed end date.' : action === 'move_in' || action === 'move_out' ? `I observed this ${action === 'move_in' ? 'move-in' : 'move-out'}.` : 'I reviewed this action and its evidence.'} value={confirmed} onChange={setConfirmed} disabled={locked} />
    {error ? <Notice tone="danger" message={error} /> : null}
    <Button title={actionLabels[action]} busy={write.busy||preparing} disabled={locked || !valid} onPress={()=>void send()} /><Button title="Cancel" kind="secondary" disabled={locked} onPress={()=>note.trim()||confirmed||person||destination.trim()||receiptId?Alert.alert('Discard this unsaved stay action?','The saved arrangement remains unchanged.',[{text:'Keep reviewing',style:'cancel'},{text:'Discard action',style:'destructive',onPress:onClose}]):onClose()} />
  </Section>;
}
function LinkAccess({ root, stay, write, onClose }: { root: string; stay: StayRecord; write: RecordedWrite; onClose: () => void }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId, stay.room?.campus_id);
  const [reference, setReference] = useState(''), [required, setRequired] = useState(stay.access_mode === 'tracked_required'), [note, setNote] = useState('');
  const [basis] = useState(stay);
  const pending = basis.pending_access_loan;
  const changed = stay.revision !== basis.revision || stay.pending_access_loan?.loan_id !== pending?.loan_id;
  let id = pending?.loan_id ?? reference.trim();
  if (id.startsWith('/areas/resources?')) id = domainParams(id).get('loan_id') ?? '';
  const valid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
  const time = accommodationDisplayTime(undefined, locale);
  return <Section title={pending ? 'Link the saved issue' : 'Link an existing access loan'}>
    <Notice message="This links the custody record to the stay. Issue, return and move records are recorded separately." />
    {pending ? <><DomainText>{time.label}</DomainText><Row title={pending.item.label} detail={`Issued ${time.format(pending.issued_at)}`} status="Return required" /></>
      : <><Field label="Existing loan reference or custody link" value={reference} onChangeText={setReference} editable={!write.locked} />
        <LabeledSwitch label="Return required for this stay" value={required} onChange={setRequired} disabled={write.locked || stay.access_mode === 'tracked_required'} /></>}
    <Field label="Note · optional" value={note} onChangeText={setNote} editable={!write.locked} maxLength={1000} />
    {!valid ? <Notice message={reference.trim() ? 'Enter a valid loan reference or paste its custody link from Resources.' : 'Enter the loan reference from Resources to link this item.'} /> : null}
    {changed ? <Notice tone="warning" message="The stay or saved issue changed. Close this review and open the current issue again." /> : null}
    <Button title={pending ? 'Link saved loan' : 'Link existing loan'} busy={write.busy} disabled={write.locked || changed || !valid || !stay.allowed_actions.link_access}
      onPress={() => { void write.run({ sourceId: stay.id, path: `${root}/stays/${encodeURIComponent(stay.id)}/access-loans`, body: { expected_revision: basis.revision, loan_id: id, return_required: required, note: note.trim() } }); }} />
    <Button title="Cancel" kind="secondary" disabled={write.locked} onPress={onClose} />
  </Section>;
}
