import test from 'node:test';
import assert from 'node:assert/strict';
import {campusSelectionReturn,nativeAuthDestination} from '../src/auth/auth-entry';
import {canRetainSessionPresentation} from '../src/auth/session-presentation';
import type {SessionState} from '../src/auth/session-types';
const session:SessionState={status:'authenticated',user:{id:'actor',username:'actor',email:'',first_name:'',last_name:'',display_name:'',email_verified:true,active_school_id:'campus'},memberships:[{id:'member',school_id:'campus',school_name:'Campus',role:'admin'}],environment:{mode:'live',institution_id:'campus'},error:null,setupRequired:false};
test('entry uses actual company and onboarding authority, never a role label',()=>{
 assert.equal(nativeAuthDestination(session),'/today');
 assert.equal(nativeAuthDestination({...session,companyOperator:true}),'/company');
 assert.equal(nativeAuthDestination({...session,onboarding:{status:'purpose_required'}}),'/onboarding/start');
 assert.equal(nativeAuthDestination({...session,onboarding:{status:'purpose_required'}},'/areas/timetable'),'/onboarding/start');
 assert.equal(nativeAuthDestination({...session,user:{...session.user!,email_verified:false}},'/areas/attendance'),'/areas/attendance');
 assert.equal(nativeAuthDestination({...session,memberships:[]}),'/onboarding/start');
});
test('ready administrators start on Today even with saved whole-campus guidance',()=>{
 const ready:SessionState={...session,onboarding:{status:'ready',guidance:'whole_campus',guidance_resume:{kind:'whole_campus',path:'/more/setup/whole-campus',requires_recheck:true,actor_user_id:'actor',school_id:'campus'}}};
 assert.equal(nativeAuthDestination(ready),'/today');
 assert.equal(nativeAuthDestination(ready,'/more/setup/whole-campus'),'/more/setup/whole-campus');
 assert.equal(nativeAuthDestination({...ready,onboarding:{...ready.onboarding!,status:'purpose_required'}}),'/onboarding/start');
});
test('entry keeps a valid in-app continuation and rejects external or auth-loop next values',()=>{
 assert.equal(nativeAuthDestination(session,'/join?campus=one'),'/join?campus=one');
 for(const next of ['//evil.test/areas','https://evil.test','/login?next=/login','/signup','/areas/%2fprivate','/more/account#secret']) assert.equal(nativeAuthDestination(session,next),'/today');
});
test('company privilege revocation clears protected presentation on recheck',()=>{
 assert.equal(canRetainSessionPresentation({...session,companyOperator:true},{...session,companyOperator:false}),false);
});

test('unselected multi-campus entry opens the existing chooser and keeps only a scoped return',()=>{
 const next='/work/in-out/approvals?visitor=one&school=second';
 const unselected:SessionState={...session,user:{...session.user!,active_school_id:null},environment:{mode:'live'},
   memberships:[...session.memberships,{id:'another',school_id:'second',school_name:'Second',role:'staff'}]};
 assert.equal(nativeAuthDestination(unselected),'/more/account/campuses?choose=1');
 const entry=new URL(nativeAuthDestination(unselected,next),'https://thatcampus.invalid');
 assert.equal(entry.pathname,'/more/account/campuses');
 assert.equal(entry.searchParams.get('from'),next);
 assert.equal(campusSelectionReturn(entry.searchParams.get('from'),'second'),next);
 assert.equal(campusSelectionReturn(entry.searchParams.get('from'),'campus'),'/today');
 assert.equal(campusSelectionReturn('/more/account/campuses?choose=1','campus'),'/today');
 assert.equal(campusSelectionReturn('https://example.com/work','campus'),'/today');
});
