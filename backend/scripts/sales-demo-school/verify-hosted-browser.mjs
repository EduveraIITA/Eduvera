import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
const origin=process.env.SCHOOL_SALES_ORIGIN;
assert.equal(origin,'https://thatcampus-sales-demo-367469594690.asia-south1.run.app');
const pinFile=process.env.SCHOOL_SALES_PIN_FILE;if(!process.env.SCHOOL_SALES_CATALOG_FILE)throw Error('A private approved catalogue file is required');if(!pinFile)throw Error('A private PIN file is required');
const pin=(await readFile(pinFile,'utf8')).trim();assert.match(pin,/^\d{4}$/);
const expectedRelease=process.env.SCHOOL_SALES_EXPECTED_RELEASE;assert.match(expectedRelease??'',/^[a-f0-9]{40}$/);
const root=fileURLToPath(new URL('../../../',import.meta.url));
const state=resolve(process.env.SCHOOL_SALES_STATE_DIR??join(root,'.runtime/sales-demo-school'));
const out=resolve(process.env.SCHOOL_SALES_EVIDENCE_DIR??join(root,'artifacts/sales-demo-school/live'));
const foundation=JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
const ops=JSON.parse(await readFile(join(state,'operations-receipt.json'),'utf8'));
const playwright=createRequire(process.env.SCHOOL_SALES_PLAYWRIGHT_PACKAGE??'/Users/abhishekyadav/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')('playwright');
const browser=await playwright.chromium.launch({executablePath:process.env.SCHOOL_SALES_CHROME_EXECUTABLE??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
await mkdir(out,{recursive:true});
const receipt={origin,roles:[],unexpectedRequests:[],unexpectedMutations:[],startedAt:new Date().toISOString()};
const allowedAuth=new Set(['/api/v1/auth/sales-demo/unlock/','/api/v1/auth/sales-demo/login/','/api/v1/auth/logout/','/api/v1/auth/logout']);
const roles=(process.env.SCHOOL_SALES_ROLES??'owner,teacher,parent,student').split(',');
assert.ok(roles.length<=4&&new Set(roles).size===roles.length&&roles.every(role=>['owner','teacher','student','parent'].includes(role)), 'Hosted sign-in budget permits four representative school roles');
const catalogue=JSON.parse(await readFile(process.env.SCHOOL_SALES_CATALOG_FILE,'utf8'));
const selected=catalogue.find(d=>d.id==='school');assert.ok(selected&&selected.institution_id===foundation.schoolId&&selected.accounts.length===8);
const expectedAccounts=selected.accounts.map(({id,label,role})=>({id,label,role}));
const coachingAccounts=catalogue.find(d=>d.id==='coaching')?.accounts.map(({id,label,role})=>({id,label,role}));assert.equal(coachingAccounts.length,8);
const accountButton=(page,label)=>page.getByRole('button',{name:new RegExp('^'+label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:,|$)')});
async function roleCheck(role){
 const row={role,screens:[],errors:[],apiErrors:[]};receipt.roles.push(row);
 const ctx=await browser.newContext({viewport:{width:393,height:852},hasTouch:true,locale:'en-IN',colorScheme:'light',serviceWorkers:'block'});
 await ctx.route('**/*',r=>{const req=r.request(),u=new URL(req.url());if(['data:','blob:'].includes(u.protocol))return r.continue();if(u.origin!==origin){receipt.unexpectedRequests.push({role,origin:u.origin});return r.abort();}if(!['GET','HEAD','OPTIONS'].includes(req.method())&&!(req.method()==='POST'&&allowedAuth.has(u.pathname))){receipt.unexpectedMutations.push({role,path:u.pathname,method:req.method()});return r.abort();}return r.continue()});
 const page=await ctx.newPage();page.on('pageerror',e=>row.errors.push(e.message));page.on('response',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/')&&r.status()>=400)row.apiErrors.push({path:u.pathname,status:r.status()});});
 const save=async(name)=>{await page.waitForTimeout(300);const file=`workspace-${role}-${name}.png`,overflow=await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-innerWidth));assert.equal(overflow,0);await page.screenshot({path:join(out,file),animations:'disabled'});row.screens.push({file,viewport:page.viewportSize(),overflow,text:(await page.locator('body').innerText()).slice(0,4000)});};
 try{
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded',timeout:90000});
  const field=page.getByLabel('Sales PIN',{exact:true});await field.waitFor({timeout:60000});assert.equal(await field.inputValue(),'');
  if(role==='owner')await save('pin-entry');
  const unlockRead=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/auth/sales-demo/unlock/'&&r.request().method()==='POST',{timeout:30000});
  await field.fill(pin);await page.getByRole('button',{name:'Continue',exact:true}).click();
  const unlocked=await unlockRead;assert.equal(unlocked.status(),200);const response=await unlocked.json();
  assert.equal(response.demos.length,3);const schoolDemo=response.demos.find(d=>d.id==='school'),coachingDemo=response.demos.find(d=>d.id==='coaching'),futureDemo=response.demos.find(d=>d.id==='engineering');
  assert.ok(schoolDemo.available&&coachingDemo.available&&!futureDemo.available);
  assert.deepEqual(schoolDemo.accounts,expectedAccounts);assert.deepEqual(coachingDemo.accounts,coachingAccounts);assert.deepEqual(futureDemo.accounts,[]);
  row.catalogue=response.demos.map(d=>({id:d.id,label:d.label,available:d.available,accounts:d.accounts}));
  await page.getByText('Choose a demo',{exact:true}).waitFor({timeout:60000});
  const coaching=page.getByRole('button',{name:/^Coaching centre(?:,|$)/i});
  const school=page.getByRole('button',{name:/^School(?:,|$)/i});
  const future=page.getByRole('button',{name:/^Engineering institute(?:,|$)/i});
  assert.equal(await coaching.isDisabled(),false);assert.equal(await school.isDisabled(),false);assert.equal(await future.isDisabled(),true);
  if(role==='owner')await save('demonstration-chooser');
  await school.click();await page.getByText('Choose an account',{exact:true}).waitFor({timeout:60000});
  const unlockPayload = await page.evaluate(()=>document.body.innerText);
  assert.ok(unlockPayload.includes('Nirvaan Grove') || unlockPayload.includes('School'));
  // The account labels are fixed by the server's approved catalogue. Match the
  // ordinary account identity and validate returned actor/institution below.
  const account=selected.accounts.find(a=>a.id===role);assert.ok(account&&account.user_id===foundation.actorUserIds[role]);
  for(const choice of expectedAccounts)assert.equal(await accountButton(page,choice.label).count(),1);
  const control=accountButton(page,account.label);await control.waitFor();
  if(role==='owner')await save('school-accounts');
  await control.click();
  await page.waitForFunction(()=>document.body.innerText.includes('Today')&&document.body.innerText.includes('Areas'),{},{timeout:60000});
  const res=await ctx.request.get(origin+'/api/v1/workspace');assert.equal(res.status(),200);const m=await res.json();
  assert.equal(m.context.institution_id,foundation.schoolId);assert.equal(m.context.actor_user_id,foundation.actorUserIds[role]);assert.equal(m.work.coverage,'complete');assert.equal(m.work.items.length,m.work.total);
  const expectedNotice=role==='student'?ops.notices[0]:role==='parent'?ops.notices[2]:ops.notices[3];
  const notice=m.work.items.find(i=>i.href.includes(expectedNotice));assert.ok(notice,'Exact outstanding school acknowledgement absent from Work');
  row.manifest={date:m.context.local_date,work:m.work.total,priority:m.today.priority_ids.length,now:m.today.now.length,next:m.today.next.length,notice:notice.title,coverage:m.work.coverage,workItems:m.work.items.map(i=>({title:i.title,direction:i.direction,href:i.href})),areas:m.areas.map(a=>a.key)};
  for(const view of ['today','work']){
   await page.goto(origin+'/'+view,{waitUntil:'domcontentloaded'});
   if(view==='today')await page.getByText(/Current as of/).first().waitFor({timeout:40000});else await page.getByRole('button',{name:/Needs me/}).first().waitFor({timeout:40000});
   await save(`${view}-mobile`);
   if(['owner','teacher','student','parent'].includes(role)){await page.setViewportSize({width:1280,height:800});await save(`${view}-desktop`);await page.setViewportSize({width:393,height:852});}
  }
  row.passed=row.errors.length===0&&row.apiErrors.length===0;
 }catch(error){row.failure=String(error.message??error).split('\n')[0];row.passed=false;await page.screenshot({path:join(out,`workspace-${role}-failure.png`)}).catch(()=>undefined);}
 finally{const csrf=(await ctx.cookies(origin)).find(c=>c.name==='csrftoken')?.value;if(csrf)row.logout=(await ctx.request.post(origin+'/api/v1/auth/logout/',{headers:{'X-CSRFToken':csrf}}).catch(()=>null))?.status();await ctx.close();await writeFile(join(out,'workspace-browser-receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(role,row.passed?'passed':row.failure??JSON.stringify(row.apiErrors),row.manifest?`${row.manifest.work} work/${row.manifest.now} now/${row.manifest.next} next`:'');}
}
try{const release=await browser.newContext({serviceWorkers:'block'});try{const response=await release.request.get(origin+'/releasez');assert.equal(response.status(),200);const value=await response.json();assert.equal(value.release_sha,expectedRelease);receipt.release=value.release_sha;}finally{await release.close();}for(const role of roles)await roleCheck(role);}finally{await browser.close();receipt.finishedAt=new Date().toISOString();await writeFile(join(out,'workspace-browser-receipt.json'),JSON.stringify(receipt,null,2)+'\n');}assert.equal(receipt.roles.length,roles.length);assert.ok(receipt.roles.every(r=>r.passed&&r.logout===204));assert.deepEqual(receipt.unexpectedRequests,[]);assert.deepEqual(receipt.unexpectedMutations,[]);
