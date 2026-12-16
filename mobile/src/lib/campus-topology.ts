import { confirmsHostelEligibility, validHostelEligibility } from './hostel-eligibility';
import { confirmsRoomExamSetup } from './room-exam-setup';
import { confirmsEquipmentDetails } from './equipment-details';
import { isCampusHomeRoomKind, type CampusSpace, type InstitutionCampus, type InstitutionSetup } from '../../../packages/contracts/src/institution';
import { isInstitutionTimeZone } from '../../../packages/contracts/src/institution-geography';
import type { NativePendingAction, NativePendingScope } from './native-pending-action';
import { canonicalSpaceKinds } from './canonical-space';
import { diningCalendarDate } from './dining-operations';
import type { InstitutionTerminology } from '../../../packages/contracts/src/institution-first-setup';
import { terminologyOverrides, validTerminologyOverrides } from './institution-first-setup';
import type { AcademicCalendarDefaultChange } from '../../../packages/contracts/src/academic-calendar';
import { sameCalendarDefaultChange, validCalendarDefaultChange } from './academic-calendar-default';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),revision=(v:unknown,min=0):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min;
export function currentCampusTopology(value:InstitutionSetup,school:string){if(value.school?.id!==school||['campuses','spaces','resource_types','holdings','classes','staff','observation_sources','readiness','activity','signals'].some(key=>!Array.isArray(value[key as keyof InstitutionSetup])))throw new Error('Current campus setup could not be confirmed for this institution.');return value;}
const text=(value:string,min:number,max:number)=>value.trim().length>=min&&value.trim().length<=max;
function validParent<T extends {id:string}>(rows:T[],id:string|undefined,parent:string,parentOf:(row:T)=>string|null){let next=parent;const seen=new Set<string>();while(next){if(next===id||seen.has(next))return false;seen.add(next);const row=rows.find(r=>r.id===next);if(!row)return false;next=parentOf(row)??'';}return true;}
export function topologyCampusBody(data:InstitutionSetup,current:InstitutionCampus|undefined,input:{name:string;code:string;type:string;status:string;primary:boolean;parent:string;address:string;city:string;state:string;postal:string;timezone:string;country?:string;formatLocale?:string;terminology?:InstitutionTerminology;calendarId?:string;calendarChange?:AcademicCalendarDefaultChange|null}){
 const timezone=input.timezone.trim(), country=input.country?.trim().toUpperCase();
 const formatLocale = input.formatLocale?.trim();
 let format: { format_locale?: string | null } = {};
 if (data.supports_campus_format_locale && formatLocale !== undefined && formatLocale !== (current?.format_locale ?? '')) {
   try {
     if (formatLocale.length > 80) throw new RangeError();
     format = { format_locale: formatLocale ? new Intl.Locale(formatLocale).toString() : null };
   } catch { throw new Error('Enter a valid regional format, such as en-GB.'); }
 }
 const terms = data.supports_campus_terminology && input.terminology ? terminologyOverrides(input.terminology) : undefined;
 if (terms && !validTerminologyOverrides(terms)) throw new Error('Review the custom academic terms.');
 const changedTerms = terms && JSON.stringify(terms) !== JSON.stringify(terminologyOverrides(current?.terminology ?? {}));
 const calendarChanged = !!data.named_calendars && input.calendarId !== undefined && input.calendarId !== (current?.default_calendar_id ?? '');
 if (calendarChanged && input.calendarId && !data.named_calendars?.some(calendar => calendar.id === input.calendarId))
   throw new Error('Choose a current academic calendar in this institution.');
 const calendarChange = data.supports_scheduled_calendar_defaults ? input.calendarChange : undefined;
 if (calendarChange && (!validCalendarDefaultChange(calendarChange) || calendarChange.calendar_id &&
   !data.named_calendars?.some(calendar => calendar.id === calendarChange.calendar_id))) {
   throw new Error('Choose an academic calendar and a valid effective date.');
 }
 if(!isInstitutionTimeZone(timezone))throw new Error('Choose the time zone this campus uses.');
 if(country&&!/^[A-Z]{2}$/.test(country))throw new Error('Choose a valid country or territory.');
 if(!text(input.name,2,160)||!/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(input.code.trim().toUpperCase())||!['main','branch','learning_centre','virtual'].includes(input.type)||!['active','inactive'].includes(input.status)||!text(input.address,0,240)||!text(input.city,0,100)||!text(input.state,0,100)||!text(input.postal,0,16)||!validParent(data.campuses,current?.id,input.parent,c=>c.parent_campus_id)||current&&!data.campuses.some(c=>c.id===current.id&&c.revision===current.revision))throw new Error('Review the campus name, unique code and parent campus.');
 return{name:input.name.trim(),code:input.code.trim().toUpperCase(),campus_type:input.type,status:input.status,is_primary:input.primary,parent_campus_id:input.parent||null,address_line:input.address.trim(),city:input.city.trim(),state:input.state.trim(),postal_code:input.postal.trim(),timezone,...format,...changedTerms?{terminology:terms}:{},...(calendarChanged?{default_calendar_id:input.calendarId||null}:{}),...(calendarChange!==undefined?{calendar_default_change:calendarChange}:{}),...country!==undefined?{country_code:country||null}:{},...current?{expected_revision:current.revision}:{}};
}
export function topologySpaceBody(data:InstitutionSetup,current:CampusSpace,input:{campus:string;parent:string;name:string;code:string;kind:string;capacity:string;accessible:boolean;bookable:boolean;status:string}){
 const campus=data.campuses.find(c=>c.id===input.campus&&(c.status==='active'||c.id===current.campus_id)),places=data.spaces.filter(s=>s.campus_id===input.campus);
 if(!data.spaces.some(s=>s.id===current.id&&s.revision===current.revision)||!campus||!text(input.name,2,160)||!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(input.code.trim().toUpperCase())||!canonicalSpaceKinds.includes(input.kind as never)||!['active','inactive'].includes(input.status)||input.capacity&&(!/^\d+$/.test(input.capacity)||!Number.isSafeInteger(Number(input.capacity))||Number(input.capacity)<1||Number(input.capacity)>100000)||input.parent&&!places.some(s=>s.id===input.parent&&(s.status==='active'||s.id===current.parent_space_id))||!validParent(places,current.id,input.parent,s=>s.parent_space_id))throw new Error('Review this current place, same-campus parent, code, capacity and status.');
 return{campus_id:campus.id,parent_space_id:input.parent||null,name:input.name.trim(),code:input.code.trim().toUpperCase(),kind:input.kind,capacity:input.capacity?Number(input.capacity):null,is_accessible:input.accessible,is_bookable:input.bookable,status:input.status,expected_revision:current.revision};
}
export function topologyPlacementBody(data:InstitutionSetup,kind:'class'|'staff',id:string,expected:number|null,input:{campus:string;space:string;date:string}){
 const record=kind==='class'?data.classes.find(r=>r.id===id):data.staff.find(r=>r.id===id),actual=record?(kind==='class'?(record as InstitutionSetup['classes'][number]).placement_revision:(record as InstitutionSetup['staff'][number]).assignment_revision):undefined;
 if(!record||actual!==expected||!data.campuses.some(c=>c.id===input.campus&&c.status==='active')||!diningCalendarDate(input.date)||record.effective_from&&input.date<=record.effective_from||kind==='class'&&input.space&&(data.campuses.some(c=>c.id===input.campus&&c.campus_type==='virtual')||!data.spaces.some(s=>s.id===input.space&&s.campus_id===input.campus&&s.status==='active'&&isCampusHomeRoomKind(s.kind))))throw new Error('Review the exact current placement, active campus, home room and effective date.');
 return{campus_id:input.campus,...kind==='class'?{home_space_id:input.space||null}:{},effective_from:input.date,expected_current_revision:expected};
}
export function topologySourceBody(data:InstitutionSetup,input:{kind:string;label:string;externalRef:string;capability:string;scope:string;campus:string;space:string;confirmed:boolean}){
 const scopeId=input.scope==='institution'?null:input.scope==='campus'?input.campus:input.space;
 if(!input.confirmed||!['device','integration'].includes(input.kind)||!text(input.label,2,200)||!text(input.externalRef,3,160)||!['observe:gate.movement','observe:attendance.capture'].includes(input.capability)||!['institution','campus','space'].includes(input.scope)||input.scope==='campus'&&!data.campuses.some(c=>c.id===scopeId&&c.status==='active')||input.scope==='space'&&!data.spaces.some(s=>s.id===scopeId&&s.campus_id===input.campus&&s.status==='active'))throw new Error('Explicitly approve the exact source identifier, observation capability and current area.');
 return{kind:input.kind,label:input.label.trim(),external_ref:input.externalRef.trim(),capabilities:[input.capability],scope_type:input.scope,scope_id:scopeId};
}
export function topologyHoldingCreateBody(data:InstitutionSetup,input:{campus:string;space:string;type:string;name:string;quantity:string;tag:string;state:string;notes:string}){
 const type=data.resource_types.find(t=>t.id===input.type&&t.is_active),campus=data.campuses.find(c=>c.id===input.campus&&c.status==='active'),quantity=type?.tracking_mode==='individual'?1:Number(input.quantity);
 if(!type||!campus||input.space&&!data.spaces.some(s=>s.id===input.space&&s.campus_id===campus.id&&s.status==='active')||!text(input.name,2,160)||!/^\d+$/.test(input.quantity)||!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000||input.tag.trim().length>80||type.tracking_mode==='individual'&&!input.tag.trim()||type.tracking_mode==='pooled'&&!!input.tag.trim()||!['available','unavailable','retired'].includes(input.state)||input.notes.trim().length>500)throw new Error('Review the active campus, type, location and exact individual tag or pooled quantity.');
 return{campus_id:campus.id,space_id:input.space||null,resource_type_id:type.id,name:input.name.trim(),quantity,asset_tag:input.tag.trim()||null,state:input.state,notes:input.notes.trim()};
}
export function isSourceReceiptAction(action: NativePendingAction) {
  return action.replayPolicy === 'same_request' &&
    (action.source?.kind === 'topology_source_registration' || action.source?.kind === 'topology_source_status');
}

