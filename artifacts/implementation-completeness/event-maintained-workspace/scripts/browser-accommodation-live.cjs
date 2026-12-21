const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const origin='https://127.0.0.1:8443',password=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const result={status:'failed',updates:[],reads:[],errors:[]};
const command=(expected_revision=0)=>({command_id:crypto.randomUUID(),expected_revision});
(async()=>{
 const fixture=JSON.parse(await fs.readFile(process.env.SYNTHETIC_FIXTURE,'utf8'));
 const base=`/api/v1/schools/${fixture.school}/facilities/accommodation`,topology=`/api/v1/schools/${fixture.school}/institution-setup`;
 const browser=await webkit.launch({headless:true}),sessions=[];
 const mutate=async(s,path,data,method='POST')=>{
  await s.context.request.get(origin+'/api/v1/auth/csrf/');
  const csrf=decodeURIComponent((await s.context.cookies(origin)).find(cookie=>cookie.name==='csrftoken').value);
  const response=await s.context.request.fetch(origin+path,{method,data,headers:{Origin:origin,'X-CSRFToken':csrf}});
  if(!response.ok())throw Error(`${path.replace(fixture.school,'institution')} returned ${response.status()}: ${JSON.stringify(await response.json()).slice(0,350)}`);
  return response.status()===204?null:response.json();
 };
 const session=async(role)=>{
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark'});
  const s={context,role,snapshots:[]};sessions.push(s);
  await mutate(s,'/api/v1/auth/login/',{identifier:fixture[role].email,password});
  await mutate(s,'/api/v1/auth/active-school/',{school_id:fixture.school});return s;
 };
 const open=async(s)=>{
  s.page=await s.context.newPage();s.page.on('pageerror',error=>result.errors.push({role:s.role,message:error.message}));
  s.page.on('response',async response=>{
   const path=new URL(response.url()).pathname;if(!['/api/v1/workspace','/api/v1/events/stream/'].includes(path))return;
   result.reads.push({role:s.role,path,status:response.status(),at:Date.now()});
   if(path==='/api/v1/workspace'&&response.ok())try{s.snapshots.push({at:Date.now(),items:(await response.json()).work.items});}catch(e){result.errors.push({role:s.role,message:e.message});}
  });
  await s.page.goto(origin+'/work',{waitUntil:'domcontentloaded'});
  await s.page.getByText(/Open work|Nothing needs you right now|No work could be shown/).first().waitFor({timeout:40000});
  const began=Date.now();while(!s.snapshots.length||!result.reads.some(read=>read.role===s.role&&read.path==='/api/v1/events/stream/'&&read.status===200)){
   if(Date.now()-began>15000)throw Error(`No authenticated stream for ${s.role}`);await s.page.waitForTimeout(100);
  }
 };
 const reads=s=>result.reads.filter(r=>r.role===s.role&&r.path==='/api/v1/workspace').length;
 let stay;
 const step=async(label,expected,change)=>{
  const before=Object.fromEntries(sessions.map(s=>[s.role,reads(s)])),started=Date.now();
  await change();
  await Promise.all(expected.map(async([s,action,direction])=>{
   const deadline=started+8000;
   while(Date.now()<deadline){
    const latest=s.snapshots.at(-1),items=latest?.items.filter(item=>item.source?.id===stay.id)||[];
    if(latest?.at>=started&&reads(s)>before[s.role]&&(action===null?items.length===0:items.some(item=>item.source.action===action&&item.direction===direction))){
     result.updates.push({role:s.role,label,ms:Date.now()-started,reads:reads(s)-before[s.role],action,direction});
     if(direction==='needs_me') await s.page.getByText('Sana Offering Learner',{exact:true}).first().waitFor({state:'visible',timeout:3000});
     if(action===null) await s.page.getByText('Sana Offering Learner',{exact:true}).first().waitFor({state:'hidden',timeout:3000});
     await s.page.screenshot({path:`${out}/${label}-${s.role}.png`});return;
    }
    await s.page.waitForTimeout(100);
   }
   throw Error(`${label}: ${s.role} did not receive ${action} / ${direction}`);
  }));
  const other=sessions.find(s=>s.role==='other');assert.equal(reads(other)-before.other,0,`${label} refreshed an unrelated member`);
 };
 try{
  const owner=await session('owner'),resident=await session('resident'),replacement=await session('replacement'),other=await session('other');
  await mutate(owner,'/api/v1/onboarding/goals/',{goals:['accommodation']},'PUT');
  const campus=await mutate(owner,topology+'/campuses/',{name:'Fictional residential campus',code:'RES-'+crypto.randomUUID().slice(0,6),campus_type:'main',is_primary:true,timezone:'UTC'});
  const hostel=await mutate(owner,topology+'/spaces/',{campus_id:campus.id,name:'Maple hostel',code:'MAPLE',kind:'hostel',is_bookable:false});
  const space=await mutate(owner,topology+'/spaces/',{campus_id:campus.id,parent_space_id:hostel.id,name:'Maple Room 102',code:'MAPLE-102',kind:'residential_room',is_bookable:false});
  const type=await mutate(owner,base+'/room-types',{...command(),name:'Single room',default_capacity:1,allocation_mode:'whole_room'});
  const room=await mutate(owner,base+'/rooms',{...command(),space_id:space.id,room_type_id:type.id,sleeping_capacity:1,allocation_mode:'whole_room'});
  await Promise.all(sessions.map(open));
  await step('offer',[[resident,'respond','needs_me'],[owner,'await_respond','waiting']],async()=>{stay=await mutate(owner,base+'/stays',{...command(),resident_person_id:fixture.resident.person,room_id:room.id,coordinator_person_id:fixture.owner.person,recorder_person_id:fixture.owner.person,starts_at:new Date(Date.now()-1000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString(),expected_room_timezone:'UTC',access_mode:'no_tracked_item'});});
  const act=async(s,action,extra={})=>{stay=await mutate(s,`${base}/stays/${stay.id}/actions`,{...command(stay.revision),action,...extra});};
  await step('accept',[[owner,'move_in','needs_me'],[resident,'await_move_in','waiting']],()=>act(resident,'accept'));
  await step('handover',[[owner,null,null],[replacement,'move_in','needs_me']],()=>act(owner,'reassign',{coordinator_person_id:fixture.replacement.person,recorder_person_id:fixture.replacement.person,note:'Hand over responsibility to the new coordinator.'}));
  const formerReads=reads(owner);
  await step('move-in',[[replacement,null,null],[resident,null,null]],()=>act(replacement,'move_in',{observed_at:new Date().toISOString()}));
  assert.equal(reads(owner)-formerReads,0,'A former participant received a later move');
  await step('move-out',[[replacement,'coordinate','needs_me'],[resident,'await_coordinate','waiting']],()=>act(replacement,'move_out',{observed_at:new Date().toISOString(),destination_note:'Departed to the fictional family home.'}));
  await step('close',[[replacement,null,null],[resident,null,null]],()=>act(replacement,'close'));
  assert.equal(reads(owner)-formerReads,0,'A former participant received later private changes');
  assert.equal(result.errors.length,0);assert.ok(result.reads.every(r=>r.status===200));result.status='passed';result.exactAudience=true;
 }catch(error){result.failure=error.message;throw error;}finally{
  await fs.writeFile(`${out}/result.json`,JSON.stringify(result,null,2));await browser.close();
 }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
