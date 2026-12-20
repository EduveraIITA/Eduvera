import { campusPlaceLabel } from '../../lib/campus-place-label';
import { Alert } from '../../ui/Alert';
import { countLabel } from '../../lib/workspace-labels';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import type { CampusSpace } from '../../../../packages/contracts/src/institution';
import type { CampusSceneDocument } from '../../../../packages/contracts/src/campus-scenes/types';
import { adjustFloorPlan, type FloorPlanAdjustment, type SceneFloorPlanContext } from '../../../../packages/contracts/src/campus-scenes/sceneFloorPlans';
import { createScenePlaceProposals, scenePlaceMatches, sceneProposalElements, sceneProposalKinds, splitScenePlaceProposal, SCENE_PLACE_KIND_LABELS, type ScenePlaceKind, type ScenePlaceProposal } from '../../../../packages/contracts/src/campus-scenes/scenePlaceProposals';
import { useSession } from '../../auth/SessionProvider';
import { nativeCampusScenePlaceReview, nativeScenePlaceDescends, type CampusScenePlaceReview } from '../../lib/campus-scene-place-review';
import { useOperationContext } from '../../lib/use-operation-context';
import { ScreenBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { Button, Empty, Field, LinkButton, Notice, SearchField, Section } from '../../ui/components';
import { ChoiceMenu, ControlButton, InfoDisclosure, SegmentedControl } from '../../ui/DomainControls';
import { useTheme } from '../../ui/theme';

export type { CampusScenePlaceReview } from '../../lib/campus-scene-place-review';
export interface CampusScenePlaceBatchReviewProps {
  href:string;document:CampusSceneDocument;spaces:CampusSpace[];revision:number;campusId:string;
  disabled?:boolean;busy?:boolean;unknown?:boolean;stale?:boolean;error?:string;
  floorPlan?:SceneFloorPlanContext|null;
  suggestedKinds?:ReadonlyMap<string,ScenePlaceKind>;
  onFloorPlanAdjusted?:(document:CampusSceneDocument,context:SceneFloorPlanContext)=>void;
  onSelectElement?:(id:string|null)=>void;
  onReview:(review:CampusScenePlaceReview)=>Promise<void>;onRetry?:()=>Promise<void>;onClose:()=>void;
}
const kindLabel=(kind:CampusSpace['kind'])=>SCENE_PLACE_KIND_LABELS[kind]??kind.replaceAll('_',' ');
/** Presentation-only review. The editor session retains and dispatches the one
 * exact reviewed command, including its key, receipt and selected world. */
export function CampusScenePlaceBatchReview(props:CampusScenePlaceBatchReviewProps){
  const {schoolId}=useSession(),{colors}=useTheme();
  const [source,setSource]=useState(props.document),[revision]=useState(props.revision),[catalogue]=useState(()=>props.spaces.filter(row=>row.campus_id===props.campusId)),[floorPlan,setFloorPlan]=useState(props.floorPlan);
  const placeLabel=(space:CampusSpace)=>campusPlaceLabel(space,catalogue);
  const [proposals,setProposals]=useState(()=>{
    const document=props.floorPlan?{...props.document,elements:props.document.elements.filter(row=>props.floorPlan!.elementIds.includes(row.id))}:props.document;
    const proposals=createScenePlaceProposals(document,catalogue);
    return proposals.map(proposal=>{
      const hints=new Set(proposal.elementIds.map(id=>props.suggestedKinds?.get(id)).filter(kind=>kind!==undefined));
      const kind=hints.size===1?[...hints][0]:undefined;
      return kind&&sceneProposalKinds(sceneProposalElements(document,proposals,proposal)).includes(kind)
        ? {...proposal,kind} : proposal;
    });
  });
  const initialChoices=useRef(JSON.stringify(proposals)),expectedSource=useRef(JSON.stringify(props.document));
  const [split,setSplit]=useState<Set<string>>(()=>new Set()),[category,setCategory]=useState<'places'|'other'>('places'),[page,setPage]=useState(1),[search,setSearch]=useState(''),[selected,setSelected]=useState(''),[working,setWorking]=useState(false),[error,setError]=useState(''),[angle,setAngle]=useState('');
  const inProgress=useRef(false),mounted=useRef(true),capture=useOperationContext(JSON.stringify([props.href,props.campusId,revision]));
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const result=useMemo(()=>nativeCampusScenePlaceReview({schoolId:schoolId??'',campusId:props.campusId,document:source,revision,catalogue,currentSpaces:props.spaces,proposals,splitElementIds:split,floorPlan}),[schoolId,props.campusId,source,revision,catalogue,props.spaces,proposals,split,floorPlan]);
  const sourceChanged=props.revision!==revision||JSON.stringify(props.document)!==expectedSource.current;
  const locked=!!props.disabled||!!props.busy||!!props.unknown||!!props.stale||working||sourceChanged;
  const dirty=JSON.stringify(proposals)!==initialChoices.current||split.size>0;
  useScreenExitGuard({blocked:working||props.busy||props.unknown,dirty:dirty&&!props.unknown,title:'Leave campus-place review?',message:'Your unsent place choices will be cleared. The campus drawing remains in the editor.'});
  const cannotClose=working||props.busy||props.unknown;
  const close=()=>{
    if(cannotClose)return;
    if(!dirty){props.onClose();return;}
    Alert.alert('Discard place review choices?', 'The drawing stays in the campus editor.', [
      {text:'Keep reviewing',style:'cancel'},{text:'Discard choices',style:'destructive',onPress:props.onClose},
    ]);
  };
  useEffect(()=>{
    if(typeof document==='undefined'||cannotClose)return;
    const escape=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||event.defaultPrevented||document.querySelector('dialog[open][role="alertdialog"]'))return;
      event.preventDefault(); close();
    };
    document.addEventListener('keydown',escape);
    return()=>document.removeEventListener('keydown',escape);
  },[cannotClose,dirty,props.onClose]);
  const roots=proposals.filter(row=>!row.mergedInto),matches=proposals.filter(row=>row.category===category&&`${row.name} ${row.code}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),pages=Math.max(1,Math.ceil(matches.length/6)),shownPage=Math.min(page,pages);
  const createCount=result.review.rows.filter(row=>row.action==='create').length,reuseCount=result.review.rows.length-createCount,approvedFeatures=result.review.rows.reduce((total,row)=>total+row.element_ids.length,0),linked=source.elements.filter(row=>row.space_id&&(!floorPlan||floorPlan.elementIds.includes(row.id))).length;
  const sameFloor=(place:CampusSpace)=>!floorPlan||!!floorPlan.floorId&&nativeScenePlaceDescends(place,floorPlan.floorId,catalogue);
  const possible=proposals.filter(row=>!row.mergedInto&&row.action==='create').map(proposal=>({proposal,matches:scenePlaceMatches(source,proposals,proposal,catalogue).filter(sameFloor)})).filter(row=>row.matches.length),unique=possible.filter(row=>row.matches.length===1);
  const patch=(id:string,change:Partial<ScenePlaceProposal>)=>{if(locked)return;setError('');setProposals(rows=>rows.map(row=>row.id===id?{...row,...change}:row));};
  const show=(proposal:ScenePlaceProposal)=>{const root=proposals.find(row=>row.id===proposal.mergedInto)||proposal,element=sceneProposalElements(source,proposals,root)[0];setSelected(proposal.id);props.onSelectElement?.(element?.id??null);};
  const adjust=(change:FloorPlanAdjustment)=>{if(locked||!floorPlan||!props.onFloorPlanAdjusted)return;try{const next=adjustFloorPlan(source,floorPlan,change);expectedSource.current=JSON.stringify(next.document);setSource(next.document);setFloorPlan(next.context);setError('');props.onFloorPlanAdjusted(next.document,next.context);}catch(cause){setError(cause instanceof Error?cause.message:'This plan could not be aligned.');}};
  const updateFloor=(change:{name?:string;code?:string})=>{if(locked||!floorPlan?.newFloor||!props.onFloorPlanAdjusted)return;const next={...floorPlan,newFloor:{...floorPlan.newFloor,...change}};setFloorPlan(next);props.onFloorPlanAdjusted(source,next);};
  const commit=async(retry=false)=>{if(inProgress.current||props.disabled||props.busy||props.stale||!retry&&(locked||result.errors.length||!result.review.rows.length)||retry&&!props.onRetry)return;inProgress.current=true;setWorking(true);setError('');let check:(()=>void)|undefined;
    try{check=capture();check();if(retry){await props.onRetry!();}else{const current=nativeCampusScenePlaceReview({schoolId:schoolId??'',campusId:props.campusId,document:source,revision,catalogue,currentSpaces:props.spaces,proposals,splitElementIds:split,floorPlan});if(current.errors.length)throw new Error(current.errors[0]);check();await props.onReview(current.review);}check();}
    catch(cause){try{check?.();setError(cause instanceof Error?cause.message:'This reviewed set could not be handed to the editor.');}catch{}}
    finally{inProgress.current=false;if(mounted.current)setWorking(false);}
  };
  return <Section title={floorPlan?'Review this floor plan':'Review campus places'}>
    <ScreenBack title="Back to campus editor" priority={20} onPress={close} disabled={cannotClose} preservesDraft/>
    <ControlButton title="Close place review" onPress={close} disabled={cannotClose}/>
    <Notice message={floorPlan?'Review these room outlines and the plan orientation before creating or connecting places. Door and window symbols stay illustration.':'Review names and place types together, then create or reuse the approved set. This also saves the current draft; publishing remains a separate decision.'}/>
    {sourceChanged?<Notice tone="warning" message="The campus draft changed after this review opened. Your choices are retained. Return to the editor and open the current draft before starting a new save."/>:null}
    {props.stale?<Notice tone="warning" message="The school reported a changed source. Your drawing and choices are retained for review; a new save needs the current source."/>:null}
    {props.unknown?<><Notice tone="warning" message="This exact set is retained by the editor. Its outcome is not confirmed. Retry the original save; do not create the places again."/>{props.onRetry?<Button title="Retry retained place save" busy={props.busy||working} disabled={props.disabled||props.stale} onPress={()=>void commit(true)}/>:null}</>:null}
    {props.error?<Notice tone="warning" message={props.error}/>:null}{error?<Notice tone="warning" message={error}/>:null}
    {floorPlan?<><Text style={{color:colors.muted,fontSize:14,lineHeight:21}}>{catalogue.find(row=>row.id===floorPlan.buildingId)?.name??'Reviewed building'} · {catalogue.find(row=>row.id===floorPlan.floorId)?.name??floorPlan.newFloor?.name??'New floor'}</Text>{props.onFloorPlanAdjusted?<InfoDisclosure title="Adjust whole plan alignment"><Text style={{color:colors.muted}}>Move, rotate or scale all imported rooms and their reference together. The building outline stays unchanged.</Text><View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}><ControlButton title="Rotate left 90°" disabled={locked} onPress={()=>adjust({rotationDeg:-90})}/><ControlButton title="Rotate right 90°" disabled={locked} onPress={()=>adjust({rotationDeg:90})}/><ControlButton title="Smaller" disabled={locked} onPress={()=>adjust({scale:.9})}/><ControlButton title="Larger" disabled={locked} onPress={()=>adjust({scale:1/.9})}/>{[{label:'Move left',x:-1,y:0},{label:'Move up',x:0,y:-1},{label:'Move down',x:0,y:1},{label:'Move right',x:1,y:0}].map(move=><ControlButton key={move.label} title={move.label} disabled={locked} onPress={()=>{const step=Math.max(floorPlan.imageBounds.width,floorPlan.imageBounds.height)*.025;adjust({dx:move.x*step,dy:move.y*step});}}/>)}</View><Field label="Fine rotation in degrees" placeholder="e.g. 15" value={angle} onChangeText={setAngle} keyboardType="numeric" editable={!locked} maxLength={8}/><ControlButton title="Rotate plan" disabled={locked||!angle.trim()||!Number.isFinite(Number(angle))||Math.abs(Number(angle))>180||Number(angle)===0} onPress={()=>{adjust({rotationDeg:Number(angle)});setAngle('');}}/></InfoDisclosure>:null}{floorPlan.newFloor&&!floorPlan.floorId?<InfoDisclosure title="New floor details"><Field label="Floor name" placeholder="e.g. Ground floor" value={floorPlan.newFloor.name} maxLength={160} editable={!locked} onChangeText={name=>updateFloor({name})}/><Field label="Floor code (optional)" value={floorPlan.newFloor.code} placeholder="Suggested automatically" maxLength={40} editable={!locked} onChangeText={code=>updateFloor({code})}/></InfoDisclosure>:null}</>:null}
    <Text style={{color:colors.ink,fontSize:15,fontWeight:'600'}}>{countLabel(createCount, 'new place')} · {reuseCount} reused · {countLabel(Math.max(0,(floorPlan?.elementIds.length??source.elements.length)-linked-approvedFeatures), 'visual feature')}</Text>
    {possible.length?<InfoDisclosure title={`${possible.length} names match existing campus places`}><Text style={{color:colors.muted}}>A name match is a suggestion. Confirm the identity before reusing a campus place.</Text>{unique.length?<Button title={`Use ${unique.length} suggested existing ${unique.length===1?'place':'places'}`} kind="secondary" disabled={locked} onPress={()=>setProposals(rows=>rows.map(row=>{const place=unique.find(item=>item.proposal.id===row.id)?.matches[0];return place?{...row,action:'reuse',spaceId:place.id}:row;}))}/>:null}</InfoDisclosure>:null}
    {linked?<Text style={{color:colors.muted}}>{linked} already linked {linked===1?'feature stays':'features stay'} connected.</Text>:null}
    <SegmentedControl label="Features to review" value={category} options={[{value:'places',label:'Places',count:proposals.filter(row=>row.category==='places').length},{value:'other',label:'Other grounds',count:proposals.filter(row=>row.category==='other').length}]} disabled={locked} onChange={value=>{setCategory(value as typeof category);setPage(1);}}/>
    {proposals.length>6?<SearchField label="Find a feature" placeholder="Name or place code" value={search} onChangeText={value=>{setSearch(value);setPage(1);}}/>:null}
    {matches.slice((shownPage-1)*6,shownPage*6).map(proposal=>{
      const elements=sceneProposalElements(source,proposals,proposal),kinds=sceneProposalKinds(elements),reuse=catalogue.filter(row=>row.status==='active'&&kinds.includes(row.kind)&&sameFloor(row)),matching=scenePlaceMatches(source,proposals,proposal,catalogue).filter(sameFloor);
      const same=roots.filter(row=>{if(row.id===proposal.id||proposals.some(child=>child.mergedInto===proposal.id))return false;if(row.id===proposal.mergedInto)return true;if(row.action==='visual')return false;const target=row.action==='reuse'?catalogue.find(space=>space.id===row.spaceId)?.kind:row.kind;return !!target&&sceneProposalKinds([...elements,...sceneProposalElements(source,proposals,row)]).includes(target);});
      const choice=proposal.mergedInto?'same':proposal.action;
      return <View key={proposal.id} style={{gap:12,padding:16,borderRadius:20,backgroundColor:colors.row,borderColor:selected===proposal.id?colors.link:'transparent',borderWidth:1}}>
        <Text accessibilityRole="header" style={{color:colors.ink,fontSize:17,fontWeight:'600'}}>{proposal.name||'Unnamed feature'}{proposal.elementIds.length>1?` · ${proposal.elementIds.length} source outlines`:''}</Text>
        {props.onSelectElement?<ControlButton title="Show on map" onPress={()=>show(proposal)}/>:null}
        {proposal.elementIds.length>1?<ControlButton title="Review outlines separately" disabled={locked} onPress={()=>{setProposals(rows=>splitScenePlaceProposal(rows,proposal.id,catalogue));setSplit(ids=>new Set([...ids,...proposal.elementIds]));setError('');}}/>:null}
        <ChoiceMenu label={`Use ${proposal.name||'this feature'} for`} value={choice} disabled={locked} options={[{value:'create',label:'Create a place'},...(reuse.length||proposal.action==='reuse'?[{value:'reuse',label:'Use an existing place'}]:[]),{value:'visual',label:'Keep visual only'},...(same.length?[{value:'same',label:'Same place as another feature'}]:[])]} onChange={value=>patch(proposal.id,{action:value==='same'?'visual':value as ScenePlaceProposal['action'],mergedInto:value==='same'?same[0]?.id??'':''})}/>
        {proposal.mergedInto?<><ChoiceMenu label={`Same place as ${proposal.name}`} value={proposal.mergedInto} disabled={locked} options={same.map(row=>({value:row.id,label:`${row.name} · ${row.action==='reuse'?'Existing place':row.action==='visual'?'Visual only':row.code}`}))} onChange={mergedInto=>patch(proposal.id,{mergedInto})}/><Text style={{color:colors.muted}}>These outlines use the one place chosen for that feature.</Text></>:proposal.action==='create'?<>
          {matching.length?<InfoDisclosure title="Possible existing places">{matching.slice(0,3).map(place=><ControlButton key={place.id} title={`Use ${placeLabel(place)}`} disabled={locked} onPress={()=>patch(proposal.id,{action:'reuse',spaceId:place.id})}/>)}<Text style={{color:colors.muted}}>Creating a new place keeps a separate canonical record.</Text></InfoDisclosure>:null}
          <Field label={`Place name for ${proposal.id}`} value={proposal.name} maxLength={160} editable={!locked} onChangeText={name=>patch(proposal.id,{name})}/>
          <ChoiceMenu label={`Place type for ${proposal.id}`} value={proposal.kind} options={[{value:'',label:'Choose a type'},...kinds.map(kind=>({value:kind,label:kindLabel(kind)}))]} disabled={locked} onChange={kind=>patch(proposal.id,{kind:kind as ScenePlaceProposal['kind']})}/>
          <InfoDisclosure title={floorPlan?'Place code (optional)':'Code and parent (optional)'}><Field label={`Code for ${proposal.id}`} value={proposal.code} maxLength={40} editable={!locked} onChangeText={code=>patch(proposal.id,{code})}/>{!floorPlan?<ChoiceMenu label={`Inside for ${proposal.id}`} value={proposal.parentSpaceId} options={[{value:'',label:'Campus level'},...catalogue.filter(row=>row.status==='active'&&['building','hostel','wing','floor'].includes(row.kind)).map(place=>({value:place.id,label:placeLabel(place)}))]} disabled={locked} onChange={parentSpaceId=>patch(proposal.id,{parentSpaceId})}/>:null}</InfoDisclosure>
        </>:proposal.action==='reuse'?<><ChoiceMenu label={`Existing place for ${proposal.id}`} value={proposal.spaceId} options={[{value:'',label:'Choose a place'},...reuse.map(place=>({value:place.id,label:placeLabel(place)}))]} disabled={locked} onChange={spaceId=>patch(proposal.id,{spaceId})}/><Text style={{color:colors.muted}}>Its saved name, type and details remain unchanged.</Text><InfoDisclosure title="Drawing name (optional)"><Field label={`Drawing name for ${proposal.id}`} value={proposal.name} maxLength={160} editable={!locked} onChangeText={name=>patch(proposal.id,{name})}/></InfoDisclosure></>:<Text style={{color:colors.muted}}>This stays in the drawing without creating a campus place.</Text>}
      </View>;
    })}
    {!matches.length?<Empty title={proposals.length?'No matching features':'No new places to review'} message={proposals.length?'Clear the search or choose another category.':'These features are already linked or can remain scenery.'}/>:null}
    {pages>1?<View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center'}}><LinkButton title="Previous proposed places" disabled={shownPage<=1||locked} onPress={()=>setPage(shownPage-1)}/><Text style={{color:colors.muted}}>{shownPage} of {pages} · {countLabel(matches.length, 'feature')}</Text><LinkButton title="Next proposed places" disabled={shownPage>=pages||locked} onPress={()=>setPage(shownPage+1)}/></View>:null}
    {result.repeatedNames.length?<Notice message={`${result.repeatedNames.length} repeated names remain separate places. Choose Same place as another feature only when the outlines describe one place.`}/>:null}
    {result.errors.length&&!props.unknown?<Notice tone="warning" message={result.errors.slice(0,4).join('\n')+(result.errors.length>4?`\n${result.errors.length-4} more details need review.`:'')}/>:null}
    <InfoDisclosure title="What this save does"><Text style={{color:colors.muted,fontSize:14,lineHeight:21}}>Only reviewed place creation and exact place connections are committed with the draft. Geometry review, access, schedules, resource inventory and publication stay separate. Created places remain available if a later drawing change is undone.</Text></InfoDisclosure>
    {!props.unknown?<Button title={floorPlan?'Create places and add floor plan':`Create ${createCount} and connect ${approvedFeatures} ${approvedFeatures===1?'feature':'features'}`} busy={props.busy||working} disabled={locked||!!result.errors.length||!result.review.rows.length} onPress={()=>void commit()}/>:null}
  </Section>;
}
