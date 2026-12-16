import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstitutionSetup } from '../../packages/contracts/src/institution';
import { institutionCountryCodes, institutionCountryName, institutionCountryTimeZones, isInstitutionTimeZone } from '../../packages/contracts/src/institution-geography';
import { campusPlaceAncestors, campusPlaceLabel } from '../src/lib/campus-place-label';
import { campusReadiness, campusTopologyResultPath, confirmSourceReceipt, topologyCampusBody, topologyHoldingCreateBody, topologyPlacementBody, topologySourceBody, topologySpaceBody } from '../src/lib/campus-topology';
import { NativePendingActionJournal, validateNativePendingAction, type NativePendingAction } from '../src/lib/native-pending-action';
const school='11111111-1111-4111-8111-111111111111',campus='22222222-2222-4222-8222-222222222222',space='33333333-3333-4333-8333-333333333333',child='44444444-4444-4444-8444-444444444444',other='55555555-5555-4555-8555-555555555555',person='66666666-6666-4666-8666-666666666666',key='77777777-7777-4777-8777-777777777777';
const data={school:{id:school,timezone:'Asia/Kolkata'},campuses:[{id:campus,school_id:school,name:'Campus',code:'MAIN',revision:2,status:'active',parent_campus_id:null},{id:other,school_id:school,name:'Branch',code:'BRANCH',revision:1,status:'active',parent_campus_id:campus}],spaces:[{id:space,school_id:school,campus_id:campus,parent_space_id:null,name:'Building',code:'BUILD',kind:'building',revision:3,status:'active'},{id:child,school_id:school,campus_id:campus,parent_space_id:space,name:'Classroom',code:'A1',kind:'classroom',revision:1,status:'active'}],resource_types:[{id:other,school_id:school,is_active:true,tracking_mode:'pooled'}],classes:[{id:other,class_revision:2,placement_id:person,placement_revision:1,effective_from:'2026-10-01'}],staff:[{id:person,assignment_revision:null,effective_from:null}],holdings:[],observation_sources:[]} as unknown as InstitutionSetup;
const root=`/api/v1/schools/${school}/institution-setup/`,scope={actorId:person,schoolId:school,mode:'simulation' as const,namespaceId:child,origin:'http://localhost:3000'};