export function observationSourceReceiptPath(action: NativePendingAction) {
  return `/api/v1/schools/${encodeURIComponent(action.scope.schoolId)}/institution-setup/observation-sources/receipts/${action.clientId}/`;
}

function sourceReceiptActionAllowed(action: NativePendingAction, scope: NativePendingScope, body: Record<string, unknown>, root: string) {
  const source = action.source!;
  const base = root + 'observation-sources/';
  if (!action.fencedSetupWrite || action.scope.schoolId !== scope.schoolId || body.command_id !== action.clientId ||
      action.refreshPath !== (action.phase === 'accepted' ? observationSourceReceiptPath(action) : root)) return false;
  if (source.kind === 'topology_source_status') {
    return action.method === 'PATCH' && uuid(source.sourceId) && revision(source.revision, 1) &&
      action.endpoint === base + source.sourceId + '/status/' && Object.keys(body).length === 3 &&
      body.expected_revision === source.revision && ['active', 'suspended', 'revoked'].includes(String(body.status));
  }
  const validText = (v: unknown, min: number, max: number) => typeof v === 'string' && v === v.trim() && text(v, min, max);
  return action.method === 'POST' && action.endpoint === base && source.sourceId === scope.schoolId && source.revision === 0 &&
    Object.keys(body).length === 7 && ['device', 'integration'].includes(String(body.kind)) &&
    validText(body.label, 2, 200) && validText(body.external_ref, 3, 160) &&
    Array.isArray(body.capabilities) && body.capabilities.length === 1 &&
    ['observe:gate.movement', 'observe:attendance.capture'].includes(body.capabilities[0]) &&
    (body.scope_type === 'institution' ? body.scope_id === null :
      ['campus', 'space'].includes(String(body.scope_type)) && uuid(body.scope_id));
}

