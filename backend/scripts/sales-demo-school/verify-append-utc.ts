import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';
import { IsolatedAppHttp } from '../../test/isolated-app-http.test-support.js';

const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-school');
const database = (await readFile(state + '/append-rehearsal-db', 'utf8')).trim();
const address = new URL(process.env.DATABASE_URL ?? '');
assert.equal(address.hostname,'127.0.0.1');
assert.equal(address.pathname,'/'+database);
assert.ok(/^thatcampus_sales_demo_test_\d+$/.test(database),'Only the exact disposable merged rehearsal may be operated');
const school = JSON.parse(await readFile(state+'/foundation.json','utf8'));
const keys = JSON.parse(await readFile(state+'/keys.json','utf8'));
const password = (await readFile(state+'/password','utf8')).trim();
const clockFile=state+'/append-utc-clock.txt';
await writeFile(clockFile,'',{mode:0o600});
const db=new pg.Client({connectionString:address.toString()}); await db.connect();
const app=new IsolatedAppHttp();
try {
  const zone=(await db.query('SHOW timezone')).rows[0].TimeZone;
  assert.equal(zone,'UTC');
  const beforePlan=(await db.query('SELECT id,series_id,revision,starts_on::text FROM dining_weekly_plans WHERE school_id=$1 AND state=\'published\' ORDER BY version_number DESC LIMIT 1',[school.schoolId])).rows[0];
  const before=(await db.query('SELECT snapshot::text FROM dining_weekly_receipts WHERE plan_id=$1 AND revision=$2',[beforePlan.id,beforePlan.revision])).rows[0].snapshot;
  await app.start(address.toString(),{startupTimeoutMs:90000,salesDemoFixture:{clockFile,cookieSecret:keys.cookieSecret,restrictedCaseKey:keys.restrictedCaseKey}});
  const ops=app.session(); await ops.login('ds_ops@thatcampus.com',password,school.schoolId);
  const manifest=await ops.json<{context:{institution_id:string;actor_user_id:string}}>('/api/v1/workspace');
  assert.equal(manifest.context.institution_id,school.schoolId);
  assert.equal(manifest.context.actor_user_id,school.actorUserIds.ops);
  const root=`/api/v1/schools/${school.schoolId}/dining`;
  const detail=await ops.json<{state:string;revision:number}>(root+'/plans/'+beforePlan.id);
  assert.equal(detail.state,'published'); assert.equal(detail.revision,beforePlan.revision);
  const dayPath=root+'/plans/'+beforePlan.series_id+'/dates/'+beforePlan.starts_on;
  const day=await ops.json<{origin:string;plan_version_id:string;plan_revision:number}>(dayPath);
  assert.equal(day.origin,'plan_date');
  const command={command_id:randomUUID(),expected_plan_version_id:day.plan_version_id,expected_plan_revision:day.plan_revision,
    expected_session_revision:0,action:'publish_changes',note:'Isolated UTC transfer verification',menu_text:'Seasonal vegetables and dal'};
  const saved=await ops.json<{id:string}>(dayPath+'/actions','POST',command);
  const session=await ops.json<{menu_text:string}>(root+'/sessions/'+saved.id);
  assert.equal(session.menu_text,command.menu_text);
  const retry=await ops.json<{id:string}>(dayPath+'/actions','POST',command); assert.equal(retry.id,saved.id);
  const revisionDay=new Date(Date.parse(beforePlan.starts_on+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
  const draft=await ops.json<{id:string;revision:number}>(root+'/plans/'+beforePlan.id+'/revise','POST',{
    command_id:randomUUID(),expected_revision:beforePlan.revision,starts_on:revisionDay,note:'Isolated UTC successor revision'});
  await ops.json(root+'/plans/'+draft.id+'/publish','POST',{
    command_id:randomUUID(),expected_revision:draft.revision,expected_parent_revision:beforePlan.revision,note:'Reviewed UTC successor'});
  const successor=await ops.json<{id:string;state:string}>(root+'/plans/'+draft.id);
  assert.equal(successor.state,'published');
  const old=(await db.query('SELECT snapshot::text FROM dining_weekly_receipts WHERE plan_id=$1 AND revision=$2',[beforePlan.id,beforePlan.revision])).rows[0].snapshot;
  assert.equal(old,before);
  const proof=(await db.query('SELECT proof.snapshot=dining_weekly_snapshot(plan.school_id,plan.id) AS valid FROM dining_weekly_plans plan JOIN dining_weekly_receipts proof ON proof.plan_id=plan.id AND proof.revision=plan.revision WHERE plan.id=$1',[successor.id])).rows[0];
  assert.equal(proof.valid,true);
  const result={database,zone,schoolId:school.schoolId,priorPlan:beforePlan.id,datedService:saved.id,retrySame:retry.id===saved.id,
    successor:successor.id,priorReceiptUnchanged:true,successorProofMatches:true};
  await writeFile('../artifacts/sales-demo-school/append-utc-dining-proof.json',JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify(result));
} finally { await app.stop(); await db.end(); }
