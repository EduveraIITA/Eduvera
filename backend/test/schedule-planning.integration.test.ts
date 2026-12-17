import { Kysely, PostgresDialect, sql } from 'kysely';
import type { Database } from '../src/database/types.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { beforeAll,afterAll,describe,it,expect } from 'vitest';
import { DatabaseService } from '../src/database/database.service.js';
import { SchoolService } from '../src/school/school.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { writeCampusTermWindow } from '../src/schedule-planning/campus-term-windows.js';
import { SchedulePlanningService } from '../src/schedule-planning/schedule-planning.service.js';
import { ActivityOccurrenceEngine } from '../src/schedule-planning/activity-occurrence.engine.js';
import { ActivityPlanningService } from '../src/schedule-planning/activity-planning.service.js';
import { ResponsibilityProjectionService } from '../src/campus-model-core/responsibility-projection.service.js';
import { AssessmentsService } from '../src/assessments/assessments.service.js';
import { effectiveSchedule } from '../src/day-plans/schedule.js';
import { DayPlanService } from '../src/day-plans/day-plan.service.js';
import { comparable } from '../src/day-plans/contracts.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import type { Period } from '../src/schedule-planning/contracts.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createStaffCoverageReconciliationTestDouble, type StaffCoverageReconciliationTestDouble } from './staff-coverage-reconciliation.test-support.js';
import { linkFixtureStaffIdentity } from './fixture-human-identity.test-support.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
const pool=new Pool({connectionString:requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL)});
let db:DatabaseService,service:SchedulePlanningService,coverage:StaffCoverageReconciliationTestDouble,req:AuthenticatedRequest,school:string,term:string,classId:string,otherClass:string,from:string,to:string,today:string;
const temporaryTeacherIds:string[]=[];
const cmd=()=>({school_id:school,idempotency_key:randomUUID()});
const add=(d:string,n:number)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
const rows=(title='Changed'):Period[]=>[{id:randomUUID(),weekday:1,period_number:1,starts_at:'18:00',ends_at:'18:30',subject_id:null,teacher_user_id:null,title,slot_type:'activity',room:''}];
const begin=()=>service.start(req,{...cmd(),term_id:term,class_section_id:classId,starts_on:from,ends_on:to});
beforeAll(async()=>{
  db=new DatabaseService();const core=new CampusModelCoreService(db);const events=new SchoolEventService(db,core);coverage=createStaffCoverageReconciliationTestDouble();const schoolService=new SchoolService(db,events,coverage);const activities=new ActivityPlanningService(db,events,core,core,core,new ResponsibilityProjectionService(core));service=new SchedulePlanningService(db,events,schoolService,coverage,core,core,activities);
  const suffix = randomUUID();
  const user = await db.insertInto('users').values({
    username: `schedule-planning-${suffix}`, email: `schedule-planning-${suffix}@example.test`,
    password_hash: 'isolated-test-only', first_name: 'Planning', last_name: 'Founder', role: 'admin',
  }).returning(['id', 'username', 'email', 'first_name', 'last_name', 'role', 'is_active']).executeTakeFirstOrThrow();
  school = await db.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, user, 'UTC'));
  req={authUser:{...user,active_school_id:school},requestId:randomUUID(),ip:'127.0.0.1'} as AuthenticatedRequest;
  today=(await pool.query("SELECT (now() AT TIME ZONE timezone)::date::text AS d FROM schools WHERE id=$1",[school])).rows[0].d;
  const d=new Date(today+'T12:00:00Z');from=add(today,((8-d.getUTCDay())%7||7)+7);to=add(from,6);
  const academic = `${d.getUTCFullYear()}–${String(d.getUTCFullYear()+1).slice(-2)}`;
  term=(await pool.query("INSERT INTO academic_terms(school_id,academic_year,name,starts_on,ends_on,is_active) VALUES($1,$2,'Planning test',$3,$4,false) RETURNING id",[school,academic,add(today,-7),add(from,60)])).rows[0].id;
  for(const section of ['A','B']) {const id=(await pool.query("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,$2,'SP',$3) RETURNING id",[school,academic,section])).rows[0].id;if(section==='A')classId=id;else otherClass=id;}
  await pool.query("INSERT INTO timetable_slots(class_section_id,term_id,weekday,period_number,starts_at,ends_at,slot_type,title) VALUES($1,$2,1,1,'18:00','18:30','activity','Original')",[classId,term]);
});
afterAll(async()=>{
  if(temporaryTeacherIds.length)await pool.query("UPDATE school_memberships SET is_active=false WHERE school_id=$1 AND user_id=ANY($2::uuid[])",[school,temporaryTeacherIds]);
  await db?.destroy();await pool.end();
});
describe('annual scheduling',()=>{
  it('keeps recurring timetable reads and targets inside the selected teaching calendar', async () => {
    const base = await db.selectFrom('academic_terms').select(['academic_year','name','starts_on','ends_on','attendance_threshold'])
      .where('id','=',term).executeTakeFirstOrThrow();
    const calendar = await db.insertInto('academic_calendars').values({school_id:school,name:'Faculty calendar'})
      .returning('id').executeTakeFirstOrThrow();
    const exact = await db.insertInto('academic_terms').values({...base,school_id:school,calendar_id:calendar.id,is_active:true})
      .returning('id').executeTakeFirstOrThrow();
    const intake = await db.insertInto('academic_terms').values({...base,school_id:school,calendar_id:calendar.id,period_kind:'intake'})
      .returning('id').executeTakeFirstOrThrow();
    const section = await db.insertInto('class_sections').values({school_id:school,academic_year:base.academic_year,
      calendar_id:calendar.id,grade:'SP',section:'A'}).returning('id').executeTakeFirstOrThrow();
    const subject = await db.insertInto('subjects').values({school_id:school,code:'CAL-PLAN',name:'Calendar workshop',short_name:'Calendar'})
      .returning('id').executeTakeFirstOrThrow();
    const schoolService = new SchoolService(db,new SchoolEventService(db,new CampusModelCoreService(db)),coverage);
    expect((await schoolService.principalTimetableScreen(req.authUser)).terms.map(row=>row.id)).toEqual([term]);
    expect((await service.screen(req.authUser)).selected_term_id).toBe(term);
    const named = await service.screen(req.authUser,exact.id);
    expect(named.terms).toEqual(expect.arrayContaining([
      expect.objectContaining({id:term,name:base.name,calendar_id:null}),
      expect.objectContaining({id:exact.id,name:base.name,calendar_id:calendar.id,calendar_name:'Faculty calendar'}),
    ]));
    expect(named.terms.some(row=>row.id===intake.id)).toBe(false);
    expect(named.classes.map(row=>row.id)).toEqual([section.id]);
    expect(named.coverage.map(row=>row.class_section_id)).toEqual([section.id]);
    await expect(service.screen(req.authUser,intake.id)).rejects.toThrow('teaching period');
    await expect(service.start(req,{...cmd(),term_id:exact.id,class_section_id:classId,starts_on:from,ends_on:to}))
      .rejects.toThrow('dates within this term');
    const input = {term_id:exact.id,class_section_id:section.id,subject_id:subject.id,target_minutes:200,expected_revision:0,reason:'Teaching commitment'};
    await expect(schoolService.setCurriculumSubjectTarget(req.authUser,{...input,class_section_id:classId},req)).rejects.toThrow('same academic calendar');
    await expect(schoolService.setCurriculumSubjectTarget(req.authUser,{...input,term_id:intake.id},req)).rejects.toThrow('teaching period');
    await expect(db.insertInto('curriculum_subject_targets').values({school_id:school,term_id:exact.id,class_section_id:classId,
      subject_id:subject.id,target_minutes:200,updated_by:req.authUser.id}).execute()).rejects.toMatchObject({code:'23514'});
    await schoolService.setCurriculumSubjectTarget(req.authUser,input,req);
    expect((await service.screen(req.authUser,exact.id)).coverage).toEqual([
      expect.objectContaining({class_section_id:section.id,subject_id:subject.id,target_minutes:200,revision:1}),
    ]);
    const v = await service.start(req,{...cmd(),term_id:exact.id,class_section_id:section.id,starts_on:from,ends_on:to});
    await service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:from,ends_on:to,
      periods:rows('Faculty workshop').map(period=>({...period,starts_at:'16:00',ends_at:'16:30'}))});
    await service.publish(req,v.id,{...cmd(),expected_revision:2});
    expect((await effectiveSchedule(db,school,from)).find(row=>row.class_section_id===section.id))
      .toMatchObject({term_id:exact.id,title:'Faculty workshop'});
    expect((await service.screen(req.authUser,term)).versions.some(row=>row.id===v.id)).toBe(false);
  });
  it('keeps drafts invisible, rejects stale edits, and retries idempotently',async()=>{
    const input={...cmd(),term_id:term,class_section_id:classId,starts_on:from,ends_on:to};
    const v=await service.start(req,input);expect(await service.start(req,input)).toEqual(v);
    await expect(service.start(req,{...input,ends_on:add(to,1)})).rejects.toThrow('retry');
    await service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:from,ends_on:to,periods:rows()});
    await expect(service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:from,ends_on:to,periods:rows()})).rejects.toThrow('The command target changed. Refresh before continuing.');
    expect((await effectiveSchedule(db,school,from)).find(r=>r.class_section_id===classId)?.title).toBe('Original');
    await service.discard(req,v.id,{...cmd(),expected_revision:2});
  });
  it('publishes a bounded timetable and restores the previous pattern afterwards',async()=>{
    const v=await begin();await service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:from,ends_on:to,periods:rows()});
    const input={...cmd(),expected_revision:2};await service.publish(req,v.id,input);await service.publish(req,v.id,input);
    expect(coverage.preparationInputs).toContainEqual(expect.objectContaining({school_id:school,from,to,class_section_id:classId,actor_user_id:req.authUser.id,correlation_id:req.requestId,cause:expect.objectContaining({kind:'schedule_published',source_domain:'timetable',source_record_id:v.id})}));
    expect(coverage.reconciliationInputs).toContainEqual(expect.objectContaining({school_id:school,from,to,class_section_id:classId,actor_user_id:req.authUser.id,correlation_id:req.requestId,cause:expect.objectContaining({kind:'schedule_published',source_domain:'timetable',source_record_id:v.id})}));
    const title=async(date:string)=>(await effectiveSchedule(db,school,date)).find(r=>r.class_section_id===classId)?.title;
    expect(await title(add(from,-7))).toBe('Original');expect(await title(from)).toBe('Changed');expect(await title(add(from,7))).toBe('Original');
    await expect(service.save(req,v.id,{...cmd(),expected_revision:3,starts_on:from,ends_on:to,periods:rows()})).rejects.toThrow('read-only');
    expect(Number((await pool.query("SELECT count(*) FROM audit_events WHERE target_id=$1 AND action='schedule.published'",[v.id])).rows[0].count)).toBe(1);
  });
  it('keeps a teaching appointment without app access through recurring and daily publication',async()=>{
    const person=await db.insertInto('school_people').values({school_id:school,first_name:'Rohan',last_name:'Mehta'}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('staff_profiles').values({school_id:school,person_id:person.id,staff_code:'OFFLINE-TEACHER',user_id:null,staff_kind:'teaching',joined_on:null,created_by:req.authUser.id,updated_by:req.authUser.id,
      designation:'Teacher',employment_type:'full_time',status:'active'}).execute();
    expect((await service.screen(req.authUser,term)).recurring_staff_without_login).toContainEqual({id:person.id,name:'Rohan Mehta',retained_only:false});
    const starts=add(from,7), ends=add(starts,6);
    const version=await service.start(req,{...cmd(),term_id:term,class_section_id:classId,starts_on:starts,ends_on:ends});
    const legacyPeriod={...rows('Offline teacher')[0]!,slot_type:'class'};
    const period={...legacyPeriod,teacher_person_id:person.id};
    await expect(service.save(req,version.id,{...cmd(),expected_revision:1,starts_on:starts,ends_on:ends,
      periods:[{...period,teacher_person_id:randomUUID()}]})).rejects.toThrow('Choose current staff');
    await service.save(req,version.id,{...cmd(),expected_revision:1,starts_on:starts,ends_on:ends,periods:[period]});
    await service.save(req,version.id,{...cmd(),expected_revision:2,starts_on:starts,ends_on:ends,periods:[legacyPeriod]});
    await service.publish(req,version.id,{...cmd(),expected_revision:3});
    expect((await service.screen(req.authUser,term)).versions.find(row=>row.id===version.id)?.periods[0]).toMatchObject({
      teacher_person_id:person.id,teacher_user_id:null,
    });
    expect((await db.selectFrom('staff_profiles').select('user_id').where('person_id','=',person.id).executeTakeFirstOrThrow()).user_id).toBeNull();
    const conflicting=await service.start(req,{...cmd(),term_id:term,class_section_id:otherClass,starts_on:starts,ends_on:ends});
    await service.save(req,conflicting.id,{...cmd(),expected_revision:1,starts_on:starts,ends_on:ends,periods:[{...period,id:randomUUID()}]});
    await expect(service.publish(req,conflicting.id,{...cmd(),expected_revision:2})).rejects.toThrow(/Rohan|conflict/i);
    await service.discard(req,conflicting.id,{...cmd(),expected_revision:2});
    const core = new CampusModelCoreService(db), events = new SchoolEventService(db,core);
    const daily = new DayPlanService(db,events,new SchoolService(db,events,coverage),coverage,
      new ActivityPlanningService(db,events,core,core,core,new ResponsibilityProjectionService(core)),core);
    const draft = await daily.start(req,{...cmd(),class_section_id:classId,date:starts});
    const detail = await daily.detail(req.authUser,draft.id,school);
    expect(detail.periods[0]).toMatchObject({teacher_person_id:person.id,teacher_user_id:null,teacher_name:'Rohan Mehta'});
    const legacyDailyPeriod = comparable({ ...detail.periods[0]!, teacher_person_id: null });
    await expect(daily.save(req,draft.id,{...cmd(),expected_revision:detail.revision,notice:'',reason:'',
      periods:[{...legacyDailyPeriod,teacher_person_id:randomUUID()}]})).rejects.toThrow('Choose current staff');

    const saved = await daily.save(req,draft.id,{...cmd(),expected_revision:detail.revision,notice:'Bring a notebook.',reason:'Update class materials.',
      periods:[{...legacyDailyPeriod,materials:['Notebook']}]});
    const publishInput={...cmd(),expected_revision:saved.revision};
    const published=await daily.publish(req,draft.id,publishInput);
    expect(await daily.publish(req,draft.id,publishInput)).toEqual(published);
    const publishedPeriod = (await daily.detail(req.authUser,draft.id,school)).published_periods[0]!;
    expect(publishedPeriod).toMatchObject({
      teacher_person_id:person.id,teacher_user_id:null,teacher_name:'Rohan Mehta',coverage_status:'not_required',materials:['Notebook'],
    });
    expect((await effectiveSchedule(db,school,starts)).find(row=>row.class_section_id===classId)).toMatchObject({
      source_kind:'daily_plan',teacher_person_id:person.id,teacher_user_id:null,
    });
    expect((await pool.query(`SELECT metadata->>'teacher_person_id' AS person_id FROM campus_model_entities
       WHERE school_id=$1 AND domain='day_plan' AND domain_id=$2`,
      [school,`${publishedPeriod.id}:${published.version}`])).rows).toEqual([{person_id:person.id}]);
    const engine = new ActivityOccurrenceEngine(core,new ResponsibilityProjectionService(core));
    const occurrence = (await engine.expand(db,school,starts,starts,undefined,{source:'academic'}))
      .find(row=>row.period_id===publishedPeriod.id);
    expect(occurrence).toMatchObject({
      scheduled_teacher_id:null,recorder_person_id:null,reviewer_person_id:null,
      participants:[expect.objectContaining({person_id:person.id,participation_role:'lead',attendance_expected:false})],
    });
    await expect(daily.respond(req,publishedPeriod.id,{...cmd(),expected_revision:0,status:'accepted',
      note:'No app assignment exists.',source:'in_person',received_at:new Date().toISOString()})).rejects.toThrow('does not need a coverage response');

    const second=await daily.start(req,{...cmd(),class_section_id:otherClass,date:starts});
    const otherPlan=await daily.detail(req.authUser,second.id,school);
    const clashing=await daily.save(req,second.id,{...cmd(),expected_revision:otherPlan.revision,notice:'',reason:'Alternate classroom.',
      periods:[{...legacyDailyPeriod,teacher_person_id:person.id}]});
    expect((await daily.detail(req.authUser,second.id,school)).conflicts).toContainEqual(expect.objectContaining({type:'teacher'}));
    await expect(daily.publish(req,second.id,{...cmd(),expected_revision:clashing.revision})).rejects.toThrow('Resolve scheduling conflicts');
    await daily.discard(req,second.id,{...cmd(),expected_revision:clashing.revision});


  });
  it.runIf(Boolean(process.env.PILOT_TIMETABLE_WORLD_TARGET))('publishes recurring and daily teaching appointments only in the selected world', async()=>{
    const now=new Date().toISOString();
    const source=requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    const target=requireIsolatedTestDatabaseUrl(process.env.PILOT_TIMETABLE_WORLD_TARGET);
    const person=await db.insertInto('school_people').values({school_id:school,first_name:'Scenario',last_name:'Teacher'}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('staff_profiles').values({school_id:school,person_id:person.id,staff_code:'COW-TEACHER',user_id:null,staff_kind:'teaching',
      joined_on:null,created_by:req.authUser.id,updated_by:req.authUser.id,designation:'Teacher',employment_type:'full_time',status:'active'}).execute();
    const base=await db.selectFrom('academic_terms').select(['academic_year','name','starts_on','ends_on','attendance_threshold']).where('id','=',term).executeTakeFirstOrThrow();
    const calendar=await db.insertInto('academic_calendars').values({school_id:school,name:'Scenario faculty calendar'})
      .returning('id').executeTakeFirstOrThrow();
    const namedTerm=await db.insertInto('academic_terms').values({...base,school_id:school,calendar_id:calendar.id,is_active:true})
      .returning('id').executeTakeFirstOrThrow();
    const namedClass=await db.insertInto('class_sections').values({school_id:school,calendar_id:calendar.id,
      academic_year:base.academic_year,grade:'SP',section:'A'}).returning('id').executeTakeFirstOrThrow();
    const store=new SimulationSnapshotStore(source,target,2);
    const scenarioId=randomUUID(),runId=randomUUID(),namespace=`scenario:${scenarioId}:run:${runId}` as const;
    try {
      const snapshot=await store.capture(school,now);
      expect(snapshot.catalogue.tables.find(table => table.name === 'campus_teaching_closures')?.columns).toContain('campus_id');
      const branch=await createSimulationBranch(store.pool,snapshot,{run_id:runId,school_id:school,scenario_id:scenarioId,namespace_id:namespace});
      const driver=new SimulationBranchDriver(store.pool,branch,snapshot), compiler=new PostgresDialect({pool:store.pool});
      const world=new Kysely<Database>({dialect:{createDriver:()=>driver,createAdapter:()=>compiler.createAdapter(),
        createQueryCompiler:()=>compiler.createQueryCompiler(),createIntrospector:connection=>compiler.createIntrospector(connection)}}) as DatabaseService;
      const environment=simulationRequestEnvironment({institution_id:school,scenario_id:scenarioId,run_id:runId,virtual_now:now,
        source_snapshot_ref:`sha256:${snapshot.content_hash}`,manifest_ref:'recurring-passive-teacher-test',checked_at:now});
      let versionId='', dayPlanId='', namedVersionId='', preparedTermId='';
      try {
        await executionEnvironmentStorage.run(environment,async()=>{
          const core=new CampusModelCoreService(world),events=new SchoolEventService(world,core),branchCoverage=createStaffCoverageReconciliationTestDouble();
          const activities = new ActivityPlanningService(world,events,core,core,core,new ResponsibilityProjectionService(core));
          const branchService=new SchedulePlanningService(world,events,new SchoolService(world,events,branchCoverage),branchCoverage,core,core,activities);
          const starts=add(from,35),ends=add(starts,6);
          const version=await branchService.start(req,{...cmd(),term_id:term,class_section_id:classId,starts_on:starts,ends_on:ends});
          versionId=version.id;
          await branchService.save(req,versionId,{...cmd(),expected_revision:1,starts_on:starts,ends_on:ends,
            periods:[{...rows('Scenario appointment')[0]!,slot_type:'class',teacher_person_id:person.id}]});
          await branchService.publish(req,versionId,{...cmd(),expected_revision:2});
          expect((await branchService.screen(req.authUser,term)).versions.find(row=>row.id===versionId)).toMatchObject({
            state:'published',periods:[{teacher_person_id:person.id,teacher_user_id:null}],
          });
          const namedEnds=add(from,60);
          const named=await branchService.start(req,{...cmd(),term_id:namedTerm.id,class_section_id:namedClass.id,starts_on:starts,ends_on:namedEnds});
          namedVersionId=named.id;
          const namedPeriod={...rows('Named calendar appointment')[0]!,slot_type:'class' as const,teacher_person_id:person.id};
          await branchService.save(req,named.id,{...cmd(),expected_revision:1,starts_on:starts,ends_on:namedEnds,periods:[namedPeriod]});
          await expect(branchService.publish(req,named.id,{...cmd(),expected_revision:2})).rejects.toThrow(/teacher|conflict/i);
          const campus=await world.insertInto('institution_campuses').values({school_id:school,code:'COW-PER',name:'Scenario Perth',
            campus_type:'branch',parent_campus_id:null,timezone:'Australia/Perth',created_by:req.authUser.id,updated_by:req.authUser.id}).returning('id').executeTakeFirstOrThrow();
          await world.insertInto('class_campus_placements').values({school_id:school,class_section_id:namedClass.id,campus_id:campus.id,
            home_space_id:null,assigned_by:req.authUser.id,effective_from:starts,effective_until:null}).execute();
          await branchService.save(req,named.id,{...cmd(),expected_revision:2,starts_on:starts,ends_on:namedEnds,
            periods:[{...namedPeriod,starts_at:'16:00',ends_at:'16:30'}]});
          await branchService.publish(req,named.id,{...cmd(),expected_revision:3});
          expect((await effectiveSchedule(world,school,starts)).find(row=>row.class_section_id===namedClass.id))
            .toMatchObject({operating_timezone:'Australia/Perth',operating_starts_at:new Date(`${starts}T08:00:00.000Z`)});

          expect((await branchService.screen(req.authUser,namedTerm.id)).versions).toEqual(expect.arrayContaining([
            expect.objectContaining({id:named.id,class_section_id:namedClass.id,term_id:namedTerm.id,state:'published'}),
          ]));
          const nextYear = String(Number(today.slice(0,4)) + 3);
          const rollover = {...cmd(),calendar_id:calendar.id,academic_year:nextYear,source_year:base.academic_year,
            terms:[{name:'Next teaching period',starts_on:add(today,160),ends_on:add(today,190),source_term_id:namedTerm.id}]};
          const prepared = await branchService.prepareYear(req,rollover);
          preparedTermId = prepared.term_id;
          expect(await branchService.prepareYear({...req,requestId:randomUUID()},rollover)).toEqual(prepared);
          expect((await branchService.screen(req.authUser,preparedTermId)).versions).toEqual([
            expect.objectContaining({state:'draft',term_id:preparedTermId,periods:[expect.objectContaining({
              title:'Named calendar appointment',teacher_person_id:person.id,
            })]}),
          ]);
          const daily = new DayPlanService(world,events,new SchoolService(world,events,branchCoverage),branchCoverage,activities,core);
          const day = await daily.start(req,{...cmd(),date:starts,class_section_id:classId});
          dayPlanId=day.id;
          const draft = await daily.detail(req.authUser,day.id,school);
          const saved = await daily.save(req,day.id,{...cmd(),expected_revision:draft.revision,notice:'',reason:'Scenario materials.',
            periods:draft.periods.map(row=>({...comparable(row),materials:['Practice pages']}))});
          await daily.publish(req,day.id,{...cmd(),expected_revision:saved.revision});
          expect((await effectiveSchedule(world,school,starts)).find(row=>row.class_section_id===classId))
            .toMatchObject({source_kind:'daily_plan',teacher_person_id:person.id,teacher_user_id:null,materials:['Practice pages']});

          const institution = await world.selectFrom('schools').select('name').where('id', '=', school).executeTakeFirstOrThrow();
          const eventInput = {
            school_id: school, actor_user_id: req.authUser.id,
            institution: { kind: 'institution' as const, domain: 'institutions', domain_id: school, label: institution.name,
              lifecycle_state: 'active' as const, source_revision: 1, metadata: {} },
            dates: [starts], closure_kind: 'local_holiday' as const, label: 'Scenario-only holiday', occurred_at: now,
          };
          const transitions = async () => (await sql<{ title: string; state: string; condition_event_id: string | null }>`
            SELECT occurrence.title,occurrence.state,occurrence.condition_event_id
            FROM campus_model_schedule_occurrences occurrence
            WHERE occurrence.school_id=${school}::uuid AND occurrence.occurrence_date=${starts}::date
              AND occurrence.recorded_until IS NULL AND occurrence.title IN ('Named calendar appointment','Scenario appointment')
            ORDER BY occurrence.title`.execute(world)).rows;
          const campusClosure = await world.transaction().execute(async tx => {
            const closure = await tx.insertInto('campus_teaching_closures').values({
              school_id: school, campus_id: campus.id, date: starts, kind: 'local_holiday',
              label: eventInput.label, reason: 'Exercise independent campus teaching', created_by: req.authUser.id, updated_by: req.authUser.id,
            }).returning('id').executeTakeFirstOrThrow();
            const input = { ...eventInput, action: 'created' as const, source_record_id: closure.id, source_revision: 1,
              campus_id: campus.id, timezone: 'Australia/Perth', correlation_id: randomUUID() };
            const receipt = await core.recordCalendarClosure(tx, input);
            expect(receipt.affected_occurrence_count).toBe(1);
            return { input, receipt, id: closure.id };
          });
          await expect(world.transaction().execute(tx => core.recordCalendarClosure(tx, {
            ...campusClosure.input, source_revision: 2, campus_id: randomUUID(),
          }))).rejects.toThrow('campus closure source');
          expect(await world.selectFrom('campus_model_events').select('id').where('school_id', '=', school)
            .where('source_record_id', '=', campusClosure.id).where('source_revision', '=', 2).execute()).toEqual([]);
          expect(await transitions()).toEqual([
            { title: 'Named calendar appointment', state: 'cancelled', condition_event_id: campusClosure.receipt.event_id },
            { title: 'Scenario appointment', state: 'expected', condition_event_id: null },
          ]);
          const additionalClass = await world.insertInto('class_sections').values({
            school_id: school, academic_year: base.academic_year, calendar_id: calendar.id, grade: 'SP', section: 'B',
          }).returning('id').executeTakeFirstOrThrow();
          await world.insertInto('class_campus_placements').values({
            school_id: school, class_section_id: additionalClass.id, campus_id: campus.id, effective_from: starts,
          }).execute();
          const additional = await branchService.start(req, { ...cmd(), term_id: namedTerm.id, class_section_id: additionalClass.id,
            starts_on: starts, ends_on: namedEnds });
          const changed = await branchService.save(req, additional.id, { ...cmd(), expected_revision: additional.revision,
            starts_on: starts, ends_on: namedEnds, periods: [{ ...namedPeriod, id: randomUUID(),
              title: 'Published during closure', starts_at: '16:45', ends_at: '17:15' }] });
          await branchService.publish(req, additional.id, { ...cmd(), expected_revision: changed.revision });
          const additionalOccurrence = async () => (await sql<{ state: string; condition_event_id: string | null }>`
            SELECT state,condition_event_id FROM campus_model_schedule_occurrences WHERE school_id=${school}::uuid
              AND occurrence_date=${starts}::date AND title='Published during closure' AND recorded_until IS NULL`.execute(world)).rows[0];
          expect(await additionalOccurrence()).toEqual({ state: 'cancelled', condition_event_id: campusClosure.receipt.event_id });
          const scoped = await effectiveSchedule(world, school, starts);
          expect(scoped.some(row => row.class_section_id === namedClass.id)).toBe(false);
          expect(scoped.some(row => row.class_section_id === classId)).toBe(true);
          const blocked = await daily.start(req, { ...cmd(), date: starts, class_section_id: namedClass.id });
          const proposed = await daily.save(req, blocked.id, {
            ...cmd(), expected_revision: blocked.revision, notice: '', reason: 'Propose a teaching change',
            periods: [{ period_number: 1, starts_at: '16:00', ends_at: '16:30', room: '', title: 'Proposed class',
              slot_type: 'class', teacher_user_id: null, teacher_person_id: person.id, cancelled: false, materials: [] }],
          });
          expect((await daily.detail(req.authUser, blocked.id, school)).clock_issue).toContain('Scenario Perth');
          await expect(daily.publish(req, blocked.id, { ...cmd(), expected_revision: proposed.revision }))
            .rejects.toThrow('teaching closure at Scenario Perth');
          await daily.discard(req, blocked.id, { ...cmd(), expected_revision: proposed.revision });
          const closeInstitution = () => world.transaction().execute(async tx => {
            const source = await tx.insertInto('school_calendar_days').values({
              school_id: school, date: starts, is_instructional: false, kind: 'local_holiday',
              label: 'Institution holiday', reason: 'Exercise overlap precedence', created_by: req.authUser.id, updated_by: req.authUser.id,
            }).returning('id').executeTakeFirstOrThrow();
            const input = { ...eventInput, label: 'Institution holiday', action: 'created' as const, source_record_id: source.id,
              source_revision: 1, timezone: 'UTC', correlation_id: randomUUID() };
            return { input, receipt: await core.recordCalendarClosure(tx, input) };
          });
          const reopenInstitution = (input: Awaited<ReturnType<typeof closeInstitution>>['input']) => world.transaction().execute(async tx => {
            await tx.deleteFrom('school_calendar_days').where('id', '=', input.source_record_id).execute();
            return core.recordCalendarClosure(tx, { ...input, action: 'removed', correlation_id: randomUUID() });
          });
          const initial = await closeInstitution();
          expect((await transitions()).map(row => row.state)).toEqual(['cancelled','cancelled']);
          await reopenInstitution(initial.input);
          expect((await transitions()).map(row => row.state)).toEqual(['cancelled','expected']);
          const overlapping = await closeInstitution();
          await world.transaction().execute(async tx => {
            await tx.updateTable('campus_teaching_closures').set({ state: 'removed', revision: 2 }).where('id', '=', campusClosure.id).execute();
            await core.recordCalendarClosure(tx, { ...campusClosure.input, action: 'removed', source_revision: 2, correlation_id: randomUUID() });
            expect(await core.recordCalendarClosure(tx, campusClosure.input)).toMatchObject({
              event_id: campusClosure.receipt.event_id, replayed: true,
            });
          });
          expect(await transitions()).toEqual([
            { title: 'Named calendar appointment', state: 'cancelled', condition_event_id: overlapping.receipt.event_id },
            { title: 'Scenario appointment', state: 'cancelled', condition_event_id: overlapping.receipt.event_id },
          ]);
          await reopenInstitution(overlapping.input);
          expect((await transitions()).map(row => row.state)).toEqual(['expected','expected']);
          expect(await additionalOccurrence()).toEqual({ state: 'expected', condition_event_id: null });
          expect((await effectiveSchedule(world, school, starts)).some(row => row.class_section_id === namedClass.id)).toBe(true);
        });
        expect((await service.screen(req.authUser,term)).versions.some(row=>row.id===versionId)).toBe(false);
        expect((await service.screen(req.authUser,namedTerm.id)).versions.some(row=>row.id===namedVersionId)).toBe(false);
        expect((await pool.query('SELECT id FROM day_plans WHERE id=$1',[dayPlanId])).rows).toEqual([]);
        expect(await db.selectFrom('campus_teaching_closures').select('id').where('school_id', '=', school).execute()).toEqual([]);
        expect(await db.selectFrom('campus_model_events').select('id').where('school_id', '=', school)
          .where('event_type', 'in', ['calendar.closure_created','calendar.closure_removed']).execute()).toEqual([]);
        expect((await pool.query('SELECT id FROM academic_terms WHERE id=$1',[preparedTermId])).rows).toEqual([]);
        const siblingId=randomUUID(), siblingRun=randomUUID();
        const sibling=await createSimulationBranch(store.pool,snapshot,{run_id:siblingRun,school_id:school,scenario_id:siblingId,namespace_id:`scenario:${siblingId}:run:${siblingRun}`});
        const siblingDriver=new SimulationBranchDriver(store.pool,sibling,snapshot);
        const siblingDb=new Kysely<Database>({dialect:{createDriver:()=>siblingDriver,createAdapter:()=>compiler.createAdapter(),
          createQueryCompiler:()=>compiler.createQueryCompiler(),createIntrospector:connection=>compiler.createIntrospector(connection)}});
        try {
          expect(await siblingDb.selectFrom('academic_terms').select('id').where('id','=',namedTerm.id).executeTakeFirst()).toEqual(namedTerm);
          expect(await siblingDb.selectFrom('academic_terms').select('id').where('id','=',preparedTermId).executeTakeFirst()).toBeUndefined();
          expect(await siblingDb.selectFrom('class_campus_placements').select('id').where('class_section_id','=',namedClass.id).execute()).toEqual([]);
          expect(await siblingDb.selectFrom('campus_teaching_closures').select('id').where('school_id', '=', school).execute()).toEqual([]);
          expect(await siblingDb.selectFrom('campus_model_events').select('id').where('school_id', '=', school)
            .where('event_type', 'in', ['calendar.closure_created','calendar.closure_removed']).execute()).toEqual([]);

        } finally { await siblingDb.destroy(); }
      } finally { await world.destroy(); }
    } finally { await store.pool.end(); }
  },120_000);
  it('isolates a campus teaching closure and retains non-teaching work on the same date', async () => {
    const date = add(from, 49);
    const source = await db.selectFrom('academic_terms').select(['academic_year', 'starts_on', 'ends_on', 'attendance_threshold'])
      .where('id', '=', term).executeTakeFirstOrThrow();
    const calendar = await db.insertInto('academic_calendars').values({ school_id: school, name: 'Closure calendar' })
      .returning('id').executeTakeFirstOrThrow();
    const teaching = await db.insertInto('academic_terms').values({
      ...source, school_id: school, calendar_id: calendar.id, name: 'Closure term', is_active: true,
    }).returning('id').executeTakeFirstOrThrow();
    const [west, east] = await db.insertInto('class_sections').values(['A', 'B'].map(section => ({
      school_id: school, calendar_id: calendar.id, academic_year: source.academic_year, grade: 'CL', section,
    }))).returning('id').execute();
    const [closed, open] = await db.insertInto('institution_campuses').values([
      { school_id: school, name: 'Pacific site', code: 'CLOS-PAC', campus_type: 'branch', timezone: 'Pacific/Honolulu' },
      { school_id: school, name: 'Open site', code: 'CLOS-OPEN', campus_type: 'branch', timezone: 'Asia/Kolkata' },
    ]).returning('id').execute();
    const room = await db.insertInto('campus_spaces').values({
      school_id: school, campus_id: closed!.id, name: 'Pacific room', code: 'CLOS-ROOM', kind: 'classroom',
    }).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('class_campus_placements').values([
      { school_id: school, class_section_id: west!.id, campus_id: closed!.id, effective_from: date },
      { school_id: school, class_section_id: east!.id, campus_id: open!.id, effective_from: date },
    ]).execute();
    await db.insertInto('timetable_slots').values([
      { class_section_id: west!.id, period_number: 1, starts_at: '10:00', ends_at: '10:45', title: 'Closed home site', slot_type: 'class' as const },
      { class_section_id: west!.id, period_number: 2, starts_at: '11:00', ends_at: '11:45', title: 'Non-teaching activity', slot_type: 'activity' as const },
      { class_section_id: east!.id, period_number: 1, starts_at: '10:00', ends_at: '10:45', title: 'Open home site', slot_type: 'class' as const },
      { class_section_id: east!.id, period_number: 2, starts_at: '11:00', ends_at: '11:45', title: 'Visiting the closed site', slot_type: 'class' as const, space_id: room.id },
    ].map(slot => ({ ...slot, term_id: teaching.id, weekday: 1 }))).execute();
    const schedule = async () => (await effectiveSchedule(db, school, date))
      .filter(item => item.class_section_id === west!.id || item.class_section_id === east!.id)
      .map(item => item.title).sort();
    const before = await schedule();
    expect(before).toEqual(['Closed home site', 'Non-teaching activity', 'Open home site', 'Visiting the closed site']);
    const core = new CampusModelCoreService(db), events = new SchoolEventService(db, core);
    const daily = new DayPlanService(db, events, new SchoolService(db, events, coverage), coverage,
      new ActivityPlanningService(db, events, core, core, core, new ResponsibilityProjectionService(core)), core);
    const draft = await daily.start(req, { ...cmd(), class_section_id: east!.id, date });
    const detail = await daily.detail(req.authUser, draft.id, school);
    const saved = await daily.save(req, draft.id, { ...cmd(), expected_revision: detail.revision, notice: '', reason: 'Campus visit',
      periods: detail.periods.map(comparable) });
    await daily.publish(req, draft.id, { ...cmd(), expected_revision: saved.revision });
    expect((await effectiveSchedule(db, school, date)).find(row => row.title === 'Visiting the closed site')).toMatchObject({
      source_kind: 'daily_plan', operating_campus_id: closed!.id,
    });
    const input = {
      school_id: school, campus_id: closed!.id, date, kind: 'local_holiday' as const,
      label: 'Campus holiday', reason: 'Synthetic campus closure', created_by: req.authUser.id, updated_by: req.authUser.id,
    };
    const corePeriods = async () => (await sql<{ title: string; state: string; change_kind: string }>`
      SELECT title,state,change_kind FROM campus_model_schedule_occurrences
      WHERE school_id=${school}::uuid AND occurrence_date=${date}::date AND recorded_until IS NULL
        AND title IN ('Open home site','Visiting the closed site') ORDER BY title`.execute(db)).rows;
    const initialCore = await corePeriods();
    expect(initialCore).toEqual([
      { title: 'Open home site', state: 'expected', change_kind: 'overridden' },
      { title: 'Visiting the closed site', state: 'expected', change_kind: 'overridden' },
    ]);
    const schoolName = await db.selectFrom('schools').select('name').where('id', '=', school).executeTakeFirstOrThrow();
    const projection = {
      school_id: school, campus_id: closed!.id, actor_user_id: req.authUser.id, dates: [date], timezone: 'Pacific/Honolulu',
      institution: { kind: 'institution' as const, domain: 'institutions', domain_id: school, label: schoolName.name,
        lifecycle_state: 'active' as const, source_revision: 1, metadata: {} },
      label: input.label, closure_kind: input.kind, occurred_at: new Date().toISOString(),
    };
    const closure = await db.transaction().execute(async tx => {
      const row = await tx.insertInto('campus_teaching_closures').values(input).returning('id').executeTakeFirstOrThrow();
      await core.recordCalendarClosure(tx, { ...projection, source_record_id: row.id, source_revision: 1,
        action: 'created', correlation_id: randomUUID() });
      return row;
    });
    expect(await schedule()).toEqual(['Non-teaching activity', 'Open home site']);
    expect(await corePeriods()).toEqual([initialCore[0], {
      title: 'Visiting the closed site', state: 'cancelled', change_kind: 'closure_cancelled',
    }]);
    await expect(db.transaction().execute(tx => core.recordCalendarClosure(tx, {
      ...projection, source_record_id: closure.id, source_revision: 1, action: 'created',
      correlation_id: randomUUID(), dates: [date, add(date, 1)],
    }))).rejects.toThrow('different plan evidence');
    const candidate = await daily.start(req, { ...cmd(), class_section_id: east!.id, date });
    const edit = await daily.detail(req.authUser, candidate.id, school);
    const change = await daily.save(req, candidate.id, { ...cmd(), expected_revision: edit.revision, notice: '', reason: 'Retain a campus visit',
      periods: detail.periods.map(comparable) });
    expect((await daily.detail(req.authUser, candidate.id, school)).clock_issue).toBe('Period 2 falls on a teaching closure at Pacific site.');
    await expect(daily.publish(req, candidate.id, { ...cmd(), expected_revision: change.revision })).rejects.toThrow('teaching closure at Pacific site');
    await daily.discard(req, candidate.id, { ...cmd(), expected_revision: change.revision });
    await expect(db.insertInto('campus_teaching_closures').values(input).execute()).rejects.toThrow('campus_teaching_closures_published_date_idx');
    await db.transaction().execute(async tx => {
      await tx.updateTable('campus_teaching_closures').set({ state: 'removed', revision: 2 }).where('id', '=', closure.id).execute();
      await core.recordCalendarClosure(tx, { ...projection, source_record_id: closure.id, source_revision: 2,
        action: 'removed', correlation_id: randomUUID() });
    });
    expect(await schedule()).toEqual(before);
    expect(await corePeriods()).toEqual([initialCore[0], {
      title: 'Visiting the closed site', state: 'expected', change_kind: 'closure_restored',
    }]);
    const replacement = await db.insertInto('campus_teaching_closures').values(input).returning('id').executeTakeFirstOrThrow();
    expect(replacement.id).not.toBe(closure.id);
    await db.insertInto('campus_teaching_closures').values({ ...input, campus_id: open!.id }).execute();
    expect(await schedule()).toEqual(['Non-teaching activity']);
  });
  it('honours closures over the new published timetable',async()=>{
    await pool.query("INSERT INTO school_calendar_days(school_id,date,is_instructional,label) VALUES($1,$2,false,'Test closure')",[school,from]);
    expect((await effectiveSchedule(db,school,from)).filter(r=>r.class_section_id===classId)).toHaveLength(0);
    await pool.query('DELETE FROM school_calendar_days WHERE school_id=$1 AND date=$2',[school,from]);
  });
  it('preserves an already published daily plan over a repeating version',async()=>{
    const plan=(await pool.query('INSERT INTO day_plans(school_id,class_section_id,term_id,date,owner_id) VALUES($1,$2,$3,$4,$5) RETURNING id',[school,classId,term,from,req.authUser.id])).rows[0].id;
    await pool.query("INSERT INTO day_plan_versions(school_id,plan_id,version,state,created_by,published_revision) VALUES($1,$2,1,'published',$3,1)",[school,plan,req.authUser.id]);
    await pool.query("INSERT INTO day_plan_periods(school_id,plan_id,version,period_number,starts_at,ends_at,title,slot_type) VALUES($1,$2,1,1,'18:00','18:30','Dated change','activity')",[school,plan]);
    await pool.query('UPDATE day_plans SET published_version=1 WHERE id=$1',[plan]);
    expect((await effectiveSchedule(db,school,from)).find(r=>r.class_section_id===classId)?.title).toBe('Dated change');
  });
  it('rejects backdating, invalid scope and non-admin access',async()=>{
    await expect(service.start(req,{...cmd(),term_id:term,class_section_id:classId,starts_on:today,ends_on:to})).rejects.toThrow('after today');
    await expect(service.start(req,{...cmd(),term_id:term,class_section_id:randomUUID(),starts_on:from,ends_on:to})).rejects.toThrow('within this term');
    await expect(service.start({...req,authUser:{...req.authUser,id:randomUUID()}},{...cmd(),term_id:term,class_section_id:classId,starts_on:from,ends_on:to})).rejects.toThrow('administrator');
  });
  it('rolls back a conflicting publication and retains the draft',async()=>{
    const date=add(from,14);
    await pool.query("INSERT INTO timetable_slots(class_section_id,term_id,weekday,period_number,starts_at,ends_at,slot_type,title,room) VALUES($1,$2,1,1,'18:00','18:30','activity','Other','Planning test room')",[otherClass,term]);
    const v=await service.start(req,{...cmd(),term_id:term,class_section_id:classId,starts_on:date,ends_on:add(date,6)});
    await service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:date,ends_on:add(date,6),periods:rows().map(r=>({...r,room:'Planning test room'}))});
    await expect(service.publish(req,v.id,{...cmd(),expected_revision:2})).rejects.toThrow('room clash');
    expect((await pool.query('SELECT state FROM schedule_versions WHERE id=$1',[v.id])).rows[0].state).toBe('draft');
    await service.discard(req,v.id,{...cmd(),expected_revision:2});
  });
  it('rejects overlapping periods even when no other class is involved',async()=>{
    const date=add(from,7);
    const v=await service.start(req,{...cmd(),term_id:term,class_section_id:otherClass,starts_on:date,ends_on:date});
    const first=rows()[0]!;
    await service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:date,ends_on:date,periods:[first,{...first,id:randomUUID(),period_number:2}]});
    await expect(service.publish(req,v.id,{...cmd(),expected_revision:2})).rejects.toThrow('overlap');
    await service.discard(req,v.id,{...cmd(),expected_revision:2});
  });
  it('retains each recurring occurrence clock and checks teachers across civil dates', async () => {
    const year = (await db.selectFrom('academic_terms').select('academic_year').where('id','=',term).executeTakeFirstOrThrow()).academic_year;
    const [perth, london, nepal] = await db.insertInto('institution_campuses').values([
      { code:'AUP', name:'Perth teaching campus', timezone:'Australia/Perth' },
      { code:'UTC', name:'UTC teaching campus', timezone:'UTC' },
      { code:'NPK', name:'Kathmandu teaching campus', timezone:'Asia/Kathmandu' },
    ].map(campus=>({...campus, school_id:school, campus_type:'branch' as const, parent_campus_id:null,
      created_by:req.authUser.id, updated_by:req.authUser.id}))).returning('id').execute();
    const calendar = await db.insertInto('academic_calendars').values({school_id:school,name:'Independent clock test'}).returning('id').executeTakeFirstOrThrow();
    const period = await db.insertInto('academic_terms').values({school_id:school,calendar_id:calendar.id,academic_year:year,
      name:'Clock test term',attendance_threshold:'75',starts_on:from,ends_on:add(from,60),is_active:true}).returning('id').executeTakeFirstOrThrow();
    const sections=await db.insertInto('class_sections').values(['Pacific','Atlantic','Moving']
      .map(grade=>({school_id:school,calendar_id:calendar.id,academic_year:year,grade,section:'A'}))).returning('id').execute();
    const [pacific, atlantic, moving]=sections.map(row=>row.id) as [string,string,string];
    const monday=add(from,21), sunday=add(monday,-1), nextMonday=add(monday,7);
    await db.insertInto('class_campus_placements').values([
      { class_section_id:pacific,campus_id:perth!.id,effective_from:sunday,effective_until:null },
      { class_section_id:atlantic,campus_id:london!.id,effective_from:sunday,effective_until:null },
      { class_section_id:moving,campus_id:perth!.id,effective_from:sunday,effective_until:add(nextMonday,-1) },
      { class_section_id:moving,campus_id:nepal!.id,effective_from:nextMonday,effective_until:null },
    ].map(placement=>({...placement,school_id:school,home_space_id:null,assigned_by:req.authUser.id}))).execute();
    const suffix=randomUUID();
    const teacher=await db.insertInto('users').values({username:suffix,email:`${suffix}@example.test`,password_hash:'isolated-test-only',
      first_name:'Clock',last_name:'Teacher',role:'staff'}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('school_memberships').values({school_id:school,user_id:teacher.id,role:'staff',is_active:true}).execute();
    await linkFixtureStaffIdentity(db,{school_id:school,user_id:teacher.id,owner_user_id:req.authUser.id,teaching:true});
    const prepare=async(classId:string, starts_on:string, ends_on:string, ...periods:Period[])=>{
      const draft=await service.start(req,{...cmd(),term_id:period.id,class_section_id:classId,starts_on,ends_on});
      await service.save(req,draft.id,{...cmd(),expected_revision:1,starts_on,ends_on,periods});
      return draft;
    };
    const recurring=rows('Perth Monday')[0]!;
    const east=await prepare(pacific,monday,monday,{...recurring,starts_at:'04:30',ends_at:'05:30',teacher_user_id:teacher.id});
    const published={...cmd(),expected_revision:2};
    expect(await service.publish(req,east.id,published)).toEqual(await service.publish(req,east.id,published));
    const west=await prepare(atlantic,sunday,sunday,{...recurring,id:randomUUID(),weekday:7,starts_at:'21:00',ends_at:'22:00',teacher_user_id:teacher.id});
    await expect(service.publish(req,west.id,{...cmd(),expected_revision:2})).rejects.toThrow('teacher clash');
    expect((await pool.query('SELECT state FROM schedule_versions WHERE id=$1',[west.id])).rows[0].state).toBe('draft');
    await service.save(req,west.id,{...cmd(),expected_revision:2,starts_on:sunday,ends_on:sunday,
      periods:[{...recurring,id:randomUUID(),weekday:7,starts_at:'22:00',ends_at:'23:00',teacher_user_id:teacher.id}]});
    await service.publish(req,west.id,{...cmd(),expected_revision:3});
    const room=(await pool.query(`INSERT INTO campus_spaces(school_id,campus_id,kind,name,code)
      VALUES($1,$2,'classroom','UTC classroom','CLOCK-ROOM') RETURNING id`,[school,london!.id])).rows[0];
    const movingDraft=await prepare(moving,monday,nextMonday,
      {...recurring,id:randomUUID(),starts_at:'09:00',ends_at:'10:00'},
      {...recurring,id:randomUUID(),period_number:2,starts_at:'11:00',ends_at:'12:00',space_id:room.id});
    await service.publish(req,movingDraft.id,{...cmd(),expected_revision:2});
    const snapshot=await pool.query(`SELECT occurrence_date::text,starts_at FROM campus_model_schedule_occurrences occurrence
      JOIN campus_model_events event ON event.id=occurrence.change_event_id WHERE event.source_record_id=$1
      ORDER BY occurrence.occurrence_date,occurrence.period_number`,[movingDraft.id]);
    expect(snapshot.rows.map(row=>[row.occurrence_date,row.starts_at.toISOString()])).toEqual([
      [monday,`${monday}T01:00:00.000Z`],[monday,`${monday}T11:00:00.000Z`],
      [nextMonday,`${nextMonday}T03:15:00.000Z`],[nextMonday,`${nextMonday}T11:00:00.000Z`],
    ]);
    await db.updateTable('institution_campuses').set({timezone:'Pacific/Auckland'}).where('id','=',perth!.id).execute();
    expect((await effectiveSchedule(db,school,monday)).find(row=>row.class_section_id===moving))
      .toMatchObject({operating_timezone:'Australia/Perth',operating_starts_at:new Date(`${monday}T01:00:00.000Z`)});
    const stored=await pool.query(`SELECT timezone,starts_at FROM schedule_activity_occurrences WHERE plan_version_id=$1 ORDER BY starts_at`,[movingDraft.id]);
    expect(stored.rows).toEqual([
      {timezone:'Australia/Perth',starts_at:new Date(`${monday}T01:00:00.000Z`)},
      {timezone:'UTC',starts_at:new Date(`${monday}T11:00:00.000Z`)},
      {timezone:'Asia/Kathmandu',starts_at:new Date(`${nextMonday}T03:15:00.000Z`)},
      {timezone:'UTC',starts_at:new Date(`${nextMonday}T11:00:00.000Z`)},
    ]);
  });
  it.each([
    { label:'New York spring gap', code:'NYD', timezone:'America/New_York', month:'03', week:2, start:'02:15', end:'02:45' },
    { label:'New York autumn repeat', code:'NYR', timezone:'America/New_York', month:'11', week:1, start:'01:15', end:'01:45' },
    { label:'Lord Howe spring half-hour gap', code:'LHD', timezone:'Australia/Lord_Howe', month:'10', week:1, start:'02:05', end:'02:25' },
    { label:'Lord Howe autumn half-hour repeat', code:'LHR', timezone:'Australia/Lord_Howe', month:'04', week:1, start:'01:35', end:'01:55' },
  ])('keeps the recurring timetable in draft for a $label', async ({ label, code, timezone, month, week, start, end }) => {
    const year = new Date().getUTCFullYear()+1;
    const firstOfMonth = `${year}-${month}-01`;
    const firstSunday = (7-new Date(`${firstOfMonth}T12:00:00Z`).getUTCDay())%7;
    const transition = add(firstOfMonth, firstSunday + (week - 1) * 7);
    const calendar = await db.insertInto('academic_calendars').values({school_id:school,name:label}).returning('id').executeTakeFirstOrThrow();
    const term = await db.insertInto('academic_terms').values({school_id:school,calendar_id:calendar.id,academic_year:String(year),
      starts_on:firstOfMonth,ends_on:add(transition,10),name:label,attendance_threshold:'75',is_active:true}).returning('id').executeTakeFirstOrThrow();
    const group = await db.insertInto('class_sections').values({school_id:school,calendar_id:calendar.id,academic_year:String(year),
      grade:code,section:'A'}).returning('id').executeTakeFirstOrThrow();
    const site = await db.insertInto('institution_campuses').values({school_id:school,name:label,code,campus_type:'branch',
      parent_campus_id:null,timezone,created_by:req.authUser.id,updated_by:req.authUser.id}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('class_campus_placements').values({school_id:school,class_section_id:group.id,campus_id:site.id,home_space_id:null,
      effective_from:firstOfMonth,effective_until:null,assigned_by:req.authUser.id}).execute();
    const dates={starts_on:transition,ends_on:transition};
    const draft=await service.start(req,{...cmd(),term_id:term.id,class_section_id:group.id,...dates});
    await service.save(req,draft.id,{...cmd(),expected_revision:1,...dates,
      periods:[{...rows(label)[0]!,weekday:7,starts_at:start,ends_at:end}]});
    const publish={...cmd(),expected_revision:2};
    await expect(service.publish(req,draft.id,publish)).rejects.toThrow('one unambiguous time');
    await expect(service.publish(req,draft.id,publish)).rejects.toThrow('one unambiguous time');
    expect((await pool.query('SELECT state,revision FROM schedule_versions WHERE id=$1',[draft.id])).rows).toEqual([{state:'draft',revision:2}]);
    expect((await pool.query('SELECT id FROM schedule_activity_occurrences WHERE plan_version_id=$1',[draft.id])).rows).toEqual([]);
  });
  it('ties teaching access to validity dates and protects published data',async()=>{
    const username=`schedule-${randomUUID()}`;
    const teacher=(await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,'x','Schedule','Teacher','staff') RETURNING id",[username,`${username}@example.test`])).rows[0].id;
    temporaryTeacherIds.push(teacher);
    await pool.query("INSERT INTO school_memberships(school_id,user_id,role,is_active) VALUES($1,$2,'staff',true)",[school,teacher]);
    await linkFixtureStaffIdentity(db,{school_id:school,user_id:teacher,owner_user_id:req.authUser.id,teaching:true});
    const date=add(from,28);
    const v=await service.start(req,{...cmd(),term_id:term,class_section_id:classId,starts_on:date,ends_on:add(date,6)});
    const periods=rows().map(p=>({...p,teacher_user_id:teacher}));
    await service.save(req,v.id,{...cmd(),expected_revision:1,starts_on:date,ends_on:add(date,6),periods});
    await service.publish(req,v.id,{...cmd(),expected_revision:2});
    const assigned=async(d:string)=>(await pool.query('SELECT schedule_teacher_assigned($1,$2,$3,$4) AS allowed',[school,teacher,classId,d])).rows[0].allowed;
    expect(await assigned(date)).toBe(true);expect(await assigned(add(date,7))).toBe(false);
    await expect(pool.query("UPDATE schedule_periods SET title='Overwrite' WHERE version_id=$1",[v.id])).rejects.toThrow('Only draft');
    await expect(pool.query('DELETE FROM schedule_versions WHERE id=$1',[v.id])).rejects.toThrow();
    expect((await pool.query("SELECT * FROM notifications WHERE dedupe_key=$1",[`schedule:${v.id}:${teacher}:teacher:school`])).rowCount).toBe(1);
  });
  it('prepares future terms/classes and reviewable drafts without copying enrollments',async()=>{
    const sourceYear=(await pool.query('SELECT academic_year FROM academic_terms WHERE id=$1',[term])).rows[0].academic_year;
    const latest=(await pool.query('SELECT max(ends_on)::text AS d FROM academic_terms WHERE school_id=$1',[school])).rows[0].d;
    const nextYear = Number(latest.slice(0,4)) + 1;
    const academic = nextYear + '–' + String(nextYear+1).slice(-2);
    const result=await service.prepareYear(req,{...cmd(),academic_year:academic,source_year:sourceYear.replace('–','-'),terms:[{name:'Term 1',starts_on:add(latest,30),ends_on:add(latest,120)}]});
    expect((await pool.query('SELECT is_active,academic_year FROM academic_terms WHERE id=$1',[result.term_id])).rows[0]).toEqual({is_active:false,academic_year:academic.replace('–','-')});
    expect((await pool.query('SELECT * FROM enrollments WHERE term_id=$1',[result.term_id])).rowCount).toBe(0);
    expect((await pool.query('SELECT * FROM schedule_versions WHERE term_id=$1 AND state=\'draft\'',[result.term_id])).rowCount).toBe(2);
    expect((await pool.query('SELECT * FROM schedule_versions WHERE term_id=$1 AND state=\'published\'',[result.term_id])).rowCount).toBe(0);
  });
  it('copies only explicitly mapped teaching patterns inside the named calendar', async () => {
    const [faculty, parallel] = await db.insertInto('academic_calendars').values([
      {school_id:school,name:'Year preparation faculty'}, {school_id:school,name:'Year preparation parallel'},
    ]).returning('id').execute();
    const calendar = faculty!.id, otherCalendar = parallel!.id;
    const baseYear = Number(today.slice(0,4));
    const sourceYear = `${baseYear - 1}-${String(baseYear).slice(-2)}`;
    const targetYear = String(baseYear + 2);
    const historicalPeriods = await db.insertInto('academic_terms').values([
      {name:'Before',starts_on:add(today,-90),ends_on:add(today,-60),calendar_id:calendar},
      {name:'After',starts_on:add(today,-58),ends_on:add(today,-30),calendar_id:calendar},
      {name:'Intake',starts_on:add(today,-58),ends_on:add(today,-30),calendar_id:calendar,period_kind:'intake' as const},
      {name:'After',starts_on:add(today,-58),ends_on:add(today,-30),calendar_id:otherCalendar},
    ].map(item=>({...item,school_id:school,academic_year:sourceYear,attendance_threshold:'85.00'}))).returning('id').execute();
    const [before, after, intake, unrelated] = historicalPeriods.map(item=>item.id);
    const source = await db.insertInto('class_sections').values({school_id:school,calendar_id:calendar,
      academic_year:sourceYear,grade:'Faculty',section:'A',room_number:'R1'}).returning('id').executeTakeFirstOrThrow();
    await db.insertInto('class_sections').values({school_id:school,calendar_id:otherCalendar,academic_year:sourceYear,
      grade:'Parallel',section:'A'}).execute();
    await pool.query(`INSERT INTO timetable_slots(class_section_id,term_id,weekday,period_number,starts_at,ends_at,slot_type,title)
      VALUES ($1,$2,1,1,'09:00','10:00','activity','Earlier pattern'),($1,$3,1,1,'11:00','12:00','activity','Later pattern')`,
    [source.id,before,after]);
    const first = {name:'First future period',starts_on:add(today,300),ends_on:add(today,320),source_term_id:after!};
    const second = {name:'Second future period',starts_on:add(today,350),ends_on:add(today,370)};
    const input = {...cmd(),calendar_id:calendar,academic_year:targetYear,source_year:sourceYear,terms:[second,first]};
    for (const invalid of [intake!,unrelated!]) {
      await expect(service.prepareYear(req,{...input,...cmd(),terms:[{...first,source_term_id:invalid}]}))
        .rejects.toThrow('teaching period from the selected source year and calendar');
    }
    const prepared = await service.prepareYear(req,input);
    expect(prepared).toMatchObject({calendar_id:calendar,academic_year:targetYear,source_term_ids:[after,null]});
    await expect(service.prepareYear({...req,requestId:randomUUID()},input)).resolves.toEqual(prepared);
    await expect(service.prepareYear(req,{...input,terms:[second,{...first,source_term_id:before!}]})).rejects.toThrow('different action');
    const screen = await service.screen(req.authUser,prepared.term_id);
    expect(screen.year_preparation).toMatchObject({calendars:expect.arrayContaining([{id:calendar,name:'Year preparation faculty'}]),
      class_years:expect.arrayContaining([{calendar_id:calendar,academic_year:sourceYear}])});
    expect(screen.classes).toEqual([expect.objectContaining({grade:'Faculty',section:'A',room_number:'R1'})]);
    expect(screen.versions).toEqual([expect.objectContaining({state:'draft',periods:[expect.objectContaining({title:'Later pattern'})]})]);
    expect((await service.screen(req.authUser,prepared.term_ids[1])).versions).toEqual([]);
    expect((await pool.query('SELECT id FROM enrollments WHERE term_id=ANY($1::uuid[])',[prepared.term_ids])).rowCount).toBe(0);
    await expect(service.prepareYear(req,{...cmd(),calendar_id:calendar,academic_year:String(baseYear+3),terms:[second]}))
      .rejects.toThrow('overlap an existing academic year');
    await expect(service.prepareYear(req,{...cmd(),calendar_id:otherCalendar,academic_year:targetYear,terms:[second]}))
      .resolves.toMatchObject({calendar_id:otherCalendar,source_term_ids:[null]});
    expect((await pool.query('SELECT title FROM timetable_slots WHERE class_section_id=$1 ORDER BY title',[source.id])).rows)
      .toEqual([{title:'Earlier pattern'},{title:'Later pattern'}]);
  });
  it('checks branch term dates on draft and again at publish while retaining prior schedules', async () => {
    const campus = await db.insertInto('institution_campuses').values({
      school_id: school, name: 'North delivery campus', code: 'TERM-NORTH', campus_type: 'branch',
    }).returning('id').executeTakeFirstOrThrow();
    const later = await db.insertInto('institution_campuses').values({
      school_id: school, name: 'Later branch', code: 'TERM-LATER', campus_type: 'branch',
    }).returning('id').executeTakeFirstOrThrow();
    const firstDay = add(to, 7), lastDay = add(firstDay, 6);
    const previouslyPublished = await effectiveSchedule(db, school, from);
    await db.insertInto('class_campus_placements').values([
      { school_id: school, class_section_id: classId, campus_id: campus.id, effective_from: firstDay, effective_until: add(firstDay, 2) },
      { school_id: school, class_section_id: classId, campus_id: later.id, effective_from: add(firstDay, 3) },
    ]).execute();
    const initial = { request_id: randomUUID(), expected_revision: 0, expected_term_revision: 1,
      override: { starts_on: add(firstDay, 1), ends_on: add(firstDay, 2) } };
    await writeCampusTermWindow(db, req, school, term, campus.id, initial);
    const plan = { term_id: term, class_section_id: classId, starts_on: firstDay, ends_on: lastDay };
    await expect(service.start(req, { ...cmd(), ...plan })).rejects.toThrow('North delivery campus');
    const start = { ...plan, starts_on: add(firstDay, 1) };
    const draft = await service.start(req, { ...cmd(), ...start });
    await service.save(req, draft.id, { ...cmd(), expected_revision: draft.revision,
      starts_on: start.starts_on, ends_on: start.ends_on, periods: rows('Branch dates trial') });
    const tighten = { ...initial, request_id: randomUUID(), expected_revision: 1,
      override: { starts_on: add(firstDay, 2), ends_on: add(firstDay, 2) } };
    await writeCampusTermWindow(db, req, school, term, campus.id, tighten);
    await expect(service.publish(req, draft.id, { ...cmd(), expected_revision: 2 })).rejects.toThrow('North delivery campus');
    expect((await pool.query("SELECT state,revision FROM schedule_versions WHERE id=$1", [draft.id])).rows[0])
      .toEqual({ state: 'draft', revision: 2 });
    expect(await effectiveSchedule(db, school, from)).toEqual(previouslyPublished);
    await writeCampusTermWindow(db, req, school, term, campus.id, { ...tighten, request_id: randomUUID(), expected_revision: 2, override: null });
    await expect(service.publish(req, draft.id, { ...cmd(), expected_revision: 2 })).resolves.toMatchObject({ id: draft.id, revision: 3 });
  });
  it('projects assessment dates without marks and enforces family scope',async()=>{
    const assessments=new AssessmentsService(db,new SchoolEventService(db));
    const cycle=(await pool.query("INSERT INTO assessment_cycles(school_id,term_id,name,code,starts_on,ends_on,created_by,updated_by) VALUES($1,$2,'Calendar test',$3,$4,$5,$6,$6) RETURNING id",[school,term,randomUUID().slice(0,12),from,to,req.authUser.id])).rows[0].id;
    const subject=(await pool.query("INSERT INTO subjects(school_id,code,name,short_name) VALUES($1,$2,'Calendar test subject','Calendar') RETURNING id",[school,'CAL-'+randomUUID().slice(0,8)])).rows[0].id;
    await pool.query("INSERT INTO assessments(school_id,cycle_id,class_section_id,subject_id,title,assessment_kind,maximum_marks,scheduled_at,status,created_by,updated_by) VALUES($1,$2,$3,$4,'Calendar test','exam',100,$5,'scheduled',$6,$6)",[school,cycle,classId,subject,from+'T12:00:00Z',req.authUser.id]);
    const seed={d:from};
    const result=await assessments.calendar(req.authUser,school,seed.d,seed.d);
    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items[0]).not.toHaveProperty('marks');expect(result.items[0]).not.toHaveProperty('maximum_marks');
    await expect(assessments.calendar(req.authUser,school,seed.d,seed.d,randomUUID())).rejects.toThrow('cannot view');
    await expect(assessments.calendar(req.authUser,randomUUID(),seed.d,seed.d)).rejects.toThrow();
  });
});
