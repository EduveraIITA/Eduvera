const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs/promises');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,pass=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
(async()=>{
 const browser=await webkit.launch({headless:true}),owner=await browser.newContext({ignoreHTTPSErrors:true}),viewer=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'});
 const result={status:'failed',requests:[],errors:[]};let publication;
 const csrf=async(c)=>{await c.request.get(origin+'/api/v1/auth/csrf/');return decodeURIComponent((await c.cookies(origin)).find(x=>x.name==='csrftoken').value)};
 const post=async(c,path,data)=>c.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':await csrf(c)}});
 const login=async(c,role)=>{assert.equal((await post(c,'/api/v1/auth/login/',{identifier:role,password:pass})).status(),200);assert.equal((await post(c,'/api/v1/auth/active-school/',{school_id:school})).status(),200)};
 const cancel=async()=>{if(!publication)return;const response=await post(owner,'/api/v1/schools/'+school+'/campus-dates/'+publication.id+'/cancel',{expected_revision:publication.revision,reason:'Synthetic calendar cutover cleanup',idempotency_key:crypto.randomUUID()});assert.ok(response.ok());publication=null};
 try{
  await login(owner,'dc_admin');await login(viewer,'dc_teacher');
  await viewer.addInitScript(()=>{window.__deliveryHealth=[];const Native=window.BroadcastChannel;window.BroadcastChannel=class extends Native{postMessage(message){if(message?.kind==='health')window.__deliveryHealth.push(message.healthy);return super.postMessage(message)}}});
  const view=await viewer.request.get(origin+'/api/v1/workspace'),manifest=await view.json(),calendar=manifest.areas.find(area=>area.key==='calendar');
  assert.ok(calendar);
  const page=await viewer.newPage();page.on('pageerror',e=>result.errors.push(e.message));page.on('request',request=>{const url=new URL(request.url());if(url.pathname.includes('/campus-dates'))result.requests.push({path:url.pathname,at:Date.now()})});
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const href=new URL(calendar.surfaces[0]?.href||calendar.href,origin);href.searchParams.set('date',day);href.searchParams.set('view','day');
  await page.goto(href.toString(),{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.__deliveryHealth.includes(true),null,{timeout:45000});
  result.healthy=true;const before=result.requests.length;
  // Remaining publication-authority read is a separate legacy read. The
  // milestones source must not add its former scheduled request on this route.
  await page.waitForTimeout(65_000);result.idleDateReads=result.requests.length-before;assert.ok(result.idleDateReads<=1);
  const title='Live calendar '+crypto.randomUUID().slice(0,7),start=Date.now();
  const response=await post(owner,'/api/v1/schools/'+school+'/campus-dates',{title,description:'Synthetic live calendar acceptance',starts_on:day,ends_on:day,category_label:'Campus date',idempotency_key:crypto.randomUUID()});assert.ok(response.ok());publication=await response.json();
  await page.getByText(title,{exact:true}).first().waitFor({timeout:15000});result.visibleMs=Date.now()-start;
  await page.getByText(title,{exact:true}).first().scrollIntoViewIfNeeded();await page.screenshot({path:out+'/calendar-event-cutover.png'});
  await cancel();await page.getByRole('button',{name:new RegExp(title+'.*Cancelled')}).first().waitFor({timeout:15000});result.cancelledAutomatically=true;await page.screenshot({path:out+'/calendar-event-cancelled.png'});
  assert.equal(result.errors.length,0);result.status='passed';
 }catch(e){result.error=e.message;throw e}
 finally{await cancel().catch(()=>{});await Promise.all([owner,viewer].map(c=>post(c,'/api/v1/auth/logout/',{}).catch(()=>{})));await fs.writeFile(out+'/calendar-event-cutover.json',JSON.stringify(result,null,2)+'\n');await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
