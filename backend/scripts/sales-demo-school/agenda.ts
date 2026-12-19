import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { DemoContext } from './shared.js';

function localDate(offset: number) {
  const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`)+offset*86400000).toISOString().slice(0,10);
}
function stableKey(value:string) {
  const h=createHash('sha256').update(value).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}
interface Plan { id:string;revision:number; state:string;title:string;starts_on:string }

export async function seedSchoolAgenda(ctx:DemoContext) {
  const owner=ctx.actors.owner;
  const base=`/api/v1/schools/${ctx.schoolId}/activities`;
  const today=localDate(0),tomorrow=localDate(1);
  let first=tomorrow; while(new Date(`${first}T00:00:00Z`).getUTCDay()===0) first=localDate(2);
  const later=localDate(28);
  const principal=ctx.staff[0]!.personId,admin=ctx.staff[1]!.personId,teacher=ctx.staff[2]!.personId,ops=ctx.staff[16]!.personId,counsellor=ctx.staff[17]!.personId,reception=ctx.staff[18]!.personId;
  const learner=ctx.batches[0]!.learners[0]!;
  assert.ok(learner.guardianPersonId);
  const designs=[
    {title:'Leadership academic and attendance review',purpose:'meeting',description:'Review December class attendance, exam outcomes and the next week’s priorities.',starts_on:today,ends_on:today,recurrence:'once',weekdays:[],starts_at:'14:30',ends_at:'15:00',space_id:ctx.places.ADMIN,person_ids:[principal,admin,teacher]},
    {title:'Campus readiness and safety check-in',purpose:'meeting',description:'Review open equipment and facilities work, visitor readiness and the school day.',starts_on:today,ends_on:today,recurrence:'once',weekdays:[],starts_at:'15:15',ends_at:'15:35',space_id:ctx.places.ADMIN,person_ids:[principal,ops,reception]},
    {title:'Family learning progress meeting',purpose:'meeting',description:'Discuss the learner’s December assessments and independent reading plan.',starts_on:first,ends_on:first,recurrence:'once',weekdays:[],starts_at:'15:00',ends_at:'15:25',space_id:ctx.places.COUNSELLING,person_ids:[principal,teacher,counsellor,learner.personId,learner.guardianPersonId]},
    {title:'School leadership morning check-in',purpose:'meeting',description:'Coordinate attendance, class coverage, campus operations and welcome arrangements.',starts_on:first,ends_on:later,recurrence:'weekly',weekdays:[1,2,3,4,6],starts_at:'08:00',ends_at:'08:15',space_id:ctx.places.ADMIN,person_ids:[principal,admin,ops]},
  ];
  const receipts=[];
  for(const design of designs) {
    const key=stableKey(`${ctx.schoolId}:${design.title}:${design.starts_on}`);
    const plan=await owner.json<Plan>(`${base}/plans`,'POST',{
      ...design,idempotency_key:key,timezone:'Asia/Kolkata',location_kind:'on_campus',group_ids:[],attendance_mode:'none',
    });
    assert.equal(plan.title,design.title);
    let current=await owner.json<Plan>(`${base}/plans/${plan.id}`);
    if(current.state==='draft') current=await owner.json<Plan>(`${base}/plans/${plan.id}/publish`,'POST',{idempotency_key:stableKey(`${key}:publish`),expected_revision:current.revision});
    assert.equal(current.state,'published');receipts.push({id:current.id,title:current.title,revision:current.revision,date:design.starts_on});
  }
  const ids=new Set(receipts.map(item=>item.id));
  const occurrences=[];
  for(let page=1;;page++){
    const result=await owner.json<{items:{id:string;plan_version_id:string;local_date:string;title:string}[];total:number;page:number}>(`${base}/occurrences?from=${today}&until=${later}&projection_only=1&page=${page}`);
    occurrences.push(...result.items);if(!result.items.length||occurrences.length>=result.total)break;
  }
  const selected=occurrences.filter(item=>ids.has(item.plan_version_id));
  for(const receipt of receipts)assert.ok(selected.some(item=>item.plan_version_id===receipt.id),`No occurrence for ${receipt.title}`);
  return {date:today,plans:receipts,occurrences:selected.map(({id,plan_version_id,local_date,title})=>({id,planId:plan_version_id,date:local_date,title})),total:selected.length};
}
