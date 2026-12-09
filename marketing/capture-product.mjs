import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { openSample, origin } from './capture/offline-app.mjs';

const directory = process.env.APP2_WEB_EXPORT;
assert(directory, 'Set APP2_WEB_EXPORT to the local app2 Expo web export');
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
const schedule = '/areas/timetable/schedule?scope=self&student_id=sample-learner&date=2026-12-09';
const insights = '/areas/insights/attendance?scope=institution';
const screens = [
  ['overview','admin','/today','Morning attendance'],
  ['attendance','admin','/areas/attendance/registers','To record'],
  ['family','parent','/today','Aarav’s school day'],
  ['teacher','staff','/today','Mathematics · Class 7A'],
  ['student','student','/today','Mathematics'],
  ['work','admin','/work','Work'],
  ['insights','admin',insights,'Recorded attendance'],
  ['insights-desktop','admin',insights,'Recorded attendance'],
  ['planner','student',schedule,'Published periods'],
  ['planner-desktop','student',schedule,'Published periods'],
];
try {
  await mkdir('public/screens',{recursive:true});
  for (const [name,role,path,heading] of screens) {
    const wide = name.endsWith('-desktop');
    const viewport = wide ? {width:1440,height:980} : {width:430,height:900};
    const {page,context,errors}=await openSample(browser,directory,role,viewport,2);
    try {
      await page.goto(origin+path);
      await page.getByRole('heading',{name:heading,exact:true}).waitFor();
      await page.getByRole('button',{name:'Assistant',exact:true}).waitFor();
      if(name==='work') await page.getByRole('button',{name:/Task, Mathematics register/}).waitFor();
      await page.evaluate(()=>document.fonts.ready);
      const png = await page.screenshot();
      assert.deepEqual(errors,[]);
      for(const [suffix,width] of [['',wide?1920:860],['-small',wide?800:430]]) {
        await sharp(png).resize({width}).webp({quality:88,effort:6}).toFile('public/screens/'+name+suffix+'.webp');
      }
      console.log('Captured',name);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
