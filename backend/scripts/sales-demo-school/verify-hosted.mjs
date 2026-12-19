import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const dedicated = 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
const origin = new URL(process.env.SCHOOL_SALES_ORIGIN ?? dedicated).origin;
const expectedRelease = process.env.SCHOOL_SALES_EXPECTED_RELEASE;
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-school');
const evidence = resolve(process.env.SALES_DEMO_EVIDENCE_DIR ?? '../artifacts/sales-demo-school');
const candidate = process.env.SCHOOL_SALES_CANDIDATE_ORIGIN;
assert.ok(origin === dedicated || origin === candidate && /^https:\/\/[a-z0-9-]+---thatcampus-sales-demo-[a-z0-9-]+(?:\.a\.run\.app|\.asia-south1\.run\.app)$/.test(origin), 'Refuse every origin except the exact dedicated sales service and its reviewed candidate');
assert.match(expectedRelease ?? '', /^[0-9a-f]{40}$/);
const foundation = JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
const operations = JSON.parse(await readFile(join(state,'operations-receipt.json'),'utf8'));
const academic = JSON.parse(await readFile(join(state,'academics-receipt.json'),'utf8'));
const finance = JSON.parse(await readFile(join(state,'finance-receipt.json'),'utf8'));
const layout = JSON.parse(await readFile(join(state,'layout-receipt.json'),'utf8'));
const catalog=JSON.parse(await readFile(join(state,'pin-catalog.json'),'utf8'));
const schoolId = foundation.schoolId;
const coachingId = catalog.find(demo=>demo.id==='coaching').institution_id;
const schoolPath=`/api/v1/schools/${schoolId}`;
const root=`${schoolPath}/campus-scenes/${foundation.campusId}`;
const learner=foundation.batches[0].learners[0], other=foundation.batches[0].learners[1];
const password=(await readFile(join(state,'password'),'utf8')).trim();
const roles=Object.keys(foundation.actorUserIds);
await mkdir(evidence,{recursive:true});
const receipt={origin,schoolId,startedAt:new Date().toISOString(),checks:[],roles:[],pin:[],passed:false};
const file=join(evidence,process.env.SCHOOL_VERIFY_RECEIPT_NAME??(origin===dedicated?'hosted-native-receipt.json':'candidate-native-receipt.json'));
async function persist(){await writeFile(file,JSON.stringify(receipt,null,2)+'\n');}
async function request(path,{token,method='GET',body,allowed=[200],row=receipt.checks}={}){
  const start=Date.now();
  const response=await fetch(origin+path,{method,headers:{...(token?{authorization:`Bearer ${token}`}:{}) ,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(90000)});
  row.push({method,path,status:response.status,durationMs:Date.now()-start});
  assert.ok(allowed.includes(response.status),`${method} ${path}: ${response.status}`);
  return response.status===204||!response.ok?null:await response.json();
}
async function login(role){
  const identifier=role==='owner'?'ds@thatcampus.com':`ds_${role}`;
  const auth=await request('/api/v1/auth/native/login/',{method:'POST',body:{identifier,password}});
  assert.equal(auth.user.id,foundation.actorUserIds[role]);assert.equal(auth.token_type,'Bearer');return auth.access_token;
}
async function logout(token){await request('/api/v1/auth/native/logout/',{token,method:'POST',allowed:[204]});}
const selected=process.env.SCHOOL_VERIFY_ROLES?.split(',').filter(Boolean)??roles;
for(const role of selected)assert.ok(roles.includes(role));
try{
  const release=await request('/releasez'); assert.equal(release.release_sha,expectedRelease);
  assert.equal((await request('/readyz')).status,'ready');
  assert.equal((await request('/api/v1/auth/sales-demo-config/')).enabled,true);
  await request('/api/v1/workspace',{allowed:[401]});
  for(const role of selected){
    let token;const result={role,reads:[],passed:false};receipt.roles.push(result);
    try{
      token=await login(role);
      const read=(path,allowed=[200])=>request(path,{token,allowed,row:result.reads});
      const manifest=await read('/api/v1/workspace');
      assert.equal(manifest.context.institution_id,schoolId);assert.equal(manifest.context.actor_user_id,foundation.actorUserIds[role]);
      result.contextVerified=true;result.areas=(manifest.areas??[]).map(a=>a.key);result.workTotals=manifest.work?.counts??null;
      const care=`${schoolPath}/restricted-care/cases/${operations.care[0]}/`;
      switch(role){
        case 'owner': {
          await read(`${schoolPath}/institution-setup/`);await read(`${schoolPath}/governance/workspace/`);
          const insight=process.env.SCHOOL_VERIFY_SKIP_INSIGHTS==='true'?null:await read(`${schoolPath}/principal-insights/?days=28&threshold=50`);
          if(process.env.SCHOOL_VERIFY_SKIP_INSIGHTS!=='true')assert.ok(insight&&typeof insight==='object');
          const published=await read(`${root}/published/`);assert.equal(published.scene.version,layout.version);assert.equal(published.places.length,36);
          const states=await read(`${root}/resource-states/`);assert.equal(states.items.length,layout.individual);
          const ledger=await read(`${schoolPath}/fees/?limit=100`);assert.equal(Number(ledger.totals.invoices),finance.invoices);assert.equal(Number(ledger.totals.outstanding),finance.outstandingPaise);
          await read(`/api/v1/schools/${coachingId}/institution-setup/`,[403,404]);
          result.verified={layoutVersion:published.scene.version,mappedPlaces:published.places.length,assets:states.items.length,ledgerInvoices:Number(ledger.totals.invoices),insights:insight!==null};break;
        }
        case 'admin':
          await read(`${schoolPath}/assessments/${academic.assessments[0].assessmentId}/`);await read(`${schoolPath}/staff/workspace/`);break;
        case 'teacher':
          await read(`${schoolPath}/resources/loans/${operations.loans[2]}`);
          const teacherExam=academic.assessments.find(item=>item.examiner==='teacher'&&item.batchId===foundation.batches[0].id);assert.ok(teacherExam);
          await read(`${schoolPath}/assessments/${teacherExam.assessmentId}/`);
          await read(`/api/v1/learning/assignments/?class_section_id=${foundation.batches[0].id}`);break;
        case 'student':
        case 'parent': {
          const suffix=role==='student'?`mine/?person_id=${learner.personId}`:`family/?student_id=${learner.studentId}`;
          const results=await read(`${schoolPath}/assessments/${suffix}`);
          const reports=await read(`${schoolPath}/academic-reports/${suffix}`);
          const own=await read(`${schoolPath}/fees/?student_id=${learner.studentId}`);
          assert.equal(results.results.length,2);assert.equal(reports.reports.length,1);assert.equal(own.invoices.length,2);
          await read(`${schoolPath}/assessments/family/?student_id=${other.studentId}`,[403,404]);
          await read(`${schoolPath}/academic-reports/family/?student_id=${other.studentId}`,[403,404]);
          await read(`${schoolPath}/fees/?student_id=${other.studentId}`,[403,404]);
          await read(care,[403,404]);result.verified={results:2,reports:1,feeInvoices:2};break;
        }
        case 'reception': {
          const visits=`/api/v1/gate/schools/${schoolId}/visit-arrangements/`;
          await read(`${visits}${operations.visits[0]}/`);break;
        }
        case 'ops':await read(`${schoolPath}/resources/loans/${operations.loans[0]}`);await read(`${schoolPath}/facilities/repairs/${operations.repairs[2].id}`);break;
        case 'counsellor':await read(care);break;
      }
      result.passed=true;console.log(`Verified exact ${role} and ${result.reads.length} reads`);
    } catch(error){result.failure=String(error.message??error);console.error(`${role}: ${result.failure}`);}
    finally {if(token)await logout(token);await persist();}
  }
  assert.ok(receipt.roles.every(role=>role.passed),'At least one school role failed exact read verification');
  if(process.env.SCHOOL_VERIFY_PIN==='true'){
    const pin=(await readFile(process.env.SCHOOL_SALES_PIN_FILE,'utf8')).trim();assert.match(pin,/^\d{4}$/);
    // Both institution slots must resolve independently to exactly the configured
    // identities; disabled slots never expose a selectable account.
    for(const slot of ['school','coaching']){
      const unlocked=await request('/api/v1/auth/native/sales-demo/unlock/',{method:'POST',body:{pin}});
      assert.equal(unlocked.demos.length,3);
      for(const [demoId,enabled] of [['coaching',true],['school',true],['engineering',false]]){
        const demo=unlocked.demos.find(item=>item.id===demoId);assert.ok(demo);assert.equal(demo.available,enabled);assert.equal(demo.accounts.length,enabled?8:0);
      }
      const configured=catalog.find(item=>item.id===slot),choice=unlocked.demos.find(item=>item.id===slot);
      const role='owner';const account=choice.accounts.find(item=>item.id===role);assert.ok(account);
      const selected=await request('/api/v1/auth/native/sales-demo/login/',{method:'POST',body:{grant:unlocked.grant,demo_id:slot,account_id:account.id}});
      let token=selected.access_token;
      try{
        const manifest=await request('/api/v1/workspace',{token});
        assert.equal(manifest.context.institution_id,configured.institution_id);assert.equal(manifest.context.actor_user_id,configured.accounts.find(item=>item.id===role).user_id);
        receipt.pin.push({slot,account:account.id,exactScope:true,availableSlots:unlocked.demos.filter(item=>item.available).map(item=>item.id)});
      } finally {if(token)await logout(token);}
    }
  }
  receipt.passed=true;
} catch(error){receipt.failure=String(error.message??error);throw error;}
finally {receipt.finishedAt=new Date().toISOString();await persist();}
