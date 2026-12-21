import assert from 'node:assert/strict';
import test from 'node:test';
import { campusReadDependsOn, campusReadInterval, campusReadPolicy, campusReadTransition, observeCampusServerClock } from '../src/lib/campus-read-policy';
import { campusEventMatchesQuery, campusEventTargets } from '../src/lib/campus-event-invalidation';

const school='fixture-school',scope='fixture-actor',now=Date.parse('2026-12-21T08:00:00Z');
const schoolPath=(path:string)=>`/api/v1/schools/${school}/${path}`;
const domainRoutes=[
  ['/api/v1/workspace','workspace'],['/api/v1/auth/pro-features/','account-preference'],['/api/v1/agent/status/','assistant'],['/api/v1/photo-attendance/classes/fixture/setup/','photo-attendance'],['/api/v1/notifications/?limit=1','notifications'],
  [schoolPath('institution-setup/campuses/'),'institution-setup'],[schoolPath('campus-policy-access'),'staff'],
  [schoolPath('staff/workspace/'),'staff'],[schoolPath('people/participants/'),'people'],[schoolPath('invitations/'),'invitations'],
  [schoolPath('organization/workspace/'),'organization'],[schoolPath('catalog/class_matrix'),'people'],[schoolPath('rollover/'),'calendar'],
  ['/api/v1/attendance-registers/','attendance'],['/api/v1/attendance-model/registers/','attendance-model'],
  ['/api/v1/day-plans/','day-plans'],['/api/v1/calendar/','calendar'],[schoolPath('campus-dates/'),'campus-dates'],
  [schoolPath('activities/occurrences/'),'activities'],['/api/v1/campus-events/','campus-events'],
  [schoolPath('assessments/'),'assessments'],[schoolPath('academic-reports/batches/'),'academic-reports'],
  ['/api/v1/learning/offerings/','learning/assignments'],['/api/v1/learning/sessions/','learning/sessions'],
  [schoolPath('teacher-feedback/'),'teacher-feedback'],['/api/v1/diary/','diary'],['/api/v1/homework/','homework'],
  [schoolPath('facilities/repairs/'),'facilities'],[schoolPath('facilities/accommodation/'),'facilities/accommodation'],
  [schoolPath('resources/'),'resources'],[schoolPath('dining/'),'dining'],['/api/v1/gate/visitor-approvals/','gate'],
  ['/api/v1/departure/collector/','departure'],[schoolPath('fees/arrangements/'),'fees'],
  [schoolPath('governance/workspace/'),'governance'],[schoolPath('restricted-care/workspace/'),'restricted-care'],
  ['/api/v1/notices/','notices'],['/api/v1/chat/conversations/','chat'],[schoolPath('campus-view/kpis/'),'resources'],
  [schoolPath('campus-scenes/'),'campus-scenes'],[schoolPath('principal-insights/'),'attendance'],
  [schoolPath('analytics/student/'),'assessments'],['/api/v1/operating-rules/fixture-school/','operating-rules'],
] as const;

test('every operational module has an event dependency and no healthy scheduled full poll',()=>{
  for(const [path,target] of domainRoutes){
    assert.ok(campusReadPolicy(path,school),path);
    assert.ok(campusReadDependsOn(path,school,new Set([target])),`${path} ${target}`);
    assert.equal(campusEventMatchesQuery(['campus',scope,path],scope,school,new Set([target])),true,path);
    const data=path==='/api/v1/workspace'?{generated_at:new Date(now).toISOString(),next_known_transition_at:new Date(now+120000).toISOString()}:{};
    const input={path,schoolId:school,healthy:true,live:true,status:'success' as const,data,receivedAt:now,fallback:60000,now};
    assert.equal(campusReadInterval(input),path==='/api/v1/workspace'?120000:false,path);
    assert.equal(campusReadInterval({...input,healthy:false}),60000,path);
    assert.equal(campusReadInterval({...input,live:false}),60000,path);
    assert.equal(campusReadInterval({...input,status:'error'}),false,path);
  }
});

test('transport never extends campus event coverage to another school or account controls',()=>{
  assert.equal(campusReadPolicy('/api/v1/schools/other/fees/',school),null);
  for(const path of ['/api/v1/company/workspace/','/api/v1/auth/mfa/','/api/v1/schools/fixture-school/simulation/runs/'])assert.equal(campusReadPolicy(path,school),null,path);
  assert.equal(campusEventMatchesQuery(['campus','other',schoolPath('facilities/')],scope,school,new Set(['facilities'])),false);
});

test('owner time boundaries remain scheduled and partial Workspace falls back',()=>{
  const path=schoolPath('events/');
  const policy=campusReadPolicy('/api/v1/campus-events/',school)!;
  observeCampusServerClock(new Date(now).toUTCString(),now+3600000);
  const localReceipt=now+3600000;
  const data={events:[{starts_at:new Date(now+10000).toISOString(),ends_at:new Date(now+20000).toISOString()}]};
  assert.equal(campusReadTransition(data,policy,localReceipt,localReceipt),10000);
  assert.equal(campusReadInterval({path:'/api/v1/campus-events/',schoolId:school,healthy:false,live:true,status:'success',data,receivedAt:localReceipt,fallback:60000,now:localReceipt}),10000);
  assert.equal(campusReadTransition(data,policy,localReceipt,localReceipt+11000),1000);
  assert.equal(campusReadTransition(data,policy,localReceipt+21000,localReceipt+21000),false);
  observeCampusServerClock(new Date(now).toUTCString(),now);
  assert.equal(campusReadTransition({local_date:'2026-12-21',timezone:'Asia/Kolkata'},policy,now,now),10.5*3600000);
  assert.equal(campusReadInterval({path:'/api/v1/workspace',schoolId:school,healthy:true,live:true,status:'success',data:{},receivedAt:now,fallback:60000,now}),60000);
  assert.equal(campusReadInterval({path,schoolId:school,healthy:true,live:true,status:'success',data:{},receivedAt:now,fallback:60000,now}),60000);
});

test('owner event families resolve communication, finance, facilities, outings and invitations',()=>{
  for(const [type,target] of [['communication.message.sent','chat'],['finance.payment_review.reported','fees'],['facility_maintenance.changed','facilities'],['resource_loan_due.overdue','resources'],['dining_participation.changed','dining'],['residential_outing.return_overdue','departure'],['campus_rule.updated','operating-rules'],['invitation.delivery.updated','invitations'],['resource_loans.issued','resources'],['resource_item.condition_recorded','resources'],['campus.coordination.message_queued','coordination'],['assessment.updated','assessments']] as const){
    const frame={event:type,cursor:'v2-10',data:{id:'evt',type,school_id:school,namespace_id:`live:${school}`,payload:{}}};
    assert.ok(campusEventTargets(frame,school,`live:${school}`)?.includes(target),type);
  }
});
