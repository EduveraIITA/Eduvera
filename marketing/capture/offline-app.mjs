import { extname, resolve, sep } from 'node:path';
import { sampleResponse } from './sample-campus.mjs';

export const origin = 'https://showcase.invalid';
const types = {'.js':'text/javascript','.html':'text/html','.png':'image/png','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2','.ico':'image/x-icon','.wasm':'application/wasm'};
export async function openSample(browser, exportDirectory, role, viewport, deviceScaleFactor = 1, videoDirectory) {
  const root = resolve(exportDirectory);
  const context = await browser.newContext({ viewport, deviceScaleFactor, serviceWorkers:'block',
    locale:'en-IN', timezoneId:'Asia/Kolkata', colorScheme:'light',
    ...(videoDirectory ? {recordVideo:{dir:videoDirectory,size:viewport}} : {}),
  });
  const errors = [];
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if(url.origin !== origin || request.method() !== 'GET') {
      errors.push('Unexpected request '+request.method()+' '+url.pathname);
      return route.abort();
    }
    if(url.pathname.startsWith('/api/')) {
      const json = sampleResponse(role,url);
      if(json !== undefined) return route.fulfill({json});
      errors.push('Missing sample response for '+url.pathname);
      return route.fulfill({status:404,json:{detail:'No capture fixture'}});
    }
    const file = request.resourceType()==='document' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    const path = resolve(root,file);
    if(!path.startsWith(root+sep))return route.abort();
    try {await route.fulfill({path,contentType:types[extname(path)]});}
    catch {errors.push('Missing app asset '+file);await route.abort();}
  });
  const page = await context.newPage();
  page.on('pageerror', e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-09T03:30:00Z'));
  page.setDefaultTimeout(12000);
  return {context,page,errors};
}
