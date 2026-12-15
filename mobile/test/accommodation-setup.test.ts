import assert from 'node:assert/strict';
import test from 'node:test';
import type { AccommodationOptions, AccommodationRoom, RoomType } from '../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import { accommodationType, accommodationRoom, accommodationPlace } from '../../backend/src/facilities/accommodation/accommodation.contracts';
import { automaticBedNames, accommodationPlaceBody, accommodationRoomBody, accommodationSetupResult, accommodationTypeBody, suggestedBedName } from '../src/lib/accommodation-setup';
import { acceptedRecordedResult, RecordedCommandJournal, recordedConfirmationPath, validateRecordedCommand, type RecordedCommand } from '../src/lib/recorded-command';
const school='11111111-1111-4111-8111-111111111111',roomId='22222222-2222-4222-8222-222222222222',spaceId='33333333-3333-4333-8333-333333333333',typeId='44444444-4444-4444-8444-444444444444',key='55555555-5555-4555-8555-555555555555',placeId='66666666-6666-4666-8666-666666666666',holdingId='77777777-7777-4777-8777-777777777777';
const root=`/api/v1/schools/${school}/facilities/accommodation`,scopeKey='actor-campus-world',type={id:typeId,revision:4,name:'Twin',default_capacity:2,allocation_mode:'shared',active:true} as RoomType;
const room={id:roomId,revision:3,space:{id:spaceId,label:'Room 3'},room_type:{id:typeId,label:'Twin'},sleeping_capacity:2,allocation_mode:'shared',active:true,places:[],furnishings:[]} as AccommodationRoom;
const options={can_manage:true,room_types:[type],holdings:[{id:holdingId,label:'Existing bed'}]} as AccommodationOptions;
const command=(kind:'room_type'|'room'|'place',id:string,body:unknown):RecordedCommand=>({version:1,domain:'accommodation',root,scopeKey,key,sourceId:id,kind,method:'POST',path:`${root}/${kind==='room_type'?'room-types':kind==='room'?'rooms':'places'}`,confirmationPath:recordedConfirmationPath('accommodation',root,id,key,kind),body:JSON.stringify({command_id:key,...body as object}),phase:'unknown'});
test('room type defaults, residential capacity and named places use actual strict owning contracts',()=>{
 const a=accommodationTypeBody(type,{name:'Twin',capacity:'2',mode:'whole_room',active:true,reason:'Whole room default'});assert.equal(accommodationType.safeParse({...a,command_id:key}).success,true);assert.equal(a.expected_revision,4);
 const b=accommodationRoomBody(room,{spaceId,typeId,capacity:'2',mode:'shared',active:true,reason:'Reviewed room use'},options);assert.equal(accommodationRoom.safeParse({...b,command_id:key}).success,true);assert.throws(()=>accommodationRoomBody(room,{spaceId:holdingId,typeId,capacity:'2',mode:'shared',active:true,reason:'Reason'},options));
 const c=accommodationPlaceBody(room,undefined,{label:'Window place',holdingId,active:true,reason:''},options);assert.equal(accommodationPlace.safeParse({...c,command_id:key}).success,true);assert.throws(()=>accommodationPlaceBody({...room,allocation_mode:'whole_room'},undefined,{label:'Place',holdingId:'',active:true,reason:''},options));
 assert.throws(()=>accommodationRoomBody(room,{spaceId,typeId,capacity:'2.5',mode:'shared',active:true,reason:'Reason'},options));assert.throws(()=>accommodationRoomBody(room,{spaceId,typeId,capacity:'2',mode:'shared',active:true,reason:'Reason'},{...options,can_manage:false}));
});
test('setup has its owning confirmation route and exact source kind/revision, preserving ordinary stay routes',async()=>{
 const body=accommodationTypeBody(type,{name:'Twin',capacity:'2',mode:'shared',active:true,reason:'Reviewed defaults'}),cmd=command('room_type',typeId,body);assert.equal(cmd.confirmationPath,`${root}/setup/confirmation?command_id=${key}`);assert.equal(validateRecordedCommand(cmd,scopeKey,'accommodation',root),true);assert.equal(recordedConfirmationPath('accommodation',root,roomId,key),`${root}/stays/${roomId}/confirmation?command_id=${key}`);
 assert.equal(await acceptedRecordedResult(cmd,{...type,revision:5}),true);assert.equal(await acceptedRecordedResult(cmd,{id:typeId,revision:5,kind:'room_type'}),true);assert.equal(await acceptedRecordedResult(cmd,{id:typeId,revision:5,kind:'room'}),false);assert.equal(accommodationSetupResult(cmd,{...type,revision:6}),false);assert.equal(validateRecordedCommand({...cmd,path:`${root}/stays`},scopeKey,'accommodation',root),false);assert.equal(validateRecordedCommand({...cmd,body:JSON.stringify({...body,command_id:key,space_id:spaceId})},scopeKey,'accommodation',root),false);
});
test('accepted setup refresh failure recovers only the exact owning receipt and current source, never repeats writer',async()=>{
 const body=accommodationTypeBody(undefined,{name:'New type',capacity:'1',mode:'shared',active:true,reason:''}),cmd=command('room_type',key,body);let raw:string|null=JSON.stringify(cmd),sends=0,reads=0;
 const journal=new RecordedCommandJournal({scopeKey,domain:'accommodation',root,read:async()=>raw,persist:async c=>{raw=JSON.stringify(c);},remove:async()=>{raw=null;},createId:async()=>key,captureContext:()=>({assertCurrent(){}}),send:async()=>{sends++;throw new Error('Unexpected replay');},confirm:async c=>{assert.equal(c.confirmationPath,`${root}/setup/confirmation?command_id=${key}`);return{state:'accepted',result:{id:key,revision:1,kind:'room_type'}};}});
 await journal.hydrate();const accepted=async(c:RecordedCommand)=>{assert.equal(c.kind,'room_type');reads++;if(reads===1)throw new Error('Read offline');};await journal.check({assertActive(){},accepted,refreshObsolete:async()=>{}});assert.equal(journal.snapshot().pending?.phase,'accepted');await journal.check({assertActive(){},accepted,refreshObsolete:async()=>{}});assert.equal(sends,0);assert.equal(reads,2);assert.equal(raw,null);
});

