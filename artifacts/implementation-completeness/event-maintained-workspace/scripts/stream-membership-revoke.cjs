const {request}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const {execFileSync}=require('node:child_process'),https=require('node:https'),assert=require('node:assert/strict'),fs=require('node:fs');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,db=process.env.DATABASE_URL;
const wait=async(f,limit=30000)=>{const until=Date.now()+limit;while(!f()){if(Date.now()>until)throw Error('Timed out waiting for membership revalidation');await new Promise(r=>setTimeout(r,100))}};
(async()=>{const target=new URL(db);assert.ok(target.hostname==='127.0.0.1'&&/[_-]test[_-]/.test(target.pathname));assert.match(school,/^[0-9a-f-]{36}$/);
 const ctx=await request.newContext({baseURL:origin,ignoreHTTPSErrors:true});let stream,frames=[],changed=false;const report={status:'failed'};
 const sql=(query)=>execFileSync('psql',['-At',db,'-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'}).trim();
 const member=sql("select membership.id from school_memberships membership join users account on account.id=membership.user_id where membership.school_id='"+school+"'::uuid and account.username='dc_reception' and membership.is_active");
 assert.match(member,/^[0-9a-f-]{36}$/);
 const csrf=async()=>{await ctx.get('/api/v1/auth/csrf/');return decodeURIComponent((await ctx.storageState()).cookies.find(c=>c.name==='csrftoken').value)};
 const post=async(path,data)=>ctx.post(path,{data,headers:{Origin:origin,'X-CSRFToken':await csrf()}});
 try{
  assert.equal((await post('/api/v1/auth/login/',{identifier:'dc_reception',password:process.env.SYNTHETIC_PASSWORD})).status(),200);
  assert.equal((await post('/api/v1/auth/active-school/',{school_id:school})).status(),200);
  const cookies=(await ctx.storageState()).cookies.map(c=>c.name+'='+c.value).join('; ');
  stream=https.get(origin+'/api/v1/events/stream/',{rejectUnauthorized:false,headers:{Cookie:cookies,'X-ThatCampus-Execution-Environment':'live:'+school}},res=>{assert.equal(res.statusCode,200);res.setEncoding('utf8');let pending='';res.on('data',chunk=>{pending+=chunk;let end;while((end=pending.indexOf('\n\n'))>=0){const raw=pending.slice(0,end);pending=pending.slice(end+2);const event=raw.match(/^event: (.*)$/m)?.[1];if(event)frames.push(event)}})});
  await wait(()=>frames.includes('stream.ready'));
  const start=Date.now();sql("update school_memberships set is_active=false where id='"+member+"'::uuid");changed=true;
  await wait(()=>frames.includes('environment.changed'));report.authorizationEndedMs=Date.now()-start;report.sessionNotExpired=!frames.includes('session.expired');assert.equal(report.sessionNotExpired,true);
  const direct=await ctx.get('/api/v1/workspace');report.deniedStatus=direct.status();assert.ok([401,403,409].includes(direct.status()));report.status='passed';
 }catch(error){report.error=error.message;throw error}
 finally{if(changed)sql("update school_memberships set is_active=true where id='"+member+"'::uuid");stream?.destroy();await post('/api/v1/auth/logout/',{}).catch(()=>{});await ctx.dispose();fs.writeFileSync(process.env.PROOF_PATH,JSON.stringify(report,null,2)+'\n')}
})().catch(error=>{console.error(error.message);process.exitCode=1});
