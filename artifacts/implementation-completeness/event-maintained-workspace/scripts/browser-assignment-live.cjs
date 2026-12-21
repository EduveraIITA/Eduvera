const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,password=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const {SYNTHETIC_CLASS:classId,SYNTHETIC_TERM:termId,SYNTHETIC_SUBJECT:subjectId,SYNTHETIC_TEACHER:teacherId,SYNTHETIC_STUDENT:studentId}=process.env;
const result={status:'failed',updates:[],reads:[],errors:[]};
const token=()=>crypto.randomUUID();
(async()=>{
 assert.ok([school,classId,termId,subjectId,teacherId,studentId].every(Boolean),'An exact isolated academic fixture is required');
 const browser=await webkit.launch({headless:true}),sessions=[];
 const command=async(context,path,data,method='POST')=>{
  await context.request.get(origin+'/api/v1/auth/csrf/');
  const csrf=decodeURIComponent((await context.cookies(origin)).find(cookie=>cookie.name==='csrftoken').value);
  const response=await context.request.fetch(origin+path,{method,data,headers:{Origin:origin,'X-CSRFToken':csrf}});
  if(!response.ok())throw Error(`${method} ${path} returned ${response.status()}: ${JSON.stringify(await response.json()).slice(0,350)}`);
  return response.status()===204?null:response.json();
 };
 const get=async(context,path)=>{const response=await context.request.get(origin+path);assert.equal(response.status(),200,path);return response.json()};
 const session=async(role)=>{
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'});
  const page=await context.newPage(),s={context,page,role};sessions.push(s);
  await command(context,'/api/v1/auth/login/',{identifier:role,password});
  await command(context,'/api/v1/auth/active-school/',{school_id:school});
  page.on('pageerror',error=>result.errors.push({role,message:error.message}));
  page.on('response',response=>{const path=new URL(response.url()).pathname;if(path==='/api/v1/workspace'||path==='/api/v1/events/stream/')result.reads.push({role,path,status:response.status(),at:Date.now()});});
  await page.goto(origin+'/work',{waitUntil:'domcontentloaded'});
  await page.getByText(/Open work|Nothing needs you right now|No work could be shown/).first().waitFor({timeout:40000});
  const began=Date.now();while(!result.reads.some(read=>read.role===role&&read.path==='/api/v1/events/stream/'&&read.status===200)){
   if(Date.now()-began>15000)throw Error(`No authenticated stream for ${role}`);await page.waitForTimeout(100);
  }
  return s;
 };
 const reads=(s)=>result.reads.filter(read=>read.role===s.role&&read.path==='/api/v1/workspace').length;
 const update=async(s,label,title,change,visible=true)=>{
  const locator=s.page.getByText(title,{exact:true}).first();
  const began=Date.now(),previous=reads(s);const response=await change();
  await locator.waitFor({state:visible?'visible':'hidden',timeout:5000});
  const elapsed=Date.now()-began,count=reads(s)-previous;
  assert.ok(elapsed<5000,`${label} exceeds live update target`);assert.ok(count>0,`${label} did not reconcile from its server projection`);
  result.updates.push({role:s.role,label,ms:elapsed,reads:count});
  await s.page.screenshot({path:`${out}/${label}.png`});return response;
 };
 try{
  const teacher=await session('dc_teacher'),learner=await session('dc_student'),operator=await session('dc_ops');
  const title=`Live assignment ${token().slice(0,6)}`,id=token(),root='/api/v1/learning/assignments',path=`${root}/${id}/work/${studentId}/`;
  const draft=await command(teacher.context,root+'/',{command_id:token(),expected_revision:0,assignment_id:id,class_section_id:classId,term_id:termId,subject_id:subjectId,reviewer_id:teacherId,title,instructions:'Synthetic end-to-end assignment test.',due_at:new Date(Date.now()+1800000).toISOString(),cutoff_at:new Date(Date.now()+3600000).toISOString(),submission_mode:'text',max_attempts:2,policy_version:1,resubmission_mode:'on_request'});
  const preview=await get(teacher.context,`${root}/${id}/`);
  assert.ok(preview.publication_preview?.audience_hash,'Native publication preview is required');
  const otherReads=reads(operator);
  await update(learner,'assignment-published',title,()=>command(teacher.context,`${root}/${id}/publish/`,{command_id:token(),expected_revision:draft.revision,audience_hash:preview.publication_preview.audience_hash}));
  const saved=await command(learner.context,path,{command_id:token(),expected_revision:0,body:'Synthetic first answer.'},'PUT');
  const firstId=token();
  await update(teacher,'assignment-submitted',title,()=>command(learner.context,path+'submit/',{command_id:token(),expected_revision:saved.revision,attempt_id:firstId}));
  await learner.page.getByText(title,{exact:true}).first().waitFor({state:'hidden',timeout:5000});
  await update(learner,'assignment-revision-requested',title,()=>command(teacher.context,path+'review/',{command_id:token(),expected_revision:1,review_id:token(),attempt_id:firstId,decision:'request_changes',feedback:'Clarify your reasoning.'}));
  await teacher.page.getByText(title,{exact:true}).first().waitFor({state:'hidden',timeout:5000});
  const secondSave=await command(learner.context,path,{command_id:token(),expected_revision:2,body:'Synthetic revised answer.'},'PUT');
  const secondId=token();
  await update(teacher,'assignment-resubmitted',title,()=>command(learner.context,path+'submit/',{command_id:token(),expected_revision:secondSave.revision,attempt_id:secondId}));
  await update(teacher,'assignment-reviewed',title,()=>command(teacher.context,path+'review/',{command_id:token(),expected_revision:2,review_id:token(),attempt_id:secondId,decision:'reviewed',feedback:'Reviewed successfully.'}),false);
  const final=await get(learner.context,path);assert.equal(final.state,'reviewed');assert.equal(final.can_write,false);result.finalState=final.state;
  assert.equal(await operator.page.getByText(title,{exact:true}).count(),0);
  result.unrelatedOperatorWorkspaceReads=reads(operator)-otherReads;assert.equal(result.unrelatedOperatorWorkspaceReads,0);
  if(process.env.PROVE_ASSIGNMENT_CUTOFF==='1'){
   const cutoffTitle=`Timed assignment ${token().slice(0,6)}`,cutoffId=token(),cutoff=new Date(Date.now()+15000).toISOString();
   const timedDraft=await command(teacher.context,root+'/',{command_id:token(),expected_revision:0,assignment_id:cutoffId,class_section_id:classId,term_id:termId,subject_id:subjectId,reviewer_id:teacherId,title:cutoffTitle,instructions:'Synthetic deadline transition test.',due_at:null,cutoff_at:cutoff,submission_mode:'text',max_attempts:1,policy_version:1,resubmission_mode:'on_request'});
   const timedPreview=await get(teacher.context,`${root}/${cutoffId}/`);
   await update(learner,'assignment-cutoff-published',cutoffTitle,()=>command(teacher.context,`${root}/${cutoffId}/publish/`,{command_id:token(),expected_revision:timedDraft.revision,audience_hash:timedPreview.publication_preview.audience_hash}));
   const manifest=await get(learner.context,'/api/v1/workspace?view=navigation');
   assert.equal(manifest.next_known_transition_at,new Date(Date.parse(cutoff)+1).toISOString());
   const previous=reads(learner);
   await learner.page.getByText(cutoffTitle,{exact:true}).first().waitFor({state:'hidden',timeout:20000});
   const elapsed=Date.now()-Date.parse(cutoff),count=reads(learner)-previous;
   assert.ok(elapsed>=0&&elapsed<5000);assert.ok(count>0);
   result.cutoff={expiresAt:cutoff,nextKnownTransitionAt:manifest.next_known_transition_at,msAfterCutoff:elapsed,reads:count};
   await learner.page.screenshot({path:`${out}/assignment-cutoff-expired.png`});
  }
  assert.equal(result.errors.length,0);assert.ok(result.reads.every(read=>read.status===200));result.status='passed';
 }catch(error){result.failure=error.message;throw error}
 finally{
  if(result.status!=='passed')for(const s of sessions)await s.page.screenshot({path:`${out}/failure-${s.role}.png`}).catch(()=>{});
  await Promise.all(sessions.map(s=>command(s.context,'/api/v1/auth/logout/',{}).catch(()=>{})));
  await fs.writeFile(`${out}/browser-assignment-live.json`,JSON.stringify(result,null,2)+'\n');await browser.close();
 }
})().catch(error=>{console.error(error.message);process.exitCode=1});
