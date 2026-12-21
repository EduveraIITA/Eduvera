import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CampusDailyRegisterDeadline } from '../../packages/contracts/src/wire/features/campusDailyRegisterDeadline.js';
import { attendanceTaskPlaces } from '../src/attendance/attendance-work-place.js';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createTimetableCampusReadersFixture, prepareCampusAttendanceWorkFixture } from './timetable-campus-readers.test-support.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();

describe.runIf(enabled)('Campus daily register deadlines through authenticated HTTP', () => {
  beforeAll(() => app.start(source), 30_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('requires the exact campus appointment and retains the original reviewed receipt', async () => {
    const password = `Synthetic-daily-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), appointee = app.session(), teacher = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await appointee.login(f.otherTeacher.username, password, f.schoolId);
    await teacher.login(f.teacher.username, password, f.schoolId);
    const roles = `/api/v1/schools/${f.schoolId}/staff`;
    const profile = await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId)
      .where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const role = await owner.json<{ id: string }>(roles + '/access-roles/', 'POST', {
      name: 'Campus register deadline reviewer', context_kind: 'campus', permissions: ['schedule.campus.daily_deadline.manage'],
    });
    const appointment = await owner.json<{ id: string }>(roles + '/role-assignments/', 'POST', {
      role_id: role.id, staff_profile_id: profile.id, scope_kind: 'campus', scope_id: f.south.id, starts_on: f.date,
    });
    const path = `/api/v1/operating-rules/${f.schoolId}/campuses/${f.south.id}/daily-register-deadline`;
    expect((await teacher.request(path)).status).toBe(403);
    expect((await appointee.request(path.replace(f.south.id, f.north.id))).status).toBe(403);
    const current = await appointee.json<CampusDailyRegisterDeadline>(path);
    expect(current).toMatchObject({ revision: 0, override: null, institution_time_zone: 'UTC', campus_time_zone: 'UTC' });
    const body = { request_id: randomUUID(), expected_revision: 0, expected_institution_revision: current.institution_revision,
      expected_institution_time_zone: 'UTC', expected_campus_time_zone: 'UTC', override: { cutoff: '09:15' } };
    expect((await appointee.request(path, 'PUT', { ...body, override: { cutoff: '24:00' } })).status).toBe(400);
    expect((await appointee.request(path, 'PUT', { ...body, expected_campus_time_zone: 'Asia/Kolkata' })).status).toBe(412);
    const receipt = await appointee.json(path, 'PUT', body);
    expect(receipt).toMatchObject({ revision: 1, request_id: body.request_id, override: body.override, campus_time_zone: 'UTC' });
    expect(await appointee.json(path, 'PUT', body)).toEqual(receipt);
    const committed=(await sql<{payload:Record<string,unknown>;audience_user_ids:string[]}>`SELECT payload,audience_user_ids FROM event_outbox
      WHERE school_id=${f.schoolId}::uuid AND event_type='campus_rule.updated' AND aggregate_id=${f.south.id}::uuid`.execute(db)).rows;
    expect(committed).toHaveLength(1);expect(committed[0]!.audience_user_ids).toEqual(expect.arrayContaining([f.owner.id,f.otherTeacher.id]));
    expect(committed[0]!.payload).toMatchObject({campus_id:f.south.id,rule:'daily_deadline',revision:1,request_id:body.request_id});
    const validate=async(payload:Record<string,unknown>)=>(await sql<{valid:boolean}>`SELECT event_source_is_valid(${f.schoolId}::uuid,'campus_rule.updated','institution_campus',${f.south.id}::uuid,${JSON.stringify(payload)}::jsonb) AS valid`.execute(db)).rows[0]!.valid;
    expect(await validate(committed[0]!.payload)).toBe(true);
    expect(await validate({...committed[0]!.payload,request_id:randomUUID()})).toBe(false);
    expect((await appointee.request(path, 'PUT', { ...body, override: null })).status).toBe(409);
    expect((await appointee.request(path, 'PUT', { ...body, request_id: randomUUID() })).status).toBe(412);
    expect(await appointee.json(`/api/v1/schools/${f.schoolId}/campus-policy-access`)).toMatchObject({
      campuses: [{ id: f.south.id, daily_register_deadline: true, term_windows: false, qr_check_in: false }],
    });
    const reset = await appointee.json(path, 'PUT', { ...body, request_id: randomUUID(), expected_revision: 1, override: null });
    expect(reset).toMatchObject({ revision: 2, override: null });
    expect(await appointee.json(path, 'PUT', body)).toEqual(receipt);
    expect(await owner.json(path)).toMatchObject({ revision: 2, override: null, institution_default: current.institution_default });
    await owner.json(roles + '/responsibilities/' + appointment.id + '/revoke/', 'POST', { expected_revision: 1, reason: 'End synthetic appointment' });
    expect((await appointee.request(path, 'PUT', body)).status).toBe(403);
  }, 60_000);
  it('uses dated class placement for daily Work and the exact room for scheduled Work', async () => {
    const password = `Synthetic-attendance-work-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const sessions = await prepareCampusAttendanceWorkFixture(db, f);
    const teacher = app.session(), other = app.session();
    await teacher.login(f.teacher.username, password, f.schoolId);
    await other.login(f.otherTeacher.username, password, f.schoolId);
    const work = async (client = teacher, campus?: string) => (await client.json<{ work: { items: Array<{id:string;title:string;subject_label?:string;href:string;source_at?:string}> } }>(
      '/api/v1/workspace/' + (campus ? `?campus_id=${campus}` : ''))).work.items
      .filter(item => item.id.startsWith('domain:attendance-register:') || item.id.startsWith('domain:attendance_session_register:'));
    const north = await work(teacher,f.north.id), south = await work(teacher,f.south.id);
    expect(await work()).toHaveLength(2);
    expect(await teacher.json('/api/v1/workspace/')).toMatchObject({
      today: { attention: { overdue: 2, due_soon: 0 } },
    });
    expect([...north, ...south]).toEqual(expect.arrayContaining([
      expect.objectContaining({ urgency: 'overdue', href: expect.stringContaining(sessions.northSession) }),
      expect.objectContaining({ urgency: 'overdue', href: expect.stringContaining(sessions.southSession) }),
    ]));
    expect(north).toEqual([expect.objectContaining({href:expect.stringContaining('session_id='+sessions.northSession),subject_label:'North Campus › Room 101',title:'Attendance workshop · Class 7 A'})]);
    expect(south).toEqual([expect.objectContaining({href:expect.stringContaining('session_id='+sessions.southSession),subject_label:'South Campus'})]);
    expect(await work(other,f.north.id)).toEqual([]);
    const sessionPath = '/api/v1/attendance-model/sessions/'+sessions.northSession;
    const subjectWorkspace = '/api/v1/attendance/workspace?' + new URLSearchParams({surface:'registers',date:f.date,projection_only:'1'}).toString();
    expect(await teacher.json(sessionPath)).toMatchObject({class:{id:f.classId,name:'Class 7 A'}});
    expect(await teacher.json(subjectWorkspace)).toMatchObject({
      registers:expect.arrayContaining([expect.objectContaining({session_id:sessions.northSession,class_name:'Class 7 A'})]),
    });
    const sourceDate = { class_section_id:f.classId, date:f.date };
    const northTask = randomUUID(), southTask = randomUUID(), dailyTask = randomUUID();
    const locatedTasks = await attendanceTaskPlaces(db,f.schoolId,[
      {id:northTask,payload:{...sourceDate,session_id:sessions.northSession}},
      {id:southTask,payload:{...sourceDate,session_id:sessions.southSession}},
      {id:dailyTask,payload:sourceDate},
      {id:randomUUID(),payload:{...sourceDate,session_id:'malformed'}},
      {id:randomUUID(),payload:{...sourceDate,session_id:randomUUID()}},
    ]);
    expect(locatedTasks).toHaveLength(3);
    expect(locatedTasks).toEqual(expect.arrayContaining([
      {message_id:northTask,campus_id:f.north.id,location_label:'North Campus › Room 101'},
      {message_id:southTask,campus_id:f.south.id,location_label:'South Campus'},
      {message_id:dailyTask,campus_id:f.south.id,location_label:'South Campus'},
    ]));
    await db.updateTable('class_sections').set({cohort_kind:'coaching_batch',grade:'JEE Dropper',section:'Batch A'})
      .where('school_id','=',f.schoolId).where('id','=',f.classId).execute();
    expect(await teacher.json(sessionPath)).toMatchObject({class:{id:f.classId,name:'JEE Dropper Batch A'}});
    expect(await teacher.json(subjectWorkspace)).toMatchObject({
      registers:expect.arrayContaining([expect.objectContaining({session_id:sessions.northSession,class_name:'JEE Dropper Batch A'})]),
    });
    await sql`UPDATE institution_operating_rules SET attendance_academic_mode='daily_class' WHERE school_id=${f.schoolId}::uuid`.execute(db);
    expect(await work(teacher,f.north.id)).toEqual([]);
    expect(await work(teacher,f.south.id)).toEqual([expect.objectContaining({
      title:'JEE Dropper Batch A register is due',subject_label:'South Campus',source_at:'12:00 AM',href:`/areas/attendance/registers?class_section_id=${f.classId}&date=${f.date}`,
    })]);
    expect(await work(other,f.south.id)).toEqual([]);
    const daily = await db.selectFrom('attendance_registers').select('id').where('school_id','=',f.schoolId).execute();
    expect(daily).toEqual([]);
    const registerList = '/api/v1/attendance/workspace?' + new URLSearchParams({surface:'registers',date:f.date,projection_only:'1'}).toString();
    expect(await teacher.json(registerList)).toMatchObject({
      registers: expect.arrayContaining([expect.objectContaining({class_section_id:f.classId,class_name:'JEE Dropper Batch A'})]),
    });
    for(const class_name of ['JEE Dropper Batch A','Class JEE DropperBatch A']) {
      const lookup = '/api/v1/teacher/attendance/student/?' + new URLSearchParams({student:'Sana',date:f.date,class_name}).toString();
      expect(await teacher.json(lookup)).toMatchObject({
        matches: [expect.objectContaining({id:f.learner.id,class_name:'JEE Dropper Batch A'})],
        selected: {class:{id:f.classId,name:'JEE Dropper Batch A'}},
      });
    }
  }, 60_000);

});
