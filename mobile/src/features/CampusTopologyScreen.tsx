import { AcademicCalendarDefaultFields } from './setup/AcademicCalendarDefaultFields';
import { sameCalendarDefaultChange } from '../lib/academic-calendar-default';
import { institutionCountryName, institutionCountryTimeZones } from '../../../packages/contracts/src/institution-geography';
import { AcademicTerminologyFields } from './setup/AcademicTerminologyFields';
import { academicSetupTerms } from '../lib/academic-setup-entry';
import { displayLanguage, previewWorkspaceDate, workspaceLanguages } from '../lib/institution-first-setup';
import { CountryChoice, TimeZoneChoice } from '../ui/InstitutionGeographyFields';
import { campusPlacementCreateHref } from '../lib/campus-placement-route';
import { workspaceDateLabel, countLabel, staffCodeLabel } from '../lib/workspace-labels';
import { hostelEligibilityBody, hostelEligibilityDraft } from '../lib/hostel-eligibility';
import { HostelEligibilityFields } from './HostelEligibilityFields';
import { roomExamSetupBody } from '../lib/room-exam-setup';
import { RoomExamSetupFields } from './RoomExamSetupFields';
import { CampusInventory } from './CampusInventory';
import { Icon } from '../ui/Icon';
import { CampusSetupCsv } from './CampusSetupCsv';
import { setupCsvReceipt, setupCsvPath, setupCsvRefreshPath } from '../lib/setup-csv';
import { CampusPlaceHierarchy } from './CampusPlaceHierarchy';
import { campusPolicyHref } from '../lib/campus-policy-route';
import { campusPlaceAncestors, campusPlaceLabel, campusPlaceTypeLabel } from '../lib/campus-place-label';
import { DiscardRetainedSetupWrite } from './DiscardRetainedSetupWrite';
import { generatedPlaceCode, placeCodeLabel, workspaceStatusLabel, workspaceTimeZoneLabel } from '../lib/workspace-labels';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
import { LabeledSwitch, ChoiceMenu, ControlButton, Disclosure, Facts } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { useTheme } from '../ui/theme';
import { Empty, Field, ListGroup, Loading, Notice, Page, PageTitle, Row, SearchField, Section, usePageScroll } from '../ui/components';
import { NativePlaceCreate } from './CanonicalSpaceCreate';
import type { ResourceTypeImportResult } from './ResourceCatalog';
import { DomainPages, DomainText } from './DomainScreenSupport';

type Props = { href: string; onNavigate(href: string): void; initialCampusId?: string };
type Editor = { kind: 'campus' | 'space' | 'class' | 'staff' | 'source'; id?: string };
type Write = ReturnType<typeof useNativePendingAction<InstitutionSetup>>;
const label = workspaceStatusLabel;
const base = '/more/setup/institution/campus';
const sectionTitles = {
  home: 'Campus setup', places: 'Places', equipment: 'Inventory', types: 'Inventory',
  classes: 'Class locations', people: 'Staff placements', sources: 'Devices & connections',
  settings: 'Campus settings', activity: 'Setup activity',
};
type CampusView = keyof typeof sectionTitles;
function initialCampusView(params: URLSearchParams): CampusView {
  const section = params.get('section');
  if (params.has('class_id')) return 'classes';
  return section && Object.hasOwn(sectionTitles, section) ? section as CampusView : 'home';
}
const classes = (row: InstitutionSetup['classes'][number]) =>
  [row.grade, row.section, '·', row.academic_year].filter(Boolean).join(' ');

type SetupRow = { section: CampusView; title: string; icon: string; detail?: string; count?: number };
function SetupLinks({ rows, open, locked }: { rows: SetupRow[]; open(section: CampusView): void; locked: boolean }) {
  const { colors } = useTheme();
  return <ListGroup inset borderless>{rows.map(({ section, title, icon, detail, count }, index) =>
    <Pressable key={section} accessibilityRole="button" disabled={locked} accessibilityState={{ disabled: locked }}
      accessibilityLabel={[title, count, detail].filter(v => v !== undefined).join(', ')}
      onPress={() => open(section)} style={({ pressed }) => ({
        flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 56, paddingVertical: 14,
        opacity: locked ? .45 : pressed ? .65 : 1, borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border,
      })}>
      <Icon name={icon} size={25} area={section === 'types' ? 'resources' : undefined} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text style={{ color: colors.ink, fontSize: 16, lineHeight: 22, fontWeight: '600' }}>{title}</Text>
        {detail ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>{detail}</Text> : null}
      </View>
      {count !== undefined ? <Text style={{ color: colors.muted, fontSize: 16, fontVariant: ['tabular-nums'] }}>{count}</Text> : null}
      <Icon name="chevron" size={16} muted />
    </Pressable>
  )}</ListGroup>;
}

