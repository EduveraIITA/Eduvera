import { workspaceDateLabel } from '../lib/workspace-labels';
import { hostelEligibilityBody, hostelEligibilityDraft } from '../lib/hostel-eligibility';
import { HostelEligibilityFields } from './HostelEligibilityFields';
import { roomExamSetupBody } from '../lib/room-exam-setup';
import { RoomExamSetupFields } from './RoomExamSetupFields';
import { equipmentCatalogueRows } from '../lib/equipment-details';
import { CampusSetupCsv } from './CampusSetupCsv';
import { setupCsvAccepted, setupCsvPath, setupCsvRefreshPath } from '../lib/setup-csv';
import { CampusPlaceHierarchy } from './CampusPlaceHierarchy';
import { campusPolicyHref } from '../lib/campus-policy-route';
import { campusPlaceAncestors, campusPlaceLabel, campusPlaceTypeLabel } from '../lib/campus-place-label';
import { DiscardRetainedSetupWrite } from './DiscardRetainedSetupWrite';
import { generatedPlaceCode, placeCodeLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { isCampusHomeRoomKind, type CampusObservationSource, type CampusSpace, type InstitutionCampus, type InstitutionSetup } from '../../../packages/contracts/src/institution';
import { diningInput } from '../../../packages/contracts/src/dining-time';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, getApiOrigin } from '../lib/api';
import { campusReadiness, campusTopologyResultPath, confirmSourceReceipt, isSourceReceiptAction, currentCampusTopology, topologyCampusBody, topologyPlacementBody, topologySourceBody, topologySpaceBody } from '../lib/campus-topology';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useApi } from '../lib/query';
import { useOperationContext } from '../lib/use-operation-context';
import { useOperationClock } from '../lib/use-operation-clock';
import { canonicalSpaceKinds } from '../lib/canonical-space';
import { Alert } from '../ui/Alert';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { LabeledSwitch, ChoiceMenu, ControlButton, Disclosure, Facts, SegmentedControl } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { Empty, Field, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { NativePlaceCreate } from './CanonicalSpaceCreate';
import { ResourceTopologyEditor, type ResourceTypeImportResult } from './ResourceCatalog';
import { DomainPages, DomainText } from './ResourcesScreen';

type Props={href:string;onNavigate(href:string):void;initialCampusId?:string};
type Editor={kind:'campus'|'space'|'type'|'holding'|'class'|'staff'|'source';id?:string};
type Write=ReturnType<typeof useNativePendingAction<InstitutionSetup>>;
const label=(value:string)=>value.replaceAll('_',' ').replace(/^./,s=>s.toUpperCase());
const topologySections = ['places', 'equipment', 'classes', 'people', 'sources'] as const;
const classes = (row: InstitutionSetup['classes'][number]) =>
  [row.cohort_kind === 'coaching_batch' ? '' : 'Class', row.grade, row.section, '·', row.academic_year].filter(Boolean).join(' ');
export function CampusTopologyScreen(props:Props){const session=useSession();return <Page avoidDockOverlap title="Campus setup" subtitle="Institution locations, equipment and sources"><ScreenBack title="Back to institution setup" fallbackHref="/more/setup/institution"/>{session.schoolId?<NativeCampusTopology {...props} schoolId={session.schoolId}/>:<Empty title="Choose a campus"/>}</Page>;}
export function NativeCampusTopology(props:Props&{schoolId:string}){const session=useSession();if(session.schoolId!==props.schoolId||!session.user||session.environment.unavailable)return <Empty title="Confirm your current campus environment"/>;return <TopologyWorkspace key={`${session.scopeKey}:${props.initialCampusId??''}`} {...props}/>;}
function TopologyWorkspace({href,onNavigate,schoolId,initialCampusId}:Props&{schoolId:string}){
 const params=new URLSearchParams(href.split('?')[1]??'');
 const classId=params.getAll('class_id').length===1?params.get('class_id'):null;
 const initialSection=topologySections.find(section=>section===params.get('section'))??'places';
 const [unplacedOnly,setUnplacedOnly]=useState(params.get('placement')==='unassigned');
 const importParam=params.getAll('csv').length===1?params.get('csv'):null;
 const importKind=importParam==='spaces'||importParam==='equipment'?importParam:null;
 const [importCount,setImportCount]=useState<number>();
 const [resourceTypeImport, setResourceTypeImport] = useState<ResourceTypeImportResult>();

 const session=useSession(),root=`/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`,query=useApi<InstitutionSetup>(root),client=useQueryClient(),capture=useOperationContext(root),[campus,setCampus]=useState(initialCampusId??params.get('campus_id')??''),[view,setView]=useState<string>(initialSection),[editor,setEditor]=useState<Editor|null>(classId?{kind:'class',id:classId}:null),[createSpace,setCreateSpace]=useState(false),[initialParent,setInitialParent]=useState<string|undefined>(),[search,setSearch]=useState(''),[page,setPage]=useState(1),[saved,setSaved]=useState(0),[error,setError]=useState('');
 const [expandedPlaces,setExpandedPlaces]=useState<ReadonlySet<string>>(()=>new Set());
 const expandPlace=(id:string,open:boolean)=>setExpandedPlaces(previous=>{
   const next=new Set(previous);
   if(open)next.add(id);else next.delete(id);
   return next;
 });
 const revealSavedPlace=(space:CampusSpace, catalogue:InstitutionSetup)=>{
   const ancestors=campusPlaceAncestors(space,catalogue.spaces);
   setExpandedPlaces(previous=>new Set([...previous,...ancestors.map(place=>place.id)]));
   setCampus(space.campus_id);
   setView('places');
   setSearch('');
 };
 const refreshIdentity=useRef(false);
 const write=useNativePendingAction<InstitutionSetup>({captureOperation: capture, scope:{actorId:session.user!.id,schoolId,mode:session.environment.mode,namespaceId:session.environment.namespace_id??null,origin:getApiOrigin()},domain:'resources',ownerHref:href,refreshPath:root,resolveRefreshPath:(value,action)=>action.source?.kind==='setup_csv_import'
  ?setupCsvRefreshPath(value,action):isSourceReceiptAction(action)?confirmSourceReceipt(value,action):campusTopologyResultPath(value,action),accepted:async(value,assertCurrent,action)=>{
   const imported=action.source?.kind==='setup_csv_import'?setupCsvAccepted(value,action):null;
   const sourceReceipt=isSourceReceiptAction(action);
   if(sourceReceipt)confirmSourceReceipt(value,action);
   assertCurrent();
   const latest=currentCampusTopology(imported||sourceReceipt?await apiFetch<InstitutionSetup>(root):value,schoolId);
   assertCurrent();
   await client.invalidateQueries({queryKey:['campus',session.scopeKey],refetchType:'none'});
   assertCurrent();
   client.setQueryData(['campus',session.scopeKey,root],latest);
   if(imported?.kind==='resource_types') {
     setResourceTypeImport({ commandId: action.clientId, count: imported.count });
     return;
   }
   if(imported)setImportCount(imported.count);
   if(action.source?.kind==='campus_creation'&&action.payload.kind==='json'&&!initialCampusId){
     const code=JSON.parse(action.payload.body).code,created=latest.campuses.find(row=>row.code===code);
     if(created){setCampus(created.id);setPage(1);setSearch('');refreshIdentity.current=true;}
   }
   if(action.source?.kind==='campus_creation'||action.source?.kind==='topology_campus')refreshIdentity.current=true;
   setSaved(v=>v+1);
 }});
 const lastSaved=useRef(saved);useEffect(()=>{if(lastSaved.current!==saved&&!write.busy&&!write.action){lastSaved.current=saved;setEditor(null);setError('');if(refreshIdentity.current){refreshIdentity.current=false;void session.refresh().then(()=>client.invalidateQueries({queryKey:['campus',session.scopeKey,'/api/v1/workspace']}));}}},[saved,write.busy,write.action]);
 useScreenExitGuard({blocked:write.busy});
 const data=query.data&&!query.error?query.data:null;let malformed='';if(data)try{currentCampusTopology(data,schoolId);}catch(cause){malformed=cause instanceof Error?cause.message:'Campus setup unavailable.';}
 const reload=async()=>{const assertCurrent=capture();const result=await query.refetch({throwOnError:true});assertCurrent();if(!result.data)throw new Error('The current campus setup is unavailable.');return currentCampusTopology(result.data,schoolId);};
 if(query.isPending)return <Loading/>;if(!data||query.error||malformed)return <Empty title="Campus setup unavailable" message={query.error?.message||malformed} onRetry={()=>void query.refetch()}/>;
 const selected=campus?data.campuses.find(c=>c.id===campus):data.campuses.find(c=>c.is_primary)??data.campuses[0],campusId=selected?.id??'',active=data.campuses.filter(c=>c.status==='active'),locked=write.locked;
 const statusAction=async(source:CampusObservationSource,status:'active'|'suspended'|'revoked')=>{if(locked)return;setError('');try{const assertCurrent=capture(),fresh=await reload();assertCurrent();const current=fresh.observation_sources.find(s=>s.id===source.id&&s.revision===source.revision&&s.status===source.status);if(!current||!(current.status==='active'&&status==='suspended'||current.status==='suspended'&&['active','revoked'].includes(status)))throw new Error('This source changed. Review its exact current status.');await write.run({endpoint:`${root}observation-sources/${source.id}/status/`,method:'PATCH',serverKey:fresh.supports_source_receipts?'command_id':null,replayPolicy:fresh.supports_source_receipts?'same_request':'inspect_only',body:{expected_revision:source.revision,status},source:{kind:'topology_source_status',sourceId:source.id,revision:source.revision}});}catch(cause){setError(cause instanceof Error?cause.message:'The source status could not be reviewed.');}};
 const feedback=<>{resourceTypeImport&&!editor&&!write.busy&&!write.action?<Notice tone="success" message={`${resourceTypeImport.count} resource ${resourceTypeImport.count===1?'type':'types'} imported.`}/>:null}{error||write.error?<Notice tone="warning" message={error||write.error}/>:null}{!createSpace?<DiscardRetainedSetupWrite writer={write}/>:null}{write.resumeHref?<ControlButton title="Open the retained Resources action" onPress={()=>onNavigate(write.resumeHref!)}/>:write.action?<><Notice message={write.action.replayPolicy==='inspect_only'?write.canDiscardSetup ? 'Discard the retained request or refresh its saved record if it already completed.' : 'Inspect current setup before continuing with this earlier save.':'The exact original request is retained, including its request key.'}/><ControlButton title={write.action.source?.kind==='canonical_space_creation'?'Recover in the original place creator':write.action.phase==='accepted'?'Refresh saved campus setup':write.action.replayPolicy==='same_request'?'Recover identical original request':'Inspect current campus setup'} busy={write.busy} onPress={()=>{if(write.action?.source?.kind==='canonical_space_creation')setCreateSpace(true);else void write.recover();}}/></>:null}</>;
 if(importKind&&selected&&(data.supports_setup_csv||write.action?.source?.kind==='setup_csv_import')){
   const backHref='/more/setup/institution/campus?'+new URLSearchParams({campus_id:campusId,section:importKind==='equipment'?'equipment':'places'});
   return <>{feedback}<CampusSetupCsv kind={importKind} campus={selected} data={data} count={!write.action&&!write.busy?importCount:undefined}
     locked={locked||!data.supports_setup_csv} busy={write.busy} retained={!!write.action} capture={capture}
     onClose={()=>onNavigate(backHref)} backHref={backHref} onSave={value=>{
       void write.run({endpoint:setupCsvPath(schoolId),body:{...value,campus_id:campusId},serverKey:'command_id',
         replayPolicy:'same_request',source:{kind:'setup_csv_import',sourceId:campusId,revision:0}});
     }}/></>;
 }
 if(createSpace)return <>{feedback}<NativePlaceCreate returnTitle="Back to campus setup" href={href} initialCampusId={campusId||undefined}
   initialParentId={initialParent} allowRepeat disabled={write.busy}
   onClose={()=>{setCreateSpace(false);setInitialParent(undefined);}}
   onRepeatSaved={space=>{const current=client.getQueryData<InstitutionSetup>(['campus',session.scopeKey,root]);if(current)revealSavedPlace(space,current);}}
   onCreated={space=>{void(async()=>{try{
     const assertCurrent=capture(),fresh=await reload();
     assertCurrent();
     revealSavedPlace(space,fresh);
     setCreateSpace(false);setInitialParent(undefined);setEditor(null);
   }catch(cause){setError(cause instanceof Error?cause.message:'The created place could not be refreshed.');}})();}}/></>;

 const placementQueue=unplacedOnly&&(view==='classes'||view==='people');
 if(editor)return <>{feedback}{editor.kind==='type'||editor.kind==='holding'?<ResourceTopologyEditor key={`${editor.kind}:${editor.id??'new'}`} mode={editor.kind} id={editor.id} setupRoot={root} catalogue={data} write={write} locked={locked} saved={saved} resourceTypeImport={resourceTypeImport} initialCampusId={campusId} onReload={async()=>{await reload();}} onClose={()=>setEditor(null)}/>:<TopologyRecordEditor key={`${editor.kind}:${editor.id??'new'}`} editor={editor} data={data} campusId={placementQueue&&active.length!==1?'':campusId} root={root} write={write} reload={reload} onClose={()=>setEditor(null)}/>}</>;
 if(campus&&!selected)return <>{feedback}<Empty title="This exact campus is unavailable" message="Choose an existing campus to continue."/><ChoiceMenu label="Campus" value="" options={[{value:'',label:'Choose campus'},...data.campuses.map(c=>({value:c.id,label:c.name}))]} onChange={setCampus}/></>;
 if(!selected)return <>{feedback}<Notice message="Add the smallest named campus location that people need. Buildings, rooms and equipment can be added as needed."/><ControlButton title="Add first campus" kind="primary" disabled={locked} onPress={()=>setEditor({kind:'campus'})}/><ControlButton title="Add first named place" disabled={locked} onPress={()=>{setInitialParent(undefined);setCreateSpace(true);}}/></>;
 const localSpaces=data.spaces.filter(s=>s.campus_id===campusId),holdings=data.holdings.filter(h=>h.campus_id===campusId);
 const unplaced=placementQueue?campusReadiness(data):null;
 const localClasses=unplaced?.unplacedClasses??data.classes.filter(c=>c.campus_id===campusId||!c.campus_id);
 const staff=unplaced?.unplacedStaff??data.staff.filter(s=>s.campus_id===campusId||!s.campus_id);
 const spacesById=new Map(data.spaces.map(space=>[space.id,space]));
 const classRoomCaption=(cohort:InstitutionSetup['classes'][number])=>{
   const room=cohort.home_space_id?spacesById.get(cohort.home_space_id):undefined;
   return room?campusPlaceLabel(room,data.spaces,data.campuses):cohort.home_space_name??'No fixed room';
 };
 const filter=(v:string)=>v.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
 const equipmentRows = view === 'equipment' ? equipmentCatalogueRows(data, holdings, search) : [];
 const filtered=view==='equipment'?equipmentRows
   :view==='classes'?localClasses.filter(c=>filter(`${classes(c)} ${c.home_space_id?classRoomCaption(c):''}`))
   :view==='people'?staff.filter(s=>filter(`${s.first_name} ${s.last_name} ${s.staff_code}`))
   :data.observation_sources.filter(s=>filter(`${s.label} ${s.external_ref}`));
 const pages=Math.max(1,Math.ceil(filtered.length/10)),currentPage=Math.min(page,pages);
 return <>{feedback}{!placementQueue?<><ChoiceMenu label="Campus" value={campusId} options={data.campuses.map(c=>({value:c.id,label:`${c.name}${c.is_primary?' · Primary':''}${c.status==='inactive'?' · Inactive':''}`}))} disabled={locked||!!initialCampusId} onChange={value=>{setCampus(value);setPage(1);setSearch('');}}/><Facts items={[{label:'Campus',value:`${selected.name} · ${selected.code}`},{label:'Type',value:label(selected.campus_type)},{label:'Timezone',value:selected.timezone}]}/><View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}><ControlButton title="Edit campus" disabled={locked} onPress={()=>setEditor({kind:'campus',id:campusId})}/><ControlButton title="Add campus" disabled={locked} onPress={()=>setEditor({kind:'campus'})}/>{selected.status==='active'?<ControlButton title="Campus rules" disabled={locked} onPress={()=>onNavigate(campusPolicyHref({campusId}))}/>:null}</View>
 <SegmentedControl minimumOptionWidth={112} label="Campus setup sections" value={view} options={[{value:'places',label:'Places',count:localSpaces.length},{value:'equipment',label:'Equipment',count:holdings.length},{value:'classes',label:'Classes'},{value:'people',label:'People'},{value:'sources',label:'Sources'}]} disabled={locked} onChange={value=>{setView(value);setUnplacedOnly(false);setPage(1);setSearch('');}}/></>:null}
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{view==='places'?<ControlButton title="Add place" kind="primary" disabled={locked||selected.status!=='active'} onPress={()=>{setInitialParent(undefined);setCreateSpace(true);}}/>:view==='equipment'?<>{data.resource_types.some(t=>t.is_active)?<><ControlButton title="Add equipment" kind="primary" disabled={locked||!active.length} onPress={()=>setEditor({kind:'holding'})}/><ControlButton title="Add resource type" disabled={locked} onPress={()=>setEditor({kind:'type'})}/></>:<><Notice message="Create a resource type first to choose how this equipment is tracked."/><ControlButton title="Create a resource type first" kind="primary" disabled={locked} onPress={()=>setEditor({kind:'type'})}/></>}</>:view==='sources'?<ControlButton title="Approve device or connection" kind="primary" disabled={locked} onPress={()=>setEditor({kind:'source'})}/>:null}</View>
 {data.supports_setup_csv&&selected.status==='active'&&(view==='places'||view==='equipment'&&data.resource_types.some(type=>type.is_active))
   ?<ControlButton title={view==='places'?'Import spaces CSV':'Import equipment CSV'} disabled={locked}
     onPress={()=>{setImportCount(undefined);onNavigate('/more/setup/institution/campus?'+new URLSearchParams({
       campus_id:campusId,csv:view==='places'?'spaces':'equipment',
     }));}}/>:null}
 {placementQueue?<ControlButton title="Browse campus records" disabled={locked} onPress={()=>{setUnplacedOnly(false);setPage(1);}}/>:null}
 <SearchField variant="pill" label="Find in this section" placeholder={view==='places'?'Name, type or code':view==='equipment'?'Name, tag, serial number or location':view==='classes'?'Class, home room or code':'Name'} value={search} onChangeText={value=>{setSearch(value);setPage(1);}} disabled={locked}/>
 <Section title={placementQueue?(view==='people'?'Staff without a campus':'Classes without a campus'):({places:'Buildings & spaces',equipment:'Equipment',classes:'Class locations',people:'Staff campus',sources:'Devices & connections'}[view]??'Campus')}>{view==='places'?<CampusPlaceHierarchy places={localSpaces} search={search} locked={locked} expanded={expandedPlaces} onExpand={expandPlace}
   onEdit={id=>setEditor({kind:'space',id})} onAddChild={id=>{setInitialParent(id);setCreateSpace(true);}}/>
 :<>{filtered.slice((currentPage-1)*10,currentPage*10).map(item=>view==='equipment'?(()=>{const { item: h, detail } = item as typeof equipmentRows[number];return <Row key={h.id} title={h.name} detail={detail} status={workspaceStatusLabel(h.state)} onPress={locked?undefined:()=>setEditor({kind:'holding',id:h.id})}/>;})():view==='classes'?(()=>{const c=item as InstitutionSetup['classes'][number];return <Row key={c.id} title={classes(c)} detail={classRoomCaption(c)} status={c.home_space_available===false?'Home room needs review':undefined} statusTone={c.home_space_available===false?'warning':undefined} onPress={locked?undefined:()=>setEditor({kind:'class',id:c.id})}/>;})():view==='people'?(()=>{const s=item as InstitutionSetup['staff'][number];return <Row key={s.id} title={`${s.first_name} ${s.last_name}`} detail={`${s.designation||s.staff_code} · ${s.campus_id?data.campuses.find(c=>c.id===s.campus_id)?.name??'Saved campus':'Not placed'}`} onPress={locked?undefined:()=>setEditor({kind:'staff',id:s.id})}/>;})():(()=>{const s=item as CampusObservationSource;return <Row key={s.id} title={s.label} detail={`${s.external_ref}\n${s.capabilities.map(c=>c==='observe:attendance.capture'?'Attendance evidence':'Gate movements').join(' · ')} · ${s.scope_label??'Institution-wide'}`} status={s.status}><View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{s.status==='active'?<ControlButton title="Pause source" disabled={locked} onPress={()=>void statusAction(s,'suspended')}/>:s.status==='suspended'?<><ControlButton title="Resume source" disabled={locked} onPress={()=>void statusAction(s,'active')}/><ControlButton title="Revoke source" kind="danger" disabled={locked} onPress={()=>Alert.alert('Permanently revoke this source?',s.label,[{text:'Keep paused',style:'cancel'},{text:'Revoke',style:'destructive',onPress:()=>void statusAction(s,'revoked')}])}/></>:null}</View></Row>;})())}{!filtered.length?<Empty title={placementQueue&&!search.trim()?'All records here have a campus':'No matching records'}/>:null}<DomainPages page={currentPage} hasMore={currentPage<pages} onChange={setPage} disabled={locked}/></>}</Section>
 {view==='equipment'?<Disclosure title={`Resource types · ${data.resource_types.length}`}>{data.resource_types.map(t=><Row key={t.id} title={t.name} detail={`${t.code} · ${t.tracking_mode==='pooled'?'Pooled quantity':'Individual tags'} · ${t.unit_label}`} status={t.is_active?'Active':'Inactive'} onPress={locked?undefined:()=>setEditor({kind:'type',id:t.id})}/>)}</Disclosure>:null}
 <Disclosure title="Readiness & recent activity">{data.readiness.map(r=><Row key={r.key} title={r.label} detail={r.detail} status={r.complete?'Ready':'To review'}/>)}{data.activity.slice(0,10).map(a=><Row key={`${a.kind}:${a.id}`} title={a.subject_label??label(a.action)} detail={`${a.actor_label} · ${workspaceDateLabel(a.occurred_at,{timeZone:data.school.timezone,time:true})}`} status={label(a.state)}/>)}</Disclosure>
 {data.signals.length?<Disclosure title={`Signals to review · ${data.signals.length}`}><Notice message="These signals suggest cross-checks. They do not change attendance or prove absence."/>{data.signals.map(s=><Row key={s.id} title={s.person_label} detail={`${s.class_label} · ${s.activity_label}\nLast gate record: ${s.gate_label} · ${workspaceDateLabel(s.gate_observed_at,{timeZone:data.school.timezone,time:true})}`} status="Needs review" onPress={()=>onNavigate(s.owner==='attendance'?'/areas/attendance/coordination':'/areas/in-out/manage')}/>)}</Disclosure>:null}</>;
}
function TopologyRecordEditor({editor,data,campusId,root,write,reload,onClose}:{editor:Exclude<Editor,{kind:'type'|'holding'}>;data:InstitutionSetup;campusId:string;root:string;write:Write;reload():Promise<InstitutionSetup>;onClose():void}){
 const campusRow=editor.kind==='campus'?data.campuses.find(c=>c.id===editor.id):undefined,spaceRow=editor.kind==='space'?data.spaces.find(s=>s.id===editor.id):undefined,classRow=editor.kind==='class'?data.classes.find(c=>c.id===editor.id):undefined,staffRow=editor.kind==='staff'?data.staff.find(s=>s.id===editor.id):undefined,sourceRecord=campusRow??spaceRow??classRow??staffRow;
 const savedPlacementCampus=classRow?.campus_id??staffRow?.campus_id;
 const placementCampus=data.campuses.some(campus=>campus.id===savedPlacementCampus&&campus.status==='active')?savedPlacementCampus:campusId;
 const [reviewed,setReviewed]=useState(sourceRecord),initial=useRef({eligibility:hostelEligibilityDraft(spaceRow?.attributes?.hostel_eligibility),name:campusRow?.name??spaceRow?.name??'',code:campusRow?.code??spaceRow?.code??'',campus:spaceRow?.campus_id??placementCampus??'',parent:campusRow?.parent_campus_id??spaceRow?.parent_space_id??'',kind:campusRow?.campus_type??spaceRow?.kind??(editor.kind==='campus'&&!data.campuses.some(campus=>campus.campus_type==='main')?'main':'branch'),status:campusRow?.status??spaceRow?.status??'active',primary:campusRow?.is_primary??(editor.kind==='campus'&&data.campuses.length===0),address:campusRow?.address_line??'',city:campusRow?.city??'',state:campusRow?.state??'',postal:campusRow?.postal_code??'',timezone:campusRow?.timezone??data.school.timezone,capacity:spaceRow?.capacity?String(spaceRow.capacity):'',examSeats:String(spaceRow?.exam_capacity??''),avNotes:spaceRow?.av_notes??'',accessible:spaceRow?.is_accessible??false,bookable:spaceRow?.is_bookable??false,space:classRow?.home_space_id??'',date:'',sourceKind:'device',externalRef:'',capability:'observe:gate.movement',scope:'campus',confirmed:false}),[form,setForm]=useState(initial.current),[error,setError]=useState(''),[preparing,setPreparing]=useState(false),pending=useRef(false),clock=useOperationClock(`${root}:${editor.kind}:${editor.id??'new'}`),capture=useOperationContext(`${root}:${editor.kind}:${editor.id??'new'}`);
 const update=<K extends keyof typeof form>(key:K,value:typeof form[K])=>setForm(v=>({...v,[key]:value}));
 const placementZone=data.campuses.find(campus=>campus.id===form.campus)?.timezone??data.school.timezone;
 const manualDate=useRef(false);
 let today='';try{if(clock.now)today=diningInput(clock.now,placementZone).slice(0,10);}catch{}
 useEffect(()=>{
   if(!today||manualDate.current)return;
   initial.current={...initial.current,date:today};
   setForm(value=>value.date===today?value:{...value,date:today});
 },[today]);
 const fingerprint=(record:typeof sourceRecord)=>JSON.stringify(record&&('class_revision'in record?{id:record.id,revision:record.placement_revision,placement:record.placement_id,date:record.effective_from}:'staff_code'in record?{id:record.id,revision:record.assignment_revision,assignment:record.assignment_id,date:record.effective_from}:{id:record.id,revision:record.revision})),changed=!!editor.id&&fingerprint(sourceRecord)!==fingerprint(reviewed),dirty=JSON.stringify(form)!==JSON.stringify(initial.current),locked=write.locked||preparing;
 useScreenExitGuard({blocked:write.busy||preparing,dirty:dirty&&!write.action,onLeave:onClose});
 const save=async(reviewOnly=false)=>{if(locked||pending.current)return;pending.current=true;setPreparing(true);setError('');try{const assertCurrent=capture(),fresh=await reload();assertCurrent();const record=editor.kind==='campus'?fresh.campuses.find(c=>c.id===editor.id):editor.kind==='space'?fresh.spaces.find(s=>s.id===editor.id):editor.kind==='class'?fresh.classes.find(c=>c.id===editor.id):editor.kind==='staff'?fresh.staff.find(s=>s.id===editor.id):undefined;if(reviewOnly){if(editor.id&&!record)throw new Error('This exact record is no longer available.');setReviewed(record);return;}if(editor.id&&(!record||fingerprint(record)!==fingerprint(reviewed)))throw new Error('This exact source changed. Your entries are kept; review its current version.');let body:Record<string,unknown>,path='',method:'POST'|'PATCH'='POST',kind='',revision=0;
 if(editor.kind==='campus'){const current=record as InstitutionCampus|undefined;body=topologyCampusBody(fresh,current,{name:form.name,code:form.code,type:form.kind,status:form.status,primary:form.primary,parent:form.parent,address:form.address,city:form.city,state:form.state,postal:form.postal,timezone:form.timezone});path=`${root}campuses/${editor.id?`${editor.id}/`:''}`;method=editor.id?'PATCH':'POST';kind=editor.id?'topology_campus':'campus_creation';revision=current?.revision??0;}
 else if(editor.kind==='space'){const current=record as CampusSpace;body = {
   ...topologySpaceBody(fresh,current,{campus:form.campus,parent:form.parent,name:form.name,code:form.code,kind:form.kind,capacity:form.capacity,accessible:form.accessible,bookable:form.bookable,status:form.status}),
   ...roomExamSetupBody(fresh.supports_room_exam_setup,
       { exam_capacity: initial.current.examSeats ? Number(initial.current.examSeats) : null, av_notes: initial.current.avNotes || null },
       form, form.capacity, current),
   ...hostelEligibilityBody(fresh.supports_hostel_eligibility,form.kind,form.eligibility,current.attributes?.hostel_eligibility),
 };path=`${root}spaces/${current.id}/`;method='PATCH';kind='topology_space';revision=current.revision;}
 else if(editor.kind==='class'||editor.kind==='staff'){const currentRevision=editor.kind==='class'?(record as InstitutionSetup['classes'][number]).placement_revision:(record as InstitutionSetup['staff'][number]).assignment_revision;body=topologyPlacementBody(fresh,editor.kind,editor.id!,currentRevision,{campus:form.campus,space:form.space,date:form.date});path=`${root}${editor.kind==='class'?'classes':'staff'}/${editor.id}/${editor.kind==='class'?'location':'campus'}/`;method=editor.kind==='class'?'PATCH':'POST';kind=`topology_${editor.kind}_placement`;revision=currentRevision??0;}
 else{body=topologySourceBody(fresh,{kind:form.sourceKind,label:form.name,externalRef:form.externalRef,capability:form.capability,scope:form.scope,campus:form.campus,space:form.space,confirmed:form.confirmed});path=`${root}observation-sources/`;kind='topology_source_registration';}
 const sourceReceipt=editor.kind==='source'&&fresh.supports_source_receipts;
 assertCurrent();await write.run({endpoint:path,method,body,serverKey:sourceReceipt?'command_id':null,replayPolicy:sourceReceipt?'same_request':'inspect_only',source:{kind,sourceId:editor.id??data.school.id,revision}});
 }catch(cause){setError(cause instanceof Error?cause.message:'The campus change could not be reviewed.');}finally{pending.current=false;setPreparing(false);}};
 const selectedCampuses=data.campuses.filter(c=>c.status==='active'||c.id===spaceRow?.campus_id),places=data.spaces.filter(s=>s.campus_id===form.campus&&(s.status==='active'||s.id===spaceRow?.parent_space_id)&&s.id!==spaceRow?.id),title=editor.kind==='campus'?`${editor.id?'Edit':'Add'} campus`:editor.kind==='space'?'Edit campus place':editor.kind==='class'?`Place ${classRow?classes(classRow):'class'}`:editor.kind==='staff'?`Place ${staffRow?`${staffRow.first_name} ${staffRow.last_name}`:'staff member'}`:'Approve device or connection';
 const physicalCampus=data.campuses.some(c=>c.id===form.campus&&c.campus_type!=='virtual');
 const homeRooms=physicalCampus?places.filter(space=>isCampusHomeRoomKind(space.kind)):[];
 const selectedHomeRoom=homeRooms.find(space=>space.id===form.space);
 if(editor.id&&!sourceRecord)return <Empty title="This exact campus record is unavailable"/>;
 return <Section title={title}><ScreenBack title="Back to campus setup" priority={10} onPress={onClose}/>{changed?<Notice tone="warning" message="The source changed. Entries are kept; review the current record before saving."/>:null}
 {editor.kind==='campus'?<><Field label="Campus name" value={form.name} onChangeText={v=>update('name',v)} maxLength={160} editable={!locked}/><Field label="Unique campus code" value={form.code} onChangeText={v=>update('code',v)} autoCapitalize="characters" maxLength={32} editable={!locked}/><ChoiceMenu showLabel label="Campus type" value={form.kind} options={['main','branch','learning_centre','virtual'].map(v=>({value:v,label:label(v)}))} disabled={locked} onChange={v=>update('kind',v as typeof form.kind)}/><ChoiceMenu showLabel label="Parent campus · optional" value={form.parent} options={[{value:'',label:'Top level'},...data.campuses.filter(c=>c.id!==editor.id).map(c=>({value:c.id,label:c.name}))]} disabled={locked} onChange={v=>update('parent',v)}/><LabeledSwitch label="Primary campus" value={form.primary} onChange={v=>update('primary',v)} disabled={locked}/><Field label="Timezone" value={form.timezone} onChangeText={v=>update('timezone',v)} maxLength={80} editable={!locked} autoCapitalize="none"/><Disclosure title="Address · optional"><Field label="Address" value={form.address} onChangeText={v=>update('address',v)} maxLength={240} editable={!locked}/><Field label="City" value={form.city} onChangeText={v=>update('city',v)} maxLength={100} editable={!locked}/><Field label="State" value={form.state} onChangeText={v=>update('state',v)} maxLength={100} editable={!locked}/><Field label="Postal code" value={form.postal} onChangeText={v=>update('postal',v)} maxLength={16} editable={!locked}/></Disclosure></>:editor.kind==='space'?<><ChoiceMenu label="Campus" value={form.campus} options={selectedCampuses.map(c=>({value:c.id,label:c.name}))} disabled={locked} onChange={v=>{update('campus',v);update('parent','');}}/><Field label="Place name" value={form.name} onChangeText={v=>update('name',v)} maxLength={160} editable={!locked}/><Field label="Unique place code" value={form.code === spaceRow?.code && generatedPlaceCode(form.code) ? '' : form.code} placeholder={form.code === spaceRow?.code && generatedPlaceCode(form.code) ? placeCodeLabel(form.code) : undefined} onChangeText={v=>update('code',v)} autoCapitalize="characters" maxLength={40} editable={!locked}/><ChoiceMenu showLabel label="Place type" value={form.kind} options={canonicalSpaceKinds.map(v=>({value:v,label:campusPlaceTypeLabel(v)}))} disabled={locked} onChange={v=>update('kind',v as typeof form.kind)}/><ChoiceMenu showLabel label="Inside (optional)" value={form.parent} options={[{value:'',label:'Directly in campus'},...places.map(s=>({value:s.id,label:campusPlaceLabel(s,data.spaces)}))]} disabled={locked} onChange={v=>update('parent',v)}/><Notice message="This records the actual place hierarchy. A campus drawing does not create this relationship."/><Disclosure title="Capacity and access · optional"><Field label="Capacity" value={form.capacity} onChangeText={v=>update('capacity',v)} keyboardType="number-pad" editable={!locked}/><LabeledSwitch label="Accessible space" value={form.accessible} onChange={v=>update('accessible',v)} disabled={locked}/><LabeledSwitch label="Can be booked" value={form.bookable} onChange={v=>update('bookable',v)} disabled={locked}/></Disclosure>
 {(data.supports_room_exam_setup || form.examSeats || form.avNotes) ? <RoomExamSetupFields examSeats={form.examSeats} avNotes={form.avNotes}
   disabled={locked} onExamSeats={value=>update('examSeats',value)} onAvNotes={value=>update('avNotes',value)} /> : null}
 {form.kind==='hostel'&&data.supports_hostel_eligibility?<HostelEligibilityFields value={form.eligibility} onChange={value=>update('eligibility',value)} disabled={locked}/>:null}
 </>:editor.kind==='class'||editor.kind==='staff'?<><ChoiceMenu showLabel label="Campus" value={form.campus} options={[{value:'',label:'Choose active campus'},...data.campuses.filter(c=>c.status==='active').map(c=>({value:c.id,label:c.name}))]} disabled={locked} onChange={v=>{update('campus',v);update('space','');}}/>{editor.kind==='class'?<>
   <ChoiceMenu showLabel label="Home room (optional)" value={form.space}
     options={[{value:'',label:'No fixed room'},...homeRooms.map(space=>({value:space.id,label:campusPlaceLabel(space,data.spaces)}))]}
     disabled={locked} onChange={value=>update('space',value)}/>
   {Platform.OS==='web'&&selectedHomeRoom?<DomainText>{campusPlaceLabel(selectedHomeRoom,data.spaces,data.campuses)}</DomainText>:null}
   {form.space&&!selectedHomeRoom?<Notice tone="warning" message="The saved room is outside the current choices. Choose an eligible room or select No fixed room."/>:null}
 </>:null}<TemporalField label="Effective from" mode="date" value={form.date} onChange={v=>{manualDate.current=true;update('date',v);}} disabled={locked||!today}/><Notice message={editor.kind==='class'?'Scheduled sessions may use other rooms. Earlier placements stay in history.':'This records the person’s primary campus. Their role, employment, work and permissions remain separate.'}/></>:<><ChoiceMenu label="Source type" value={form.sourceKind} options={[{value:'device',label:'Device'},{value:'integration',label:'Software connection'}]} disabled={locked} onChange={v=>update('sourceKind',v)}/><Field label="Source name" value={form.name} onChangeText={v=>update('name',v)} maxLength={200} editable={!locked}/><Field label="Stable source identifier" value={form.externalRef} onChangeText={v=>update('externalRef',v)} maxLength={160} editable={!locked} autoCapitalize="none"/><Notice message="Use the stable ID sent by this device or provider. It cannot be reused."/><ChoiceMenu label="May observe" value={form.capability} options={[{value:'observe:gate.movement',label:'Gate movements'},{value:'observe:attendance.capture',label:'Attendance evidence'}]} disabled={locked} onChange={v=>update('capability',v)}/><ChoiceMenu label="Approved area" value={form.scope} options={[{value:'campus',label:'One campus'},{value:'space',label:'One space'},{value:'institution',label:'All campuses'}]} disabled={locked} onChange={v=>update('scope',v)}/>{form.scope!=='institution'?<ChoiceMenu label="Campus" value={form.campus} options={data.campuses.filter(c=>c.status==='active').map(c=>({value:c.id,label:c.name}))} disabled={locked} onChange={v=>{update('campus',v);update('space','');}}/>:null}{form.scope==='space'?<ChoiceMenu label="Exact place" value={form.space} options={[{value:'',label:'Choose active place'},...places.map(s=>({value:s.id,label:campusPlaceLabel(s,data.spaces)}))]} disabled={locked} onChange={v=>update('space',v)}/>:null}<Notice message="Saving activates this observation source within its approved area. It can submit evidence; it cannot make final attendance decisions. Real credentials and provider setup remain separate."/><LabeledSwitch label="I approve this exact source, capability and area" value={form.confirmed} onChange={v=>update('confirmed',v)} disabled={locked}/></>}
 {editor.kind==='campus'||editor.kind==='space'?<ChoiceMenu showLabel label="Status" value={form.status} options={[{value:'active',label:'Active'},{value:'inactive',label:'Inactive'}]} disabled={locked} onChange={v=>update('status',v as typeof form.status)}/>:null}{error||clock.error?<Notice tone="warning" message={error||clock.error}/>:null}{editor.id&&(changed||error)?<ControlButton title="Review current source with these entries" disabled={locked} onPress={()=>void save(true)}/>:null}<ControlButton title={editor.kind==='source'?'Approve and activate source':editor.kind==='class'||editor.kind==='staff'?'Save effective placement':'Save campus record'} kind="primary" busy={preparing||write.busy} disabled={locked||changed||editor.kind==='source'&&!form.confirmed} onPress={()=>void save()}/></Section>;
}
