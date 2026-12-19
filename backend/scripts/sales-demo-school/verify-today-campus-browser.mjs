import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const origin = process.env.TODAY_CAMPUS_ORIGIN ?? 'http://localhost:8086';
const live = origin === 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
assert.ok(origin === 'http://localhost:8086' || live, 'Only the isolated school fixture or dedicated sales service');
if(live){const expected=process.env.SCHOOL_SALES_EXPECTED_RELEASE;assert.match(expected??'',/^[0-9a-f]{40}$/);const response=await fetch(origin+'/releasez');assert.equal(response.status,200);assert.equal((await response.json()).release_sha,expected);}
const state=resolve('.runtime/sales-demo-school'), evidence=resolve(process.env.TODAY_CAMPUS_EVIDENCE??'artifacts/today-campus-live/local');
const foundation=JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
const password=(await readFile(join(state,'password'),'utf8')).trim();
const playwright=createRequire(process.env.SCHOOL_SALES_PLAYWRIGHT_PACKAGE??'/Users/abhishekyadav/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')('playwright');
const browser=await playwright.chromium.launch({executablePath:process.env.SCHOOL_SALES_CHROME_EXECUTABLE??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
await mkdir(evidence,{recursive:true});
const result={origin,startedAt:new Date().toISOString(),screens:[],roles:[],errors:[],apiErrors:[],unexpectedRequests:[],unexpectedMutations:[],passed:false};
const base=`/api/v1/schools/${foundation.schoolId}`;
const mode=process.env.TODAY_CAMPUS_ROLES?.split(',')??['owner','teacher','student'];
function button(page,name){return page.getByRole('button',{name,exact:true});}
async function save(page,name){
 await page.screenshot({path:join(evidence,`${name}.png`),animations:'disabled'});
 const info=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,canvases:[...document.querySelectorAll('canvas')].map(c=>({width:Math.round(c.getBoundingClientRect().width),height:Math.round(c.getBoundingClientRect().height)})).filter(c=>c.width>0&&c.height>0)}));
 assert.ok(info.overflow<=0,'horizontal overflow');result.screens.push({name,viewport:page.viewportSize(),...info});console.log('Captured',name);
}
async function visibleCanvas(page){await page.getByLabel('Live campus overview',{exact:true}).waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>{const b=c.getBoundingClientRect();return b.width>100&&b.height>70&&b.y+b.height>0&&b.y<innerHeight;}));await page.getByText(/Updated |Some updates unavailable/).first().waitFor({timeout:45000});}
async function gesture(page,ctx,down){
 const touch=await ctx.newCDPSession(page);const x=Math.round(page.viewportSize().width*.53), start=down?190:410,end=down?670:100;
 await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:start}]});
 for(let i=1;i<=12;i++){await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:Math.round(start+(end-start)*i/12)}]});await page.waitForTimeout(20);}
 await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(400);await touch.detach();
}
for(const role of mode){const ctx=await browser.newContext({viewport:{width:393,height:852},hasTouch:true,isMobile:true,locale:'en-IN',colorScheme:role==='student'?'dark':'light'});let page;
 try{
  await ctx.route('**/*',route=>{const req=route.request(),url=new URL(req.url()),method=req.method();if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol)){result.unexpectedRequests.push(url.origin);return route.abort();}if(url.pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(method)&&!['/api/v1/auth/login/','/api/v1/auth/login','/api/v1/auth/logout/','/api/v1/auth/logout','/api/v1/auth/active-school/'].includes(url.pathname)){result.unexpectedMutations.push({method,path:url.pathname});return route.abort();}return route.continue();});
  page=await ctx.newPage();page.setDefaultTimeout(60000);page.on('pageerror',e=>result.errors.push(e.message));page.on('response',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/')&&r.status()>=400)result.apiErrors.push({role,path:u.pathname,status:r.status()});});
  let publicationReads=0, operationReads=0;page.on('request',r=>{const u=new URL(r.url());if(u.pathname.endsWith('/published/'))publicationReads++;if(u.pathname.endsWith('/campus-view/operations'))operationReads++;});
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  if(live){await button(page,'Use account credentials').click();}
  await page.getByLabel('Email or username',{exact:true}).fill(role==='owner'?'ds@thatcampus.com':`ds_${role}`);await page.getByLabel('Password',{exact:true}).fill(password);
  const manifestRead=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/workspace'&&r.status()===200);
  await button(page,'Sign in').click();const manifest=await (await manifestRead).json();assert.equal(manifest.context.institution_id,foundation.schoolId);assert.equal(manifest.context.actor_user_id,foundation.actorUserIds[role]);
  await page.getByRole('link',{name:'Today',exact:true}).click();await page.getByRole('heading',{name:'Today',exact:true}).waitFor();await button(page,'Reveal campus map').waitFor();await page.waitForTimeout(600);
  const before={publicationReads,operationReads};assert.equal(operationReads,0,'hidden preview must not load operations');assert.equal(await page.locator('canvas').count(),0,'hidden map must not mount');await save(page,`${role}-today-hidden-mobile`);
  if(role==='owner'){
   await gesture(page,ctx,true);await visibleCanvas(page);await save(page,'owner-revealed-by-swipe-mobile');
   await gesture(page,ctx,false);await button(page,'Reveal campus map').waitFor();await page.waitForTimeout(450);assert.equal(await page.locator('canvas').count(),0,'upward swipe hides the canvas');await save(page,'owner-hidden-by-swipe-mobile');
  }
  // Explicit assistive input opens exactly the same reveal.
  await button(page,'Reveal campus map').click();await visibleCanvas(page);await save(page,`${role}-today-live-mobile`);
  const items=page.getByRole('button',{name:/^Show (Needs attention|Scheduled now|Upcoming) ·/});const count=await items.count();
  if(count){await items.first().click();await page.getByRole('button',{name:/^Open /}).filter({hasText:/./}).count();await save(page,`${role}-marker-detail-mobile`);}
  const opsResponse=await ctx.request.get(`${origin}${base}/campus-view/operations?campus_id=${foundation.campusId}`);assert.equal(opsResponse.status(),200);const ops=await opsResponse.json();assert.equal(ops.school_id,foundation.schoolId);assert.equal(ops.campus_id,foundation.campusId);assert.equal(ops.publication.version,5);
  const managerIssues=ops.managed_issues??[], managerCount=managerIssues.reduce((sum,item)=>sum+item.open_reports,0);
  for(const issue of managerIssues)assert.deepEqual(Object.keys(issue).sort(),['awaiting_verification','holding_id','open_reports','space_id','urgent_reports']);
  if(role==='owner')assert.ok(managerCount>=3,'manager should see mapped open issue summaries');
  if(role==='ops')assert.ok(ops.activities.some(item=>item.layer==='maintenance'),'ops should see exact assigned repair activity');
  if(role==='student'||role==='parent')assert.equal(managerCount,0,'family must not see manager summary');
  if(role==='owner'){
   await page.setViewportSize({width:1280,height:800});await page.waitForTimeout(600);await visibleCanvas(page);await save(page,'owner-today-live-desktop');
   await button(page,'Hide campus map').first().click();await button(page,'Reveal campus map').waitFor();await page.waitForTimeout(450);assert.equal(await page.locator('canvas').count(),0);await save(page,'owner-today-hidden-desktop');
   await page.mouse.move(750,210);await page.mouse.wheel(0,-520);await visibleCanvas(page);await save(page,'owner-revealed-by-wheel-desktop');
   await button(page,'Open full campus map').click();await button(page,'Find a place').waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>c.getBoundingClientRect().height>150));await save(page,'owner-full-live-map-desktop');
   if(!(await page.getByText('Live activity records',{exact:true}).isVisible()))await button(page,'Map tools').click();await page.getByText('Live activity records',{exact:true}).waitFor();await save(page,'owner-full-live-layer-desktop');
  }
  result.roles.push({role,identity:true,before,publicationReads,operationReads,accessibleMarkerChoices:count,layerStatus:ops.layer_status,activityCount:ops.activities.length,managerIssueCount:managerCount,maintenanceCount:ops.activities.filter(item=>item.layer==='maintenance').length});
 }catch(error){result.errors.push(`${role}: ${String(error.message??error).split('\n')[0]}`);console.error(result.errors.at(-1));if(page)await page.screenshot({path:join(evidence,`${role}-failure.png`)}).catch(()=>{});process.exitCode=1;break;}
 finally{const cookies=await ctx.cookies(origin);const csrf=cookies.find(c=>c.name==='csrftoken')?.value;if(csrf)await ctx.request.post(origin+'/api/v1/auth/logout/',{headers:{'X-CSRFToken':csrf}}).catch(()=>{});await ctx.close();}
}
result.finishedAt=new Date().toISOString();result.passed=!result.errors.length&&!result.unexpectedRequests.length&&!result.unexpectedMutations.length&&!result.apiErrors.some(e=>e.status>=500)&&result.roles.length===mode.length;
await writeFile(join(evidence,'receipt.json'),JSON.stringify(result,null,2)+'\n');await browser.close();if(!result.passed)process.exitCode=1;
