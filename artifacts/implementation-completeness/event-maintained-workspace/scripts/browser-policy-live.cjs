const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,password=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const root=`/api/v1/schools/${school}/governance`,result={status:'failed',updates:[],reads:[],errors:[]};
const token=()=>crypto.randomUUID();
(async()=>{
 const browser=await webkit.launch({headless:true}),sessions=[];
 const post=async(context,path,data)=>{
  await context.request.get(origin+'/api/v1/auth/csrf/');
  const csrf=decodeURIComponent((await context.cookies(origin)).find(cookie=>cookie.name==='csrftoken').value);
  const response=await context.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':csrf}});
  if(!response.ok())throw Error(`${path} returned ${response.status()}: ${JSON.stringify(await response.json()).slice(0,350)}`);
  return response.status()===204?null:response.json();
 };
 const get=async(context,path)=>{const response=await context.request.get(origin+path);assert.equal(response.status(),200,path);return response.json()};
 const session=async(role,open=true)=>{
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'});
  const s={context,role};sessions.push(s);
  await post(context,'/api/v1/auth/login/',{identifier:role,password});await post(context,'/api/v1/auth/active-school/',{school_id:school});
  if(open){s.page=await context.newPage();s.page.on('pageerror',error=>result.errors.push({role,message:error.message}));
   s.page.on('response',response=>{const path=new URL(response.url()).pathname;if(path==='/api/v1/workspace'||path==='/api/v1/events/stream/')result.reads.push({role,path,status:response.status(),at:Date.now()});});
   await s.page.goto(origin+'/work',{waitUntil:'domcontentloaded'});
   await s.page.getByText(/Open work|Nothing needs you right now|No work could be shown/).first().waitFor({timeout:40000});
   const began=Date.now();while(!result.reads.some(read=>read.role===role&&read.path==='/api/v1/events/stream/'&&read.status===200)){
    if(Date.now()-began>15000)throw Error(`No authenticated stream for ${role}`);await s.page.waitForTimeout(100);
   }
  }return s;
 };
 const reads=(s)=>result.reads.filter(read=>read.role===s.role&&read.path==='/api/v1/workspace').length;
 const visible=async(s,label,title,began,previous,shown)=>{
  await s.page.getByText(title,{exact:true}).first().waitFor({state:shown?'visible':'hidden',timeout:5000});
  const elapsed=Date.now()-began,count=reads(s)-previous;
  assert.ok(elapsed<5000,`${label} exceeds live update target`);assert.ok(count>0,`${label} did not reconcile from its server projection`);
  result.updates.push({role:s.role,label,ms:elapsed,reads:count});await s.page.screenshot({path:`${out}/${label}.png`});
 };
 try{
  const admin=await session('dc_admin',false),teacher=await session('dc_teacher'),ops=await session('dc_ops'),learner=await session('dc_student');
  const familyId=token(),firstTitle=`Live policy ${token().slice(0,6)}`,secondTitle=`Live learner policy ${token().slice(0,6)}`;
  await post(admin.context,root+'/custom-policies/',{family_id:familyId,title:firstTitle,risk_level:'standard'});
  const family=(await get(admin.context,root+'/workspace/')).families.find(item=>item.id===familyId);assert.ok(family?.work_revision);
  const prepare=async(title,roles,revision)=>{
   const draft=await post(admin.context,`${root}/policies/${family.code}/draft/`,{title,summary:'Synthetic live policy verification',body_markdown:'A fictional policy for testing authorized real-time updates on this isolated campus.',audience_roles:roles,requires_acknowledgement:true,effective_on:null,review_due_on:null,source_note:'',...(revision?{expected_revision:revision}:{})});
   return post(admin.context,`${root}/policy-versions/${draft.id}/submit/`,{expected_revision:draft.revision});
  };
  const publish=source=>post(admin.context,`${root}/policy-versions/${source.id}/review/`,{decision:'publish',expected_revision:source.revision,note:'Synthetic policy reviewed.',override_reason:'Approved solely for the isolated test institution.'});
  const ack=(s,source)=>post(s.context,`${root}/policy-versions/${source.id}/acknowledgements/`,{acknowledgement_text:'I acknowledge this fictional test policy.'});
  const first=await prepare(firstTitle,['staff'],family.work_revision),learnerBefore=reads(learner),teacherBefore=reads(teacher),opsBefore=reads(ops),began=Date.now();
  const published=await publish(first);
  await Promise.all([visible(teacher,'policy-published-teacher',firstTitle,began,teacherBefore,true),visible(ops,'policy-published-ops',firstTitle,began,opsBefore,true)]);
  assert.equal(await learner.page.getByText(firstTitle,{exact:true}).count(),0);
  assert.equal(reads(learner)-learnerBefore,0,'Unaffected learner should not refresh for a staff policy');
  let previous=reads(teacher),started=Date.now();await ack(teacher,published);await visible(teacher,'policy-acknowledged',firstTitle,started,previous,false);
  assert.ok(await ops.page.getByText(firstTitle,{exact:true}).first().isVisible(),'A different staff member still owes acknowledgement');
  const second=await prepare(secondTitle,['student']);const previousOps=reads(ops),previousLearner=reads(learner);started=Date.now();
  const replacement=await publish(second);
  await Promise.all([visible(ops,'policy-old-audience-retired',firstTitle,started,previousOps,false),visible(learner,'policy-new-audience-published',secondTitle,started,previousLearner,true)]);
  assert.equal(await ops.page.getByText(secondTitle,{exact:true}).count(),0);
  assert.equal(await teacher.page.getByText(secondTitle,{exact:true}).count(),0);
  previous=reads(learner);started=Date.now();await ack(learner,replacement);await visible(learner,'policy-learner-acknowledged',secondTitle,started,previous,false);
  const staffLibrary=await get(ops.context,root+'/policies/'),learnerLibrary=await get(learner.context,root+'/policies/');
  assert.ok(!staffLibrary.policies.some(row=>[published.id,replacement.id].includes(row.id)));
  assert.ok(learnerLibrary.policies.some(row=>row.id===replacement.id&&row.acknowledgement_id));
  result.exactAudience=true;assert.equal(result.errors.length,0);assert.ok(result.reads.every(read=>read.status===200));result.status='passed';
 }catch(error){result.failure=error.message;throw error}
 finally{
  if(result.status!=='passed')for(const s of sessions)if(s.page)await s.page.screenshot({path:`${out}/failure-${s.role}.png`}).catch(()=>{});
  await Promise.all(sessions.map(s=>post(s.context,'/api/v1/auth/logout/',{}).catch(()=>{})));
  await fs.writeFile(`${out}/browser-policy-live.json`,JSON.stringify(result,null,2)+'\n');await browser.close();
 }
})().catch(error=>{console.error(error.message);process.exitCode=1});
