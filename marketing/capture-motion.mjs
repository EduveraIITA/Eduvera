import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { openSample, origin } from './capture/offline-app.mjs';

const directory = process.env.APP2_WEB_EXPORT;
assert(directory, 'Set APP2_WEB_EXPORT to the local app2 Expo web export');
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
const size = {width:430,height:760};
const button = (page,name)=>page.getByRole('button',{name,exact:typeof name==='string'});
const heading = (page,name)=>page.getByRole('heading',{name,exact:true});
const schedule = '/areas/timetable/schedule?scope=self&student_id=sample-learner&date=2026-12-09';
const answer = /^Mathematics for Class 7A/;
const hold = page=>page.waitForTimeout(1300);

async function expandAnswer(page) {
  await button(page,'Assistant').click();
  await button(page,answer).click();
  await button(page,'Source checked').waitFor();
}
const films = [
  {name:'attendance',role:'admin',path:'/areas/attendance/registers',ready:p=>heading(p,'To record').waitFor(), async act(p) {
    await button(p,'Awaiting review · 1').click(); await p.getByText('1 matching register',{exact:true}).waitFor(); await hold(p);
    await button(p,'To record · 1').click(); await button(p,/^Mathematics · Class 7A/).waitFor(); await hold(p);
    await button(p,'Clear filters').click(); await heading(p,'Final').waitFor();
  }},
  {name:'timetable',role:'student',path:schedule,ready:p=>heading(p,'Published periods').waitFor(), async act(p) {
    await button(p,'Week').click(); await heading(p,'Monday').waitFor(); await hold(p);
    await button(p,'Day').click(); await button(p,/^Mathematics 09:00/).click(); await p.getByText('Room',{exact:true}).waitFor();
  }},
  {name:'family',role:'parent',path:'/today',ready:p=>heading(p,'Aarav’s school day').waitFor(), async act(p) {
    await button(p,'View timetable').click(); await heading(p,'Published periods').waitFor(); await hold(p);
    await button(p,/^Science 10:00/).click(); await p.getByText('Science lab',{exact:true}).waitFor();
  }},
  {name:'ai-context',role:'admin',path:'/today',ready:p=>button(p,'Assistant').waitFor(), async act(p) {
    await button(p,'Assistant').click(); await button(p,answer).waitFor(); await hold(p);
    await button(p,answer).click(); await button(p,'Source checked').waitFor();
  }},
  {name:'ai-sources',role:'admin',path:'/today',ready:expandAnswer, async act(p) {
    await button(p,'Source checked').click(); await p.getByText('Class 7A attendance registers',{exact:true}).waitFor(); await hold(p);
    await button(p,'Conversation history').click(); await p.getByText('Class 7A attendance',{exact:true}).waitFor();
  }},
];
try {
  await mkdir('public/demos',{recursive:true});
  const selected=process.argv.slice(2);
  for(const film of films.filter(f=>!selected.length||selected.includes(f.name))) {
    const start=performance.now();
    const {page,context,errors}=await openSample(browser,directory,film.role,size,1,'screenshots/motion-source');
    const video=page.video();
    let from, duration, poster;
    try {
      await page.goto(origin+film.path);
      await film.ready(page);
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForTimeout(400);
      from=(performance.now()-start)/1000;
      poster=await page.screenshot();
      await hold(page); await film.act(page); await page.waitForTimeout(1900);
      duration=(performance.now()-start)/1000-from;
      assert.deepEqual(errors,[]);
    } finally { await context.close(); }
    const output='public/demos/'+film.name;
    execFileSync('ffmpeg',['-loglevel','error','-y','-ss',from.toFixed(2),'-i',await video.path(),'-t',duration.toFixed(2),
      '-an','-vf','fps=24','-c:v','libx264','-preset','slow','-crf','20','-pix_fmt','yuv420p','-movflags','+faststart',output+'.mp4']);
    await sharp(poster).webp({quality:88}).toFile(output+'-poster.webp');
    assert((await stat(output+'.mp4')).size<1_500_000);
    console.log('Recorded',film.name);
  }
} finally { await browser.close(); }
