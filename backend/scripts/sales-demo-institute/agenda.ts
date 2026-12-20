import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { campusRole, requirePlace, type InstituteContext } from './shared.js';
import { createStages, demoStudent, localDate, roleMember, stableKey } from './operations.js';

interface Plan {id:string;revision:number;state:string;title:string;starts_on:string}
interface ActivityDesign {title:string;purpose:'training'|'meeting'|'other'|'duty';description:string;starts_on:string;ends_on:string;recurrence:'once'|'weekly';weekdays:number[];starts_at:string;ends_at:string;space_id:string;person_ids:string[];group_ids:string[]}

/** The ordinary activity owner drives the user-specific Today briefing with
 * placed, actual canonical-person and participation-group links. No synthetic
 * timetable engine or school class sections are introduced. */
export async function seedAgenda(ctx:InstituteContext){
  const owner=ctx.actors.owner, root=`/api/v1/schools/${ctx.schoolId}`, stage=await createStages(ctx,'agenda');
  const plans=[];
  for(const campus of ctx.campuses){
    const key=campus.key, city=campus.name.split('·').at(-1)!.trim();
    const teacher=roleMember(campus,campusRole(key,'teacher')), ops=roleMember(campus,campusRole(key,'ops')), admin=roleMember(campus,campusRole(key,'admin'));
    const learner=demoStudent(ctx,campus), group=campus.intakes.find(item=>item.learners.some(person=>person.personId===learner.personId));
    assert.ok(group);
    const once=(day:number,title:string,purpose:ActivityDesign['purpose'],description:string,start:string,end:string,place:string,people:string[],groups:string[]=[]):ActivityDesign=>({title,purpose,description,starts_on:localDate(day),ends_on:localDate(day),recurrence:'once',weekdays:[],starts_at:start,ends_at:end,space_id:requirePlace(campus,place),person_ids:people,group_ids:groups});
    const designs=[
      once(0,`${city} campus readiness and laboratory safety huddle`,'meeting','Review current equipment faults, workshop restrictions and the next teaching day.','17:30','17:55','ADMIN',[admin.personId,ops.personId]),
      once(0,`${city} B.Tech prototype clinic`,'training','Review student project ideas, test a sensor circuit, and plan the next fabrication step.','18:00','18:50','MAKER-LAB',[teacher.personId],[`group:${group.id}`]),
      once(1,`${city} design studio peer review`,'training','Bring draft engineering diagrams and present one improvement to your peer design team.','17:30','18:30','SEMINAR',[teacher.personId],[`group:${group.id}`]),
      once(2,`${city} student project mentoring appointment`,'meeting','Discuss the learner’s prototype goals, milestones and independent work.','17:00','17:30','SEMINAR',[teacher.personId,learner.personId]),
      once(3,`${city} hostel and student services briefing`,'meeting','Review planned room arrivals, equipment loans and cafeteria service readiness.','17:30','18:00','HOSTEL-OFFICE',[admin.personId,ops.personId]),
      { ...once(1,`${city} campus operations coordination`,'duty','Coordinate morning laboratory readiness, visitor services and facilities work.','08:15','08:35','ADMIN',[admin.personId,ops.personId]),recurrence:'weekly' as const,weekdays:[1,2,3,4,5,6],ends_on:localDate(28) },
    ];
    if(key==='TN'){
      const head=roleMember(campus,'owner'), counsellor=roleMember(campus,'counsellor'), reception=roleMember(campus,'reception');
      designs[0]!.person_ids.push(head.personId,reception.personId);
      designs[3]!.person_ids.push(counsellor.personId);
      designs.push(once(2,'Meridian cross-campus leadership review','meeting','Review teaching delivery, facility priorities and placement readiness across Coimbatore, Srinagar and Lucknow.','18:00','18:40','ADMIN',[head.personId,admin.personId,ops.personId]));
    }
    const receipt=await stage(`${key}-placed-activities`,async()=>{
      const result=[];
      for(const design of designs){
        const id=stableKey(`${ctx.schoolId}:${design.title}:${design.starts_on}`);
        let saved=await owner.json<Plan>(`${root}/activities/plans`,'POST',{...design,idempotency_key:id,timezone:'Asia/Kolkata',location_kind:'on_campus',attendance_mode:'none'});
        saved=await owner.json<Plan>(`${root}/activities/plans/${saved.id}`);
        if(saved.state==='draft') saved=await owner.json<Plan>(`${root}/activities/plans/${saved.id}/publish`,'POST',{idempotency_key:stableKey(`${id}:publish`),expected_revision:saved.revision});
        assert.equal(saved.state,'published'); result.push({id:saved.id,title:design.title,date:design.starts_on,placeId:design.space_id});
      }
      const entries=[]; const planIds=new Set(result.map(item=>item.id));
      for(let page=1;;page++){
        const response=await owner.json<{items:Array<{id:string;plan_version_id:string;local_date:string;title:string}>;total:number;total_pages:number}>(`${root}/activities/occurrences?from=${localDate()}&until=${localDate(28)}&campus_id=${campus.id}&page=${page}`);
        entries.push(...response.items.filter(item=>planIds.has(item.plan_version_id)));
        if(!response.items.length||page>=response.total_pages) break;
      }
      for(const record of result) assert.ok(entries.some(item=>item.plan_version_id===record.id),`No placed occurrence for ${record.title}`);
      return {campus:key,plans:result,occurrenceCount:entries.length};
    });
    plans.push(receipt);
  }
  const dates=await stage('institution-calendar',async()=>{
    const dates=[];
    for(const [day,title,category,description] of [
      [3,'Inter-campus engineering project proposal deadline','Academic milestone','Submit the initial project design outline through the programme coordinator.'],
      [5,'Placement readiness and internship clinics','Career development','Review career guidance and the local campus schedule for the upcoming support clinics.'],
      [12,'Semester practical review week','Academic milestone','Programme teams review practical assessment readiness and lab safety arrangements.'],
      [25,'End-semester exam preparation begins','Academic milestone','Refer to the published programme course schedule and assessment records.'],
    ] as const){
      const item=await owner.json<{id:string}>(`${root}/campus-dates`,'POST',{title,category_label:category,description,starts_on:localDate(day),ends_on:localDate(day),idempotency_key:randomUUID()}); dates.push(item.id);
    }
    return dates;
  });
  return {date:localDate(),campuses:plans,calendarDates:dates};
}