export function CampusTopologyScreen(props: Props) {
  const session = useSession();
  const view = initialCampusView(new URLSearchParams(props.href.split('?')[1] ?? ''));
  return <Page avoidDockOverlap title={sectionTitles[view]} header={null} maxWidth={760}>
    <ScreenBack title="Back to institution setup" fallbackHref="/more/setup/institution" />
    {session.schoolId ? <NativeCampusTopology {...props} schoolId={session.schoolId} /> : <Empty title="Choose a campus" />}
  </Page>;
}
export function NativeCampusTopology(props: Props & { schoolId: string }) {
  const session = useSession();
  if (session.schoolId !== props.schoolId || !session.user || session.environment.unavailable) return <Empty title="Confirm your current campus environment" />;
  return <TopologyWorkspace key={session.scopeKey + ':' + props.href + ':' + (props.initialCampusId ?? '')} {...props} />;
}
function TopologyWorkspace({ href, onNavigate, schoolId, initialCampusId }: Props & { schoolId: string }) {
 const params=new URLSearchParams(href.split('?')[1]??'');
 const classId=params.getAll('class_id').length===1?params.get('class_id'):null;
 const initialSection=initialCampusView(params);
 const holdingId=params.getAll('holding_id').length===1?params.get('holding_id'):null;
 const [unplacedOnly,setUnplacedOnly]=useState(params.get('placement')==='unassigned');
 const importParam=params.getAll('csv').length===1?params.get('csv'):null;
 const importKind=importParam==='spaces'||importParam==='equipment'?importParam:null;
 const [importCount,setImportCount]=useState<number>();
 const [resourceTypeImport, setResourceTypeImport] = useState<ResourceTypeImportResult>();

 const session=useSession(),root=`/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`,query=useApi<InstitutionSetup>(root),client=useQueryClient(),capture=useOperationContext(root),[campus,setCampus]=useState(initialCampusId??params.get('campus_id')??''),[view,setView]=useState<CampusView>(initialSection),[editor,setEditor]=useState<Editor|null>(classId?{kind:'class',id:classId}:null),[createSpace,setCreateSpace]=useState(false),[initialParent,setInitialParent]=useState<string|undefined>(),[search,setSearch]=useState(''),[page,setPage]=useState(1),[saved,setSaved]=useState(0),[error,setError]=useState('');
 const scroll = usePageScroll();
 useEffect(() => { scroll(); }, [view, editor, createSpace, page, scroll]);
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
   const imported=action.source?.kind==='setup_csv_import'?setupCsvReceipt(value,action):null;
   const sourceReceipt=isSourceReceiptAction(action);
   if(sourceReceipt)confirmSourceReceipt(value,action);
   assertCurrent();
   const latest=currentCampusTopology(imported||sourceReceipt?await apiFetch<InstitutionSetup>(root):value,schoolId);
   assertCurrent();
   await client.invalidateQueries({queryKey:['campus',session.scopeKey],refetchType:'none'});
   assertCurrent();
   client.setQueryData(['campus',session.scopeKey,root],latest);
   if(imported?.kind==='resource_types') {
     setResourceTypeImport({ commandId: action.clientId, count: imported.count, ids: imported.ids });
     if (view !== 'equipment' && view !== 'types') setView('types');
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
 const requestedHolding=holdingId&&view==='equipment'?data.holdings.find(item=>item.id===holdingId):undefined;
 if(holdingId&&view==='equipment'&&!requestedHolding)return <Empty title="Equipment unavailable" message="This exact item could not be confirmed in the current institution catalogue." onRetry={()=>void reload()}/>;
 const selectedCampusId=requestedHolding?.campus_id??campus;
 const selected=selectedCampusId?data.campuses.find(c=>c.id===selectedCampusId):data.campuses.find(c=>c.is_primary)??data.campuses[0],campusId=selected?.id??'',active=data.campuses.filter(c=>c.status==='active'),locked=write.locked;
 const statusAction=async(source:CampusObservationSource,status:'active'|'suspended'|'revoked')=>{if(locked)return;setError('');try{const assertCurrent=capture(),fresh=await reload();assertCurrent();const current=fresh.observation_sources.find(s=>s.id===source.id&&s.revision===source.revision&&s.status===source.status);if(!current||!(current.status==='active'&&status==='suspended'||current.status==='suspended'&&['active','revoked'].includes(status)))throw new Error('This source changed. Review its exact current status.');await write.run({endpoint:`${root}observation-sources/${source.id}/status/`,method:'PATCH',serverKey:fresh.supports_source_receipts?'command_id':null,replayPolicy:fresh.supports_source_receipts?'same_request':'inspect_only',body:{expected_revision:source.revision,status},source:{kind:'topology_source_status',sourceId:source.id,revision:source.revision}});}catch(cause){setError(cause instanceof Error?cause.message:'The source status could not be reviewed.');}};
 const feedback=<>{error||write.error?<Notice tone="warning" message={error||write.error}/>:null}{!createSpace?<DiscardRetainedSetupWrite writer={write}/>:null}{write.resumeHref?<ControlButton title="Open the retained Resources action" onPress={()=>onNavigate(write.resumeHref!)}/>:write.action?<><Notice message={write.action.replayPolicy==='inspect_only'?write.canDiscardSetup ? 'Discard the retained request or refresh its saved record if it already completed.' : 'Inspect current setup before continuing with this earlier save.':'The exact original request is retained, including its request key.'}/><ControlButton title={write.action.source?.kind==='canonical_space_creation'?'Recover in the original place creator':write.action.phase==='accepted'?'Refresh saved campus setup':write.action.replayPolicy==='same_request'?'Recover identical original request':'Inspect current campus setup'} busy={write.busy} onPress={()=>{if(write.action?.source?.kind==='canonical_space_creation')setCreateSpace(true);else void write.recover();}}/></>:null}</>;
 if(importKind&&selected&&(data.supports_setup_csv||write.action?.source?.kind==='setup_csv_import')){
   const backHref='/more/setup/institution/campus?'+new URLSearchParams({campus_id:campusId,section:importKind==='equipment'?'equipment':'places'});
   return <>{feedback}<CampusSetupCsv kind={importKind} campus={selected} data={data} count={!write.action&&!write.busy?importCount:undefined}
     locked={locked||!data.supports_setup_csv||selected.status!=='active'} busy={write.busy} retained={!!write.action} capture={capture}
     onClose={()=>onNavigate(backHref)} backHref={backHref}
     onRefreshEquipment={importKind==='equipment'?async()=>{
       const assertCurrent=capture();
       const latest=currentCampusTopology(await apiFetch<InstitutionSetup>(root),schoolId);
       assertCurrent();
       client.setQueryData(['campus',session.scopeKey,root],latest);
     }:undefined}
     onSave={value=>{
       void write.run({endpoint:setupCsvPath(schoolId),body:{...value,campus_id:campusId},serverKey:'command_id',
         replayPolicy:'same_request',source:{kind:'setup_csv_import',sourceId:campusId,revision:0}});
     }}/></>;
 }
 if(createSpace)return <>{feedback}<NativePlaceCreate returnTitle={view==='places'?'Back to places':'Back to campus setup'} href={href} initialCampusId={campusId||undefined}
   initialParentId={initialParent} allowRepeat disabled={write.busy}
   onClose={()=>{setCreateSpace(false);setInitialParent(undefined);}}
   onRepeatSaved={space=>{const current=client.getQueryData<InstitutionSetup>(['campus',session.scopeKey,root]);if(current)revealSavedPlace(space,current);}}
   onCreated={space=>{void(async()=>{try{
     const assertCurrent=capture(),fresh=await reload();
     assertCurrent();
     revealSavedPlace(space,fresh);
     setCreateSpace(false);setInitialParent(undefined);setEditor(null);
   }catch(cause){setError(cause instanceof Error?cause.message:'The created place could not be refreshed.');}})();}}/></>;

 const placementQueue = unplacedOnly && (view === 'classes' || view === 'people');
 const parent = campusId ? base + '?' + new URLSearchParams({ campus_id: campusId }) : base;
 const back = view !== 'home' ? <ScreenBack priority={2} title="Campus setup" fallbackHref={parent}
   onPress={initialSection === 'home' ? () => setView('home') : undefined} /> : null;
 if (editor) return <>{feedback}<TopologyRecordEditor key={editor.kind + ':' + (editor.id ?? 'new')} editor={editor} data={data}
    campusId={placementQueue && active.length !== 1 ? '' : campusId} root={root} write={write} reload={reload}
    backTitle={view === 'sources' ? 'Connections' : sectionTitles[view]} onClose={() => setEditor(null)} /></>;
 if (campus && !selected) return <>{feedback}<Empty title="Campus unavailable" message="Choose another campus to continue." />
   <ChoiceMenu label="Campus" value="" options={[{value:'',label:'Choose campus'},...data.campuses.map(c=>({value:c.id,label:c.name}))]}
      disabled={locked} onChange={setCampus} /></>;
 const importCsv = (kind: 'equipment' | 'spaces') => {
   setImportCount(undefined);
   onNavigate(base + '?' + new URLSearchParams({ campus_id: campusId, csv: kind }));
 };
 if (view === 'types' || view === 'equipment' && selected) return <>{back}{feedback}
   <CampusInventory initialHoldingId={holdingId??undefined} initialView={view} campus={selected} catalogue={data} setupRoot={root} write={write} locked={locked}
      saved={saved} resourceTypeImport={resourceTypeImport} onReload={async () => { await reload(); }}
      onImportEquipment={() => importCsv('equipment')} />
 </>;
 const open = (section: CampusView) => {
   // Keep a newly created or reselected campus when returning from its settings.
   if (section === 'settings') { setView(section); return; }
   const next = new URLSearchParams({ section });
   if (campusId) next.set('campus_id', campusId);
   onNavigate(base + '?' + next);
 };
 if (!selected) return <>{feedback}<PageTitle title="Campus setup" />
   <DomainText>Start with a campus, then add buildings, rooms and equipment as needed.</DomainText>
   <ControlButton title="Add first campus" kind="primary" disabled={locked} onPress={()=>setEditor({kind:'campus'})}/>
   <ControlButton title="Add first named place" disabled={locked} onPress={()=>{setInitialParent(undefined);setCreateSpace(true);}}/>
   <SetupLinks rows={[{ section: 'types', title: 'Resource types', detail: 'Shared across all campuses', icon: 'records', count: data.resource_types.length }]} open={open} locked={locked} />
 </>;
 const terms = { ...academicSetupTerms(data.school), ...selected.terminology };
 const groupName = terms.learning_group ?? 'Class';
 const roomName = terms.home_room ?? 'Home room';
 const classLocations = `${groupName} locations`;
 const localSpaces = data.spaces.filter(s => s.campus_id === campusId);
 const unplaced = placementQueue ? campusReadiness(data) : null;
 const localClasses = unplaced?.unplacedClasses ?? data.classes.filter(c => c.campus_id === campusId || !c.campus_id);
 const staff = unplaced?.unplacedStaff ?? data.staff.filter(s => s.campus_id === campusId || !s.campus_id);
 const scope = <ChoiceMenu label="Campus" variant="surface" wrapSelectedLabel value={campusId}
   options={data.campuses.map(c=>({value:c.id,label:c.name + (c.is_primary ? ' · Primary' : '') + (c.status === 'inactive' ? ' · Inactive' : '')}))}
   disabled={locked || !!initialCampusId} onChange={value => { setCampus(value); setPage(1); setSearch(''); setExpandedPlaces(new Set()); }} />;
 if (view === 'home') return <>{feedback}<PageTitle title="Campus setup" />{scope}
   <SetupLinks locked={locked} open={open} rows={[
     { section: 'places', icon: 'building', title: 'Places', detail: 'Buildings, floors and rooms', count: localSpaces.length },
     { section: 'equipment', icon: 'resources', title: 'Equipment', detail: 'Items at this campus', count: data.holdings.filter(item => item.campus_id === campusId).length },
     { section: 'types', icon: 'records', title: 'Resource types', detail: 'Shared across all campuses', count: data.resource_types.length },
   ]} />
   <Section title="Assignments"><SetupLinks locked={locked} open={open} rows={[
     { section: 'classes', icon: 'classes', title: classLocations, detail: 'Campus and room assignments' },
     { section: 'people', icon: 'staff', title: 'Staff placements', detail: 'Primary campus for each person' },
   ]} /></Section>
   <Section title="Administration"><SetupLinks locked={locked} open={open} rows={[
     { section: 'settings', icon: 'settings', title: 'Campus settings', detail: 'Edit details, add a campus or set rules' },
     { section: 'sources', icon: 'connections', title: 'Devices & connections', count: data.observation_sources.length },
     { section: 'activity', icon: 'history', title: 'Setup activity', detail: data.signals.length ? countLabel(data.signals.length, 'signal') + ' to review' : 'Readiness and recent changes' },
   ]} /></Section>
 </>;
 if (view === 'settings') return <>{back}{feedback}<PageTitle title="Campus settings" />{scope}
   <Facts items={[{label:'Code',value:selected.code},{label:'Type',value:label(selected.campus_type)},{label:'Time zone',value:workspaceTimeZoneLabel(selected.timezone)}, ...(selected.country_code ? [{label:'Country or territory',value:institutionCountryName(selected.country_code, data.school.operating_locale ?? 'en')}] : [])]} />
   {data.supports_campus_format_locale ? <Row variant="plain" title="Regional date format"
     detail={`${selected.format_locale ? displayLanguage(selected.format_locale) : 'Institution default'} · ${previewWorkspaceDate(selected.format_locale ?? data.school.operating_locale ?? null)}`} /> : null}
   {data.named_calendars?.length ? <Row variant="plain" title="Default academic calendar"
     detail={data.named_calendars.find(calendar => calendar.id === selected.default_calendar_id)?.name ?? 'Institution calendar'} /> : null}
   {selected.calendar_default_change ? <Row variant="plain" title="Scheduled calendar change"
     detail={`${data.named_calendars?.find(calendar => calendar.id === selected.calendar_default_change?.calendar_id)?.name ?? 'Institution calendar'} · ${workspaceDateLabel(selected.calendar_default_change.effective_on,{locale:selected.format_locale??data.school.operating_locale})}`} /> : null}
   <ControlButton title="Edit campus" kind="primary" disabled={locked} onPress={()=>setEditor({kind:'campus',id:campusId})} />
   <ListGroup inset borderless>
     <Row variant="plain" icon="building" title="Add campus" onPress={locked ? undefined : () => setEditor({kind:'campus'})} />
     {selected.status === 'active' ? <Row variant="plain" separator icon="operatingRules" title="Campus rules" onPress={locked ? undefined : () => onNavigate(campusPolicyHref({campusId}))} /> : null}
   </ListGroup>
 </>;
 if (view === 'activity') return <>{back}{feedback}<PageTitle title="Setup activity" /><DomainText>Across all campuses</DomainText>
   {data.signals.length ? <Section title="Signals to review">
     <DomainText>Check these records before drawing conclusions about attendance.</DomainText>
     <ListGroup inset borderless>{data.signals.map((s, i) => <Row key={s.id} variant="plain" separator={i>0} title={s.person_label}
       detail={s.class_label + ' · ' + s.activity_label + '\nLast gate record: ' + s.gate_label + ' · ' + workspaceDateLabel(s.gate_observed_at,{timeZone:selected.timezone,time:true,locale:selected.format_locale??data.school.operating_locale})}
       status="Needs review" statusTone="warning" onPress={()=>onNavigate(s.owner==='attendance'?'/areas/attendance/coordination':'/areas/in-out/manage')}/>)}</ListGroup>
   </Section> : null}
   <Section title="Readiness"><ListGroup inset borderless>{data.readiness.map((r, i) => <Row key={r.key} variant="plain" separator={i>0}
     title={r.label} detail={r.detail} status={r.complete?'Ready':'To review'} statusTone={r.complete?'positive':'warning'}/>)}</ListGroup></Section>
   <Section title="Recent changes">{data.activity.length ? <ListGroup inset borderless>{data.activity.slice(0,10).map((a,i) =>
     <Row key={a.kind + ':' + a.id} variant="plain" separator={i>0} title={a.subject_label??label(a.action)}
       detail={a.actor_label + ' · ' + workspaceDateLabel(a.occurred_at,{timeZone:selected.timezone,time:true,locale:selected.format_locale??data.school.operating_locale})} status={label(a.state)} statusTone="muted" />)}</ListGroup>
     : <DomainText>No recent changes.</DomainText>}</Section>
 </>;
 const spacesById = new Map(data.spaces.map(space => [space.id, space]));
 const classRoomCaption = (cohort: InstitutionSetup['classes'][number]) => {
   const room = cohort.home_space_id ? spacesById.get(cohort.home_space_id) : undefined;
   return room ? campusPlaceLabel(room,data.spaces,data.campuses) : cohort.home_space_name ?? 'No fixed room';
 };
 const filter = (v: string) => v.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
 const filtered = view === 'classes' ? localClasses.filter(c=>filter(classes(c) + ' ' + classRoomCaption(c)))
   : view === 'people' ? staff.filter(s=>filter([s.first_name,s.last_name,s.staff_code,s.designation].join(' ')))
   : data.observation_sources.filter(s=>filter([s.label,s.external_ref,s.scope_label].join(' ')));
 const pages = Math.max(1, Math.ceil(filtered.length/10)), currentPage = Math.min(page,pages);
 const title = placementQueue ? (view === 'people' ? 'Staff without a campus' : 'Classes without a campus') : view === 'classes' ? classLocations : sectionTitles[view];
 const placeholder = view === 'places' ? 'Name, type or code' : view === 'classes' ? 'Class, room or code' : view === 'people' ? 'Name, role or staff code' : 'Name, ID or location';
 return <>{back}{feedback}<PageTitle title={title} />
   {placementQueue ? <ControlButton title="Browse campus records" disabled={locked} onPress={()=>{setUnplacedOnly(false);setPage(1);setSearch('');}}/>
     : view === 'sources' ? <DomainText>Approved sources for attendance and gate records across all campuses.</DomainText> : scope}
   {view === 'places' ? <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
     <ControlButton title="Add place" kind="primary" disabled={locked||selected.status!=='active'} onPress={()=>{setInitialParent(undefined);setCreateSpace(true);}}/>
     {data.supports_setup_csv && selected.status==='active' ? <ControlButton title="Import CSV" disabled={locked} onPress={()=>importCsv('spaces')} /> : null}
   </View> : view === 'sources' ? <ControlButton title="Approve device or connection" kind="primary" disabled={locked} onPress={()=>setEditor({kind:'source'})} /> : null}
   {(view === 'classes' || view === 'people') && selected.status === 'active' ? <ControlButton
     title={view === 'classes' ? 'Add class or batch' : 'Add staff member'} kind="primary" disabled={locked}
     onPress={() => {
       if (view === 'people') { onNavigate(campusPlacementCreateHref(view, campusId, placementQueue)); return; }
       void reload().then(fresh => {
         const current = fresh.campuses.find(campus => campus.id === campusId && campus.status === 'active');
         if (!current) throw new Error('This campus is no longer available for new classes.');
         onNavigate(campusPlacementCreateHref(view, campusId, placementQueue, current.default_calendar_id));
       }).catch(cause => setError(cause instanceof Error ? cause.message : 'The current campus calendar could not be confirmed.'));
     }} /> : null}
   {(view === 'places' ? localSpaces.length > 0 : filtered.length > 0 || search) ? <SearchField variant="pill" label={'Search ' + title.toLowerCase()} placeholder={placeholder} value={search}
     onChangeText={value=>{setSearch(value);setPage(1);}} disabled={locked}/> : null}
   {view === 'places' ? <CampusPlaceHierarchy places={localSpaces} search={search} locked={locked} expanded={expandedPlaces} onExpand={expandPlace}
     onEdit={id=>setEditor({kind:'space',id})} onAddChild={id=>{setInitialParent(id);setCreateSpace(true);}}/>
     : filtered.length ? <>
       <ListGroup inset borderless>{filtered.slice((currentPage-1)*10,currentPage*10).map((item, i) => {
         if ('grade' in item) return <Row key={item.id} variant="plain" separator={i>0} title={classes(item)}
             detail={item.campus_id ? classRoomCaption(item) : `Choose a campus and ${roomName.toLocaleLowerCase()}`} status={item.home_space_available===false?`${roomName} needs review`:undefined}
             statusTone="warning" onPress={locked ? undefined : () => setEditor({kind:'class',id:item.id})} />;
         if ('staff_code' in item) return <Row key={item.id} variant="plain" separator={i>0} title={item.first_name + ' ' + item.last_name}
           detail={[item.designation || staffCodeLabel(item.staff_code),item.campus_id ? data.campuses.find(c=>c.id===item.campus_id)?.name ?? 'Assigned' : 'No campus assigned'].join(' · ')}
           onPress={locked ? undefined : () => setEditor({kind:'staff',id:item.id})} />;
         return <Row key={item.id} variant="plain" separator={i>0} title={item.label}
           detail={[item.external_ref, item.capabilities.map(c=>c==='observe:attendance.capture'?'Attendance evidence':'Gate movements').join(', '), item.scope_label ?? 'All campuses'].join('\n')}
           status={label(item.status)} statusTone={item.status==='active'?'positive':'muted'}>
           <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>
             {item.status==='active'? <ControlButton title="Pause source" disabled={locked} onPress={()=>void statusAction(item,'suspended')}/>
               : item.status==='suspended' ? <><ControlButton title="Resume source" disabled={locked} onPress={()=>void statusAction(item,'active')}/>
                 <ControlButton title="Revoke source" kind="danger" disabled={locked} onPress={()=>Alert.alert('Permanently revoke this source?',item.label,[{text:'Keep paused',style:'cancel'},{text:'Revoke',style:'destructive',onPress:()=>void statusAction(item,'revoked')}])}/></> : null}
           </View>
         </Row>;
       })}</ListGroup>
       <DomainPages page={currentPage} hasMore={currentPage<pages} onChange={setPage} disabled={locked} />
     </> : <Empty title={search.trim() ? 'No matching records' : placementQueue ? (view === 'classes' ? 'No unassigned classes' : 'No unassigned staff') :
       view === 'classes' ? 'No classes here yet' : view === 'people' ? 'No staff here yet' : 'No connected devices or services'}
       message={search.trim() ? 'Try a different search.' : placementQueue ? undefined
         : view === 'classes' ? `Add a class or batch to set its campus and ${roomName.toLocaleLowerCase()}.`
         : view === 'people' ? 'Add a staff member or attach an existing person to this campus.' : undefined} />}
 </>;
}
function TopologyRecordEditor({editor,data,campusId,root,write,reload,onClose,backTitle}:{backTitle:string;editor:Editor;data:InstitutionSetup;campusId:string;root:string;write:Write;reload():Promise<InstitutionSetup>;onClose():void}){
 const scrollToTop=usePageScroll();
 useEffect(()=>{scrollToTop();},[scrollToTop]);
 const campusRow=editor.kind==='campus'?data.campuses.find(c=>c.id===editor.id):undefined,spaceRow=editor.kind==='space'?data.spaces.find(s=>s.id===editor.id):undefined,classRow=editor.kind==='class'?data.classes.find(c=>c.id===editor.id):undefined,staffRow=editor.kind==='staff'?data.staff.find(s=>s.id===editor.id):undefined,sourceRecord=campusRow??spaceRow??classRow??staffRow;
 const savedPlacementCampus=classRow?.campus_id??staffRow?.campus_id;
 const placementCampus=data.campuses.some(campus=>campus.id===savedPlacementCampus&&campus.status==='active')?savedPlacementCampus:campusId;
 const [reviewed,setReviewed]=useState(sourceRecord),initial=useRef({eligibility:hostelEligibilityDraft(spaceRow?.attributes?.hostel_eligibility),name:campusRow?.name??spaceRow?.name??'',code:campusRow?.code??spaceRow?.code??'',campus:spaceRow?.campus_id??placementCampus??'',parent:campusRow?.parent_campus_id??spaceRow?.parent_space_id??'',kind:campusRow?.campus_type??spaceRow?.kind??(editor.kind==='campus'&&!data.campuses.some(campus=>campus.campus_type==='main')?'main':'branch'),status:campusRow?.status??spaceRow?.status??'active',primary:campusRow?.is_primary??(editor.kind==='campus'&&data.campuses.length===0),address:campusRow?.address_line??'',city:campusRow?.city??'',state:campusRow?.state??'',postal:campusRow?.postal_code??'',country:campusRow?.country_code??(!editor.id&&!data.campuses.length?data.school.starting_country_code??'':''),timezone:campusRow?.timezone??data.school.timezone,formatLocale:campusRow?.format_locale??'',calendarId:campusRow?.default_calendar_id??'',calendarChange:campusRow?.calendar_default_change??null,terminology:campusRow?.terminology??{},capacity:spaceRow?.capacity?String(spaceRow.capacity):'',examSeats:String(spaceRow?.exam_capacity??''),avNotes:spaceRow?.av_notes??'',accessible:spaceRow?.is_accessible??false,bookable:spaceRow?.is_bookable??false,space:classRow?.home_space_id??'',date:'',sourceKind:'device',externalRef:'',capability:'observe:gate.movement',scope:'campus',confirmed:false}),[form,setForm]=useState(initial.current),[error,setError]=useState(''),[preparing,setPreparing]=useState(false),pending=useRef(false),clock=useOperationClock(`${root}:${editor.kind}:${editor.id??'new'}`),capture=useOperationContext(`${root}:${editor.kind}:${editor.id??'new'}`);
 const update = <K extends keyof typeof form>(key: K, value: typeof form[K]) => {
   setForm(previous => ({
     ...previous,
     ...(editor.kind === 'source' && key !== 'confirmed' && previous[key] !== value ? { confirmed: false } : {}),
     [key]: value,
   }));
 };
 const placementSite = data.campuses.find(campus=>campus.id===form.campus);
 const placementZone=placementSite?.timezone??data.school.timezone;
 const placementRoomLabel=placementSite?.terminology?.home_room??academicSetupTerms(data.school)?.home_room??'Home room';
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
 if(editor.kind==='campus'){const current=record as InstitutionCampus|undefined;body=topologyCampusBody(fresh,current,{name:form.name,code:form.code,type:form.kind,status:form.status,primary:form.primary,parent:form.parent,address:form.address,city:form.city,state:form.state,postal:form.postal,timezone:form.timezone,formatLocale:form.formatLocale,...(form.calendarId !== initial.current.calendarId ? {calendarId:form.calendarId} : {}),
   ...(!sameCalendarDefaultChange(form.calendarChange, initial.current.calendarChange) ? {calendarChange:form.calendarChange} : {}),terminology:form.terminology,...form.kind==='virtual' ? {} : {country:form.country}});path=`${root}campuses/${editor.id?`${editor.id}/`:''}`;method=editor.id?'PATCH':'POST';kind=editor.id?'topology_campus':'campus_creation';revision=current?.revision??0;}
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
 const selectedCampuses=data.campuses.filter(c=>c.status==='active'||c.id===spaceRow?.campus_id),places=data.spaces.filter(s=>s.campus_id===form.campus&&(s.status==='active'||s.id===spaceRow?.parent_space_id)&&s.id!==spaceRow?.id&&(!spaceRow||!campusPlaceAncestors(s,data.spaces).some(parent=>parent.id===spaceRow.id)));
 const title = editor.kind === 'campus' ? (editor.id ? 'Edit campus' : 'Add campus')
   : editor.kind === 'space' ? 'Edit place' : editor.kind === 'class' ? 'Class location'
   : editor.kind === 'staff' ? 'Staff placement' : 'Approve a source';
 const physicalCampus=data.campuses.some(c=>c.id===form.campus&&c.campus_type!=='virtual');
 const homeRooms=physicalCampus?places.filter(space=>isCampusHomeRoomKind(space.kind)):[];
 const selectedHomeRoom=homeRooms.find(space=>space.id===form.space);
 const back = <ScreenBack title={backTitle} priority={10} onPress={onClose}/>;
 if (editor.id && !sourceRecord) return <>{back}<Empty title="This campus record is unavailable" /></>;
 const menu = {showLabel: true, variant: 'surface', wrapSelectedLabel: true, disabled: locked} as const;
 const generated = form.code === spaceRow?.code && generatedPlaceCode(form.code);
 const campusMenu = <ChoiceMenu {...menu} label="Campus" value={form.campus}
   options={[{value:'',label:'Choose a campus'}, ...selectedCampuses.map(c=>({value:c.id,label:c.name}))]}
   onChange={id => {update('campus',id);update('space','');}} />;
 const formatLocaleChoices = [...new Set([
   ...(form.country ? workspaceLanguages.map(language => `${language}-${form.country}`) : workspaceLanguages),
   'en-AU', 'en-GB', 'en-IN', 'en-US', 'en-CA', form.formatLocale,
 ])].filter(Boolean).map(value => ({value,label:displayLanguage(value)})).sort((a, b) => a.label.localeCompare(b.label));
 const saveTitle = editor.kind === 'source' ? 'Approve and activate source' : editor.kind === 'class' ? 'Save class location'
   : editor.kind === 'staff' ? 'Save placement' : editor.kind === 'space' ? 'Save place' : 'Save campus';
 return <Section title={title} pageTitle>
   {back}
   {changed ? <Notice tone="warning" message="This record changed. Check the latest version before saving your entries." /> : null}
   {editor.kind === 'campus' ? <>
     <Field label="Campus name" placeholder="e.g. North Campus" value={form.name} onChangeText={v=>update('name',v)} maxLength={160} editable={!locked}/>
     <Field label="Campus code" placeholder="e.g. NORTH" value={form.code} onChangeText={v=>update('code',v)} autoCapitalize="characters" maxLength={32} editable={!locked}/>
     <ChoiceMenu {...menu} label="Campus type" value={form.kind}
       options={['main','branch','learning_centre','virtual'].map(v=>({value:v,label:label(v)}))}
       onChange={v=>update('kind',v as typeof form.kind)}/>
     <ChoiceMenu {...menu} label="Parent campus · optional" value={form.parent}
       options={[{value:'',label:'Top level'},...data.campuses.filter(c=>c.id!==editor.id).map(c=>({value:c.id,label:c.name}))]}
       onChange={v=>update('parent',v)}/>
     <LabeledSwitch label="Primary campus" value={form.primary} onChange={v=>update('primary',v)} disabled={locked}/>
     {form.kind !== 'virtual' ? <CountryChoice value={form.country} locale={data.school.operating_locale ?? 'en'} disabled={locked} onChange={country => {
       update('country', country);
       if (!campusRow && country !== form.country) {
         const zones = institutionCountryTimeZones(country);
         update('timezone', zones.length === 1 ? zones[0]! : '');
       }
     }} /> : null}
     <TimeZoneChoice value={form.timezone} countryCode={form.kind === 'virtual' ? '' : form.country} onChange={zone => update('timezone', zone)} disabled={locked} />
     {data.supports_campus_format_locale ? <Disclosure title="Regional formats">
       <ChoiceMenu {...menu} label="Date and number format" value={form.formatLocale}
         options={[{value:'',label:'Use institution default'},...formatLocaleChoices]} onChange={value=>update('formatLocale',value)} />
       <DomainText>{previewWorkspaceDate(form.formatLocale || data.school.operating_locale || null)}</DomainText>
     </Disclosure> : null}
     {data.named_calendars?.length ? <ChoiceMenu {...menu} showLabel wrapSelectedLabel label="Default academic calendar"
       value={form.calendarId} options={[{value:'',label:'Use institution calendar'},
         ...data.named_calendars.map(calendar=>({value:calendar.id,label:calendar.name}))]} onChange={value=>update('calendarId',value)} /> : null}
     {data.supports_scheduled_calendar_defaults && data.named_calendars?.length ? <AcademicCalendarDefaultFields
       calendars={data.named_calendars} change={form.calendarChange} disabled={locked} onChange={value=>update('calendarChange',value)} /> : null}
     {data.supports_campus_terminology ? <AcademicTerminologyFields values={form.terminology} inherited={academicSetupTerms(data.school)}
       onChange={value => update('terminology', value)} disabled={locked} /> : null}
     {form.kind !== 'virtual' ? <Disclosure title="Address · optional">
       <Field label="Address" placeholder="e.g. 12 Park Road" value={form.address} onChangeText={v=>update('address',v)} maxLength={240} editable={!locked}/>
       <Field label="City" placeholder="e.g. Pune" value={form.city} onChangeText={v=>update('city',v)} maxLength={100} editable={!locked}/>
       <Field label="State, province or region" placeholder="e.g. Maharashtra" value={form.state} onChangeText={v=>update('state',v)} maxLength={100} editable={!locked}/>
       <Field label="Postal code" placeholder="e.g. 411001" value={form.postal} onChangeText={v=>update('postal',v)} maxLength={16} editable={!locked}/>
     </Disclosure> : null}
   </> : editor.kind === 'space' ? <>
     <Field label="Place name" placeholder="e.g. Room 101" value={form.name} onChangeText={v=>update('name',v)} maxLength={160} editable={!locked}/>
     <ChoiceMenu {...menu} label="Place type" value={form.kind} options={canonicalSpaceKinds.map(v=>({value:v,label:campusPlaceTypeLabel(v)}))}
       onChange={v=>update('kind',v as typeof form.kind)}/>
     <ChoiceMenu {...menu} label="Campus" value={form.campus} options={selectedCampuses.map(c=>({value:c.id,label:c.name}))}
       onChange={v=>{update('campus',v);update('parent','');}}/>
     <ChoiceMenu {...menu} label="Inside · optional" value={form.parent}
       options={[{value:'',label:'Directly on campus'},...places.map(s=>({value:s.id,label:campusPlaceLabel(s,data.spaces)}))]}
       onChange={v=>update('parent',v)}/>
     <Disclosure title="Code, capacity & access">
       <Field label="Place code" value={generated ? '' : form.code} placeholder={generated ? placeCodeLabel(form.code) : 'e.g. R101'}
         onChangeText={v=>update('code',v)} autoCapitalize="characters" maxLength={40} editable={!locked}/>
       <Field label="Capacity" placeholder="e.g. 30" value={form.capacity} onChangeText={v=>update('capacity',v)} keyboardType="number-pad" editable={!locked}/>
       <LabeledSwitch label="Accessible space" value={form.accessible} onChange={v=>update('accessible',v)} disabled={locked}/>
       <LabeledSwitch label="Can be booked" value={form.bookable} onChange={v=>update('bookable',v)} disabled={locked}/>
     </Disclosure>
     {(data.supports_room_exam_setup || form.examSeats || form.avNotes) ? <RoomExamSetupFields examSeats={form.examSeats} avNotes={form.avNotes}
       disabled={locked} onExamSeats={value=>update('examSeats',value)} onAvNotes={value=>update('avNotes',value)} /> : null}
     {form.kind==='hostel' && data.supports_hostel_eligibility ? <HostelEligibilityFields value={form.eligibility} onChange={value=>update('eligibility',value)} disabled={locked}/> : null}
   </> : editor.kind==='class' || editor.kind==='staff' ? <>
     <DomainText>{classRow ? classes(classRow) : staffRow ? staffRow.first_name + ' ' + staffRow.last_name : ''}</DomainText>
     {campusMenu}
     {editor.kind==='class' ? <>
       <ChoiceMenu {...menu} label={placementRoomLabel + " · optional"} value={form.space}
         options={[{value:'',label:'No fixed room'},...homeRooms.map(space=>({value:space.id,label:campusPlaceLabel(space,data.spaces)}))]}
         onChange={value=>update('space',value)}/>
       {form.space && !selectedHomeRoom ? <Notice tone="warning" message="The saved room is unavailable. Choose another room or select No fixed room."/> : null}
     </> : null}
     <TemporalField label="Effective from" mode="date" value={form.date} onChange={v=>{manualDate.current=true;update('date',v);}} disabled={locked||!today}/>
     <DomainText>{editor.kind==='class' ? 'Scheduled sessions can use other rooms. Previous locations stay in the history.'
       : 'This changes the primary campus only. Roles and access stay the same.'}</DomainText>
   </> : <>
     <ChoiceMenu {...menu} label="Source type" value={form.sourceKind} options={[{value:'device',label:'Device'},{value:'integration',label:'Software connection'}]} onChange={v=>update('sourceKind',v)}/>
     <Field label="Source name" placeholder={form.sourceKind==='device'?'e.g. Main entrance scanner':'e.g. Attendance provider'} value={form.name} onChangeText={v=>update('name',v)} maxLength={200} editable={!locked}/>
     <Field label="Source ID" placeholder="e.g. GATE-01" value={form.externalRef} onChangeText={v=>update('externalRef',v)} maxLength={160} editable={!locked} autoCapitalize="none"/>
     <DomainText>Use the permanent ID sent by the device or provider. It cannot be reused.</DomainText>
     <ChoiceMenu {...menu} label="May report" value={form.capability} options={[{value:'observe:gate.movement',label:'Gate movements'},{value:'observe:attendance.capture',label:'Attendance evidence'}]} onChange={v=>update('capability',v)}/>
     <ChoiceMenu {...menu} label="Approved area" value={form.scope} options={[{value:'campus',label:'One campus'},{value:'space',label:'One place'},{value:'institution',label:'All campuses'}]} onChange={v=>update('scope',v)}/>
     {form.scope!=='institution' ? campusMenu : null}
     {form.scope==='space' ? <ChoiceMenu {...menu} label="Place" value={form.space}
       options={[{value:'',label:'Choose a place'},...places.map(s=>({value:s.id,label:campusPlaceLabel(s,data.spaces)}))]} onChange={v=>update('space',v)}/> : null}
     <DomainText>Approval activates evidence collection in this area. Attendance decisions and device sign-in are separate.</DomainText>
     <LabeledSwitch label="I approve this source, what it reports and where" value={form.confirmed} onChange={v=>update('confirmed',v)} disabled={locked}/>
   </>}
   {editor.kind==='campus'||editor.kind==='space' ? <ChoiceMenu {...menu} label="Status" value={form.status}
     options={[{value:'active',label:'Active'},{value:'inactive',label:'Inactive'}]} onChange={v=>update('status',v as typeof form.status)}/> : null}
   {error||clock.error ? <Notice tone="warning" message={error||clock.error}/> : null}
   {editor.id&&(changed||error) ? <ControlButton title="Review latest record" disabled={locked} onPress={()=>void save(true)}/> : null}
   <ControlButton title={saveTitle} kind="primary" busy={preparing||write.busy} disabled={locked||changed||editor.kind==='source'&&!form.confirmed||editor.kind==='campus'&&(!form.name.trim()||!form.code.trim()||!form.timezone)||editor.kind==='space'&&!form.name.trim()} onPress={()=>void save()}/>
 </Section>;
}
