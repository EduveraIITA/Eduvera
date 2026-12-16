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
import { ChoiceMenu, ControlButton, Disclosure, LabeledSwitch } from '../ui/DomainControls';
import { Empty, Field, Loading, Notice, Section, usePageScroll } from '../ui/components';
import { Text, View } from 'react-native';
import { useTheme } from '../ui/theme';
import { Icon } from '../ui/Icon';

const parentKinds = new Set(['hostel', 'building', 'wing', 'floor']);

export function NativePlaceCreate({href,kind,initialCampusId,initialParentId,allowRepeat,onCreated,onRepeatSaved,onClose,disabled,returnTitle}:{href:string;kind?:CampusSpace['kind'];initialCampusId?:string;initialParentId?:string;allowRepeat?:boolean;onCreated(space:CampusSpace):void;onRepeatSaved?(space:CampusSpace):void;onClose():void;disabled?:boolean;returnTitle:string}){
 const { colors } = useTheme();
 const scrollToTop = usePageScroll();
 useEffect(() => { if (allowRepeat) scrollToTop(); }, [allowRepeat, scrollToTop]);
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
       setError('');setMessage(`${created.name} saved.`);
       scrollToTop();
       callbacks.current.onRepeatSaved?.(created);
     }else callbacks.current.onCreated(created);
   }catch{}
 },[created,write.busy,write.action]);
 useScreenExitGuard({blocked:write.busy||preparing,dirty:!!(name.trim()||enteredCode.trim()||capacity||examSeats||avNotes||rulesChanged||accessible||bookable)&&!write.action&&!created,onLeave:()=>setName('')});
 const save = async (again = false) => {
   if (!canSave || preparingRef.current || !query.data || !selectedKind) return;
   preparingRef.current = true;
   setPreparing(true);
   setError('');
   setMessage('');
   repeat.current = again;
   try {
     const assertCurrent = capture();
     const { data: fresh } = await query.refetch({ throwOnError: true });
     assertCurrent();
     if (!fresh || fresh.school.id !== session.schoolId) throw new Error('Refresh this campus setup before creating a place.');
     // Keep the campus shown to the person, even if the default changes during preflight.
     const campuses = fresh.campuses.filter(item => item.status === 'active');
     if (selected ? !campuses.some(item => item.id === selected) : campuses.length > 0) {
       throw new Error('Choose a current active campus.');
     }
     if (parent && !fresh.spaces.some(item => item.id === parent && item.campus_id === selected
       && item.status === 'active' && parentKinds.has(item.kind))) throw new Error('Choose a current parent place in the same campus.');
     code.current ||= `PLACE_${Crypto.randomUUID().replaceAll('-', '').toUpperCase()}`;
     await write.run({
       endpoint: `${root}spaces/`, serverKey: 'idempotency_key',
       body: {
         name: name.trim(), code: enteredCode.trim().toUpperCase() || code.current, kind: selectedKind,
         parent_space_id: parent || null, ...(selected ? { campus_id: selected } : {}), create_campus_if_missing: true,
         capacity: capacity ? Number(capacity) : null,
         ...roomExamSetupBody(fresh.supports_room_exam_setup, {}, { examSeats, avNotes }, capacity),
         ...hostelEligibilityBody(fresh.supports_hostel_eligibility, selectedKind, eligibility),
         is_accessible: accessible, is_bookable: bookable, status: 'active',
       },
       source: { kind: 'canonical_space_creation', sourceId: session.schoolId!, revision: 0 },
     });
   } catch (cause) {
     setError(cause instanceof Error ? cause.message : 'The place could not be prepared.');
   } finally {
     preparingRef.current = false;
     setPreparing(false);
   }
 };
 const active=query.data?.campuses.filter(c=>c.status==='active')??[],selected=campus||active.find(c=>c.is_primary)?.id||(active.length===1?active[0]!.id:''),locked=write.locked||!!disabled||preparing;
 const invalid = enteredCode.trim()&&!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(enteredCode.trim().toUpperCase())
   ? 'Use letters, numbers, dashes or underscores in the place code.'
   : capacity&&(!/^\d+$/.test(capacity)||Number(capacity)<1||Number(capacity)>100000)
     ? 'Enter a whole capacity between 1 and 100,000.' : roomExamSetupError(capacity,examSeats);
 const close=()=>{if(write.busy||preparing)return;try{const assertCurrent=capture();if(!(name.trim()||enteredCode.trim()||capacity||examSeats||avNotes||rulesChanged||accessible||bookable)||write.action){assertCurrent();onClose();return;}Alert.alert('Discard this place?', 'You’ll lose the details you entered. Places already saved will stay in the list.',[{text:'Keep editing',style:'cancel'},{text:'Discard',style:'destructive',onPress:()=>{try{assertCurrent();onClose();}catch{}}}]);}catch{}};
 const currentCampus = active.find(item => item.id === selected);
 const parents = (query.data?.spaces ?? []).filter(item =>
   item.campus_id === selected && item.status === 'active' && parentKinds.has(item.kind));
 const invalidParent = !!parent && !parents.some(item => item.id === parent);
 const invalidCampus = !!selected && !currentCampus;
 const canSave = !locked && !invalid && !invalidParent && !invalidCampus && (!active.length || !!selected)
   && name.trim().length >= 2 && !!selectedKind;
 const otherSave = write.resumeHref || (write.action && write.action.source?.kind !== 'canonical_space_creation');
 const heading = kind ? `Add ${campusPlaceTypeLabel(kind).toLowerCase()}` : 'Add place';
 return <Section title={heading} pageTitle={allowRepeat}>
   <ScreenBack title={returnTitle} priority={30} onPress={close} preservesDraft />
   {query.isPending ? <Loading /> : query.error || !query.data
     ? <Empty title="Campus setup unavailable" message={query.error?.message} onRetry={() => void query.refetch()} />
     : <>
       {message ? <Notice tone="success" message={message} /> : null}
       {active.length > 1 || invalidCampus ? <ChoiceMenu label="Campus" showLabel variant="surface" wrapSelectedLabel
         value={selected} options={[{ value: '', label: 'Choose campus' }, ...active.map(c => ({ value: c.id, label: c.name }))]}
         disabled={locked} onChange={value => { setCampus(value); setParent(''); }} />
       : currentCampus ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
         <Icon name="building" size={20} area="campus" />
         <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20, flex: 1 }}>{currentCampus.name}</Text>
       </View> : <Notice variant="plain" message="Saving this place also creates your first campus." />}
       {invalidCampus ? <Notice tone="warning" message="This campus is no longer active. Choose another campus." /> : null}
       <Field label="Place name" placeholder={kind === 'hostel' ? 'e.g. Maple House' : kind === 'building' ? 'e.g. West Block' : 'e.g. Library or Room 101'}
         value={name} autoCapitalize="words" onChangeText={value => { setMessage(''); setName(value); }}
         maxLength={160} editable={!locked} style={{ borderWidth: 0 }} />
       {name.trim().length === 1 ? <Notice variant="plain" message="Use at least two characters for the name." /> : null}
       {!kind ? <ChoiceMenu label="Place type" showLabel variant="surface" wrapSelectedLabel
         value={selectedKind} options={[{ value: '', label: 'Choose place type' },
           ...canonicalSpaceKinds.map(value => ({ value, label: campusPlaceTypeLabel(value) }))]}
         disabled={locked} onChange={value => setSelectedKind(value as CampusSpace['kind'] | '')} /> : null}
       {parents.length || parent ? <ChoiceMenu label="Inside (optional)" showLabel variant="surface" wrapSelectedLabel
         value={parent} options={[{ value: '', label: 'Directly on campus' },
           ...parents.map(item => ({ value: item.id, label: campusPlaceLabel(item, query.data!.spaces) }))]}
         disabled={locked} onChange={setParent} /> : null}
       {invalidParent ? <Notice tone="warning" message="The previous location is unavailable. Choose where this place belongs." /> : null}
       {selectedKind === 'hostel' || selectedKind === 'residential_room'
         ? <Notice variant="plain" message="Set beds and room equipment in Accommodation." /> : null}
       <View>
         <Disclosure title="Code, capacity & access">
           <Field label="Place code" value={enteredCode} onChangeText={setEnteredCode} placeholder="e.g. B-101 or leave blank"
             maxLength={40} autoCapitalize="characters" editable={!locked} style={{ borderWidth: 0 }} />
           <Field label="Capacity" placeholder="e.g. 30" value={capacity} onChangeText={setCapacity}
             maxLength={6} keyboardType="number-pad" editable={!locked} style={{ borderWidth: 0 }} />
           <LabeledSwitch label="Accessible" value={accessible} onChange={setAccessible} disabled={locked} />
           <LabeledSwitch label="Bookable" value={bookable} onChange={setBookable} disabled={locked} />
         </Disclosure>
         {query.data.supports_room_exam_setup || examSeats || avNotes
           ? <RoomExamSetupFields {...{ examSeats, avNotes }} disabled={locked} onExamSeats={setExamSeats} onAvNotes={setAvNotes} /> : null}
         {selectedKind === 'hostel' && query.data.supports_hostel_eligibility
           ? <HostelEligibilityFields value={eligibility} onChange={setEligibility} disabled={locked} /> : null}
       </View>
       {invalid ? <Notice tone="warning" message={invalid} /> : null}
       <ControlButton title="Save place" kind="primary" disabled={!canSave} busy={write.busy && !repeat.current} onPress={() => void save()} />
       {allowRepeat ? <ControlButton title="Save and add another" disabled={!canSave} busy={write.busy && repeat.current}
         onPress={() => void save(true)} /> : null}
     </>}
   {error || write.error ? <Notice tone="warning" message={error || write.error} /> : null}
   {otherSave ? <Notice message="Return to the original resource editor to check your previous save." />
     : write.action ? <>
       <Notice message={write.action.phase === 'accepted'
         ? 'This place was saved. Refresh to see it here.'
         : 'The last save is unconfirmed. Retry the same request to avoid adding the place twice.'} />
       <ControlButton title={write.action.phase === 'accepted' ? 'Refresh saved place' : 'Retry the same save'}
         busy={write.busy} onPress={() => void write.recover()} />
     </> : null}
   {!otherSave ? <DiscardRetainedSetupWrite writer={write} /> : null}
   <ControlButton title="Cancel" disabled={write.busy || preparing} onPress={close} />
 </Section>;
}
