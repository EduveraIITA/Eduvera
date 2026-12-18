/* global document, innerWidth */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const origin = new URL(process.env.SALES_DEMO_ORIGIN).origin;
if (origin !== 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app') throw new Error('Refusing to test a different hosted application.');
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-coaching');
const evidence = resolve(process.env.SALES_DEMO_EVIDENCE_DIR ?? '../artifacts/sales-demo-coaching');
const password = (await readFile(join(state,'password'),'utf8')).trim();
const invokerHeaders=process.env.SALES_DEMO_INVOKER_TOKEN_FILE?{'X-Serverless-Authorization':`Bearer ${(await readFile(process.env.SALES_DEMO_INVOKER_TOKEN_FILE,'utf8')).trim()}`}:{};
const foundation = JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
const roleProof = JSON.parse(await readFile(join(state,'role-verification.json'),'utf8'));
const academic = JSON.parse(await readFile(join(state,'academic-results-receipt.json'),'utf8'));
const operations = JSON.parse(await readFile(join(state,'operations-receipt.json'),'utf8'));
const schoolPath=`/api/v1/schools/${foundation.schoolId}`;
const learner=foundation.batches[0].learners[0],otherLearner=foundation.batches[0].learners[1];
const counsellor=foundation.staff.find(person=>person.name==='Kavita Shah');
const playwright = createRequire(process.env.SALES_DEMO_PLAYWRIGHT_PACKAGE)('playwright');
const browser = await playwright.chromium.launch({executablePath:process.env.SALES_DEMO_CHROMIUM,headless:true});
await mkdir(evidence,{recursive:true});
const receiptPath=join(evidence,'hosted-browser-receipt.json');
const requestedRoles=process.env.SALES_DEMO_ROLES?.split(',').filter(Boolean);
if(requestedRoles) for(const role of requestedRoles) assert.ok(roleProof[role],`Unknown demo role ${role}`);
const newReceipt=()=>({origin,schoolId:foundation.schoolId,startedAt:new Date().toISOString(),roles:[],unexpectedRequests:[],anonymousRefused:false});
const receipt=requestedRoles?await readFile(receiptPath,'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return newReceipt();throw error;}):newReceipt();
assert.equal(receipt.origin,origin);assert.equal(receipt.schoolId,foundation.schoolId);
if(requestedRoles) receipt.roles=receipt.roles.filter(row=>!requestedRoles.includes(row.role));
const priorities={
  owner:['/more/setup/institution/campus','/areas/timetable/planning','/areas/insights?scope=institution','/areas/assessments/manage','/areas/people/records','/areas/resources','/areas/facilities','/more/governance'],
  admin:['/areas/timetable/planning','/areas/reports/remarks'],
  teacher:['/areas/attendance/registers','/areas/timetable/schedule','/areas/assessments/assigned',`/areas/messages/assignments?scope=class&class_section_id=${foundation.batches[0].id}`],
  student:['/areas/attendance/records','/areas/timetable/schedule','/areas/assessments/results','/areas/reports/progress','/areas/messages/assignments','/areas/resources?view=mine'],
  parent:['/areas/timetable/schedule','/areas/attendance/records','/areas/assessments/results','/areas/reports/progress','/areas/messages/updates','/areas/messages/assignments'],
  reception:['/areas/in-out/visits','/areas/in-out/operate'],
  ops:['/areas/resources','/areas/facilities','/areas/in-out/visits'],
  counsellor:['/areas/care/concerns','/areas/people/participants'],
};
function surfaces(manifest){return (manifest.areas??[]).flatMap(area=>(area.surfaces??[]).map(surface=>surface.href)).filter(href=>typeof href==='string'&&href.startsWith('/'));}
async function probeDomain(ctx,row) {
  async function read(path, expected=[200]) {
    const response=await ctx.request.get(origin+path);
    row.domainReads.push({path,status:response.status()});
    assert.ok(expected.includes(response.status()),`${row.role} ${path}: ${response.status()}`);
    return response.ok()?await response.json():null;
  }
  const care=`${schoolPath}/restricted-care/cases/${operations.care[0]}/`;
  switch(row.role) {
    case 'owner':
      await read(`${schoolPath}/institution-setup/`);
      await read(`${schoolPath}/governance/workspace/`);
      break;
    case 'admin':
      await read(`${schoolPath}/assessments/${academic.assessments[0].assessmentId}/`);
      break;
    case 'teacher':
      await read(`${schoolPath}/resources/loans/${operations.loans[2]}`);
      await read(`${schoolPath}/assessments/${academic.assessments[0].assessmentId}/`);
      await read(`/api/v1/learning/assignments/?class_section_id=${foundation.batches[0].id}`);
      break;
    case 'student': {
      const assessed=await read(`${schoolPath}/assessments/mine/?person_id=${learner.personId}`);
      const reports=await read(`${schoolPath}/academic-reports/mine/?person_id=${learner.personId}`);
      assert.ok(assessed.results.length&&reports.reports.length,'Own assessment and report missing');
      await read(`${schoolPath}/resources/loans/${operations.loans[0]}`);
      await read(`${schoolPath}/assessments/family/?student_id=${learner.studentId}`);
      await read(`${schoolPath}/academic-reports/family/?student_id=${learner.studentId}`);
      await read(care,[403,404]);
      break;
    }
    case 'parent': {
      const assessed=await read(`${schoolPath}/assessments/family/?student_id=${learner.studentId}`);
      const reports=await read(`${schoolPath}/academic-reports/family/?student_id=${learner.studentId}`);
      assert.ok(assessed.results.length&&reports.reports.length,'Linked learner assessment or report missing');
      await read(`${schoolPath}/assessments/family/?student_id=${otherLearner.studentId}`,[403,404]);
      await read(`${schoolPath}/academic-reports/family/?student_id=${otherLearner.studentId}`,[403,404]);
      await read(care,[403,404]);
      break;
    }
    case 'reception': {
      const visits=`/api/v1/gate/schools/${foundation.schoolId}/visit-arrangements/`;
      const choice=await read(`${visits}options/?person_id=${learner.personId}&contact_person_id=${counsellor.personId}`);
      assert.equal(choice.pagination.page_size,25);
      assert.ok(choice.people.length>25,'Expected selected person beyond paged directory');
      for(const id of [learner.personId,counsellor.personId]) assert.ok(choice.people.some(person=>person.id===id&&person.has_app_access),'Selected exact app identity absent');
      await read(`${visits}${operations.visits[0]}/`);
      break;
    }
    case 'ops':
      await read(`${schoolPath}/resources/loans/${operations.loans[0]}`);
      await read(`${schoolPath}/facilities/repairs/${operations.repairs[2].id}`);
      break;
    case 'counsellor':
      await read(care);
      break;
  }
}
async function capture(page,role,row,route,n){
  await page.goto(origin+route,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>{const t=document.body.innerText.trim();return t.length>20&&!/Loading campus data|Opening your campus|Confirming your campus/u.test(t)},{},{timeout:45000});
  await page.waitForLoadState('networkidle',{timeout:10000}).catch(()=>{});
  await page.waitForTimeout(250);
  const content=await page.evaluate(()=>({text:document.body.innerText,heads:[...document.querySelectorAll('[role=heading],h1,h2')].map(e=>e.textContent),overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}));
  assert.ok(!/Welcome back|Your session could not be confirmed|Something went wrong|Unable to load|This workspace is unavailable/i.test(content.text),`${role} ${route} did not render an authenticated view`);
  const name=`${role}-${String(n).padStart(2,'0')}-${route.split('?')[0].replace(/^\//,'').replaceAll('/','-')}.png`;
  await page.screenshot({path:join(evidence,name),animations:'disabled'});
  row.pages.push({route,landed:new URL(page.url()).pathname,headings:content.heads.slice(0,5),horizontalOverflow:content.overflow,screenshot:name,visibleIssue:/could not (?:be )?load(?:ed)?|could not be confirmed/i.test(content.text)});
  assert.equal(new URL(page.url()).pathname,new URL(route,origin).pathname,`${role} ${route} unexpectedly redirected`);
}
try{
  const context=await browser.newContext({extraHTTPHeaders:invokerHeaders});const anonymous=await context.request.get(origin+'/api/v1/workspace');assert.equal(anonymous.status(),401);receipt.anonymousRefused=true;await context.close();
  for(const [role,expected] of Object.entries(roleProof)){
    if(requestedRoles&&!requestedRoles.includes(role)) continue;
    const ctx=await browser.newContext({viewport:{width:393,height:852},hasTouch:true,locale:'en-IN',colorScheme:'light',extraHTTPHeaders:invokerHeaders});
    await ctx.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin===origin||['data:','blob:'].includes(u.protocol))return route.continue();receipt.unexpectedRequests.push({role,origin:u.origin});return route.abort();});
    const page=await ctx.newPage();page.setDefaultTimeout(45000);const row={role,login:expected.login,pages:[],httpErrors:[],pageErrors:[],domainReads:[],passed:false};receipt.roles.push(row);
    page.on('pageerror',e=>row.pageErrors.push(e.message));
    page.on('response',r=>{const url=new URL(r.url());if(url.pathname.startsWith('/api/')&&r.status()>=400)row.httpErrors.push({path:url.pathname,status:r.status()});});
    try {
      await page.goto(origin,{waitUntil:'domcontentloaded'});
      await page.getByLabel('Email or username',{exact:true}).fill(expected.login);
      await page.getByLabel('Password',{exact:true}).fill(password);
      const manifestRead=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/workspace'&&response.status()===200,{timeout:90000}).catch(error=>error);
      await page.getByRole('button',{name:'Sign in',exact:true}).click();
      await page.waitForFunction(()=>document.body.innerText.includes('Today')&&document.body.innerText.includes('Areas'),{},{timeout:90000});
      const manifestResponse=await manifestRead;if(manifestResponse instanceof Error)throw manifestResponse;
      const manifest=await manifestResponse.json();
      assert.equal(manifest.context.institution_id,foundation.schoolId);assert.equal(manifest.context.actor_user_id,foundation.actorUserIds[role]);
      await probeDomain(ctx,row);
      const allowed=surfaces(manifest);const chosen=priorities[role].map(path=>allowed.find(href=>path.includes('?')?href===path:href.split('?')[0]===path)??(path.startsWith('/more/')?path:null)).filter(Boolean);
      const routes=[...new Set(['/today','/work','/areas','/more',...chosen])];let index=0;
      for(const route of routes) await capture(page,role,row,route,++index);
      assert.equal(row.pageErrors.length,0,`${role} JS page errors`);
      assert.ok(row.pages.every(p=>!p.visibleIssue&&p.horizontalOverflow===0),`${role} visual load/overflow issues`);
      assert.ok(!row.httpErrors.some(e=>e.status>=500),`${role} server errors`);
      row.passed=true;console.log(`${role}: ${row.pages.length} rendered screens`);
    }catch(error){row.failure=String(error.message??error).split('\n')[0];console.log(`${role}: ${row.failure}`);}
    finally{
      // End only this demo browser's session using its own CSRF token.
      const cookies=await ctx.cookies(origin);const csrf=cookies.find(c=>c.name==='csrftoken')?.value;
      if(csrf) await ctx.request.post(origin+'/api/v1/auth/logout/',{headers:{'X-CSRFToken':csrf}}).catch(()=>{});
      await ctx.close();await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n');
    }
  }
  receipt.finishedAt=new Date().toISOString();await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n');
  if(receipt.roles.some(role=>!role.passed))process.exitCode=1;
}finally{await browser.close();}
