import assert from 'node:assert/strict';
import test from 'node:test';
import type { ResourceReceipt, ResourcePart } from '../../packages/contracts/src/wire/features/resources/resourceApi';
import { resourceReceiptDetail, resourceReceiptTitle } from '../src/lib/resource-history-presentation';
const base:ResourceReceipt={id:'receipt',action:'issued',actor_label:'Custodian',observed_at:'physical-time',recorded_at:'record-time',reason:null,note:null,due_at:null,previous_due_at:null,supersedes_receipt_id:null,question_id:null,parts:[]};
const date=(value:string)=>`[${value}]`;
test('issue and return label observed events correctly and retain recorded time separately',()=>{
 assert.equal(resourceReceiptTitle('issued'),'Issued');assert.equal(resourceReceiptDetail(base,[],date),'Custodian · Recorded [record-time]\nIssued [physical-time]');
 const value=resourceReceiptDetail({...base,action:'return_recorded'},[],date);assert.match(value,/Recorded \[record-time\]/);assert.match(value,/Received \[physical-time\]/);
 assert.equal(resourceReceiptTitle('return_recorded'),'Return recorded');assert.equal(resourceReceiptTitle('return_corrected'),'Return corrected');
});
test('return corrections use neutral observation wording even when a mistaken return is reopened',()=>{
 const parts:ResourcePart[]=[{id:'p',label:'Camera',quantity:1,returned_quantity:1,outstanding_quantity:0,condition:'usable'}];
 for(const recorded of [[],[{part_id:'p',quantity:1,condition:'usable' as const}]]){
  const receipt:ResourceReceipt={...base,action:'return_corrected',supersedes_receipt_id:'original',reason:'Corrected record',parts:recorded};
  const view=resourceReceiptDetail(receipt,parts,date);
  assert.match(view,/Custodian · Recorded \[record-time\]/);assert.match(view,/Observed \[physical-time\]/);assert.doesNotMatch(view,/Received/);
  assert.match(view,/Corrects an earlier return/);assert.match(view,/Corrected record/);
  if(recorded.length)assert.match(view,/Camera · 1 · usable/);else assert.doesNotMatch(view,/Camera/);
 }
});
test('other actions, null observation and unknown future actions do not invent physical receipt',()=>{
 const names:Record<string,string>={due_changed:'Due date changed',question_asked:'Question asked',replied:'Reply recorded',resolved:'Question resolved',custody_changed:'Custodian changed',future_state:'Future state'};
 for(const [action,title] of Object.entries(names)){assert.equal(resourceReceiptTitle(action),title);assert.match(resourceReceiptDetail({...base,action},[],date),/Observed \[physical-time\]/);assert.doesNotMatch(resourceReceiptDetail({...base,action},[],date),/Received/);}
 assert.equal(resourceReceiptDetail({...base,observed_at:null},[],date),'Custodian · Recorded [record-time]');
});
test('receipt detail retains parts, correction and notes without changing input',()=>{
 const parts:ResourcePart[]=[{id:'p',label:'Camera',quantity:1,returned_quantity:1,outstanding_quantity:0,condition:'held'}];
 const receipt:ResourceReceipt={...base,action:'return_corrected',parts:[{part_id:'p',quantity:1,condition:'held'}],supersedes_receipt_id:'old',note:'Checked in person'};
 const original=JSON.stringify({receipt,parts}),view=resourceReceiptDetail(receipt,parts,date);
 assert.match(view,/Camera · 1 · Needs checking/);assert.match(view,/Corrects an earlier return; original evidence retained/);assert.match(view,/Checked in person/);assert.equal(JSON.stringify({receipt,parts}),original);
});

test('due-date history uses the retained deadline clock independently of evidence timestamps', () => {
  const receipt: ResourceReceipt = { ...base, action: 'due_changed', observed_at: null,
    previous_due_at: '2030-03-03T03:30:00.000Z', due_at: '2030-03-03T05:15:00.000Z' };
  const view = resourceReceiptDetail(receipt, [], date, value => `[Honolulu ${value}]`);
  assert.match(view, /Recorded \[record-time\]/);
  assert.match(view, /Previously due \[Honolulu 2030-03-03T03:30:00.000Z\]/);
  assert.match(view, /Due \[Honolulu 2030-03-03T05:15:00.000Z\]/);
});
