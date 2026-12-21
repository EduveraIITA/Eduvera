const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,password=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const result={status:'failed',updates:[],reads:[],errors:[]};
const token=()=>crypto.randomUUID();
(async()=>{
 const browser=await webkit.launch({headless:true}),sessions=[];
 let notice,repair,loan;
 const loanPath=`/api/v1/schools/${school}/resources/loans`;
 const returnLoan=(context,current)=>post(context,`${loanPath}/${current.id}/returns`,{command_id:token(),expected_revision:current.revision,observed_at:new Date().toISOString(),parts:current.parts.filter(part=>part.outstanding_quantity>0).map(part=>({part_id:part.id,quantity:part.outstanding_quantity,condition:"usable"}))});
 const post=async(context,path,data)=>{
  await context.request.get(origin+'/api/v1/auth/csrf/');
  const csrf=decodeURIComponent((await context.cookies(origin)).find(cookie=>cookie.name==='csrftoken').value);
  const response=await context.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':csrf}});
  if(!response.ok())throw Error(`${path} returned ${response.status()}: ${JSON.stringify(await response.json()).slice(0,350)}`);
  return response.json();
 };
 const session=async(role,open=false)=>{
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'});
  const s={context,role};sessions.push(s);
  await post(context,'/api/v1/auth/login/',{identifier:role,password});
  await post(context,'/api/v1/auth/active-school/',{school_id:school});
  if(open){s.page=await context.newPage();s.page.on('pageerror',error=>result.errors.push({role,message:error.message}));
   s.page.on('response',response=>{const path=new URL(response.url()).pathname;if(path==='/api/v1/workspace'||path==='/api/v1/events/stream/')result.reads.push({role,path,status:response.status(),at:Date.now()});});
   await s.page.goto(origin+'/work',{waitUntil:'domcontentloaded'});
   await s.page.getByText(/Open work|Nothing needs you right now|No work could be shown/).first().waitFor({timeout:40000});
   const began=Date.now();while(!result.reads.some(read=>read.role===role&&read.path==='/api/v1/events/stream/'&&read.status===200)){
    if(Date.now()-began>15000)throw Error(`No authenticated stream for ${role}`);await s.page.waitForTimeout(100);
   }
  }
  return s;
 };
 const update=async(s,label,title,change,visible=true)=>{
  const locator=s.page.getByText(title,{exact:true}).first();
  const began=Date.now(), previous=result.reads.filter(read=>read.role===s.role&&read.path==='/api/v1/workspace').length;
  const response=await change();
  await locator.waitFor({state:visible?'visible':'hidden',timeout:5000});
  const elapsed=Date.now()-began;
  assert.ok(elapsed<5000,`${label} exceeds the live target`);
  const reads=result.reads.filter(read=>read.role===s.role&&read.path==='/api/v1/workspace').length-previous;
  assert.ok(reads>0,`${label} was not reconciled through the Workspace read`);
  result.updates.push({role:s.role,label,ms:elapsed,reads});
  await s.page.screenshot({path:`${out}/${label}.png`});
  return response;
 };
 try{
  const admin=await session('dc_admin'),teacher=await session('dc_teacher',true),parent=await session('dc_parent',true),ops=await session('dc_ops',true);
  const title=`Live staff acknowledgement ${token().slice(0,6)}`;
  notice=await post(admin.context,'/api/v1/notices',{school_id:school,idempotency_key:token(),title,body:'Synthetic live Work proof',response_mode:'acknowledgement',response_options:[],priority:'urgent',due_at:new Date(Date.now()+3600000).toISOString(),audiences:[{kind:'school_staff'}]});
  await teacher.page.waitForTimeout(1200);
  assert.equal(await teacher.page.getByText(title,{exact:true}).count(),0);
  const parentReads=result.reads.filter(read=>read.role===parent.role&&read.path==='/api/v1/workspace').length;
  notice=await update(teacher,'notice-published',title,()=>post(admin.context,`/api/v1/notices/${notice.id}/publish`,{expected_revision:notice.revision,idempotency_key:token()}));
  assert.equal(await parent.page.getByText(title,{exact:true}).count(),0);result.unrelatedParentExcluded=true;
  const opened=await post(teacher.context,`/api/v1/notices/${notice.id}/open`,{});
  await update(teacher,'notice-acknowledged',title,()=>post(teacher.context,`/api/v1/notices/${notice.id}/respond`,{expected_revision:opened.revision,idempotency_key:token()}),false);
  await update(ops,'notice-cancelled',title,()=>post(admin.context,`/api/v1/notices/${notice.id}/cancel`,{expected_revision:notice.revision,reason:'Synthetic test cleanup',idempotency_key:token()}),false);
  notice=null;
  const repairTitle=`Live repair ${token().slice(0,6)}`,repairPath=`/api/v1/schools/${school}/facilities/repairs`;
  repair=await update(ops,'repair-reported',repairTitle,()=>post(teacher.context,repairPath,{command_id:token(),expected_revision:0,problem:repairTitle,location_note:'Synthetic corridor',urgent:true}));
  const action=async(s,kind,note='')=>{
   const response=await post(s.context,`${repairPath}/${repair.id}/actions`,{command_id:token(),expected_revision:repair.revision,action:kind,note});
   repair=response;return response;
  };
  await action(ops,'accept');
  await update(teacher,'repair-awaiting-verification',repairTitle,()=>action(ops,'complete','Synthetic work completed'));
  await update(teacher,'repair-verified',repairTitle,()=>action(teacher,'verify'),false);
  result.repairState=repair.state;
  if(process.env.SYNTHETIC_LOAN_HOLDING&&process.env.SYNTHETIC_BORROWER_PERSON&&process.env.SYNTHETIC_LOAN_NAME){
   const loanTitle=`Return ${process.env.SYNTHETIC_LOAN_NAME}`;
   const issuedId=token();
   await update(teacher,'loan-issued',loanTitle,async()=>{
    loan=await post(admin.context,loanPath,{command_id:issuedId,expected_revision:0,holding_id:process.env.SYNTHETIC_LOAN_HOLDING,borrower_person_id:process.env.SYNTHETIC_BORROWER_PERSON,due_at:new Date(Date.now()+3600000).toISOString(),custody_confirmed:true,custody_purpose:'Synthetic live return verification'});
    assert.equal(loan.id,issuedId);return loan;
   });
   await update(teacher,'loan-returned',loanTitle,async()=>{loan=await returnLoan(admin.context,loan);return loan},false);
   assert.equal(loan.state,'returned');assert.equal(loan.outstanding_count,0);result.loanState=loan.state;
   loan=null;
  }
  assert.equal(await parent.page.getByText(repairTitle,{exact:true}).count(),0);
  result.unrelatedParentWorkspaceReads=result.reads.filter(read=>read.role===parent.role&&read.path==='/api/v1/workspace').length-parentReads;
  assert.equal(result.unrelatedParentWorkspaceReads,0,'Unrelated events should not invalidate the parent Workspace');
  assert.equal(repair.state,'closed');assert.equal(result.errors.length,0);assert.ok(result.reads.every(read=>read.status===200));result.status='passed';
 }catch(error){result.failure=error.message;throw error;
 }finally{
  const admin=sessions.find(s=>s.role==='dc_admin');
  if(notice&&notice.status==='published'&&admin)await post(admin.context,`/api/v1/notices/${notice.id}/cancel`,{expected_revision:notice.revision,reason:'Synthetic test cleanup',idempotency_key:token()}).catch(()=>{});
  if(loan&&loan.outstanding_count>0&&admin)await returnLoan(admin.context,loan).catch(()=>{});
  if(result.status!=='passed')for(const s of sessions)if(s.page)await s.page.screenshot({path:`${out}/failure-${s.role}.png`}).catch(()=>{});
  await Promise.all(sessions.map(s=>post(s.context,'/api/v1/auth/logout/',{}).catch(()=>{})));
  await fs.writeFile(`${out}/browser-work-live.json`,JSON.stringify(result,null,2)+'\n');await browser.close();
 }
})().catch(error=>{console.error(error.message);process.exitCode=1});
