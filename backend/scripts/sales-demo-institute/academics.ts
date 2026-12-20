import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { semesterStart, semesterEnd, campusRole, requirePlace, type InstituteContext, type InstituteCampus, type InstituteStaff, type ProgrammeKey, type DemoRole, type DemoApi } from './shared.js';

type Revision = { id: string; revision: number; status?: string; state?: string };
type Slot = { weekdays: number[]; starts_at: string; ends_at: string; roomCode: string };
type Course = { campus: string; intakeId: string; programme: ProgrammeKey; stage: number; code: string; title: string; credits: number; laboratory: boolean; instructorId: string; role: DemoRole; slot: Slot; offeringKey: string; createCommand: string; planCommand: string; publishCommand: string; subjectId?: string; offeringId?: string; planId?: string; published?: boolean };
const firstDay = '2026-12-07';
const endDay = semesterEnd;
const calendar = {
  CSE: [
    ['Engineering mathematics I','Programming in C','Digital logic and computer organization','Engineering physics','Programming and design laboratory'],
    ['Discrete mathematics','Data structures and algorithms','Computer architecture','Object-oriented programming','Data structures laboratory'],
    ['Database systems','Operating systems','Computer networks','Software engineering','Systems and database laboratory'],
    ['Machine learning','Cloud and distributed systems','Information security','Engineering management','Capstone design laboratory'],
  ],
  ECE: [
    ['Engineering mathematics I','Basic electronics','Engineering physics','Circuit theory','Electronic devices laboratory'],
    ['Signals and systems','Analog electronics','Digital system design','Network analysis','Analog and digital circuits laboratory'],
    ['Communication systems','Microcontrollers and embedded systems','Digital signal processing','Electromagnetic fields','Embedded systems laboratory'],
    ['VLSI design','Wireless communications','Industrial IoT','Engineering management','Electronics capstone laboratory'],
  ],
  ME: [
    ['Engineering mathematics I','Engineering mechanics','Materials science','Engineering graphics','Manufacturing practice laboratory'],
    ['Thermodynamics','Strength of materials','Manufacturing processes','Fluid mechanics','Materials and manufacturing laboratory'],
    ['Heat transfer','Machine design','Dynamics of machines','Industrial automation','CAD CAM laboratory'],
    ['Mechatronics','Renewable energy systems','Production planning','Engineering management','Mechanical capstone laboratory'],
  ],
} as const;
const commands = () => ({ idempotency_key: randomUUID() });
const iso = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).toISOString();
const time = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
// Four teaching days and two protected practical days keep the six-day
// timetable legible. At any lecture hour no more than three cohorts per
// programme need an instructor, and each cohort uses its own lecture room.
const lectureHours = [[9,10,11,12],[9,10,14,15],[11,12,14,15],[9,12,15,16]] as const;
const practicalHours = [9,11,14,15] as const;
const teachingDays = { TN: [1,2,4,6], JK: [1,2,3,5], UP: [1,3,4,6] } as const;
const labRooms: Record<ProgrammeKey, string[]> = { CSE: ['CS-LAB','COMPUTING-LAB'], ECE: ['ECE-LAB','ELECTRICAL-LAB'], ME: ['MECH-LAB','MAKER-LAB'] };

