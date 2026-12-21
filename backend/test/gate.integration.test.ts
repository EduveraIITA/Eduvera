import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll,beforeAll,describe,expect,it,vi } from 'vitest';
import { DatabaseService } from '../src/database/database.service.js';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { GateService } from '../src/gate/gate.service.js';
import type { SchoolEventService } from '../src/school/school-event.service.js';
import { SchoolService } from '../src/school/school.service.js';
import { verifyPassword } from '../src/auth/password.js';
import { effectiveSchoolAccess } from '../src/roles/authorization.js';
import { OperatingDayRepository } from '../src/operating-day/operating-day.repository.js';
import type { AuthUser } from '../src/common/request.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
const isolated=process.env.TEST_DATABASE_ISOLATED==='true';
const suite=isolated?describe:describe.skip;
suite('gate lifecycle, account provisioning and current authority',()=>{
 let db:DatabaseService,pool:Pool,service:GateService,admin:AuthUser,guard:AuthUser,outsider:AuthUser;
 let school:string,otherSchool:string,student:string,person:string,authority:string,plan:string;
 const events={enqueueUserEvent:vi.fn(()=>Promise.resolve())};
 async function query(text:string,values:unknown[]=[]){return (await pool.query(text,values)).rows[0];}
 beforeAll(async()=>{
  pool=new Pool({connectionString:requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL),max:1});
  db=new DatabaseService();service=new GateService(db,events as unknown as SchoolEventService,new CampusModelCoreService(db));
  const tag=randomUUID();school=(await query("INSERT INTO schools(name,code) VALUES('Gate test',$1) RETURNING id",[tag.slice(0,20)])).id;
  otherSchool=(await query("INSERT INTO schools(name,code) VALUES('Other gate',$1) RETURNING id",['o'+tag.slice(0,20)])).id;
  admin=await query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,'x','Gate','Admin','admin') RETURNING *",[tag,tag+'@example.test']);
  outsider=await query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,'x','Other','Staff','staff') RETURNING *",['o'+tag,'o'+tag+'@example.test']);
  await query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,'admin'),($3,$4,'staff')",[admin.id,school,outsider.id,otherSchool]);
  person=(await query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Aarav','Test') RETURNING id",[school])).id;
  student=(await query("INSERT INTO students(school_id,person_id,admission_number) VALUES($1,$2,$3) RETURNING id",[school,person,tag])).id;
  const collector=(await query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Verified','Collector') RETURNING id",[school])).id;
  const serviceDay=(await query("SELECT (now() AT TIME ZONE timezone)::date::text AS service_day FROM schools WHERE id=$1",[school])).service_day;
  authority=(await query("INSERT INTO departure_collection_authorities(school_id,student_id,collector_person_id,valid_from,verification_method,verification_note,granted_by) VALUES($1,$2,$3,$4,'in_person','Verified in person',$5) RETURNING id",[school,student,collector,serviceDay,admin.id])).id;
  plan=(await query("INSERT INTO departure_plans(school_id,student_id,service_date,mode,authority_id,state,source,created_by,revision) VALUES($1,$2,$3,'authorized_collector',$4,'ready','administrator',$5,1) RETURNING id",[school,student,serviceDay,authority,admin.id])).id;
 });
 afterAll(async()=>{await db?.destroy();await pool?.end();});
 it('creates a non-teaching gatekeeper with only the gate permission and a private password',async()=>{
  const account=await service.gatekeeper(admin,school,{name:'Ramesh Gatekeeper',username:'gate.'+randomUUID().slice(0,8)});
  guard=await query('SELECT * FROM users WHERE id=$1',[account.id]);
  expect(await verifyPassword(account.password,(guard as AuthUser & {password_hash:string}).password_hash)).toBe(true);
  expect((await effectiveSchoolAccess(db,guard.id,school)).sources.map(s=>s.permission)).toEqual(['gate.manage']);
  expect(await service.workspace(guard,school)).toHaveProperty('visitors');
 });
 it('denies outsiders and prevents guards from issuing pickup authority or adding accounts',async()=>{
  await expect(service.workspace(outsider,school)).rejects.toThrow(/permission/);
  await expect(service.gatekeeper(guard,school,{name:'Wrong access',username:'wrong.guard'})).rejects.toThrow(/administrator/);
  await expect(service.issuePass(guard,school,{student_id:student,kind:'student'})).rejects.toThrow(/Guardian/);
 });
 it('lists each active host account once across campus memberships without merging equal names',async()=>{
  const tag=randomUUID();
  const sameName=await query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,'x','Gate','Admin','staff') RETURNING *",['same.'+tag,'same.'+tag+'@example.test']);
  const inactive=await query("INSERT INTO users(username,email,password_hash,first_name,last_name,role,is_active) VALUES($1,$2,'x','Inactive','Host','staff',false) RETURNING *",['inactive.'+tag,'inactive.'+tag+'@example.test']);
  await query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,'staff'),($3,$2,'staff'),($4,$2,'staff')",[admin.id,school,sameName.id,inactive.id]);
  try {
   const hosts=(await service.workspace(admin,school)).hosts;
   expect(hosts.filter(host=>host.id===admin.id)).toHaveLength(1);
   expect(hosts.filter(host=>host.id===sameName.id)).toHaveLength(1);
   expect(hosts.filter(host=>host.name==='Gate Admin').map(host=>host.id).sort()).toEqual([admin.id,sameName.id].sort());
   expect(hosts.some(host=>host.id===outsider.id||host.id===inactive.id)).toBe(false);
  } finally {
   await query("DELETE FROM school_memberships WHERE user_id=$1 AND school_id=$2 AND role='staff'",[admin.id,school]);
   await query("DELETE FROM users WHERE id=ANY($1::uuid[])",[[sameName.id,inactive.id]]);
  }
 });
 it('records entry once for the same command and never changes classroom attendance',async()=>{
  const command={student_id:student,direction:'in',command_id:randomUUID(),identity_verified:true};
  const first=await service.movement(guard,school,command);expect(await service.movement(guard,school,command)).toEqual(first);
  await expect(service.movement(guard,school,{...command,command_id:randomUUID()})).rejects.toThrow(/Movement changed/);
  expect((await query('SELECT count(*)::int count FROM gate_events WHERE student_id=$1',[student])).count).toBe(1);
  expect((await query('SELECT count(*)::int count FROM attendance_records WHERE student_id=$1',[student])).count).toBe(0);
  expect(await service.student(guard,school,student)).toMatchObject({id:student,direction:'in',plan_state:'ready'});
  await expect(service.student(outsider,school,student)).rejects.toThrow(/permission/);
  await expect(service.student(admin,otherSchool,student)).rejects.toThrow(/permission/);
 });
 it('searches a bounded school roster without loading movement or collector details',async()=>{
  const match=await service.students(guard,school,'  AARAV  ');
  expect(match).toHaveLength(1);expect(match[0]).toMatchObject({id:student,name:'Aarav Test',plan_state:'ready'});
  expect(match[0]).toHaveProperty('direction','in');expect(match[0]).not.toHaveProperty('collector_name');
  const admission=(await query('SELECT admission_number FROM students WHERE id=$1',[student])).admission_number;
  expect((await service.students(guard,school,admission))[0]?.id).toBe(student);
  expect(await service.students(guard,school,'A')).toEqual([]);
  expect(await service.students(guard,school,'%_')).toEqual([]);
  await expect(service.students(outsider,school,'Aarav')).rejects.toThrow(/permission/);
  const foreignPerson=(await query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Aarav','Foreign') RETURNING id",[otherSchool])).id;
  const foreignStudent=(await query("INSERT INTO students(school_id,person_id,admission_number) VALUES($1,$2,'FOREIGN') RETURNING id",[otherSchool,foreignPerson])).id;
  expect((await service.students(guard,school,'Aarav')).map(row=>row.id)).toEqual([student]);
  await expect(service.student(guard,school,foreignStudent)).rejects.toThrow(/not found/);
  await pool.query(`WITH people AS (INSERT INTO school_people(school_id,first_name,last_name)
   SELECT $1,'SearchBound',lpad(i::text,3,'0') FROM generate_series(1,40) i RETURNING id,last_name)
   INSERT INTO students(school_id,person_id,admission_number) SELECT $1,id,'SEARCH-'||last_name FROM people`,[school]);
  const bounded=await service.students(guard,school,'SearchBound');
  expect(bounded).toHaveLength(30);expect(bounded[0]?.name).toBe('SearchBound 001');expect(bounded[29]?.name).toBe('SearchBound 030');
 });
 it('records idempotent staff boundary movements without changing classroom attendance',async()=>{
  const tag=randomUUID();
  const staffPerson=(await query("INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Neha','Gate Test') RETURNING id",[school])).id;
  const profile=(await query(`WITH staff_fixture_input(school_id,person_id,staff_code,first_name,last_name,email,staff_kind,designation,employment_type,joined_on,status) AS (VALUES ($1,$2,$3,'Neha','Gate Test',$4,'teaching','Science Teacher','full_time',CURRENT_DATE,'active')) INSERT INTO staff_profiles(school_id,person_id,staff_code,staff_kind,designation,employment_type,joined_on,status) SELECT input.school_id::uuid,input.person_id::uuid,input.staff_code,input.staff_kind,input.designation,input.employment_type,input.joined_on::date,input.status FROM staff_fixture_input input RETURNING id`,[school,staffPerson,'GT-'+tag.slice(0,8),tag+'@example.test'])).id;
  expect(await service.staff(guard,school,'Neha')).toMatchObject([{id:profile,name:'Neha Gate Test',direction:null}]);
  const entry={staff_profile_id:profile,direction:'in',command_id:randomUUID(),identity_verified:true} as const;
  const saved=await service.staffMovement(guard,school,entry);
  expect(await service.staffMovement(guard,school,entry)).toEqual(saved);
  await expect(service.staffMovement(guard,school,{...entry,command_id:randomUUID()})).rejects.toThrow(/Movement changed/);
  const exit=await service.staffMovement(guard,school,{...entry,direction:'out',command_id:randomUUID()});
  expect(await service.staffProfile(guard,school,profile)).toMatchObject({id:profile,direction:'out'});
  expect((await query('SELECT count(*)::int count FROM gate_staff_events WHERE staff_profile_id=$1',[profile])).count).toBe(2);
  expect((await query('SELECT count(*)::int count FROM attendance_records WHERE student_id=$1',[student])).count).toBe(0);
  expect((await service.workspace(guard,school)).activity.some(item=>item.kind==='staff'&&item.person_id===profile)).toBe(true);
  await expect(service.correctMovement(admin,school,{kind:'staff',movement_id:saved.id,command_id:randomUUID(),reason:'Stale entry is followed by an exit'})).rejects.toThrow(/latest effective/);
  await service.correctMovement(admin,school,{kind:'staff',movement_id:exit.id,command_id:randomUUID(),reason:'Exit recorded for the wrong staff member'});
  expect(await service.staffProfile(guard,school,profile)).toMatchObject({direction:'in'});
  await expect(service.staff(outsider,school,'Neha')).rejects.toThrow(/permission/);
 });
 it('blocks exit without a pickup pass and rejects QR from another institution',async()=>{
  await expect(service.movement(guard,school,{student_id:student,direction:'out',command_id:randomUUID(),identity_verified:true})).rejects.toThrow(/pickup QR/);
  const pass=await service.issuePass(admin,school,{student_id:student,kind:'pickup'});
  await expect(service.scan(outsider,otherSchool,{qr:pass.qr})).rejects.toThrow(/permission/);
  await expect(service.scan(admin,school,{qr:'123456'})).rejects.toThrow(/Invalid QR/);
 });
 it('checks revoked authority at confirmation even after a successful scan',async()=>{
  const pass=await service.issuePass(admin,school,{student_id:student,kind:'pickup'});
  expect(await service.scan(guard,school,{qr:pass.qr})).toHaveProperty('kind','pickup');
  await query("UPDATE departure_collection_authorities SET status='revoked',revoked_at=now(),revoked_by=granted_by,revocation_reason='Gate test revocation' WHERE id=$1",[authority]);
  await expect(service.movement(guard,school,{student_id:student,direction:'out',qr:pass.qr,command_id:randomUUID(),identity_verified:true})).rejects.toThrow(/revoked/);
  expect((await query('SELECT count(*)::int count FROM departure_handovers WHERE plan_id=$1',[plan])).count).toBe(0);
  await query("UPDATE departure_collection_authorities SET status='active',revoked_at=NULL,revoked_by=NULL,revocation_reason='' WHERE id=$1",[authority]);
 });
 it('consumes a pickup QR, records handover and movement atomically, and rejects replay',async()=>{
  const pass=await service.issuePass(admin,school,{student_id:student,kind:'pickup'});
  const exit=await service.movement(guard,school,{student_id:student,direction:'out',qr:pass.qr,command_id:randomUUID(),identity_verified:true});
  const hint=await query(`SELECT payload,audience_user_ids,
    event_source_is_valid(school_id,event_type,aggregate_type,aggregate_id,payload) valid,
    event_user_is_authorized(school_id,event_type,payload,$2) issuer_allowed,
    event_user_is_authorized(school_id,event_type,payload,$3) other_allowed
    FROM event_outbox WHERE event_type='gate.pass.invalidated' AND payload->>'pass_id'=$1`,[pass.pass_id,admin.id,guard.id]);
  expect(hint).toMatchObject({payload:{pass_id:pass.pass_id},audience_user_ids:[admin.id],valid:true,issuer_allowed:true,other_allowed:false});
  expect(JSON.stringify(hint)).not.toContain(pass.qr);
  const input={kind:'student',movement_id:exit.id,command_id:randomUUID(),reason:'Pickup exit was recorded in error'};
  await expect(service.correctMovement(admin,school,input)).rejects.toThrow(/exact pickup handover/);
  expect((await query('SELECT state FROM departure_plans WHERE id=$1',[plan])).state).toBe('completed');
  expect(await query(`SELECT handover.gate_event_id, handover.occurred_at = movement.occurred_at same_observation
    FROM departure_handovers handover JOIN gate_events movement ON movement.id = handover.gate_event_id
    WHERE handover.plan_id=$1`,[plan])).toEqual({gate_event_id:exit.id,same_observation:true});
  await expect(query('UPDATE departure_handovers SET gate_event_id=NULL WHERE plan_id=$1',[plan]))
    .rejects.toThrow(/evidence cannot be reassigned/);
  await expect(service.scan(guard,school,{qr:pass.qr})).rejects.toThrow(/already been used/);
  const review=(await service.workspace(admin,school)).activity.find(item=>item.id===exit.id)?.pickup_exit;
  expect(review).toMatchObject({plan_revision:2,outing:null});
  const request={...input,pickup_exit:review!};
  await expect(service.correctMovement(guard,school,request)).rejects.toThrow(/administrator/);
  await expect(service.correctMovement(admin,school,{...request,pickup_exit:{...review,plan_revision:1}})).rejects.toThrow(/pickup has changed/);
  const receipt=await service.correctMovement(admin,school,request);
  expect(receipt).toMatchObject({pickup_exit:{...review,replacement_state:'planned'}});
  const newPlan=(await query('SELECT * FROM departure_plans WHERE supersedes_plan_id=$1',[plan]));
  expect(newPlan).toMatchObject({state:'planned',revision:3,is_current:true});
  expect(await service.correctMovement(admin,school,request)).toEqual(receipt);
  expect(await service.movementCorrectionConfirmation(admin,school,input.command_id)).toEqual({state:'accepted',result:receipt});
  await expect(service.correctMovement(admin,school,{...request,reason:'Different reason'})).rejects.toThrow(/different gate correction/);
  expect(await service.student(guard,school,student)).toMatchObject({direction:'in',plan_state:'planned'});
  expect(await query('SELECT state,is_current FROM departure_plans WHERE id=$1',[plan])).toEqual({state:'completed',is_current:false});
  await expect(service.scan(guard,school,{qr:pass.qr})).rejects.toThrow(/already been used/);
  expect(events.enqueueUserEvent).toHaveBeenCalled();
 });
 it('withdraws the latest erroneous entry with exact recovery while keeping original and historical figures',async()=>{
  const learner=(await query("WITH p AS (INSERT INTO school_people(school_id,first_name,last_name) VALUES($1,'Correctable','Learner') RETURNING id) INSERT INTO students(school_id,person_id,admission_number) SELECT $1,id,$2 FROM p RETURNING id",[school,randomUUID()])).id;
  const at=await query("SELECT (now() AT TIME ZONE 'UTC')::date::text AS date");
  const repository=new OperatingDayRepository(db);
  const before=await repository.gateTotals(school,at.date,'UTC',new Date().toISOString());
  const entry=await service.movement(guard,school,{ student_id:learner,direction:'in',command_id:randomUUID(),identity_verified:true });
  const original=(await query('SELECT * FROM gate_events WHERE id=$1',[entry.id]));
  const input={movement_id:entry.id,command_id:randomUUID(),kind:'student',reason:'Selected the wrong learner'};
  await expect(service.correctMovement(guard,school,input)).rejects.toThrow(/administrator/);
  await expect(service.correctMovement({...admin,active_school_id:otherSchool},school,input)).rejects.toThrow(/current campus/);
  const [receipt, repeat]=await Promise.all([service.correctMovement(admin,school,input),service.correctMovement(admin,school,input)]);
  expect(repeat).toEqual(receipt);
  expect(await service.movementCorrectionConfirmation(admin,school,input.command_id)).toEqual({state:'accepted',result:receipt});
  await expect(service.correctMovement(admin,school,{...input,reason:'Changed reasons'})).rejects.toThrow(/different gate correction/);
  expect(await query('SELECT * FROM gate_events WHERE id=$1',[entry.id])).toEqual(original);
  expect(await service.student(guard,school,learner)).toMatchObject({direction:null});
  const schoolRead=new SchoolService(db,events as unknown as SchoolEventService,{} as never);
  expect(await schoolRead.latestGate(learner)).toBeNull();
  expect(await schoolRead.dbGateEvents(learner)).toMatchObject([{id:entry.id,direction:'in',direction_label:'Entry corrected'}]);
  expect((await service.workspace(admin,school)).activity.find(item=>item.id===entry.id)).toMatchObject({corrected_at:expect.any(Date)});
  expect(await repository.gateTotals(school,at.date,'UTC',new Date(original.occurred_at).toISOString())).toEqual({...before,entries:before.entries+1});
  expect(await repository.gateTotals(school,at.date,'UTC',new Date().toISOString())).toEqual(before);
  expect(await query("SELECT state FROM campus_model_observations WHERE source_type='gate.movement' AND source_record_id=$1",[entry.id])).toEqual({state:'superseded'});
  await expect(service.correctMovement(admin,school,{...input,command_id:randomUUID()})).rejects.toThrow(/latest effective/);
  const fresh=await service.movement(guard,school,{ student_id:learner,direction:'in',command_id:randomUUID(),identity_verified:true });
  expect(fresh.id).not.toBe(entry.id);
 });
 it('requires visitor approval and allows QR check-in and checkout only in order',async()=>{
  const visitor=await service.visitor(guard,school,{name:'Visitor Test',phone:'9876543210',host_user_id:admin.id});
  expect(visitor.purpose).toBe('');
  await expect(service.visitorAction(guard,school,visitor.id,'in')).rejects.toThrow(/not ready/);
  await expect(service.visitorAction(guard,school,visitor.id,'approve')).rejects.toThrow(/requested host/);
  await service.visitorAction(admin,school,visitor.id,'approve');
  const pass=await service.visitorPass(admin,school,visitor.id);
  expect(await service.scan(guard,school,{qr:pass.qr})).toHaveProperty('kind','visitor');
  await service.visitorAction(guard,school,visitor.id,'in');
  await expect(service.visitorAction(guard,school,visitor.id,'in')).rejects.toThrow(/not ready/);
  await service.visitorAction(guard,school,visitor.id,'out');
  await expect(service.scan(guard,school,{qr:pass.qr})).rejects.toThrow(/already used/);
 });
 it('corrects the latest visitor observation, retains approval and requires a fresh pass',async()=>{
  const registered=await service.visitor(guard,school,{name:'Fictional visitor correction',phone:'9876543210',host_user_id:admin.id});
  const approval=await service.visitorAction(admin,school,registered.id,'approve',{expected_revision:registered.revision});
  const issued=await service.visitorPass(admin,school,registered.id);
  const entered=await service.visitorAction(guard,school,registered.id,'in',{expected_revision:approval.visitor.revision});
  const exited=await service.visitorAction(guard,school,registered.id,'out',{expected_revision:entered.visitor.revision});
  const input={kind:'visitor',movement_id:registered.id,command_id:randomUUID(),reason:'Wrong checkout recorded',
    visitor_movement:{direction:'out',expected_revision:exited.visitor.revision}};
  await expect(service.correctMovement(guard,school,input)).rejects.toThrow();
  await expect(service.correctMovement(admin,school,{...input,visitor_movement:{direction:'in',expected_revision:entered.visitor.revision}})).rejects.toThrow('latest');
  const corrected=await service.correctMovement(admin,school,input);
  expect(corrected).toMatchObject({id:input.command_id,kind:'visitor',
    visitor_movement:{direction:'out',revision:exited.visitor.revision+1,state:'inside'}});
  expect(await service.correctMovement(admin,school,input)).toEqual(corrected);
  expect(await service.movementCorrectionConfirmation(admin,school,input.command_id)).toEqual({state:'accepted',result:corrected});
  await expect(service.correctMovement(admin,school,{...input,reason:'Different audit reason'})).rejects.toThrow('different gate correction');
  expect((await service.workspace(admin,school,{visitor_id:registered.id})).focused_visitor)
    .toMatchObject({state:'inside',checked_in_at:entered.visitor.checked_in_at,checked_out_at:null});
  expect((await service.workspace(admin,school)).activity).toEqual(expect.arrayContaining([expect.objectContaining({
    id:input.command_id,person_id:registered.id,kind:'visitor',direction:'out',corrected_at:expect.any(Date),is_latest:false,
  })]));
  expect((await service.visitorAction(admin,school,registered.id,'approve',{expected_revision:registered.revision})).decision)
    .toEqual(approval.decision);
  expect(await query("SELECT state FROM campus_model_observations WHERE source_type='gate.visitor_movement' AND source_record_id=$1",
    [registered.id+':'+exited.visitor.revision])).toEqual({state:'superseded'});
  expect(await query("SELECT state FROM campus_model_observations WHERE source_type='gate.visitor_movement' AND source_record_id=$1",
    [registered.id+':'+entered.visitor.revision])).toEqual({state:'accepted'});
  await expect(service.scan(guard,school,{qr:issued.qr})).rejects.toThrow('not found');

  const entryCorrection=await service.correctMovement(admin,school,{
    ...input,command_id:randomUUID(),reason:'Initial entry was also mistaken',
    visitor_movement:{direction:'in',expected_revision:exited.visitor.revision+1},
  });
  expect(entryCorrection).toMatchObject({visitor_movement:{direction:'in',state:'approved',revision:exited.visitor.revision+2}});
  const restored=(await service.workspace(admin,school,{visitor_id:registered.id})).focused_visitor;
  expect(restored).toMatchObject({state:'approved',checked_in_at:null,checked_out_at:null,approval:{state:'approved'}});
  const renewal=await service.visitorPass(admin,school,registered.id);
  expect(await service.scan(guard,school,{qr:renewal.qr})).toHaveProperty('kind','visitor');
  const actual=await service.visitorAction(guard,school,registered.id,'in',{expected_revision:restored!.revision});
  expect(actual.visitor.state).toBe('inside');
  await expect(service.correctMovement(admin,school,{...input,command_id:randomUUID()})).rejects.toThrow('latest');
 });
 it('corrects direct visitor check-in without creating a host or a host approval decision',async()=>{
  const visitor=await service.visitor(guard,school,{name:'Synthetic direct visitor',phone:'9876543210'});
  expect(visitor).toMatchObject({state:'inside',host_user_id:null,approval:null});
  await service.correctMovement(admin,school,{kind:'visitor',movement_id:visitor.id,command_id:randomUUID(),reason:'Visitor did not cross',
    visitor_movement:{direction:'in',expected_revision:visitor.revision}});
  const current=(await service.workspace(admin,school,{visitor_id:visitor.id})).focused_visitor;
  expect(current).toMatchObject({state:'approved',host_user_id:null,approval:null,checked_in_at:null});
  expect((await service.visitorAction(guard,school,visitor.id,'in',{expected_revision:current!.revision})).visitor).toMatchObject({
    state:'inside',host_user_id:null,approval:null,
  });
 });

});
