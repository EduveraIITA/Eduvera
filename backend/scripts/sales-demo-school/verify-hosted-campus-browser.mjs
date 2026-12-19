import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import {fileURLToPath} from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const origin=process.env.SCHOOL_SALES_ORIGIN;assert.equal(origin,'https://thatcampus-sales-demo-367469594690.asia-south1.run.app');
const pinFile=process.env.SCHOOL_SALES_PIN_FILE;if(!process.env.SCHOOL_SALES_CATALOG_FILE)throw Error('A private approved catalogue file is required');if(!pinFile)throw Error('Private PIN file required');
const pin=(await readFile(pinFile,'utf8')).trim();assert.match(pin,/^\d{4}$/);
const expectedRelease=process.env.SCHOOL_SALES_EXPECTED_RELEASE;assert.match(expectedRelease??'',/^[a-f0-9]{40}$/);
const root=fileURLToPath(new URL('../../../',import.meta.url));
const state=resolve(process.env.SCHOOL_SALES_STATE_DIR??join(root,'.runtime/sales-demo-school'));
const evidence=resolve(process.env.SCHOOL_SALES_EVIDENCE_DIR??join(root,'artifacts/sales-demo-school/live'));
const foundation = JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
const expectedLayout=JSON.parse(await readFile(join(state,'layout-receipt.json'),'utf8'));assert.equal(expectedLayout.version,5);assert.equal(expectedLayout.operationalAssets,127);
const catalog=JSON.parse(await readFile(process.env.SCHOOL_SALES_CATALOG_FILE,'utf8')).find(d=>d.id==='school');assert.ok(catalog&&catalog.institution_id===foundation.schoolId);const owner=catalog.accounts.find(a=>a.id==='owner');assert.ok(owner&&owner.user_id===foundation.actorUserIds.owner);
const playwright = createRequire(process.env.SCHOOL_SALES_PLAYWRIGHT_PACKAGE??'/Users/abhishekyadav/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')('playwright');
const browser = await playwright.chromium.launch({executablePath:process.env.SCHOOL_SALES_CHROME_EXECUTABLE??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const receipt={origin,schoolId:foundation.schoolId,campusId:foundation.campusId,startedAt:new Date().toISOString(),checks:[],screens:[],errors:[],apiErrors:[],unexpectedRequests:[],unexpectedMutations:[],status:'started'};
const receiptPath=join(evidence,'campus-browser-receipt.json');
const base=`/api/v1/schools/${foundation.schoolId}`, sceneRoot=`${base}/campus-scenes/${foundation.campusId}`;
const route=`/more/virtual-campus?campus_id=${foundation.campusId}`;
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const ctx = await browser.newContext({viewport:{width:393,height:852},hasTouch:true,locale:'en-IN',colorScheme:'light'});
await mkdir(evidence,{recursive:true});
await ctx.route('**/*',r=>{
 const url=new URL(r.request().url()),method=r.request().method();
 if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol)){receipt.unexpectedRequests.push(url.origin);return r.abort();}
 if(url.pathname.startsWith('/api/')&&!['GET','HEAD','OPTIONS'].includes(method)&&!['/api/v1/auth/sales-demo/unlock/','/api/v1/auth/sales-demo/login/','/api/v1/auth/logout/','/api/v1/auth/logout'].includes(url.pathname)){receipt.unexpectedMutations.push({method,path:url.pathname});return r.abort();}
 return r.continue();
});
const page=await ctx.newPage(); page.setDefaultTimeout(90000);
await ctx.addInitScript(origin => {if(location.origin===origin && !localStorage.getItem('thatcampus:appearance')) localStorage.setItem('thatcampus:appearance','light');},origin);
page.on('pageerror',e=>receipt.errors.push(e.message));page.on('console',msg=>{if(['error','warning'].includes(msg.type())) console.log('console',msg.type(),msg.text().slice(0,250))});page.on('requestfailed',r=>console.log('network failed',new URL(r.url()).pathname,r.failure()?.errorText));
page.on('response',r=>{const url=new URL(r.url());if(url.pathname.startsWith('/api/')&&r.status()>=400)receipt.apiErrors.push({path:url.pathname,status:r.status()});});
async function read(path){const r=await ctx.request.get(origin+path);receipt.checks.push({path,status:r.status()});assert.equal(r.status(),200,path);return r.json();}
const button=(name)=>page.getByRole('button',{name,exact:typeof name==='string'});
async function ready(kind='map') {
 await button('Find a place').waitFor({state:'visible'});
 await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>c.getBoundingClientRect().width>100&&c.getBoundingClientRect().height>100));
 if(kind==='floor') await button('Choose floor').waitFor({state:'visible'});
 await page.waitForTimeout(450);
}
async function save(name,opts={}){
 await page.waitForTimeout(350);
 const info=await page.evaluate(()=>({text:document.body.innerText,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),canvas:[...document.querySelectorAll('canvas')].map(c=>({width:Math.round(c.getBoundingClientRect().width),height:Math.round(c.getBoundingClientRect().height)})).filter(c=>c.width>0&&c.height>0)}));
 assert.equal(info.overflow,0,'Unexpected horizontal overflow');
 assert.ok(!/Your session could not be confirmed|Something went wrong|Campus access could not refresh|Your campuses could not be loaded|This floor could not be verified|Layout editing is unavailable/.test(info.text),'Unexpected map failure');
 const filename=`campus-${name}.png`;
 await page.screenshot({path:join(evidence,filename),animations:'disabled'});
 receipt.screens.push({name,file:filename,route:new URL(page.url()).pathname+new URL(page.url()).search,viewport:page.viewportSize(),horizontalOverflow:info.overflow,canvas:info.canvas,observed:opts.observed??[]});
 await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n');
 console.log('Captured',name);
}
async function selectBuilding(label){
 await button('Find a place').click();
 await page.getByLabel('Place name',{exact:true}).fill(label);
 const row=page.getByText(label,{exact:true}).locator('xpath=ancestor::*[@role="button"][1]').first();
 await row.click();
 await button('Search inside this building').waitFor({state:'visible'});
}
async function clickFloor(name){await button(new RegExp('^'+escape(name)+', Floor plan')).click();await ready('floor');}
async function switchFloor(name){await button('Choose floor').click();await button(name).click();await ready('floor');}
async function expand(){const control=button('Expand map details');if(await control.isVisible())await control.click();}
try{
 const release=await ctx.request.get(origin+'/releasez');assert.equal(release.status(),200);assert.equal((await release.json()).release_sha,expectedRelease);
 await page.goto(origin+'/login',{waitUntil:'domcontentloaded'});
 const field=page.getByLabel('Sales PIN',{exact:true});await field.fill(pin);await button('Continue').click();await page.getByText('Choose a demo',{exact:true}).waitFor();await button('School').click();await page.getByText('Choose an account',{exact:true}).waitFor();
 const manifestRead=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/workspace'&&r.status()===200,{timeout:90000});
 await button(new RegExp('^'+escape(owner.label)+'(?:,|$)')).click();
 await page.waitForFunction(()=>document.body.innerText.includes('Today')&&document.body.innerText.includes('Areas'),{},{timeout:90000});
 const manifest=await (await manifestRead).json();
 assert.equal(manifest.context.institution_id,foundation.schoolId);assert.equal(manifest.context.actor_user_id,foundation.actorUserIds.owner);
 const published=await read(`${sceneRoot}/published/`);assert.equal(published.scene?.version,expectedLayout.version);assert.equal(published.places.length,expectedLayout.places);
 const ops=await read(`${base}/campus-view/operations?campus_id=${foundation.campusId}`);assert.deepEqual(ops.publication,{id:published.scene.id,version:published.scene.version});
 const elements=published.scene.document.elements;assert.equal(elements.length,expectedLayout.elements);assert.equal(ops.assets.length,127);
 const shortRooms=['CLASS-6A','CLASS-6B','CLASS-7A','CLASS-7B','CLASS-8A','CLASS-8B','CLASS-9A','CLASS-9B','CLASS-10A','CLASS-10B'].map(code=>{const room=elements.find(e=>e.kind==='room'&&e.space_id===foundation.places[code]);assert.ok(room);assert.equal(room.label,code.replace('CLASS-','Class '));return {code,label:room.label};});receipt.shortRoomLabels=shortRooms;
 const building=elements.find(e=>e.kind==='building'&&e.space_id===foundation.places.BUILDING);assert.ok(building,'Canonical building not mapped');
 const ground=published.places.find(p=>p.id===foundation.places.GROUND);const first=published.places.find(p=>p.id===foundation.places.FIRST);const second=published.places.find(p=>p.id===foundation.places.SECOND);const administration=elements.find(e=>e.kind==='building'&&e.space_id===foundation.places['ADMIN-BLOCK']);const administrationFloor=published.places.find(p=>p.id===foundation.places['ADMIN-FLOOR']);assert.ok(ground&&first&&second&&administration&&administrationFloor,'Canonical floors required');
 const firstRooms=elements.filter(e=>e.kind==='room'&&e.floor_id===first.id&&e.space_id);
 const room=firstRooms.find(e=>e.space_id===foundation.places['COMPUTER-LAB']&&ops.assets.some(a=>a.space_id===e.space_id))??firstRooms.find(e=>ops.assets.some(a=>a.space_id===e.space_id));assert.ok(room,'Expected a mapped first-floor room with holding');
 const roomPlace=published.places.find(p=>p.id===room.space_id);assert.ok(roomPlace);
 const asset=ops.assets.find(a=>a.space_id===room.space_id&&a.reportable&&a.asset_tag);assert.ok(asset,'No reportable room resource');
 const inventory=await read(`${sceneRoot}/resources/?tracking_mode=all&space_id=${room.space_id}&page=1`);assert.ok(inventory.items.length);assert.ok(inventory.items.every(i=>i.space_id===room.space_id));
 receipt.publication={id:published.scene.id,version:published.scene.version,building:building.label,mappedElements:elements.length,canonicalPlaces:published.places.length,linkedAssets:ops.assets.length};
 receipt.target={room:roomPlace.name,spaceId:room.space_id,resource:asset.name,holdingId:asset.holding_id,tag:asset.asset_tag,firstFloor:first.name,groundFloor:ground.name,roomInventory:{total:inventory.total,items:inventory.items.map(i=>({name:i.name,mode:i.tracking_mode,quantity:i.quantity}))}};
 for(const [size,viewport] of [['mobile',{width:393,height:852}],['desktop',{width:1280,height:800}]]){
   await page.setViewportSize(viewport);
   await page.goto(origin+route,{waitUntil:'domcontentloaded'});
   await ready();
   await save(`${size}-overview`,{observed:['Published 2.5D campus map']});
   if(size==='mobile'){await button('Fit map').click();await save('mobile-fit-overview',{observed:['Entire campus fit using ordinary map control']});}
   if(size==='desktop'){await button('Full screen map').click();await button('Exit full screen').waitFor();await button('Fit map').click();await save(`${size}-fullscreen`,{observed:['Campus panorama with full available canvas']});await button('Exit full screen').click();}
   await selectBuilding(published.places.find(p=>p.id===foundation.places.BUILDING).name);
   assert.equal(await button('Directions to this place').isEnabled(),true);
   assert.equal(await page.getByText(/No reviewed walking connection reaches this place/).count(),0);
   await save(`${size}-building`,{observed:['Canonical building, walking directions enabled',building.label]});
   await clickFloor(ground.name);
   assert.ok((await button('Choose floor').innerText()).includes(ground.name));
   await save(`${size}-ground-floor`,{observed:[ground.name,'Published floor plan']});
   await switchFloor(second.name);
   await save(`${size}-second-floor`,{observed:[second.name,'Published floor plan']});
   await switchFloor(first.name);
   assert.ok((await button('Choose floor').innerText()).includes(first.name));
   await save(`${size}-first-floor`,{observed:[first.name,'Published floor plan']});
   await button(new RegExp('^'+escape(roomPlace.name)+',')).click();
   await ready('floor');
   await expand();
   const inventoryTitle=page.getByText('Room inventory',{exact:true});await inventoryTitle.waitFor();
   await page.getByText(inventory.items[0].name,{exact:true}).last().waitFor();
   await inventoryTitle.scrollIntoViewIfNeeded();
   await save(`${size}-room-inventory`,{observed:[roomPlace.name,'Room inventory',inventory.items[0].name]});
   const assetRow=button(new RegExp(escape(asset.asset_tag)));
   await assetRow.first().click();
   await page.getByText('Asset status',{exact:true}).waitFor();
   await button('Report problem').waitFor();
   await expand();
   await page.getByText('Asset status',{exact:true}).scrollIntoViewIfNeeded();
   assert.equal(await page.getByText(/No reviewed walking connection reaches this place/).count(),0);
   await save(`${size}-resource`,{observed:[asset.name,'Asset status','Report problem','Connected walking route']});
   await button('Report problem').click();
   await page.waitForURL(u=>u.pathname==='/areas/facilities'&&u.searchParams.get('holding_id')===asset.holding_id&&u.searchParams.get('space_id')===asset.space_id);
   await page.waitForFunction(()=>document.body.innerText.includes('Report problem')||document.body.innerText.includes('Report a problem')||document.body.innerText.includes('Report a repair')||document.body.innerText.includes('Report repair'));
   await page.getByText('Linked to this report',{exact:true}).waitFor();
   await page.getByText(new RegExp(escape(asset.asset_tag))).first().waitFor();
   await page.getByText('Linked to this report',{exact:true}).scrollIntoViewIfNeeded();
   await save(`${size}-facility-link`,{observed:['Existing facility report form prefilled from exact holding and space IDs; no submission',asset.asset_tag,'Linked to this report']});
   await page.goto(origin+route,{waitUntil:'domcontentloaded'});await ready();await selectBuilding(published.places.find(p=>p.id===foundation.places['ADMIN-BLOCK']).name);assert.equal(await button('Directions to this place').isEnabled(),true);await save(`${size}-administration-building`);
   await clickFloor(administrationFloor.name);await save(`${size}-administration-floor`,{observed:[administrationFloor.name]});
 }
 await page.goto(origin+route,{waitUntil:'domcontentloaded'});await ready();
 await selectBuilding(building.label);await clickFloor(ground.name);await switchFloor(first.name);
 await button(new RegExp('^'+escape(roomPlace.name)+',')).click();await ready('floor');await expand();
 await button('Directions to this place').click();await button('From · Choose starting place').click();
 await page.getByLabel('Find endpoint',{exact:true}).fill('Main gate');await button('Main gate').click();
 const routeNotice=page.getByText(/Reviewed drawing length|The route follows reviewed drawing links/);await routeNotice.waitFor({state:'visible'});
 await page.getByRole('switch',{name:'Use only declared step-free links',exact:true}).click();
 const liftLeg=page.getByText(/^Lift ·/).first();await liftLeg.waitFor({state:'visible'});await liftLeg.scrollIntoViewIfNeeded();
 assert.equal(await page.getByText(/No open reviewed route connects these places|No reviewed walking network/).count(),0);
 await save('desktop-step-free-directions',{observed:['Main gate to computer lab','Reviewed walking route','Declared step-free lift']});
 await button('Show First floor').click();await ready('floor');await save('desktop-step-free-first-floor',{observed:['Highlighted first-floor route segment']});
 await page.evaluate(()=>localStorage.setItem('thatcampus:appearance','dark'));

 await page.goto(origin+route,{waitUntil:'domcontentloaded'});await ready();
 await save('desktop-dark-overview',{observed:['Published 2.5D campus map','Dark appearance']});
 assert.equal(receipt.errors.length,0,'JavaScript errors');
 assert.equal(receipt.unexpectedRequests.length,0,'Unexpected external requests');
 assert.equal(receipt.unexpectedMutations.length,0,'Unexpected mutation attempts');
 assert.ok(!receipt.apiErrors.some(e=>e.status>=500),'Hosted API 5xx');
 receipt.status='passed';
}catch(e){receipt.status='failed';receipt.failure=String(e.message??e).split('\n')[0];console.error(receipt.failure);try{await page.screenshot({path:join(evidence,'campus-browser-failure.png')}); const body=await page.evaluate(()=>document.body.innerText); console.error(body.slice(0,2200));}catch{};process.exitCode=1;}
finally{
 const cookies=await ctx.cookies(origin);const csrf=cookies.find(c=>c.name==='csrftoken')?.value;
 if(csrf){const r=await ctx.request.post(origin+'/api/v1/auth/logout/',{headers:{'X-CSRFToken':csrf}}).catch(()=>null);receipt.logout=r?.status()??null;}
 receipt.finishedAt=new Date().toISOString();await writeFile(receiptPath,JSON.stringify(receipt,null,2)+'\n');await ctx.close();await browser.close();
}