test('revealing a saved place opens only its current same-campus ancestor path', () => {
  const building = { id: 'building', campus_id: 'north', name: 'East Wing', parent_space_id: null };
  const floor = { id: 'floor', campus_id: 'north', name: 'Floor 1', parent_space_id: building.id };
  const room = { id: 'room', campus_id: 'north', name: 'Room 101', code: 'E-101', parent_space_id: floor.id };
  const otherFloor = { ...floor, campus_id: 'south', name: 'Foreign floor' };
  assert.deepEqual(campusPlaceAncestors(room, [otherFloor, floor, building]), [building, floor]);
  assert.deepEqual(campusPlaceAncestors(room, [otherFloor, building]), []);
  assert.equal(campusPlaceLabel(room, [otherFloor, floor, building]), 'East Wing › Floor 1 › Room 101 (E-101)');
  assert.deepEqual(campusPlaceAncestors(room, [floor, { ...building, parent_space_id: room.id }, room]).map(place => place.id), ['building', 'floor']);
});
const action=(endpoint:string,body:Record<string,unknown>,kind:string,sourceId:string,revision:number,method:'POST'|'PATCH'='PATCH'):NativePendingAction=>({version:1,domain:'resources',scope,clientId:key,ownerHref:'/more/setup/institution/campus',endpoint:root+endpoint,refreshPath:root,method,payload:{kind:'json',body:JSON.stringify(body)},source:{kind,sourceId,revision},phase:'unknown',replayPolicy:'inspect_only',createdAt:'2026-10-29T10:00:00Z'});
test('campus and place changes retain actual hierarchy, valid timezone and same-campus parent without cycles',()=>{
 const input={name:'Main campus',code:'main',type:'main',status:'active',primary:true,parent:'',address:'',city:'',state:'',postal:'',timezone:'Asia/Kolkata'};assert.equal(topologyCampusBody(data,data.campuses[0]!,input).expected_revision,2);assert.throws(()=>topologyCampusBody(data,data.campuses[0]!,{...input,parent:other}));assert.throws(()=>topologyCampusBody(data,undefined,{...input,timezone:'Mars/Campus'}));
 const place={campus,parent:'',name:'Building',code:'BUILD',kind:'building',capacity:'',accessible:false,bookable:false,status:'active'};assert.equal(topologySpaceBody(data,data.spaces[0]!,place).capacity,null);assert.throws(()=>topologySpaceBody(data,data.spaces[0]!,{...place,parent:child}));assert.throws(()=>topologySpaceBody(data,data.spaces[0]!,{...place,campus:other,parent:child}));assert.throws(()=>topologySpaceBody(data,data.spaces[0]!,{...place,capacity:'0'}));
});
test('effective placements preserve original source revision and do not invent home rooms or staff authority',()=>{
 const input={campus,space:child,date:'2026-10-29'},body=topologyPlacementBody(data,'class',other,1,input);assert.equal(body.expected_current_revision,1);assert.equal(body.home_space_id,child);assert.throws(()=>topologyPlacementBody(data,'class',other,null,input));assert.throws(()=>topologyPlacementBody(data,'class',other,1,{...input,space}));assert.throws(()=>topologyPlacementBody(data,'class',other,1,{...input,date:'2026-10-01'}));
 const staff=topologyPlacementBody(data,'staff',person,null,input);assert.equal(staff.expected_current_revision,null);assert.equal('home_space_id'in staff,false);assert.equal('role'in staff,false);
});
test('campuses save a scoped country and named time zone without changing the institution default', () => {
  const input = { name: 'London campus', code: 'london', type: 'branch', status: 'active', primary: false,
    parent: campus, address: '', city: 'London', state: 'England', postal: '', timezone: 'Europe/London' };
  assert.equal(topologyCampusBody(data, undefined, { ...input, country: 'gb' }).country_code, 'GB');
  assert.equal(topologyCampusBody(data, data.campuses[1]!, { ...input, country: '' }).country_code, null);
  assert.equal('country_code' in topologyCampusBody(data, data.campuses[1]!, input), false);
  assert.equal(data.school.timezone, 'Asia/Kolkata');
  assert.throws(() => topologyCampusBody(data, undefined, { ...input, timezone: '+05:30' }), /time zone/);
  assert.equal(isInstitutionTimeZone('Asia/Calcutta'), true);
  assert.ok(institutionCountryCodes.length > 240);
  assert.equal(institutionCountryName('JP'), 'Japan');
  assert.deepEqual(institutionCountryTimeZones('IN'), ['Asia/Kolkata']);
  assert.ok(institutionCountryTimeZones('AU').includes('Australia/Perth'));
});
test('campus format is revisioned, preserves old requests, and requires an exact save response', () => {
  const campusRow = { ...data.campuses[0]!, format_locale: 'en-GB' };
  const supported = { ...data, supports_campus_format_locale: true as const };
  const input = {name:'Main campus',code:'main',type:'main',status:'active',primary:true,parent:'',address:'',city:'',state:'',postal:'',timezone:'Asia/Kolkata'};
  const body = topologyCampusBody(supported, campusRow, { ...input, formatLocale: 'EN-us' });
  assert.equal(body.format_locale, 'en-US');
  assert.equal(body.expected_revision, 2);
  assert.equal(topologyCampusBody(supported, campusRow, { ...input, formatLocale: '' }).format_locale, null);
  assert.equal('format_locale' in topologyCampusBody(supported, campusRow, input), false);
  assert.equal('format_locale' in topologyCampusBody(data, campusRow, { ...input, formatLocale: 'en-US' }), false);
  assert.throws(() => topologyCampusBody(supported, campusRow, { ...input, formatLocale: 'invalid_locale' }), /valid regional format/);
  const request = action(`campuses/${campus}/`, body, 'topology_campus', campus, 2);
  const result = { ...body, id: campus, school_id: school, revision: 3 };
  assert.equal(campusTopologyResultPath(result, request), root);
  assert.throws(() => campusTopologyResultPath({ ...result, format_locale: 'en-GB' }, request), /regional format/);
});
test('scheduled calendar saves bind the calendar and date and tolerate an older server', () => {
  const input = {name:'Main campus',code:'main',type:'main',status:'active',primary:true,parent:'',address:'',city:'',state:'',postal:'',timezone:'Asia/Kolkata'};
  const supported = {...data, named_calendars:[{id:other,name:'Alternate'}],supports_scheduled_calendar_defaults:true as const};
  const campusRow = supported.campuses[0]!;
  const change = {effective_on:'2028-02-29',calendar_id:other};
  const body = topologyCampusBody(supported,campusRow,{...input,calendarChange:change});
  assert.deepEqual(body.calendar_default_change,change);
  assert.equal(topologyCampusBody(supported,campusRow,{...input,calendarChange:null}).calendar_default_change,null);
  assert.equal('calendar_default_change' in topologyCampusBody(data,campusRow,{...input,calendarChange:change}),false);
  assert.throws(()=>topologyCampusBody(supported,campusRow,{...input,calendarChange:{...change,effective_on:'2027-02-29'}}),/effective date/);
  const request = action(`campuses/${campus}/`,body,'topology_campus',campus,2);
  const result = {...body,id:campus,school_id:school,revision:3};
  assert.equal(campusTopologyResultPath(result,request),root);
  assert.throws(()=>campusTopologyResultPath({...result,calendar_default_change:null},request),/scheduled academic calendar/);
});
test('observation approval binds an exact capability and active area, equipment distinguishes pools from individual identities',()=>{
 const input={kind:'device',label:'Gate reader',externalRef:'reader-001',capability:'observe:gate.movement',scope:'space',campus,space:child,confirmed:true};assert.deepEqual(topologySourceBody(data,input).capabilities,['observe:gate.movement']);assert.throws(()=>topologySourceBody(data,{...input,confirmed:false}));assert.throws(()=>topologySourceBody(data,{...input,campus:other}));assert.throws(()=>topologySourceBody(data,{...input,capability:'decide:attendance'}));assert.equal(topologySourceBody(data,{...input,scope:'institution'}).scope_id,null);
 const item={campus,space:child,type:other,name:'Desks',quantity:'24',tag:'',state:'available',notes:''};assert.equal(topologyHoldingCreateBody(data,item).quantity,24);assert.throws(()=>topologyHoldingCreateBody(data,{...item,tag:'TAG'}));const individual={...data,resource_types:[{...data.resource_types[0]!,tracking_mode:'individual' as const}]};assert.throws(()=>topologyHoldingCreateBody(individual,item));assert.equal(topologyHoldingCreateBody(individual,{...item,tag:'PC-1',quantity:'1'}).quantity,1);
});
test('topology journal permits only exact school owners and source revisions; status cannot masquerade as a keyed command',()=>{
 const record=action(`observation-sources/${other}/status/`,{status:'suspended',expected_revision:3},'topology_source_status',other,3);assert.equal(validateNativePendingAction(record,scope,'resources'),true);for(const change of [{source:{...record.source!,sourceId:person}},{endpoint:record.endpoint.replace(school,person)},{refreshPath:root+'?school=other'},{replayPolicy:'same_request' as const},{payload:{kind:'json' as const,body:JSON.stringify({status:'suspended',expected_revision:2})}}])assert.equal(validateNativePendingAction({...record,...change},scope,'resources'),false);
 const placement=action(`classes/${other}/location/`,{campus_id:campus,home_space_id:child,effective_from:'2026-10-29',expected_current_revision:null},'topology_class_placement',other,0);assert.equal(validateNativePendingAction(placement,scope,'resources'),true);assert.equal(validateNativePendingAction({...placement,source:{...placement.source!,revision:1}},scope,'resources'),false);
 const registration=action('observation-sources/',{kind:'device',label:'Gate',external_ref:'reader',capabilities:['observe:gate.movement'],scope_type:'campus',scope_id:campus},'topology_source_registration',school,0,'POST');assert.equal(validateNativePendingAction(registration,scope,'resources'),true);assert.equal(validateNativePendingAction({...registration,endpoint:root+'spaces/'},scope,'resources'),false);
});
test('accepted topology result checks exact subject/effective date; lost keyless response only inspects and remains uncertain',async()=>{
 const record=action(`staff/${person}/campus/`,{campus_id:campus,effective_from:'2026-10-29',expected_current_revision:null},'topology_staff_placement',person,0,'POST'),result={id:other,school_id:school,staff_profile_id:person,campus_id:campus,effective_from:'2026-10-29',revision:1};assert.equal(campusTopologyResultPath(result,record),root);assert.throws(()=>campusTopologyResultPath({...result,staff_profile_id:child},record));assert.throws(()=>campusTopologyResultPath({...result,effective_from:'2026-10-30'},record));
 let raw:string|null=JSON.stringify(record),sends=0,reads=0;const journal=new NativePendingActionJournal({scope,domain:'resources',storage:{read:async()=>raw,write:async v=>{raw=v;},clear:async()=>{raw=null;}},randomId:()=>key,send:async()=>{sends++;return result;},read:async()=>{reads++;return data;}});await journal.hydrate();await journal.recover({ownerHref:record.ownerHref,assertActive(){},accepted(){throw new Error('Matching current state must not be accepted.');}});assert.equal(sends,0);assert.equal(reads,1);assert.notEqual(raw,null);assert.equal(journal.snapshot().action?.phase,'unknown');
});

