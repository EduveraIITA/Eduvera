import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseService } from '../src/database/database.service.js';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { GateService } from '../src/gate/gate.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { hashPassword } from '../src/auth/password.js';
import { visitorApprovalWork } from '../src/workspace/gate-approval-work.projection.js';
import type { AuthUser } from '../src/common/request.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const suite=process.env.TEST_DATABASE_ISOLATED==='true'?describe:describe.skip;
suite('visitor approval delivery and current host authority',()=>{
 let pool:Pool,db:DatabaseService,events:SchoolEventService,gate:GateService;
 let school:string,otherSchool:string,admin:AuthUser,host:AuthUser,unrelated:AuthUser,guard:AuthUser;
 async function query(text:string,values:unknown[]=[]){return (await pool.query(text,values)).rows[0];}
 const request=()=>({name:'Visitor Test',phone:'9876543210',purpose:'Document delivery',host_user_id:host.id,request_id:randomUUID()});
 beforeAll(async()=>{
  pool=new Pool({connectionString:requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL),max:1});db=new DatabaseService();events=new SchoolEventService(db);gate=new GateService(db,events,new CampusModelCoreService(db));
  school=(await query("INSERT INTO schools(name,code) VALUES('Approval test',$1) RETURNING id",[randomUUID().slice(0,20)])).id;
  otherSchool=(await query("INSERT INTO schools(name,code) VALUES('Other approval test',$1) RETURNING id",[randomUUID().slice(0,20)])).id;
  async function account(role:'admin'|'staff'){
   const key=randomUUID();const user=await query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,'x','Host','Test',$3) RETURNING *",[key,key+'@example.test',role]);
   await query('INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$2,$3)',[user.id,school,role]);return user;
  }
  admin=await account('admin');host=await account('staff');unrelated=await account('staff');
  const created=await gate.gatekeeper(admin,school,{name:'Gate Approval Test',username:'gate.'+randomUUID().slice(0,8)});
  guard=await query('SELECT * FROM users WHERE id=$1',[created.id]);
 });
 afterAll(async()=>{await db?.destroy();await pool?.end();});
 it('atomically creates one request and delivers a durable host notification',async()=>{
  const body=request();const first=await gate.visitor(guard,school,body);const repeated=await gate.visitor(guard,school,body);
  expect(first.id).toBe(repeated.id);expect(first).not.toHaveProperty('token_hash');
  await expect(gate.visitor(guard,school,{...body,purpose:'Changed purpose'})).rejects.toThrow(/reference already used/);
  const outbox=(await pool.query("SELECT * FROM event_outbox WHERE aggregate_id=$1 AND event_type='gate.visitor.updated'",[first.id])).rows;
  expect(outbox).toHaveLength(1);expect(outbox[0].notification_user_ids).toEqual([host.id]);
  expect(outbox[0].payload).not.toHaveProperty('phone');expect(outbox[0].audience_user_ids).not.toContain(unrelated.id);
  expect((await gate.approvals(host)).map(row=>row.id)).toContain(first.id);
  expect(await gate.approvals(unrelated)).toEqual([]);
  expect(await gate.approvals({...host,active_school_id:otherSchool})).toEqual([]);
  // Claim only this fixture event, then exercise the real publisher SQL.
  const publisher=events as unknown as {workerId:string;publishClaimedEvents:(ids:string[])=>Promise<number>};
  const claimed=await query("UPDATE event_outbox SET published_by=$2,claim_expires_at=clock_timestamp()+interval '1 minute' WHERE id=$1 AND published_at IS NULL RETURNING id",[outbox[0].id,publisher.workerId]);
  if(claimed) expect(await publisher.publishClaimedEvents([outbox[0].id])).toBe(1);
  else expect((await query("SELECT published_at FROM event_outbox WHERE id=$1",[outbox[0].id])).published_at).not.toBeNull();
  const notification=await query('SELECT * FROM notifications WHERE recipient_id=$1 AND dedupe_key=$2',[host.id,`event:${outbox[0].id}`]);
  expect(notification.title).toBe('Visitor approval requested');expect(notification.link).toBe(`/work/in-out/approvals?visitor=${first.id}&school=${school}`);
  expect((await query('SELECT notification_is_currently_visible($1,$2) allowed',[notification.id,host.id])).allowed).toBe(true);
  const approved=await gate.visitorAction(host,school,first.id,'approve',{expected_revision:1});
  expect(approved.visitor).toMatchObject({state:'approved',revision:2});
  expect(await gate.visitorAction(host,school,first.id,'approve',{expected_revision:1})).toEqual(approved);
  expect((await gate.approvals(host)).map(row=>row.id)).not.toContain(first.id);
  expect((await query('SELECT notification_is_currently_visible($1,$2) allowed',[notification.id,host.id])).allowed).toBe(false);
  const decision=await query("SELECT * FROM event_outbox WHERE aggregate_id=$1 AND payload->>'action'='approve'",[first.id]);
  expect(decision.notification_user_ids).toEqual([guard.id]);
 });
 it('denies other hosts, revoked hosts and foreign schools',async()=>{
  const visitor=await gate.visitor(guard,school,request());
  await expect(gate.visitorAction(unrelated,school,visitor.id,'approve')).rejects.toThrow(/requested host/);
  await expect(gate.visitorAction(guard,school,visitor.id,'approve')).rejects.toThrow(/requested host/);
  await expect(gate.visitorAction(host,otherSchool,visitor.id,'approve')).rejects.toThrow(/not found/);
  await query('UPDATE school_memberships SET is_active=false WHERE user_id=$1 AND school_id=$2',[host.id,school]);
  expect(await gate.approvals(host)).toEqual([]);
  await expect(gate.visitorAction(host,school,visitor.id,'approve')).rejects.toThrow(/requested host/);
  expect((await query("SELECT event_user_is_authorized($1,'gate.visitor.updated',$2::jsonb,$3) allowed",[school,JSON.stringify({visitor_id:visitor.id,action:'requested'}),host.id])).allowed).toBe(false);
  await query('UPDATE school_memberships SET is_active=true WHERE user_id=$1 AND school_id=$2',[host.id,school]);
  await gate.visitorAction(admin,school,visitor.id,'deny',{expected_revision:1});
  await expect(gate.visitorAction(guard,school,visitor.id,'in')).rejects.toThrow(/not ready/);
 });
 it('rejects expired requests and serializes conflicting decisions',async()=>{
  const expired=await gate.visitor(guard,school,request());
  await query("UPDATE gate_visitors SET expires_at=now()-interval '1 second' WHERE id=$1",[expired.id]);
  expect((await gate.approvals(host)).map(row=>row.id)).not.toContain(expired.id);
  expect((await gate.workspace(guard,school)).visitors.find(row=>row.id===expired.id)?.state).toBe('expired');
  await expect(gate.visitorAction(host,school,expired.id,'approve',{expected_revision:1})).rejects.toThrow(/expired/);
  const visitor=await gate.visitor(guard,school,request());
  const results=await Promise.allSettled(['approve','deny'].map(action=>gate.visitorAction(host,school,visitor.id,action,{expected_revision:1})));
  expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
  expect((await query('SELECT revision FROM gate_visitors WHERE id=$1',[visitor.id])).revision).toBe(2);
  expect((await query("SELECT count(*)::int total FROM event_outbox WHERE aggregate_id=$1 AND event_type='gate.visitor.updated'",[visitor.id])).total).toBe(2);
 });
 it('records host-free arrivals once without inventing a host approval',async()=>{
  const body={...request(),host_user_id:'',category:'delivery'};
  const visitor=await gate.visitor(guard,school,body);
  expect(visitor).toMatchObject({state:'inside',host_user_id:null,category:'delivery',revision:1});
  expect(visitor.checked_in_at).toBeTruthy();expect(visitor.decided_at).toBeNull();
  expect((await gate.visitor(guard,school,body)).id).toBe(visitor.id);
  expect((await gate.workspace(guard,school)).visitors.map(v=>v.id)).toContain(visitor.id);
  expect((await gate.approvals(host)).map(v=>v.id)).not.toContain(visitor.id);
  const event=await query("SELECT * FROM event_outbox WHERE aggregate_id=$1",[visitor.id]);
  expect(event.notification_user_ids).toEqual([]);
  await expect(gate.visitor(unrelated,school,body)).rejects.toThrow(/permission/);
  await expect(gate.visitorAction(host,school,visitor.id,'approve',{expected_revision:1})).rejects.toThrow();
  expect((await gate.visitorAction(guard,school,visitor.id,'out',{expected_revision:1})).visitor.state).toBe('out');
  const observations=(await pool.query(`SELECT observation.payload,entity.kind,entity.domain,entity.domain_id,entity.metadata
    FROM campus_model_observations observation
    JOIN campus_model_entities entity ON entity.id=observation.subject_entity_id
    WHERE observation.school_id=$1 AND observation.source_type='gate.visitor_movement'
      AND entity.domain='gate' AND entity.domain_id=$2
    ORDER BY observation.observed_at,observation.id`,[school,visitor.id])).rows;
  expect(observations).toHaveLength(2);
  expect(observations.map(row=>row.payload.direction)).toEqual(['in','out']);
  expect(observations[0]).toMatchObject({kind:'visitor',domain:'gate',domain_id:visitor.id,metadata:{category:'delivery'}});
  expect(JSON.stringify(observations)).not.toContain(body.phone);
 });
 it('keeps photos private to current host, administrator and gate operators',async()=>{
  const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=','base64');
  const upload={data,mimetype:'image/png'};const body=request();
  const visitor=await gate.visitor(guard,school,body,upload);
  expect(visitor.state).toBe('pending');expect(visitor.photo_url).toContain(`/visitors/${visitor.id}/photo/`);
  expect((await gate.visitor(guard,school,body,upload)).id).toBe(visitor.id);
  await expect(gate.visitor(guard,school,body)).rejects.toThrow(/reference already used/);
  expect((await gate.approvals(host)).find(v=>v.id===visitor.id)?.photo_url).toBe(visitor.photo_url);
  for(const actor of [host,admin,guard]){const photo=await gate.visitorPhoto(actor,school,visitor.id);expect(photo.type).toBe('image/png');const chunks:Buffer[]=[];for await(const chunk of photo.stream)chunks.push(Buffer.from(chunk));expect(Buffer.concat(chunks)).toEqual(data);}
  await expect(gate.visitorPhoto(unrelated,school,visitor.id)).rejects.toThrow(/permission/);
  await expect(gate.visitorPhoto(host,otherSchool,visitor.id)).rejects.toThrow(/not found/);
  await expect(gate.visitorPhoto({...host,active_school_id:otherSchool},school,visitor.id)).rejects.toThrow(/access/);
  await query('UPDATE school_memberships SET is_active=false WHERE user_id=$1 AND school_id=$2',[host.id,school]);
  await expect(gate.visitorPhoto(host,school,visitor.id)).rejects.toThrow(/access/);
  await query('UPDATE school_memberships SET is_active=true WHERE user_id=$1 AND school_id=$2',[host.id,school]);
  await expect(gate.visitor(guard,school,request(),{data:Buffer.from('<svg/>'),mimetype:'image/png'})).rejects.toThrow(/JPEG or PNG/);
 });

 it('routes only the exact current host and the recording desk to their respective sides',async()=>{
  const pending=await gate.visitor(guard,school,request());
  const hostWork=(await gate.approvalWork(host,school)).needs_me.find(row=>row.id===pending.id)!;
  const waiting=(await gate.approvalWork(guard,school)).waiting.find(row=>row.id===pending.id)!;
  expect(visitorApprovalWork(hostWork,'needs_me')).toMatchObject({
   direction:'needs_me',state:'action_required',href:`/work/in-out/approvals?visitor=${pending.id}&school=${school}`,
   owner:{user_id:host.id},source:{id:pending.id,revision:1},
  });
  const desk=visitorApprovalWork(waiting,'waiting');
  expect(desk).toMatchObject({direction:'waiting',status_label:'Waiting for Host Test',href:`/areas/in-out/operate?section=visitors&visitor=${pending.id}`});
  expect(JSON.stringify(desk)).not.toContain(pending.phone);
  expect(JSON.stringify(desk)).not.toContain(pending.name);
  expect(JSON.stringify(desk)).not.toContain(pending.purpose);
  expect((await gate.approvalWork(unrelated,school)).needs_me).toEqual([]);
  expect((await gate.approvalWork(admin,school)).waiting).toEqual([]);
  expect((await gate.approvalWork({...host,active_school_id:otherSchool},school)).needs_me).toEqual([]);
  await expect(gate.visitorApproval(guard,school,pending.id)).rejects.toThrow(/unavailable/);
  await expect(gate.visitorApproval(unrelated,school,pending.id)).rejects.toThrow(/unavailable/);
  await expect(gate.visitorApproval({...host,active_school_id:otherSchool},school,pending.id)).rejects.toThrow(/unavailable/);
  expect(await gate.visitorApproval(host,school,pending.id)).toMatchObject({can_decide:true,visitor:{id:pending.id,approval:{state:'pending'}}});
  await gate.visitorAction(host,school,pending.id,'approve',{expected_revision:1});
  expect((await gate.approvalWork(host,school)).needs_me).not.toContainEqual(hostWork);
  expect((await gate.approvalWork(guard,school)).waiting).not.toContainEqual(waiting);
  await gate.visitorAction(guard,school,pending.id,'in',{expected_revision:2});
  expect(await gate.visitorAction(host,school,pending.id,'approve',{expected_revision:1})).toMatchObject({
   saved:true,visitor:{state:'inside',revision:3},decision:{visitor_id:pending.id,school_id:school,action:'approve',revision:2},
  });
  await expect(gate.visitorAction(admin,school,pending.id,'approve',{expected_revision:1})).rejects.toThrow(/changed/);
  expect((await query("SELECT count(*)::int total FROM event_outbox WHERE aggregate_id=$1 AND payload->>'action'='approve'",[pending.id])).total).toBe(1);
  const exact=await gate.visitorApproval(host,school,pending.id);
  expect(exact).toMatchObject({can_decide:false,visitor:{state:'inside',revision:3,approval:{state:'approved',decided_by_label:'Host Test'}}});
  expect((await gate.workspace(guard,school,{visitor_id:pending.id})).focused_visitor).toMatchObject({
   id:pending.id,state:'inside',approval:{state:'approved',decided_by_label:'Host Test'},
  });
 });

 it('can open the selected request outside the inbox page and still tell expired, declined and revoked cases apart',async()=>{
  await pool.query(`INSERT INTO gate_visitors(school_id,name,phone,purpose,host_user_id,recorded_by,request_id,state,created_at,expires_at)
   SELECT $1,'Synthetic earlier visitor','12345678','Fixture',$2,$3,gen_random_uuid(),'pending',
    clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 day' FROM generate_series(1,32)`,[school,host.id,guard.id]);
  const late=await gate.visitor(guard,school,request());
  expect((await gate.approvals(host)).some(row=>row.id===late.id)).toBe(false);
  expect((await gate.visitorApproval(host,school,late.id)).can_decide).toBe(true);
  await gate.visitorAction(host,school,late.id,'deny',{expected_revision:1});
  expect(await gate.visitorApproval(host,school,late.id)).toMatchObject({can_decide:false,visitor:{approval:{state:'denied'}}});

  const expiring=await gate.visitor(guard,school,request());
  await query("UPDATE gate_visitors SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",[expiring.id]);
  expect(await gate.visitorApproval(host,school,expiring.id)).toMatchObject({can_decide:false,visitor:{approval:{state:'expired'}}});

  const pending=await gate.visitor(guard,school,request());
  await query('UPDATE school_memberships SET is_active=false WHERE user_id=$1 AND school_id=$2',[host.id,school]);
  try {
   await expect(gate.visitorApproval(host,school,pending.id)).rejects.toThrow(/unavailable/);
   expect((await gate.approvalWork(host,school)).needs_me).toEqual([]);
   const stranded=(await gate.approvalWork(guard,school)).waiting.find(row=>row.id===pending.id)!;
   expect(visitorApprovalWork(stranded,'waiting')).toMatchObject({state:'route_unavailable',owner:{user_id:null}});
   expect((await gate.visitorApproval(admin,school,pending.id)).can_decide).toBe(true);
  } finally {
   await query('UPDATE school_memberships SET is_active=true WHERE user_id=$1 AND school_id=$2',[host.id,school]);
  }
 });

 it('carries an exact request from the desk to the host Work inbox and back to the recorded desk result over HTTP',async()=>{
  const app=new IsolatedAppHttp(),password=`GateFixture!${randomUUID()}`;
  const compiledRoot=process.env.GATE_APPROVAL_HTTP_COMPILED_ROOT;
  const target=requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
  try {
   await query('UPDATE users SET password_hash=$1, email_verified_at=coalesce(email_verified_at,now()) WHERE id=ANY($2::uuid[])',
    [await hashPassword(password),[host.id,guard.id,unrelated.id]]);
   await app.start(target,compiledRoot?{compiledRoot}:{});
   const hostSession=app.session(),deskSession=app.session(),other=app.session();
   await hostSession.login(host.email,password,school);
   await deskSession.login(guard.email,password,school);
   await other.login(unrelated.email,password,school);
   const root=`/api/v1/gate/schools/${school}`;
   const visitor=await deskSession.json<{id:string}>(`${root}/visitors/`,'POST',request());
   const exact=`${root}/visitor-approvals/${visitor.id}/`;
   const work=async (session:typeof hostSession)=>{
    const manifest=await session.json<{work:{items:Array<{href:string;direction:string;source?:{id:string}}>}}>('/api/v1/workspace/');
    return manifest.work.items.find(item=>item.source?.id===visitor.id);
   };
   expect(await work(hostSession)).toMatchObject({href:`/work/in-out/approvals?visitor=${visitor.id}&school=${school}`,direction:'needs_me'});
   expect(await work(deskSession)).toMatchObject({href:`/areas/in-out/operate?section=visitors&visitor=${visitor.id}`,direction:'waiting'});
   expect(await work(other)).toBeUndefined();
   expect((await other.request(exact)).status).toBe(404);
   expect((await deskSession.request(exact)).status).toBe(404);
   expect(await hostSession.json(exact)).toMatchObject({can_decide:true,visitor:{id:visitor.id,approval:{state:'pending'}}});
   await hostSession.json(`${root}/visitors/${visitor.id}/approve/`,'POST',{expected_revision:1});
   expect(await hostSession.json(exact)).toMatchObject({can_decide:false,visitor:{id:visitor.id,approval:{state:'approved'}}});
   expect(await work(hostSession)).toBeUndefined();
   expect(await work(deskSession)).toBeUndefined();
   expect(await deskSession.json(`${root}/workspace/?visitor_id=${visitor.id}`)).toMatchObject({
    focused_visitor:{id:visitor.id,state:'approved',approval:{state:'approved',decided_by_label:'Host Test'}},
   });
  } finally {
   await app.stop();
  }
 },60_000);

});
