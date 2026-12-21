import type { SceneResourceOptions } from '../../../packages/contracts/src/campus-scenes/contracts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused,useRoute } from 'expo-router';
import { useCampusNavigation,useHeaderBack } from '../ui/BackNavigation';
import { ApiError,apiFetch } from '../lib/api';
import { LabeledSwitch, ChoiceMenu, ControlButton, Disclosure, InfoDisclosure } from '../ui/DomainControls';
import { campusMapPresentationChanges,type CampusMapPresentation } from '../../../packages/contracts/src/campus-scenes/sceneMapPresentation';
import { personalOutdoorScene,personalWalkingDestination } from '../../../packages/contracts/src/campus-scenes/personalJourney';
import { boundCampusAssets,campusAssetLabel,campusAssetUnavailable,campusBlockedLiftIds } from '../../../packages/contracts/src/campus-operation-presentation';
import { CampusSceneEditorScreen } from './campus/CampusSceneEditorScreen';
import { canResumeCampusMapSetup, canStartCampusMapSetup } from '../lib/campus-scene-policy';
import { useCampusPeople } from './campus/useCampusPeople';
import type { SceneEvidenceLayer } from '../../../packages/contracts/src/campus-scenes/sceneEvidence.types';
import { campusMemberMarkers,campusAdministratorMarkers,campusLiveOverview } from '../lib/campus-member-presentation';
import { campusPublishedSnapshot } from '../lib/campus-published-operations';
import { nativeCampusAssetRenderStates } from '../lib/campus-asset-render-state';
import { campusSearchIntentChanges, campusSearchIntentHref, editCampusSearchIntent, issueCampusSearchIntent, receiveCampusSearchIntent, retainNativeCampusSelection, type CampusSearchIntent } from '../lib/campus-search-intent';
import { CampusPublishedOperations } from './campus/CampusPublishedOperations';
import { CampusAssetDetails,CampusPersonalPlaceActivities,CampusJourneyDetails,CampusMemberLayer,CampusMarkerRecords,campusSourceHref, type CampusLayerReadState } from './campus/CampusPublishedDetails';
import { ArrowLeftIcon } from 'phosphor-react-native/src/icons/ArrowLeft';
import { CaretDownIcon } from 'phosphor-react-native/src/icons/CaretDown';
import type { CampusSceneDirectory, CampusScenePublished, CampusSceneWorkspace } from '../../../packages/contracts/src/campus-scenes/contracts';
import { sceneBuildingFloorIds, sceneElementBuilding } from '../../../packages/contracts/src/campus-scenes/sceneInterior';
import { nativeCampusPlaceFocus } from '../lib/campus-camera';
import { campusPlaceTypeLabel } from '../lib/campus-place-label';
import { facilitiesReportHref } from '../lib/facilities-report-context';
import type { SceneViewMode } from '../../../packages/contracts/src/campus-scenes/sceneGeometry';
import { findSceneWalkingRoute, sceneWalkingPlaceIds, type SceneWalkingRoute } from '../../../packages/contracts/src/campus-scenes/sceneWalking';
import type { CampusPersonalResponse } from '../../../packages/contracts/src/campus-personal';
import type { CampusOperationalProjection } from '../../../packages/contracts/src/campus-operation';
import { useSession } from '../auth/SessionProvider';
import { campusReadShouldRetry, useApi, useCampusReadInterval } from '../lib/query';
import { useNativeSceneLighting } from '../lib/native-scene-lighting';
import { nativeCampusRoutePath,nativeCampusDisplay,nativeCampusFloorNavigation,nativeCampusPage, nativeCampusSearchPage, nativeCampusPlaceSelection, nativeCampusProjectionMatches, nativeCampusPublicationMatches, nativeCampusUrlView,nativeCampusJourneyChanges,nativeCampusPresentationQuery,nativeCampusFullscreenReturnMatches,nativeCampusLayersMatch,nativeCampusJourneyMatches,nativeCampusMapContext,nativeCampusAssetContext,nativeCampusPresentationKeys,nativeCampusRequestedLiveMarker, selectNativeCampus, type NativeCampusSelection } from '../lib/native-campus';
import { Button, Empty, Field, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { useTheme } from '../ui/theme';
import { DomainPages, DomainText, domainDate, domainHref, domainParams, type DomainScreenProps } from './DomainScreenSupport';
import { CampusChoices, CampusControl, CampusFrame, CampusWorkspace, type CampusPanel } from './campus/CampusWorkspace';
import { CampusMapCanvas, initialCampusCamera,type CampusCamera } from './campus/CampusMapCanvas';
import { CampusRoomInventory } from './campus/CampusRoomInventory';
import { CampusBuildingPanel } from './campus/CampusBuildingPanel';

const fullScreenMemory=new Map<string,{query:string;camera:CampusCamera;sourceKey:string|null;sourceQuery:string}>();
function rememberFull(key:string,params:URLSearchParams,camera:CampusCamera,entryKey?:string){const old=fullScreenMemory.get(key),query=nativeCampusPresentationQuery(params);fullScreenMemory.delete(key);fullScreenMemory.set(key,{query,camera:{...camera},sourceKey:entryKey??old?.sourceKey??null,sourceQuery:entryKey?query:old?.sourceQuery??query});while(fullScreenMemory.size>8)fullScreenMemory.delete(fullScreenMemory.keys().next().value!);}
function useCampusSnapshot<T>(path:string|null){
  const session=useSession(),focused=useIsFocused(),client=useQueryClient();
  const clock=session.environment.mode==='simulation'?session.environment.virtual_clock?.now:'current';
  const liveInterval=useCampusReadInterval(path,session.environment.mode==='live'?30000:false);
  const queryKey=['campus',session.scopeKey,path,clock] as const;
  return useQuery<T,Error>({queryKey,queryFn:({signal})=>apiFetch<T>(path!,{signal}),
    enabled:focused&&!!path&&session.status==='authenticated'&&!session.environment.unavailable,staleTime:15000,
    retry:(failureCount,error)=>campusReadShouldRetry(failureCount,error,client.getQueryData(queryKey)!==undefined),retryDelay:1000,
    refetchInterval:liveInterval});
}
const emptySelection: NativeCampusSelection = { selectedId: null, spaceId: null, buildingId: null, floorId: null };
export function CampusScreen(props: DomainScreenProps) {
  const { schoolId, scopeKey } = useSession();
  return schoolId ? <CampusDirectory key={scopeKey} {...props} schoolId={schoolId} /> : <Page title="Virtual campus"><Empty title="Choose a campus" /></Page>;
}
function CampusDirectory({ href, onNavigate, schoolId }: DomainScreenProps & { schoolId: string }) {
  const session=useSession(),priorEditor=useRef('');
  const params = domainParams(href), directory = useApi<CampusSceneDirectory>(`/api/v1/schools/${encodeURIComponent(schoolId)}/campus-scenes/`);
  const projection = params.getAll('projection_only');
  const passive = projection.length === 1 && projection[0] === '1';
  const [choosingCampus, setChoosingCampus] = useState(false);
  const selected = selectNativeCampus(directory.data, params.get('campus_id'));
  const choose = () => setChoosingCampus(true);
  const canEdit=!directory.error&&!session.environment.unavailable&&directory.data?.can_edit===true&&session.memberships.some(row=>row.school_id===schoolId&&row.role==='admin'&&row.access_scope!=='assigned_work');
  const editing=params.get('edit')==='1',transientError=directory.isError&&(!(directory.error instanceof ApiError)||directory.error.status>=500);
  const workspace = useApi<CampusSceneWorkspace>(canEdit && selected && !editing
    ? `/api/v1/schools/${encodeURIComponent(schoolId)}/campus-scenes/${encodeURIComponent(selected.id)}/workspace/` : null, { refetchInterval: false });
  const [finishedSetup, setFinishedSetup] = useState<string | null>(null);
  const setupCampus = useRef<string | null>(null);
  const startSetup = !passive && !editing && canEdit && !!selected && finishedSetup !== selected.id
    && (canStartCampusMapSetup(workspace.data, selected.id, workspace.isSuccess && !workspace.isFetching)
      || canResumeCampusMapSetup(workspace.data, selected.id, workspace.isSuccess && !workspace.isFetching));
  const settingUp = !passive && !editing && !!selected && finishedSetup !== selected.id && (startSetup || setupCampus.current === selected.id);
  useLayoutEffect(() => {
    if (startSetup && selected) setupCampus.current = selected.id;
    else if (editing || setupCampus.current !== selected?.id || finishedSetup === selected?.id) setupCampus.current = null;
  }, [startSetup, editing, selected?.id, finishedSetup]);
  useLayoutEffect(()=>{if(!editing&&!settingUp)priorEditor.current='';else if(canEdit&&selected)priorEditor.current=selected.id;},[editing,settingUp,canEdit,selected?.id]);
  const chooseCampusByHand = (id: string) => {
    if (!choosingCampus || !directory.data?.campuses.some(campus => campus.id === id)) return;
    const next = new URLSearchParams(params);
    for (const key of [...nativeCampusPresentationKeys, 'panel', 'edit', 'indoor', 'indoor_building', 'indoor_building_id']) next.delete(key);
    next.set('campus_id', id);
    onNavigate(`${nativeCampusRoutePath(href)}?${next}`);
  };
  const campusChoices = <CampusChoices visible={choosingCampus} title="Choose campus"
    options={directory.data?.campuses ?? []} selected={selected?.id}
    onClose={() => setChoosingCampus(false)} onSelect={chooseCampusByHand} />;
  if((editing||settingUp)&&selected&&(canEdit||transientError&&priorEditor.current===selected.id))return <View style={{flex:1}}>
    {directory.isError?<Notice tone="warning" message="Campus access could not refresh. Your draft remains mounted; restore access before continuing."/>:null}
    <View style={{flex:1}} pointerEvents={canEdit?'auto':'none'} accessibilityElementsHidden={!canEdit} importantForAccessibility={canEdit?'auto':'no-hide-descendants'}>
      <CampusSceneEditorScreen {...{href,onNavigate,schoolId}} campusId={selected.id} mapFirst={settingUp}
        onChooseCampus={settingUp && (directory.data?.campuses.length ?? 0) > 1 ? choose : undefined}
        onViewPublished={settingUp ? () => setFinishedSetup(selected.id) : undefined}/>
    </View>
    {directory.isError?<Button title="Refresh campus access" onPress={()=>void directory.refetch()}/>:null}
    {campusChoices}
  </View>;
  if(editing&&!directory.isPending)return <Page title="Campus layout"><Empty title="Layout editing is unavailable" message="The current institution must authorize layout editing for this exact campus." onRetry={()=>void directory.refetch()}/><Button title="View published campus" onPress={()=>onNavigate(domainHref(nativeCampusRoutePath(href),params,{edit:undefined,indoor:undefined,indoor_building:undefined,indoor_building_id:undefined}))}/></Page>;
  return <CampusFrame campusName={selected?.name} onChooseCampus={directory.data && directory.data.campuses.length > 1 ? choose : undefined}>
    {directory.isPending ? <Loading /> : (!directory.data) ? <View style={{ padding: 20 }}><Empty title="Your campuses could not be loaded" message={directory.error?.message} onRetry={() => { void directory.refetch(); }} /></View> : selected ? <PublishedCampus key={selected.id} schoolId={schoolId} campusId={selected.id} canEdit={canEdit} checkingSetup={canEdit && (workspace.isPending || workspace.isFetching)} setupError={canEdit ? workspace.error : null} retrySetup={() => void workspace.refetch()} href={href} onNavigate={onNavigate} /> : <View style={{ padding: 20 }}><Empty title={params.has('campus_id') ? 'This campus is unavailable' : 'No published campus yet'} message="Select an authorized campus to explore its published layout." />{directory.data.campuses.length ? <Button title="Choose campus" kind="secondary" onPress={choose} /> : null}</View>}
    {campusChoices}
  </CampusFrame>;
}
function PublishedCampus({ schoolId, campusId, href, onNavigate, canEdit, checkingSetup, setupError, retrySetup }: DomainScreenProps & { schoolId: string; campusId: string; canEdit: boolean; checkingSetup: boolean; setupError: Error | null; retrySetup: () => void }) {
  const { environment, memberships,user,scopeKey } = useSession(), { colors } = useTheme(), params = domainParams(href);
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}`, sceneRoot = `${root}/campus-scenes/${encodeURIComponent(campusId)}`;
  const published = useApi<CampusScenePublished>(`${sceneRoot}/published/`);
  const personal = useCampusSnapshot<CampusPersonalResponse>(`${root}/campus-view/mine?campus_id=${encodeURIComponent(campusId)}`);
  const admin = memberships.some(membership => membership.school_id === schoolId && membership.role === 'admin' && membership.access_scope !== 'assigned_work');
  const operations = useCampusSnapshot<CampusOperationalProjection>(`${root}/campus-view/operations?campus_id=${encodeURIComponent(campusId)}`);
  const motionSnapshot=useCampusSnapshot<unknown>(admin?`${root}/campus-view/?${new URLSearchParams({campus_id:campusId})}`:null);
  const focused=useIsFocused(),routeEntry=useRoute(),back=useHeaderBack(),navigation=useCampusNavigation(href);
  const [selection, setSelection] = useState<NativeCampusSelection>(emptySelection), [mode, setMode] = useState<SceneViewMode>('2.5d');
  const [panel, setPanel] = useState<CampusPanel | null>(null), [camera, setCamera] = useState(initialCampusCamera);
  const [origin, setOrigin] = useState(''), [destination, setDestination] = useState(''), [accessible, setAccessible] = useState(false), [chooser, setChooser] = useState<'origin' | 'destination' | null>(null);
  const [search, setSearch] = useState(''), [placePage, setPlacePage] = useState(1), [choosingFloor, setChoosingFloor] = useState(false),[selectedMarkerId,setSelectedMarkerId]=useState<string|null>(null),[markerPage,setMarkerPage]=useState(1),[evidenceLayer,setEvidenceLayer]=useState<SceneEvidenceLayer>('none');
  const sceneLighting = useNativeSceneLighting(published.data?.campus.timezone);
  const data = published.data, valid = nativeCampusPublicationMatches(data, campusId), scene = useMemo(()=>valid&&data?.scene?{...data.scene.document,elements:data.scene.document.elements.filter(row=>row.review_state==='reviewed')}:undefined,[valid,data?.scene]);
  const places = data?.places ?? [];
  const display = useMemo(() => scene ? nativeCampusDisplay(scene, places, selection) : null, [scene, places, selection]);
  const selected = display?.selected, selectedPlace = places.find(place => place.id === selection.spaceId), building = display?.contextBuilding;
  const personalData=!personal.error&&nativeCampusJourneyMatches(personal.data,schoolId,campusId,environment)?personal.data:undefined,layerData=data&&!operations.error&&nativeCampusLayersMatch(operations.data,schoolId,campusId,environment,data)?operations.data:undefined;
  const urlView=useMemo(()=>valid&&data?nativeCampusUrlView(params,{schoolId,actorId:user!.id,environment,data,personal:personalData,operations:layerData}):null,[href,valid,data,personalData,layerData,schoolId,user?.id,environment]);
  const memoryKey=JSON.stringify([scopeKey,campusId,data?.scene?.id,data?.scene?.version]),searchIntent=useRef<CampusSearchIntent|null>(null);
  const update=(changes:Record<string,string|null|undefined>)=>{
    const intent=searchIntent.current?.contextKey===memoryKey&&searchIntent.current.entryKey===routeEntry.key?searchIntent.current:null;
    const target=domainHref(nativeCampusRoutePath(href),params,{map_context:nativeCampusMapContext(campusId,environment),map_marker:undefined,...changes,...campusSearchIntentChanges(intent)});
    if(intent)searchIntent.current=issueCampusSearchIntent(intent,target);
    onNavigate(target);
  };
  const updateView=(changes:Partial<CampusMapPresentation>)=>update(campusMapPresentationChanges(changes));
  const expanded=urlView?.presentation.expanded===true,previousSelection=useRef(''),initialized=useRef(''),restoringCamera=useRef<{query:string;camera:CampusCamera}|null>(null);
  useEffect(()=>{if(!urlView)return;const next=JSON.stringify(urlView.selection),memory=fullScreenMemory.get(memoryKey),intent=receiveCampusSearchIntent(searchIntent.current,{contextKey:memoryKey,entryKey:routeEntry.key,href,search:urlView.presentation.search,page:urlView.presentation.page});searchIntent.current=intent;setSelection(previous=>retainNativeCampusSelection(previous,urlView.selection));setMode(urlView.presentation.mode);setPanel(urlView.presentation.panel);setSearch(intent.value.search);setPlacePage(intent.value.page);setOrigin(urlView.manualDirections?.origin??urlView.personalOrigin);setDestination(urlView.manualDirections?.destination??'');setAccessible(urlView.manualDirections?.accessible??urlView.personalAccessible);setChooser(null);if(restoringCamera.current?.query===nativeCampusPresentationQuery(params)){setCamera(restoringCamera.current.camera);restoringCamera.current=null;initialized.current=memoryKey;}else if(initialized.current!==memoryKey){initialized.current=memoryKey;setCamera(memory&&(expanded||nativeCampusFullscreenReturnMatches(memory,routeEntry.key,params))?memory.camera:initialCampusCamera);}else if(previousSelection.current!==next)setCamera(initialCampusCamera);previousSelection.current=next;},[urlView?.signature,memoryKey,routeEntry.key,href]);
  useEffect(()=>{
    if(!focused||!urlView||!searchIntent.current?.pending)return;
    // Native text stays synchronous. The route is a debounced restoration value,
    // and a delayed prefix acknowledgement schedules the latest value again.
    const timer=setTimeout(()=>{const intent=searchIntent.current;if(intent?.pending&&intent.contextKey===memoryKey&&intent.entryKey===routeEntry.key){const target=campusSearchIntentHref(intent,domainHref(nativeCampusRoutePath(href),params,{map_context:nativeCampusMapContext(campusId,environment)}));searchIntent.current=issueCampusSearchIntent(intent,target);onNavigate(target);}},180);
    return()=>clearTimeout(timer);
  },[search,placePage,href,urlView?.signature,memoryKey,routeEntry.key,focused]);
  const changeSearch=(value:string,page=1)=>{
    if(!urlView)return;
    const current=receiveCampusSearchIntent(searchIntent.current,{contextKey:memoryKey,entryKey:routeEntry.key,href,search:urlView.presentation.search,page:urlView.presentation.page});
    const intent=editCampusSearchIntent(current,{search:value,page});searchIntent.current=intent;setSearch(intent.value.search);setPlacePage(intent.value.page);
  };
  useLayoutEffect(()=>{if(!urlView||!focused)return;if(expanded){rememberFull(memoryKey,params,camera);return;}const memory=fullScreenMemory.get(memoryKey);if(!memory||!nativeCampusFullscreenReturnMatches(memory,routeEntry.key,params))return;fullScreenMemory.delete(memoryKey);setCamera(memory.camera);const next=new URLSearchParams(params);for(const key of [...nativeCampusPresentationKeys,'panel'])next.delete(key);for(const[key,value]of new URLSearchParams(memory.query))next.set(key,value);if(next.toString()!==params.toString()){restoringCamera.current={query:nativeCampusPresentationQuery(next),camera:memory.camera};onNavigate(`${nativeCampusRoutePath(href)}?${next}`);}},[focused,expanded,urlView?.signature,memoryKey,camera]);
  const changeExpanded=(value:boolean)=>{rememberFull(memoryKey,params,camera,value?routeEntry.key:undefined);if(value)updateView({expanded:true});else if(back.hasOrigin)back.onPress();else navigation.complete(domainHref(nativeCampusRoutePath(href),params,{map_full:undefined}));};
  const resetRoute={map_to:null,map_requested_to:null,map_from:null,map_floor:null,directions:null,walk_from:null,walk_context:null,journey:null};
  const clearMarker = () => { setSelectedMarkerId(null); setMarkerPage(1); };
  const selectPlace = (spaceId: string) => {
    if (!scene) return;
    const next = nativeCampusPlaceSelection(scene,places,spaceId);
    if (!next) return;
    clearMarker();
    // Explicit map exploration uses the already verified published place, not
    // the independent personal-journey or private-operations route intent.
    update({...campusMapPresentationChanges({...next,panel:'place'}),...resetRoute,
      campus_space:null,campus_view:'place',campus_focus:'explore',campus_asset:null,campus_asset_context:null,panel:null});
    setSelection(next); setPanel('place');
  };
  const assets=useMemo(()=>boundCampusAssets(scene??null,layerData?.assets??[]),[scene,layerData]),unavailable=useMemo(()=>assets.filter(campusAssetUnavailable).map(row=>row.element_id),[assets]),blocked=useMemo(()=>campusBlockedLiftIds(scene??null,assets),[scene,assets]);
  const assetStates=useMemo(()=>nativeCampusAssetRenderStates(scene??null,layerData?.assets??[]),[scene,layerData]);
  const selectElement = (id: string) => {
    const element = scene?.elements.find(row=>row.id===id);
    if (!scene || !element) return;
    if ((element.kind==='building'||element.kind==='room') && element.space_id && places.some(row=>row.id===element.space_id)) {
      return selectPlace(element.space_id);
    }
    const owner = sceneElementBuilding(scene,places,element), asset = assets.find(row=>row.element_id===id);
    clearMarker();
    const next = {selectedId:id,spaceId:element.space_id??asset?.space_id??null,
      buildingId:element.floor_id?owner?.id??null:null,floorId:element.floor_id&&owner?element.floor_id:null};
    update({...campusMapPresentationChanges({...next,panel:'place'}),...resetRoute,campus_space:null,campus_focus:'explore',
      campus_asset:asset?id:null,campus_asset_context:asset&&data?nativeCampusAssetContext(schoolId,user!.id,campusId,environment,data):null,panel:null});
    setSelection(next); setPanel('place');
  };
  const selectFloor=(floorId:string|null)=>{
    if(!scene)return;
    const nextPanel=panel==='layers'&&selectedMarkerId?'place':panel;
    const next=nativeCampusFloorNavigation(scene,places,selection,floorId,{panel:nextPanel,manualDirections:!!urlView?.manualDirections});
    if(!next)return;
    clearMarker(); setSelection(next.selection); setPanel(nextPanel); update(next.changes);
  };
  const personalMode=urlView?.personalDirections===true,journey=urlView?.journey,journeyDestination=scene&&personalData?personalWalkingDestination(scene,personalData.places,journey?.space_id??null):null,routeScene=useMemo(()=>personalMode&&journeyDestination?.id!==journey?.space_id?personalOutdoorScene(scene??null):scene??null,[personalMode,journeyDestination?.id,journey?.space_id,scene]);
  const routeOrigin=personalMode?urlView?.personalOrigin??'':origin,routeDestination=personalMode?journeyDestination?.id??'':destination,routeAccessible=personalMode?urlView?.personalAccessible===true:accessible;
  const layoutChanged=nativeCampusProjectionMatches(operations.data,schoolId,campusId,environment)&&!!data&&(operations.data?.publication?.id!==data.scene?.id||operations.data?.publication?.version!==data.scene?.version),routingAvailable=!layoutChanged&&!environment.unavailable;
  // A pending first read has not yet established any activity or equipment
  // status. A completed invalid snapshot or failure remains unavailable even
  // if a retry is in progress; a matching current snapshot is never invented.
  const layerReadState:CampusLayerReadState=layerData?'current'
    :!environment.unavailable&&!layoutChanged&&operations.isPending?'loading':'unavailable';
  // The response can be current while its equipment source failed. Retain
  // any returned authorized assets, but never infer an empty inventory.
  const equipmentSourceUnavailable=!!layerData&&layerData.layer_status?.assets?.state==='unavailable'&&!layerData.assets.length;
  const resourceReadState:CampusLayerReadState=equipmentSourceUnavailable?'unavailable':layerReadState;
  const openPanel=(next:CampusPanel|null)=>{
    const value=next==='place'&&!selected&&!selectedPlace?null:next;
    clearMarker();
    setPanel(value);
    update({...campusMapPresentationChanges({panel:value}),...(next!=='operations'?{panel:null}:{})});
  };
  const adminSnapshot=useMemo(()=>!motionSnapshot.isError&&motionSnapshot.data?campusPublishedSnapshot(motionSnapshot.data,{schoolId,campusId,environment}):null,[motionSnapshot.isError,motionSnapshot.data,schoolId,campusId,environment]);
  const adminMotion=adminSnapshot?.motion,personalMotion=personalData?.motion,usingAdminMotion=!!adminMotion;
  const people=useCampusPeople({schoolId,campusId,publicationKey:`${data?.scene?.id??''}:${data?.scene?.version??0}`,scene:scene??null,places,motion:adminMotion??personalMotion,sourceScopeKey:scopeKey,source:usingAdminMotion?'operations':'personal',sourceState:usingAdminMotion?'available':personal.isPending?'loading':personalData?'available':'unavailable',routingAvailable,excludedConnectorIds:blocked,floorId:display?.floorId??null});
  const currentLayer=urlView?.layer??'live';
  const markers=useMemo(()=>scene?(currentLayer==='live'
    ? campusLiveOverview(scene,places,campusId,layerData,display?.floorId??null,adminSnapshot??undefined)
    : {...campusMemberMarkers(scene,places,campusId,currentLayer,layerData,display?.floorId??null),unlocated:[]}):{markers:[],groups:[],unlocated:[]},[scene,places,campusId,currentLayer,layerData,display?.floorId,adminSnapshot]);
  const administratorMarkers=useMemo(()=>scene?campusAdministratorMarkers(scene,admin?adminSnapshot??undefined:undefined,campusId,evidenceLayer,display?.floorId??null):{markers:[],groups:[],unlocated:[]},[scene,adminSnapshot,admin,campusId,evidenceLayer,display?.floorId]);
  const allMarkers=evidenceLayer==='none'?markers.markers:administratorMarkers.markers,allMarkerGroups=evidenceLayer==='none'?markers.groups:administratorMarkers.groups;
  const linkedMarker = nativeCampusRequestedLiveMarker(params, urlView, markers.markers);
  const consumedMarkerLink = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedMarker) return;
    const key = JSON.stringify([memoryKey, routeEntry.key, linkedMarker]);
    if (consumedMarkerLink.current === key) return;
    consumedMarkerLink.current = key;
    setEvidenceLayer('none'); setSelectedMarkerId(linkedMarker); setMarkerPage(1); setPanel('layers');
  }, [linkedMarker, memoryKey, routeEntry.key]);
  // Do not show a previous group's records after leaving its layer or after
  // the next authorized snapshot removes that group.
  const activeMarkerId=params.has('map_marker')?linkedMarker:selectedMarkerId;
  const markerGroup=panel==='layers' ? ((activeMarkerId==='campus-evidence:unlocated'&&administratorMarkers.unlocated.length?{id:activeMarkerId,elementId:'',records:administratorMarkers.unlocated}
    :activeMarkerId==='campus-live:unlocated'&&markers.unlocated.length?{id:activeMarkerId,elementId:'',records:markers.unlocated}:null)??allMarkerGroups.find(group=>group.id===activeMarkerId)) : null;
  const selectedMarker = markerGroup ? allMarkers.find(row=>row.id===markerGroup.id) : undefined;
  const markerElement = markerGroup ? scene?.elements.find(row=>row.id===markerGroup.elementId) : undefined;
  const markerPlacesPage=nativeCampusPage(allMarkers,markerPage);
  const selectMarker=(id:string)=>{
    const marker=allMarkers.find(row=>row.id===id);
    const element=scene?.elements.find(row=>row.id===marker?.elementId);
    if(!marker||!scene||!element)return;
    if(id.startsWith('campus-layer:asset:')){selectElement(marker.elementId);return;}
    const owner=sceneElementBuilding(scene,places,element);
    const next={selectedId:element.id,spaceId:element.space_id??assets.find(asset=>asset.element_id===element.id)?.space_id??null,
      buildingId:element.floor_id?owner?.id??null:null,floorId:element.floor_id&&owner?element.floor_id:null};
    setSelection(next); setSelectedMarkerId(id); setMarkerPage(1); setPanel('layers');
    update({...campusMapPresentationChanges({...next,panel:'layers'}),...resetRoute,
      campus_space:null,campus_focus:'explore',campus_asset:null,campus_asset_context:null,panel:null,
      map_marker:evidenceLayer==='none'&&currentLayer==='live'&&id===`campus-live:${element.id}`?id:null});
  };
  const showUnlocated=(id:string)=>{setSelectedMarkerId(id);setMarkerPage(1);if(params.has('map_marker'))update({map_marker:null});};
  const closeSelection=()=>{
    if(panel!=='place'&&!(panel==='layers'&&markerGroup))return;
    const next={...selection,selectedId:null,spaceId:selection.floorId};
    clearMarker();setSelection(next);setPanel(null);
    update({...campusMapPresentationChanges({...next,panel:null}),...resetRoute,campus_space:null,campus_focus:'explore',campus_asset:null,campus_asset_context:null,panel:null});
  };
  const route=useMemo(()=>routingAvailable&&routeScene&&routeOrigin&&routeDestination&&!(personalMode&&urlView?.journeyStale)?findSceneWalkingRoute(routeScene,{fromSpaceId:routeOrigin,toSpaceId:routeDestination,accessibleOnly:routeAccessible,excludedConnectorIds:blocked}):null,[routingAvailable,routeScene,routeOrigin,routeDestination,routeAccessible,blocked.join('|'),personalMode,urlView?.journeyStale]);
  const endpoints=routeScene?sceneWalkingPlaceIds(routeScene):[];
  const nearestEndpoint=(spaceId:string)=>scene?personalWalkingDestination(scene,places,spaceId)?.id??null:null;
  const selectedPlaceId=selectedPlace?.id??selected?.space_id, selectedEndpoint=selectedPlaceId?nearestEndpoint(selectedPlaceId):null;
  const fallbackPlace=urlView?.manualDirections?.destination===destination?places.find(place=>place.id===urlView.manualDirections?.requestedDestination):undefined;
  const routeDestinationPlace=places.find(place=>place.id===destination);
  const openPlaceDirections=()=>{if(!routingAvailable||!selectedPlaceId||!selectedEndpoint)return;setDestination(selectedEndpoint);setPanel('directions');update({...resetRoute,map_to:selectedEndpoint,map_requested_to:selectedEndpoint===selectedPlaceId?null:selectedPlaceId,map_panel:'directions',panel:null,campus_asset:null,campus_asset_context:null});};
  const chooseJourney=(item:NonNullable<typeof journey>,directions=false)=>update(nativeCampusJourneyChanges(item,directions));
  const edit=()=>onNavigate(domainHref(nativeCampusRoutePath(href),params,{edit:'1',indoor:undefined,indoor_building:undefined,indoor_building_id:undefined,map_full:undefined}));
  const editIndoor=()=>onNavigate(domainHref(nativeCampusRoutePath(href),params,{edit:'1',indoor:'1',indoor_building:undefined,indoor_building_id:undefined,map_full:undefined}));
  const showIndoor=canEdit&&data?.can_edit&&scene?.elements.some(element=>element.kind==='building'&&element.space_id);
  const floors = scene && building ? sceneBuildingFloorIds(scene, building) : [];
  const equipmentSearch = search.trim().slice(0, 100);
  const equipment = useApi<SceneResourceOptions>(scene && panel === 'search' && data?.can_edit && equipmentSearch.length >= 2
    ? `${sceneRoot}/resources/?${new URLSearchParams({ search: equipmentSearch, tracking_mode: 'all' })}` : null);
  const stockMatches = !equipment.isError && !equipment.isFetching && Array.isArray(equipment.data?.items)
    ? equipment.data.items.filter(item => item.space_id && places.some(place => place.id === item.space_id)
      && !assets.some(asset => asset.holding_id === item.id)).slice(0,8) : [];
  const placeResults = scene ? nativeCampusSearchPage(scene, places, search, placePage, assets) : null;
  const renderMode = display?.floorId ? '2d' : mode;
  const focus = useMemo(() => display?.document ? nativeCampusPlaceFocus(display.document, selection.selectedId, renderMode, selection.floorId) : null, [display?.document, selection.selectedId, selection.floorId, renderMode]);
  const refresh = () => { void published.refetch(); void personal.refetch(); void operations.refetch(); void motionSnapshot.refetch(); };
  const selectedAsset=selected?.holding_id?assets.find(row=>row.element_id===selected.id&&row.holding_id===selected.holding_id):undefined;
  const markerAsset=markerElement?.holding_id?assets.find(row=>row.element_id===markerElement.id&&row.holding_id===markerElement.holding_id):undefined;
  const markerPlace=places.find(place=>place.id===markerElement?.space_id);
  const markerCount=markerGroup?.records.reduce((count,record)=>count+(record.recordCount??1),0)??0;
  const markerActions=markerGroup?.records.filter(record=>record.targetPath&&campusSourceHref(record.targetPath))??[];
  const markerAction=markerActions.length===1?markerActions[0]:undefined;
  const selectedOccupancy=selectedPlace?layerData?.occupancy?.find(room=>room.space_id===selectedPlace.id):undefined;
  const exactActivity=markerAction?layerData?.activities.find(activity=>`campus-layer-record:${activity.id}`===markerAction.id&&activity.target_path===markerAction.targetPath):undefined;
  const title=markerGroup?(markerAsset?.name??markerPlace?.name??markerElement?.label??'Unmapped updates')
    : panel==='place'?(selectedAsset?.name??(selected?.holding_id?selected.label:selectedPlace?.name??selected?.label)??'Place details')
    : ({search:'Find a place',layers:'Map tools',directions:'Walking directions',day:'My day',operations:'Campus activity',information:'About this map'} as const)[panel??'information'];
  const liveIssueCount=selectedMarker?.id.startsWith('campus-live:')?selectedMarker.issueCount:undefined;
  const markerSummary=liveIssueCount!==undefined&&liveIssueCount>0
    ? [`${liveIssueCount} ${liveIssueCount===1?'issue':'issues'}`,markerCount!==liveIssueCount?`${markerCount} ${markerCount===1?'update':'updates'}`:''].filter(Boolean).join(' · ')
    :selectedMarker?.summary??`${markerCount} source ${markerCount===1?'record':'records'}`;
  const panelSubtitle=markerGroup?[markerSummary,selectedMarker?.tone?'Needs attention':''].filter(Boolean).join(' · ')
    :panel==='place'?(selectedAsset?[campusAssetLabel(selectedAsset),selectedPlace?.name].filter(Boolean).join(' · ')
      :selected?.holding_id?[resourceReadState==='loading'?'Equipment status loading…':'Equipment status unavailable',selectedPlace?.name].filter(Boolean).join(' · ')
        :selectedPlace?[campusPlaceTypeLabel(selectedPlace.kind),building&&building.space_id!==selectedPlace.id?building.label:'',selectedPlace.capacity!=null?`Capacity ${selectedPlace.capacity}`:''].filter(Boolean).join(' · ')
          :selected?'Visual feature':undefined):undefined;
  const canEnterBuilding=!!building&&!display?.floorId&&!selected?.holding_id&&!!floors.length&&(selectedPlace?.kind==='building'||selected?.kind==='building');
  const canDirect=!!selectedPlaceId&&!!selectedEndpoint&&routingAvailable&&selectedPlace?.kind!=='floor';
  const canInspect=admin&&!!selectedPlace;
  const inspectPlace=()=>{if(canInspect&&selectedPlace)update({panel:'spaces',campus_space:selectedPlace.id,campus_focus:'explore',map_panel:'operations'});};
  const repairs=selectedAsset?.repairs.filter(row=>campusSourceHref(row.target_path))??[];
  const pinnedRepair=repairs.length===1?repairs[0]:undefined;
  const primaryActions:{title:string;onPress:()=>void}[]=[];
  if(markerGroup){
    if(markerAction?.targetPath){const href=markerAction.targetPath;primaryActions.push({title:exactActivity?.action_label??(markerAction.recordedOccupancy?'Open accommodation':'Open record'),onPress:()=>onNavigate(href)});}
    if(markerElement)primaryActions.push({title:'View place',onPress:()=>selectElement(markerElement.id)});
  } else if(panel==='place'){
    if(pinnedRepair)primaryActions.push({title:pinnedRepair.action_label,onPress:()=>onNavigate(pinnedRepair.target_path)});
    if(selectedAsset?.resource_path&&campusSourceHref(selectedAsset.resource_path))primaryActions.push({title:'Open resource',onPress:()=>onNavigate(selectedAsset.resource_path!)});
    if(selectedOccupancy&&campusSourceHref(selectedOccupancy.target_path))primaryActions.push({title:'Open accommodation',onPress:()=>onNavigate(selectedOccupancy.target_path)});
    if(selectedAsset?.reportable)primaryActions.push({title:'Report problem',onPress:()=>onNavigate(facilitiesReportHref({holdingId:selectedAsset.holding_id,spaceId:selectedAsset.space_id}))});
    if(canEnterBuilding)primaryActions.push({title:floors.length===1?'Enter building':'Explore floors',onPress:()=>floors.length===1?selectFloor(floors[0]!):setChoosingFloor(true)});
    if(canDirect)primaryActions.push({title:'Directions',onPress:openPlaceDirections});
    if(canInspect)primaryActions.push({title:'Place records',onPress:inspectPlace});
  }
  const panelActions=primaryActions.length?<View style={{flexDirection:'row',gap:8,alignItems:'stretch'}}>{primaryActions.slice(0,2).map((action,index)=><View key={action.title} style={{flex:1,minWidth:0}}><Button title={action.title} kind={index===0?'primary':'secondary'} onPress={action.onPress}/></View>)}</View>:undefined;
  let panelContent:ReactNode=null;
  if(markerGroup)panelContent=<>
    <CampusMarkerRecords key={markerGroup.id} records={markerGroup.records} onNavigate={onNavigate}/>
    <CampusControl title="All updates" label="All layer records" icon={ArrowLeftIcon} onPress={()=>openPanel('layers')}/>
  </>;
  else if(panel==='layers')panelContent=<>
    <ChoiceMenu label="Show on map" value={currentLayer} options={[{value:'live',label:environment.mode==='simulation'?'Current activity':'Live activity'},{value:'none',label:'Campus layout'},{value:'classes',label:'Classes'},{value:'events',label:'Events'},{value:'maintenance',label:'Maintenance'}]} onChange={value=>{clearMarker();setEvidenceLayer('none');update({campus_layer:value});}}/>
    {markerPlacesPage.rows.length?<Section title="Map updates">
      {markerPlacesPage.rows.map(marker=><Row variant="plain" separator key={marker.id} title={marker.label} detail={marker.summary} statusTone={marker.tone==='fault'?'danger':marker.tone?'warning':'muted'} onPress={()=>selectMarker(marker.id)}/>)}
      <DomainPages page={markerPlacesPage.page} hasMore={markerPlacesPage.hasMore} onChange={setMarkerPage}/>
    </Section>:null}
    {evidenceLayer==='none'&&currentLayer==='live'&&markers.unlocated.length?<Button title={`Unmapped updates · ${markers.unlocated.length}`} kind="secondary" onPress={()=>showUnlocated('campus-live:unlocated')}/>:null}
    {evidenceLayer!=='none'&&administratorMarkers.unlocated.length?<Button title={`Unmapped records · ${administratorMarkers.unlocated.length}`} kind="secondary" onPress={()=>showUnlocated('campus-evidence:unlocated')}/>:null}
    {evidenceLayer==='none'&&currentLayer!=='none'?<Disclosure title="All activity records" defaultOpen={!allMarkers.length}><CampusMemberLayer timezone={data?.campus.timezone??'UTC'} key={`${data?.scene?.id}:${data?.scene?.version}:${currentLayer}`} data={layerData} readState={layerReadState} layer={currentLayer} mappedPlaceIds={new Set(places.map(place=>place.id))} onSelectPlace={selectPlace} onNavigate={onNavigate}/></Disclosure>:null}
    <Row variant="plain" separator title="My campus day" onPress={()=>{clearMarker();updateView({panel:'day'});}}/>
    {admin?<Row variant="plain" separator title="Campus oversight" onPress={()=>{clearMarker();update({panel:'spaces',map_panel:'operations'});}}/>:null}
    <Disclosure title="Map settings" defaultOpen={evidenceLayer!=='none'}>
      <ChoiceMenu label="Campus perspective" value={mode} options={[{value:'2.5d',label:'2.5D'},{value:'2d',label:'Flat plan'}]} onChange={value=>{setMode(value as typeof mode);updateView({mode:value as typeof mode});}}/>
      <LabeledSwitch label="Campus life illustration" value={people.enabled} onChange={people.setEnabled}/>
      {!people.compiled?<Notice message={people.state==='loading'?'Loading planned activity…':'Planned activity is unavailable. You can still explore the map.'}/>:null}
      <InfoDisclosure title="About campus life">
        <DomainText>{usingAdminMotion?'Anonymous figures illustrate authorized published plans and mapped journeys.':'Your figure illustrates your published plans and mapped journeys.'} Scan rings show recorded events, not live positions.</DomainText>
        {people.compiled?<>{!people.compiled.tracks.length&&!people.compiled.points.length?<DomainText>No mapped plans or recent scan events in this snapshot.</DomainText>:null}{people.compiled.unmapped?<DomainText>Some planned places are not mapped yet.</DomainText>:null}{people.compiled.unavailableRoutes?<DomainText>Some journeys need connected, open walking paths.</DomainText>:null}{people.compiled.conflicting?<DomainText>Conflicting plans are excluded from movement.</DomainText>:null}{people.compiled.sourceLimited?<DomainText>This is a bounded illustration. Timetable retains the complete authorized plan.</DomainText>:null}</>:null}
      </InfoDisclosure>
      {admin?<>{!adminSnapshot?<Notice message="Administrator evidence could not be confirmed. The published layout and your own activities remain available."/>:null}<ChoiceMenu label="Activity evidence layer" value={evidenceLayer} disabled={!adminSnapshot} options={[{value:'none',label:'Layout only'},{value:'expected',label:'Expected activity'},{value:'observed',label:'Observations'},{value:'accepted',label:'Accepted records'},{value:'unknown',label:'Unknown state'}]} onChange={value=>{clearMarker();setEvidenceLayer(value as SceneEvidenceLayer);if(value!=='none')update({campus_layer:'none'});}}/>{evidenceLayer!=='none'?<DomainText>Marker numbers count source records. Expected plans are not physical presence; point evidence is historical. Unknown does not mean empty.</DomainText>:null}</>:null}
    </Disclosure>
    <Row variant="plain" separator title="About this map" onPress={()=>updateView({panel:'information'})}/>
    {showIndoor?<Row variant="plain" separator title="Map building interiors" onPress={editIndoor}/>:null}
    {canEdit&&data?.can_edit?<Row variant="plain" separator title="Edit layout" onPress={edit}/>:null}
  </>;
  if (panel === 'search') panelContent = <><View>
    <SearchField label="Place name" placeholder="Search places and equipment" value={search} onChangeText={value=>{changeSearch(value);}} />
  </View>{placeResults?.rows.map(element => <Row variant="plain" separator key={element.id} title={element.label} detail={element.detail} onPress={() => element.placeId ? selectPlace(element.placeId) : element.elementId && selectElement(element.elementId)} />)}{!placeResults?.total && !stockMatches.length && !equipment.isFetching ? <Empty title="No matching places or equipment" /> : null}<DomainPages page={placeResults?.page ?? 1} hasMore={placeResults?.hasMore ?? false} onChange={value=>{changeSearch(search,value);updateView({page:value});}} />{stockMatches.length ? <Section title="Equipment inventory">{stockMatches.map(item => <Row key={item.id} variant="plain" title={item.name}
      detail={places.find(place => place.id === item.space_id)?.name} onPress={() => selectPlace(item.space_id!)} />)}</Section> : null}
    {data?.can_edit && equipmentSearch.length >= 2 && equipment.isError ? <Button kind="secondary" title="Retry equipment search" onPress={() => void equipment.refetch()} /> : null}</>;
  if (panel === 'place') panelContent = <>
    {equipmentSourceUnavailable?<ControlButton title="Retry equipment status" alignStart busy={operations.isFetching} onPress={()=>void operations.refetch()}/>:null}
    {selectedPlace&&selectedPlace.kind!=='floor'&&!selectedEndpoint?<DomainText>No reviewed walking route is mapped to this place.{canEdit?' Link its entrance in the campus editor.':''}</DomainText>:null}
    {selected?.holding_id?<CampusAssetDetails timezone={data?.campus.timezone??'UTC'} asset={selectedAsset} readState={resourceReadState} isLamp={selected.asset_key==='lamp'} onNavigate={onNavigate} showReportAction={!selectedAsset?.reportable} pinnedRepairId={pinnedRepair?.id}/>:null}
    {selectedOccupancy?<Section title="Recorded residential occupancy"><DomainText>{selectedOccupancy.occupied} of {selectedOccupancy.capacity} sleeping places occupied.</DomainText></Section>:null}
    {personalData&&selectedPlace&&selectedPlace.kind!=='building'&&selectedPlace.kind!=='floor'?<CampusPersonalPlaceActivities data={personalData} spaceId={selectedPlace.id} onNavigate={onNavigate}/>:null}
    {building&&scene?<CampusBuildingPanel key={building.id} building={building} scene={scene} places={places} selectedSpaceId={selection.spaceId} selectedElementId={selection.selectedId} assets={assets} resourceState={resourceReadState} onSelectPlace={selectPlace} onSelectElement={selectElement}/>:null}
    {primaryActions.slice(2).map(action=><Row key={action.title} variant="plain" separator title={action.title} onPress={action.onPress}/>)}
    {admin&&canEdit&&data?.can_edit&&selectedPlace&&selectedPlace.kind!=='building'&&selectedPlace.kind!=='floor'?<CampusRoomInventory {...{schoolId,campusId}} spaceId={selectedPlace.id}/>:null}
    {personalData&&selectedPlace&&(selectedPlace.kind==='building'||selectedPlace.kind==='floor')?<CampusPersonalPlaceActivities data={personalData} spaceId={selectedPlace.id} onNavigate={onNavigate}/>:null}
  </>;
  if (panel === 'directions') panelContent = <>
    <Button title={`From · ${places.find(place => place.id === origin)?.name ?? 'Choose starting place'}`} kind="secondary" onPress={() => {setChooser('origin');}} /><Button title={`To · ${places.find(place => place.id === destination)?.name ?? 'Choose destination'}`} kind="secondary" onPress={() => {setChooser('destination');}} />
    <LabeledSwitch label="Use only declared step-free links" value={accessible} onChange={value=>{setAccessible(value);update({map_step_free:value?'1':null});}} />
    {chooser ? <EndpointChoices endpoints={endpoints} places={places} onSelect={id => { if (chooser === 'origin') {setOrigin(id);update({map_from:id,map_floor:null});} else {setDestination(id);update({map_to:id,map_requested_to:null,map_floor:null});} setChooser(null); }} onClose={() => setChooser(null)} /> : null}
    {fallbackPlace&&routeDestinationPlace ? <Notice message={`Directions end at the reviewed entrance of ${routeDestinationPlace.name}. Walking directions to ${fallbackPlace.name} have not been mapped.`} /> : null}
    {route ? <WalkingResult route={route} places={places} onFloor={selectFloor} /> : !endpoints.length ? <Notice message="No walking routes are published. In the campus editor, connect reviewed path ends to place entrances and publish the layout." /> : null}
    <InfoDisclosure title="About walking directions"><DomainText>Routes follow reviewed paths, without location tracking.</DomainText></InfoDisclosure>
  </>;
  if(panel==='day')panelContent=personal.isPending?<Loading/>:!personalData?<Empty title="Your campus day could not be confirmed" message={personal.error?.message} onRetry={()=>void personal.refetch()}/>:<CampusJourneyDetails data={personalData} item={journey} directions={personalMode} origin={routeOrigin} origins={endpoints.map(id=>({id,name:places.find(row=>row.id===id)?.name??'Reviewed entrance'}))} accessible={routeAccessible} stale={urlView?.journeyStale===true} mapped={!!journey?.space_id&&!!scene?.elements.some(row=>row.space_id===journey.space_id)} onChoose={item=>chooseJourney(item)} onLocate={item=>chooseJourney(item)} onDirections={item=>personalMode?update({directions:null,walk_from:null}):chooseJourney(item,true)} onOrigin={id=>journey&&update({...nativeCampusJourneyChanges(journey,true),walk_from:id})} onAccessible={value=>update({step_free:value?'1':null})} onNavigate={onNavigate}>{personalMode&&journey?.space_id?!journeyDestination?<Notice message="No reviewed walking connection reaches this assigned place."/>:journeyDestination.id!==journey.space_id?<Notice message={`Directions end at the reviewed entrance of ${journeyDestination.name}. Walking directions to the assigned place have not been mapped.`}/>:null:null}{route?<WalkingResult route={route} places={places} onFloor={selectFloor}/>:null}</CampusJourneyDetails>;
  if(panel==='operations')panelContent=admin?<CampusPublishedOperations {...{href,onNavigate,schoolId,campusId}} mode={urlView?.privatePanel??'spaces'} spaceId={params.get('campus_space')} onSelectPlace={selectPlace}/>:<Empty title="Campus oversight is unavailable" message="Your own campus day and member-safe layers remain available."/>;
  if (panel === 'information') panelContent = <>
    <DomainText>Published version {data?.scene?.version}{data?.scene?.published_at ? ` · ${domainDate(data.scene.published_at)}` : ''}</DomainText><DomainText>Drag or pinch to explore. The illustration does not show tracked locations or live occupancy. A missing personal activity means no current or upcoming activity is assigned to you at that place; occupancy remains unknown.</DomainText>{scene?.source.attribution ? <DomainText>{scene.source.attribution}</DomainText> : null}
    {operations.error ? <Notice tone="warning" message="Asset signals could not refresh. Condition remains unknown." /> : null}{showIndoor?<Button title="Map building interiors" kind="secondary" onPress={editIndoor}/>:null}{canEdit&&data?.can_edit?<Button title="Edit layout" kind="secondary" onPress={edit}/>:null}<Button title="Refresh map and activities" kind="secondary" onPress={refresh} />
  </>;
  if (published.isPending) return <Loading label="Loading published campus…" />;
  if (published.error || !data || !valid) return <View style={{ padding: 20 }}><Empty title="The published layout could not be verified" message={published.error?.message} onRetry={refresh} /></View>;
  if(!scene && checkingSetup)return <Loading label="Checking campus setup…" />;
  if (!scene && canEdit && data.can_edit && setupError) return <View style={{ padding: 20 }}>
    <Empty title="Campus setup couldn’t load" message={setupError.message} onRetry={retrySetup} />
  </View>;
  if(!scene)return <View style={{padding:20}}><Empty title="The campus layout is being prepared" message={canEdit&&data.can_edit?'Continue working on your private draft. It will appear here after you publish it.':'The campus map will appear here after it is published.'}/>{canEdit&&data.can_edit?<Button title="Continue layout draft" onPress={edit}/>:null}{admin?<CampusPublishedOperations {...{href,onNavigate,schoolId,campusId}} mode={urlView?.privatePanel??'spaces'} spaceId={params.get('campus_space')} onSelectPlace={selectPlace}/>:null}</View>;
  return <><CampusWorkspace expanded={expanded} onExpandedChange={changeExpanded} selectionKey={`${selection.selectedId}:${selection.spaceId}:${selection.floorId}:${markerGroup?.id??''}:${panel==='directions'?`${routeOrigin}:${routeDestination}:${chooser??''}`:''}`} panel={panel} title={title} panelSubtitle={panelSubtitle} panelActions={panelActions} panelKind={markerGroup||panel==='place'?'selection':'standard'} panelContent={<>{urlView?.error?<Notice tone="warning" message={urlView.error}/>:null}{layerReadState==='loading'?<DomainText>Loading activity and equipment status…</DomainText>:layerReadState==='unavailable'||!routingAvailable?<View style={{gap:4}}><Notice tone="warning" message={layoutChanged?'The map changed. Refresh before using directions or asset status.':'Current activity and asset updates are unavailable. Unverified lifts are excluded from directions.'}/>{!environment.unavailable?<ControlButton title={layoutChanged?'Refresh map and activity':'Retry activity updates'} alignStart busy={operations.isFetching||layoutChanged&&published.isFetching} onPress={()=>{if(layoutChanged)void published.refetch();void operations.refetch();}}/>:null}</View>:null}{panelContent}</>} onPanel={openPanel}
    map={(bottomOverlap,viewportInsets) => display?.document ? <CampusMapCanvas fitCampusOnOpen contextKey={scopeKey} markers={allMarkers} selectedMarkerId={markerGroup?.id??null} onSelectMarker={selectMarker} onBackgroundTap={closeSelection} assetStates={assetStates} people={{compiled:people.compiled,clock:people.clock,visibility:people.visibility}} bottomOverlap={bottomOverlap} viewportInsets={viewportInsets} lighting={sceneLighting.lighting} sunlight={sceneLighting.sunlight} scene={display.document} floor={display.floorId} mode={renderMode} selected={selection.selectedId} route={route} unavailable={unavailable} onSelect={selectElement} camera={camera} onCameraChange={setCamera} viewBounds={display.interior?.viewBounds} outline={display.interior?.outline} focus={focus} /> : <View style={{ padding: 20 }}><Empty title="This floor could not be verified" /><Button title="Return to campus" kind="secondary" onPress={()=>selectFloor(null)} /></View>}
    floorControls={display?.floorId ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 14, overflow: 'hidden' }}><CampusControl title="Campus" label="Return to campus map" icon={ArrowLeftIcon} onPress={() => selectFloor(null)} /></View><View style={{ flexShrink: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 14, overflow: 'hidden' }}><CampusControl title={places.find(place => place.id === display.floorId)?.name ?? 'Floor'} label="Choose floor" icon={CaretDownIcon} onPress={() => {setChoosingFloor(true);}} /></View></View> : undefined}
    onZoomIn={() => {setCamera(previous => ({ ...previous, zoom: Math.min(7, previous.zoom * 1.35) }));}} onZoomOut={() => {setCamera(previous => ({ ...previous, zoom: Math.max(1, previous.zoom / 1.35) }));}} onFit={() => {setCamera({ ...initialCampusCamera, initialized: true });}} canZoomIn={camera.zoom < 7} canZoomOut={camera.zoom > 1} /><CampusChoices visible={choosingFloor} title={building?.label ?? 'Choose floor'} options={floors.map(id => ({ id, name: places.find(place => place.id === id)?.name ?? 'Reviewed floor' }))} selected={display?.floorId} onSelect={selectFloor} onClose={() => setChoosingFloor(false)} /></>;
}

function EndpointChoices({ endpoints, places, onSelect, onClose }: { endpoints: string[]; places: CampusScenePublished['places']; onSelect: (id: string) => void; onClose: () => void }) {
  const [search, setSearch] = useState(''), [page, setPage] = useState(1);
  const matches = endpoints.map(id => ({ id, label: places.find(place => place.id === id)?.name ?? 'Published entrance' })).filter(place => place.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  return <Section title="Reviewed path endpoints"><Field label="Find endpoint" value={search} onChangeText={value => { setSearch(value); setPage(1); }} />{matches.slice((page - 1) * 8, page * 8).map(place => <Button key={place.id} title={place.label} kind="secondary" onPress={() => onSelect(place.id)} />)}<DomainPages page={page} hasMore={page * 8 < matches.length} onChange={setPage} /><Button title="Close choices" kind="secondary" onPress={onClose} /></Section>;
}
function WalkingResult({ route, places, onFloor }: { route: SceneWalkingRoute; places: CampusScenePublished['places']; onFloor: (floor: string | null) => void }) {
  if (route.status === 'unavailable') return <Notice tone="warning" message={({ network_unavailable: 'No reviewed walking network is published.', origin_unmapped: 'No authored entrance is linked to that starting place.', destination_unmapped: 'No authored entrance is linked to that destination.', no_path: 'No open reviewed route connects these places. A straight-line shortcut is not assumed.', same_place: 'You selected the same starting place and destination.' })[route.reason]} />;
  const floors = [...new Set(route.segments.map(segment => segment.floorId))];
  return <>
    <Notice message={route.unit === 'metres' ? `Reviewed drawing length · approximately ${Math.round(route.length)} m. This is advisory drawing length, with no measured travel time.` : 'The route follows reviewed drawing links. This relative drawing does not provide metres or a travel time.'} />
    {floors.map(floor => <Button key={floor ?? 'outdoors'} title={`Show ${floor ? places.find(place => place.id === floor)?.name ?? 'authored floor' : 'outdoor segment'}`} kind="secondary" onPress={() => onFloor(floor)} />)}
    {route.legs?.filter(leg => leg.kind !== 'walk').map((leg, index) => <Row key={`${leg.elementId}:${index}`} title={`${leg.kind === 'lift' ? 'Lift' : leg.kind === 'stairs' ? 'Stairs' : 'Entrance'} · ${leg.label}`} detail={`${leg.fromFloorId ? places.find(place => place.id === leg.fromFloorId)?.name ?? 'Recorded floor' : 'Outside'} → ${leg.toFloorId ? places.find(place => place.id === leg.toFloorId)?.name ?? 'Recorded floor' : 'Outside'}`} />)}
    <DomainText>Declared step-free access is an administrator’s reviewed property, rather than independent accessibility certification.</DomainText>
  </>;
}
