import type { AccommodationOptions, AccommodationRoom, AllocationMode, RoomPlace, RoomType } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import type { RecordedCommand } from './recorded-command';
export type AccommodationSetupKind='room_type'|'room'|'place';
export type AccommodationSetupRecord=RoomType|AccommodationRoom|RoomPlace;
export interface AccommodationSetupAccepted {command:RecordedCommand;record:AccommodationSetupRecord}
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const whole=(value:unknown,min=1,max=1000):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=min&&value<=max;
const mode=(value:unknown):value is AllocationMode=>value==='whole_room'||value==='shared';
export const accommodationSetupKind=(value:unknown):value is AccommodationSetupKind=>value==='room_type'||value==='room'||value==='place';
export const accommodationSetupPath=(root:string,kind:AccommodationSetupKind)=>`${root}/${kind==='room_type'?'room-types':kind==='room'?'rooms':'places'}`;
export function accommodationSetupCommandValid(command:RecordedCommand,body:Record<string,unknown>){
 if(command.domain!=='accommodation'||!accommodationSetupKind(command.kind)||command.path!==accommodationSetupPath(command.root,command.kind)||command.method!=='POST'||!uuid(command.sourceId)||body.command_id!==command.key||!whole(body.expected_revision,0,Number.MAX_SAFE_INTEGER)||body.id!==undefined&&body.id!==command.sourceId||body.id===undefined&&(command.sourceId!==command.key||body.expected_revision!==0)||body.id!==undefined&&body.expected_revision===0)return false;
 const fields=['command_id','expected_revision','id','active','reason',...(command.kind==='room_type'?['name','default_capacity','allocation_mode']:command.kind==='room'?['space_id','room_type_id','sleeping_capacity','allocation_mode','generate_named_beds']:['room_id','label','holding_id'])];
 if(Object.keys(body).some(k=>!fields.includes(k))||typeof body.active!=='boolean'||typeof body.reason!=='string'||body.reason.length>1000||body.id!==undefined&&body.reason.trim().length<3)return false;
 if(command.kind==='room_type')return typeof body.name==='string'&&body.name.trim().length>=2&&body.name.length<=100&&whole(body.default_capacity)&&mode(body.allocation_mode);
 if(command.kind==='room')return uuid(body.space_id)&&uuid(body.room_type_id)&&whole(body.sleeping_capacity)&&mode(body.allocation_mode)&&
   (body.generate_named_beds===undefined || body.generate_named_beds===true && body.id===undefined &&
     body.expected_revision===0 && body.active && body.allocation_mode==='shared' && whole(body.sleeping_capacity,1,26));
 return uuid(body.room_id)&&typeof body.label==='string'&&body.label.trim().length>=1&&body.label.length<=100&&(body.holding_id===null||uuid(body.holding_id));
}
export function accommodationSetupResult(command:RecordedCommand,value:unknown){
 const row=value as Record<string,unknown>|null,body=JSON.parse(command.body) as Record<string,unknown>;
 if(!accommodationSetupCommandValid(command,body)||!row||row.id!==command.sourceId||row.revision!==Number(body.expected_revision)+1)return false;
 // Exact owning receipt or concrete owning DTO returned by the command.
 if(row.kind!==undefined)return row.kind===command.kind;
 if(command.kind==='room_type')return typeof row.name==='string'&&whole(row.default_capacity)&&mode(row.allocation_mode)&&typeof row.active==='boolean';
 if(command.kind==='room'){
   const space=row.space as {id?:unknown}|null,type=row.room_type as {id?:unknown}|null;
   if(space?.id!==body.space_id||type?.id!==body.room_type_id||row.sleeping_capacity!==body.sleeping_capacity||
      row.allocation_mode!==body.allocation_mode||row.active!==body.active||!Array.isArray(row.places))return false;
   if(!body.generate_named_beds)return true;
   const labels = automaticBedNames(Number(body.sleeping_capacity));
   const places = row.places;
   return places.length === labels.length && labels.every(label=>places.some(place=>place?.label===label && place.active===true && place.holding===null && uuid(place.id)));
 }
 const schoolId = /^\/api\/v1\/schools\/([^/]+)\/facilities\/accommodation$/.exec(command.root)?.[1];
 return uuid(schoolId) && row.school_id === schoolId && row.room_id === body.room_id &&
   row.label === body.label && row.holding_id === body.holding_id && row.active === body.active;
}
export function accommodationTypeBody(current:RoomType|undefined,values:{name:string;capacity:string;mode:AllocationMode;active:boolean;reason:string}){const body={...(current?{id:current.id}:{}),expected_revision:current?.revision??0,name:values.name.trim(),default_capacity:Number(values.capacity),allocation_mode:values.mode,active:values.active,reason:values.reason.trim()};if(!/^\d+$/.test(values.capacity)||!whole(body.default_capacity)||body.name.length<2||body.name.length>100||current&&body.reason.length<3)throw new Error('Review the type name, whole sleeping capacity and reason.');return body;}
export function automaticBedNames(capacity: number) {
  return whole(capacity,1,26) ? Array.from({length:capacity},(_,index)=>'Bed '+String.fromCharCode(65+index)) : [];
}
export function accommodationRoomBody(current:AccommodationRoom|undefined,values:{
  spaceId:string;typeId:string;capacity:string;mode:AllocationMode;active:boolean;reason:string;generateBedNames?:boolean;
},options:AccommodationOptions){
  const capacity = Number(values.capacity);
  const validLocation = current ? current.space.id===values.spaceId :
    options.spaces.some(space=>space.id===values.spaceId&&space.kind==='residential_room');
  if(!options.can_manage||!uuid(values.spaceId)||!validLocation||!options.room_types.some(t=>t.id===values.typeId&&t.active)||
    !/^\d+$/.test(values.capacity)||!whole(capacity)||current&&values.reason.trim().length<3) {
    throw new Error('Review the current canonical room, active type, sleeping capacity and reason.');
  }
  if(values.generateBedNames&&(!options.supports_named_bed_generation||current||!values.active||
    values.mode!=='shared'||!automaticBedNames(capacity).length)) {
    throw new Error('Generate bed names for a new active shared room with 1 to 26 sleeping places.');
  }
  return{
    ...(current?{id:current.id}:{}),expected_revision:current?.revision??0,space_id:values.spaceId,
    room_type_id:values.typeId,sleeping_capacity:capacity,allocation_mode:values.mode,active:values.active,
    reason:values.reason.trim(),...(values.generateBedNames?{generate_named_beds:true as const}:{}),
  };
}
export function accommodationPlaceBody(room:AccommodationRoom,current:RoomPlace|undefined,values:{label:string;holdingId:string;active:boolean;reason:string},options:AccommodationOptions){if(!options.can_manage||!uuid(room.id)||values.label.trim().length<1||values.label.trim().length>100||current&&(!room.places.some(p=>p.id===current.id&&p.revision===current.revision)||values.reason.trim().length<3)||values.holdingId&&current?.holding?.id!==values.holdingId&&!options.holdings.some(h=>h.id===values.holdingId)||!current&&(!room.active||room.allocation_mode!=='shared'))throw new Error('Review the exact shared room, named place and optional existing bed item.');return{...(current?{id:current.id}:{}),expected_revision:current?.revision??0,room_id:room.id,label:values.label.trim(),holding_id:values.holdingId||null,active:values.active,reason:values.reason.trim()};}


export function suggestedBedName(room: AccommodationRoom) {
  const labels = new Set(room.places.map(place => place.label.trim().toLowerCase()));
  for (let number = 1; number <= Math.min(room.sleeping_capacity, 1000); number++) {
    const letter = number <= 26 ? String.fromCharCode(64 + number) : String(number);
    const label = 'Bed ' + letter;
    if (!labels.has(label.toLowerCase())) return label;
  }
  return '';
}
