const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443', school=process.env.SYNTHETIC_SCHOOL, pass=process.env.SYNTHETIC_PASSWORD, out=process.env.PROOF_DIR;
const report={origin,roles:['director','teacher'],status:'failed',screenshots:[],reads:[],errors:[]};
(async()=>{
 const browser=await webkit.launch({headless:true}), admin=await browser.newContext({ignoreHTTPSErrors:true}), teacher=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'}), page=await teacher.newPage(); let dateId;
 async function csrf(context){await context.request.get(origin+'/api/v1/auth/csrf/'); return decodeURIComponent((await context.cookies(origin)).find(x=>x.name==='csrftoken').value)}
 async function mutate(context,path,data){return context.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':await csrf(context)}})}
 async function login(context,identifier){const r=await mutate(context,'/api/v1/auth/login/',{identifier,password:pass}); assert.equal(r.status(),200,'synthetic login');const s=await mutate(context,'/api/v1/auth/active-school/',{school_id:school});assert.equal(s.status(),200,'synthetic school select')}
 page.on('pageerror',e=>report.errors.push(e.message));page.on('response',r=>{const path=new URL(r.url()).pathname;if(path==='/api/v1/workspace'||path==='/api/v1/events/stream/')report.reads.push({path,status:r.status(),time:Date.now()});});
 try{
  await login(admin,'dc_admin');await login(teacher,'dc_teacher');
  await page.goto(origin+'/today',{waitUntil:'domcontentloaded'});
  await page.getByText(/Campus at a glance|Coming up|Your day|Today.s schedule/).first().waitFor({timeout:40000});
  const started=Date.now();while(!report.reads.some(r=>r.path==='/api/v1/events/stream/'&&r.status===200)){if(Date.now()-started>15000)throw Error('No authenticated SSE connection');await page.waitForTimeout(200)}
  report.webLocks=await page.evaluate(()=>!!navigator.locks);report.streamReady=true;
  await page.waitForTimeout(1500);const before=report.reads.filter(x=>x.path==='/api/v1/workspace').length;
  const title=`Live campus date ${crypto.randomUUID().slice(0,6)}`;const day=new Date().toISOString().slice(0,10);
  const publishStart=Date.now();const publish=await mutate(admin,`/api/v1/schools/${school}/campus-dates`,{title,description:'Synthetic live update acceptance',starts_on:day,ends_on:day,category_label:'Campus date',idempotency_key:crypto.randomUUID()});
  assert.ok(publish.status()===201||publish.status()===200,`publish status ${publish.status()}`);const item=await publish.json();dateId=item.id;
  await page.getByText(title,{exact:true}).first().waitFor({timeout:15000});report.publishToVisibleMs=Date.now()-publishStart;
  assert.ok(report.publishToVisibleMs<15000);assert.equal(new URL(page.url()).pathname,'/today');
  report.updatedWorkspaceReads=report.reads.filter(x=>x.path==='/api/v1/workspace').length-before;
  await page.getByText(title,{exact:true}).first().scrollIntoViewIfNeeded();report.screenshots.push('campus-date-live-update.png');await page.screenshot({path:`${out}/campus-date-live-update.png`});
  const cancelStart=Date.now();const cancel=await mutate(admin,`/api/v1/schools/${school}/campus-dates/${dateId}/cancel`,{idempotency_key:crypto.randomUUID(),expected_revision:item.revision,reason:'Synthetic acceptance cleanup'});assert.ok([200,201].includes(cancel.status()));dateId=undefined;
  await page.getByText(title,{exact:true}).first().waitFor({state:'hidden',timeout:15000});report.cancelToVisibleMs=Date.now()-cancelStart;
  report.screenshots.push('campus-date-cancelled.png');await page.screenshot({path:`${out}/campus-date-cancelled.png`});
  assert.equal(report.errors.length,0);assert.ok(report.reads.every(x=>x.status===200));report.status='passed';
 }catch(error){report.failure=error.message;await page.screenshot({path:`${out}/browser-live-failure.png`}).catch(()=>{});throw error}
 finally{if(dateId)await mutate(admin,`/api/v1/schools/${school}/campus-dates/${dateId}/cancel`,{idempotency_key:crypto.randomUUID(),expected_revision:1,reason:'Synthetic acceptance cleanup'}).catch(()=>{});report.logout={};for(const [label,context]of[['director',admin],['teacher',teacher]]){try{report.logout[label]=(await mutate(context,'/api/v1/auth/logout/',{})).status()}catch{report.logout[label]='unconfirmed'}}await fs.writeFile(`${out}/browser-live.json`,JSON.stringify(report,null,2)+'\n');await browser.close()}
})().catch(error=>{console.error(error.message);process.exitCode=1});
