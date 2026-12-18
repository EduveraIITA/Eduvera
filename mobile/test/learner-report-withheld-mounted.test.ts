import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, {act} from 'react';
import ts from 'typescript';

const require=createRequire(import.meta.url);
const Box=({children,title,subtitle}:React.PropsWithChildren<{title?:string;subtitle?:string}>)=>React.createElement('div',null,title,subtitle,children);
const Row=({title,detail}:{title?:string;detail?:string})=>React.createElement('div',null,title,' ',detail);
const Facts=({items}:{items:Array<{label:string;value:React.ReactNode}>})=>React.createElement('div',null,items.map((x,i)=>React.createElement('div',{key:i},x.label,': ',x.value)));
const Result=({label,value,secondary,title,published}:{label?:string;value?:string;secondary?:string;title?:string;published?:string})=>React.createElement('div',null,title,' ',label,' ',value,' ',secondary,' ',published);

test('learner results mask withheld summaries and cumulative evidence without masking complete results',async()=>{
 const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="root"></div>');
 const prior={window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:(globalThis as any).IS_REACT_ACT_ENVIRONMENT};Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
 const root=require('react-dom/client').createRoot(dom.window.document.getElementById('root'));
 const subject=(id:string,outcome:string,grade:string,percentage:string)=>({id,subject_name:`Subject ${id}`,outcome,grade,percentage,course_code:`Code ${id}`,grade_points:null,credits:3,passed:true,assessment_ids:[]});
 const makeReport=(outcome:string)=>({batch_id:'batch',scheme_name:'Term report',term_name:'Term',academic_year:'2026',published_at:'2026-12-16T00:00:00Z',sequence:1,outcome,overall_percentage:'80.12',overall_grade:'SECRETGRADE',result_policy:{name:'Policy',version:1,configuration:{result_format:'percentage'}},cgpa:'8.27',subjects:[subject('one','withheld','SUBJECTSECRET','91.11'),subject('two','complete','VISIBLEGRADE','83.23')],cumulative_sources:[{course_code:'Code one',credits:3,grade_points:9.71,outcome:'complete',term_index:1,batch_id:'batch',report_subject_id:'one',included:true},{course_code:'Code two',credits:3,grade_points:7.41,outcome:'complete',term_index:1,batch_id:'batch',report_subject_id:'two',included:true}]});
 let report:any=makeReport('withheld');
 const deps:Record<string,unknown>={
  react:React,'react/jsx-runtime':require('react/jsx-runtime'),'react-native':{View:Box,Text:Box},
  '../../../packages/contracts/src/result-presentation':{reportPrimaryResult:(r:any)=>({label:'Overall',value:`${r.overall_percentage}%`,secondary:r.overall_grade}),assessmentPrimaryResult:()=>({}),creditNumber:String,resultNumber:String,policyDescription:()=> 'Frozen'},
  '../lib/query':{useApi:(path:string)=>({data:path.includes('academic-reports')?{learner:{person_id:'person',learner_id:'person',first_name:'A',last_name:'Learner'},reports:[report]}:{learner:{person_id:'person',learner_id:'person',first_name:'A',last_name:'Learner'},results:[]},dataUpdatedAt:1,isPending:false,isError:false,isRefetching:false,refetch(){}})},
  '../lib/workspace-labels':require('../src/lib/workspace-labels'),
  '../lib/report-attention':{publishedOwnReportAttentionProof:()=>null,publishedReportAttentionProof:()=>null},'../lib/use-report-attention':{useReportAttention(){}},
  '../ui/components':{Page:Box,Section:Box,ListGroup:Box,Row,Empty:Box,Notice:Box,LinkButton:()=>null,SearchField:()=>null},
  '../ui/DomainControls':{ChoiceMenu:()=>null,Facts,InfoDisclosure:Box},'../ui/BackNavigation':{ScreenBack:()=>null},
  './reports/PrintMarksheetControls':{PrintMarksheetControls:()=>null,PrintTranscriptControls:()=>null},'./reports/AcademicReportForms':{PolicyDetails:()=>null},
  './assessments/AssessmentViews':{PublishedResultSummary:Result,PublishedResultRow:Result,AssessmentPages:()=>null},
 };
 const source=readFileSync(new URL('../src/features/AssessmentsScreen.tsx',import.meta.url),'utf8');
 const output=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const exports={} as {NativeFamilyResults:React.ComponentType<any>};runInNewContext(output,{exports,URLSearchParams,Date,require:(name:string)=>deps[name]??{}});
 const render=(detail:boolean)=>act(async()=>root.render(React.createElement(exports.NativeFamilyResults,{href:`/areas/reports/progress?scope=mine&person_id=person${detail?'&report_batch_id=batch':''}`,schoolId:'school',personId:'person',label:'My reports',locale:'en-US',timeZone:'Pacific/Honolulu',onNavigate(){}})));
 try{
  const initial=JSON.stringify(report); await render(false);let text=dom.window.document.body.textContent??'';assert.match(text,/Withheld/);assert.match(text,/Published Dec 15, 2026/);assert.ok(!text.includes('SECRETGRADE'));assert.ok(!text.includes('80.12'));
  await render(true);text=dom.window.document.body.textContent??'';for(const hidden of ['SECRETGRADE','80.12','8.27','SUBJECTSECRET','91.11','VISIBLEGRADE','83.23','9.71','7.41'])assert.ok(!text.includes(hidden),`Hidden ${hidden}`);assert.match(text,/Withheld/);assert.equal(JSON.stringify(report),initial);
  report=makeReport('complete');await render(false);text=dom.window.document.body.textContent??'';assert.ok(text.includes('SECRETGRADE'));assert.ok(text.includes('80.12'));
  await render(true);text=dom.window.document.body.textContent??'';for(const hidden of ['SUBJECTSECRET','91.11','9.71','Withheld points'])assert.ok(!text.includes(hidden),`Subject-only hidden ${hidden}`);for(const shown of ['SECRETGRADE','80.12','VISIBLEGRADE','83.23','7.41 points','Withheld · Included','Term 1 · 3 credits'])assert.ok(text.includes(shown),`Expected ${shown}`);
 }finally{await act(async()=>root.unmount());dom.window.close();Object.assign(globalThis,prior);}
});
