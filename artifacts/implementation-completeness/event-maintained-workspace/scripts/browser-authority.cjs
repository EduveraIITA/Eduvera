const {webkit}=require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const fs=require('node:fs/promises'),assert=require('node:assert/strict');
const origin='https://127.0.0.1:8443',school=process.env.SYNTHETIC_SCHOOL,pass=process.env.SYNTHETIC_PASSWORD,out=process.env.PROOF_DIR;
const report={status:'failed',streams:[],revocation:[]};
(async()=>{
  const browser=await webkit.launch({headless:true});
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  const csrf=async()=>{
    await context.request.get(origin+'/api/v1/auth/csrf/');
    return decodeURIComponent((await context.cookies(origin)).find(cookie=>cookie.name==='csrftoken').value);
  };
  const post=async(path,data)=>context.request.post(origin+path,{data,headers:{Origin:origin,'X-CSRFToken':await csrf()}});
  const wait=async(predicate,timeout=15000)=>{
    const start=Date.now();while(!await predicate()){if(Date.now()-start>timeout)throw Error('Stream did not reach the expected state');await new Promise(resolve=>setTimeout(resolve,100));}
  };
  try{
    assert.equal((await post('/api/v1/auth/login/',{identifier:'dc_teacher',password:pass})).status(),200);
    assert.equal((await post('/api/v1/auth/active-school/',{school_id:school})).status(),200);
    const open=async(name)=>{
      const page=await context.newPage();
      page.on('response',response=>{if(new URL(response.url()).pathname==='/api/v1/events/stream/')report.streams.push({page:name,status:response.status()});});
      await page.goto(origin+'/today',{waitUntil:'domcontentloaded'});
      await page.getByText(/Campus at a glance|Coming up|Your day|Today.s schedule/).first().waitFor({timeout:30000});
      return page;
    };
    const first=await open('leader');await wait(()=>report.streams.some(stream=>stream.status===200));
    const peer=await open('peer');await peer.waitForTimeout(1100);
    assert.equal(report.streams.filter(stream=>stream.status===200).length,1);
    const start=Date.now();assert.ok([200,204].includes((await post('/api/v1/auth/logout/',{})).status()));
    await Promise.all([['leader',first],['peer',peer]].map(async([name,page])=>{
      await page.getByText(/Welcome back|Sign in to|Sign in/).first().waitFor({timeout:28000});
      report.revocation.push({page:name,elapsedMs:Date.now()-start});
      await page.screenshot({path:`${out}/revoked-${name}.png`});
    }));
    assert.ok(report.revocation.every(item=>item.elapsedMs<28000));
    report.status='passed';
  }catch(error){report.failure=error.message;throw error;}
  finally{await fs.writeFile(`${out}/browser-authority.json`,JSON.stringify(report,null,2)+'\n');await browser.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1});
