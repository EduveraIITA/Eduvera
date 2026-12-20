import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve,join } from 'node:path';

const origin=process.env.INSTITUTE_BROWSER_ORIGIN??'http://localhost:8086';
assert.ok(['http://localhost:8086','https://thatcampus-sales-demo-367469594690.asia-south1.run.app'].includes(origin));
const state=resolve(process.env.SALES_DEMO_STATE_DIR??'.runtime/sales-demo-institute');
const out=resolve(process.env.INSTITUTE_EVIDENCE_DIR??'artifacts/sales-demo-institute/local');await mkdir(out,{recursive:true});
const fixture=JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
const layout=JSON.parse(await readFile(join(state,'layout-receipt.json'),'utf8'));
const assessmentWork=JSON.parse(await readFile(join(state,'assessment-work-receipt.json'),'utf8'));
const catalogue=JSON.parse(await readFile(join(state,'pin-catalog.json'),'utf8'));
const password=(await readFile(join(state,'password'),'utf8')).trim();
const pinFile=process.env.INSTITUTE_PIN_FILE;
const expectedRelease=process.env.INSTITUTE_EXPECTED_RELEASE;
const liveSmoke=origin.startsWith('https:')&&process.env.INSTITUTE_BROWSER_LIVE_SMOKE==='true';
if(origin.startsWith('https:')){
  assert.match(expectedRelease??'',/^[a-f0-9]{40}$/);
  const version=await fetch(`${origin}/releasez`);assert.equal(version.status,200);assert.equal((await version.json()).release_sha,expectedRelease);
}
const pw=createRequire(process.env.INSTITUTE_PLAYWRIGHT_PACKAGE??'/Users/abhishekyadav/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')('playwright');
const browser=await pw.chromium.launch({executablePath:process.env.INSTITUTE_CHROME_EXECUTABLE??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const report={origin,expectedRelease:expectedRelease??null,coverage:liveSmoke?'hosted-representative-smoke':'complete-three-campus-walkthrough',startedAt:new Date().toISOString(),screens:[],checks:[],errors:[],apiErrors:[],unexpectedOrigins:[],unexpectedMutations:[],logouts:[],status:'running'};
const reportPath=join(out,'browser-receipt.json');
const write=()=>writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
const base=`/api/v1/schools/${fixture.schoolId}`;
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'}).first();
const heading=(p,name)=>p.getByRole('heading',{name,exact:typeof name==='string'}).first();
async function openRole(role,phone=true){
  const context=await browser.newContext({viewport:phone?{width:393,height:852}:{width:1280,height:800},hasTouch:phone,isMobile:phone,locale:'en-IN',colorScheme:'light'});
  await context.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin&&!['blob:','data:'].includes(url.protocol)){report.unexpectedOrigins.push(url.origin);return route.abort();}
    const auth=['/api/v1/auth/login','/api/v1/auth/login/','/api/v1/auth/active-school/','/api/v1/auth/logout','/api/v1/auth/logout/','/api/v1/auth/sales-demo/unlock/','/api/v1/auth/sales-demo/login/'];
    if(url.pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(request.method())&&!auth.includes(url.pathname)){report.unexpectedMutations.push({method:request.method(),path:url.pathname});return route.abort();}
    return route.continue();
  });
  const page=await context.newPage();page.setDefaultTimeout(90000);
  page.on('pageerror',error=>report.errors.push({role,message:error.message}));
  page.on('response',response=>{const path=new URL(response.url()).pathname;if(path.startsWith('/api/')&&response.status()>=400)report.apiErrors.push({role,path:new URL(response.url()).pathname+new URL(response.url()).search,status:response.status()});});
  await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  let submit;
  if(origin.startsWith('https:')&&pinFile){
    const pin=(await readFile(pinFile,'utf8')).trim();assert.match(pin,/^\d{4}$/);
    const field=page.getByLabel('Sales PIN',{exact:true});await field.waitFor();
    if(role==='owner')await capture(page,'sales-pin-entry');
    const unlock=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/auth/sales-demo/unlock/'&&response.status()===200);
    await field.fill(pin);await button(page,'Continue').click();const payload=await (await unlock).json();
    assert.equal(payload.demos.length,3);
    for(const slot of catalogue){const actual=payload.demos.find(value=>value.id===slot.id);assert.ok(actual?.available);assert.deepEqual(actual.accounts.map(a=>a.id).sort(),slot.accounts.map(a=>a.id).sort());}
    await page.getByText('Choose a demo',{exact:true}).waitFor();
    for(const label of ['Coaching centre','School','Engineering institute'])assert.equal(await button(page,new RegExp('^'+label+'(?:,|$)','i')).isDisabled(),false);
    if(role==='owner')await capture(page,'three-demo-chooser');
    await button(page,/^Engineering institute(?:,|$)/i).click();await page.getByText('Choose an account',{exact:true}).waitFor();
    const selection=catalogue.find(item=>item.id==='engineering');
    for(const account of selection.accounts)assert.equal(await page.getByRole('button',{name:new RegExp('^'+escape(account.label)+'(?:,|$)')}).count(),1);
    if(role==='owner')await capture(page,'engineering-account-chooser');
    submit=button(page,new RegExp('^'+escape(selection.accounts.find(account=>account.id===role).label)+'(?:,|$)'));
  }else{
    const direct=button(page,'Use account credentials');if(origin.startsWith('https:'))await direct.waitFor();if(await direct.isVisible())await direct.click();
    const identifier=role==='owner'?'di@thatcampus.com':`di_${role}@thatcampus.com`;
    await page.getByLabel('Email or username',{exact:true}).fill(identifier);await page.getByLabel('Password',{exact:true}).fill(password);
    submit=button(page,'Sign in');
  }
  const pending=page.waitForResponse(response=>new URL(response.url()).pathname.replace(/\/$/,'')==='/api/v1/workspace'&&response.status()===200,{timeout:90000});
  await submit.click();const response=await pending;const manifest=await response.json();
  assert.equal(manifest.context.institution_id,fixture.schoolId);assert.equal(manifest.context.actor_user_id,fixture.actorUserIds[role]);
  report.checks.push({role,check:'exact sign in and workspace',areas:manifest.areas.map(item=>item.key),today:Object.fromEntries(Object.entries(manifest.today??{}).filter(([,value])=>Array.isArray(value)).map(([key,value])=>[key,value.length])),work:manifest.work?.counts??null});
  return {role,context,page,manifest};
}
async function logout(session){
  const cookies=await session.context.cookies(origin),csrf=cookies.find(c=>c.name==='csrftoken')?.value;
  const result=csrf?await session.context.request.post(`${origin}/api/v1/auth/logout/`,{headers:{'X-CSRFToken':csrf}}):null;
  report.logouts.push({role:session.role,status:result?.status()??null});await session.context.close();
}
async function showWorkspace(session,view){
  const page=session.page;
  const response=page.waitForResponse(r=>new URL(r.url()).pathname.replace(/\/$/,'')==='/api/v1/workspace'&&r.status()===200,{timeout:90000});
  await page.goto(`${origin}/${view}`,{waitUntil:'domcontentloaded'});await response;
  await page.waitForFunction(view=>{
    const text=document.body.innerText;
    return !text.includes('Loading campus data')&&!text.includes('Your workspace could not be opened')&&
      (view==='work'?text.includes('Needs me'):['Coming up','Campus at a glance','Needs attention','Your day has room','Today’s schedule','Today’s schedule','Today\'s schedule'].some(value=>text.includes(value)));
  },view,{timeout:90000});
}
async function capture(page,name){
  await page.waitForTimeout(350);
  const dimensions=await page.evaluate(()=>({width:innerWidth,height:innerHeight,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),canvas:[...document.querySelectorAll('canvas')].map(c=>{const b=c.getBoundingClientRect();return{width:Math.round(b.width),height:Math.round(b.height)}}).filter(c=>c.width>100&&c.height>100)}));
  assert.equal(dimensions.overflow,0,name+' horizontal overflow');await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});report.screens.push({name,route:page.url().slice(origin.length),...dimensions});await write();console.log('Captured',name);
}
async function hit(page,name){
  const item=button(page,name);await item.waitFor();const visible=await item.evaluate(el=>{const b=el.getBoundingClientRect();const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return b.width>0&&b.height>=40&&b.y>=0&&b.bottom<=innerHeight&&hit&&el.contains(hit);});assert.ok(visible,`${name} is covered or outside the initial view`);return item;
}
async function mapReady(page){await button(page,'Find a place').waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>c.getBoundingClientRect().height>100));}
async function openMap(session,campus){
  const page=session.page, expected=layout.campuses.find(item=>item.campusId===campus.id);assert.ok(expected);
  const watch=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname===base+'/campus-view/operations'&&url.searchParams.get('campus_id')===campus.id&&response.status()===200;},{timeout:90000});
  await page.goto(`${origin}/more/virtual-campus?campus_id=${campus.id}`,{waitUntil:'domcontentloaded'});await mapReady(page);
  const operations=await (await watch).json();assert.equal(operations.school_id,fixture.schoolId);assert.equal(operations.campus_id,campus.id);assert.equal(operations.publication.version,expected.version);assert.equal(operations.assets.length,expected.operationalAssets);
  const response=await session.context.request.get(`${origin}${base}/campus-scenes/${campus.id}/published/`);assert.equal(response.status(),200);const scene=await response.json();assert.equal(scene.scene.version,expected.version);assert.equal(scene.places.length,expected.places);assert.equal(scene.scene.document.elements.length,expected.elements);assert.equal(scene.can_edit,session.role==='owner');
  report.checks.push({role:session.role,campus:campus.key,check:'exact published map and live source',publication:operations.publication,assets:operations.assets.length,managedIssues:(operations.managed_issues??[]).reduce((n,item)=>n+item.open_reports,0)});
  await page.waitForTimeout(600);return {scene,operations};
}
async function inspectCampus(owner,campus){
  const page=owner.page;await page.setViewportSize({width:1280,height:800});await openMap(owner,campus);await capture(page,`${campus.key}-desktop-campus`);
  await page.setViewportSize({width:393,height:852});const {scene,operations}=await openMap(owner,campus);await capture(page,`${campus.key}-mobile-campus`);
  const building=scene.places.find(item=>item.id===campus.places['LAB-BLOCK']),floor=scene.places.find(item=>item.id===campus.places['LAB-G']),room=scene.places.find(item=>item.id===campus.places['CS-LAB']);assert.ok(building&&floor&&room);
  await button(page,'Find a place').click();await page.getByLabel('Place name',{exact:true}).fill(building.name);await page.getByText(building.name,{exact:true}).locator('xpath=ancestor::*[@role="button"][1]').first().click();await heading(page,building.name).waitFor();const explore=await hit(page,'Explore floors');await capture(page,`${campus.key}-building`);
  await explore.click();await button(page,floor.name).waitFor();await capture(page,`${campus.key}-floor-picker`);await button(page,floor.name).click();await button(page,'Choose floor').waitFor();await mapReady(page);await capture(page,`${campus.key}-laboratory-floor`);
  await button(page,new RegExp('^'+escape(room.name)+',')).click();await heading(page,room.name).waitFor();await hit(page,'Directions');await capture(page,`${campus.key}-laboratory-room`);
  const asset=operations.assets.find(item=>item.space_id===room.id&&item.reportable&&item.asset_tag);assert.ok(asset,'An exact mapped reportable laboratory resource is required');
  await button(page,new RegExp(escape(asset.asset_tag))).click();await heading(page,asset.name).waitFor();await hit(page,'Report problem');await capture(page,`${campus.key}-equipment`);
  await button(page,'Report problem').click();await page.waitForURL(url=>url.pathname==='/areas/facilities'&&url.searchParams.get('holding_id')===asset.holding_id&&url.searchParams.get('space_id')===asset.space_id);await page.getByText('Linked to this report',{exact:true}).waitFor();await capture(page,`${campus.key}-exact-report`);report.checks.push({campus:campus.key,check:'building, floor, room, equipment and exact report handoff',holdingId:asset.holding_id,passed:true});
}
const sessions=[];
try{
  const owner=await openRole('owner');sessions.push(owner);
  await showWorkspace(owner,'today');await capture(owner.page,'owner-today');
  await showWorkspace(owner,'work');await capture(owner.page,'owner-work');
  for(const campus of fixture.campuses){
    if(liveSmoke&&campus.key!=='TN'){
      await owner.page.setViewportSize({width:1280,height:800});await openMap(owner,campus);await capture(owner.page,`${campus.key}-desktop-campus`);
    }else await inspectCampus(owner,campus);
  }
  await logout(owner);sessions.splice(sessions.indexOf(owner),1);
  for(const campus of liveSmoke?fixture.campuses.filter(campus=>campus.key==='TN'):fixture.campuses){
    const prefix=campus.key==='TN'?'':campus.key.toLowerCase()+'_';
    const member=await openRole(prefix+'student');sessions.push(member);
    await showWorkspace(member,'today');await capture(member.page,`${campus.key}-student-today`);
    const reportSurface=member.manifest.areas.find(area=>area.key==='reports')?.surfaces.find(surface=>surface.href.startsWith('/areas/reports/progress?')&&surface.href.includes('scope=mine'));
    assert.ok(reportSurface,'A course-led member must have discoverable own progress reports');
    await member.page.goto(origin+reportSurface.href,{waitUntil:'domcontentloaded'});await member.page.getByText(/published results?$/, {exact:false}).first().waitFor();await capture(member.page,`${campus.key}-student-results`);
    const {scene,operations}=await openMap(member,campus);assert.equal(scene.can_edit,false);assert.equal((operations.managed_issues??[]).length,0);await capture(member.page,`${campus.key}-student-campus`);await logout(member);sessions.splice(sessions.indexOf(member),1);
    const teacher=await openRole(prefix+'teacher');sessions.push(teacher);await showWorkspace(teacher,'work');await capture(teacher.page,`${campus.key}-teacher-work`);
    const marking=assessmentWork.receipts.find(item=>item.campus===campus.key&&item.state==='marking');
    const task=teacher.manifest.work.items.find(item=>item.href?.includes(marking.assessmentId));assert.ok(task,'The teacher’s exact marking task must be discoverable in Work');
    await teacher.page.goto(origin+task.href,{waitUntil:'domcontentloaded'});await teacher.page.getByText('Applied mathematics · tutorial review',{exact:true}).first().waitFor();await teacher.page.getByText(/marking/i).first().waitFor();await capture(teacher.page,`${campus.key}-teacher-marking`);report.checks.push({campus:campus.key,check:'student results and teacher marking accessible through workspace',passed:true});await logout(teacher);sessions.splice(sessions.indexOf(teacher),1);
  }
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.apiErrors,[]);assert.deepEqual(report.unexpectedOrigins,[]);assert.deepEqual(report.unexpectedMutations,[]);report.status='passed';
}catch(error){report.status='failed';report.failure=String(error.message).split('\n')[0];console.error(error.stack);for(const s of sessions.slice(-1))await s.page.screenshot({path:join(out,'failure.png')}).catch(()=>{});process.exitCode=1;}
finally{for(const s of sessions)await logout(s).catch(()=>{});await browser.close();report.finishedAt=new Date().toISOString();await write();}
