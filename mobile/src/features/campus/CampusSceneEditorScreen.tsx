import { suggestSceneWalkingLinks } from '../../../../packages/contracts/src/campus-scenes/sceneWalkingSuggestions';
import { campusAreaBoundaryIssue } from './CampusAreaMapPolicy';
import { campusPlaceLabel } from '../../lib/campus-place-label';
import { countLabel } from '../../lib/workspace-labels';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Image, Keyboard, Linking, Platform, Text, View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useIsFocused } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useFocusOnOperatingPane, useOperatingPaneDimensions } from '../../ui/OperatingPane';
import * as Crypto from 'expo-crypto';
import type { CampusSceneImage, CampusSceneReceipt, CampusSceneWorkspace, ReviewedScenePlacesRequest } from '../../../../packages/contracts/src/campus-scenes/contracts';
import type { CampusSceneDocument, CampusSceneElement, CampusSceneLocation, CampusScenePoint, CampusSceneSpace, CampusSceneImportCapabilities } from '../../../../packages/contracts/src/campus-scenes/types';
import type { CampusSpace, InstitutionSetup } from '../../../../packages/contracts/src/institution';
import type { CampusSceneAsset } from '../../../../packages/contracts/src/campus-scenes/sceneAssets';
import { clampPoint, defaultPoints, draftIssues, geometryType, moveElement } from '../../../../packages/contracts/src/campus-scenes/sceneEditing';
import { mergeFloorPlanProposal, type SceneFloorPlanContext } from '../../../../packages/contracts/src/campus-scenes/sceneFloorPlans';
import { furnishSceneRoom, type RoomFurnishingTemplate } from '../../../../packages/contracts/src/campus-scenes/sceneRoomTemplates';
import { sceneOnboardingReadiness } from '../../../../packages/contracts/src/campus-scenes/sceneSetupReadiness';
import type { ScenePlaceKind } from '../../../../packages/contracts/src/campus-scenes/scenePlaceProposals';
import { scenePlaceFocus } from '../../../../packages/contracts/src/campus-scenes/scenePlaceCamera';
import { useSession } from '../../auth/SessionProvider';
import { apiFetch, getApiOrigin } from '../../lib/api';
import { campusImageMatchesUpload } from '../../lib/campus-scene-image';
import { useApi } from '../../lib/query';
import { canResumeCampusMapSetup, canStartCampusMapSetup, campusSceneEditorFocus, campusSceneGuideIntent, campusSceneSourceState, nativeSceneDocument, retainedCampusMapBoundary } from '../../lib/campus-scene-policy';
import { applyCampusMapHints, assistedFacilityReview, campusMapAssistance, campusPublicResearchStatus, type CampusMapAssistance } from '../../lib/campus-map-assistance';
import { campusEditBox, campusRotationPoints, placeCampusElement, rotateCampusElement, transformCampusElement, type CampusTransformHandle } from '../../lib/campus-direct-edit';
import { useSceneHistory } from '../../lib/campus-scene-history';
import { useNativePendingAction, type NativePendingAction, type NativePendingFile, type NativePendingInput } from '../../lib/native-pending-action';
import { shareCampusDraft } from '../../lib/share-local-document';
import { useOperationContext } from '../../lib/use-operation-context';
import { useNativeSceneLighting } from '../../lib/native-scene-lighting';
import { campusSceneFloorBelongsToBuilding } from '../../lib/campus-scene-inspector';
import { Alert } from '../../ui/Alert';
import { useTheme } from '../../ui/theme';
import { ScreenBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { Button, Empty, Field, Loading, Notice, Page, Row, SearchField, Section } from '../../ui/components';
import { LabeledSwitch, ChoiceMenu, ControlButton, Disclosure } from '../../ui/DomainControls';
import { DomainPages, DomainText, domainHref, domainParams, type DomainScreenProps } from '../DomainScreenSupport';
import { NativePlaceCreate } from '../CanonicalSpaceCreate';
import { CampusMapCanvas, initialCampusCamera } from './CampusMapCanvas';
import { CampusSceneInspector } from './CampusSceneInspector';
import { CampusSceneSourceIntake, type NativeCampusSourceRequest } from './CampusSceneSourceIntake';
import { CampusScenePlaceBatchReview, type CampusScenePlaceReview } from './CampusScenePlaceBatchReview';
import { CampusSceneFloorPlanIntake, type NativeFloorPlanIntakeRequest } from './CampusSceneFloorPlanIntake';
import { CampusSceneRoomFurnishing } from './CampusSceneRoomFurnishing';
import { useCampusSceneImage } from './useCampusSceneImage';
import { CampusAreaMap, type CampusAreaPoint, type CampusAreaResearch, type CampusAreaResearchForm } from './CampusAreaMap';
import type { CampusAreaSearchResult } from './CampusAreaMapFind';
import { CampusMapAreaReview, canGuideCampusFacilities, type CampusMapReviewHint, type CampusMapReviewHints } from './CampusMapAreaReview';
import { CampusIndoorMapping, type CampusIndoorSave } from './CampusIndoorMapping';
import type { PublicFloorPlanRequest } from './CampusIndoorPlanDiscovery';
import { campusInteriorBuildings, campusInteriorSetupStage } from './campus-interior-buildings';
import { CampusSetupWorkspace } from './CampusSetupWorkspace';
import { CampusLayoutCommandGroup, CampusLayoutWorkbench, type CampusLayoutInsets } from './CampusLayoutWorkbench';
import type { CampusMapDropSurface } from './CampusMapCanvas.types';
import { CampusLayoutAssetPicker, type CampusLayoutAssetDrag } from './CampusLayoutAssetPicker';
import { CampusControl } from './CampusWorkspace';
import { PlusIcon } from 'phosphor-react-native/src/icons/Plus';
import { MinusIcon } from 'phosphor-react-native/src/icons/Minus';
import { CrosshairSimpleIcon } from 'phosphor-react-native/src/icons/CrosshairSimple';

export const emptyNativeScene=(name:string):CampusSceneDocument=>({schema_version:1,name,bounds:{width:1000,height:800,unit:'relative'},source:{kind:'manual',label:'Manually drawn campus'},elements:[]});
type DownloadedFloorPlan = {kind:'public_floor_plan';buildingId:string;floorId:string|null;floorLabel:string};
type AvailableFloorPlan = DownloadedFloorPlan & {image:CampusSceneImage;label:string};
type CampusSceneEditorProps = DomainScreenProps & {
 schoolId: string; campusId: string; mapFirst?: boolean;
 onChooseCampus?: () => void; onViewPublished?: () => void;
};
type FeatureDrawing = {
 element: CampusSceneElement;
 intent: 'add' | 'redraw';
 points: CampusScenePoint[];
 assertCurrent: () => void;
};
export function CampusSceneEditorScreen({href,onNavigate,schoolId,campusId,mapFirst,onChooseCampus,onViewPublished}:CampusSceneEditorProps){
 useFocusOnOperatingPane();
 const session=useSession(),identity=JSON.stringify([session.scopeKey,schoolId,campusId]),root=`/api/v1/schools/${encodeURIComponent(schoolId)}/campus-scenes/${encodeURIComponent(campusId)}/`,query=useApi<CampusSceneWorkspace>(root+'workspace/'),lastKnown=useRef<{identity:string;workspace:CampusSceneWorkspace}|null>(null);
 if(query.data?.campus.id===campusId)lastKnown.current={identity,workspace:query.data};
 const workspace=lastKnown.current?.identity===identity?lastKnown.current.workspace:null;
 if(!workspace&&query.isPending)return <Page title="Campus layout"><Loading/></Page>;
 if(!workspace)return <Page title="Campus layout"><Empty title="This campus draft could not be confirmed" message={query.error?.message} onRetry={()=>void query.refetch()}/></Page>;
 const sourceError=query.error?.message??(query.data?.campus.id!==campusId?'The current campus source could not be confirmed.':'');
 return <NativeSceneEditor key={identity} {...{href,onNavigate,schoolId,campusId,root,sourceError,mapFirst,onChooseCampus,onViewPublished}} workspace={workspace} reload={async()=>{const result=await query.refetch({throwOnError:true});if(!result.data||result.data.campus.id!==campusId)throw new Error('The refreshed source belongs to another campus.');return result.data;}}/>;
}
function NativeSceneEditor({href,onNavigate,schoolId,campusId,root,workspace,reload,sourceError,mapFirst,onChooseCampus,onViewPublished}:CampusSceneEditorProps & {root:string;workspace:CampusSceneWorkspace;sourceError:string;reload():Promise<CampusSceneWorkspace>}){
 const session=useSession(),client=useQueryClient(),capture=useOperationContext(JSON.stringify([href,schoolId,campusId])),{width}=useOperatingPaneDimensions(),focused=useIsFocused(),{colors}=useTheme();
 const wideLayout=width>=900;
 const compactLayout=width<600;
 const history=useSceneHistory(workspace.scene?.draft??workspace.scene?.published?.document??emptyNativeScene(workspace.campus.name));
 const guide=campusSceneGuideIntent(href);
 const initialFocus=useRef(campusSceneEditorFocus(history.document,guide?.element??domainParams(href).get('element_id'))).current;
 const document=history.document,current=useRef(document),knownRevision=useRef(workspace.scene?.revision??0);current.current=document;knownRevision.current=Math.max(knownRevision.current,workspace.scene?.revision??0);
 const params=domainParams(href),requestedIndoor=params.get('indoor')==='1';
 const requestedBuilding=requestedIndoor?params.get('indoor_building'):null;
 const requestedBuildingId=requestedIndoor?params.get('indoor_building_id'):null;
 const interiorRequestKey=requestedIndoor?JSON.stringify([requestedBuilding,requestedBuildingId]):'';
 const initialInterior=requestedIndoor&&!sourceError
  ? campusInteriorSetupStage(document,workspace.spaces,!workspace.scene||workspace.scene.draft!==null) : null;
 const initialPanel=guide?.panel??(initialInterior?initialInterior==='reopen'?null:initialInterior:!initialFocus.selected
   ? canStartCampusMapSetup(workspace,campusId,!sourceError) ? 'map'
     : canResumeCampusMapSetup(workspace,campusId,!sourceError) ? 'preview' : null
   : null);
 const [aerialReturn,setAerialReturn]=useState<'map'|'preview'|null>(null);
 const [draftOpen,setDraftOpen]=useState(!workspace.scene||workspace.scene.draft!==null),[revision,setRevision]=useState(workspace.scene?.revision??0),[published,setPublished]=useState(workspace.scene?.published_version??null),[spaces,setSpaces]=useState<CampusSceneSpace[]>(workspace.spaces.map(p=>({...p,campus_id:campusId}))),[selected,setSelected]=useState<string|null>(initialFocus.selected),[floor,setFloor]=useState<string|null>(initialFocus.floor),[panel,setPanel]=useState<'map'|'preview'|'assisted'|'publication'|'indoor'|'source'|'add'|'tools'|'items'|'review'|'places'|'floorplan'|null>(initialPanel??(wideLayout&&!initialFocus.selected&&(!workspace.scene||workspace.scene.draft!==null)?'add':null)),[mode,setMode]=useState<'2d'|'2.5d'>(initialFocus.selected?initialFocus.mode:'2d'),[camera,setCamera]=useState(initialCampusCamera),[creating,setCreating]=useState(false),[floorPlan,setFloorPlan]=useState<SceneFloorPlanContext|null>(null),[search,setSearch]=useState(''),[page,setPage]=useState(1),[onlyPending,setOnlyPending]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState(''),[preparing,setPreparing]=useState(false),[floorImageId,setFloorImageId]=useState<string|undefined>(),[showGuide,setShowGuide]=useState(true),[reviewChecks,setReviewChecks]=useState({signature:'',values:[false,false,false]});
 const [drawing,setDrawing]=useState<FeatureDrawing|null>(null);
 const [detailsOpen,setDetailsOpen]=useState(!!initialFocus.selected);
 const [placement,setPlacement]=useState<CampusSceneAsset|null>(null);
 const placementIntent=useRef<{preset:CampusSceneAsset; floor:string|null; assertCurrent:()=>void}|null>(null);
 const [mapInsets,setMapInsets]=useState<CampusLayoutInsets>({top:104,bottom:68,left:0,right:0,allowFitPan:true});
 const [panMode,setPanMode]=useState(false),[spacePan,setSpacePan]=useState(false);
 const panning=panMode||spacePan;
 const assetDrag=useRef<CampusSceneAsset|null>(null);
 const dropSurface=useRef<CampusMapDropSurface|null>(null);
 const dragPoint=useSharedValue<CampusScenePoint|null>(null),autoPanned=useSharedValue(false);
 const cancelPlacement=()=>{
  if(assetDrag.current)dropSurface.current?.finish(null);
  assetDrag.current=null;dragPoint.value=null;autoPanned.value=false;
  placementIntent.current=null;setPlacement(null);
 };
 useEffect(()=>{
  if(Platform.OS!=='web'||!focused)return;
  const start=(event:KeyboardEvent)=>{
   if(event.code!=='Space'||event.defaultPrevented||event.repeat||event.ctrlKey||event.metaKey||event.altKey)return;
   if(event.target instanceof HTMLElement&&event.target.closest('button,input,textarea,select,a,[contenteditable],[role=button],[role=slider]'))return;
   event.preventDefault();setSpacePan(true);
  };
  const stop=(event:KeyboardEvent)=>{if(event.code==='Space')setSpacePan(false);};
  const blur=()=>setSpacePan(false);
  window.addEventListener('keydown',start);window.addEventListener('keyup',stop);window.addEventListener('blur',blur);
  return()=>{window.removeEventListener('keydown',start);window.removeEventListener('keyup',stop);window.removeEventListener('blur',blur);blur();};
 },[focused]);
 const [indoorBuilding,setIndoorBuilding]=useState<string|null>(()=>document.elements.find(element=>element.id===initialFocus.selected&&element.kind==='building')?.space_id??null);
 const [indoorTarget,setIndoorTarget]=useState(requestedBuilding);
 const [indoorTargetId,setIndoorTargetId]=useState(requestedBuildingId);
 const [floorplanReturn,setFloorplanReturn]=useState(false);
 const [publicPlan,setPublicPlan]=useState<AvailableFloorPlan|null>(null);
 const indoorReturn=useRef<'preview'|null>(null);
 const interiorEntry=useRef(!sourceError?interiorRequestKey:''),continueIndoors=useRef(requestedIndoor);
 const leaveIndoor=useRef(false);
 const indoorEditing=useRef(false);
 const trackIndoorEditing=useCallback((editing:boolean)=>{indoorEditing.current=editing;},[]);
 const endIndoor=()=>{
  leaveIndoor.current=requestedIndoor;
  setPanel(indoorReturn.current);
 };
 const [mapBoundary,setMapBoundary]=useState<CampusAreaPoint[]>(()=>document.source.drawn_boundary??[]);
 const [mapAttempted,setMapAttempted]=useState(false);
 const [mapMatch,setMapMatch]=useState<CampusAreaSearchResult>();
 const [mapResearch,setMapResearch]=useState<CampusAreaResearchForm>({});
 const [assistance,setAssistance]=useState<CampusMapAssistance|null>(null);
 const [confirmedFacilities,setConfirmedFacilities]=useState<CampusMapReviewHints>({});
 const [mapPlaceKinds,setMapPlaceKinds]=useState<ReadonlyMap<string,ScenePlaceKind>>(()=>new Map());
 const working=useRef(false),imageReceipt=useRef<CampusSceneImage|null>(null),uploadedImage=useRef<CampusSceneImage|null>(null),lookupReceipt=useRef<CampusSceneLocation[]>([]),floorBase=useRef<CampusSceneDocument|null>(null),image=useCampusSceneImage(schoolId,campusId,document.source.image_asset_id),floorImage=useCampusSceneImage(schoolId,campusId,floorImageId),lighting=useNativeSceneLighting(workspace.campus.timezone),setup=useApi<InstitutionSetup>(panel==='places'?`/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`:null),capabilities=useApi<CampusSceneImportCapabilities>(root+'imports/capabilities/');
 const scope=useMemo(()=>({actorId:session.user!.id,schoolId,mode:session.environment.mode,namespaceId:session.environment.namespace_id??null,origin:getApiOrigin()}),[session.user?.id,schoolId,session.environment.mode,session.environment.namespace_id]);
 const accepted=(value:CampusSceneWorkspace,assertCurrent:()=>void,action:NativePendingAction)=>{
  if(value.campus.id!==campusId)throw new Error('The refreshed draft belongs to another campus.');
  knownRevision.current=Math.max(knownRevision.current,value.scene?.revision??0);
  const receipt=action.receipt as Record<string,unknown>|undefined;if(!receipt)throw new Error('The exact layout receipt is unavailable.');assertCurrent();
  if(/\/(draft|publish|reopen|reviewed-places)\/$/.test(action.endpoint)){
   const saved=receipt as unknown as CampusSceneReceipt;if(value.scene?.id!==saved.id||(value.scene?.revision??0)<saved.revision)throw new Error('The current saved layout does not confirm the retained scene receipt.');
   const next=value.scene!.draft??value.scene!.published?.document;if(!nativeSceneDocument(next))throw new Error('The saved campus layout is unavailable.');
   client.setQueryData(['campus',session.scopeKey,root+'workspace/'],value);
   if(action.endpoint.endsWith('/publish/')){
    void client.invalidateQueries({queryKey:['campus',session.scopeKey,root+'published/'],exact:true});
    if(panel==='publication'||panel==='review')setPanel(null);
   }
   const interiorStage=continueIndoors.current&&value.scene!.draft
    ? campusInteriorSetupStage(next,value.spaces,true) : null;
   if(interiorStage&&interiorStage!=='reopen'&&action.endpoint.endsWith('/reopen/'))setPanel(interiorStage);
   setDraftOpen(value.scene!.draft!==null);setRevision(value.scene!.revision);setPublished(value.scene!.published_version);setSpaces(value.spaces.map(p=>({...p,campus_id:campusId})));history.acceptSaved(next);setFloorPlan(null);floorBase.current=null;
   const guidedPlaceSave=action.endpoint.endsWith('/reviewed-places/')&&(panel==='assisted'||panel==='preview'||panel==='map');
   if(guidedPlaceSave){setConfirmedFacilities({});setMapPlaceKinds(new Map());setSelected(null);}
   setNotice(value.scene!.revision>saved.revision?'Your action was saved; a newer campus draft or publication is now displayed.':action.endpoint.endsWith('/publish/')?'Campus view published. All apps now read this reviewed version.':guidedPlaceSave?'Facilities saved with your campus layout.':'Campus draft saved.');
   if(action.endpoint.endsWith('/reviewed-places/')){
    const mappings=Array.isArray(receipt.mappings)?receipt.mappings as Array<{proposal_id:string;space_id:string}>:[];
    const mappedFloor=mappings.find(row=>row.proposal_id==='floor_plan_target')?.space_id;
    if(mappedFloor&&value.spaces.some(row=>row.id===mappedFloor&&row.kind==='floor'&&row.status!=='inactive')){setFloor(mappedFloor);setSelected(null);setMode('2d');}
    if(panel==='indoor'){endIndoor();setNotice('Indoor mapping saved.');}
    else if(floorplanReturn&&mappedFloor){setFloorplanReturn(false);setPanel('indoor');}
    else if(interiorStage==='indoor'&&guidedPlaceSave){indoorReturn.current='preview';setPanel('indoor');}
    else setPanel(guidedPlaceSave?'preview':null);
   }
  }else if(action.endpoint.endsWith('/floor-plan-download/')){
   const target=action.continuation as DownloadedFloorPlan;
   const image=receipt.image as CampusSceneImage;
   setPublicPlan({...target,image,label:receipt.label as string});
   setFloorImageId(image.id);setIndoorBuilding(target.buildingId);setIndoorTarget(null);setFloorplanReturn(true);setPanel('floorplan');
  }else if(action.endpoint.endsWith('/images/')){const result=receipt.image as CampusSceneImage;if(action.payload.kind!=='multipart'||result.id!==action.clientId||!campusImageMatchesUpload(result,action.payload.file))throw new Error('The image receipt does not match the original upload.');imageReceipt.current=result;uploadedImage.current=result;setNotice('Source image saved. Continue with its layout or select the source again if you left this step.');}
  else if(action.endpoint.endsWith('/imports/lookup/'))lookupReceipt.current=receipt.locations as CampusSceneLocation[];
  else if(action.endpoint.endsWith('/imports/')){
   const proposed=receipt.document;if(!nativeSceneDocument(proposed))throw new Error('The source layout could not be verified.');
   const continuation=action.continuation as {kind:'floor_plan';buildingId:string;floorId:string|null;newFloor?:{name:string;code:string};baseDocument:CampusSceneDocument}|undefined;
   if(continuation){if(action.payload.kind==='json'){const payload=JSON.parse(action.payload.body);setFloorImageId(payload.image_asset_id);}const base=continuation.baseDocument,building=base.elements.find(e=>e.kind==='building'&&e.space_id===continuation.buildingId);if(!building)throw new Error('The original mapped building is unavailable.');const merged=mergeFloorPlanProposal(base,proposed,building,continuation.floorId,Crypto.randomUUID);floorBase.current=base;history.change(merged.document);setFloorPlan({buildingId:continuation.buildingId,buildingElementId:building.id,floorId:continuation.floorId,newFloor:continuation.newFloor,elementIds:merged.elementIds,imageBounds:merged.imageBounds});setFloor(continuation.floorId);setMode('2d');setPanel(merged.elementIds.length?'places':null);}
   else{
    const mapResult=campusMapAssistance(receipt.assistance);
    const payload=action.payload.kind==='json' ? JSON.parse(action.payload.body) as {kind?:string;boundary?:CampusAreaPoint[]} : {};
    const fromBoundary=payload.kind==='map_area';
    setMapBoundary(fromBoundary?(proposed.source.drawn_boundary??payload.boundary??[]):[]);
    setAssistance(mapResult);setMapPlaceKinds(new Map());setConfirmedFacilities({});
    const interiorStage=fromBoundary&&continueIndoors.current ? campusInteriorSetupStage(proposed,spaces,true) : null;
    history.change(proposed);setFloor(null);
    if(proposed.source.image_asset_id)setShowGuide(true);
    setMode(proposed.elements.length&&!proposed.source.map_coverage&&!proposed.source.image_asset_id?'2.5d':'2d');
    setPanel(interiorStage==='assisted'?'assisted':fromBoundary?'preview':null);
   }
   setSelected(null);setCamera(initialCampusCamera);setNotice('Layout prepared. Review names, positions and campus links before saving or publishing.');
  }
 };
 const write=useNativePendingAction<CampusSceneWorkspace>({scope,domain:'campus',ownerHref:href,refreshPath:root+'workspace/',captureOperation:capture,accepted});
 const retainedBoundary=useMemo(()=>retainedCampusMapBoundary(write.action,root+'imports/'),[write.action,root]);
 const sourceState=campusSceneSourceState(revision,knownRevision.current,!!sourceError),locked=write.locked||preparing||!draftOpen||sourceState!=='current',dirty=history.dirty||!!drawing||!!floorPlan,formOpen=creating||panel==='map'||panel==='preview'||panel==='assisted'||panel==='publication'||panel==='indoor'||panel==='places'||panel==='source'||panel==='floorplan',controlsLocked=locked||formOpen;
 useScreenExitGuard({blocked:write.busy||preparing,dirty:dirty&&!write.action,title:'Leave this campus draft?',message:'Unsaved drawing changes will be discarded. Saved drafts and retained commands remain available.'});
 useEffect(()=>{
  if (placement&&(controlsLocked||!focused||mode!=='2d')) cancelPlacement();
 },[placement,controlsLocked,focused,mode]);
 const select=document.elements.find(e=>e.id===selected),items=document.elements.filter(e=>(!onlyPending||e.review_state!=='reviewed')&&`${e.label} ${e.kind}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),actualPage=Math.min(page,Math.max(1,Math.ceil(items.length/8)));
 useLayoutEffect(()=>{
  if(!requestedIndoor){interiorEntry.current='';continueIndoors.current=false;return;}
  if(interiorEntry.current===interiorRequestKey||sourceState!=='current')return;
  interiorEntry.current=interiorRequestKey;
  if(dirty||indoorEditing.current||creating||write.locked||preparing||panel==='source'||panel==='floorplan')return;
  continueIndoors.current=true;
  setIndoorTarget(requestedBuilding);
  setIndoorTargetId(requestedBuildingId);
  const stage=campusInteriorSetupStage(document,spaces,draftOpen);
  if(stage==='reopen')return;
  if(stage==='indoor'){
   indoorReturn.current=panel==='preview'?'preview':null;
   setIndoorBuilding(select?.kind==='building'?select.space_id:null);
  }else setSelected(null);
  setPanel(stage);
 },[requestedIndoor,requestedBuilding,requestedBuildingId,interiorRequestKey,sourceState,dirty,creating,write.locked,preparing,panel,document,spaces,draftOpen,select]);
 useEffect(()=>{
  if(!leaveIndoor.current||panel==='indoor'||write.busy||preparing)return;
  leaveIndoor.current=false;
  if(requestedIndoor)onNavigate(domainHref('/more/virtual-campus',domainParams(href),{indoor:undefined,indoor_building:undefined,indoor_building_id:undefined}));
 },[href,panel,requestedIndoor,write.busy,preparing,onNavigate]);
 const outlineOnly=!!document.source.map_coverage&&document.elements.length===1&&document.elements[0]?.id==='map-boundary';
 const focusElement=(mode==='2.5d'||panel==='preview'||panel==='assisted'||panel==='publication'?selected:null)??(outlineOnly&&panel==='preview'?'map-boundary':null);
 const focus=useMemo(()=>scenePlaceFocus(document,focusElement,floorPlan?'2d':mode,floor),[document,focusElement,mode,floor,floorPlan]);
 const change=(next:CampusSceneDocument)=>{if(locked)return;history.change(next);setError('');};
 const update=(next:CampusSceneElement)=>change({...document,elements:document.elements.map(e=>e.id===next.id?next:e)});
 const task=async(fn:(check:()=>void)=>Promise<void>)=>{if(working.current||write.locked||sourceState!=='current')return false;working.current=true;setPreparing(true);setError('');try{const check=capture();await fn(check);check();return true;}catch(cause){setError(cause instanceof Error?cause.message:'The layout action could not be completed.');return false;}finally{working.current=false;setPreparing(false);}};
 const reloadSource=async(adopt=false)=>{if(working.current||write.locked)return;working.current=true;setPreparing(true);setError('');try{const check=capture(),value=await reload();check();if(adopt){const next=value.scene?.draft??value.scene?.published?.document??emptyNativeScene(value.campus.name);if(!nativeSceneDocument(next))throw new Error('The current saved draft could not be read. Your local changes were retained.');history.acceptSaved(next);knownRevision.current=value.scene?.revision??0;setRevision(value.scene?.revision??0);setDraftOpen(!value.scene||value.scene.draft!==null);setPublished(value.scene?.published_version??null);setSpaces(value.spaces.map(p=>({...p,campus_id:campusId})));setFloorPlan(null);floorBase.current=null;setAssistance(null);setMapBoundary(next.source.drawn_boundary??[]);setConfirmedFacilities({});setMapPlaceKinds(new Map());setFloorImageId(undefined);setDrawing(null);setSelected(null);setFloor(null);setPanel(null);setCreating(false);setCamera(initialCampusCamera);setNotice('Current saved campus draft loaded.');}}catch(cause){setError(cause instanceof Error?cause.message:'The current source could not be checked. Your local changes were retained.');}finally{working.current=false;setPreparing(false);}};
 const loadCurrent=()=>{if(dirty||panel==='source'||panel==='floorplan'){const check=capture();Alert.alert('Discard unsaved layout changes?', 'Load the current saved campus draft. Unsaved drawing, floor-plan and source choices will be discarded.',[{text:'Keep editing',style:'cancel'},{text:'Load saved draft',style:'destructive',onPress:()=>{try{check();void reloadSource(true);}catch{}}}]);}else void reloadSource(true);};
 const input=(suffix:string,body:Record<string,unknown>,extra:Partial<NativePendingInput>={}):NativePendingInput=>({endpoint:root+suffix+'/',method:suffix==='draft'?'PUT':'POST',serverKey:'idempotency_key',body,source:{kind:'campus_scene',sourceId:campusId,revision},...extra});
 const send=async(suffix:string,body:Record<string,unknown>,extra:Partial<NativePendingInput>={})=>{const ok=await write.run(input(suffix,body,extra));if(!ok)throw new Error('The layout action is not yet confirmed. Recover its retained original request before continuing.');};
 const upload=async(file:NativePendingFile,check:()=>void):Promise<CampusSceneImage>=>{check();if(knownRevision.current>revision)throw new Error('The campus draft changed. Your original file is retained; review the current saved draft before importing.');const cached=uploadedImage.current;if(cached&&campusImageMatchesUpload(cached,file))return cached;imageReceipt.current=null;await send('images',{}, {multipart:{fields:{rights_confirmed:true},file}});check();const receipt=imageReceipt.current as CampusSceneImage|null;if(!receipt)throw new Error('The saved image receipt is unavailable.');if(knownRevision.current>revision)throw new Error('The campus draft changed while the source image was saved. Your original file is retained; review the current saved draft before importing.');return receipt;};
 const lookupCampus=async(query:string)=>{
  const check=capture();
  // The owning API meters and records this search. Its result only selects a map
  // viewport, so a provider timeout cannot reserve the layout write journal.
  const result=await apiFetch<{locations:CampusSceneLocation[]}>(root+'imports/lookup/',{
    method:'POST',body:JSON.stringify({query,idempotency_key:Crypto.randomUUID()}),
  });
  check();
  if(!Array.isArray(result.locations)||result.locations.length>100)throw new Error('The campus search result could not be verified.');
  return result.locations;
 };
 const openMapSource=()=>{
  if(controlsLocked)return;
  const open=()=>{setSelected(null);setPanel('map');};
  if(!document.elements.length&&document.source.kind==='manual'&&!document.source.image_asset_id){open();return;}
  const check=capture();
  Alert.alert('Start a layout from the map?', 'A generated layout replaces the drawing in your editor. You can undo the replacement before saving.', [
   {text:'Keep editing',style:'cancel'},
   {text:'Open map',onPress:()=>{try{check();open();}catch{}}},
  ]);
 };
 const importMapArea=(boundary:CampusAreaPoint[],research?:CampusAreaResearch)=>task(async()=>{
  setMapBoundary(boundary);
  setMapAttempted(true);
  await write.run(input('imports',{kind:'map_area',label:workspace.campus.name.slice(0,160),boundary,...(research?{research}:{})}));
 });
 const useOutlineOnly=(boundary:CampusAreaPoint[])=>{
  if(locked||campusAreaBoundaryIssue(boundary))return;
  const north=Math.max(...boundary.map(point=>point.latitude)),south=Math.min(...boundary.map(point=>point.latitude));
  const west=Math.min(...boundary.map(point=>point.longitude)),east=Math.max(...boundary.map(point=>point.longitude));
  const latitudeScale=111320,longitudeScale=latitudeScale*Math.cos((north+south)/2*Math.PI/180);
  const width=(east-west)*longitudeScale+40,height=(north-south)*latitudeScale+40;
  const points=boundary.map(point=>({x:(point.longitude-west)*longitudeScale+20,y:(north-point.latitude)*latitudeScale+20}));
  history.change({...emptyNativeScene(workspace.campus.name),bounds:{width,height,unit:'metres'},
    source:{kind:'open_map',label:'Drawn campus boundary',drawn_boundary:boundary,map_coverage:'boundary_only_unavailable'},
    elements:[{id:'map-boundary',kind:'surface',label:'Drawn campus boundary',asset_key:'generic',
      geometry:{type:'polygon',points},floor_id:null,space_id:null,review_state:'needs_review'}]});
  setMapBoundary(boundary);setMapAttempted(false);setAssistance(null);setConfirmedFacilities({});setMapPlaceKinds(new Map());
  setSelected(null);setFloor(null);setMode('2d');setError('');setPanel('preview');
  setNotice('Boundary ready for review.');
 };
 const recoverMapArea=()=>{
  if(!retainedBoundary)return;
  if(write.resumeHref){onNavigate(write.resumeHref);return;}
  setError('');setPanel('map');setMapBoundary(retainedBoundary);setMapAttempted(true);
  void write.recover();
 };
 const continueMapReview=async(hints:CampusMapReviewHints)=>{
  if(locked)throw new Error('Wait until the current campus source is ready.');
  if(!Object.keys(hints).length){setSelected(null);setPanel('preview');return;}
  const ok=await task(async check=>{
   const latest=await reload();check();
   if((latest.scene?.revision??0)!==revision)throw new Error('The saved campus draft changed. Load the current draft before saving facilities.');
   const reviewed=assistedFacilityReview(current.current,hints,latest.spaces.map(place=>place.code));
   if(!reviewed.rows.length)throw new Error('These answers no longer match the current layout.');
   await send('reviewed-places',{...reviewed,expected_revision:revision});
  });
  if(!ok)throw new Error('The facility answers are retained here. Check the message above before continuing.');
 };
 const applyMapHint=(featureId:string,hint:CampusMapReviewHint)=>{
  if(locked)throw new Error('Wait until the current campus source is ready.');
  const result=applyCampusMapHints(current.current,{[featureId]:hint});
  const kind=result.kinds.get(featureId);
  if(!kind)throw new Error('Choose a use that matches this mapped feature.');
  history.change(latest=>applyCampusMapHints(latest,{[featureId]:hint}).document);
  setConfirmedFacilities(previous=>({...previous,[featureId]:hint}));
  setMapPlaceKinds(previous=>new Map(previous).set(featureId,kind));
 };
 const importSource=async(request:NativeCampusSourceRequest)=>{const ok=await task(async check=>{
  if(request.kind==='location')await send('imports',{kind:'location',location:request.location,radius_metres:request.radiusMetres});
  else if(request.kind==='markup')await send('imports',{kind:'markup',text:request.text,label:request.label});
  else if(request.kind==='geojson')await send('imports',{kind:'geojson',text:request.text,label:request.label.slice(0,160),attribution:request.attribution,rights_confirmed:true});
  else{const uploaded=await upload(request.file,check);if(request.traceOnly||capabilities.data?.image_analysis.available!==true){const longest=Math.max(uploaded.width,uploaded.height);history.change({...emptyNativeScene(workspace.campus.name),bounds:{width:Math.max(1,Math.round(uploaded.width/longest*1000)),height:Math.max(1,Math.round(uploaded.height/longest*1000)),unit:'relative'},source:{kind:request.sourceKind,label:request.label.slice(0,160),image_asset_id:uploaded.id,notes:'Uploaded source image for manual tracing. No places are inferred.'}});setPanel(null);setAssistance(null);setMapPlaceKinds(new Map());setMode('2d');setNotice('Source ready. Add a feature and trace its outline on the plan.');}else await send('imports',{kind:'image',image_asset_id:uploaded.id,label:request.label.slice(0,160),source_kind:request.sourceKind,instructions:request.instructions});}
 });if(!ok)throw new Error('Source preparation is unconfirmed. Review the retained original action.');};
 const prepareFloor=async(request:Omit<NativeFloorPlanIntakeRequest,'file'>,label:string,loadImage:(check:()=>void)=>Promise<CampusSceneImage>)=>{const ok=await task(async check=>{
  const base=current.current,building=campusInteriorBuildings(base,spaces).find(e=>e.space_id===request.buildingId),place=spaces.find(p=>p.id===request.buildingId),floorPlace=spaces.find(p=>p.id===request.floorId&&p.status!=='inactive'&&campusSceneFloorBelongsToBuilding(p,request.buildingId,spaces));if(!building||!place?.revision||request.floorId&&!floorPlace?.revision)throw new Error('Refresh the exact mapped building and floor before continuing.');
  const uploaded=await loadImage(check);check();setFloorImageId(uploaded.id);const continuation={kind:'floor_plan',buildingId:request.buildingId,floorId:request.floorId,newFloor:request.newFloor,baseDocument:base};
  if(request.traceOnly||(capabilities.data?.floor_plan_analysis?.available??capabilities.data?.image_analysis.available)!==true){const longest=Math.max(uploaded.width,uploaded.height),proposal={...emptyNativeScene(workspace.campus.name),bounds:{width:Math.max(1,Math.round(uploaded.width/longest*1000)),height:Math.max(1,Math.round(uploaded.height/longest*1000)),unit:'relative' as const}};const merged=mergeFloorPlanProposal(base,proposal,building,request.floorId,Crypto.randomUUID);floorBase.current=base;history.change(merged.document);setFloorPlan({buildingId:request.buildingId,buildingElementId:building.id,floorId:request.floorId,newFloor:request.newFloor,elementIds:[],imageBounds:merged.imageBounds});setPanel(null);setFloor(request.floorId);setMode('2d');setNotice('Floor plan ready for tracing. Review the floor and rooms together when finished.');}
  else await send('imports',{kind:'image',purpose:'floor_plan',source_kind:'site_plan',image_asset_id:uploaded.id,label:label.slice(0,160),instructions:request.instructions,target:{building_id:place.id,expected_building_revision:place.revision,...(floorPlace?{floor_id:floorPlace.id,expected_floor_revision:floorPlace.revision}:{})}},{continuation});
 });if(!ok)throw new Error('Floor-plan preparation is unconfirmed. Review the retained original action.');};

 const importFloor=(request:NativeFloorPlanIntakeRequest)=>prepareFloor(request,request.file.name,check=>upload(request.file,check));
 const downloadPublicPlan=async(request:PublicFloorPlanRequest)=>{
  if(locked||indoorEditing.current||session.environment.mode!=='live')throw new Error('Finish indoor edits before using another source.');
  const place=spaces.find(item=>item.id===request.buildingId&&item.status!=='inactive');
  if(!place?.revision||!campusInteriorBuildings(current.current,spaces).some(row=>row.space_id===place.id))
   throw new Error('Refresh the exact mapped building before continuing.');
  const floors=spaces.filter(item=>item.status!=='inactive'&&campusSceneFloorBelongsToBuilding(item,place.id,spaces));
  const floorName=request.floorLabel?.trim();
  const fold=(name:string)=>name.trim().normalize('NFC').toLocaleLowerCase();
  const candidates=floorName?floors.filter(item=>fold(item.name)===fold(floorName)):floors.filter(item=>item.id===request.floorId);
  const floorPlace=candidates.length===1?candidates[0]:undefined;
  if(candidates.length>1)throw new Error('Multiple mapped floors have this name. Rename one before using this source.');
  if(floorPlace&&!floorPlace.revision)throw new Error('Refresh the exact mapped floor before continuing.');
  const target={building_id:place.id,expected_building_revision:place.revision,
   ...(floorPlace?{floor_id:floorPlace.id,expected_floor_revision:floorPlace.revision}:{})};
  const continuation:DownloadedFloorPlan={kind:'public_floor_plan',buildingId:place.id,floorId:floorPlace?.id??null,
   floorLabel:floorName??floorPlace?.name??'Ground floor'};
  if(!await task(async()=>send('imports/floor-plan-download',{source_id:request.sourceId,rights_confirmed:true,target,
   ...(request.officialWebsite?{official_website:request.officialWebsite}:{})},{continuation})))
   throw new Error('Check the retained source request before retrying the download.');
 };
 const preparePublicPlan=(plan:AvailableFloorPlan,traceOnly:boolean)=>void prepareFloor({
  buildingId:plan.buildingId,floorId:plan.floorId,...(!plan.floorId?{newFloor:{name:plan.floorLabel,code:''}}:{}),
  instructions:'',rightsConfirmed:true,traceOnly,
 },plan.label,async()=>plan.image).then(()=>setPublicPlan(null)).catch(()=>{});
 const placementShape=(preset:CampusSceneAsset,id:string,points=defaultPoints(preset.kind,document.bounds)):CampusSceneElement=>{
  const {key,kind,label,...style}=preset;
  return {id,kind,label,asset_key:key,...style,
   geometry:{type:geometryType(kind),points},space_id:null,
   floor_id:floorPlan?.floorId??floor,parent_element_id:floorPlan?.buildingElementId??null,review_state:'needs_review'};
 };
 const beginDrawing=(element:CampusSceneElement,intent:FeatureDrawing['intent'],assertCurrent:()=>void,points:CampusScenePoint[]=[])=>{
  setDrawing({element,intent,assertCurrent,points});setPanel(null);setDetailsOpen(false);
  setSelected(intent==='redraw'?element.id:null);setMode('2d');setPanMode(false);setError('');
 };
 const stagePlacement=(preset:CampusSceneAsset,fromAssetDrag=false)=>{
  if(controlsLocked||drawing||document.elements.length>=2000||preset.kind==='room'&&!floor&&!floorPlan)return false;
  try {
   const assertCurrent=capture();
   if(!wideLayout){Keyboard.dismiss();if(!fromAssetDrag)setPanel(null);}
   if(!fromAssetDrag&&geometryType(preset.kind)==='polyline'){
    cancelPlacement();
    beginDrawing(placementShape(preset,Crypto.randomUUID(),[]),'add',assertCurrent);
    return true;
   }
   placementIntent.current={preset,floor,assertCurrent};
   setPlacement(preset);setSelected(null);setDetailsOpen(false);setMode('2d');setPanMode(false);setError('');
   return true;
  } catch(cause) {setError(cause instanceof Error?cause.message:'Choose the feature again to place it.');return false;}
 };
 const appendFeature=(element:CampusSceneElement)=>{
  history.change(scene=>({...scene,elements:[...scene.elements,element]}));
  setFloorPlan(previous=>previous?{...previous,elementIds:[...previous.elementIds,element.id]}:null);
  setSelected(element.id);setDetailsOpen(false);
 };
 const placeFeature=(point:CampusScenePoint)=>{
  const intent=placementIntent.current;
  if(!intent||controlsLocked||!focused||intent.floor!==floor||document.elements.length>=2000)return;
  cancelPlacement();
  try {intent.assertCurrent();} catch {return;}
  const id=Crypto.randomUUID();
  if(geometryType(intent.preset.kind)==='polyline'){
   beginDrawing(placementShape(intent.preset,id,[]),'add',intent.assertCurrent,[clampPoint(point,document.bounds)]);
  } else {
   if(!wideLayout)setPanel(null);
   appendFeature(placeCampusElement(placementShape(intent.preset,id),point,document));
  }
 };
 const finishAssetDrag=(preset:CampusSceneAsset,point:CampusScenePoint|null)=>{
  if(assetDrag.current!==preset)return;
  dragPoint.value=null;
  const mapPoint=dropSurface.current?.finish(point);
  assetDrag.current=null;
  if(mapPoint)placeFeature(mapPoint);
  else cancelPlacement();
 };
 const transformFeature=(element:CampusSceneElement,handle:CampusTransformHandle,delta:CampusScenePoint)=>{
  if(controlsLocked||!focused||drawing||placement||mode!=='2d'||selected!==element.id)return;
  try {capture()();} catch {return;}
  history.change(scene=>{
   if(!scene.elements.includes(element))return scene;
   const next=transformCampusElement(element,scene,handle,delta);
   return next===element?scene:{...scene,elements:scene.elements.map(item=>item===element?next:item)};
  });
 };
 const rotateFeature=(element:CampusSceneElement,degrees:number)=>{
  if(controlsLocked||!focused||panning||drawing||placement||mode!=='2d'||selected!==element.id||!document.elements.includes(element))return;
  try {capture()();} catch {return;}
  const next=rotateCampusElement(element,document,degrees);
  if(next===element){
   if(Number.isFinite(degrees)&&Math.abs(degrees%360)>=.01)setError('That turn would go beyond the map. Try a smaller turn or move the feature inward.');
   return;
  }
  update(next);
 };

 const drawingType=drawing?.element.geometry.type;
 const drawingMinimum=drawingType==='polygon'?3:drawingType==='polyline'?2:1;
 const cancelDrawing=()=>{setDrawing(null);setPanMode(false);setError('');};
 const addDrawingPoint=(point:CampusScenePoint)=>{
  if(!drawing||controlsLocked)return;
  try {drawing.assertCurrent();} catch {return;}
  const next=clampPoint(point,document.bounds);
  setDrawing(previous=>{
   if(!previous||previous.element!==drawing.element||previous.points.length>=500)return previous;
   const last=previous.points.at(-1);
   return last?.x===next.x&&last.y===next.y?previous:{...previous,points:[...previous.points,next]};
  });
 };
 const finishDrawing=()=>{
  if(!drawing||controlsLocked||drawing.points.length<drawingMinimum)return;
  try {drawing.assertCurrent();} catch(cause) {
   setError(cause instanceof Error?cause.message:'Return to this campus to finish drawing.');return;
  }
  const {element,points,intent}=drawing;
  if(intent==='add'&&document.elements.length>=2000||intent==='redraw'&&!document.elements.includes(element)){
   setError('This map changed. Cancel and start the drawing again.');return;
  }
  const next:CampusSceneElement={...element,geometry:{...element.geometry,points},review_state:'needs_review'};
  if(intent==='add')appendFeature(next);else update(next);
  cancelDrawing();
 };
 const remove=()=>{if(!select)return;const check=capture();Alert.alert('Remove this illustration?', 'Its canonical campus place and resources stay in the campus directory. Child illustrations remain available for review.',[{text:'Keep',style:'cancel'},{text:'Remove',style:'destructive',onPress:()=>{try{check();change({...document,elements:document.elements.filter(e=>e.id!==select.id).map(e=>e.parent_element_id===select.id?{...e,parent_element_id:null,review_state:'needs_review'}:e)});if(floorPlan)setFloorPlan({...floorPlan,elementIds:floorPlan.elementIds.filter(id=>id!==select.id)});setSelected(null);}catch{}}}]);};
 const duplicate=()=>{if(!select||locked||document.elements.length>=2000)return;const next=moveElement({...select,id:Crypto.randomUUID(),source_feature_id:undefined,label:(select.label+' copy').slice(0,160),space_id:null,holding_id:null,navigation:undefined,navigation_connector:undefined},document.bounds.width*.02,document.bounds.height*.02,document.bounds);change({...document,elements:[...document.elements,next]});if(floorPlan)setFloorPlan({...floorPlan,elementIds:[...floorPlan.elementIds,next.id]});setSelected(next.id);};
 const furnish=(template:RoomFurnishingTemplate)=>{if(!select||locked)return;const result=furnishSceneRoom(document,select,template,Crypto.randomUUID);if(document.elements.length+result.elements.length>2000){setError('This furnishing exceeds the layout limit.');return;}change({...document,elements:[...document.elements,...result.elements]});if(floorPlan)setFloorPlan({...floorPlan,elementIds:[...floorPlan.elementIds,...result.elements.map(e=>e.id)]});setNotice(`${result.elements.length} editable furnishings added${result.omitted?`; ${result.omitted} did not fit inside the room`:''}. Link real equipment separately.`);};
 const saveIndoor=async(value:CampusIndoorSave)=>{
  const ok=await task(async()=>send(value.rows.length?'reviewed-places':'draft',{
   document:value.document,expected_revision:revision,...(value.rows.length ? {rows:value.rows} : {}),
  }));
  if(!ok)throw new Error('The indoor changes are still here. Check the saved layout before retrying.');
  endIndoor();setNotice('Indoor mapping saved.');
 };
 const reviewPlaces=async(body:CampusScenePlaceReview)=>{const ok=await task(async()=>{await send('reviewed-places',body as unknown as Record<string,unknown>);await setup.refetch({throwOnError:true});});if(!ok)throw new Error('Place review is unconfirmed. Recover its exact original request.');};
 const issues=draftIssues(document),signature=JSON.stringify(document),checks=reviewChecks.signature===signature?reviewChecks.values:[false,false,false],readiness=sceneOnboardingReadiness(document,spaces);
 const viewHref=domainHref('/more/virtual-campus',params,{edit:undefined,element_id:undefined,panel:undefined,indoor:undefined,indoor_building:undefined,indoor_building_id:undefined});
 const layoutFeedback=<>{write.error||error?<Notice tone="warning" message={error||write.error}/>:null}{notice&&notice!=='Campus draft saved.'?<Notice message={notice}/>:null}{write.action?<Section title="Retained layout action"><DomainText>{write.action.phase==='accepted'?'The owning service acknowledged this action. Recovery only reads the saved receipt and current campus.':'The original request, source revision, file and key are retained. Recover that exact request before editing.'}</DomainText><Button title={write.resumeHref?'Open original layout action':write.action.phase==='accepted'?'Read saved layout result':'Recover original layout request'} busy={write.busy} onPress={()=>write.resumeHref?onNavigate(write.resumeHref):void write.recover()}/></Section>:null}</>;
 const guidedCanvas=panel==='preview'||panel==='assisted'||panel==='publication';
 const showProperties=!!select&&detailsOpen&&!formOpen&&!drawing&&!placement&&panel!=='review';
 const selectMapFeature=(id:string)=>{
  if(panning||locked||drawing||placement||panel==='review'||(formOpen&&panel!=='preview'))return;
  setSelected(id);
  setDetailsOpen(!formOpen);
  if(panel!=='preview'&&!(wideLayout&&panel==='add'))setPanel(null);
 };
 const draggingLine=!!placement&&!!assetDrag.current&&geometryType(placement.kind)==='polyline';
 const sceneCanvas=<CampusMapCanvas contextKey={session.scopeKey} draftPreview includeSurroundings={!guidedCanvas}
  viewportInsets={guidedCanvas?{top:32,bottom:32}:mapInsets} editorInterior={floorPlan??undefined} scene={document} floor={floor} mode={floorPlan?'2d':mode} selected={selected} revealSelection={showProperties} route={null} unavailable={[]} camera={camera} onCameraChange={setCamera} onSelect={selectMapFeature} lighting={lighting.lighting} sunlight={lighting.sunlight} focus={focus} sourceImageUrl={showGuide&&(floorPlan||mode==='2d')?(floorPlan?floorImage.url:floor?undefined:image.url):undefined} sourceImageBounds={floorPlan?{...floorPlan.imageBounds,rotationDeg:floorPlan.imageRotationDeg}:undefined} drawingPoints={drawing?.points}
  editorPlacement={guidedCanvas?undefined:{point:dragPoint,autoPanned,surface:dropSurface,startMarker:draggingLine,footprint:placement&&assetDrag.current&&!draggingLine?campusEditBox(placeCampusElement(placementShape(placement,'preview'),{x:document.bounds.width/2,y:document.bounds.height/2},document),document):undefined}}
  onBackgroundTap={!panning&&!controlsLocked&&!drawing&&!placement&&(!panel||wideLayout&&panel==='add')?()=>{setSelected(null);setDetailsOpen(false);}:undefined}
  onTransform={!panning&&!controlsLocked&&focused&&!drawing&&!placement&&(!panel||wideLayout&&panel==='add')?transformFeature:undefined}
  onRotate={!panning&&!controlsLocked&&focused&&!drawing&&!placement&&(!panel||wideLayout&&panel==='add')?rotateFeature:undefined}
  onPoint={!panning&&placement&&!controlsLocked&&!assetDrag.current?placeFeature:!panning&&drawing&&!controlsLocked?addDrawingPoint:undefined}/>;
 const mapFeedback=write.error||error||write.action ? layoutFeedback : undefined;
 const hasIndoorBuilding=campusInteriorBuildings(document,spaces).length>0;
 const openIndoor=(returnTo:'preview'|null)=>{
  indoorReturn.current=returnTo;
  setIndoorBuilding(select?.kind==='building'?select.space_id:null);
  setIndoorTarget(null);
  setIndoorTargetId(null);
  setFloorplanReturn(false);
  setPanel('indoor');
 };
 if(panel==='indoor'&&draftOpen)return <CampusIndoorMapping key={JSON.stringify([indoorTarget,indoorTargetId])} {...{document,spaces,schoolId,campusId}}
  contextKey={session.scopeKey} aiAvailable={capabilities.data?.indoor_guidance?.available===true} autoOpenAssistant={continueIndoors.current} initialBuildingId={indoorBuilding} initialFloorId={floor} disabled={locked} busy={write.busy||preparing}
  requestedBuilding={indoorTarget} requestedBuildingId={indoorTargetId} onEditingChange={trackIndoorEditing} onUsePublicPlan={downloadPublicPlan}
  feedback={mapFeedback??(sourceState!=='current'?<Notice tone="warning" message="The saved layout changed or is unavailable. Reopen the current draft to continue."/>:undefined)}
  onClose={endIndoor} onSave={saveIndoor}
  onImportPlan={buildingId=>{setIndoorBuilding(buildingId);setIndoorTarget(null);setIndoorTargetId(null);setPublicPlan(null);setFloorplanReturn(true);setPanel('floorplan');}}/>;
 const leaveSetup=()=>onNavigate('/more');
 const lockNavigation=write.busy||preparing;
 const mapGenerationError=mapAttempted&&!write.action&&!lockNavigation ? write.error||error : '';
 const mapRecovery=retainedBoundary ? {
  message:write.action?.phase==='accepted'
   ? 'Your layout is ready. Load it with the saved outline.'
   : preparing ? 'Looking up features inside your outline.'
   : 'Your outline is saved on this device. Check the result of the original request.',
  label:write.resumeHref?'Open original layout request':write.action?.phase==='accepted'?'Open generated layout':'Check layout progress',
  busyLabel:preparing?'Preparing your layout…':'Checking layout…',
  disabled:write.blocked,onPress:recoverMapArea,
 } : undefined;
 const openDrawing=()=>{
  continueIndoors.current=false;
  setSelected(null);setDetailsOpen(false);setMode('2d');setPanMode(false);setPanel(wideLayout?'add':null);
 };
 const editDrawing={label:'Edit campus drawing',run:openDrawing};
 const traditional=document.elements.length?editDrawing:{label:'Start from blank canvas',run:openDrawing};
 const startAerial=(back:'map'|'preview',boundary?:CampusAreaPoint[])=>{
  if(boundary)setMapBoundary(boundary);
  setAerialReturn(back);setSelected(null);setPanel('source');
 };
 const otherSource={label:'Use a site plan or map file',run:()=>{setAerialReturn(null);setPanel('source');}};
 if((panel==='map'||draftOpen&&retainedBoundary)&&sourceState==='current')return <CampusSetupWorkspace
  campusName={workspace.campus.name} phase="boundary" feedback={mapRecovery||mapGenerationError?undefined:mapFeedback} locked={lockNavigation} onClose={leaveSetup}
  secondary={mapRecovery?undefined:traditional}
  options={mapRecovery?[]:[otherSource,...(onChooseCampus?[{label:'Choose a different campus',run:()=>onChooseCampus()}]:[])]}
  map={!write.ready?<Loading label="Opening the map…"/>:<CampusAreaMap fullscreen initialBoundary={retainedBoundary??mapBoundary} simulation={session.environment.mode==='simulation'}
      busy={lockNavigation} disabled={locked} onSearch={capabilities.data?.map_search.available?lookupCampus:undefined}
      recovery={mapRecovery} generation={mapGenerationError?{message:mapGenerationError,label:'Try generating again'}:undefined}
      importAvailable={capabilities.data?.map_area?.available===true&&!capabilities.error}
      researchAvailable={capabilities.data?.map_area?.ai_available===true&&!capabilities.error}
      canSearchPublicSources={capabilities.data?.map_area?.public_search_available===true}
      mapMatch={mapMatch} onMapMatch={setMapMatch} researchForm={mapResearch} onResearchForm={setMapResearch}
      onOutlineOnly={useOutlineOnly} onAerial={session.environment.mode==='live' ? boundary=>startAerial('map',boundary) : undefined} onAreaSelected={(boundary,research)=>void importMapArea(boundary,research)}/>}/>;

 if((panel==='preview'||panel==='assisted'||panel==='publication')&&sourceState==='current'){
  const settingUpFacilities=panel==='assisted',reviewingPublication=panel==='publication';
  const guidanceSource=assistance??{status:session.environment.mode==='simulation'?'simulation' as const:'map_only' as const,messages:[]};
  const hasFacilities=canGuideCampusFacilities(guidanceSource,document,confirmedFacilities);
  const saveDraft={label:'Save layout',run:()=>void task(async()=>send('draft',{document:current.current,expected_revision:revision}))};
  const publishReview={label:'Review and publish',run:()=>{setSelected(null);setPanel('publication');}};
  const startIndoor={label:'Map building interiors',run:()=>openIndoor('preview')};
  const adjustBoundary={label:'Adjust boundary',run:()=>{setSelected(null);setPanel('map');}};
  const startFacilities={label:'Set up facilities',run:()=>{setSelected(null);setPanel('assisted');}};
  const coverage=document.source.map_coverage;
  const coverageMessage=coverage==='boundary_only_unavailable'
   ? 'Map data is temporarily unavailable. Your draft starts with the boundary you drew.'
   : coverage==='boundary_only_empty' ? 'The map source returned no features inside your selection. Your draft starts with the boundary you drew.' : '';
  const canAttachAerial=session.environment.mode==='live'&&!settingUpFacilities&&!reviewingPublication;
  const aerialSource={label:'Attach aerial image',run:()=>startAerial('preview')};
  const showSources=!settingUpFacilities&&!reviewingPublication
    && (document.source.kind==='open_map'||guidanceSource.status==='simulation');
  const mapEvidence=document.source.map_evidence;
  const researchSuggestions=assistance?.research?.suggestions??[];
  const layoutSources=showSources?<Section title="Layout sources">
    <DomainText>{document.source.provider??'Map outline'}</DomainText>
    {mapEvidence?<DomainText>
      {mapEvidence.named_features ? `${countLabel(mapEvidence.named_features,'mapped feature')} with source names.` : 'The map supplied no feature names.'}
      {mapEvidence.buildings_with_levels ? ` ${countLabel(mapEvidence.buildings_with_levels,'building')} with source floor counts.` : ''}
      {mapEvidence.buildings_without_levels ? ` Floor counts are unknown for ${countLabel(mapEvidence.buildings_without_levels,'building')}. Their heights may be illustrative.` : ''}
    </DomainText>:<DomainText>Check the imported names and floors in the editor. Older drafts may lack details about their sources.</DomainText>}
    <DomainText>{campusPublicResearchStatus(document,assistance)}</DomainText>
    {canAttachAerial?<View style={{gap:4}}>
      <DomainText>No aerial image was used. Do you have an aerial image of this campus?</DomainText>
      <ControlButton alignStart title={aerialSource.label} disabled={locked} onPress={aerialSource.run}/>
    </View>:null}
  </Section>:null;
  const approvalChecks=['The outlines, entrances and paths match our campus.','I checked the names and floor counts.','The facilities are connected to the right places.'];
  const needsReview=document.elements.some(element=>element.review_state!=='reviewed');
  const publicationPane=<Section title="Confirm the campus layout">
   {needsReview?<>
    {approvalChecks.map((label,index)=><LabeledSwitch key={label} label={label} value={checks[index]!} disabled={locked}
     onChange={value=>setReviewChecks({signature,values:checks.map((current,i)=>i===index?value:current)})}/>)}
    <Button title="Mark layout reviewed" disabled={locked||!checks.every(Boolean)||document.elements.some(element=>!element.label.trim())}
     onPress={()=>change({...document,elements:document.elements.map(element=>({...element,review_state:'reviewed'}))})}/>
   </>:<>
    {issues.map(issue=><Notice key={issue} tone="warning" message={issue}/>)}
    {dirty?<Button title="Save reviewed layout" disabled={locked} onPress={saveDraft.run}/>:<Button title="Publish campus" disabled={locked||!!issues.length||revision<1} onPress={()=>{
     const check=capture();
     Alert.alert('Publish this campus layout?', 'This reviewed layout will appear in Virtual Campus for members.', [
      {text:'Keep reviewing',style:'cancel'},
      {text:'Publish campus',onPress:()=>{try{check();void task(async()=>send('publish',{expected_revision:revision}));}catch{}}},
     ]);
    }}/>}
   </>}
  </Section>;
  return <CampusSetupWorkspace campusName={workspace.campus.name} phase={settingUpFacilities?'facilities':reviewingPublication?'publication':'layout'}
   locked={lockNavigation} map={sceneCanvas} feedback={mapFeedback??(continueIndoors.current&&!hasIndoorBuilding&&!settingUpFacilities&&!reviewingPublication
    ? <Notice message="Connect a building on the campus map to start mapping its floors and rooms."/>
    : coverageMessage?<Notice message={coverageMessage}/>:notice==='Facilities saved with your campus layout.'?<Notice message={notice}/>:undefined)}
   featureCount={document.elements.filter(element=>!coverage||element.id!=='map-boundary').length}
   layoutDetail={outlineOnly?'Boundary draft':undefined}
   onClose={settingUpFacilities||reviewingPublication?()=>{setSelected(null);setPanel('preview');}:leaveSetup}
   options={settingUpFacilities||reviewingPublication?[]:[...(hasIndoorBuilding&&hasFacilities?[startIndoor]:[]),...(outlineOnly&&!dirty?[]:[adjustBoundary])]}
   drawingAction={settingUpFacilities||reviewingPublication||outlineOnly?undefined:editDrawing}
   primary={hasFacilities?startFacilities:hasIndoorBuilding?startIndoor:outlineOnly?(dirty?saveDraft:editDrawing):dirty&&document.elements.length?saveDraft:document.elements.length?publishReview:adjustBoundary}
   secondary={hasFacilities||hasIndoorBuilding?(dirty?saveDraft:publishReview):outlineOnly?(dirty?editDrawing:adjustBoundary):undefined}
   mapTools={<>
    <CampusControl label="Zoom in" icon={PlusIcon} onPress={()=>setCamera(previous=>({...previous,zoom:Math.min(7,previous.zoom*1.35)}))}/>
    <CampusControl label="Zoom out" icon={MinusIcon} onPress={()=>setCamera(previous=>({...previous,zoom:Math.max(1,previous.zoom/1.35)}))}/>
    <CampusControl label="Fit campus" icon={CrosshairSimpleIcon} onPress={()=>setCamera(initialCampusCamera)}/>
   </>}
   guidance={reviewingPublication?publicationPane:showSources?<>{layoutSources}
    {researchSuggestions.length?<Section title="Public-source suggestions">
     <DomainText>Verify these details before applying them to the layout.</DomainText>
     {researchSuggestions.map(item=><Row key={JSON.stringify([item.name,item.url])} title={item.name} detail={item.detail}
      onPress={()=>void Linking.openURL(item.url).catch(()=>setError('Could not open this public source.'))}/>)}
    </Section>:null}
   </>:undefined}
   editorGuidance={settingUpFacilities?<CampusMapAreaReview assistance={guidanceSource}
    document={document} disabled={locked} initialHints={confirmedFacilities} interiors={continueIndoors.current}
    onFocus={featureId=>{setSelected(featureId);setCamera(initialCampusCamera);}}
    onApply={applyMapHint} onContinue={continueMapReview}/>:undefined}/>;
 }
 if(panel==='floorplan'&&publicPlan)return <Page title="Review the public floor plan" subtitle={publicPlan.label} maxWidth={760}>
  {layoutFeedback}
  <ScreenBack title="Back to indoor mapping" priority={30} disabled={preparing||write.busy}
   onPress={()=>{setPublicPlan(null);setFloorImageId(undefined);setPanel('indoor');}}/>
  <DomainText>{publicPlan.floorId?`Use on ${publicPlan.floorLabel}.`:`Review this plan as a new floor named ${publicPlan.floorLabel}.`}</DomainText>
  {floorImage.url?<Image source={{uri:floorImage.url}} accessibilityLabel={publicPlan.label} resizeMode="contain" style={{width:'100%',height:240}}/>
   :floorImage.error?<Notice tone="warning" message={floorImage.error}/>:<Loading label="Loading plan preview…"/>}
  {(capabilities.data?.floor_plan_analysis?.available??capabilities.data?.image_analysis.available)===true
   ? <Button title="Find rooms in this plan" busy={preparing} disabled={locked||!floorImage.url} onPress={()=>preparePublicPlan(publicPlan,false)}/>:null}
  <Button title="Use plan as tracing guide" kind="secondary" disabled={locked||!floorImage.url} onPress={()=>preparePublicPlan(publicPlan,true)}/>
 </Page>;
 const reopenDraft=()=>{
  const reopen=()=>void task(async()=>send('reopen',{expected_revision:revision}));
  if(!continueIndoors.current){reopen();return;}
  const check=capture();
  Alert.alert('Reopen the campus layout?', 'Create an editable draft for indoor mapping. Members will still see the published campus.', [
   {text:'Cancel',style:'cancel'},
   {text:'Reopen as a draft',onPress:()=>{try{check();reopen();}catch{}}},
  ]);
 };
 const exportDraft=<ControlButton alignStart title="Export draft" disabled={write.busy||preparing} onPress={()=>{try{const check=capture();void shareCampusDraft(JSON.stringify(document,null,2),`${document.name.replace(/[^a-zA-Z0-9_-]/g,'-')||'campus'}-draft.json`,check).catch(cause=>setError(cause instanceof Error?cause.message:'Draft export unavailable.'));}catch(cause){setError(cause instanceof Error?cause.message:'Draft export unavailable.');}}}/>;
 const saveLayout=()=>void task(async()=>send('draft',{document,expected_revision:revision}));
 const reviewLayout=()=>{setPanel('review');setSelected(null);};
 const saveDisabled=controlsLocked||!!drawing||!!floorPlan;
 const reviewDisabled=controlsLocked||!!drawing;
 const hasUnsavedDraft=history.dirty||revision===0;
 const headerAction=draftOpen&&panel!=='review'&&!formOpen&&!drawing&&!placement
  ? hasUnsavedDraft&&!floorPlan
    ? {label:'Save draft',busy:write.busy,disabled:saveDisabled,run:saveLayout}
    : {label:'Review & publish',compactLabel:'Review',disabled:reviewDisabled,run:reviewLayout}
  : undefined;
 const showLayoutTools=draftOpen&&!drawing&&!placement&&!formOpen&&panel!=='review';
 const activeTool=panel==='add'||panel==='items'||panel==='tools'?panel:undefined;
 const hasToolPanel=!!activeTool||panel==='review';
 const closeProperties=()=>setDetailsOpen(false);
 const properties=showProperties&&select?<View key={select.id} style={{gap:12}}>
  <CampusSceneInspector {...{href,document,spaces,disabled:locked}} selected={select} resourceScope={{schoolId,campusId}} fixedFloorContext={!!floorPlan}
   onUpdate={update} onDelete={remove} onDuplicate={duplicate} onClose={closeProperties} onCreatePlace={()=>setCreating(true)}
   onTrace={()=>{try{beginDrawing(select,'redraw',capture());}catch(cause){setError(cause instanceof Error?cause.message:'Return to this campus to begin drawing.');}}}/>
  {select.kind==='room'?<CampusSceneRoomFurnishing existingCount={document.elements.filter(e=>e.parent_element_id===select.id).length} disabled={controlsLocked} relativeScale={document.bounds.unit==='relative'} onApply={furnish}/>:null}
 </View>:undefined;
 const taskContent= !drawing&&(formOpen||floorPlan&&!showProperties||hasToolPanel) ? (drag:CampusLayoutAssetDrag|undefined)=><>
 {hasToolPanel?layoutFeedback:null}
 {image.error?<Notice tone="warning" message={image.error}/>:null}
 {panel==='add'?<CampusLayoutAssetPicker disabled={controlsLocked||document.elements.length>=2000} canAddRoom={!!floor||!!floorPlan} onAdd={stagePlacement} drag={drag}/>:null}
 {panel==='tools'?<>
   <CampusLayoutCommandGroup title="Map and source files">
     <ControlButton alignStart title="Find or import a layout" disabled={controlsLocked||!!floorPlan} onPress={()=>{setAerialReturn(null);setPanel('source');setSelected(null);}}/>
     <ControlButton alignStart title="Outline on map" disabled={controlsLocked||!!floorPlan} onPress={openMapSource}/>
     {(assistance||canResumeCampusMapSetup(workspace,campusId,true))&&!floorPlan?<ControlButton alignStart title="Open guided campus setup" disabled={controlsLocked} onPress={()=>setPanel('preview')}/>:null}
   </CampusLayoutCommandGroup>
   <CampusLayoutCommandGroup title="Places and floors">
     <ControlButton alignStart title={floorPlan?'Review floor plan':'Connect places'} disabled={controlsLocked} onPress={()=>{setPanel('places');setSelected(null);}}/>
     {hasIndoorBuilding?<ControlButton alignStart title="Map building interiors" disabled={controlsLocked} onPress={()=>openIndoor(null)}/>:null}
     <ControlButton alignStart title="Add floor plan" disabled={controlsLocked||dirty} onPress={()=>{setPublicPlan(null);setFloorplanReturn(false);setPanel('floorplan');}}/>
     <ControlButton alignStart title="Suggest walking routes" disabled={controlsLocked||!!floorPlan} onPress={()=>{
       const proposed=suggestSceneWalkingLinks(document,spaces);
       if(!proposed.pathIds.length){setNotice('No additional drawn walking paths need suggestions. Edit existing paths to change their connections.');return;}
       Alert.alert('Prepare walking connections?',`${proposed.pathIds.length} drawn paths and ${proposed.endpointCount} nearby linked places. Review actual entrances, junctions and open access before publishing. Step-free access must be checked separately.`,[{text:'Cancel',style:'cancel'},{text:'Prepare draft connections',onPress:()=>{
         change(proposed.document);setSelected(proposed.pathIds[0]!);setDetailsOpen(true);setPanel(null);setNotice('Walking connections prepared. Select each path to review its endpoints and access.');
       }}]);
     }}/>
     <ControlButton alignStart title="Manage campus records" disabled={controlsLocked||dirty} onPress={()=>onNavigate(`/more/setup/institution/campus?campus_id=${encodeURIComponent(campusId)}`)}/>
   </CampusLayoutCommandGroup>
   <CampusLayoutCommandGroup title="Draft">{hasUnsavedDraft?<ControlButton alignStart title="Review & publish" disabled={reviewDisabled} onPress={reviewLayout}/>:null}{exportDraft}</CampusLayoutCommandGroup>
 </>:null}
 {creating&&select?<NativePlaceCreate href={href} initialCampusId={campusId} kind={select.kind==='building'?'building':undefined} returnTitle="Back to layout item" disabled={locked} onClose={()=>setCreating(false)} onCreated={place=>{setSpaces(previous=>[...previous.filter(p=>p.id!==place.id),place]);update({...select,space_id:place.id,review_state:'needs_review'});setCreating(false);}}/>:null}
 {panel==='source'?<CampusSceneSourceIntake {...{href,capabilities:capabilities.data,hasElements:!!document.elements.length&&!(aerialReturn&&outlineOnly),disabled:locked}} aerialPrompt={!!aerialReturn} onClose={()=>setPanel(aerialReturn)} onImport={importSource} onLookup={lookupCampus}/>:null}
 {panel==='floorplan'?<CampusSceneFloorPlanIntake {...{href,root,document,spaces,capabilities:capabilities.data,disabled:locked}} initialBuildingId={floorplanReturn?indoorBuilding:select?.kind==='building'?select.space_id??undefined:undefined} onPrepare={importFloor} onClose={()=>setPanel(floorplanReturn?'indoor':null)}/>:null}
 {panel==='places'?(!setup.data||setup.data.school.id!==schoolId)?<Section title="Connect places">{setup.isPending?<Loading/>:<Empty title="Current campus places could not load" message={setup.error?.message} onRetry={()=>void setup.refetch()}/>}<ControlButton title="Close place review" disabled={write.busy||write.action?.phase==='unknown'} onPress={()=>setPanel(null)}/></Section>:<><CampusScenePlaceBatchReview error={setup.error?.message} {...{href,document,revision,campusId,disabled:locked||!!setup.error,busy:write.busy,unknown:write.action?.phase==='unknown',floorPlan:floorPlan??undefined}} spaces={setup.data.spaces} suggestedKinds={floorPlan?undefined:mapPlaceKinds} onFloorPlanAdjusted={(next,context)=>{change(next);setFloorPlan(context);}} onSelectElement={id=>setSelected(id)} onReview={reviewPlaces} onRetry={async()=>{await write.recover();}} onClose={()=>setPanel(null)}/>{setup.error?<ControlButton title="Check current campus places" disabled={preparing||write.busy} onPress={()=>void setup.refetch()}/>:null}</>:null}
 {floorPlan?<ControlButton title="Discard unsaved floor plan" kind="danger" disabled={controlsLocked} onPress={()=>{if(floorBase.current)history.change(floorBase.current);setFloorPlan(null);setFloor(null);setSelected(null);setPanel(null);}}/>:null}
 {panel==='items'?<><SearchField label="Find a feature" placeholder="Name or feature type" value={search} onChangeText={value=>{setSearch(value);setPage(1);}}/><LabeledSwitch label="Only items needing review" value={onlyPending} disabled={controlsLocked} onChange={value=>{setOnlyPending(value);setPage(1);}}/>{items.slice((actualPage-1)*8,actualPage*8).map(e=><Row key={e.id} title={e.label} detail={`${e.kind}${e.space_id?' · Linked place':' · Illustration'}`} status={e.review_state==='reviewed'?'Reviewed':'Needs review'} onPress={()=>{setSelected(e.id);setDetailsOpen(true);setFloor(e.floor_id);setPanel(null);}}/>)}{items.length?<DomainPages page={actualPage} hasMore={actualPage*8<items.length} onChange={setPage}/>:<Empty title={document.elements.length?'No matching map items':'No features on this map yet'}/>}</>:null}
 {panel==='review'?<><Field label="Campus view name" placeholder="e.g. Main campus" value={document.name} editable={!locked} maxLength={160} onChangeText={name=>change({...document,name})}/><DomainText>{countLabel(document.elements.length, 'feature')} · {countLabel(document.elements.filter(e=>e.space_id).length, 'linked place')} · {document.elements.filter(e=>e.review_state==='reviewed').length} reviewed</DomainText>{issues.map(issue=><Notice key={issue} tone="warning" message={issue}/>)}{document.elements.some(e=>e.review_state!=='reviewed')?<>{['Building outlines, entrances, walking connections and access match our campus.','I checked names, floor counts and landscape features.','Campus links are correct; decoration stays unlinked.'].map((label,index)=><LabeledSwitch key={label} {...{label}} value={checks[index]!} disabled={controlsLocked} onChange={value=>setReviewChecks({signature,values:checks.map((v,i)=>i===index?value:v)})}/>)}<Button title="Mark layout reviewed" kind="secondary" disabled={controlsLocked||!checks.every(Boolean)||document.elements.some(e=>!e.label.trim())} onPress={()=>change({...document,elements:document.elements.map(e=>({...e,review_state:'reviewed'}))})}/></>:null}<Disclosure title={`Directions and optional links · ${countLabel(readiness.advisories.length, 'suggestion')}`}>{readiness.advisories.slice(0,12).map(issue=><Row key={issue.id} title={issue.title} detail={issue.detail} onPress={issue.elementId?()=>{setSelected(issue.elementId!);setPanel(null);}:undefined}/>)}<DomainText>{readiness.limitations.join(' ')}</DomainText></Disclosure><>{hasUnsavedDraft&&!floorPlan?<Button title="Save draft" disabled={saveDisabled} busy={write.busy} onPress={saveLayout}/>:null}<Button title="Publish campus view" kind={dirty?'secondary':'primary'} disabled={controlsLocked||dirty||!!issues.length||revision<1} onPress={()=>{const check=capture();Alert.alert('Publish this campus layout?', 'This reviewed version will appear in the campus view on every device.',[{text:'Keep reviewing',style:'cancel'},{text:'Publish',onPress:()=>{try{check();void task(async()=>send('publish',{expected_revision:revision}));}catch{}}}]);}}/>{published?<ControlButton title="Reopen published version as a draft" disabled={controlsLocked||dirty} onPress={()=>void task(async()=>send('reopen',{expected_revision:revision}))}/>:null}</></>:null}
 </>:undefined;
 const feedback=<>
 {!hasToolPanel?layoutFeedback:null}
 {image.error&&!taskContent?<Notice tone="warning" message={image.error}/>:null}
 {sourceState!=='current'?<Section title={sourceState==='changed'?'The saved campus draft changed':'Current source unavailable'}>
  <Notice tone="warning" message={sourceState==='changed'?'Your local drawing is retained. Review the current saved draft before making another layout change.':`Your local drawing is retained. Changes are paused until the saved source can be checked. ${sourceError}`}/>
  <ControlButton title="Check saved source" disabled={write.locked||preparing} onPress={()=>void reloadSource()}/>
  <ControlButton title="Load current saved draft" disabled={write.locked||preparing} onPress={loadCurrent}/>
 </Section>:null}
 </>;
 const publishedTask=!draftOpen?<Section title="Published campus view">
  <DomainText>{continueIndoors.current?'Reopen the campus layout to map its floors and rooms.':'Reopen this reviewed version to make a new draft.'}</DomainText>
  {onViewPublished&&published?<Button title="View published campus" disabled={write.locked||preparing} onPress={onViewPublished}/>:null}
  <Button title="Reopen as a draft" disabled={write.locked||preparing} busy={write.busy} onPress={reopenDraft}/>{exportDraft}
 </Section>:null;
 const selectedCanRotate=select&&mode==='2d'&&!!campusRotationPoints(select,document);
 const editorHint=drawing?<View style={{gap:6}}>
   <Text style={{color:colors.ink,fontWeight:'600'}}>{drawing.intent==='add'?'Draw':'Redraw'} {drawing.element.label.toLowerCase()}</Text>
   <Text style={{color:colors.muted}}>{panning?'Drag to pan. Turn off Pan to keep drawing.':
     drawingType==='point'?'Choose its position on the map.':
     drawingType==='polygon'?'Mark the corners in order.':
     drawing.points.length?'Mark each turn, then mark the end.':'Choose where the path starts.'}</Text>
   <View style={{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:4}}>
    <ControlButton title={drawingType==='polyline'?'Finish path':drawingType==='polygon'?'Finish outline':'Set position'} kind="primary" disabled={controlsLocked||drawing.points.length<drawingMinimum} onPress={finishDrawing}/>
    <ControlButton title="Undo point" disabled={controlsLocked||!drawing.points.length} onPress={()=>setDrawing(previous=>previous?{...previous,points:previous.points.slice(0,-1)}:null)}/>
    <ControlButton title="Cancel drawing" onPress={cancelDrawing}/>
   </View>
   {image.url||floorImage.url?<LabeledSwitch label="Show private tracing guide" value={showGuide} onChange={setShowGuide}/>:null}
  </View>:placement?<View style={{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8}}>
   <View style={{flex:1,minWidth:125}}>
    <Text accessibilityLiveRegion="polite" style={{color:colors.ink,fontWeight:'600'}}>{draggingLine?'Start':'Place'} {placement.label.toLowerCase()}</Text>
    <Text style={{color:colors.muted}}>{draggingLine?'Release at the start of the path.':assetDrag.current?'Release over the map to place.':'Choose a spot on the map.'}</Text>
   </View>
   <ControlButton title="Cancel placement" onPress={cancelPlacement}/>
  </View>:panning&&!drawing&&!formOpen?<Text style={{color:colors.muted}}>Drag to pan the map.</Text>:select&&!drawing&&(!panel||wideLayout&&panel==='add')&&!formOpen&&!locked?
  <View style={{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:8}}>
   <View style={{flex:1,minWidth:compactLayout?104:150}}>
    {!showProperties?<Text numberOfLines={1} style={{color:colors.ink,fontWeight:'600'}}>{select.label.trim()||'Selected feature'}</Text>:null}
    <Text style={{color:colors.muted}}>{mode==='2d'?selectedCanRotate?compactLayout?'Corners resize. Round handle rotates.':'Drag the feature to move, a corner to resize, or the round handle to rotate.':'Drag the feature to move. Drag a corner to resize.':'Switch to Plan to edit.'}</Text>
   </View>
   <View style={{flexDirection:'row',alignItems:'center',gap:4}}>
    {selectedCanRotate?<ControlButton title="Rotate 90°" onPress={()=>rotateFeature(select,90)}/>:null}
    {!showProperties?<ControlButton title="Item details" onPress={()=>{if(!wideLayout)setPanel(null);setDetailsOpen(true);}}/>:null}
   </View>
  </View>:undefined;
 return <Page key="campus-editor" title="Campus layout" canvas>
 <ScreenBack title={mapFirst?'Back to More':guide?'Back to campus setup guide':'Back to virtual campus'} fallbackHref={mapFirst?'/more':guide?.href??viewHref}/>
 {placement?<ScreenBack title="Cancel placement" onPress={cancelPlacement} preservesDraft priority={25}/>:drawing?<ScreenBack title="Cancel drawing" onPress={cancelDrawing} preservesDraft priority={25}/>:null}
 <CampusLayoutWorkbench wide={wideLayout} compact={compactLayout} map={sceneCanvas} task={publishedTask??taskContent} tool={activeTool}
  properties={properties&&select?{id:select.id,content:properties,close:closeProperties,locked:write.busy||preparing}:undefined}
  header={{campus:workspace.campus.name,draftState:!draftOpen?'Published layout':dirty?'Unsaved changes':revision?'Saved draft':'New draft',action:headerAction}}
  feedback={!hasToolPanel&&(write.error||error||write.action||notice&&notice!=='Campus draft saved.')||sourceState!=='current'||image.error&&!taskContent?feedback:undefined}
  banner={editorHint}
  onViewportInsets={setMapInsets}
  pan={!placement&&!formOpen?{active:panning,toggle:()=>setPanMode(current=>!current)}:undefined}
  assetDrag={draftOpen&&panel==='add'&&!controlsLocked&&!drawing?{
   onDragStart:preset=>{assetDrag.current=preset;if(!stagePlacement(preset,true))assetDrag.current=null;},
   onDragMove:(preset,point)=>{if(assetDrag.current===preset)dragPoint.value=point;},
   onDragEnd:finishAssetDrag,
   onDragCancel:()=>{if(assetDrag.current)cancelPlacement();},
  }:undefined}
  onCancelPlacement={placement?cancelPlacement:drawing?cancelDrawing:undefined}
  panel={hasToolPanel?{title:activeTool==='add'?'Add to map':activeTool==='items'?'Map items':activeTool==='tools'?'Map setup':'Review campus before publishing',
   close:()=>setPanel(null),locked:write.busy||preparing}:undefined}
  floorControl={((spaces.some(p=>p.kind==='floor'&&p.status!=='inactive')&&!floorPlan)||(image.url||floorImage.url)&&!drawing)?<>
    {spaces.some(p=>p.kind==='floor'&&p.status!=='inactive')&&!floorPlan?<ChoiceMenu label="Drawing floor" value={floor??''} options={[{value:'',label:'Outdoors'},...spaces.filter(p=>p.kind==='floor'&&p.status!=='inactive').map(p=>({value:p.id,label:campusPlaceLabel(p,spaces)}))]} disabled={controlsLocked||!!drawing||!!placement} onChange={value=>{setFloor(value||null);setSelected(null);setCamera(initialCampusCamera);}}/>:null}
    {(image.url||floorImage.url)&&!drawing?<LabeledSwitch label="Show private tracing guide" value={showGuide} onChange={setShowGuide}/>:null}
  </>:undefined}
  toolAccess={showLayoutTools?{add:!controlsLocked,items:!controlsLocked,setup:true}:undefined}
  onTool={tool=>{setPanel(activeTool===tool?null:tool);if(!wideLayout||tool!=='add')setDetailsOpen(false);}}
  undo={{disabled:controlsLocked||!history.canUndo||!!drawing||!!floorPlan||!!placement,run:history.undo}}
  redo={{disabled:controlsLocked||!history.canRedo||!!drawing||!!floorPlan||!!placement,run:history.redo}}
  view={floorPlan?'2d':mode} viewLocked={!!drawing||!!floorPlan||formOpen||!!placement} onView={setMode}
  zoomIn={{disabled:camera.zoom>=7,run:()=>setCamera(previous=>({...previous,zoom:Math.min(7,previous.zoom*1.35)}))}}
  zoomOut={{disabled:camera.zoom<=1,run:()=>setCamera(previous=>({...previous,zoom:Math.max(1,previous.zoom/1.35)}))}}
  onFit={()=>setCamera(initialCampusCamera)}/>
 </Page>;
}
