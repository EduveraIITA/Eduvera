import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as results from '../../packages/contracts/src/result-presentation';

const require = createRequire(import.meta.url);
const Box = ({children,title}: React.PropsWithChildren<{title?: string}>) => React.createElement('div', null, title, children);
const Row = ({title,detail}: {title?: string; detail?: string}) => React.createElement('div', null, title, ' ', detail);
const Facts = ({items}: {items: Array<{label: string; value: React.ReactNode}>}) => React.createElement('div', null, items.map((item,index) => React.createElement('div',{key:index},item.label,': ',item.value)));

test('report release masks withheld results but retains completed results and descriptive context', async () => {
 const {JSDOM} = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
 const prior = {window:globalThis.window,document:globalThis.document,IS_REACT_ACT_ENVIRONMENT:(globalThis as any).IS_REACT_ACT_ENVIRONMENT};
 Object.assign(globalThis,{window:dom.window,document:dom.window.document,IS_REACT_ACT_ENVIRONMENT:true});
 const root=require('react-dom/client').createRoot(dom.window.document.getElementById('root'));
 const deps: Record<string, unknown> = {
  '../lib/workspace-labels': require('../src/lib/workspace-labels'),
  react:React,'react/jsx-runtime':require('react/jsx-runtime'),'react-native':{View:Box},
  '../../../packages/contracts/src/result-presentation':results,
  '../lib/academic-report-context':{reportContextKind:()=> 'class_term',reportLearnerCommentEndpoint:()=>null},
  '../lib/academic-report-command':{reportCommandKind:()=>null},
  '../lib/published-marksheet':{reportPrintPacketSize:40},
  '../ui/components':{Section:Box,Empty:Box,Row,SearchField:()=>null,Field:()=>null,Notice:Box},
  '../ui/DomainControls':{Disclosure:Box,InfoDisclosure:Box,Facts,ControlButton:()=>null,ChoiceMenu:()=>null},
  './DomainScreenSupport':{DomainText:Box,DomainPages:()=>null},
  './reports/PrintMarksheetControls':{PublishedPrintControls:()=>null},
  './reports/AcademicReportForms':{PolicyDetails:()=>null},
 };
 const source=readFileSync(new URL('../src/features/ReportsScreen.tsx',import.meta.url),'utf8')+'\nexports.__ReportBatch = ReportBatch;';
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const exports={} as {__ReportBatch:React.ComponentType<any>};
 runInNewContext(code,{exports,URLSearchParams,Date,require:(name:string)=>deps[name]??{}});
 const student=(id:string,outcome:string,overall:string)=>({id,first_name:id,last_name:'Learner',outcome,overall_percentage:overall,overall_grade:'',admission_number:null,roll_number:null,cgpa:null,person_id:null,class_teacher_comment:'',principal_comment:''});
 const subject=(id:string,owner:string,outcome:string,percentage:string,grade:string)=>({id,report_student_id:owner,subject_name:`Subject ${id}`,outcome,percentage,grade,passed:true,course_code:`Code ${id}`,credits:'3'});
 const detail={batch:{id:'batch',revision:1,status:'published',sequence:1,result_policy:null},students:[student('whole','withheld','97.12'),student('subject','complete','71.19'),student('complete','complete','80.56')],subjects:[subject('whole-subject','whole','complete','93.14','HIDDENWHOLE'),subject('one-subject','subject','withheld','91.11','HIDDENSUBJECT'),subject('clear-subject','complete','complete','83.23','VISIBLEGRADE')],components:[{id:'c1',report_subject_id:'whole-subject',component_name:'Coursework one',weight_percentage:'25',percentage:'94.71',outcome:'complete'},{id:'c2',report_subject_id:'one-subject',component_name:'Coursework two',weight_percentage:'25',percentage:'95.12',outcome:'complete'},{id:'c3',report_subject_id:'clear-subject',component_name:'Coursework three',weight_percentage:'25',percentage:'82.17',outcome:'complete'}]};
 detail.students[0]!.cgpa='8.27' as any;
 const before=JSON.stringify(detail);
 try {
  await act(async()=>root.render(React.createElement(exports.__ReportBatch,{detail,workspace:{},schoolId:'school',href:'/areas/reports/remarks',root:'/api',writer:{locked:false,busy:false},disabled:false,canCoordinate:false,receipt:null,onDirtyChange() {}})));
  const text=dom.window.document.body.textContent??'';
  for(const hidden of ['97.12','8.27','93.14','94.71','HIDDENWHOLE','91.11','95.12','HIDDENSUBJECT']) assert.ok(!text.includes(hidden),`Hidden result ${hidden} leaked`);
  for(const visible of ['71.19','80.56','83.23','82.17','VISIBLEGRADE','Code whole-subject','Code one-subject','Coursework one','Coursework two']) assert.ok(text.includes(visible),`Expected ${visible}`);
  assert.match(text, /Pass: Withheld/); assert.match(text, /Pass: Pass/);
  assert.ok((text.match(/Withheld/g)??[]).length>=6); assert.equal(JSON.stringify(detail),before);
 } finally {await act(async()=>root.unmount());dom.window.close();Object.assign(globalThis,prior);}
});
