import assert from 'node:assert/strict';
import test from 'node:test';
import type {ResidentialOuting} from '../../packages/contracts/src/wire/features/departure/residential-outings';
import {residentialOutingPresentation} from '../src/lib/residential-outing-presentation';
const base: ResidentialOuting={id:'outing',student_id:'student',student_name:'Learner',stay_id:'stay',authority_id:'authority',timezone:'UTC',pickup_from:'2026-12-14T12:44:00Z',pickup_until:'2026-12-14T13:18:00Z',return_by:'2026-12-15T12:48:00Z',destination:'Home',reason:'Family visit',state:'returned',revision:1,decision_note:'Approved',departed_at:null,returned_at:'2026-12-14T13:04:00Z',overdue:false};
test('outing details label source fields and keep the current recorded status',()=>{
 const view=residentialOutingPresentation(base);
 for(const value of ['Pickup 14 Dec 2026','12:44','1:18','UTC','Return by 15 Dec 2026','Destination: Home','Reason: Family visit','Campus response: Approved','Returned 14 Dec 2026'])assert.ok(view.detail.includes(value),value);
 assert.equal((view.detail.split('\n')[0]!.match(/14 Dec 2026/g)??[]).length,1);assert.equal(view.status,'Returned');
 const empty=residentialOutingPresentation({...base,decision_note:null,returned_at:null,destination:'',reason:'',state:'submitted'});
 assert.equal(empty.status,'Waiting for review');for(const value of ['Destination:','Reason:','Campus response:','Returned '])assert.ok(!empty.detail.includes(value));
 assert.equal(residentialOutingPresentation({...base,state:'away',overdue:true}).status,'Return overdue');
});
test('guardian withdrawal note is not attributed to the campus',()=>{
 const withdrawn=residentialOutingPresentation({...base,state:'withdrawn',decision_note:'Withdrawn by requesting guardian',returned_at:null});
 assert.equal(withdrawn.status,'Withdrawn');assert.match(withdrawn.detail,/Withdrawal note: Withdrawn by requesting guardian/);assert.doesNotMatch(withdrawn.detail,/Campus response:/);
 for(const state of ['approved','declined','cancelled','away','returned'] as const){
  const reviewed=residentialOutingPresentation({...base,state,decision_note:'Reviewed by the campus'});
  assert.match(reviewed.detail,/Campus response: Reviewed by the campus/);
 }
});
test('pickup ranges keep both dates and daylight saving offsets when needed',()=>{
 const crossing=residentialOutingPresentation({...base,pickup_from:'2026-12-14T23:00:00Z',pickup_until:'2026-12-15T01:00:00Z'}).detail.split('\n')[0]!;
 assert.ok(crossing.includes('14 Dec 2026'));assert.ok(crossing.includes('15 Dec 2026'));
 const fallback=residentialOutingPresentation({...base,timezone:'America/New_York',pickup_from:'2026-11-01T05:30:00Z',pickup_until:'2026-11-01T06:30:00Z'}).detail.split('\n')[0]!;
 assert.match(fallback,/GMT-4/);assert.match(fallback,/GMT-5/);
});

test('outing receipt formats pickup and return consistently with the approved locale',()=>{
 const gb=residentialOutingPresentation(base,'en-GB').detail;
 assert.match(gb,/Pickup 14 Dec 2026.*12:44.*13:18/);
 assert.match(gb,/Returned 14 Dec 2026.*13:04/);
 const us=residentialOutingPresentation(base,'en-US').detail;
 assert.match(us,/Pickup Dec 14, 2026.*1:18\s?PM/);
 assert.match(us,/Returned Dec 14, 2026.*1:04\s?PM/);
});
