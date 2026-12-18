import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasScopedSchoolPermission } from '../src/roles/authorization.js';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { createAcademicOfferingFixture, prepareOfferingExam } from './academic-offering-cycle.test-support.js';
import { IsolatedAppHttp, type IsolatedHttpSession } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled=process.env.TEST_DATABASE_ISOLATED==='true';
const compiledRoot=process.env.ACADEMIC_OFFERING_HTTP_COMPILED_ROOT??process.env.VISIT_ONBOARDING_HTTP_COMPILED_ROOT;
const source=enabled?requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL):'postgresql://invalid.invalid/academic_offering_http_unused_test';
const db=new Kysely<Database>({dialect:new PostgresDialect({pool:new Pool({connectionString:source,max:4,application_name:'academic-offering-http-test'})})});
const app=new IsolatedAppHttp();
type State={id:string;revision:number;status:string};
// Assertion-only wire subsets; no frontend runtime or alternate domain writer.
type AssessmentWorkspace={can_plan_class_test?:boolean;assessments:Array<{id:string;class_section_id:string|null;context_kind?:string;offering_id?:string|null}>;references?:{offerings?:unknown}};
type AssessmentDetail={results:Array<{id:string;student_id:string|null;learner_id?:string;person_id?:string;revision:number}>};
type CourseExamCandidate={id:string;student_id:null;person_id:string;offering_id:string;offering_enrollment_id:string;offering_enrollment_revision:number;attendance_revision:number};
type CourseExamSitting=State&{state:string;space_id:string};
type CourseExamDetail={assessment:State;sitting:CourseExamSitting;candidates:CourseExamCandidate[];viewer_assignment:{id:string;revision:number};schedule_state:string};
type AdminReports={mode:'admin';schemes:Array<{class_section_id:string|null;context_kind?:string}>;batches:Array<{id:string}>;references:{offerings?:Array<{id:string;academic_context:{programme_key:string|null}|null}>;assessments:Array<{class_section_id:string|null}>}};
type AcademicReportWorkspace=AdminReports|{mode:'staff';schemes:AdminReports['schemes'];batches:AdminReports['batches']};
type GradingSchemeDetail={subjects:Array<{offering_id?:string|null}>};
type ReportBatchDetail={batch:{revision:number};students:Array<{student_id:string|null;learner_id:string;person_id:string;admission_number:string|null;comment_revision:number}>};
type OwnAssessmentResults={learner:{learner_id:string;person_id:string;student_id:string|null};results:Array<{id:string}>};
type OwnReportCards={learner:{student_id:string|null};reports:Array<{subjects:Array<{course_code?:string|null}>;gpa?:string|null;credit_total?:string|null;class_teacher_comment:string}>};
type LearningOfferingDetail={current_instructor:{id:string;revision:number}|null};
type CalendarDates={items:Array<{id:string;context_kind?:string;offering_id?:string;subject_id?:string;title:string;date:string;scheduled_at:string;venue:string;subject_name:string;class_name:string;duration_minutes:number|null}>};
type WorkspaceManifest={context:{actor_user_id?:string;institution_id:string};areas:Array<{key:string;surfaces:Array<{key:string;href:string;scopes:Array<{kind:string;id:string}>}>}>};
type CourseInput={context_kind:'learning_offering';offering_id:string;class_section_id:null;subject_id:string;cycle_id:string;title:string;assessment_kind:'assignment';maximum_marks:number;scheduled_at:string;evidence_requirement:'none';examiner_user_id:string;moderator_user_id:string;grading_policy_id:string;idempotency_key:string};

/** Pre-extension clients require a non-null class in workspace rows/references.
 * Keep the actual legacy DTO shape; there is no substitute class/person bridge. */
function legacyAssessmentShape(value:AssessmentWorkspace):boolean {
  return value.assessments.every(row=>typeof row.class_section_id==='string'&&row.context_kind!=='learning_offering')
    &&!Object.hasOwn(value.references??{},'offerings');
}
function legacyReportShape(value:AcademicReportWorkspace):boolean {
  return value.schemes.every(row=>typeof row.class_section_id==='string'&&row.context_kind!=='learning_offering')
    &&(value.mode!=='admin'||!Object.hasOwn(value.references,'offerings')&&value.references.assessments.every(row=>typeof row.class_section_id==='string'));
}