test('server-confirmed discard releases the active slot and committed saves recover through reads only', async () => {
 for (const disposition of ['discarded', 'committed'] as const) {
  const retained = { ...action('campuses/', { name: 'Draft campus' }, 'campus_creation', school, 0, 'POST'), fencedSetupWrite: true as const };
  let raw: string | null = JSON.stringify(retained), sends = 0, reads = 0;
  const journal = new NativePendingActionJournal({ scope, domain: 'resources', storage: {
    read: async () => raw, write: async value => { raw = value; }, clear: async () => { raw = null; },
  }, randomId: () => key, send: async () => { sends++; }, read: async () => { reads++; return data; } });
  const context = { ownerHref: retained.ownerHref, assertActive() {} };
  await journal.hydrate();
  const cancelled = await journal.discardSetup(context, async value => {
    assert.equal(value.clientId, key);
    return disposition;
  });
  assert.equal(cancelled, disposition === 'discarded');
  if (disposition === 'committed') {
    assert.equal(JSON.parse(raw!).phase, 'accepted');
    assert.equal(await journal.recover(context), true);
  }
  assert.equal(sends, 0);
  assert.equal(reads, disposition === 'committed' ? 1 : 0);
  assert.equal(raw, null);
 }
});

test('an older save can release its lock after a successful fresh read and exact archival', async () => {
 const retained = action('campuses/', { name: 'Legacy campus' }, 'campus_creation', school, 0, 'POST');
 let raw: string | null = JSON.stringify(retained), archived: NativePendingAction | undefined, unavailable = true, sends = 0;
 const journal = new NativePendingActionJournal({ scope, domain: 'resources', storage: {
   read: async () => raw, write: async value => { raw = value; }, clear: async () => { raw = null; },
 }, randomId: () => key, send: async () => { sends++; }, read: async () => {
   if (unavailable) throw new Error('Workspace read unavailable');
   return data;
 }, archive: async value => { archived = value; } });
 await journal.hydrate();
 const context = { assertActive() {} };
 assert.equal(await journal.releaseLegacySetup(context), false);
 assert.equal(raw, JSON.stringify(retained));
 unavailable = false;
 assert.equal(await journal.releaseLegacySetup(context), true);
 assert.equal(raw, null);
 assert.deepEqual(archived, retained);
 assert.equal(sends, 0);
});

