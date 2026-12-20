import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve,join } from 'node:path';
const dedicated='https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
const origin=new URL(process.env.INSTITUTE_NATIVE_ORIGIN??dedicated).origin;
const candidate=process.env.INSTITUTE_CANDIDATE_ORIGIN;
const local=origin==='http://localhost:8086';
const hosted=origin===dedicated||origin===candidate&&/^https:\/\/[a-z0-9-]+---thatcampus-sales-demo-[a-z0-9-]+(?:\.a\.run\.app|\.asia-south1\.run\.app)$/.test(origin);
assert.ok(local||hosted,'Refuse unrelated origins');
const state=resolve(process.env.SALES_DEMO_STATE_DIR??'.runtime/sales-demo-institute');
const out=resolve(process.env.INSTITUTE_EVIDENCE_DIR??'artifacts/sales-demo-institute/local-final');await mkdir(out,{recursive:true});
const load=async name=>JSON.parse(await readFile(join(state,name),'utf8'));
const [fixture,layout,operations,academics,results,assessmentWork,assignments,finance,catalog]=await Promise.all(['foundation.json','layout-receipt.json','operations-receipt.json','course-state.json','results-receipt.json','assessment-work-receipt.json','assignments-receipt.json','finance-receipt.json','pin-catalog.json'].map(load));
const password=(await readFile(join(state,'password'),'utf8')).trim();
const expectedRelease=process.env.INSTITUTE_EXPECTED_RELEASE;
const engineering=catalog.find(slot=>slot.id==='engineering');assert.equal(engineering.institution_id,fixture.schoolId);assert.equal(engineering.accounts.length,17);
const base=`/api/v1/schools/${fixture.schoolId}`;
const receipt={origin,expectedRelease:expectedRelease??null,startedAt:new Date().toISOString(),roles:[],checks:[],pin:[],status:'running'};
const file=join(out,'native-receipt.json'), save=()=>writeFile(file,JSON.stringify(receipt,null,2)+'\n');
async function req(path,{token,method='GET',body,allowed=[200]}={}){
  const url=new URL(path,origin);assert.equal(url.origin,origin);
  if(method==='POST')assert.ok(['/api/v1/auth/native/login/','/api/v1/auth/native/logout/','/api/v1/auth/native/sales-demo/unlock/','/api/v1/auth/native/sales-demo/login/'].includes(path));
  const start=Date.now();const response=await fetch(url,{method,redirect:'manual',headers:{...(token?{authorization:`Bearer ${token}`} : {}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(90000)});
  receipt.checks.push({method,path,status:response.status,durationMs:Date.now()-start});assert.ok(allowed.includes(response.status),`${method} ${path}: ${response.status}`);
  return response.status===204||!response.ok?null:response.json();
}
const logout=token=>req('/api/v1/auth/native/logout/',{token,method:'POST',allowed:[204]});
const roleCampus=role=>fixture.campuses.find(c=>c.key===(role.startsWith('jk_')?'JK':role.startsWith('up_')?'UP':'TN'));
const roleFor=(campus,kind)=>campus.key==='TN'?kind:`${campus.key.toLowerCase()}_${kind}`;
const showcaseRoles=engineering.accounts.map(account=>account.id);
const pendingRoles=process.env.INSTITUTE_NATIVE_ROLES?.split(',')??[...showcaseRoles,...Object.keys(fixture.actorUserIds).filter(role=>!showcaseRoles.includes(role))];
for(const role of pendingRoles)assert.ok(fixture.actorUserIds[role]);
try{
  if(hosted){assert.match(expectedRelease??'',/^[a-f0-9]{40}$/);assert.equal((await req('/releasez')).release_sha,expectedRelease);assert.equal((await req('/readyz')).status,'ready');assert.equal((await req('/api/v1/auth/sales-demo-config/')).enabled,true);}
  await req('/api/v1/workspace',{allowed:[401]});
  let grant,grantExpiresAt=0,pin,lastSelectionAt=0;
  async function unlock(){
    const unlocked=await req('/api/v1/auth/native/sales-demo/unlock/',{method:'POST',body:{pin}});
    assert.equal(unlocked.demos.length,3);
    for(const slot of catalog){const actual=unlocked.demos.find(value=>value.id===slot.id);assert.ok(actual?.available);assert.deepEqual(actual.accounts.map(a=>a.id).sort(),slot.accounts.map(a=>a.id).sort());}
    grant=unlocked.grant;grantExpiresAt=Date.parse(unlocked.expires_at);
    assert.ok(grantExpiresAt>Date.now());
    receipt.pin.push({check:'all three exact catalogues available',counts:unlocked.demos.map(d=>({id:d.id,accounts:d.accounts.length}))});
  }
  async function select(demo_id,account_id){
    // Web and native share ten selections per minute. A fast regression tour
    // must respect that production budget instead of weakening the limiter.
    const wait=7000-(Date.now()-lastSelectionAt);
    if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
    if(grantExpiresAt-Date.now()<30000)await unlock();
    lastSelectionAt=Date.now();
    return req('/api/v1/auth/native/sales-demo/login/',{method:'POST',body:{grant,demo_id,account_id}});
  }
  if(hosted&&process.env.INSTITUTE_PIN_FILE){
    pin=(await readFile(process.env.INSTITUTE_PIN_FILE,'utf8')).trim();assert.match(pin,/^\d{4}$/);
    await unlock();
    for(const slot of process.env.INSTITUTE_VERIFY_RETAINED_SLOTS==='false'?[]:catalog.filter(value=>value.id!=='engineering')){
      const auth=await select(slot.id,'owner');
      try{
        const manifest=await req('/api/v1/workspace',{token:auth.access_token});
        assert.equal(manifest.context.institution_id,slot.institution_id);
        assert.equal(manifest.context.actor_user_id,slot.accounts.find(value=>value.id==='owner').user_id);
        receipt.pin.push({check:'retained demonstration owner',slot:slot.id,exactScope:true});
      }finally{await logout(auth.access_token);}
    }
  }
  for(const role of pendingRoles){
    const row={role,passed:false},campus=roleCampus(role);receipt.roles.push(row);let token;
    try{
      const account=engineering.accounts.find(item=>item.id===role);
      // The PIN grant is transport/client/catalogue-bound and short-lived.
      // Use direct named credentials for remaining faculty and exact role
      // selections for the designated demo accounts when a grant is present.
      let auth;
      if(grant&&account){
        auth=await select('engineering',role);row.pinSelection=true;
      }else{
        auth=await req('/api/v1/auth/native/login/',{method:'POST',body:{identifier:role==='owner'?'di@thatcampus.com':`di_${role}`,password}});row.directLogin=true;
      }
      assert.equal(auth.user.id,fixture.actorUserIds[role]);assert.equal(auth.token_type,'Bearer');token=auth.access_token;
      const read=(path,allowed)=>req(path,{token,...(allowed?{allowed}:{})});
      const manifest=await read('/api/v1/workspace');assert.equal(manifest.context.actor_user_id,fixture.actorUserIds[role]);assert.equal(manifest.context.institution_id,fixture.schoolId);row.areas=manifest.areas.map(a=>a.key);row.today=Object.fromEntries(Object.entries(manifest.today??{}).filter(([,value])=>Array.isArray(value)).map(([key,value])=>[key,value.length]));row.work=manifest.work?.counts??null;
      if(role==='owner'){
        for(const site of fixture.campuses){
          const map=await read(`${base}/campus-scenes/${site.id}/published/`);const expected=layout.campuses.find(item=>item.campusId===site.id);assert.equal(map.scene.version,expected.version);assert.equal(map.places.length,59);assert.equal(map.scene.document.elements.length,expected.elements);
          const live=await read(`${base}/campus-view/operations?campus_id=${site.id}`);assert.equal(live.campus_id,site.id);assert.equal(live.assets.length,expected.operationalAssets);assert.deepEqual(live.publication,{id:map.scene.id,version:map.scene.version});
          for(const layer of ['classes','events','maintenance','assets'])assert.equal(live.layer_status[layer].state,'current',`${site.key} ${layer} layer unavailable`);
        }
        const p=await read('/api/v1/learning/offerings/programmes/?include_intake=1');assert.equal(p.programmes.length,3);
        await read(`${base}/governance/workspace/`);
        const ledger=await read(`${base}/fees/?limit=100`);assert.equal(Number(ledger.totals.invoices),finance.invoices);assert.equal(Number(ledger.totals.outstanding),finance.outstandingPaise);
        for(const slot of catalog.filter(item=>item.id!=='engineering'))await read(`/api/v1/schools/${slot.institution_id}/institution-setup/`,[403,404]);
      }else if(role.endsWith('student')){
        const intake=campus.intakes.find(item=>item.learners.some(person=>person.userId===fixture.actorUserIds[role]));assert.ok(intake);
        const person=intake.learners.find(item=>item.userId===fixture.actorUserIds[role]);const other=intake.learners.find(item=>item.personId!==person.personId);
        const course=academics.find(item=>item.intakeId===intake.id&&item.code==='CSE101');assert.ok(course);
        const ownCourse=await read(`/api/v1/learning/offerings/${course.offeringId}/`);assert.equal(ownCourse.own_enrollment.person_id,person.personId);
        const report=await read(`${base}/academic-reports/mine/?person_id=${person.personId}`);assert.ok(report.reports.length);assert.equal(report.learner.student_id,null);
        const marks=await read(`${base}/assessments/mine/?person_id=${person.personId}`);assert.ok(marks.results.length>=5);
        await read(`${base}/academic-reports/mine/?person_id=${other.personId}`,[403,404]);
        const unrelated=academics.find(item=>item.campus!==campus.key);await read(`/api/v1/learning/offerings/${unrelated.offeringId}/`,[403,404]);
        // The published viewer requests these together. The overlapping
        // materializations previously deadlocked under the real college load.
        const [map,personal]=await Promise.all([read(`${base}/campus-view/operations?campus_id=${campus.id}`),read(`${base}/campus-view/mine?campus_id=${campus.id}`)]);
        assert.equal(map.managed_issues,undefined);assert.equal(map.layer_status.classes.state,'current');assert.equal(map.layer_status.events.state,'current');
        assert.equal(personal.campus_id,campus.id);assert.ok(personal.destinations.length>0);
        const repair=operations.repairs.find(item=>item.campus===campus.key);await read(`${base}/facilities/repairs/${repair.learnerVerification}`);await read(`${base}/facilities/repairs/${repair.records[0].id}`,[403,404]);
        await read(`${base}/resources/loans/${operations.loans.find(item=>item.campus===campus.key).loanIds[0]}`);
        const stay=operations.accommodation.find(item=>item.campus===campus.key).stays.find(item=>item.personId===person.personId);assert.ok(stay);await read(`${base}/facilities/accommodation/stays/${stay.id}`);
        await read(`${base}/restricted-care/cases/${operations.care.caseIds[0]}/`,[403,404]);
      }else if(role.endsWith('teacher')){
        const course=academics.find(item=>item.role===role&&item.code==='CSE101');assert.ok(course);
        const detail=await read(`/api/v1/learning/offerings/${course.offeringId}/`);assert.equal(detail.can_publish,true);assert.equal(detail.enrollments.length,30);
        const marking=assessmentWork.receipts.find(item=>item.campus===campus.key&&item.state==='marking');const assessment=await read(`${base}/assessments/${marking.assessmentId}/`);assert.equal(assessment.results.filter(item=>item.outcome==='scored').length,5);
        const work=await read(`/api/v1/learning/assignments/?offering_id=${course.offeringId}`);assert.ok(work.items.length>=3);
        await read(`${base}/resources/loans/${operations.loans.find(item=>item.campus===campus.key).loanIds[2]}`);
      }else if(role.endsWith('admin')){
        const exam=assessmentWork.receipts.find(item=>item.campus===campus.key&&item.state==='ready');const details=await read(`${base}/assessments/${exam.assessmentId}/sitting/`);assert.equal(details.sitting.state,'ready');assert.equal(details.candidates.length,30);
      }else if(role.endsWith('ops')){
        const data=operations.repairs.find(item=>item.campus===campus.key);for(const record of data.records){const detail=await read(`${base}/facilities/repairs/${record.id}`);assert.equal(detail.state,record.state);}
        await read(`${base}/resources/loans/${operations.loans.find(item=>item.campus===campus.key).loanIds[1]}`);
      }else if(role==='counsellor')await read(`${base}/restricted-care/cases/${operations.care.caseIds[0]}/`);
      else if(role==='accounts'){const ledger=await read(`${base}/fees/?limit=100`);assert.equal(Number(ledger.totals.invoices),finance.invoices);}
      else if(role==='warden'){const stay=operations.accommodation[0].stays[0];await read(`${base}/facilities/accommodation/stays/${stay.id}`);}
      else if(role==='reception'){const visit=operations.visits[0].upcoming[0];await read(`/api/v1/gate/schools/${fixture.schoolId}/visit-arrangements/${visit}/`);}
      row.passed=true;
    }finally{if(token)await logout(token);await save();}
    console.log('Verified',role);
  }
  receipt.status='passed';
}catch(error){receipt.status='failed';receipt.failure=String(error.message).split('\n')[0];console.error(error.stack);process.exitCode=1;}
finally{receipt.finishedAt=new Date().toISOString();await save();}
