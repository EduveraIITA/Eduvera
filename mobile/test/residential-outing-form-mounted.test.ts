import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
import React,{act} from 'react';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const Box=({children,title}:React.PropsWithChildren<{title?:string}>)=>React.createElement('div',null,title,children);
const Button=({title,disabled,onPress}:any)=>React.createElement('button',{disabled,onClick:onPress},title);
const Field=({label,value,placeholder,onChangeText}:any)=>React.createElement('input',{'aria-label':label,value,placeholder,onInput:(e:any)=>onChangeText(e.currentTarget.value)});
const TemporalField=({label,value,onChange,timeZone,precision,resolveRepeatedTimes}:any)=>React.createElement('input',{'aria-label':label,value,'data-zone':timeZone,'data-precision':precision,'data-repeat':String(resolveRepeatedTimes),onInput:(e:any)=>onChange(e.currentTarget.value)});
const ChoiceMenu=({label,value,options,onChange}:any)=>React.createElement('select',{'aria-label':label,value,onChange:(e:any)=>onChange(e.currentTarget.value)},options.map((option:any)=>React.createElement('option',{key:option.value,value:option.value},option.label)));
test('outing form labels its campus zone and examples while retaining exact time options and validation',async()=>{
 const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="root"></div>');const prior={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:(globalThis as any).IS_REACT_ACT_ENVIRONMENT};Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
 const root=require('react-dom/client').createRoot(dom.window.document.getElementById('root'));let writes=0;
 const data={can_request:true,timezone:'Asia/Kolkata',authorities:[{id:'guardian',label:'Guardian'}],outings:[]};
 const deps:Record<string,unknown>={react:React,'react/jsx-runtime':require('react/jsx-runtime'),'react-native':{View:Box,Text:Box},'../lib/use-departure-command':{useDepartureCommand:()=>({locked:false,busy:false,runKeyed:()=>{writes++;}})},'../lib/use-institution-calendar-preferences':{useInstitutionCalendarPreferences:()=>({locale:'en-GB'})},'../lib/query':{useApi:()=>({data,isError:false,isSuccess:true,isPending:false,refetch(){}})},'../ui/components':{Button,Empty:Box,Field,Loading:Box,Notice:Box,Row:Box,Section:Box},'../ui/DomainControls':{ChoiceMenu},'../ui/TemporalField':{TemporalField},'../ui/theme':{useTheme:()=>({colors:{muted:'#888'}})}};
 const source=readFileSync(new URL('../src/features/ResidentialOutings.tsx',import.meta.url),'utf8');const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;const exports={} as {FamilyResidentialOutings:React.ComponentType<any>};runInNewContext(code,{exports,URLSearchParams,Date,require:(name:string)=>deps[name]??{}});
 try{
  await act(async()=>root.render(React.createElement(exports.FamilyResidentialOutings,{school:'school',learner:'learner',href:'/areas/departure/plan'})));
  await act(async()=>[...dom.window.document.querySelectorAll('button')].find((b:any)=>b.textContent==='Request an outing')!.click());
  assert.match(dom.window.document.body.textContent,/Times use the campus time zone · Asia\/Kolkata/);
  for(const label of ['Pickup from','Pickup until','Return by']){const input=dom.window.document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;assert.equal(input.dataset.zone,'Asia/Kolkata');assert.equal(input.dataset.precision,'minute');assert.equal(input.dataset.repeat,'true');}
  assert.equal((dom.window.document.querySelector('input[aria-label="Destination"]') as HTMLInputElement).placeholder,'e.g. Family home');assert.equal((dom.window.document.querySelector('input[aria-label="Reason for the outing"]') as HTMLInputElement).placeholder,'e.g. Family visit');
  const send=[...dom.window.document.querySelectorAll('button')].find((b:any)=>b.textContent==='Send for warden review') as HTMLButtonElement;assert.equal(send.disabled,true);
  const fill=async(label:string,value:string)=>act(async()=>{const input=dom.window.document.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;input.value=value;input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
  await fill('Pickup from','2026-12-16T06:00:00.000Z');await fill('Pickup until','2026-12-16T07:00:00.000Z');await fill('Return by','2026-12-16T12:00:00.000Z');await fill('Destination','Family home');await fill('Reason for the outing','Family visit');
  const select=dom.window.document.querySelector('select[aria-label="Collecting guardian"]') as HTMLSelectElement;await act(async()=>{select.value='guardian';select.dispatchEvent(new dom.window.Event('change',{bubbles:true}));});assert.equal(send.disabled,false);assert.equal(writes,0);
 }finally{await act(async()=>root.unmount());dom.window.close();Object.assign(globalThis,prior);}
});
