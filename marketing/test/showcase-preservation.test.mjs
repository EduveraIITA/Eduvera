import mediaDigests from '../src/showcase-media.json' with { type: 'json' };
import {showcaseUrl} from '../src/showcase-media.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const baseline=JSON.parse(readFileSync(new URL('./showcase-baseline.json',import.meta.url)));
const source=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const hash=value=>createHash('sha256').update(value).digest('hex');
test('showcase components and stylesheet match the reviewed baseline',()=>{
 for(const [name,expected] of Object.entries(baseline.components)){
  const start=source.indexOf('function '+name+'(');let end=source.indexOf('\nfunction ',start+1);
  if(end<0)end=source.indexOf('\nexport function App',start);
  assert.equal(hash(source.slice(start,end)),expected,name);
 }
 for(const [path,expected] of Object.entries(baseline.files))assert.equal(hash(readFileSync(new URL('../'+path,import.meta.url))),expected,path);
});

test('each public showcase file has a URL keyed to its bytes',()=>{
 const publicDir=new URL('../public/',import.meta.url);
 const files=['screens','demos'].flatMap(dir=>readdirSync(new URL(dir+'/',publicDir)).map(name=>'/'+dir+'/'+name));
 assert.deepEqual(Object.keys(mediaDigests).sort(),files.sort());
 for(const path of files){
  const digest=hash(readFileSync(new URL('.'+path,publicDir)));
  assert.equal(mediaDigests[path],digest,path);
  assert.equal(showcaseUrl(path),path+'?v='+digest.slice(0,12));
 }
});