test('named shared places suggest the next unused bed label without replacing an existing label', () => {
  const room = { sleeping_capacity: 4, places: [{ label: 'Bed A' }, { label: ' bed b ' }] } as Parameters<typeof suggestedBedName>[0];
  assert.equal(suggestedBedName(room), 'Bed C');
  assert.equal(suggestedBedName({ ...room, sleeping_capacity: 2 }), '');
});

test('new room drafts require an exact residential choice while an existing room keeps its canonical identity', () => {
  const form = {spaceId,typeId,capacity:'2',mode:'shared',active:true,reason:''} as const;
  const selected = { ...options, spaces:[{id:spaceId,label:'North › Room 3',kind:'residential_room'}] };
  assert.equal(accommodationRoomBody(undefined,form,selected).space_id, spaceId);
  assert.throws(()=>accommodationRoomBody(undefined,form,{...options,spaces:[{id:spaceId,label:'Classroom',kind:'classroom'}]}));
  assert.equal(accommodationRoomBody(room,{...form,reason:'Reviewed occupancy'},{...options,spaces:[]}).space_id, spaceId);
});

test('named place saves confirm the owning write result and reject an unrelated room or furnishing', () => {
  const body = accommodationPlaceBody(room, undefined, { label: 'Bed A', holdingId:'', active:true, reason:'' }, options);
  const cmd = command('place', key, body);
  const response = { id:key, revision:1, school_id:school, room_id:roomId, label:'Bed A', holding_id:null, active:true };
  assert.ok(accommodationSetupResult(cmd,response));
  assert.ok(accommodationSetupResult(cmd,{ id:key, revision:1, kind:'place' }));
  assert.equal(accommodationSetupResult(cmd,{ ...response, room_id:spaceId }), false);
  assert.equal(accommodationSetupResult(cmd,{ ...response, holding_id:holdingId }), false);
  assert.equal(accommodationSetupResult(cmd,{ ...response, school_id:spaceId }), false);
});

test('one room save can request and confirm exact generated beds without folding them into an existing room edit', () => {
  const form = {spaceId,typeId,capacity:'2',mode:'shared',active:true,reason:'',generateBedNames:true} as const;
  const available = { ...options, supports_named_bed_generation:true as const, spaces:[{id:spaceId,label:'Room 3',kind:'residential_room'}] };
  assert.deepEqual(automaticBedNames(4), ['Bed A','Bed B','Bed C','Bed D']);
  const body = accommodationRoomBody(undefined,form,available);
  assert.equal(accommodationRoom.safeParse({...body,command_id:key}).success,true);
  const cmd = command('room',key,body);
  const response = { ...room,id:key,revision:1,places:[
    { id:placeId, label:'Bed A', holding:null, active:true, revision:1 },
    { id:holdingId, label:'Bed B', holding:null, active:true, revision:1 },
  ]};
  assert.ok(accommodationSetupResult(cmd,response));
  assert.equal(accommodationSetupResult(cmd,{...response,places:response.places.slice(0,1)}),false);
  assert.throws(()=>accommodationRoomBody(room,{...form,reason:'Reviewed room'},available));
  assert.throws(()=>accommodationRoomBody(undefined,{...form,capacity:'27'},available));
  assert.throws(()=>accommodationRoomBody(undefined,form,{...available,supports_named_bed_generation:undefined}));
});
