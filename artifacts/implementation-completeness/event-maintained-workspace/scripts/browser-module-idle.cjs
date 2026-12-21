const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,password=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const targets=[
  {role:'dc_admin',area:'insights',key:'institution',source:/principal-insights|analytics|insights/},
  {role:'dc_teacher',area:'timetable',key:'schedule',source:/schedule-planning|calendar|timetable|activities/},
  {role:'dc_student',area:'assessments',source:/assessments|academic-reports/},
  {role:'dc_parent',area:'fees',source:/fees/},
  {role:'dc_ops',area:'facilities',source:/facilities/},
  {role:'dc_reception',area:'in-out',source:/gate|visits/},
  {role:'dc_counsellor',area:'care',source:/restricted-care/},
];
const report={status:'failed',views:[],errors:[]};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
  const browser=await webkit.launch({headless:true}),sessions=[];
  const command=async(context,path,data)=>{
    await context.request.get(origin+'/api/v1/auth/csrf/');
    const csrf=decodeURIComponent((await context.cookies(origin)).find(c=>c.name==='csrftoken').value);
    const r=await context.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':csrf}});
    assert.ok(r.ok(),path+' '+r.status());return r.json().catch(()=>null);
  };
  try{
    for(const [i,target] of targets.entries()){
      const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true,colorScheme:'dark',extraHTTPHeaders:{'X-Forwarded-For':`192.0.2.${100+i}`}});
      sessions.push(context);
      await command(context,'/api/v1/auth/login/',{identifier:target.role,password});
      await command(context,'/api/v1/auth/active-school/',{school_id:school});
      const manifest=await (await context.request.get(origin+'/api/v1/workspace')).json();
      const area=manifest.areas.find(value=>value.key===target.area);
      assert.ok(area,'area unavailable '+target.role);
      const surface=target.key?area.surfaces.find(value=>value.key===target.key):area.surfaces[0];
      const page=await context.newPage(),view={role:target.role,area:target.area,href:surface?.href??area.href,reads:[],idleReads:[]};
      report.views.push(view);
      page.on('pageerror',e=>report.errors.push({role:target.role,message:e.message}));
      page.on('response',r=>{
        const path=new URL(r.url()).pathname;
        if(r.request().method()==='GET'&&path.startsWith('/api/v1/'))view.reads.push({path,status:r.status(),at:Date.now()});
      });
      await page.goto(origin+view.href,{waitUntil:'domcontentloaded'});
      const began=Date.now();
      while(!view.reads.some(r=>r.path==='/api/v1/events/stream/'&&r.status===200)||!view.reads.some(r=>r.status===200&&target.source.test(r.path))){
        if(Date.now()-began>35000)throw Error('No authenticated module read/stream for '+target.role+' '+view.href);
        await delay(200);
      }
      await page.screenshot({path:`${out}/${target.area}.png`});
    }
    // Wait across the old default 60-second interval after every scope is mounted.
    await delay(5000);const start=Date.now();
    await delay(65000);
    for(const view of report.views){
      const target=targets.find(t=>t.role===view.role);
      view.idleReads=view.reads.filter(r=>r.at>=start&&(r.path==='/api/v1/workspace'||target.source.test(r.path)));
      assert.equal(view.idleReads.length,0,`Unexpected idle owner read: ${view.role}`);
    }
    assert.equal(report.errors.length,0);report.status='passed';
  }catch(e){report.failure=e.message;throw e;}
  finally{
    for(const context of sessions)await command(context,'/api/v1/auth/logout/',{}).catch(()=>{});
    await fs.writeFile(out+'/browser-module-idle.json',JSON.stringify(report,null,2)+'\n');
    await browser.close();
  }
})().catch(e=>{console.error(e.message);process.exitCode=1});
