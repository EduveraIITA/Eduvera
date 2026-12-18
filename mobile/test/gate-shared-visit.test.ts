import assert from 'node:assert/strict';
import test from 'node:test';
import { gateVisitClockParts, gateSharedVisitTime, gateSharingExpiryTime, readGateSharedChanges } from '../src/features/GateSharedVisitPolicy';
const change={revision:4,recorded_at:'2026-10-29T09:00:00Z',title:'Campus visit',starts_at:'2026-10-30T09:00:00Z',ends_at:'2026-10-30T10:00:00Z',state:'confirmed',party_size:3,place_label:'Reception',contact_label:'Campus host'};
test('shared changes preserve full current safe projection and discard all manager/private fields',()=>{
  const result=readGateSharedChanges({changes:[{...change,action:'changed',actor:{id:'private',label:'Internal employee'},guest_name:'Private old guest',person_id:'private',last_movement:{observed_count:3},metadata:{pre_share:'private'}}],changes_has_more:false});
  assert.deepEqual(result,{changes:[change],hasMore:false});assert.equal(JSON.stringify(result).includes('private'),false);
});
test('history is bounded to actual latest25 descending revisions; incomplete or manager history does not become shared history',()=>{
  const changes=Array.from({length:25},(_,i)=>({...change,revision:30-i}));assert.equal(readGateSharedChanges({changes,changes_has_more:true}).changes.length,25);
  for(const data of [{history:changes,history_has_more:true},{changes:[...changes,{...change,revision:1}],changes_has_more:true},{changes:[change,change],changes_has_more:false},{changes:[{...change,revision:2},{...change,revision:3}],changes_has_more:false},{changes:[{...change,ends_at:change.starts_at}],changes_has_more:false},{changes:[{...change,state:'movement_recorded'}],changes_has_more:false}])assert.throws(()=>readGateSharedChanges(data));
  assert.deepEqual(readGateSharedChanges({changes:[],changes_has_more:false}),{changes:[],hasMore:false});
});
test('shared history uses the owning campus timezone rather than the phone timezone',()=>{
  const india=gateSharedVisitTime('2026-10-29T09:00:00Z','Asia/Kolkata'),utc=gateSharedVisitTime('2026-10-29T09:00:00Z','UTC');assert.notEqual(india,utc);assert.equal(gateSharedVisitTime('2026-10-29T09:00:00Z','Invalid/Zone'),'2026-10-29T09:00:00.000Z');
});
test('sharing expiry uses the campus zone independent of the device and distinguishes repeated times',()=>{
 const original=process.env.TZ;
 try {
  process.env.TZ='America/Los_Angeles';
  const india=gateSharingExpiryTime('2026-10-29T09:00:10Z','Asia/Kolkata');
  const utc=gateSharingExpiryTime('2026-10-29T09:00:10Z','UTC');
  assert.match(india,/2:30:10/);assert.match(india,/GMT\+5:30/);assert.match(utc,/9:00:10/);assert.match(utc,/GMT/);
  assert.doesNotMatch(gateSharingExpiryTime('2026-10-29T09:00:10.000Z','UTC'),/\.000/);
  assert.match(gateSharingExpiryTime('2026-10-29T09:00:10.141Z','UTC'),/\.141/);
  const early=gateSharingExpiryTime('2026-11-01T05:30:00Z','America/New_York'),late=gateSharingExpiryTime('2026-11-01T06:30:00Z','America/New_York');
  assert.match(early,/1:30:00/);assert.match(early,/GMT-4/);assert.match(late,/1:30:00/);assert.match(late,/GMT-5/);
  assert.equal(gateSharingExpiryTime('2026-10-29T09:00:00Z',undefined),'Campus time unavailable');
  assert.equal(gateSharingExpiryTime('2026-10-29T09:00:00Z','Invalid/Zone'),'Campus time unavailable');
  assert.equal(gateSharingExpiryTime('not an instant','UTC'),'Time unavailable');
 } finally {if(original===undefined)delete process.env.TZ;else process.env.TZ=original;}
});

test('approved regional formats change visit clocks and dates without shifting the retained site instant',()=>{
 const instant='2026-12-17T23:15:00Z', zone='Australia/Perth';
 assert.deepEqual(gateVisitClockParts(instant,zone,'en-US'),{date:'Dec 18, 2026',time:'7:15 AM',zone});
 const british=gateVisitClockParts(instant,zone,'en-GB');
 assert.equal(british?.date,'18 Dec 2026');assert.match(british?.time ?? '',/^0?7:15$/);assert.equal(british?.zone,zone);
 assert.notEqual(gateSharedVisitTime(instant,zone,'en-US'),gateSharedVisitTime(instant,zone,'en-GB'));
 assert.match(gateSharingExpiryTime(instant,zone,'en-US'),/Dec 18, 2026/);
 assert.equal(gateVisitClockParts(instant,'Invalid/Zone','en-US'),null);
});