test('source registration verifies the institution, approved capability, and exact scope', () => {
  const command=action('observation-sources/',{kind:'device',label:'North Gate',external_ref:'north-reader',
    capabilities:['observe:gate.movement'],scope_type:'campus',scope_id:campus},'topology_source_registration',school,0,'POST');
  const receipt={id:other,school_id:school,kind:'device',label:'North Gate',external_ref:'north-reader',
    capabilities:['observe:gate.movement'],scope_domain_id:campus,status:'active',revision:1};
  assert.equal(campusTopologyResultPath(receipt,command),root);
  assert.throws(()=>campusTopologyResultPath({...receipt,scope_domain_id:null},command));
  assert.throws(()=>campusTopologyResultPath({...receipt,capabilities:[]},command));
  assert.throws(()=>campusTopologyResultPath({...receipt,school_id:person},command));
});


test('class home rooms accept seminar halls and auditoriums but exclude dining and generic places', () => {
  const place = data.spaces[1]!;
  const input = { campus, space: child, date: '2026-10-29' };
  for (const kind of ['seminar_hall', 'auditorium'] as const) {
    const current = { ...data, spaces: [{ ...place, kind }] };
    assert.equal(topologyPlacementBody(current, 'class', other, 1, input).home_space_id, child);
  }
  for (const kind of ['dining_hall', 'other'] as const) {
    const current = { ...data, spaces: [{ ...place, kind }] };
    assert.throws(() => topologyPlacementBody(current, 'class', other, 1, input));
  }
});

