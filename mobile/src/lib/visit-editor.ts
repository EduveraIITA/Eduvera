import type { ArrangedVisit, VisitInput, VisitOptions, VisitPerson, VisitPlace } from '../../../packages/contracts/src/wire/features/gate/visitApi';
import { diningFold, diningInput, diningInstant } from '../../../packages/contracts/src/dining-time';

/** The editor displays minutes. Keep an exact accepted instant when its visible value was left alone. */
export function visitDraftInstant(value: string, zone: string, fold: string, accepted?: string) {
  if (accepted && value === diningInput(accepted, zone) && fold === diningFold(accepted, zone)) return accepted;
  return diningInstant(value, zone, fold);
}

export function moveVisitTimeToZone(value: string, fold: string, from: string, to: string, accepted?: string) {
  if (!value) return { value: '', fold: '' };
  try {
    const instant = visitDraftInstant(value, from, fold, accepted);
    return { value: diningInput(instant, to), fold: diningFold(instant, to) };
  } catch {
    // An incomplete or ambiguous field needs a fresh choice in the new zone.
    return { value: '', fold: '' };
  }
}

const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
export function visitEditorBody(current:ArrangedVisit|undefined,input:{mode:'guest'|'person';guest:string;person:VisitPerson|null;party:string;title:string;startsAt:string;endsAt:string;place:VisitPlace|null;contact:VisitPerson|null},options:VisitOptions):VisitInput&{expected_revision:number}{
 const person=input.mode==='person'?input.person:null,guest=input.mode==='guest'?input.guest.trim():null,contact=input.contact;
 if(!input.place||!uuid(input.place.id)||!(input.place.kind==='campus'?(options.campuses??[]):options.places).some(p=>p.id===input.place!.id&&p.kind===input.place!.kind)||!contact||!uuid(contact.id)||!options.people.some(p=>p.id===contact.id&&p.revision===contact.revision)&&!(options.actor?.person_id===contact.id&&options.actor.revision===contact.revision)||person&&(!uuid(person.id)||!options.people.some(p=>p.id===person.id&&p.revision===person.revision))||!person&&!guest||guest&&guest.length>150||!/^\d+$/.test(input.party)||Number(input.party)<1||Number(input.party)>5000||!input.title.trim()||input.title.trim().length>160||!Number.isFinite(Date.parse(input.startsAt))||!Number.isFinite(Date.parse(input.endsAt))||Date.parse(input.endsAt)<=Date.parse(input.startsAt))throw new Error('Review the exact current person or guest, count, times, destination and campus contact.');
 if(current?.last_movement&&(person?.id!==(current.person?.id)||guest!==(current.guest_name??null)))throw new Error('Movement was recorded for this party. Keep its identity or arrange a separate visit.');
 return{expected_revision:current?.revision??0,person_id:person?.id??null,person_revision:person?.revision??null,guest_name:guest,party_size:Number(input.party),title:input.title.trim(),starts_at:new Date(input.startsAt).toISOString(),ends_at:new Date(input.endsAt).toISOString(),place_id:input.place.kind==='campus'?null:input.place.id,...input.place.kind==='campus'?{campus_id:input.place.id}:{},contact_person_id:contact.id,contact_revision:contact.revision,...(options.destination_clock ? { destination_clock: options.destination_clock } : {})};
}
