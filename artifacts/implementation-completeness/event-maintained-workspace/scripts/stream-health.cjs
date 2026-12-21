const {request}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const {spawn,execFileSync}=require('node:child_process'),fs=require('node:fs'),https=require('node:https'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const wait=async(f,timeout=45000)=>{const until=Date.now()+timeout;while(!await f()){if(Date.now()>until)throw Error('Timed out waiting for delivery health');await delay(100)}};
const health=async(port)=>{try{return (await fetch('http://127.0.0.1:'+port+'/readyz')).ok}catch{return false}};
(async()=>{
 const db=new URL(process.env.DATABASE_URL);assert.ok(db.hostname==='127.0.0.1'&&/[_-]test[_-]/.test(db.pathname));
 const worker=Number(process.env.WORKER_PID),stream=Number(process.env.STREAM_PID);
 for(const [pid,port] of [[worker,8184],[stream,8183]])assert.match(execFileSync('lsof',['-a','-p',String(pid),'-iTCP:'+port,'-sTCP:LISTEN','-Fp'],{encoding:'utf8'}),new RegExp('^p'+pid+'$','m'));
 const ctx=await request.newContext({baseURL:origin,ignoreHTTPSErrors:true});
 const csrf=async()=>{await ctx.get('/api/v1/auth/csrf/');return decodeURIComponent((await ctx.storageState()).cookies.find(c=>c.name==='csrftoken').value)};
 const post=async(path,data)=>ctx.post(path,{data,headers:{Origin:origin,'X-CSRFToken':await csrf()}});
 let subscription,stopped=false,created,lastCursor,frames=[],closed=false;
 const open=async()=>{closed=false;const cookie=(await ctx.storageState()).cookies.map(c=>c.name+'='+c.value).join('; ');
 subscription=https.get(origin+'/api/v1/events/stream/',{rejectUnauthorized:false,headers:{Cookie:cookie,'X-ThatCampus-Execution-Environment':'live:'+school,...(lastCursor?{'Last-Event-ID':lastCursor}:{})}},res=>{
  if(res.statusCode!==200){closed=true;return;} res.setEncoding('utf8');let pending='';res.on('data',chunk=>{
   pending+=chunk;let boundary;while((boundary=pending.indexOf('\n\n'))>=0){const raw=pending.slice(0,boundary);pending=pending.slice(boundary+2);const event=raw.match(/^event: (.*)$/m)?.[1],data=raw.match(/^data: (.*)$/m)?.[1],cursor=raw.match(/^id: (.*)$/m)?.[1];if(cursor)lastCursor=cursor;if(event&&data)frames.push({event,payload:JSON.parse(data),at:Date.now()});}
  });res.on('close',()=>{closed=true});res.on('end',()=>{closed=true});
 });subscription.on('error',()=>{closed=true});};
 const restart=async()=>{const fd=fs.openSync(process.env.WORKER_LOG,'a');const child=spawn(process.execPath,['dist/main.js'],{cwd:process.env.WORKER_CWD,env:{...process.env,PORT:'8184',HOST:'127.0.0.1',CAMPUS_RUNTIME_ROLE:'worker',DATABASE_POOL_MAX:'2',NODE_ENV:'development',DEPLOYMENT_ENVIRONMENT:'development',SPA_DIST_DIR:'../mobile/dist',COOKIE_SECURE:'true',TRUST_PROXY:'true',ALLOWED_ORIGINS:origin,PUBLIC_URL:origin,INVITATION_EMAIL_ENABLED:'false'},stdio:['ignore',fd,fd],detached:true});child.unref();fs.closeSync(fd);await wait(()=>health(8184));stopped=false;};
 const result={};
 try{
  assert.equal((await post('/api/v1/auth/login/',{identifier:'dc_admin',password:process.env.SYNTHETIC_PASSWORD})).status(),200);
  assert.equal((await post('/api/v1/auth/active-school/',{school_id:school})).status(),200);
  await open();await wait(()=>frames.some(x=>x.event==='stream.ready'));await wait(()=>frames.some(x=>x.event==='stream.health'&&x.payload.healthy===true));result.initialHealthy=true;
  process.kill(worker,'SIGTERM');stopped=true;await wait(async()=>!await health(8184));
  const day=new Date().toISOString().slice(0,10),begin=Date.now();
  const published=await post('/api/v1/schools/'+school+'/campus-dates',{title:'Synthetic delivery health '+crypto.randomUUID().slice(0,7),description:'Local stream recovery test',starts_on:day,ends_on:day,category_label:'Campus date',idempotency_key:crypto.randomUUID()});assert.ok(published.ok());created=await published.json();
  await wait(()=>frames.some(x=>x.at>=begin&&x.event==='stream.health'&&x.payload.healthy===false));result.degradedAfterMs=frames.find(x=>x.at>=begin&&x.event==='stream.health'&&x.payload.healthy===false).at-begin;
  assert.equal((await ctx.get('/api/v1/workspace')).status(),200);
  const recoveredAt=Date.now();await restart();
  await wait(()=>frames.some(x=>x.event==='campus_dates.published'&&x.payload.aggregate_id===created.id));result.recoveredEventMs=frames.find(x=>x.event==='campus_dates.published'&&x.payload.aggregate_id===created.id).at-recoveredAt;
  await wait(()=>frames.some(x=>x.at>=recoveredAt&&x.event==='stream.health'&&x.payload.healthy===true));result.workerRecoveryHealthy=true;
  const sql="select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and application_name='omnischool_event_broker_"+stream+"'";
  const killed=execFileSync('psql',['-At',process.env.DATABASE_URL,'-c',sql],{encoding:'utf8'}).trim();assert.equal(killed,'t');await wait(()=>closed);result.brokerDisconnectClosedClient=true;
  await wait(()=>health(8183));frames=[];await open();await wait(()=>frames.some(x=>x.event==='stream.ready'));await wait(()=>frames.some(x=>x.event==='stream.health'&&x.payload.healthy===true));result.brokerRecoveredHealthy=true;
  const cancel=await post('/api/v1/schools/'+school+'/campus-dates/'+created.id+'/cancel',{expected_revision:created.revision,reason:'Synthetic health test cleanup',idempotency_key:crypto.randomUUID()});assert.ok(cancel.ok());await wait(()=>frames.some(x=>x.event==='campus_dates.cancelled'&&x.payload.aggregate_id===created.id));created=null;result.replayedAndContinued=true;result.status='passed';
 }catch(error){result.status='failed';result.error=error.message;throw error}
 finally{if(stopped)await restart().catch(()=>{});if(created)await post('/api/v1/schools/'+school+'/campus-dates/'+created.id+'/cancel',{expected_revision:created.revision,reason:'Synthetic health test cleanup',idempotency_key:crypto.randomUUID()}).catch(()=>{});subscription?.destroy();await post('/api/v1/auth/logout/',{}).catch(()=>{});await ctx.dispose();fs.writeFileSync(process.env.PROOF_PATH,JSON.stringify(result,null,2)+'\n')}
})().catch(error=>{console.error(error.message);process.exitCode=1});
