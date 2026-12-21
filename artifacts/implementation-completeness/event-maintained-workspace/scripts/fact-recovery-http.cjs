const {request}=require(process.env.PLAYWRIGHT_PACKAGE || 'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const ctx=await request.newContext({baseURL:'https://127.0.0.1:8443',ignoreHTTPSErrors:true});
 const csrf=async()=>{await ctx.get('/api/v1/auth/csrf/');return decodeURIComponent((await ctx.storageState()).cookies.find(c=>c.name==='csrftoken').value)};
 const post=async(path,data)=>ctx.post(path,{data,headers:{Origin:'https://127.0.0.1:8443','X-CSRFToken':await csrf()}});
 try{
  assert.equal((await post('/api/v1/auth/login/',{identifier:'dc_ops',password:process.env.SYNTHETIC_PASSWORD})).status(),200);
  assert.equal((await post('/api/v1/auth/active-school/',{school_id:process.env.SYNTHETIC_SCHOOL})).status(),200);
  const response=await ctx.get('/api/v1/workspace');const body=await response.json();
  assert.equal(response.status(),200);
  const phase=process.env.RECOVERY_PHASE, partial=phase==='corrupt';
  assert.equal(body.work.coverage,partial?'partial':'complete');assert.equal(Boolean(body.read_cursor),!partial);
  if(partial)assert.ok(body.work.limitations.includes('Repair work is awaiting its current source projection.'));
  else assert.ok(body.work.items.some(item=>item.source?.id===process.env.SYNTHETIC_REPAIR));
  assert.ok(body.areas.some(area=>area.key==='facilities'));
  console.log(JSON.stringify({phase,status:response.status(),coverage:body.work.coverage,readCursor:!!body.read_cursor,limitations:body.work.limitations,areas:body.areas.length,items:body.work.total}));
 }finally{await post('/api/v1/auth/logout/',{});await ctx.dispose()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