test('branch readiness preserves a zero-count branch and separates absent placements', () => {
  const result = campusReadiness({ ...data, classes: [{ ...data.classes[0]!, campus_id: campus }] });
  assert.deepEqual(result.campuses.map(row => [row.campus.id, row.spaces, row.classes, row.staff]), [[campus, 2, 1, 0], [other, 0, 0, 0]]);
  assert.deepEqual(result.unplacedStaff, data.staff);
});


test('committed source discard recovers the original receipt without a second mutation after restart', async () => {
  const record = { ...action('observation-sources/', { command_id: key, kind: 'device', label: 'North Gate', external_ref: 'north-reader',
    capabilities: ['observe:gate.movement'], scope_type: 'campus', scope_id: campus }, 'topology_source_registration', school, 0, 'POST'),
    replayPolicy: 'same_request' as const, fencedSetupWrite: true as const };
  const receipt = { id: other, school_id: school, command_id: key, kind: 'device', label: 'North Gate', external_ref: 'north-reader',
    capabilities: ['observe:gate.movement'], scope_domain_id: campus, status: 'active', revision: 1 };
  assert.equal(validateNativePendingAction(record, scope, 'resources'), true);
  assert.throws(() => confirmSourceReceipt({ ...receipt, command_id: child }, record));
  const receiptPath = confirmSourceReceipt(receipt, record);
  assert.equal(receiptPath, root + 'observation-sources/receipts/' + key + '/');

  let raw: string | null = JSON.stringify(record), sends = 0, reads = 0;
  const createJournal = () => new NativePendingActionJournal({
    scope, domain: 'resources', randomId: () => key,
    storage: { read: async () => raw, write: async value => { raw = value; }, clear: async () => { raw = null; } },
    send: async () => { sends++; return receipt; },
    read: async active => { reads++; assert.equal(active.refreshPath, receiptPath); return receipt; },
  });
  const context = { ownerHref: record.ownerHref, assertActive() {}, accepted(value: unknown, _assert: () => void, active: NativePendingAction) {
    confirmSourceReceipt(value, active);
  } };
  const original = createJournal();
  await original.hydrate();
  assert.equal(await original.discardSetup(context, async () => 'committed'), false);
  const recovered = createJournal();
  await recovered.hydrate();
  assert.equal(await recovered.recover(context), true);
  assert.equal(raw, null);
  assert.equal(sends, 0);
  assert.equal(reads, 1);
});