export function confirmSourceReceipt(value: unknown, action: NativePendingAction) {
  campusTopologyResultPath(value, action);
  return observationSourceReceiptPath(action);
}

/** Older keyless setup operations remain inspect-only. */
export function campusTopologyActionAllowed(action:NativePendingAction,scope:NativePendingScope){
 const root=`/api/v1/schools/${encodeURIComponent(scope.schoolId)}/institution-setup/`,source=action.source;if(action.domain!=='resources'||!action.endpoint.startsWith(root)||action.payload.kind!=='json'||!source)return false;
 const b=JSON.parse(action.payload.body) as Record<string,unknown>;
 if(isSourceReceiptAction(action))return sourceReceiptActionAllowed(action,scope,b,root);
 if(action.replayPolicy!=='inspect_only'||action.refreshPath!==root)return false;
 if(['command_id','idempotency_key','client_id'].some(k=>k in b))return false;
 const tail=action.endpoint.slice(root.length),match=/^(campuses|spaces|assets|classes|staff|observation-sources)\/(?:(?<id>[^/]+)\/(?:(?<sub>location|campus|status)\/)?)?$/.exec(tail),id=match?.groups?.id,sub=match?.groups?.sub;
 if(!match||id&&!uuid(id))return false;
 if(!id)return action.method==='POST'&&source.sourceId===scope.schoolId&&source.revision===0&&!('expected_revision'in b)&&['assets','observation-sources'].includes(match[1]!)&&source.kind===(match[1]==='assets'?'topology_holding_creation':'topology_source_registration');
 if(source.sourceId!==id)return false;
 if(match[1]==='classes'||match[1]==='staff')return action.method===(match[1]==='classes'?'PATCH':'POST')&&sub===(match[1]==='classes'?'location':'campus')&&source.kind===`topology_${match[1]==='classes'?'class':'staff'}_placement`&&(b.expected_current_revision===null?source.revision===0:revision(b.expected_current_revision,1)&&b.expected_current_revision===source.revision)&&typeof b.effective_from==='string'&&diningCalendarDate(b.effective_from)&&uuid(b.campus_id);
 return action.method==='PATCH'&&revision(source.revision,1)&&b.expected_revision===source.revision&&(match[1]==='campuses'&&!sub&&source.kind==='topology_campus'||match[1]==='spaces'&&!sub&&source.kind==='topology_space'&&validHostelEligibility(b)||match[1]==='observation-sources'&&sub==='status'&&source.kind==='topology_source_status'&&['active','suspended','revoked'].includes(String(b.status)));
}
export function campusTopologyResultPath(value:unknown,action:NativePendingAction){
 const result=value as Record<string,unknown>|null,kind=action.source?.kind;if(!result||!uuid(result.id)||result.school_id!==action.scope.schoolId||action.payload.kind!=='json')throw new Error('The exact owning campus setup result is unavailable.');
 if(isSourceReceiptAction(action)&&result.command_id!==action.clientId)throw new Error('The response belongs to a different source command.');
 const b=JSON.parse(action.payload.body) as Record<string,unknown>,source=action.source!,placement=kind==='topology_class_placement'||kind==='topology_staff_placement';
 if ((kind === 'topology_campus' || kind === 'campus_creation') && 'format_locale' in b && result.format_locale !== b.format_locale)
   throw new Error('The campus response did not confirm the selected regional format.');
 if ((kind === 'topology_campus' || kind === 'campus_creation') && 'default_calendar_id' in b && result.default_calendar_id !== b.default_calendar_id)
   throw new Error('The campus response did not confirm the selected academic calendar.');
 if ((kind === 'topology_campus' || kind === 'campus_creation') && 'calendar_default_change' in b && !sameCalendarDefaultChange(result.calendar_default_change,b.calendar_default_change))
   throw new Error('The campus response did not confirm the scheduled academic calendar change.');
 if ((kind === 'topology_campus' || kind === 'campus_creation') && b.terminology !== undefined &&
   (!validTerminologyOverrides(result.terminology) || !validTerminologyOverrides(b.terminology) ||
    JSON.stringify(terminologyOverrides(result.terminology)) !== JSON.stringify(terminologyOverrides(b.terminology))))
   throw new Error('The campus response did not confirm the academic terms.');
 if(kind==='topology_source_registration'){
   const capabilities=Array.isArray(result.capabilities)?result.capabilities:[];
   const requested=Array.isArray(b.capabilities)?b.capabilities:[];
   if(result.kind!==b.kind||result.status!=='active'||result.scope_domain_id!==b.scope_id||
      isSourceReceiptAction(action)&&result.revision!==1||
      capabilities.length!==requested.length||!requested.every(value=>capabilities.includes(value)))
     throw new Error('The response did not confirm the approved source and scope.');
 }

 if(placement){if(result[kind==='topology_class_placement'?'class_section_id':'staff_profile_id']!==source.sourceId||result.campus_id!==b.campus_id||String(result.effective_from).slice(0,10)!==b.effective_from||kind==='topology_class_placement'&&result.home_space_id!==b.home_space_id)throw new Error('The exact effective placement was not confirmed.');}
 else{if(!confirmsEquipmentDetails(result,b)||!confirmsRoomExamSetup(result,b)||!confirmsHostelEligibility(result,b)||!revision(result.revision,1)||action.method==='PATCH'&&(result.id!==source.sourceId||result.revision!==source.revision+1)||['code','name','campus_id','parent_space_id','resource_type_id','external_ref','label','status'].some(k=>k in b&&result[k]!==b[k]))throw new Error('The response did not confirm this exact campus record and revision.');}
 return action.refreshPath;
}


export function campusReadiness(data: InstitutionSetup) {
  const summaries = new Map(data.campuses.filter(campus => campus.status === 'active').map(campus => [
    campus.id, { campus, spaces: 0, classes: 0, staff: 0 },
  ]));
  const unplacedClasses: InstitutionSetup['classes'] = [];
  const unplacedStaff: InstitutionSetup['staff'] = [];
  for (const space of data.spaces) {
    const summary = summaries.get(space.campus_id);
    if (summary && space.status === 'active') summary.spaces++;
  }
  for (const item of data.classes) {
    const summary = item.campus_id && summaries.get(item.campus_id);
    if (summary) summary.classes++;
    else unplacedClasses.push(item);
  }
  for (const person of data.staff) {
    if (person.status === 'inactive') continue;
    const summary = person.campus_id && summaries.get(person.campus_id);
    if (summary) summary.staff++;
    else unplacedStaff.push(person);
  }
  return { campuses: [...summaries.values()], unplacedClasses, unplacedStaff };
}
