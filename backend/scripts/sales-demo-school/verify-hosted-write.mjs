import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const origin = new URL(process.env.SALES_DEMO_ORIGIN).origin;
assert.equal(origin, 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app');
const dir=resolve(process.env.SALES_DEMO_STATE_DIR??'../.runtime/sales-demo-school');
const evidence=resolve(process.env.SALES_DEMO_EVIDENCE_DIR??'../artifacts/sales-demo-school');
const password=(await readFile(join(dir,'password'),'utf8')).trim();
const invokerHeaders=process.env.SALES_DEMO_INVOKER_TOKEN_FILE?{'X-Serverless-Authorization':`Bearer ${(await readFile(process.env.SALES_DEMO_INVOKER_TOKEN_FILE,'utf8')).trim()}`} : {};
const foundation=JSON.parse(await readFile(join(dir,'foundation.json'),'utf8'));
const path=`/api/v1/schools/${foundation.schoolId}/facilities/repairs`;
const receiptPath=join(evidence,'hosted-write-receipt.json');
const receipt={origin,schoolId:foundation.schoolId,startedAt:new Date().toISOString(),checks:[],commands:[],status:'started'};
try { await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'}); } catch(cause) { throw new Error('A hosted write receipt already exists. Reconcile the original command before repeating.',{cause}); }
const persist=()=>writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n');
const authPath='/api/v1/auth/native';
async function login(role) {
  const response=await fetch(origin+authPath+'/login/',{method:'POST',headers:{...invokerHeaders,'Content-Type':'application/json'},body:JSON.stringify({identifier:`ds_${role}`,password})});
  assert.equal(response.status,200,`${role} native login`);const result=await response.json();
  assert.equal(result.user.id,foundation.actorUserIds[role]);assert.equal(result.token_type,'Bearer');assert.ok(result.access_token);return {role,token:result.access_token};
}
async function call(actor,endpoint,method='GET',body) {
  const response=await fetch(origin+endpoint,{method,headers:{...invokerHeaders,Authorization:`Bearer ${actor.token}`,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  receipt.checks.push({role:actor.role,method,endpoint,status:response.status});await persist();
  if(!response.ok)throw Error(`${actor.role} ${method} ${endpoint}: ${response.status} ${await response.text()}`);
  return response.status===204?null:await response.json();
}
const actors=[];
try{
  const teacher=await login('teacher');actors.push(teacher);const ops=await login('ops');actors.push(ops);
  const teacherScope=await call(teacher,'/api/v1/workspace');assert.equal(teacherScope.context.institution_id,foundation.schoolId);
  const command_id=randomUUID();const input={command_id,expected_revision:0,problem:'Whiteboard eraser worn in Class 6A (fictional demo)',space_id:foundation.places['CLASS-6A'],urgent:false};
  receipt.commands.push({command_id,action:'report'});await persist();
  let repair=await call(teacher,path,'POST',input);assert.equal(repair.state,'reported');assert.equal(repair.id,command_id);assert.equal(repair.revision,1);receipt.repairId=repair.id;await persist();
  const replay=await call(teacher,path,'POST',input);assert.equal(replay.id,repair.id,'Exact retry created duplicate repair');assert.equal(replay.revision,repair.revision);
  const work=await call(ops,'/api/v1/workspace');assert.equal(work.context.institution_id,foundation.schoolId);assert.ok(work.work.items.some(item=>item.href.includes(repair.id)),'Repair missing from assigned custodian Work');
  async function advance(actor,action,details={}) {
    const id=randomUUID();receipt.commands.push({command_id:id,action});await persist();
    repair=await call(actor,`${path}/${repair.id}/actions`,'POST',{command_id:id,expected_revision:repair.revision,action,...details});
    receipt.commands[receipt.commands.length-1].state=repair.state;await persist();
  }
  await advance(ops,'accept');assert.equal(repair.state,'accepted');assert.equal(repair.revision,2);
  await advance(ops,'complete',{note:'Replaced the worn eraser from spare classroom supplies.'});assert.equal(repair.state,'awaiting_verification');assert.equal(repair.revision,3);
  await advance(teacher,'verify',{note:'Checked that the replacement eraser is usable.'});assert.equal(repair.revision,4);
  assert.equal(repair.state,'closed');assert.equal((await call(teacher,`${path}/${repair.id}`)).state,'closed');
  receipt.status='passed';
}catch(error){receipt.status='failed';receipt.error=String(error.message??error).split('\n')[0];throw error;}
finally{
  for(const actor of actors){await call(actor,authPath+'/logout/','POST').catch(()=>{});}
  receipt.finishedAt=new Date().toISOString();await persist();
  console.log(JSON.stringify({status:receipt.status,repairId:receipt.repairId,checks:receipt.checks.length}));
}
