import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { IsolatedAppHttp } from '../../test/isolated-app-http.test-support.js';
import { demoLogins as schoolLogins } from './shared.js';
import { demoLogins as coachingLogins } from '../sales-demo-coaching/shared.js';

const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-school');
const coachingState = resolve(process.env.SALES_DEMO_COACHING_STATE_DIR ?? '../.runtime/sales-demo-coaching');
const database = (await readFile(state + '/append-rehearsal-db', 'utf8')).trim();
const address = new URL(process.env.DATABASE_URL ?? '');
assert.equal(address.hostname,'127.0.0.1'); assert.equal(address.pathname,'/'+database);
assert.ok(/^thatcampus_sales_demo_test_\d+$/.test(database),'Only the exact disposable merged rehearsal may be operated');
const school = JSON.parse(await readFile(state+'/foundation.json','utf8'));
const coaching = JSON.parse(await readFile(coachingState+'/foundation.json','utf8'));
const keys=JSON.parse(await readFile(state+'/keys.json','utf8'));
const clockFile=state+'/append-utc-role-clock.txt';
await writeFile(clockFile,'',{mode:0o600});
const app=new IsolatedAppHttp();
const evidence: Array<Record<string,unknown>>=[];
const academics=JSON.parse(await readFile(state+'/academics-receipt.json','utf8'));
const operations=JSON.parse(await readFile(state+'/operations-receipt.json','utf8'));
const layout=JSON.parse(await readFile(state+'/layout-receipt.json','utf8'));
try {
  await app.start(address.toString(),{startupTimeoutMs:90000,salesDemoFixture:{clockFile,cookieSecret:keys.cookieSecret,restrictedCaseKey:keys.restrictedCaseKey}});
  for (const fixture of [
    {name:'school',state:school,other:coaching,logins:schoolLogins,folder:state},
    {name:'coaching',state:coaching,other:school,logins:coachingLogins,folder:coachingState},
  ]){
    const password=(await readFile(fixture.folder+'/password','utf8')).trim();
    for(const [role,email] of Object.entries(fixture.logins)){
      const session=app.session();
      await session.login(email,password,fixture.state.schoolId);
      const manifest=await session.json<{context:{institution_id:string;actor_user_id:string}; areas:{key:string}[]}>('/api/v1/workspace/');
      assert.equal(manifest.context.institution_id,fixture.state.schoolId);
      assert.equal(manifest.context.actor_user_id,fixture.state.actorUserIds[role]);
      const reads: Array<{path:string;status:number;elapsedMs:number}>=[];
      const read=async(path:string,expected=[200])=>{
        const started=performance.now();
        const response=await session.request(path);reads.push({path,status:response.status,elapsedMs:Math.round(performance.now()-started)});
        assert.ok(expected.includes(response.status),`${fixture.name} ${role} GET ${path}: ${response.status}`);
        return response.ok?await response.json() as any:null;
      };
      if(fixture.name==='school'){
        const base=`/api/v1/schools/${school.schoolId}`;
        const learner=school.batches[0].learners[0],other=school.batches[0].learners[1];
        const assessment=academics.assessments.find((item:{examiner:string})=>item.examiner==='teacher');
        const care=`${base}/restricted-care/cases/${operations.care[0]}/`;
        const map=`${base}/campus-scenes/${school.campusId}/published/`;
        if(role==='owner'){
          // Explicitly regress the original 500 on the authenticated principal overview.
          const insights=await read(`${base}/principal-insights/?days=28&threshold=50`);
          assert.ok(insights&&typeof insights==='object');
          console.log('School principal insights 200 in '+reads.at(-1)!.elapsedMs+'ms');
          await read(`${base}/institution-setup/`);
          await read(`${base}/governance/workspace/`);
          await read(`${base}/fees/workspace/`);
          const scene=await read(map);
          assert.equal(scene.scene.version,layout.version);
          assert.equal(scene.scene.document.elements.length,layout.elements);
          await read(`/api/v1/notices/${operations.notices[0]}?scope=responsibility`);
          await read(`${base}/facilities/repairs/${operations.repairs[0].id}`,[403,404]);
        }
        if(role==='admin')await read(`${base}/assessments/${academics.assessments[0].assessmentId}/`);
        if(role==='teacher'){
          await read(`${base}/assessments/${assessment.assessmentId}/`);
          await read(`/api/v1/learning/assignments/?class_section_id=${school.batches[0].id}`);
          await read(`${base}/facilities/repairs/${operations.repairs[0].id}`);
        }
        if(role==='student'||role==='parent'){
          const assessed=await read(`${base}/assessments/family/?student_id=${learner.studentId}`);
          const reports=await read(`${base}/academic-reports/family/?student_id=${learner.studentId}`);
          assert.ok(assessed.results.length>=2&&reports.reports.length>=1,'Published academic records missing');
          const fees=await read(`${base}/fees/workspace/?student_id=${learner.studentId}`);
          assert.ok(fees.invoices?.length,'Linked family fee ledger missing');
          await read(`${base}/assessments/family/?student_id=${other.studentId}`,[403,404]);
          await read(`${base}/academic-reports/family/?student_id=${other.studentId}`,[403,404]);
          await read(`${base}/fees/workspace/?student_id=${other.studentId}`,[403,404]);
          await read(care,[403,404]);
          if(role==='student'){
            const scene=await read(map);assert.equal(scene.scene.version,layout.version);assert.equal(scene.can_edit,false);
            await read(`/api/v1/notices/${operations.notices[0]}?scope=self&student_id=${learner.studentId}`);
          }
        }
        if(role==='reception'){
          const gate=`/api/v1/gate/schools/${school.schoolId}/visit-arrangements/`;
          await read(gate+`${operations.visits[0]}/`);
        }
        if(role==='ops'){
          await read(`${base}/facilities/repairs/${operations.repairs[1].id}`);
          await read(`${base}/resources/loans/${operations.loans[0]}`);
          await read(`${base}/dining/plans/${operations.dining.plan}`);
        }
        if(role==='counsellor')await read(care);
      }
      const foreignCampus=await session.request('/api/v1/auth/active-school/','POST',{school_id:fixture.other.schoolId});
      assert.ok([403,404].includes(foreignCampus.status),`Unauthorised cross-tenant selection unexpectedly returned ${foreignCampus.status}`);
      const logout=await session.request('/api/v1/auth/logout/','POST',{});
      assert.ok(logout.ok,`Logout failed: ${logout.status}`);
      evidence.push({fixture:fixture.name,role,account:email,schoolId:fixture.state.schoolId,areas:manifest.areas.map(area=>area.key),
        actorMatched:true,crossTenantDenied:foreignCampus.status,loggedOut:true,reads});
      console.log(`${fixture.name} ${role}: exact workspace, ${reads.length} reads, cross-tenant denied, signed out`);
      await writeFile('../artifacts/sales-demo-school/append-utc-role-progress.json',JSON.stringify({database,roles:evidence},null,2)+'\n');
    }
  }
  const receipt={database,verifiedRoleCount:evidence.length,roles:evidence};
  await writeFile('../artifacts/sales-demo-school/append-utc-role-proof.json',JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({database,verifiedRoleCount:evidence.length}));
}finally{await app.stop();}