describe.runIf(enabled)('canonical offering academic cycle through the isolated compiled authenticated app',()=>{
  beforeAll(async()=>{
    if(!compiledRoot)throw new Error('Set explicit ACADEMIC_OFFERING_HTTP_COMPILED_ROOT or VISIT_ONBOARDING_HTTP_COMPILED_ROOT; ordinary dist/API is forbidden.');
    await app.start(source,{compiledRoot,publicUrl:'https://academic-http.example.test'});
  },30000);
  afterAll(async()=>{await app.stop();await db.destroy();},10000);
  it('creates a department-linked programme and binds a course while preserving its reporting key', async () => {
    const password = `Synthetic-programme-${randomUUID()}!`;
    const f = await createAcademicOfferingFixture(db as DatabaseService, { passwordHash: await hashPassword(password) });
    const foreign = await createAcademicOfferingFixture(db as DatabaseService);
    const owner = app.session(), learner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    const chart = `/api/v1/schools/${f.schoolId}/organization`;
    const department = { id: randomUUID(), parent_id: null, kind: 'department', name: 'Computing',
      description: '', tone: 'blue', head_staff_id: null, member_ids: [] };
    const graph = (revision: number, nodes: unknown[]) => ({ expected_revision: revision, request_id: randomUUID(), nodes });
    await owner.json(chart, 'PUT', graph(0, [department]));
    const root = '/api/v1/learning/offerings/', id = randomUUID(), path = root + 'programmes/' + id + '/';
    const calendar = await db.insertInto('academic_calendars').values({school_id:f.schoolId,name:'Faculty calendar'}).returning('id').executeTakeFirstOrThrow();
    const foreignCalendar = await db.insertInto('academic_calendars').values({school_id:foreign.schoolId,name:'Foreign calendar'}).returning('id').executeTakeFirstOrThrow();
    const input = { request_id: randomUUID(), expected_revision: 0, code: 'MTECH-DATA-ENGINEERING',
      name: 'Data Engineering', award: 'MTech', department_id: department.id, terminology: { subject: 'Module', academic_period: 'Block' }, format_locale: 'en-US',
      default_calendar_id:calendar.id };
    expect((await learner.request(root + 'programmes/')).status).toBe(403);
    expect((await learner.request(path, 'PUT', input)).status).toBe(403);
    expect((await owner.request(path, 'PUT', { ...input, department_id: randomUUID() })).status).toBe(400);
    expect((await owner.request(path, 'PUT', { ...input, terminology: { unsafe: 'Other' } })).status).toBe(400);
    expect((await owner.request(path, 'PUT', { ...input, format_locale: 'bad_locale' })).status).toBe(400);
    expect((await owner.request(path, 'PUT', { ...input, default_calendar_id: foreignCalendar.id })).status).toBe(400);
    const saved = await owner.json(path, 'PUT', input);
    expect(saved).toMatchObject({ id, revision: 1, school_id: f.schoolId, department_id: department.id, format_locale: 'en-US', default_calendar_id:calendar.id });
    expect(await owner.json(path, 'PUT', input)).toEqual(saved);
    expect((await owner.request(path, 'PUT', { ...input, name: 'Conflicting name' })).status).toBe(409);
    expect((await owner.request(chart, 'PUT', graph(1, []))).status).toBe(409);
    await owner.json(chart, 'PUT', graph(1, [{ ...department, name: 'School of Computing' }]));
    expect(await owner.json(root + 'programmes/')).toMatchObject({ programmes: [
      expect.objectContaining({ id, department_name: 'School of Computing' }),
    ] });
    await db.insertInto('learning_offerings').values(Array.from({length:12},(_,index)=>({
      id:randomUUID(),school_id:f.schoolId,created_at:new Date(),updated_at:new Date(),name:`AAA Basic Group ${String(index).padStart(2,'0')}`,state:'active' as const,revision:1,created_by:f.owner.id,
    }))).execute();
    const catalogue = (search:string) => root + '?' + new URLSearchParams({kind:'course',search}).toString();
    expect(await owner.json(root)).toMatchObject({items:expect.arrayContaining([expect.objectContaining({name:'AAA Basic Group 00'})]),has_more:true});
    const courses = await owner.json<{items:Array<{id:string;academic_context:unknown}>;has_more:boolean}>(catalogue(''));
    expect(courses.items.map(item=>item.id)).toContain(f.source.id);
    expect(courses.items.every(item=>item.academic_context!==null)).toBe(true);
    expect(courses.has_more).toBe(false);
    expect(await owner.json(catalogue('AAA Basic Group'))).toMatchObject({items:[],has_more:false});
    expect((await owner.request(root+'?kind=unrecognized')).status).toBe(400);
    const original = f.courses.find(row => row.id === f.source.id)!;
    const originalPeriod = await db.selectFrom('academic_terms').select(['name','academic_year','starts_on','ends_on','attendance_threshold'])
      .where('school_id','=',f.schoolId).where('id','=',original.term_id).executeTakeFirstOrThrow();
    const parallel = await db.insertInto('academic_terms').values({ ...originalPeriod, school_id:f.schoolId, calendar_id:calendar.id, is_active:true }).returning('id').executeTakeFirstOrThrow();
    const intake = await db.insertInto('academic_terms').values({ ...originalPeriod, school_id:f.schoolId, calendar_id:calendar.id, period_kind:'intake', is_active:true }).returning('id').executeTakeFirstOrThrow();
    const campusCalendar = await db.insertInto('academic_calendars').values({school_id:f.schoolId,name:'Campus intake calendar'}).returning('id').executeTakeFirstOrThrow();
    const campusWindow = await db.insertInto('academic_terms').values({...originalPeriod,school_id:f.schoolId,
      calendar_id:campusCalendar.id,period_kind:'intake',is_active:true}).returning(['id','revision']).executeTakeFirstOrThrow();
    const otherWindow = await db.insertInto('academic_terms').values({...originalPeriod,school_id:foreign.schoolId,
      calendar_id:foreignCalendar.id,period_kind:'intake',is_active:true}).returning('id').executeTakeFirstOrThrow();
    const campus = await owner.json<{id:string}>(`/api/v1/schools/${f.schoolId}/institution-setup/campuses/`,'POST',{
      name:'Faculty site',code:'FACULTY',campus_type:'branch',timezone:'Asia/Kolkata',default_calendar_id:campusCalendar.id,
    });
    expect(await owner.json(root+'programmes/?include_intake=1')).toMatchObject({
      programmes:[expect.objectContaining({id,default_calendar_id:calendar.id})],
      intake_references:{campuses:expect.arrayContaining([{id:campus.id,name:'Faculty site',default_calendar_id:campusCalendar.id}]),
        periods:expect.arrayContaining([expect.objectContaining({id:intake.id,calendar_id:calendar.id}),
          expect.objectContaining({id:campusWindow.id,calendar_id:campusCalendar.id})])},
    });
    expect((await learner.request(root+'programmes/?include_intake=1')).status).toBe(403);
    const groups = `/api/v1/schools/${f.schoolId}/people/participation-groups`;
    const linked = {programme_id:id,intake_label:'Faculty intake',starting_stage:null,campus_id:campus.id,
      intake_period_id:campusWindow.id,intake_period_revision:campusWindow.revision};
    const createIntake = {name:'Faculty intake',idempotency_key:randomUUID(),programme_intake:linked};
    for (const patch of [{intake_period_id:parallel.id},{intake_period_id:otherWindow.id},{campus_id:randomUUID()}]) {
      expect((await owner.request(groups,'POST',{...createIntake,programme_intake:{...linked,...patch}})).status).toBe(400);
    }
    expect((await owner.request(groups,'POST',{...createIntake,programme_intake:{...linked,intake_period_revision:campusWindow.revision+1}})).status).toBe(409);
    const linkedGroup = await owner.json<{id:string}>(groups,'POST',createIntake);
    expect(linkedGroup).toMatchObject({programme_intake:{...linked,intake_window:{id:campusWindow.id,calendar_id:campusCalendar.id}}});
    expect(await owner.json(groups,'POST',createIntake)).toEqual(linkedGroup);
    expect(await owner.json(groups+'/'+linkedGroup.id)).toMatchObject({member_count:0,
      programme_intake:{...linked,intake_window:{id:campusWindow.id,calendar_id:campusCalendar.id}}});
    const exactReferences = await owner.json<{academic_references:{terms:Array<{id:string}>}}>(catalogue(''));
    expect(exactReferences).toMatchObject({academic_references:{named_calendars:expect.arrayContaining([{id:calendar.id,name:'Faculty calendar'}]),
      programmes:[expect.objectContaining({id,default_calendar_id:calendar.id})]}});
    expect(exactReferences.academic_references.terms).toEqual(expect.arrayContaining([
      expect.objectContaining({ id:original.term_id, name:originalPeriod.name, calendar_id:null }),
      expect.objectContaining({ id:parallel.id, name:originalPeriod.name, calendar_id:calendar.id, calendar_name:'Faculty calendar' }),
    ]));
    expect(exactReferences.academic_references.terms.some(item=>item.id===intake.id)).toBe(false);
    const course = root + f.source.id + '/academic-context/';
    const legacyInput = { term_id: original.term_id, subject_id: original.subject_id, course_code: original.course_code,
      credits: Number(original.credits), programme_key: input.code };
    const academic_context = { ...legacyInput, programme_id: id,
      contact_hours: { lecture: 2.25, tutorial: 0, practical: 3.5 } };
    const reviewed = { expected_revision: 1, command_id: randomUUID(), academic_context };
    expect((await owner.request(course, 'POST', { ...reviewed, command_id: randomUUID(),
      academic_context: { ...academic_context, term_id: intake.id } })).status).toBe(400);
    expect((await owner.request(course, 'POST', { ...reviewed, academic_context: { ...academic_context, programme_id: foreign.source.id } })).status).toBe(400);
    expect((await owner.request(course, 'POST', { ...reviewed, command_id: randomUUID(),
      academic_context: { ...academic_context, programme_key: 'DIFFERENT-KEY' } })).status).toBe(400);
    for (const hours of [{ lecture: 2 }, { lecture: -1, tutorial: 0, practical: 0 },
      { lecture: 1.001, tutorial: 0, practical: 0 }, { lecture: 168, tutorial: 0.01, practical: 0 }]) {
      expect((await owner.request(course, 'POST', { ...reviewed, command_id: randomUUID(),
        academic_context: { ...academic_context, contact_hours: hours } })).status).toBe(400);
    }
    const accepted = { ...reviewed, command_id: randomUUID() };
    expect(await owner.json(course, 'POST', accepted)).toMatchObject({ revision: 2, academic_context: { ...academic_context, department_name: 'School of Computing' } });
    expect(await owner.json(course, 'POST', accepted)).toMatchObject({ revision: 2, replayed: true });
    expect((await owner.request(course, 'POST', { ...accepted,
      academic_context: { ...academic_context, contact_hours: { lecture: 1, tutorial: 0, practical: 0 } } })).status).toBe(409);
    for (const search of [original.course_code.toLowerCase(),'Data Engineering','School of Computing']) {
      expect(await owner.json(catalogue(search))).toMatchObject({items:expect.arrayContaining([expect.objectContaining({id:f.source.id})])});
      expect(await learner.json(catalogue(search))).toMatchObject({items:[expect.objectContaining({id:f.source.id})]});
    }
    const inaccessible = f.courses.find(row=>row.id===f.destination.id)!;
    expect(await learner.json(catalogue(inaccessible.course_code))).toMatchObject({items:[],has_more:false});
    expect(await owner.json(course, 'POST', { command_id: randomUUID(), expected_revision: 2, academic_context: legacyInput }))
      .toMatchObject({ revision: 3, academic_context });
    expect((await owner.request(path, 'PUT', { ...input, request_id: randomUUID(), expected_revision: 1, code: 'REKEY' })).status).toBe(400);
    const { terminology, format_locale, default_calendar_id, ...legacyProgramme } = input;
    expect(await owner.json(path, 'PUT', { ...legacyProgramme, request_id: randomUUID(), expected_revision: 1, name: 'Data Engineering and Systems' }))
      .toMatchObject({ revision: 2, code: input.code, terminology, format_locale, default_calendar_id });
    expect(await learner.json(root + f.source.id + '/')).toMatchObject({
      academic_presentation: { locale: 'en-US', locale_source: 'programme', terminology, vocabulary_conflicts: [], format_conflict: false },
      academic_context: { programme_id: id, programme_key: input.code, programme_name: 'Data Engineering and Systems', department_name: 'School of Computing', contact_hours: academic_context.contact_hours, programme_terminology: terminology,
        term_id:original.term_id,calendar_id:null },
    });
    expect(await owner.json(root + f.destination.id + '/')).toMatchObject({ academic_context: { programme_id: null, programme_key: input.code, contact_hours: null } });
    const otherProgrammeId = randomUUID();
    const otherProgramme = { ...legacyProgramme, request_id: randomUUID(), expected_revision: 0,
      code: 'MTECH-ROBOTICS', name: 'Robotics' };
    await owner.json(root + 'programmes/' + otherProgrammeId + '/', 'PUT', otherProgramme);
    const otherCourse = f.courses.find(row => row.id === f.parallel.id)!;
    const boundOther = await owner.json<{ revision: number }>(root + otherCourse.id + '/academic-context/', 'POST', {
      command_id: randomUUID(), expected_revision: 1,
      academic_context: { term_id: original.term_id, subject_id: otherCourse.subject_id,
        course_code: otherCourse.course_code, credits: Number(otherCourse.credits),
        programme_id: otherProgrammeId, programme_key: otherProgramme.code },
    });
    const electives = '/api/v1/learning/elective-changes';
    const options = await owner.json<{ destinations: Array<{ id: string }> }>(
      electives + '/options?' + new URLSearchParams({ source_offering_id: f.source.id, person_id: f.learner.id }).toString());
    expect(options.destinations.map(destination => destination.id)).toEqual([f.destination.id]);
    const selection = { ...f.selection, source_offering: { id: f.source.id, expected_revision: 3 } };
    const rejected = await owner.request(electives + '/preview', 'POST', {
      selection: { ...selection, destination_offering: { id: otherCourse.id, expected_revision: boundOther.revision } },
    });
    expect(rejected.status).toBe(409);
    expect(await rejected.text()).toContain('compatible programme');
    expect(await owner.json(electives + '/preview', 'POST', { selection })).toMatchObject({ selection });
    const planner = '/api/v1/schools/' + f.schoolId + '/activities/catalogue';
    expect(await owner.json(planner)).toMatchObject({ offerings: expect.arrayContaining([
      expect.objectContaining({ id: f.source.id, academic_context: expect.objectContaining({ contact_hours: academic_context.contact_hours }) }),
    ]) });
    expect(await owner.json(course, 'POST', { command_id: randomUUID(), expected_revision: 3,
      academic_context: { ...academic_context, contact_hours: null } }))
      .toMatchObject({ revision: 4, academic_context: { credits: academic_context.credits, contact_hours: null } });
    expect((await owner.request(path, 'PUT', { ...input, request_id: randomUUID(), expected_revision: 1, terminology: {} })).status).toBe(412);
    const reset = { ...legacyProgramme, name: 'Data Engineering and Systems', request_id: randomUUID(), expected_revision: 2, terminology: {}, format_locale: null, default_calendar_id:null };
    const resetReceipt = await owner.json(path, 'PUT', reset);
    expect(resetReceipt).toMatchObject({ revision: 3, terminology: {}, format_locale: null, default_calendar_id:null });
    expect(await owner.json(path, 'PUT', reset)).toEqual(resetReceipt);
    expect(await owner.json(groups+'/'+linkedGroup.id)).toMatchObject({programme_intake:{...linked,intake_window:{calendar_id:campusCalendar.id}}});
    expect(await learner.json(root + f.source.id + '/')).toMatchObject({ revision: 4, academic_context: { programme_id: id, programme_terminology: {} },
      academic_presentation: { locale: null, locale_source: 'app_default' } });
    const effective_on = new Date(Date.now()+20*86_400_000).toISOString().slice(0,10);
    const scheduled = {...legacyProgramme, request_id:randomUUID(), expected_revision:3,
      calendar_default_change:{effective_on,calendar_id:calendar.id}};
    expect((await owner.request(path,'PUT',{...scheduled,calendar_default_change:{...scheduled.calendar_default_change,effective_on:'2020-01-01'}})).status).toBe(400);
    const acceptedChange = await owner.json(path,'PUT',scheduled);
    expect(acceptedChange).toMatchObject({revision:4,default_calendar_id:null,calendar_default_change:scheduled.calendar_default_change});
    expect(await owner.json(catalogue(''))).toMatchObject({academic_references:{programmes:[
      expect.objectContaining({id,default_calendar_id:null}),
      expect.objectContaining({id:otherProgrammeId,default_calendar_id:null}),
    ]}});
    expect(await owner.json(path,'PUT',{...legacyProgramme,request_id:randomUUID(),expected_revision:4,name:'Programme with pending change'}))
      .toMatchObject({revision:5,calendar_default_change:scheduled.calendar_default_change});
    expect(await owner.json(path,'PUT',{...legacyProgramme,request_id:randomUUID(),expected_revision:5,calendar_default_change:null}))
      .toMatchObject({revision:6,calendar_default_change:null});
    expect(await owner.json(path,'PUT',scheduled)).toEqual(acceptedChange);
    expect(await learner.json(root+f.source.id+'/')).toMatchObject({academic_context:{term_id:original.term_id,calendar_id:null}});
  }, 60_000);

  it('resolves campus format and programme wording on a scheduled course without changing its clock or authorization', async () => {
    const password = `Scoped-presentation-${randomUUID()}!`;
    const f = await createAcademicOfferingFixture(db as DatabaseService, { passwordHash: await hashPassword(password) });
    const owner = app.session(), learner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    const school = `/api/v1/schools/${f.schoolId}`;
    const learning = '/api/v1/learning/offerings/';
    const programmeId = randomUUID();
    await owner.json(learning + 'programmes/' + programmeId + '/', 'PUT', {
      request_id: randomUUID(), expected_revision: 0, code: 'DES', name: 'Computing', award: '', department_id: null,
      terminology: { subject: 'Module' }, format_locale: 'en-US',
    });
    const course = f.courses.find(row => row.id === f.source.id)!;
    await owner.json(learning + course.id + '/academic-context/', 'POST', {
      command_id: randomUUID(), expected_revision: 1, academic_context: {
        term_id: course.term_id, subject_id: course.subject_id, course_code: course.course_code, credits: Number(course.credits),
        programme_id: programmeId, programme_key: 'DES',
      },
    });
    const campus = await owner.json<{ id: string; revision: number }>(school + '/institution-setup/campuses/', 'POST', {
      name: 'Perth Campus', code: 'PERTH-PRESENTATION', campus_type: 'branch', timezone: 'Australia/Perth',
      format_locale: 'en-AU', terminology: { subject: 'Subject', academic_period: 'Trimester' },
    });
    const room = await owner.json<{ id: string }>(school + '/institution-setup/spaces/', 'POST', {
      campus_id: campus.id, name: 'Practice room', code: 'PR-1', kind: 'classroom',
    });
    const plans = school + '/activities/plans', day = f.date(3);
    expect(await owner.json(school + '/activities/catalogue')).toMatchObject({
      spaces: expect.arrayContaining([expect.objectContaining({ id: room.id, format_locale: 'en-AU' })]),
      offerings: expect.arrayContaining([expect.objectContaining({ id: course.id, academic_context: expect.objectContaining({ programme_format_locale: 'en-US' }) })]),
    });
    const plan = { title: 'Course practice', purpose: 'teaching', timezone: 'Australia/Perth', starts_on: day, ends_on: day,
      recurrence: 'once', starts_at: '14:00', ends_at: '15:00', offering_id: course.id, lead_person_id: f.instructor.id };
    const physicalInput = { ...plan, idempotency_key: randomUUID(), space_id: room.id, location_kind: 'on_campus' };
    const physical = await owner.json<State>(plans, 'POST', physicalInput);
    const online = await owner.json<State>(plans, 'POST', { ...plan, idempotency_key: randomUUID(), space_id: null,
      timezone: 'Asia/Kathmandu', location_kind: 'online', location_label: 'Online practice' });
    expect(await owner.json(plans + '/' + physical.id)).toMatchObject({ timezone: 'Australia/Perth', starts_on: day, space_label: expect.stringContaining('Practice room'),
      academic_presentation: { locale: 'en-AU', locale_source: 'campus', format_conflict: true,
        terminology: { subject: 'Module', academic_period: 'Trimester' }, vocabulary_conflicts: ['subject'] } });
    expect(await owner.json(plans + '?from=' + day + '&until=' + day)).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ id: physical.id, academic_presentation: expect.objectContaining({ locale: 'en-AU' }) }),
        expect.objectContaining({ id: online.id, academic_presentation: expect.objectContaining({ locale: 'en-US' }) }),
      ]),
    });
    expect(await owner.json(plans + '/' + online.id)).toMatchObject({ timezone: 'Asia/Kathmandu', starts_on: day,
      academic_presentation: { locale: 'en-US', locale_source: 'programme', format_conflict: false,
        terminology: { subject: 'Module' }, vocabulary_conflicts: [] } });
    expect((await learner.request(plans + '/' + physical.id)).status).toBe(403);
    expect(await learner.json(learning + course.id + '/')).toMatchObject({
      academic_presentation: { locale: 'en-US', locale_source: 'programme', terminology: { subject: 'Module' } } });
    await owner.json(school + '/institution-setup/campuses/' + campus.id + '/', 'PATCH', {
      expected_revision: campus.revision, name: 'Perth Campus', code: 'PERTH-PRESENTATION', campus_type: 'branch', timezone: 'Australia/Perth',
      format_locale: null,
    });
    expect(await owner.json(plans + '/' + physical.id)).toMatchObject({ timezone: 'Australia/Perth', starts_on: day,
      academic_presentation: { locale: 'en-US', locale_source: 'programme', format_conflict: false } });
    expect(await owner.json(plans, 'POST', physicalInput)).toEqual(physical);
  }, 60_000);

  it('uses the exact course room campus for term admission and rechecks the rule at publication', async () => {
    const password = `Course-window-${randomUUID()}!`;
    const f = await createAcademicOfferingFixture(db as DatabaseService, { passwordHash: await hashPassword(password) });
    const owner = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}`;
    const branch = async (name: string, code: string, timezone: string) => {
      const campus = await owner.json<{ id: string; revision: number }>(`${root}/institution-setup/campuses/`, 'POST', { name, code, campus_type: 'branch', timezone });
      const room = await owner.json<{ id: string }>(`${root}/institution-setup/spaces/`, 'POST', {
        campus_id: campus.id, name: 'Lab 101', code: 'LAB-101', kind: 'laboratory',
      });
      return { campus, room };
    };
    const north = await branch('North Campus', 'NORTH', 'Asia/Kathmandu'), south = await branch('South Campus', 'SOUTH', 'Europe/London');
    const path = `${root}/activities/plans`;
    expect(await owner.json(`${root}/activities/catalogue`)).toMatchObject({ spaces: expect.arrayContaining([
      { id: north.room.id, label: 'North Campus › Lab 101 (LAB-101)', timezone: 'Asia/Kathmandu' },
      { id: south.room.id, label: 'South Campus › Lab 101 (LAB-101)', timezone: 'Europe/London' },
    ]) });
    const day = f.date(2);
    const body = { idempotency_key: randomUUID(), title: 'Distributed systems practical', purpose: 'teaching',
      timezone: 'Asia/Kathmandu', starts_on: day, ends_on: day, recurrence: 'once', starts_at: '14:00', ends_at: '15:00',
      offering_id: f.source.id, lead_person_id: f.instructor.id, space_id: north.room.id, location_kind: 'on_campus' };
    const wrongClock = await owner.request(path, 'POST', { ...body, timezone: 'UTC', idempotency_key: randomUUID() });
    expect(wrongClock.status).toBe(400);
    expect(await wrongClock.text()).toContain('Asia/Kathmandu');
    const draft = await owner.json<State>(path, 'POST', body);
    const term = f.courses.find(course => course.id === f.source.id)!;
    const rule = `${root}/campus-term-windows/${term.term_id}/${north.campus.id}`;
    const before = await owner.json<{ term_revision: number }>(rule);
    const setWindow = (expected_revision: number, override: { starts_on: string; ends_on: string } | null) =>
      owner.json(rule, 'PUT', { request_id: randomUUID(), expected_revision, expected_term_revision: before.term_revision, override });
    await setWindow(0, { starts_on: f.date(4), ends_on: f.date(12) });
    const publishPath = `${path}/${draft.id}/publish`;
    const denied = await owner.request(publishPath, 'POST', { idempotency_key: randomUUID(), expected_revision: draft.revision });
    expect(denied.status).toBe(400);
    expect(await denied.text()).toContain('Course dates at North Campus');
    expect(await owner.json(`${path}/${draft.id}`)).toMatchObject({ state: 'draft', revision: draft.revision });
    expect(await owner.json(path, 'POST', body)).toEqual(draft);
    const blocked = await owner.request(path, 'POST', { ...body, idempotency_key: randomUUID() });
    expect(blocked.status).toBe(400);
    expect(await blocked.text()).toContain(f.date(4));
    expect(await owner.json(path, 'POST', { ...body, idempotency_key: randomUUID(), space_id: south.room.id, timezone: 'Europe/London' })).toMatchObject({ state: 'draft' });
    expect(await owner.json(path, 'POST', { ...body, idempotency_key: randomUUID(), space_id: null,
      location_kind: 'online', location_label: 'Online practical', timezone: 'Australia/Perth' })).toMatchObject({ state: 'draft', timezone: 'Australia/Perth' });
    await setWindow(1, null);
    const updateNorthClock = (expected_revision: number, timezone: string) =>
      owner.json<{ revision: number }>(`${root}/institution-setup/campuses/${north.campus.id}/`, 'PATCH', {
        expected_revision, name: 'North Campus', code: 'NORTH', campus_type: 'branch', timezone,
      });
    const changedNorth = await updateNorthClock(north.campus.revision, 'Asia/Kolkata');
    const staleClock = await owner.request(publishPath, 'POST', { idempotency_key: randomUUID(), expected_revision: draft.revision });
    expect(staleClock.status).toBe(400);
    expect(await staleClock.text()).toContain('Asia/Kolkata');
    expect(await owner.json(`${path}/${draft.id}`)).toMatchObject({ state: 'draft', revision: draft.revision, timezone: 'Asia/Kathmandu' });
    const restoredNorth = await updateNorthClock(changedNorth.revision, 'Asia/Kathmandu');
    expect(await owner.json(publishPath, 'POST', { idempotency_key: randomUUID(), expected_revision: draft.revision }))
      .toMatchObject({ state: 'published', timezone: 'Asia/Kathmandu' });
    await updateNorthClock(restoredNorth.revision, 'Asia/Kolkata');
    const occurrences = await owner.json<{ items: unknown[] }>(`${root}/activities/occurrences?from=${day}&until=${day}`);
    expect(occurrences.items).toContainEqual(expect.objectContaining({ plan_version_id: draft.id, local_date: day,
      starts_at: `${day}T08:15:00.000Z`, timezone: 'Asia/Kathmandu' }));
    const previousDate = f.date(1);
    const crossDate = await owner.json<State>(path, 'POST', { ...body, idempotency_key: randomUUID(),
      title: 'Online session across midnight', space_id: null, location_kind: 'online', location_label: 'Remote room',
      starts_on: previousDate, ends_on: previousDate, starts_at: '22:15', ends_at: '23:15', timezone: 'Pacific/Honolulu',
    });
    const crossDateConflict = await owner.request(`${path}/${crossDate.id}/publish`, 'POST', {
      expected_revision: crossDate.revision, idempotency_key: randomUUID(),
    });
    expect(crossDateConflict.status).toBe(409);
    expect(await crossDateConflict.text()).toContain(body.title);
    expect(await owner.json(`${path}/${crossDate.id}`)).toMatchObject({ state: 'draft', revision: crossDate.revision });

    const workshopDate = f.date(3);
    const joiningLink = 'https://meet.example.test/portfolio-workshop';
    const workshop = {
      idempotency_key: randomUUID(), title: 'Portfolio workshop', purpose: 'other',
      starts_on: workshopDate, ends_on: workshopDate, recurrence: 'once',
      starts_at: '10:00', ends_at: '11:00', timezone: 'Asia/Kolkata', person_ids: [f.learner.id],
      space_id: north.room.id, location_kind: 'on_campus', location_url: joiningLink,
    };
    const hybrid = await owner.json<State>(path, 'POST', workshop);
    const publishWorkshop = (plan: State) => owner.json(path + '/' + plan.id + '/publish', 'POST', {
      idempotency_key: randomUUID(), expected_revision: plan.revision,
    });
    expect(await publishWorkshop(hybrid)).toMatchObject({ state: 'published', timezone: 'Asia/Kolkata',
      space_id: north.room.id, location_url: joiningLink, offering_id: null, term_id: null });
    expect(await owner.json(path, 'POST', workshop)).toEqual(hybrid);
    const remote = await owner.json<State>(path, 'POST', { ...workshop, idempotency_key: randomUUID(), title: 'Online portfolio workshop',
      space_id: null, location_kind: 'online', timezone: 'Australia/Perth', starts_at: '15:00', ends_at: '16:00' });
    expect(await publishWorkshop(remote)).toMatchObject({ state: 'published', timezone: 'Australia/Perth', space_id: null });
    const learner = app.session(), unrelated = app.session();
    await learner.login(f.learner.actor.username, password, f.schoolId);
    await unrelated.login(f.secondLearner.actor.username, password, f.schoolId);
    const onDate = `${root}/activities/occurrences?from=${workshopDate}&until=${workshopDate}`;
    expect((await learner.json<{ items: unknown[] }>(onDate)).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ plan_version_id: hybrid.id, space_id: north.room.id, location_url: joiningLink,
        timezone: 'Asia/Kolkata', starts_at: `${workshopDate}T04:30:00.000Z` }),
      expect.objectContaining({ plan_version_id: remote.id, space_id: null,
        timezone: 'Australia/Perth', starts_at: `${workshopDate}T07:00:00.000Z` }),
    ]));
    expect((await unrelated.json<{ items: unknown[] }>(onDate)).items).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ location_url: joiningLink })]));
  }, 60_000);

  it('publishes lab batches using the dated intersection and retains the captured roster after group edits', async () => {
    const password = `Lab-batch-${randomUUID()}!`;
    const f = await createAcademicOfferingFixture(db as DatabaseService, { passwordHash: await hashPassword(password) });
    const nonEnrolled = await f.member('Not enrolled in this course');
    const owner = app.session(), learner = app.session(), second = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await learner.login(f.learner.actor.username, password, f.schoolId);
    await second.login(f.secondLearner.actor.username, password, f.schoolId);
    const groupRoot = `/api/v1/schools/${f.schoolId}/people/participation-groups`;
    const addGroup = (name: string, person_ids: string[], starts_on = f.date(-2)) =>
      owner.json<{ id: string }>(groupRoot, 'POST', { name, person_ids, starts_on, ends_on: null, idempotency_key: randomUUID() });
    const a1 = await addGroup('Lab A1', [f.learner.id, nonEnrolled.id]);
    const a2 = await addGroup('Lab A2', [f.secondLearner.id]);
    const late = await addGroup('Late lab batch', [f.secondLearner.id], f.date(4));
    const root = `/api/v1/schools/${f.schoolId}/activities`;
    const path = root + '/plans';
    const catalogue = await owner.json<{ timezone: string }>(root + '/catalogue');
    expect(catalogue).toMatchObject({ supports_course_lab_batches: true });
    const day = f.date(2);
    const oldEdit = { idempotency_key: randomUUID(), title: 'Course lab A1', purpose: 'teaching',
      timezone: catalogue.timezone, starts_on: day, ends_on: day, recurrence: 'once',
      starts_at: '14:00', ends_at: '15:00', offering_id: f.source.id,
      lead_person_id: f.instructor.id, attendance_mode: 'none' };
    const body = { ...oldEdit, lab_batch_id: a1.id };
    expect((await learner.request(path, 'POST', body)).status).toBe(403);
    expect((await owner.request(path, 'POST', { ...body, idempotency_key: randomUUID(), lab_batch_id: randomUUID() })).status).toBe(400);
    const draft = await owner.json<State>(path, 'POST', body);
    expect(draft).toMatchObject({ offering_id: f.source.id, lab_batch_id: a1.id, lab_batch_name: 'Lab A1' });
    expect(await owner.json(path, 'POST', body)).toEqual(draft);
    expect((await owner.request(path + '/' + draft.id, 'PUT', { ...oldEdit, title: 'Legacy title',
      expected_revision: draft.revision, idempotency_key: randomUUID() })).status).toBe(400);
    const publish = (id: string, revision: number) =>
      owner.json(path + '/' + id + '/publish', 'POST', { expected_revision: revision, idempotency_key: randomUUID() });
    expect(await publish(draft.id, draft.revision)).toMatchObject({ state: 'published', lab_batch_id: a1.id });
    const other = await owner.json<State>(path, 'POST', { ...body, idempotency_key: randomUUID(), title: 'Course lab A2',
      lab_batch_id: a2.id, starts_at: '15:30', ends_at: '16:30' });
    expect(await publish(other.id, other.revision)).toMatchObject({ state: 'published', lab_batch_id: a2.id });
    const empty = await owner.json<State>(path, 'POST', { ...body, idempotency_key: randomUUID(),
      lab_batch_id: late.id, starts_at: '17:30', ends_at: '18:30' });
    expect((await owner.request(path + '/' + empty.id + '/publish', 'POST', { expected_revision: empty.revision, idempotency_key: randomUUID() })).status).toBe(400);
    await owner.json(groupRoot + '/' + a1.id + '/members', 'PATCH', { expected_revision: 1, effective_on: day,
      person_ids: [f.secondLearner.id], idempotency_key: randomUUID() });
    const transfer = await owner.json<{ schedule: { impacts: Array<{ plan_id: string; lab_batch_revision: number }> } }>(
      '/api/v1/learning/elective-changes/preview', 'POST', { selection: { ...f.selection, effective_on: day } });
    expect(transfer.schedule.impacts).toMatchObject([{ plan_id: draft.id, lab_batch_revision: 2 }]);
    const range = root + '/occurrences?from=' + day + '&until=' + day;
    const visible = async (session: typeof learner) => (await session.json<{ items: Array<{ plan_version_id: string }> }>(range)).items;
    expect(await visible(learner)).toEqual(expect.arrayContaining([expect.objectContaining({ plan_version_id: draft.id })]));
    expect(await visible(learner)).not.toEqual(expect.arrayContaining([expect.objectContaining({ plan_version_id: other.id })]));
    expect(await visible(second)).toEqual(expect.arrayContaining([expect.objectContaining({ plan_version_id: other.id })]));
    expect(await visible(second)).not.toEqual(expect.arrayContaining([expect.objectContaining({ plan_version_id: draft.id })]));
    const roster = await sql<{ person_id: string; source_kind: string }>`SELECT person_id,source_kind FROM schedule_plan_roster_sources
      WHERE version_id=${draft.id}::uuid AND participation_role='participant' ORDER BY source_kind`.execute(db);
    expect(roster.rows).toEqual([{ person_id: f.learner.id, source_kind: 'group' }, { person_id: f.learner.id, source_kind: 'learning_offering' }]);
  }, 60000);

  it('keeps programme intakes, parallel course sections and shared lab rosters distinct through a reviewed elective transfer', async () => {
    const password = `Mixed-university-${randomUUID()}!`;
    const f = await createAcademicOfferingFixture(db as DatabaseService, { passwordHash: await hashPassword(password) });
    const observer = await f.member('Intake member without course enrolment');
    const owner = app.session(), first = app.session(), second = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await first.login(f.learner.actor.username, password, f.schoolId);
    await second.login(f.secondLearner.actor.username, password, f.schoolId);

    const learning = '/api/v1/learning/offerings/';
    const calendar = await db.insertInto('academic_calendars')
      .values({ school_id: f.schoolId, name: 'Robotics teaching calendar' }).returning('id').executeTakeFirstOrThrow();
    const sameDates = await db.selectFrom('academic_terms')
      .select(['name', 'academic_year', 'starts_on', 'ends_on', 'attendance_threshold'])
      .where('school_id', '=', f.schoolId).where('id', '=', f.termId).executeTakeFirstOrThrow();
    const parallelPeriod = await db.insertInto('academic_terms')
      .values({ ...sameDates, school_id: f.schoolId, calendar_id: calendar.id, is_active: true })
      .returning('id').executeTakeFirstOrThrow();
    const sourceProgrammeId = randomUUID(), parallelProgrammeId = randomUUID();
    const sourceCode = 'MTECH-DATA-ENGINEERING', parallelCode = 'MTECH-ROBOTICS';
    const makeProgramme = (id: string, code: string, name: string, default_calendar_id: string | null) =>
      owner.json(learning + 'programmes/' + id + '/', 'PUT', {
        request_id: randomUUID(), expected_revision: 0, code, name, award: 'MTech', department_id: null, default_calendar_id,
      });
    await makeProgramme(sourceProgrammeId, sourceCode, 'Data Engineering', null);
    await makeProgramme(parallelProgrammeId, parallelCode, 'Robotics', calendar.id);
    const subject = f.courses.find(course => course.id === f.source.id)!;
    const parallel = f.courses.find(course => course.id === f.parallel.id)!;
    const bindCourse = (id: string, term_id: string, course_code: string, credits: number, programme_id: string, programme_key: string) =>
      owner.json<{ revision: number }>(learning + id + '/academic-context/', 'POST', {
        command_id: randomUUID(), expected_revision: 1,
        academic_context: { term_id, subject_id: subject.subject_id, course_code, credits, programme_id, programme_key },
      });
    const source = await bindCourse(f.source.id, f.termId, subject.course_code, Number(subject.credits), sourceProgrammeId, sourceCode);
    await bindCourse(f.parallel.id, parallelPeriod.id, parallel.course_code, 2, parallelProgrammeId, parallelCode);
    expect(await owner.json(learning + f.parallel.id + '/')).toMatchObject({
      academic_context: { programme_id: parallelProgrammeId, term_id: parallelPeriod.id,
        term_name: sameDates.name, subject_id: subject.subject_id, credits: 2 },
    });

    const people = `/api/v1/schools/${f.schoolId}/people/participation-groups`;
    const createIntake = async (name: string, programme_id: string, person_ids: string[]) => {
      const group = await owner.json<{ id: string }>(people, 'POST', {
        name, programme_intake: { programme_id, intake_label: name }, idempotency_key: randomUUID(),
      });
      await owner.json(people + '/' + group.id + '/members', 'PATCH', {
        person_ids, expected_revision: 1, effective_on: f.date(0), idempotency_key: randomUUID(),
      });
      return group.id;
    };
    const firstIntake = await createIntake('Data Engineering intake', sourceProgrammeId, [f.learner.id]);
    const secondIntake = await createIntake('Robotics intake', parallelProgrammeId, [f.secondLearner.id, observer.id]);
    const batch = await owner.json<{ id: string }>(people, 'POST', {
      name: 'Shared Data Systems laboratory', person_ids: [f.learner.id, f.secondLearner.id, observer.id],
      starts_on: f.date(0), idempotency_key: randomUUID(),
    });
    const groupsBefore = await Promise.all([firstIntake, secondIntake, batch.id].map(id => owner.json(people + '/' + id)));

    const activities = `/api/v1/schools/${f.schoolId}/activities`, plans = activities + '/plans';
    const early = f.date(2), late = f.date(9);
    const dayOfWeek = new Date(early + 'T12:00:00Z').getUTCDay() || 7;
    const basePlan = {
      title: 'Data Systems shared lab', purpose: 'teaching', timezone: 'UTC', location_kind: 'online', location_label: 'Lab',
      starts_on: early, ends_on: late, recurrence: 'weekly', weekdays: [dayOfWeek],
      starts_at: '14:00', ends_at: '15:00', offering_id: f.source.id, lab_batch_id: batch.id,
      lead_person_id: f.instructor.id, attendance_mode: 'none',
    };
    const createPlan = (input: typeof basePlan) =>
      owner.json<State>(plans, 'POST', { ...input, idempotency_key: randomUUID() });
    const publish = (plan: State) => owner.request(plans + '/' + plan.id + '/publish', 'POST', {
      expected_revision: plan.revision, idempotency_key: randomUUID(),
    });
    const lab = await createPlan(basePlan);
    expect((await publish(lab)).ok).toBe(true);
    const parallelPlan = { ...basePlan, title: 'Data Systems parallel section lab', offering_id: f.parallel.id };
    const conflicting = await createPlan(parallelPlan);
    const refused = await publish(conflicting);
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain(basePlan.title);
    const independent = await createPlan({ ...parallelPlan, starts_at: '16:00', ends_at: '17:00' });
    expect((await publish(independent)).ok).toBe(true);

    const participantIds = async (versionId: string) => (await sql<{ person_id: string }>`
      SELECT DISTINCT person_id FROM schedule_plan_roster_sources WHERE school_id=${f.schoolId}::uuid
        AND version_id=${versionId}::uuid AND participation_role='participant' ORDER BY person_id`.execute(db)).rows
      .map(row => row.person_id);
    expect(await participantIds(lab.id)).toEqual([f.learner.id, f.secondLearner.id].sort());

    const electives = '/api/v1/learning/elective-changes';
    const selection = { ...f.selection, source_offering: { id: f.source.id, expected_revision: source.revision },
      effective_on: f.date(8) };
    const review = await owner.json<{ fingerprint: string; schedule: { impacts: Array<{ plan_id: string }> } }>(
      electives + '/preview', 'POST', { selection });
    expect(review.schedule.impacts.map(impact => impact.plan_id)).toEqual([lab.id]);
    const proposal = { ...f.input(), selection, preview_fingerprint: review.fingerprint };
    await owner.json(electives, 'POST', proposal);
    const finance = `/api/v1/schools/${f.schoolId}/fees/elective-reviews/${proposal.change_id}`;
    const ledger = await owner.json<{ revision: number; ledger_basis_hash: string }>(finance);
    const decision = await owner.json<{ revision: number }>(finance + '/decision', 'POST', {
      command_id: randomUUID(), expected_revision: ledger.revision, expected_ledger_basis_hash: ledger.ledger_basis_hash,
      outcome: 'no_financial_change', reason: 'Reviewed the ledger and confirmed this course change needs no financial adjustment.',
    });
    const applyPath = electives + '/' + proposal.change_id + '/apply';
    const command = { command_id: randomUUID(), expected_revision: decision.revision };
    const applied = await owner.json<{ state: string; schedule_revisions: Array<{ previous_plan_id: string; plan_id: string }> }>(
      applyPath, 'POST', command);
    expect(applied).toMatchObject({ state: 'applied', schedule_revisions: [{ previous_plan_id: lab.id }] });
    expect(await owner.json(applyPath, 'POST', command)).toEqual({ ...applied, replayed: true });
    const successor = applied.schedule_revisions[0]!.plan_id;
    expect(await participantIds(successor)).toEqual([f.secondLearner.id]);
    expect(await participantIds(lab.id)).toEqual([f.learner.id, f.secondLearner.id].sort());
    expect(await participantIds(independent.id)).toEqual([f.learner.id, f.secondLearner.id].sort());
    expect(await Promise.all([firstIntake, secondIntake, batch.id].map(id => owner.json(people + '/' + id)))).toEqual(groupsBefore);
    const visible = async (session: typeof first, day: string) =>
      (await session.json<{ items: Array<{ plan_version_id: string; state: string }> }>(
        activities + '/occurrences?from=' + day + '&until=' + day)).items;
    const firstFuture = await visible(first, late);
    expect(await visible(first, early)).toContainEqual(expect.objectContaining({ plan_version_id: lab.id, state: 'expected' }));
    expect(firstFuture).toContainEqual(expect.objectContaining({ plan_version_id: lab.id, state: 'cancelled' }));
    expect(firstFuture).not.toContainEqual(expect.objectContaining({ plan_version_id: lab.id, state: 'expected' }));
    expect(firstFuture.map(item => item.plan_version_id)).not.toContain(successor);
    expect(firstFuture).toContainEqual(expect.objectContaining({ plan_version_id: independent.id, state: 'expected' }));
    expect(await visible(second, late)).toContainEqual(expect.objectContaining({ plan_version_id: successor, state: 'expected' }));
  }, 60000);

  it('plans, amends and completes a course practical through the ordinary exam API using frozen canonical learners',async()=>{
    const password=`Academic-Exam-${randomUUID()}!`,passwordHash=await hashPassword(password);
    const f=await createAcademicOfferingFixture(db as DatabaseService,{passwordHash});
    const campusTimeZone='Asia/Kathmandu',institutionTimeZone='UTC',revisedTimeZone='Asia/Tokyo';
    await db.updateTable('schools').set({timezone:institutionTimeZone}).where('id','=',f.schoolId).execute();
    const duty=await f.member('Practical invigilator');
    await db.insertInto('school_memberships').values({school_id:f.schoolId,user_id:duty.actor.id,role:'staff',is_active:true}).execute();
    await db.updateTable('users').set({password_hash:passwordHash}).where('id','=',duty.actor.id).execute();
    const exam=await prepareOfferingExam(db as DatabaseService,f,'manual','practical',duty);
    const south = await db.insertInto('institution_campuses').values({school_id:f.schoolId,name:'South Academic campus',
      code:'SOUTH-ACADEMIC',campus_type:'branch',timezone:revisedTimeZone,created_by:f.owner.id,updated_by:f.owner.id})
      .returning('id').executeTakeFirstOrThrow();
    const { campus_id: north } = await db.selectFrom('campus_spaces').select('campus_id').where('id','=',exam.original.id).executeTakeFirstOrThrow();
    await db.updateTable('institution_campuses').set({timezone:campusTimeZone}).where('id','=',north).execute();
    const reviewedInput={...exam.input,reviewed_time_zone:campusTimeZone};
    await db.updateTable('campus_spaces').set({campus_id:south.id}).where('id','=',exam.replacement.id).execute();
    const owner=app.session(),examiner=app.session(),invigilator=app.session(),learner=app.session();
    for(const [session,actor] of [[owner,f.owner],[examiner,f.instructor.actor],[invigilator,duty.actor],[learner,f.learner.actor]] as const) {
      await session.login(actor.email,password,f.schoolId);
    }
    const root=`/api/v1/schools/${f.schoolId}/assessments`;
    expect((await learner.request(`${root}/`,'POST',exam.input)).status).toBe(403);
    const initial=await owner.json<State&{sitting:{id:string;space_id:string;revision:number}}>(`${root}/`,'POST',reviewedInput);
    expect(initial).toMatchObject({context_kind:'learning_offering',offering_id:f.source.id,class_section_id:null,sitting:{space_id:exam.original.id,revision:1}});
    expect(await owner.json(`${root}/`,'POST',reviewedInput)).toMatchObject({id:initial.id,sitting:{id:initial.sitting.id}});
    const assessmentPath=`${root}/${initial.id}`,sittingPath=`${assessmentPath}/sitting`;
    expect((await learner.request(`${sittingPath}/`)).status).toBe(403);
    expect(await owner.json(`${root}/workspace/?academic_context=offering_v1`)).toMatchObject({time_zone:institutionTimeZone});
    expect(await invigilator.json(`${root}/workspace/`)).toMatchObject({time_zone:institutionTimeZone,assessments:[]});
    expect(await invigilator.json(`${root}/workspace/?academic_context=offering_v1`)).toMatchObject({time_zone:institutionTimeZone,assessments:[
      expect.objectContaining({id:initial.id,offering_id:f.source.id,viewer_invigilation_assignment:expect.objectContaining({status:'offered'})}),
    ]});
    const launcher=await invigilator.json<WorkspaceManifest>('/api/v1/workspace');
    expect(launcher.areas.find(row=>row.key==='assessments')?.surfaces).toContainEqual(expect.objectContaining({key:'assigned',href:'/areas/assessments/assigned'}));
    const dutyItems = async (session: IsolatedHttpSession, campusId?: string | null) => {
      const manifest = await session.json<{work:{items:Array<{kind:string;href:string}>}}>('/api/v1/workspace/' + (campusId ? `?campus_id=${campusId}` : ''));
      return manifest.work.items.filter(item => item.kind === 'offer' &&
        new URL(item.href, 'https://thatcampus.invalid').searchParams.get('assessment') === initial.id);
    };
    expect(await dutyItems(invigilator)).toHaveLength(1);
    expect(await dutyItems(invigilator, north)).toEqual([expect.objectContaining({
      title: exam.input.title, subject_label: 'Academic campus › Exam Hall',
      core_trace: {message_ids: [expect.any(String)]},
      source: expect.objectContaining({kind:'assessment_sitting_invigilator',action:'respond'}),
    })]);
    expect(await dutyItems(invigilator, south.id)).toEqual([]);
    expect(await dutyItems(learner)).toEqual([]);
    const acceptDuty=async()=>{
      const {viewer_assignment:offer}=await invigilator.json<CourseExamDetail>(`${sittingPath}/`);
      await invigilator.json(`${sittingPath}/invigilators/${offer.id}/response/`,'POST',{command_id:randomUUID(),expected_revision:offer.revision,decision:'accepted'});
    };
    const action=(session:IsolatedHttpSession,state:State,name:string)=>session.json<State>(`${assessmentPath}/actions/${name}/`,'POST',
      {expected_revision:state.revision,idempotency_key:randomUUID(),note:'Reviewed this exact course assessment stage.'});
    await acceptDuty();
    const scheduled=await action(owner,initial,'schedule');
    const ready=await invigilator.json<CourseExamDetail>(`${sittingPath}/`);
    expect(ready).toMatchObject({time_zone:campusTimeZone});
    expect(ready.sitting.state).toBe('ready');
    expect(ready.candidates).toHaveLength(2);
    const frozen=ready.candidates.map(({id,person_id,student_id,offering_id,offering_enrollment_id,offering_enrollment_revision})=>
      ({id,person_id,student_id,offering_id,offering_enrollment_id,offering_enrollment_revision}));
    expect(frozen.map(row=>row.person_id).sort()).toEqual([f.learner.id,f.secondLearner.id].sort());
    expect(frozen.every(row=>row.student_id===null&&row.offering_id===f.source.id&&row.offering_enrollment_id&&row.offering_enrollment_revision>0)).toBe(true);

    const originalEnrollment=frozen.find(candidate=>candidate.person_id===f.learner.id)!;
    const enrollmentsPath=`/api/v1/learning/offerings/${f.source.id}/enrollments`;
    const directEnd=await owner.request(`${enrollmentsPath}/${originalEnrollment.offering_enrollment_id}/end/`,'POST',{
      command_id:randomUUID(),expected_revision:originalEnrollment.offering_enrollment_revision,reason:'Move to the reviewed alternate elective.'});
    expect(directEnd.status).toBe(400);
    expect(await directEnd.json()).toMatchObject({error:{code:'learning.course_review_required'}});
    // Commit an actual reviewed elective transfer effective on the original exam
    // date. Re-resolving current enrollment now would omit the frozen candidate.
    const electivePath='/api/v1/learning/elective-changes',selection={...f.selection,effective_on:f.date(2)};
    const electivePreview=await owner.json<{fingerprint:string}>(`${electivePath}/preview`,'POST',{selection});
    const elective={...f.input(),selection,preview_fingerprint:electivePreview.fingerprint};
    await owner.json(electivePath,'POST',elective);
    const financePath=`/api/v1/schools/${f.schoolId}/fees/elective-reviews/${elective.change_id}`;
    const finance=await owner.json<{revision:number;ledger_basis_hash:string}>(financePath);
    const decision=await owner.json<{revision:number}>(`${financePath}/decision`,'POST',{command_id:randomUUID(),expected_revision:finance.revision,
      expected_ledger_basis_hash:finance.ledger_basis_hash,outcome:'no_financial_change',reason:'Reviewed the exact ledger; this elective change has no financial adjustment.'});
    const applied=await owner.json(`${electivePath}/${elective.change_id}/apply`,'POST',{command_id:randomUUID(),expected_revision:decision.revision});
    expect(applied).toMatchObject({state:'applied'});
    const ended=await db.selectFrom('learning_offering_enrollments').select([sql<string>`ends_on::text`.as('ends_on'),'revision'])
      .where('id','=',originalEnrollment.offering_enrollment_id).executeTakeFirstOrThrow();
    expect(ended.ends_on).toBe(f.date(2));
    expect(ended.revision).toBeGreaterThan(originalEnrollment.offering_enrollment_revision);

    // The amended instant is still on day two in UTC, but day three at campus.
    const changes={expected_assessment_revision:scheduled.revision,expected_sitting_revision:ready.sitting.revision,
      scheduled_at:`${f.date(2)}T21:15:00.000Z`,duration_minutes:60,space_id:exam.replacement.id,reviewed_time_zone:revisedTimeZone,invigilator_user_ids:[duty.actor.id],
      reason:'Move the lab practical to the following day.'};
    const amendmentPath=`${sittingPath}/schedule-amendments`;
    expect(await owner.json(`${amendmentPath}/preview/`,'POST',{...changes,space_id:exam.tooSmall.id,reviewed_time_zone:campusTimeZone})).toMatchObject({
      can_publish:false,candidate_count:2,blockers:expect.arrayContaining([expect.objectContaining({code:'capacity'})])});
    const preview=await owner.json<{preview_hash:string}>(`${amendmentPath}/preview/`,'POST',changes);
    expect(preview).toMatchObject({can_publish:true,candidate_count:2,previous:{time_zone:campusTimeZone},proposed:{time_zone:revisedTimeZone}});
    const command={...changes,command_id:randomUUID(),preview_hash:preview.preview_hash};
    const changed=await owner.json<CourseExamDetail>(`${amendmentPath}/`,'POST',command);
    expect(changed).toMatchObject({schedule_state:'awaiting_confirmation',time_zone:revisedTimeZone,sitting:{id:ready.sitting.id,space_id:exam.replacement.id}});
    expect(await owner.json(`${amendmentPath}/`,'POST',command)).toEqual(changed);
    expect(await dutyItems(invigilator, north)).toEqual([]);
    expect(await dutyItems(invigilator, south.id)).toEqual([expect.objectContaining({
      subject_label: 'South Academic campus › Computing Lab',
      core_trace: {message_ids: [expect.any(String)]},
    })]);
    const confirmation={expected_assessment_revision:changed.assessment.revision,expected_sitting_revision:changed.sitting.revision,reason:'Confirm the accepted revised practical.'};
    expect((await owner.request(`${amendmentPath}/confirm/`,'POST',{...confirmation,command_id:randomUUID()})).status).toBe(409);
    await acceptDuty();
    expect(await dutyItems(invigilator, south.id)).toEqual([]);
    const confirmed=await owner.json<CourseExamDetail>(`${amendmentPath}/confirm/`,'POST',{...confirmation,command_id:randomUUID()});
    const current=await invigilator.json<CourseExamDetail>(`${sittingPath}/`);
    expect(current).toMatchObject({time_zone:revisedTimeZone,assessment:{time_zone:revisedTimeZone,scheduled_at:changes.scheduled_at},sitting:{starts_at:changes.scheduled_at}});
    expect(await examiner.json(`${assessmentPath}/`)).toMatchObject({assessment:{time_zone:revisedTimeZone,scheduled_at:changes.scheduled_at},
      exam_operation:{time_zone:revisedTimeZone,sitting:{starts_at:changes.scheduled_at}}});
    expect(current.candidates).toEqual(expect.arrayContaining(frozen.map(candidate=>expect.objectContaining(candidate))));
    const calendar=await learner.json<CalendarDates>(`${root}/calendar/?from=${f.date(3)}&to=${f.date(3)}&academic_context=offering_v1`);
    expect(calendar.items).toEqual([expect.objectContaining({id:initial.id,date:f.date(3),offering_id:f.source.id,scheduled_at:changes.scheduled_at})]);
    expect((await learner.json<CalendarDates>(`${root}/calendar/?from=${f.date(2)}&to=${f.date(2)}&academic_context=offering_v1`)).items).toEqual([]);
    const started=await invigilator.json<{sitting:CourseExamSitting}>(`${sittingPath}/actions/start/`,'POST',{expected_revision:confirmed.sitting.revision});
    expect((await invigilator.request(`${sittingPath}/actions/complete/`,'POST',{expected_revision:started.sitting.revision})).status).toBe(400);
    const candidates=current.candidates.map(candidate=>({candidate_id:candidate.id,expected_revision:candidate.attendance_revision,status:'present',note:'Checked during roll call.'}));
    expect((await invigilator.request(`${sittingPath}/attendance/`,'POST',{expected_revision:started.sitting.revision,records:[{...candidates[0],candidate_id:randomUUID()}]})).status).toBe(400);
    expect((await invigilator.request(`${sittingPath}/attendance/`,'POST',{expected_revision:started.sitting.revision,
      records:[{student_id:f.learner.id,status:'present',expected_revision:1}]})).status).toBe(400);
    const attendance=await invigilator.json<{sitting_revision:number;records:Array<{candidate_id:string;student_id:null;status:string}>}>(`${sittingPath}/attendance/`,'POST',
      {expected_revision:started.sitting.revision,records:candidates});
    expect(attendance.records).toEqual(expect.arrayContaining(candidates.map(candidate=>expect.objectContaining({candidate_id:candidate.candidate_id,student_id:null,status:'present'}))));
    const incident=await invigilator.json<{sitting_revision:number;incident:{id:string;revision:number}}>(`${sittingPath}/incidents/`,'POST',
      {expected_revision:attendance.sitting_revision,candidate_id:candidates[0]!.candidate_id,category:'materials',severity:'minor',summary:'Replacement answer sheet supplied.'});
    expect(incident.incident).toMatchObject({candidate_id:candidates[0]!.candidate_id,student_id:null,state:'open'});
    await invigilator.json(`${sittingPath}/incidents/${incident.incident.id}/resolve/`,'POST',{expected_revision:incident.incident.revision,resolution:'Recorded both answer sheet references.'});
    const completion=await invigilator.json<{sitting:CourseExamSitting}>(`${sittingPath}/actions/complete/`,'POST',{expected_revision:incident.sitting_revision});
    expect(completion.sitting.state).toBe('completed');

    let state=await action(owner,confirmed.assessment,'open-marking');
    const marks=await examiner.json<AssessmentDetail>(`${assessmentPath}/`);
    expect(marks.results.map(row=>row.person_id).sort()).toEqual([f.learner.id,f.secondLearner.id].sort());
    expect(marks.results).toEqual(expect.arrayContaining(frozen.map(candidate=>expect.objectContaining({student_id:null,learner_id:candidate.person_id,
      person_id:candidate.person_id,academic_roster_source:expect.objectContaining({kind:'physical_offering_candidate',candidate_id:candidate.id,
        enrollment_id:candidate.offering_enrollment_id,enrollment_revision:candidate.offering_enrollment_revision,as_of:f.date(2)})}))));
    expect(await invigilator.json(`${assessmentPath}/`)).toMatchObject({viewer_role:'invigilator',results:[],publications:[]});
    const marksInput={expected_assessment_revision:state.revision,
      results:marks.results.map(row=>({result_id:row.id,expected_revision:row.revision,outcome:'scored',marks:84,reason:'Reviewed practical evidence.'}))};
    expect((await invigilator.request(`${assessmentPath}/results/`,'POST',marksInput)).status).toBe(403);
    state=await examiner.json(`${assessmentPath}/results/`,'POST',marksInput);
    state=await action(examiner,state,'submit');state=await action(owner,state,'approve');await action(owner,state,'publish');
    const own=await learner.json<OwnAssessmentResults>(`${root}/mine/?person_id=${f.learner.id}`);
    expect(own.results).toEqual([expect.objectContaining({id:initial.id,marks:'84.00',academic_roster_source:expect.objectContaining({kind:'physical_offering_candidate'})})]);
    expect((await learner.request(`${root}/mine/?person_id=${f.secondLearner.id}`)).status).toBe(403);
    expect(await db.selectFrom('students').select('id').where('school_id','=',f.schoolId).execute()).toEqual([]);
  },120000);

  it('publishes nonempty course rosters and a multi-course GPA report with current authority, legacy opt-in compatibility and own-person privacy',async()=>{
    const password=`Academic-HTTP-${randomUUID()}!`,f=await createAcademicOfferingFixture(db as DatabaseService,{passwordHash:await hashPassword(password)});
    const owner=app.session(),instructor=app.session(),learner=app.session(),second=app.session(),sessions=[owner,instructor,learner,second];
    for(const [session,actor] of [[owner,f.owner],[instructor,f.instructor.actor],[learner,f.learner.actor],[second,f.secondLearner.actor]] as const)await session.login(actor.email,password,f.schoolId);
    const assessmentRoot=`/api/v1/schools/${f.schoolId}/assessments`,reportRoot=`/api/v1/schools/${f.schoolId}/academic-reports`;
    const calendarPath=`${assessmentRoot}/calendar/?${new URLSearchParams({from:f.today,to:f.date(3)}).toString()}`,courseCalendar=`${calendarPath}&academic_context=offering_v1`;
    const compatibility=async()=>{
      const a=await owner.json<AssessmentWorkspace>(`${assessmentRoot}/workspace/`),r=await owner.json<AcademicReportWorkspace>(`${reportRoot}/workspace/`);
      expect(legacyAssessmentShape(a)).toBe(true);expect(legacyReportShape(r)).toBe(true);
      return {a,r};
    };
    expect((await app.session().request(`${assessmentRoot}/workspace/`)).status).toBe(401);
    expect((await app.session().request(`${reportRoot}/workspace/?academic_context=offering_v1`)).status).toBe(401);
    await compatibility();
    const adminLauncher=await owner.json<WorkspaceManifest>('/api/v1/workspace');
    expect(adminLauncher.areas.find(row=>row.key==='assessments')?.surfaces).toContainEqual(expect.objectContaining({key:'manage',href:'/areas/assessments/manage'}));
    expect(adminLauncher.areas.find(row=>row.key==='reports')?.surfaces).toContainEqual(expect.objectContaining({key:'remarks',href:'/areas/reports/remarks'}));
    const unassignedLauncher=await instructor.json<WorkspaceManifest>('/api/v1/workspace');
    expect(unassignedLauncher.areas.find(row=>row.key==='assessments')?.surfaces).toContainEqual(expect.objectContaining({key:'assigned',href:'/areas/assessments/assigned'}));
    expect(unassignedLauncher.areas.find(row=>row.key==='assessments')?.surfaces.some(row=>row.key==='manage')).not.toBe(true);
    expect(unassignedLauncher.areas.find(row=>row.key==='reports')?.surfaces.some(row=>row.key==='remarks')).not.toBe(true);
    const refs=await owner.json<Extract<AcademicReportWorkspace,{mode:'admin'}>>(`${reportRoot}/workspace/?academic_context=offering_v1`);
    const selected=[f.source.id,f.destination.id],programme=refs.references.offerings?.find(row=>row.id===f.source.id)?.academic_context?.programme_key;
    expect(refs.references.offerings?.map(row=>row.id)).toEqual(expect.arrayContaining(selected));if(!programme)throw new Error('Fixture requires its actual canonical programme binding');
    const configuration={schema_version:1,result_format:'gpa',grade_point_scale:10,decimal_places:2,aggregation:'credit_weighted',absence_treatment:'incomplete',exemption_treatment:'exclude',gpa_failure_treatment:'include',bands:[{code:'F',label:'Below pass',minimum_percentage:0,maximum_percentage:39.99,grade_points:0,passed:false},{code:'P',label:'Pass',minimum_percentage:40,maximum_percentage:100,grade_points:10,passed:true}]};
    const policy=await owner.json<State>(`${reportRoot}/policies/`,'POST',{name:'Course GPA',code:'HTTP-GPA',configuration,idempotency_key:randomUUID()});
    await owner.json(`${reportRoot}/policies/${policy.id}/activate/`,'POST',{expected_revision:policy.revision,note:'Reviewed grade bands and weighted credit calculation.',idempotency_key:randomUUID()});
    const created:Array<{id:string;input:CourseInput}> = [];
    const publish=async(offeringId:string)=>{
      const course=f.courses.find(row=>row.id===offeringId);if(!course)throw new Error('Exact configured course fixture missing');
      const input:CourseInput={context_kind:'learning_offering',offering_id:offeringId,class_section_id:null,subject_id:course.subject_id,cycle_id:f.cycle.id,title:`Reviewed portfolio ${created.length+1}`,assessment_kind:'assignment',maximum_marks:100,scheduled_at:`${f.date(2)}T10:00:00.000Z`,evidence_requirement:'none',examiner_user_id:f.instructor.actor.id,moderator_user_id:f.owner.id,grading_policy_id:policy.id,idempotency_key:randomUUID()};
      if(!created.length){
        expect((await instructor.request(`${assessmentRoot}/`,'POST',input,false)).status).toBe(403);
        expect((await learner.request(`${assessmentRoot}/`,'POST',{...input,idempotency_key:randomUUID()})).status).toBe(403);
        expect((await db.selectFrom('assessments').select('id').where('school_id','=',f.schoolId).execute())).toHaveLength(0);
      }
      const initial=await instructor.json<State&{context_kind:string;class_section_id:null;offering_id:string}>(`${assessmentRoot}/`,'POST',input);
      expect(initial).toMatchObject({context_kind:'learning_offering',class_section_id:null,offering_id:offeringId,status:'draft',revision:1});
      if(!created.length){
        const assignedLauncher=await instructor.json<WorkspaceManifest>('/api/v1/workspace');
        expect(assignedLauncher.areas.find(row=>row.key==='assessments')?.surfaces).toContainEqual(expect.objectContaining({key:'assigned',href:'/areas/assessments/assigned',scopes:[{kind:'self',label:'My assessment assignments'}]}));
        expect(assignedLauncher.areas.find(row=>row.key==='assessments')?.surfaces.some(row=>row.key==='manage')).not.toBe(true);
        expect(assignedLauncher.areas.find(row=>row.key==='reports')?.surfaces.some(row=>row.key==='remarks')).not.toBe(true);
      }
      const action=async(actor:IsolatedHttpSession,state:State,name:string,note='Reviewed this exact course stage.')=>actor.json<State>(`${assessmentRoot}/${initial.id}/actions/${name}/`,'POST',{expected_revision:state.revision,note,idempotency_key:randomUUID()});
      expect((await learner.json<CalendarDates>(courseCalendar)).items.some(row=>row.id===initial.id),'Draft course assessments never appear as dates.').toBe(false);
      let state=await action(owner,initial,'schedule');
      // A learner can discover scheduled course dates before private marking or
      // publication, with the dated enrollment rather than a fake class/student.
      const ownDates=await learner.json<CalendarDates>(courseCalendar),otherDates=await second.json<CalendarDates>(courseCalendar);
      expect(ownDates.items.some(row=>row.id===initial.id)).toBe(offeringId===f.source.id);
      const scheduled=otherDates.items.find(row=>row.id===initial.id);expect(scheduled).toMatchObject({context_kind:'learning_offering',offering_id:offeringId,subject_id:course.subject_id,title:input.title});
      expect(scheduled!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
      expect(Object.keys(scheduled!).sort()).toEqual(['id','title','scheduled_at','date','venue','subject_name','class_name','duration_minutes','context_kind','offering_id','subject_id'].sort());
      expect((await learner.json<CalendarDates>(`${courseCalendar}&person_id=${f.learner.id}`)).items).toEqual(ownDates.items);
      expect((await learner.request(`${courseCalendar}&person_id=${f.secondLearner.id}`)).status).toBe(403);
      expect((await learner.request(calendarPath)).status,'The installed legacy generic-member calendar contract is unchanged.').toBe(403);
      state=await action(owner,state,'open-marking');
      if (!created.length) await db.transaction().execute(async tx => {
        const assigned = (await sql<{ assigned_at: Date }>`SELECT assigned_at FROM assessment_staff_assignments
          WHERE assessment_id=${initial.id}::uuid AND user_id=${f.instructor.actor.id}::uuid`.execute(tx)).rows[0]!;
        if (assigned.assigned_at.getUTCHours() >= 10) await sql`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`.execute(tx);
        else await sql`SET LOCAL TIME ZONE 'Pacific/Pago_Pago'`.execute(tx);
        const dates = (await sql<{ starts_on: string; session_day: string; campus_day: string }>`
          SELECT binding.starts_on::text,assignment.assigned_at::date::text AS session_day,
            campus_permission_date(assignment.school_id,assignment.assigned_at)::text AS campus_day
          FROM assessment_staff_assignments assignment JOIN staff_role_bindings binding ON binding.school_id=assignment.school_id
            AND binding.context_kind='assessment' AND binding.scope_id=assignment.assessment_id AND binding.user_id=assignment.user_id
          WHERE assignment.assessment_id=${initial.id}::uuid AND assignment.user_id=${f.instructor.actor.id}::uuid`.execute(tx)).rows[0]!;
        expect(dates.session_day).not.toBe(dates.campus_day);
        expect(dates.starts_on).toBe(dates.campus_day);
        expect(await hasScopedSchoolPermission(tx, f.instructor.actor.id, f.schoolId, 'assessments.view', 'assessment', initial.id)).toBe(true);
      });
      const detail=await instructor.json<AssessmentDetail>(`${assessmentRoot}/${initial.id}/`);
      expect(detail.results.length).toBeGreaterThan(0);expect(detail.results.every(row=>row.student_id===null&&row.learner_id===row.person_id)).toBe(true);
      expect(detail.results.map(row=>row.person_id)).toEqual(expect.arrayContaining([f.secondLearner.id]));
      if(offeringId===f.source.id)expect(detail.results).toHaveLength(2);else expect(detail.results.map(row=>row.person_id)).toEqual([f.secondLearner.id]);
      expect((await owner.request(`${assessmentRoot}/${initial.id}/results/`,'POST',{expected_assessment_revision:state.revision,results:detail.results.map(row=>({result_id:row.id,outcome:'scored',marks:80,expected_revision:row.revision,reason:'Reviewed submitted course portfolio.'}))})).status).toBe(403);
      state=await instructor.json<State>(`${assessmentRoot}/${initial.id}/results/`,'POST',{expected_assessment_revision:state.revision,results:detail.results.map(row=>({result_id:row.id,outcome:'scored',marks:80,expected_revision:row.revision,reason:'Reviewed submitted course portfolio.'}))});
      state=await action(instructor,state,'submit');expect((await instructor.request(`${assessmentRoot}/${initial.id}/actions/approve/`,'POST',{expected_revision:state.revision,note:'Examiner cannot approve own marks.',idempotency_key:randomUUID()})).status).toBe(403);
      state=await action(owner,state,'approve');await action(owner,state,'publish');
      expect(await instructor.json(`${assessmentRoot}/`,'POST',input)).toEqual({...initial,replayed:true});
      created.push({id:initial.id,input});return initial.id;
    };
    const assessmentIds:string[]=[];
    for(const offeringId of selected)assessmentIds.push(await publish(offeringId));
    const newWorkspace=await instructor.json<AssessmentWorkspace>(`${assessmentRoot}/workspace/?academic_context=offering_v1`);
    expect(newWorkspace.assessments.filter(row=>selected.includes(row.offering_id??''))).toHaveLength(2);
    const own=await learner.json<OwnAssessmentResults>(`${assessmentRoot}/mine/?person_id=${f.learner.id}`);
    expect(own.learner).toMatchObject({learner_id:f.learner.id,person_id:f.learner.id,student_id:null});expect(own.results.map(row=>row.id)).toEqual([assessmentIds[0]]);
    expect((await learner.request(`${assessmentRoot}/mine/?person_id=${f.secondLearner.id}`)).status).toBe(403);
    const schemeInput={context_kind:'learning_offering',class_section_id:null,offering_ids:selected,term_id:f.termId,name:'Reviewed semester GPA',code:'HTTP-SEM1',grading_policy_id:policy.id,review_mode:'owner_review',absence_treatment:'incomplete',programme_key:programme,term_index:1,idempotency_key:randomUUID()};
    expect((await instructor.request(`${reportRoot}/schemes/`,'POST',schemeInput)).status).toBe(403);
    let scheme=await owner.json<State>(`${reportRoot}/schemes/`,'POST',schemeInput);
    for(const [index,offeringId]of selected.entries()){
      const course=f.courses.find(row=>row.id===offeringId)!;
      scheme=await owner.json<State>(`${reportRoot}/schemes/${scheme.id}/subjects/`,'PUT',{offering_id:offeringId,subject_id:course.subject_id,course_code:course.course_code,credits:Number(course.credits),expected_revision:scheme.revision,pass_percentage:null,components:[{code:'FINAL',name:'Portfolio result',weight_percentage:100,assessment_ids:[assessmentIds[index]]}],idempotency_key:randomUUID()});
      if(index===0)expect((await owner.request(`${reportRoot}/schemes/${scheme.id}/activate/`,'POST',{expected_revision:scheme.revision,note:'A selected course is not mapped yet.',idempotency_key:randomUUID()})).status).toBe(400);
    }
    const mapping=await owner.json<GradingSchemeDetail>(`${reportRoot}/schemes/${scheme.id}/`);expect(mapping.subjects.map(row=>row.offering_id).sort()).toEqual([...selected].sort());
    scheme=await owner.json<State>(`${reportRoot}/schemes/${scheme.id}/activate/`,'POST',{expected_revision:scheme.revision,note:'Every selected course and published assessment mapped.',idempotency_key:randomUUID()});
    const generated=await owner.json<State&{sequence:number}>(`${reportRoot}/schemes/${scheme.id}/generate/`,'POST',{expected_revision:scheme.revision,correction_reason:'',idempotency_key:randomUUID()});
    const batchPath=`${reportRoot}/batches/${generated.id}`,batch=await owner.json<ReportBatchDetail>(`${batchPath}/`);expect(batch.students).toHaveLength(2);expect(batch.students.every(row=>row.student_id===null&&row.learner_id===row.person_id&&row.admission_number===null)).toBe(true);
    const row=batch.students.find(item=>item.person_id===f.learner.id)!;
    expect((await learner.request(`${batchPath}/`)).status).toBe(403);
    expect((await instructor.request(`${batchPath}/learners/${row.learner_id}/comments/`,'PUT',{expected_revision:1,expected_batch_revision:batch.batch.revision,class_teacher_comment:'Not a report coordinator.',principal_comment:'',idempotency_key:randomUUID()})).status).toBe(403);
    const remark=await owner.json<{comment_revision:number;batch_revision:number;learner_id:string;student_id:null}>(`${batchPath}/learners/${row.learner_id}/comments/`,'PUT',{expected_revision:row.comment_revision,expected_batch_revision:batch.batch.revision,class_teacher_comment:'Course work reviewed.',principal_comment:'Proceed with research.',idempotency_key:randomUUID()});
    expect(remark).toMatchObject({learner_id:f.learner.id,student_id:null});
    const reviewed=await owner.json<State>(`${batchPath}/actions/review/`,'POST',{expected_revision:remark.batch_revision,note:'Reviewed the entire release using its configured owner-review policy.',idempotency_key:randomUUID()});
    await owner.json(`${batchPath}/actions/publish/`,'POST',{expected_revision:reviewed.revision,note:'Publish the reviewed semester release.',idempotency_key:randomUUID()});
    const ownReport=await learner.json<OwnReportCards>(`${reportRoot}/mine/?person_id=${f.learner.id}`),secondReport=await second.json<OwnReportCards>(`${reportRoot}/mine/?person_id=${f.secondLearner.id}`);
    expect(ownReport.learner.student_id).toBeNull();expect(ownReport.reports).toHaveLength(1);expect(ownReport.reports[0]!.subjects).toHaveLength(1);expect(secondReport.reports[0]!.subjects).toHaveLength(2);
    expect(Number(ownReport.reports[0]!.gpa)).toBe(10);expect(Number(ownReport.reports[0]!.credit_total)).toBe(4);expect(ownReport.reports[0]!.class_teacher_comment).toBe('Course work reviewed.');
    expect((await learner.request(`${reportRoot}/mine/?person_id=${f.secondLearner.id}`)).status).toBe(403);
    // Endpoint authority alone is not discoverability. The ordinary launcher
    // must expose each actual course person's own canonical, person-scoped read.
    for(const [session,person]of [[learner,f.learner],[second,f.secondLearner]]as const){
      const manifest=await session.json<WorkspaceManifest>('/api/v1/workspace');
      expect(manifest.context).toMatchObject({actor_user_id:person.actor.id,institution_id:f.schoolId});
      for(const [area,prefix,path]of [['assessments','results','/areas/assessments/results'],['reports','progress','/areas/reports/progress']]as const){
        const surfaces=manifest.areas.find(item=>item.key===area)?.surfaces??[],own=surfaces.filter(item=>item.key.startsWith(`${prefix}:mine:`));
        expect(own).toHaveLength(1);expect(own[0]).toMatchObject({key:`${prefix}:mine:${person.id}`,href:`${path}?${new URLSearchParams({scope:'mine',person_id:person.id}).toString()}`});
        expect(own[0]!.scopes).toHaveLength(1);expect(own[0]!.scopes[0]).toMatchObject({kind:'person',id:person.id});
        expect(surfaces.some(item=>item.key===`${prefix}:mine:${person.id===f.learner.id?f.secondLearner.id:f.learner.id}`)).toBe(false);
      }
    }
    const legacy=await compatibility();expect(legacy.a.assessments).toHaveLength(0);expect(legacy.r.schemes).toHaveLength(0);expect(legacy.r.batches).toHaveLength(0);
    const offering=await owner.json<LearningOfferingDetail>(`/api/v1/learning/offerings/${f.source.id}/`);if(!offering.current_instructor)throw new Error('Current fixture instructor missing');
    await owner.json(`/api/v1/learning/offerings/${f.source.id}/instructors/${offering.current_instructor.id}/end/`,'POST',{command_id:randomUUID(),expected_revision:offering.current_instructor.revision,reason:'Current course teaching appointment ended after publication.'});
    expect((await instructor.request(`${assessmentRoot}/`,'POST',created[0]!.input)).status).toBe(403);
    for(const offeringId of [f.destination.id,f.parallel.id]){
      const remaining=await owner.json<LearningOfferingDetail>(`/api/v1/learning/offerings/${offeringId}/`);
      if(!remaining.current_instructor)throw new Error('Expected current course appointment before ending its planning discovery.');
      await owner.json(`/api/v1/learning/offerings/${offeringId}/instructors/${remaining.current_instructor.id}/end/`,'POST',{command_id:randomUUID(),expected_revision:remaining.current_instructor.revision,reason:'End remaining teaching appointments to verify current first-assessment discovery.'});
    }

    const counts=(await sql<{classes:number;students:number;unrelated_staff:number}>`SELECT
      (SELECT count(*)::int FROM class_sections WHERE school_id=${f.schoolId}::uuid) AS classes,
      (SELECT count(*)::int FROM students WHERE school_id=${f.schoolId}::uuid) AS students,
      (SELECT count(*)::int FROM staff_profiles WHERE school_id=${f.schoolId}::uuid AND user_id IS DISTINCT FROM ${f.owner.id}::uuid) AS unrelated_staff`.execute(db)).rows[0]!;expect(counts).toEqual({classes:0,students:0,unrelated_staff:0});
    expect((await instructor.json<AssessmentWorkspace>(`${assessmentRoot}/workspace/?academic_context=offering_v1`)).can_plan_class_test).toBe(false);
    // Retaining a named examiner reference never preserves revoked authority.
    await db.updateTable('staff_responsibility_types').set({is_active:false}).where('school_id','=',f.schoolId).where('code','=','internal_examiner').execute();
    const revokedLauncher=await instructor.json<WorkspaceManifest>('/api/v1/workspace');
    expect(revokedLauncher.areas.find(row=>row.key==='assessments')?.surfaces.some(row=>row.key==='assigned')).not.toBe(true);
    expect((await instructor.request(`${assessmentRoot}/${assessmentIds[0]}/`)).status).toBe(403);
    for(const session of sessions)await session.request('/api/v1/auth/logout/','POST',{});
    expect((await instructor.request(`${assessmentRoot}/workspace/?academic_context=offering_v1`)).status).toBe(401);
    expect((await learner.request(`${courseCalendar}&person_id=${f.learner.id}`)).status).toBe(401);
  },180000);
});