/** Build a collision-free actual calendar from the campus roster and lab capacity. */
export function buildAcademicSchedule(ctx: InstituteContext): Course[] {
  const all: Course[] = [];
  for (const campus of ctx.campuses) {
    const occupied = new Set<string>(), loads = new Map<string, number>();
    const faculty = campus.staff.filter(member => member.teaching && member.userId && member.role);
    assert.ok(faculty.length >= 8, `${campus.key} needs at least eight actual instructor accounts`);
    const groups = [...campus.intakes].sort((a,b)=>a.programme.localeCompare(b.programme)||a.stage-b.stage);
    assert.equal(groups.length,12);
    for (const [groupIndex,intake] of groups.entries()) {
      for (const [index,title] of calendar[intake.programme][intake.stage-1]!.entries()) {
        const laboratory = index === 4;
        const lecturer = faculty.filter(member=>member.programme===intake.programme);
        assert.ok(lecturer.length>=2,`${campus.key} ${intake.programme} needs qualified faculty`);
        const preferred = intake.programme==='CSE' && intake.stage===1 && index===0 ? campusRole(campus.key,'teacher') : undefined;
        const instructors = [...lecturer].sort((a,b)=>(a.role===preferred?-100:loads.get(a.personId)??0)-(b.role===preferred?-100:loads.get(b.personId)??0));
        let chosen: { instructor: InstituteStaff; slot: Slot } | undefined;
        const blocks = laboratory ? 2 : 1;
        const weekdays = laboratory ? [1,2,3,4,5,6].filter(day=>!(teachingDays[campus.key] as readonly number[]).includes(day)) : [...teachingDays[campus.key]];
        const hour = laboratory ? practicalHours[intake.stage-1]! : lectureHours[intake.stage-1]![index]!;
        const roomCode = laboratory ? labRooms[intake.programme][(intake.stage-1)%2]! : `LECT-${String(groupIndex+1).padStart(2,'0')}`;
        for (const instructor of instructors) {
          if (preferred && instructor.role!==preferred && instructors.some(f=>f.role===preferred)) continue;
          const keys = weekdays.flatMap(day=>Array.from({length:blocks},(_,i)=>hour+i).flatMap(h=>[intake.id,instructor.personId,roomCode].map(resource=>`${day}:${h}:${resource}`)));
          if (keys.some(key=>occupied.has(key))) continue;
          keys.forEach(key=>occupied.add(key));
          loads.set(instructor.personId,(loads.get(instructor.personId)??0)+blocks*weekdays.length);
          chosen={instructor,slot:{weekdays,starts_at:time(hour),ends_at:time(hour+blocks),roomCode}};
          break;
        }
        if(!chosen)throw new Error(`Could not allocate a conflict-free weekly ${campus.key} ${intake.name} ${title}`);
        const {instructor,slot}=chosen;
        all.push({ campus:campus.key, intakeId:intake.id, programme:intake.programme, stage:intake.stage, code:`${intake.programme}${intake.stage}${String(index+1).padStart(2,'0')}`, title, credits:laboratory?2:4, laboratory, instructorId:instructor.personId, role:instructor.role!, slot, offeringKey:randomUUID(),createCommand:randomUUID(),planCommand:randomUUID(),publishCommand:randomUUID() });
      }
    }
  }
  return all;
}
async function persist(path:string, body:unknown) {
  await writeFile(`${path}.tmp`,JSON.stringify(body,null,2)+'\n',{mode:0o600});await rename(`${path}.tmp`,path);
}
async function read<T>(path:string):Promise<T|undefined> {
  try{return JSON.parse(await readFile(path,'utf8')) as T;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
}
const courseState = (dir:string)=>join(dir,'course-state.json');
async function reviewedPeople(ctx:InstituteContext, ids:string[]) {
  const refs = new Map<string,{id:string; expected_revision:number}>();
  for(let offset=0;offset<ids.length;offset+=25){
    const batch=ids.slice(offset,offset+25);
    const result=await ctx.actors.owner.json<{people:{id:string;revision:number}[]}>(`/api/v1/schools/${ctx.schoolId}/people/participation-groups/people-check`,'POST',{person_ids:batch});
    assert.equal(result.people.length,batch.length);
    for(const person of result.people)refs.set(person.id,{id:person.id,expected_revision:person.revision});
  }
  return refs;
}
function campusFor(ctx:InstituteContext,course:Course):InstituteCampus {
  const campus=ctx.campuses.find(value=>value.key===course.campus);if(!campus) throw new Error('Course campus missing');return campus;
}
function intakeFor(campus:InstituteCampus,course:Course){const intake=campus.intakes.find(value=>value.id===course.intakeId);if(!intake)throw new Error('Course intake missing');return intake;}
function staffFor(campus:InstituteCampus,course:Course){const staff=campus.staff.find(value=>value.personId===course.instructorId);if(!staff?.userId)throw new Error('Course instructor lacks exact account');return staff;}

export async function seedAcademics(ctx:InstituteContext,stateDir:string) {
  const owner=ctx.actors.owner, base=`/api/v1/schools/${ctx.schoolId}`, plans=`${base}/activities/plans`, offerings='/api/v1/learning/offerings/';
  const path=courseState(stateDir), courses=await read<Course[]>(path)??buildAcademicSchedule(ctx);
  await persist(path,courses);
  const refs=await reviewedPeople(ctx,[...new Set(courses.flatMap(course=>[course.instructorId,...intakeFor(campusFor(ctx,course),course).learners.map(value=>value.personId)]))]);
  const catalogPath=`${base}/catalog/subjects/`;
  const subjects=await read<Record<string,string>>(join(stateDir,'subject-state.json'))??{};
  const principal=ctx.campuses.flatMap(c=>c.staff).find(member=>member.role==='owner');assert.ok(principal);
  for(const [index,course] of courses.entries()) {
    const campus=campusFor(ctx,course), intake=intakeFor(campus,course);
    if(!subjects[course.code]) {
      const subject=await owner.json<Revision>(catalogPath,'POST',{code:course.code,name:course.title,short_name:course.code,color:course.programme==='CSE'?'#397DA3':course.programme==='ECE'?'#39855F':'#B16536',icon:course.laboratory?'flask-conical':'book-open',command_id:randomUUID(),catalog_id:randomUUID()});
      subjects[course.code]=subject.id;await persist(join(stateDir,'subject-state.json'),subjects);
    }
    course.subjectId=subjects[course.code];
    if(!course.offeringId) {
      const saved=await owner.json<Revision&{enrollments:unknown[]}>(offerings,'POST',{offering_id:course.offeringKey,command_id:course.createCommand,name:`${course.code} · ${course.title} · ${campus.key}`,
        instructor:refs.get(course.instructorId),participants:intake.learners.map(learner=>refs.get(learner.personId)),starts_on:semesterStart,
        academic_context:{term_id:campus.termId,subject_id:course.subjectId,course_code:course.code,credits:course.credits,programme_id:ctx.programmeIds[course.programme],programme_key:`BTECH-${course.programme}`,
          contact_hours:course.laboratory?{lecture:0,tutorial:0,practical:4}:{lecture:3,tutorial:1,practical:0}}});
      assert.equal(saved.enrollments.length,intake.learners.length);course.offeringId=saved.id;await persist(path,courses);
    }
    if(!course.planId){
      const saved: Revision=await owner.json<Revision>(plans,'POST',{idempotency_key:course.planCommand,title:`${course.code} · ${course.title} · ${campus.key}`,purpose:'teaching',description:`${intake.name} · ${course.laboratory?'Practical laboratory':'Lecture and tutorial'}`,timezone:'Asia/Kolkata',starts_on:firstDay,ends_on:endDay,recurrence:'weekly',weekdays:course.slot.weekdays,starts_at:course.slot.starts_at,ends_at:course.slot.ends_at,
        offering_id:course.offeringId,lead_person_id:course.instructorId,recorder_person_id:course.instructorId,reviewer_person_id:principal.personId,attendance_mode:'roll_call',location_kind:'on_campus',space_id:requirePlace(campus,course.slot.roomCode)});
      course.planId=saved.id;await persist(path,courses);
    }
    if(!course.published){
      const current: Revision=await owner.json<Revision>(`${plans}/${course.planId}`);
      const saved: Revision=current.state==='published'?current:await owner.json<Revision>(`${plans}/${course.planId}/publish`,'POST',{idempotency_key:course.publishCommand,expected_revision:current.revision});
      assert.equal(saved.state,'published');course.published=true;await persist(path,courses);
    }
    if((index+1)%10===0)console.log(`[institute academics] ${index+1}/${courses.length} course offerings and timetables published`);
  }
  return {subjects:Object.keys(subjects).length,offerings:courses.length,registrations:courses.reduce((count,course)=>count+intakeFor(campusFor(ctx,course),course).learners.length,0),weeklySessions:courses.reduce((count,course)=>count+course.slot.weekdays.length,0),weeklyContactHours:courses.reduce((count,course)=>count+course.slot.weekdays.length*(course.laboratory?2:1),0),plans:courses.map(course=>({campus:course.campus,offeringId:course.offeringId,planId:course.planId,programme:course.programme,stage:course.stage,title:course.title,slot:course.slot}))};
}

type Occurrence = {id:string;plan_version_id:string;local_date:string;state:string;participants:{person_id:string;attendance_expected:boolean}[]};
type Register={register:{id:string;revision:number;state:string};counts:{recorded:number}};
async function listOccurrences(owner:DemoApi,base:string,day:string,campusId:string){
  const path=`${base}/activities/occurrences?from=${day}&until=${day}&campus_id=${campusId}`;
  const first=await owner.json<{items:Occurrence[];total_pages:number}>(path);
  const all=[...first.items]; for(let page=2;page<=first.total_pages;page++)all.push(...(await owner.json<typeof first>(`${path}&page=${page}`)).items); return all;
}
export async function seedAttendance(ctx:InstituteContext,stateDir:string){
  assert.ok(ctx.advanceClock);const owner=ctx.actors.owner, base=`/api/v1/schools/${ctx.schoolId}`, root=`${base}/activities/registers`;
  const retainedCourses=await read<Course[]>(courseState(stateDir));if(!retainedCourses || !retainedCourses.every(course=>course.published))throw new Error('Published course state is required.');const courses: Course[]=retainedCourses;
  const receiptFile=join(stateDir,'attendance-progress.json');const receipts=await read<{courseId:string;registerId:string;day:string;state:string;count:number}[]>(receiptFile)??[];
  const done=new Set(receipts.map(row=>`${row.courseId}:${row.day}`));const completed=new Set(receipts.map(row=>row.courseId));
  for(let date=7;date<=18;date++){
    const day=`2026-12-${String(date).padStart(2,'0')}`;if(new Date(`${day}T12:00:00Z`).getUTCDay()===0)continue;
    await ctx.advanceClock(iso(day,'18:30'));
    for(const campus of ctx.campuses){
      const campusCourses: Course[]=courses.filter(course=>course.campus===campus.key);
      const occurrences=await listOccurrences(owner,base,day,campus.id);
      for(const occurrence of occurrences){
        const course: Course | undefined=campusCourses.find(item=>item.planId===occurrence.plan_version_id);if(!course||occurrence.state!=='expected')continue;
        const id=course.offeringId!;
        const showcase=course.role===campusRole(campus.key,'teacher')&&course.stage===1&&course.programme==='CSE';
        if(done.has(`${id}:${day}`)||completed.has(id)&&(!showcase||date<14||receipts.filter(item=>item.courseId===id).length>=2))continue;
        const actor: DemoApi=ctx.actors[course.role], intake=intakeFor(campus,course);
        const people=intake.learners.map(value=>value.personId);
        const preview=await actor.json<{existing_register_id:string|null;source_fingerprint:string;participants:number;people:{id:string;requirement:string}[]}>(`${root}/for-occurrence/${occurrence.id}/first-marks?people=${people.join(',')}`);
        assert.equal(preview.participants,people.length,`${course.code} roster size changed`);
        assert.equal(preview.people.length,people.length);
        const records=people.map((person_id,index)=>{const r=(index*17+date*11+course.stage*9+course.code.charCodeAt(0))%100;const status=r<91?'present':r<95?'late':r<99?'absent':'excused';return{person_id,status,remarks:status==='late'?'Arrived after roll call':status==='excused'?'Approved academic absence':''};});
        let register=preview.existing_register_id?await actor.json<Register>(`${root}/${preview.existing_register_id}`):await actor.json<Register>(`${root}/for-occurrence/${occurrence.id}/first-marks`,'POST',{source_fingerprint:preview.source_fingerprint,records});
        if(register.register.state==='draft')register=await actor.json<Register>(`${root}/${register.register.id}/submit`,'POST',{expected_revision:register.register.revision});
        const waitForReview=showcase&&date>=14&&receipts.filter(item=>item.courseId===id).length===1;
        if(register.register.state==='submitted'&&!waitForReview)register=await owner.json<Register>(`${root}/${register.register.id}/finalize`,'POST',{expected_revision:register.register.revision});
        assert.ok(['submitted','locked'].includes(register.register.state));receipts.push({courseId:id,registerId:register.register.id,day,state:register.register.state,count:records.length});done.add(`${id}:${day}`);completed.add(id);await persist(receiptFile,receipts);
      }
    }
    console.log(`[institute attendance] ${day}: ${receipts.length} recorded registers, ${receipts.reduce((n,r)=>n+r.count,0)} marks`);
  }
  assert.equal(completed.size,courses.length,'Every course must have recorded attendance');await ctx.advanceClock('');
  return {registers:receipts.length,marks:receipts.reduce((n,r)=>n+r.count,0),courses:completed.size,waitingForReview:receipts.filter(r=>r.state==='submitted').length,receipts};
}

async function gradePolicy(ctx:InstituteContext){
  const owner=ctx.actors.owner,path=`/api/v1/schools/${ctx.schoolId}/academic-reports/policies/`;
  const existing=(await owner.json<{policies:(Revision&{code:string})[]}>(path)).policies.find(row=>row.code==='MIET-CBCS');
  if(existing?.status==='active')return existing.id;
  const bands=[['F','Below pass',0,39.99,0],['P','Pass',40,49.99,5],['C','Satisfactory',50,59.99,6],['B','Good',60,69.99,7],['A','Very good',70,79.99,8],['A+','Excellent',80,89.99,9],['O','Outstanding',90,100,10]].map(([code,label,minimum_percentage,maximum_percentage,grade_points])=>({code,label,minimum_percentage,maximum_percentage,grade_points,passed:Number(grade_points)>0}));
  const saved=existing??await owner.json<Revision>(path,'POST',{name:'MIET credit-weighted ten-point grading',code:'MIET-CBCS',...commands(),configuration:{schema_version:1,result_format:'gpa',grade_point_scale:10,decimal_places:2,aggregation:'credit_weighted',absence_treatment:'incomplete',exemption_treatment:'exclude',gpa_failure_treatment:'include',bands}});
  const active=await owner.json<Revision>(`${path}${saved.id}/activate/`,'POST',{...commands(),expected_revision:saved.revision,note:'Reviewed fictional credit-weighted engineering grading scale.'});assert.equal(active.status,'active');return active.id;
}
async function action(actor:DemoApi,root:string,state:Revision,name:string,note:string){return actor.json<Revision>(`${root}/${state.id}/actions/${name}/`,'POST',{...commands(),expected_revision:state.revision,note});}
type AssessmentProgress={offeringId:string;assessmentId:string;status:string};
export async function seedResults(ctx:InstituteContext,stateDir:string){
  assert.ok(ctx.advanceClock);const retainedCourses=await read<Course[]>(courseState(stateDir));if(!retainedCourses || !retainedCourses.every(c=>c.published))throw new Error('Published course state is required.');const courses: Course[]=retainedCourses;
  const owner=ctx.actors.owner, base=`/api/v1/schools/${ctx.schoolId}`,root=`${base}/assessments`,reports=`${base}/academic-reports`,path=join(stateDir,'assessment-progress.json');
  const progress=await read<AssessmentProgress[]>(path)??[];
  await ctx.advanceClock(iso('2026-12-01','09:00'));
  const policy=await gradePolicy(ctx);const cycles=await read<Record<string,string>>(join(stateDir,'cycle-state.json'))??{};
  for(const campus of ctx.campuses){if(!cycles[campus.key]){const cycle=await owner.json<Revision>(`${root}/cycles/`,'POST',{...commands(),term_id:campus.termId,name:`December continuous assessment · ${campus.key}`,code:`MIET-${campus.key}-CA`,starts_on:'2026-12-01',ends_on:semesterEnd,result_label:'Continuous assessment'});cycles[campus.key]=cycle.id;await persist(join(stateDir,'cycle-state.json'),cycles);}}
  for(const course of courses){
    const campus=campusFor(ctx,course),teacher=ctx.actors[course.role],prior=progress.find(item=>item.offeringId===course.offeringId);
    if(prior)continue;
    const saved=await owner.json<Revision>(`${root}/`,'POST',{context_kind:'learning_offering',offering_id:course.offeringId,class_section_id:null,subject_id:course.subjectId,cycle_id:cycles[campus.key],title:`${course.code} · Continuous assessment`,assessment_kind:'assignment',maximum_marks:100,scheduled_at:iso('2026-12-15','10:00'),evidence_requirement:'none',examiner_user_id:staffFor(campus,course).userId,moderator_user_id:ctx.actorUserIds.owner,grading_policy_id:policy,...commands()});
    const item={offeringId:course.offeringId!,assessmentId:saved.id,status:saved.status!};progress.push(item);await persist(path,progress);
  }
  for(const item of progress){
    if(item.status==='draft'){
      const state=await owner.json<{assessment:Revision}>(`${root}/${item.assessmentId}/`);
      const scheduled=await action(owner,root,state.assessment,'schedule','Reviewed December continuous assessment date and course roster.');item.status=scheduled.status!;await persist(path,progress);
    }
  }
  // Examiner assignments use their actual reviewed effective date. Process
  // the already scheduled December work at the present campus clock.
  await ctx.advanceClock('');
  for(const [index,course]of courses.entries()){
    const item=progress.find(row=>row.offeringId===course.offeringId)!;if(item.status==='published')continue;
    const campus=campusFor(ctx,course),teacher=ctx.actors[course.role],detailPath=`${root}/${item.assessmentId}/`;
    let state=(await owner.json<{assessment:Revision}>(detailPath)).assessment;
    if(state.status==='scheduled')state=await action(owner,root,state,'open-marking','Course portfolio review completed. Open exact roster for marking.');
    if(state.status==='marking'){
      const detail=await teacher.json<{assessment:Revision;results:{id:string;person_id:string;revision:number;outcome:string}[]}>(detailPath);
      assert.equal(detail.results.length,intakeFor(campus,course).learners.length);
      const marks=detail.results.map((result,markIndex)=>({result_id:result.id,outcome:'scored',marks:Math.min(99,44+(markIndex*11+course.stage*13+index*7)%55),expected_revision:result.revision,reason:'Reviewed fictional coursework against the published rubric.'})).filter((_,markIndex)=>detail.results[markIndex]?.outcome==='unrecorded');
      if(marks.length)state=await teacher.json<Revision>(`${detailPath}results/`,'POST',{expected_assessment_revision:state.revision,results:marks});
      state=await action(teacher,root,state,'submit','Submit the reviewed coursework marks for independent moderation.');
    }
    if(state.status==='submitted')state=await action(owner,root,state,'approve','Independent academic moderation completed.');
    if(state.status==='moderated')state=await action(owner,root,state,'publish','Release the moderated continuous assessment results.');
    assert.equal(state.status,'published');item.status=state.status;await persist(path,progress);
    if((index+1)%10===0)console.log(`[institute results] ${index+1}/${courses.length} course assessments published`);
  }
  const reportPath=join(stateDir,'report-progress.json');const reportProgress=await read<{intakeId:string;schemeId:string;batchId?:string;status:string;mapping:string[]}[]>(reportPath)??[];
  for(const campus of ctx.campuses)for(const intake of campus.intakes){
    const selected: Course[]=courses.filter(course=>course.intakeId===intake.id);let result=reportProgress.find(row=>row.intakeId===intake.id);
    if(!result){const scheme: Revision=await owner.json<Revision>(`${reports}/schemes/`,'POST',{context_kind:'learning_offering',class_section_id:null,offering_ids:selected.map(c=>c.offeringId),term_id:campus.termId,name:`${intake.name} · December academic progress`,code:`MIET-${campus.key}-${intake.programme}-${intake.stage}`,grading_policy_id:policy,review_mode:'owner_review',absence_treatment:'incomplete',programme_key:`BTECH-${intake.programme}`,term_index:intake.stage*2-1,...commands()});result={intakeId:intake.id,schemeId:scheme.id,status:scheme.status!,mapping:[]};reportProgress.push(result);await persist(reportPath,reportProgress);}
    if(result.status==='published')continue;
    const path=`${reports}/schemes/${result.schemeId}`;
    // The ordinary scheme detail retains the revision after every accepted mapping.
    const linked=await owner.json<{scheme:Revision;subjects:{offering_id:string}[]}>(`${path}/`);let scheme=linked.scheme;
    for(const course of selected){if(linked.subjects.some(subject=>subject.offering_id===course.offeringId))continue;
      const assessment=progress.find(row=>row.offeringId===course.offeringId)!;
      scheme=await owner.json<Revision>(`${path}/subjects/`,'PUT',{offering_id:course.offeringId,subject_id:course.subjectId,course_code:course.code,credits:course.credits,expected_revision:scheme.revision,pass_percentage:null,components:[{code:'CA',name:'Continuous assessment',weight_percentage:100,assessment_ids:[assessment.assessmentId]}],...commands()});result.mapping.push(course.offeringId!);await persist(reportPath,reportProgress);
    }
    if(scheme.status!=='active')scheme=await owner.json<Revision>(`${path}/activate/`,'POST',{expected_revision:scheme.revision,note:'All five semester courses and their moderated results reviewed.',...commands()});
    if(!result.batchId){const generated=await owner.json<Revision>(`${path}/generate/`,'POST',{expected_revision:scheme.revision,correction_reason:'',...commands()});result.batchId=generated.id;await persist(reportPath,reportProgress);}
    const batchPath: string=`${reports}/batches/${result.batchId}`;const detail: {batch:Revision;students:{learner_id:string}[]}=await owner.json(`${batchPath}/`);assert.equal(detail.students.length,intake.learners.length);
    let batch=detail.batch;if(batch.status!=='reviewed'&&batch.status!=='published')batch=await owner.json<Revision>(`${batchPath}/actions/review/`,'POST',{expected_revision:batch.revision,note:'Reviewed all credit-weighted course results in this December progress release.',...commands()});
    if(batch.status==='reviewed')batch=await owner.json<Revision>(`${batchPath}/actions/publish/`,'POST',{expected_revision:batch.revision,note:'Release reviewed December progress to individual learners.',...commands()});assert.equal(batch.status,'published');result.status='published';await persist(reportPath,reportProgress);
    console.log(`[institute reports] ${campus.key} ${intake.name} published (${detail.students.length} learners)`);
  }
  await ctx.advanceClock('');
  for(const campus of ctx.campuses){const course=courses.find(c=>c.campus===campus.key&&c.programme==='CSE'&&c.stage===1&&c.role===campusRole(campus.key,'teacher'));assert.ok(course);const student=ctx.actors[campusRole(campus.key,'student')];const learner=intakeFor(campus,course).learners.find(p=>p.userId===ctx.actorUserIds[campusRole(campus.key,'student')]);assert.ok(learner);const own=await student.json<{reports:unknown[]}>(`${reports}/mine/?person_id=${learner.personId}`);assert.ok(own.reports.length>0,`${campus.key} learner has no released academic report`);}
  return {gradingPolicyId:policy,assessments:progress.length,publishedAssessments:progress.filter(item=>item.status==='published').length,publishedReports:reportProgress.filter(item=>item.status==='published').length,learners:ctx.campuses.reduce((total,c)=>total+c.intakes.reduce((n,i)=>n+i.learners.length,0),0),cycles,reportProgress};
}

/** Real instructor-owned coursework and representative learner submissions.
 * Every offering uses its exact enrolled people. No passive learner is given
 * a fictitious account or invented submission. */
export async function seedAssignments(ctx: InstituteContext, stateDir: string) {
  const { createStages, localDate } = await import('./operations.js');
  const retainedCourses = await read<Course[]>(courseState(stateDir));
  if (!retainedCourses || !retainedCourses.every(course => course.published)) throw new Error('Published course state is required.');
  const courses: Course[] = retainedCourses;
  const stage = await createStages(ctx, 'assignments');
  const receipts: Array<{id:string;campus:string;offeringId:string;audience:number;state:string}> = [];
  const root='/api/v1/learning/assignments/';
  for (const course of courses) {
    const campus=campusFor(ctx,course), intake=intakeFor(campus,course), teacher=ctx.actors[course.role];
    const showcase=course.programme==='CSE'&&course.stage===1&&course.role===campusRole(campus.key,'teacher')&&course.code==='CSE101';
    const tasks = [{key:'portfolio',title:`${course.title} · applied coursework`,due:5,state:'open',instructions:course.laboratory?'Prepare a practical record containing apparatus, method, observations, uncertainty and safety checks. Include a short conclusion and a reproducible result.':`Choose an applied problem from ${course.title}. Explain the underlying principles, document the calculation or design decisions, and justify the conclusion.`},
      ...(showcase ? [{key:'reviewed',title:'Engineering problem-solving journal',due:3,state:'reviewed',instructions:'Describe a worked engineering calculation, its assumptions, a dimensional check and the final conclusion.'},{key:'submitted',title:'Vectors and linear systems practice',due:4,state:'submitted',instructions:'Present a two-variable linear system, solve it using matrix elimination, and confirm the solution in both equations.'}]:[])];
    for(const task of tasks){
      receipts.push(await stage(`${course.offeringId}-${task.key}`,async()=>{
        const assignmentId=randomUUID();const draft=await teacher.json<Revision>(root,'POST',{context_kind:'learning_offering',offering_id:course.offeringId,assignment_id:assignmentId,command_id:randomUUID(),expected_revision:0,reviewer_id:ctx.actorUserIds[course.role],title:task.title,instructions:task.instructions,due_at:iso(localDate(task.due),'19:00'),cutoff_at:null,submission_mode:'text',max_attempts:null,policy_version:1,resubmission_mode:'on_request'});
        const preview=await teacher.json<{publication_preview:{count:number;audience_hash:string}}>(`${root}${assignmentId}/?authoring=1`);assert.equal(preview.publication_preview.count,intake.learners.length);
        await teacher.json(`${root}${assignmentId}/publish/`,'POST',{command_id:randomUUID(),expected_revision:draft.revision,audience_hash:preview.publication_preview.audience_hash});
        if(task.state!=='open'){
          const learner=intake.learners.find(person=>person.userId===ctx.actorUserIds[campusRole(campus.key,'student')]);assert.ok(learner);
          const student=ctx.actors[campusRole(campus.key,'student')], path=`${root}${assignmentId}/people/${learner.personId}/`;
          const work=await student.json<Revision>(path,'PUT',{command_id:randomUUID(),expected_revision:0,body:task.state==='reviewed'?'For a simply supported beam with a central 6 kN load, each reaction is 3 kN. Taking moments about the left support verifies equilibrium. Units are kN and kN·m. The assumption is a rigid, level beam.':'For 2x+y=7 and x−y=2, add the equations to get 3x=9, x=3, y=1. Substitution gives 7 and 2 respectively.'});
          const attemptId=randomUUID();await student.json(`${path}submit/`,'POST',{command_id:randomUUID(),expected_revision:work.revision,attempt_id:attemptId});
          if(task.state==='reviewed')await teacher.json(`${path}review/`,'POST',{command_id:randomUUID(),expected_revision:1,review_id:randomUUID(),attempt_id:attemptId,decision:'reviewed',feedback:'Correct equilibrium and units. State the span and draw the moment diagram for the next extension.'});
          const unrelated=intake.learners.find(person=>person.personId!==learner.personId)!;
          assert.equal((await student.request(`${root}${assignmentId}/people/${unrelated.personId}/`)).status,403,'An enrolled learner may read only their own submission');
        }
        return {id:assignmentId,campus:campus.key,offeringId:course.offeringId!,audience:intake.learners.length,state:task.state};
      }));
    }
  }
  return {assignments:receipts.length,audiences:receipts.reduce((n,row)=>n+row.audience,0),reviewed:receipts.filter(row=>row.state==='reviewed').length,awaitingReview:receipts.filter(row=>row.state==='submitted').length,receipts};
}

/** Keep a real upcoming examination and a live marking queue in each campus.
 * The exam uses the normal invigilation offer, exact frozen candidate roster
 * and venue capacity. Only accepted invigilators get the exam-day action. */
export async function seedAssessmentWork(ctx: InstituteContext, stateDir: string) {
  const {createStages, stableKey, localDate} = await import('./operations.js');
  const courses = await read<Course[]>(courseState(stateDir));
  const completed = await read<{gradingPolicyId:string;cycles:Record<string,string>}>(join(stateDir,'results-receipt.json'));
  if(!courses||!completed)throw new Error('Complete the ordinary course and academic-result phases first.');
  const owner=ctx.actors.owner, root=`/api/v1/schools/${ctx.schoolId}/assessments`, stage=await createStages(ctx,'assessment-work');
  const settings=await stage('invigilation-policy',async()=>{
    const path=`${root}/invigilation-invitations/`;
    type Policy={policy:{revision:number;enabled:boolean;recipient_person_ids:string[]};eligible_recipients:{person_id:string;user_id:string}[];readiness:{can_create_invitations:boolean}};
    const current=await owner.json<Policy>(path);
    const recipients=ctx.campuses.map(c=>current.eligible_recipients.find(item=>item.user_id===ctx.actorUserIds[campusRole(c.key,'admin')])?.person_id);assert.ok(recipients.every(Boolean));
    const approved=current.policy.enabled?current:await owner.json<Policy>(path,'POST',{...commands(),expected_revision:current.policy.revision,enabled:true,recipient_person_ids:recipients,response_due_minutes:1440,expires_after_minutes:2880,approval_note:'Reviewed fictional campus academic directors as examination invigilators.'});
    assert.ok(approved.readiness.can_create_invitations&&recipients.every(id=>approved.policy.recipient_person_ids.includes(id!)));return {approved:true,recipients};
  });
  const receipts=[];
  for(const campus of ctx.campuses){
    const course=courses.find(c=>c.campus===campus.key&&c.code==='CSE101');assert.ok(course?.offeringId&&course.subjectId);
    const examiner=staffFor(campus,course), invigilatorRole=campusRole(campus.key,'admin'), invigilator=ctx.actors[invigilatorRole];
    const common={context_kind:'learning_offering',offering_id:course.offeringId,class_section_id:null,subject_id:course.subjectId,cycle_id:completed.cycles[campus.key],examiner_user_id:examiner.userId,moderator_user_id:ctx.actorUserIds.owner,grading_policy_id:completed.gradingPolicyId,evidence_requirement:'none'};
    receipts.push(await stage(`${campus.key}-upcoming-exam`,async()=>{
      const day='2026-12-27';assert.ok(day>=localDate()&&day<=semesterEnd,'The fixture examination date is no longer upcoming.');
      const created=await owner.json<Revision>(`${root}/`,'POST',{...common,idempotency_key:stableKey(`${ctx.schoolId}:${campus.key}:engineering-semester-paper`),title:'Engineering mathematics I · semester paper',assessment_kind:'exam',maximum_marks:100,scheduled_at:iso(day,'10:00'),duration_minutes:90,space_id:requirePlace(campus,'LECT-01'),invigilator_user_ids:[ctx.actorUserIds[invigilatorRole]],reviewed_time_zone:'Asia/Kolkata',instructions:'Bring your campus identity. Show each calculation and state the assumptions.'});
      const sittingPath=`${root}/${created.id}/sitting/`;
      type Sitting={sitting:{id:string;state:string;revision:number};candidates:{person_id:string;student_id:null}[];viewer_assignment:{id:string;revision:number;status:string};invigilators:{id:string;user_id:string;revision:number;status:string}[]};
      const assigned=await invigilator.json<Sitting>(sittingPath),offer=assigned.viewer_assignment??assigned.invigilators?.find(item=>item.user_id===ctx.actorUserIds[invigilatorRole]);assert.ok(offer);
      if(offer.status==='offered')await invigilator.json(`${sittingPath}invigilators/${offer.id}/response/`,'POST',{command_id:stableKey(`${created.id}:accept`),expected_revision:offer.revision,decision:'accepted',note:'Confirmed examination room, candidate register and duty.'});
      let current=(await owner.json<{assessment:Revision}>(`${root}/${created.id}/`)).assessment;
      if(current.status==='draft')current=await action(owner,root,current,'schedule','Reviewed the scheduled room, duty and exact course candidate roster.');
      assert.equal(current.status,'scheduled');
      const ready=await invigilator.json<Sitting>(sittingPath);assert.equal(ready.sitting.state,'ready');assert.equal(ready.candidates.length,intakeFor(campus,course).learners.length);assert.ok(ready.candidates.every(person=>person.student_id===null));
      const student=ctx.actors[campusRole(campus.key,'student')];assert.equal((await student.request(sittingPath)).status,403);
      return {campus:campus.key,assessmentId:created.id,sittingId:ready.sitting.id,state:ready.sitting.state,candidates:ready.candidates.length,day};
    }));
    receipts.push(await stage(`${campus.key}-marking-queue`,async()=>{
      const saved=await owner.json<Revision>(`${root}/`,'POST',{...common,idempotency_key:stableKey(`${ctx.schoolId}:${campus.key}:formative-marking`),title:'Applied mathematics · tutorial review',assessment_kind:'assignment',maximum_marks:40,scheduled_at:iso(localDate(),'09:00'),instructions:'Record demonstrated understanding of the applied tutorial problem.'});
      let current=(await owner.json<{assessment:Revision}>(`${root}/${saved.id}/`)).assessment;
      if(current.status==='draft')current=await action(owner,root,current,'schedule','Confirmed course tutorial assessment.');
      if(current.status==='scheduled')current=await action(owner,root,current,'open-marking','Tutorial review is ready for examiner marking.');
      assert.equal(current.status,'marking');
      const teacher=ctx.actors[course.role],detail=await teacher.json<{results:{id:string;revision:number;outcome:string}[]}>(`${root}/${saved.id}/`);assert.equal(detail.results.length,30);
      const entries=detail.results.slice(0,5).filter(item=>item.outcome==='unrecorded').map((item,index)=>({result_id:item.id,expected_revision:item.revision,outcome:'scored',marks:25+index*2,reason:'Reviewed the submitted tutorial calculations.'}));
      if(entries.length)await teacher.json(`${root}/${saved.id}/results/`,'POST',{expected_assessment_revision:current.revision,results:entries});
      const after=await teacher.json<{results:{outcome:string}[]}>(`${root}/${saved.id}/`);assert.equal(after.results.filter(row=>row.outcome==='scored').length,5);
      return {campus:campus.key,assessmentId:saved.id,state:'marking',recorded:5,remaining:25};
    }));
  }
  return {settings,receipts};
}
