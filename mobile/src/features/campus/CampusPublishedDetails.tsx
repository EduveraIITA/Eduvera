import { useState } from 'react';
import { View } from 'react-native';
import type { CampusMapAsset, CampusOperationalProjection } from '../../../../packages/contracts/src/campus-operation';
import type { SceneEvidenceRecord } from '../../../../packages/contracts/src/campus-scenes/sceneEvidence.types';
import { nativeCampusPage } from '../../lib/native-campus';
import { campusDateFormatter } from '../../../../packages/contracts/src/campus-scene-records';
import { campusActivityState, campusAssetLabel, campusAssetUnavailable } from '../../../../packages/contracts/src/campus-operation-presentation';
import type { CampusPersonalDestination, CampusPersonalResponse } from '../../../../packages/contracts/src/campus-personal';
import { personalJourneyDestinations, personalJourneyPlaceTrail, personalJourneyTime } from '../../../../packages/contracts/src/campus-scenes/personalJourney';
import { isInternalHref } from '../../lib/api-policy';
import { facilitiesReportHref } from '../../lib/facilities-report-context';
import { Button, Empty, Notice, Row, Section } from '../../ui/components';
import { LabeledSwitch, ChoiceMenu, ControlButton, Facts, InfoDisclosure } from '../../ui/DomainControls';
import { DomainPages, DomainText } from '../DomainScreenSupport';
export type CampusLayerReadState = 'loading' | 'current' | 'unavailable';
export const campusSourceHref=(href:string)=>isInternalHref(href)&&(/^\/areas\//.test(href)||/^\/work(?:\/|\?|$)/.test(href));
const campusTime=(value:string,timezone:string)=>Number.isFinite(Date.parse(value))?campusDateFormatter(timezone,true).format(new Date(value)):'Time unavailable';
export function CampusAssetDetails({asset,isLamp,onNavigate,timezone='UTC',showReportAction=true,pinnedRepairId,readState='unavailable'}: {
  timezone?:string; asset:CampusMapAsset|undefined; isLamp:boolean; onNavigate(href:string):void;
  showReportAction?:boolean; pinnedRepairId?:string; readState?:CampusLayerReadState;
}) {
  return <Section title="Equipment status">{asset?<>
    {asset.repairs.filter(row=>row.id!==pinnedRepairId&&campusSourceHref(row.target_path)).map(row=><Row variant="plain" separator key={row.id} title={row.action_label} status={row.state.replaceAll('_',' ')} attentionHref={row.target_path} onPress={()=>onNavigate(row.target_path)}/>)}
    {showReportAction&&asset.reportable?<Button title="Report problem" kind="secondary" onPress={()=>onNavigate(facilitiesReportHref({holdingId:asset.holding_id,spaceId:asset.space_id}))}/>:null}
    <Facts items={[{label:'Availability',value:{available:'Available',unavailable:'Unavailable',retired:'Retired',unknown:'Not confirmed'}[asset.native_state]},{label:'Reported status',value:campusAssetLabel(asset)}]}/>
    {asset.signal.open_reports?<DomainText>{asset.signal.open_reports} open {asset.signal.open_reports===1?'report':'reports'}</DomainText>:null}
    {asset.signal.updated_at?<DomainText>Updated {campusTime(asset.signal.updated_at,timezone)}</DomainText>:null}
    <InfoDisclosure title="About this status">
      {isLamp?<DomainText>{campusAssetUnavailable(asset)?'Shown unlit because of a recorded unavailable resource or active not-working report. This is not a physical switch reading.':'Lighting is illustrative; its physical switch state is not measured.'}</DomainText>:null}
      <DomainText>Resource availability and reported problems are separate records. Reports are not verified physical measurements. Descriptions, photos and people remain private.</DomainText>
    </InfoDisclosure>
  </>:readState==='loading'?<DomainText>Loading equipment status…</DomainText>:<Notice message="Linked asset status is not confirmed. Availability is unknown."/>}</Section>;
}

/** Records for the exact selected, currently authorized map marker. Layer
 * configuration is intentionally not mixed into this inspection surface. */
export function CampusMarkerRecords({records,onNavigate}:{records:readonly SceneEvidenceRecord[];onNavigate(href:string):void}) {
  const [page,setPage]=useState(1);
  const result=nativeCampusPage(records,page);
  return <View style={{gap:4}}>
    {result.rows.map(record=><Row variant="plain" separator key={record.id} title={record.title} detail={record.detail??record.sourceLabel}
      status={record.recordedOccupancy?'Recorded occupancy':({expected:'Expected plan',observed:'Observed point',accepted:'Accepted record',unknown:'Needs review'}as const)[record.dimension]+(record.temporal==='historical'?' · Historical':'')}
      statusTone={record.dimension==='unknown'?'warning':'muted'} onPress={record.targetPath&&campusSourceHref(record.targetPath)?()=>onNavigate(record.targetPath!):undefined}/>)}
    {!result.total?<DomainText>No records are available for this marker.</DomainText>:null}
    <DomainPages page={result.page} hasMore={result.hasMore} onChange={setPage}/>
  </View>;
}
export function CampusMemberLayer({ data, layer, onSelectPlace, onNavigate, mappedPlaceIds, timezone = 'UTC', readState='unavailable' }: {
  timezone?: string; data?: CampusOperationalProjection; layer: string; mappedPlaceIds: ReadonlySet<string>; readState?: CampusLayerReadState;
  onSelectPlace(id: string): void; onNavigate(href: string): void;
}) {
  const [page, setPage] = useState(1);
  const items = data?.activities.filter(row => layer === 'live'
    ? row.layer === 'maintenance' || row.state === 'in_progress' || row.state === 'upcoming' && Date.parse(row.starts_at ?? '') <= Date.parse(data.as_of) + 24 * 3600_000
    : row.layer === layer) ?? [];
  const actual = Math.min(page, Math.max(1, Math.ceil(items.length / 8)));
  const occupancyCount=layer==='live'?data?.occupancy?.length??0:0;
  const managedCount = layer === 'live' || layer === 'maintenance' ? data?.managed_issues?.reduce((sum, row) => sum + row.open_reports, 0) ?? 0 : 0;
  return <View style={{gap:8}}>
    {!data ? readState==='loading'?<DomainText>Loading activity records…</DomainText>:<Notice message="Current layer records are unavailable. The published layout remains usable." /> : <>
      {managedCount ? <DomainText>{managedCount} open {managedCount === 1 ? 'issue' : 'issues'} in the current oversight summary. Select a map marker for the reviewed place and counts.</DomainText> : null}
      {items.slice((actual - 1) * 8, actual * 8).map(item => <View key={item.id}>
        <Row variant="plain" separator title={item.title} detail={`${campusActivityState(item)} · ${item.detail}${item.starts_at ? `\n${campusTime(item.starts_at, timezone)}` : ''}`}
          status={item.dimension === 'expected' ? 'Expected plan' : 'Accepted work record'} onPress={campusSourceHref(item.target_path) ? () => onNavigate(item.target_path) : undefined} />
        {item.space_id && mappedPlaceIds.has(item.space_id) ? <ControlButton title="Show recorded place" alignStart onPress={() => onSelectPlace(item.space_id!)} /> : null}
      </View>)}
      {occupancyCount?<DomainText>Recorded occupancy is available for {occupancyCount} residential {occupancyCount===1?'room':'rooms'}. Select a marker to open its accommodation record.</DomainText>:null}
      {!items.length && !managedCount && !occupancyCount ? <DomainText>{layer === 'live' ? 'No current or upcoming authorized activity records in this view.' : 'No authorized records in this layer.'}</DomainText> : null}
      {Object.entries(data.layer_status ?? {}).filter(([key, value]) => value.state === 'unavailable' && (layer === 'live' || key === layer || layer === 'maintenance' && key === 'assets'))
        .map(([key, value]) => <Notice key={key} tone="warning" message={value.detail ?? `${key} updates could not load.`} />)}
      <DomainPages page={actual} hasMore={actual * 8 < items.length} onChange={setPage} />
      {data.limitations.length?<InfoDisclosure title="About activity records">{data.limitations.map((item, index) => <DomainText key={index}>{item}</DomainText>)}</InfoDisclosure>:null}
    </>}
  </View>;
}
export function CampusJourneyDetails({data,item,directions,origin,origins,accessible,stale,mapped,onChoose,onLocate,onDirections,onOrigin,onAccessible,onNavigate,children}:{data:CampusPersonalResponse;item:CampusPersonalDestination|undefined;directions:boolean;origin:string;origins:Array<{id:string;name:string}>;accessible:boolean;stale:boolean;mapped:boolean;onChoose(item:CampusPersonalDestination):void;onLocate(item:CampusPersonalDestination):void;onDirections(item:CampusPersonalDestination):void;onOrigin(id:string):void;onAccessible(value:boolean):void;onNavigate(href:string):void;children?:React.ReactNode}){const items=personalJourneyDestinations(data);return <>{item?<><ChoiceMenu label="Your places and activities" value={item.id} options={items.map(row=>({value:row.id,label:`${row.title} · ${row.place_label??'Place not assigned'}`}))} onChange={id=>{const selected=items.find(row=>row.id===id);if(selected)onChoose(selected);}}/><Row title={item.title} detail={`${personalJourneyTime(item,data.timezone,data.local_date)}\n${item.place_label??'Place not assigned yet'}`} status={item.state==='in_progress'?'Scheduled now':item.state==='upcoming'?'Coming up':'Assigned to you'}/>{campusSourceHref(item.target_path)?<Button title={item.action_label} onPress={()=>onNavigate(item.target_path)}/>:null}{item.space_id?<><Button title="Show assigned place" kind="secondary" onPress={()=>onLocate(item)}/><Button title={directions?'Close activity directions':'Directions to this activity'} kind="secondary" onPress={()=>onDirections(item)}/>{!mapped?<Notice message="The assigned place is not mapped in this publication."/>:null}</>:null}{directions?<><Notice message={stale?'The activity or its place changed. Choose a start again to refresh directions.':'Choose a start; a scheduled place is an expectation, not a tracked location.'}/><ChoiceMenu label="Activity walk starts from" value={origin} options={[{value:'',label:'Choose a reviewed gate or place'},...origins.map(row=>({value:row.id,label:row.name}))]} onChange={onOrigin}/><LabeledSwitch label="Step-free paths only" value={accessible} onChange={onAccessible}/>{children}</>:null}</>:<Empty title="No current campus activities assigned" message="Explore the published campus. This does not mean the campus is empty."/>}{data.limitations.length?<InfoDisclosure title="About this campus day">{data.limitations.map((text,index)=><DomainText key={index}>{text}</DomainText>)}</InfoDisclosure>:null}</>;}

export function CampusPersonalPlaceActivities({data,spaceId,onNavigate}:{data:CampusPersonalResponse;spaceId:string;onNavigate(href:string):void}) {
  const place=data.places.find(row=>row.id===spaceId);
  const items=personalJourneyDestinations(data).filter(item=>personalJourneyPlaceTrail(data.places,item.space_id).some(parent=>parent.id===spaceId)).sort((a,b)=>(a.starts_at??'9999').localeCompare(b.starts_at??'9999'));
  if(!place)return null;
  if(!items.length)return null;
  const rows=(values:typeof items)=>values.map(item=><Row variant="plain" separator key={item.id} title={item.title}
    detail={`${personalJourneyTime(item,data.timezone,data.local_date)}${item.space_id!==spaceId&&item.place_label?` · ${item.place_label}`:''}`}
    status={item.dimension==='expected'?'Expected plan':'Assigned work'} onPress={campusSourceHref(item.target_path)?()=>onNavigate(item.target_path):undefined}/>);
  return <Section title="Your activity here">{rows(items.slice(0,2))}{items.length>2?<InfoDisclosure title={`More activities · ${items.length-2}`}>{rows(items.slice(2))}</InfoDisclosure>:null}</Section>;
}
