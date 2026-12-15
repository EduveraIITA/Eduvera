import assert from 'node:assert/strict';
import test from 'node:test';
import type { InstitutionSetup } from '../../packages/contracts/src/institution';
import { canonicalSpaceActionAllowed, canonicalSpaceCurrent, canonicalSpaceResult } from '../src/lib/canonical-space';
import { validateNativePendingAction, type NativePendingAction } from '../src/lib/native-pending-action';
const school='11111111-1111-4111-8111-111111111111',actor='22222222-2222-4222-8222-222222222222',campus='33333333-3333-4333-8333-333333333333',id='44444444-4444-4444-8444-444444444444',key='55555555-5555-4555-8555-555555555555';
const scope={actorId:actor,schoolId:school,mode:'simulation' as const,namespaceId:id,origin:'http://localhost:3000'},root=`/api/v1/schools/${school}/institution-setup/`;
const body={name:'Room 3',code:'PLACE_1234567890ABCDEF1234567890ABCDEF',kind:'residential_room',campus_id:campus,parent_space_id:null,capacity:null,is_accessible:false,is_bookable:false,status:'active',create_campus_if_missing:true,idempotency_key:key};
const action={version:1,domain:'resources',scope,clientId:key,ownerHref:'/areas/accommodation',endpoint:`${root}spaces/`,refreshPath:root,method:'POST',payload:{kind:'json',body:JSON.stringify(body)},source:{kind:'canonical_space_creation',sourceId:school,revision:0},phase:'accepted',replayPolicy:'same_request',createdAt:'2026-10-29T10:00:00Z'} as NativePendingAction;
const row={...body,id,school_id:school,revision:1};
test('canonical in-context creation retains exact supported native owner request in selected world',()=>{assert.equal(canonicalSpaceActionAllowed(action,scope),true);assert.equal(validateNativePendingAction(action,scope,'resources'),true);for(const bad of [{...action,endpoint:`${root}assets/`},{...action,refreshPath:root+'?invented=1'},{...action,replayPolicy:'inspect_only' as const},{...action,payload:{kind:'json' as const,body:JSON.stringify({...body,capacity:-2})}},{...action,payload:{kind:'json' as const,body:JSON.stringify({...body,idempotency_key:id})}}])assert.equal(canonicalSpaceActionAllowed(bad,scope),false);assert.equal(validateNativePendingAction(action,{...scope,namespaceId:key},'resources'),false);});
test('accepted place response and refresh prove exact generated code, campus and parent without name guessing',()=>{assert.equal(canonicalSpaceResult(row,action).id,id);assert.throws(()=>canonicalSpaceResult({...row,school_id:actor},action));assert.throws(()=>canonicalSpaceResult({...row,campus_id:actor},action));const setup={school:{id:school},spaces:[row]} as unknown as InstitutionSetup;assert.equal(canonicalSpaceCurrent(setup,action).id,id);assert.throws(()=>canonicalSpaceCurrent({...setup,spaces:[{...row,code:'OTHER'}]} as unknown as InstitutionSetup,action));assert.throws(()=>canonicalSpaceCurrent({...setup,spaces:[row,row]} as unknown as InstitutionSetup,action));assert.throws(()=>canonicalSpaceCurrent({...setup,school:{id:actor}} as unknown as InstitutionSetup,action));});

test('hostel rules are bound to the owning place request and its exact result', () => {
 const rules = { minimum_age: 12, maximum_age: 17, gender_rule: '', house_rule: 'Maple' };
 const hostel = { ...body, kind: 'hostel', hostel_eligibility: rules };
 const retained = (request: unknown): NativePendingAction => ({ ...action, payload: { kind: 'json', body: JSON.stringify(request) } });
 assert.ok(canonicalSpaceActionAllowed(retained(hostel), scope));
 assert.equal(canonicalSpaceActionAllowed(retained({ ...hostel, kind: 'classroom' }), scope), false);
 assert.equal(canonicalSpaceActionAllowed(retained({ ...hostel, hostel_eligibility: { ...rules, minimum_age: 18 } }), scope), false);
 const receipt = { ...row, kind: 'hostel', attributes: { hostel_eligibility: rules } };
 assert.equal(canonicalSpaceResult(receipt, retained(hostel)).id, id);
 assert.throws(() => canonicalSpaceResult({ ...receipt, attributes: {} }, retained(hostel)));
});
