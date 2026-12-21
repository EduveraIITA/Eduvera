const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,pass=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const report={status:'failed',streams:[],updates:[],errors:[]};
(async()=>{const browser=await webkit.launch({headless:true}),admin=await browser.newContext({ignoreHTTPSErrors:true}),teacher=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'});let current;
 if(process.env.PROVE_HEALTH==='1')await teacher.addInitScript(()=>{
  window.__healthFrames=[];
  const Native=window.BroadcastChannel;
  window.BroadcastChannel=class extends Native {
   constructor(...args){super(...args);this.addEventListener('message',event=>{if(event.data?.kind==='health')window.__healthFrames.push({direction:'received',healthy:event.data.healthy})});}
   postMessage(value){if(value?.kind==='health')window.__healthFrames.push({direction:'sent',healthy:value.healthy});return super.postMessage(value);}
  };
 });
 const csrf=async(c)=>{await c.request.get(origin+'/api/v1/auth/csrf/');return decodeURIComponent((await c.cookies(origin)).find(x=>x.name==='csrftoken').value)};
 const post=async(c,path,data)=>c.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':await csrf(c)}});
 const login=async(c,identifier)=>{assert.equal((await post(c,'/api/v1/auth/login/',{identifier,password:pass})).status(),200);assert.equal((await post(c,'/api/v1/auth/active-school/',{school_id:school})).status(),200)};
 const page=async(name)=>{const p=await teacher.newPage();p.on('pageerror',e=>report.errors.push(e.message));p.on('response',r=>{if(new URL(r.url()).pathname==='/api/v1/events/stream/')report.streams.push({page:name,status:r.status(),at:Date.now()})});await p.goto(origin+'/today',{waitUntil:'domcontentloaded'});await p.getByText(/Campus at a glance|Coming up|Your day|Today.s schedule/).first().waitFor({timeout:40000});return p};
 const waitFor=async(predicate,timeout=15000)=>{const start=Date.now();while(!predicate()){if(Date.now()-start>timeout)throw new Error('Timed out waiting for stream');await new Promise(r=>setTimeout(r,100))}};
 const publish=async()=>{const title=`Peer update ${crypto.randomUUID().slice(0,6)}`; const day=new Date().toISOString().slice(0,10);const start=Date.now();const r=await post(admin,`/api/v1/schools/${school}/campus-dates`,{title,description:'Synthetic peer acceptance',starts_on:day,ends_on:day,category_label:'Campus date',idempotency_key:crypto.randomUUID()});assert.ok([200,201].includes(r.status()));current=await r.json();return {title,start}};
 const cancel=async()=>{if(!current)return; const r=await post(admin,`/api/v1/schools/${school}/campus-dates/${current.id}/cancel`,{idempotency_key:crypto.randomUUID(),expected_revision:current.revision,reason:'Synthetic peer acceptance cleanup'});assert.ok([200,201].includes(r.status()));current=null};
 try{await login(admin,'dc_admin');await login(teacher,'dc_teacher');const a=await page('first');await waitFor(()=>report.streams.some(s=>s.page==='first'&&s.status===200));const b=await page('peer');report.visibility=await Promise.all([a,b].map(p=>p.evaluate(()=>({state:document.visibilityState,locks:!!navigator.locks}))));await b.waitForTimeout(1200);assert.equal(report.streams.filter(s=>s.status===200).length,1,'one stream across tabs');if(process.env.PROVE_HEALTH==='1'){
  await a.waitForFunction(()=>window.__healthFrames.some(x=>x.direction==='sent'&&x.healthy===true),null,{timeout:45000});
  await b.waitForFunction(()=>window.__healthFrames.some(x=>x.direction==='received'&&x.healthy===true),null,{timeout:45000});
  report.healthBeforeHandoff=true;
 }const e=await publish();await Promise.all([a,b].map(async(p,i)=>{await p.getByText(e.title,{exact:true}).first().waitFor({timeout:15000});report.updates.push({page:i?'peer':'first',publishedMs:Date.now()-e.start})}));await cancel();await Promise.all([a,b].map(p=>p.getByText(e.title,{exact:true}).first().waitFor({state:'hidden',timeout:15000})));const previous=report.streams.length;await a.close();await waitFor(()=>report.streams.length>previous&&report.streams.some(s=>s.page==='peer'&&s.status===200));if(process.env.PROVE_HEALTH==='1'){
  await b.waitForFunction(()=>window.__healthFrames.some(x=>x.direction==='sent'&&x.healthy===true),null,{timeout:45000});
  report.healthAfterHandoff=true;
 }const next=await publish();await b.getByText(next.title,{exact:true}).first().waitFor({timeout:15000});report.updates.push({page:'peer-after-leader-close',publishedMs:Date.now()-next.start});await cancel();await b.getByText(next.title,{exact:true}).first().waitFor({state:'hidden',timeout:15000});report.status='passed';assert.equal(report.errors.length,0);
 }catch(e){report.failure=e.message;throw e}finally{await cancel().catch(()=>{});await Promise.all([admin,teacher].map(c=>post(c,'/api/v1/auth/logout/',{}).catch(()=>{})));await fs.writeFile(`${out}/browser-peers.json`,JSON.stringify(report,null,2)+'\n');await browser.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
