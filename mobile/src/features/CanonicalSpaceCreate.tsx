import { hostelEligibilityBody, hostelEligibilityDraft } from '../lib/hostel-eligibility';
import { HostelEligibilityFields } from './HostelEligibilityFields';
import { roomExamSetupBody, roomExamSetupError } from '../lib/room-exam-setup';
import { RoomExamSetupFields } from './RoomExamSetupFields';
import { campusPlaceLabel, campusPlaceTypeLabel } from '../lib/campus-place-label';
import { DiscardRetainedSetupWrite } from './DiscardRetainedSetupWrite';
import { useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import type { CampusSpace, InstitutionSetup } from '../../../packages/contracts/src/institution';
import { useSession } from '../auth/SessionProvider';
import { getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useNativePendingAction } from '../lib/native-pending-action';
import { canonicalSpaceCurrent, canonicalSpaceKinds, canonicalSpaceResult } from '../lib/canonical-space';
import { useOperationContext } from '../lib/use-operation-context';
import { Alert } from '../ui/Alert';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, InfoDisclosure, LabeledSwitch } from '../ui/DomainControls';
import { Empty, Field, Loading, Notice, Section } from '../ui/components';
export function NativePlaceCreate({href,kind,initialCampusId,initialParentId,allowRepeat,onCreated,onRepeatSaved,onClose,disabled,returnTitle}:{href:string;kind?:CampusSpace['kind'];initialCampusId?:string;initialParentId?:string;allowRepeat?:boolean;onCreated(space:CampusSpace):void;onRepeatSaved?(space:CampusSpace):void;onClose():void;disabled?:boolean;returnTitle:string}){
 const session=useSession(),client=useQueryClient(),root=`/api/v1/schools/${session.schoolId}/institution-setup/`,query=useApi<InstitutionSetup>(root),capture=useOperationContext(`${root}spaces/`);
 const [name,setName]=useState(''),[campus,setCampus]=useState(initialCampusId??''),[parent,setParent]=useState(initialParentId??''),[error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [selectedKind,setSelectedKind]=useState<CampusSpace['kind']|''>(kind??'');
 const [preparing,setPreparing]=useState(false),preparingRef=useRef(false);
 const [enteredCode,setEnteredCode]=useState(''),[capacity,setCapacity]=useState(''),[accessible,setAccessible]=useState(false),[bookable,setBookable]=useState(false);
 const [examSeats,setExamSeats]=useState(''),[avNotes,setAvNotes]=useState('');
 const [eligibility,setEligibility]=useState(hostelEligibilityDraft);
 const rulesChanged=Object.values(eligibility).some(Boolean);
 const repeat=useRef(false);
 const code=useRef(''),[created,setCreated]=useState<CampusSpace|null>(null);
 const callbacks=useRef({onCreated,onRepeatSaved});callbacks.current={onCreated,onRepeatSaved};
 const write=useNativePendingAction<InstitutionSetup>({captureOperation:capture,scope:{actorId:session.user!.id,schoolId:session.schoolId!,mode:session.environment.mode,namespaceId:session.environment.namespace_id??null,origin:getApiOrigin()},domain:'resources',ownerHref:href,refreshPath:root,resolveRefreshPath:(value,action)=>{canonicalSpaceResult(value,action);return root;},accepted:async(value,assertCurrent,action)=>{
  if(action.source?.kind!=='canonical_space_creation')throw new Error('Recover the retained catalogue action in its original editor.');
  const space=canonicalSpaceCurrent(value,action),queryKey=['campus',session.scopeKey,root];
  await client.cancelQueries({queryKey,exact:true});
  assertCurrent();
  client.setQueryData(queryKey,value);
  setCreated(space);
 }});
 useEffect(()=>{
   if(!created||write.busy||write.action)return;
   setCreated(null);
   try{
     capture()();
     if(repeat.current){
       repeat.current=false;code.current='';setName('');setEnteredCode('');setCapacity('');setExamSeats('');setAvNotes('');setEligibility(hostelEligibilityDraft());setAccessible(false);setBookable(false);
       setError('');setMessage(`${created.name} was saved. Add another place below.`);
       callbacks.current.onRepeatSaved?.(created);
     }else callbacks.current.onCreated(created);
   }catch{}
 },[created,write.busy,write.action]);
 useScreenExitGuard({blocked:write.busy||preparing,dirty:!!(name.trim()||enteredCode.trim()||capacity||examSeats||avNotes||rulesChanged||accessible||bookable)&&!write.action&&!created,onLeave:()=>setName('')});
 const save=async(again=false)=>{if(write.locked||disabled||preparingRef.current||!query.data||!selectedKind)return;preparingRef.current=true;setPreparing(true);setError('');setMessage('');repeat.current=again;try{const assertCurrent=capture(),result=await query.refetch({throwOnError:true});assertCurrent();if(!result.data||result.data.school.id!==session.schoolId)throw new Error('Refresh this campus setup before creating a place.');const active=result.data.campuses.filter(c=>c.status==='active'),selected=campus||active.find(c=>c.is_primary)?.id||(active.length===1?active[0]!.id:'');if(active.length>1&&!selected||selected&&!active.some(c=>c.id===selected))throw new Error('Choose a current active campus.');if(parent&&!result.data.spaces.some(s=>s.id===parent&&s.campus_id===selected&&s.status==='active'))throw new Error('Choose a current parent place in the same campus.');code.current||=`PLACE_${Crypto.randomUUID().replaceAll('-','').toUpperCase()}`;await write.run({endpoint:`${root}spaces/`,serverKey:'idempotency_key',body:{name:name.trim(),code:enteredCode.trim().toUpperCase()||code.current,kind:selectedKind,parent_space_id:parent||null,...(selected?{campus_id:selected}:{}),create_campus_if_missing:true,capacity:capacity?Number(capacity):null,...roomExamSetupBody(result.data.supports_room_exam_setup,{}, {examSeats,avNotes},capacity),...hostelEligibilityBody(result.data.supports_hostel_eligibility,selectedKind,eligibility),is_accessible:accessible,is_bookable:bookable,status:'active'},source:{kind:'canonical_space_creation',sourceId:session.schoolId!,revision:0}});}catch(cause){setError(cause instanceof Error?cause.message:'The place could not be prepared.');}finally{preparingRef.current=false;setPreparing(false);}};
 const active=query.data?.campuses.filter(c=>c.status==='active')??[],selected=campus||active.find(c=>c.is_primary)?.id||(active.length===1?active[0]!.id:''),locked=write.locked||!!disabled||preparing;
 const invalid = enteredCode.trim()&&!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(enteredCode.trim().toUpperCase())
   ? 'Use letters, numbers, dashes or underscores in the place code.'
   : capacity&&(!/^\d+$/.test(capacity)||Number(capacity)<1||Number(capacity)>100000)
     ? 'Enter a whole capacity between 1 and 100,000.' : roomExamSetupError(capacity,examSeats);
 const close=()=>{if(write.busy||preparing)return;try{const assertCurrent=capture();if(!(name.trim()||enteredCode.trim()||capacity||examSeats||avNotes||rulesChanged||accessible||bookable)||write.action){assertCurrent();onClose();return;}Alert.alert('Discard this unfinished location?', 'Your unsaved place details will be discarded. Saved or retained place commands remain separate.',[{text:'Keep editing',style:'cancel'},{text:'Discard',style:'destructive',onPress:()=>{try{assertCurrent();onClose();}catch{}}}]);}catch{}};
 return <Section title={kind==='hostel'?'Add hostel':'Add campus location'}><ScreenBack title={returnTitle} priority={30} onPress={close} preservesDraft/>{query.isPending?<Loading/>:query.error||!query.data?<Empty title="Campus setup unavailable" message={query.error?.message} onRetry={()=>void query.refetch()}/>:<><Field label="Place name" value={name} onChangeText={setName} maxLength={160} editable={!locked}/>{!kind?<ChoiceMenu label="Place type" value={selectedKind} options={[{value:'',label:'Choose place type'},...canonicalSpaceKinds.map(value=>({value,label:campusPlaceTypeLabel(value)}))]} disabled={locked} onChange={value=>setSelectedKind(value as CampusSpace['kind'])}/>:null}{active.length>1?<ChoiceMenu label="Campus" value={selected} options={[{value:'',label:'Choose campus'},...active.map(c=>({value:c.id,label:c.name}))]} disabled={locked} onChange={value=>{setCampus(value);setParent('');}}/>:null}<ChoiceMenu label="Inside (optional)" value={parent} options={[{value:'',label:'Directly in campus'},...query.data.spaces.filter(s=>s.status==='active'&&s.campus_id===selected&&['hostel','building','wing','floor'].includes(s.kind)).map(s=>({value:s.id,label:campusPlaceLabel(s,query.data!.spaces)}))]} disabled={locked} onChange={setParent}/>{!active.length?<Notice message="Saving also creates the first campus under this institution."/>:selectedKind==='hostel'||selectedKind==='residential_room'?<Notice message="Sleeping capacity and resources are set separately in Accommodation."/>:null}<InfoDisclosure title="Place details (optional)">
 <Field label="Place code" value={enteredCode} onChangeText={setEnteredCode} placeholder="Generated if left blank" maxLength={40} autoCapitalize="characters" editable={!locked}/>
 <Field label="Capacity" value={capacity} onChangeText={setCapacity} maxLength={6} keyboardType="number-pad" editable={!locked}/>
 <LabeledSwitch label="Accessible" value={accessible} onChange={setAccessible} disabled={locked}/>
 <LabeledSwitch label="Bookable" value={bookable} onChange={setBookable} disabled={locked}/>
 </InfoDisclosure>{query.data.supports_room_exam_setup || examSeats || avNotes ? <RoomExamSetupFields {...{examSeats,avNotes}} disabled={locked} onExamSeats={setExamSeats} onAvNotes={setAvNotes} /> : null}{selectedKind==='hostel'&&query.data.supports_hostel_eligibility?<HostelEligibilityFields value={eligibility} onChange={setEligibility} disabled={locked}/>:null}{invalid?<Notice tone="warning" message={invalid}/>:null}{message?<Notice tone="success" message={message}/>:null}
 <ControlButton title="Create location" kind="primary" disabled={locked||!!invalid||name.trim().length<2||!selectedKind} busy={write.busy} onPress={()=>void save()}/>
 {allowRepeat?<ControlButton title="Save and add another" disabled={locked||!!invalid||name.trim().length<2||!selectedKind} busy={write.busy} onPress={()=>void save(true)}/>:null}</>}{error||write.error?<Notice tone="warning" message={error||write.error}/>:null}{write.action?<><Notice message="The exact place request is retained. Its original campus, name and key are preserved; an accepted result is only refreshed."/><ControlButton title={write.resumeHref?'Open original resource action':write.action.phase==='accepted'?'Refresh saved location':'Recover same location request'} busy={write.busy} onPress={()=>{if(write.resumeHref)setError('Return to the original resource editor to recover that action.');else void write.recover();}}/></>:null}<DiscardRetainedSetupWrite writer={write}/><ControlButton title="Cancel location creation" disabled={write.busy||preparing} onPress={close}/></Section>;
}
