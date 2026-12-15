import { sql } from 'kysely';
import type { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';

export async function createTimetableCampusReadersFixture(db: DatabaseService, passwordHash: string) {
  const fixture = await createClassPracticeFixture(db, { passwordHash });
  const { schoolId, owner, classId, termId, date, teacher, otherTeacher } = fixture;
  async function campus(name: string, code: string) {
    const row = await db.insertInto('institution_campuses').values({ school_id: schoolId, name, code, campus_type: 'branch',
      timezone: 'UTC', created_by: owner.id, updated_by: owner.id }).returning(['id', 'name']).executeTakeFirstOrThrow();
    const room = await db.insertInto('campus_spaces').values({ school_id: schoolId, campus_id: row.id, name: 'Room 101',
      code: 'ROOM-101', kind: 'classroom', created_by: owner.id, updated_by: owner.id }).returning('id').executeTakeFirstOrThrow();
    return { ...row, room: room.id };
  }
  const north = await campus('North Campus', 'NORTH'), south = await campus('South Campus', 'SOUTH'), privateCampus = await campus('Other Campus', 'OTHER');
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay() || 7;
  const otherClass = await db.insertInto('class_sections').values({ school_id: schoolId, academic_year: '2026-27',
    grade: '8', section: 'B' }).returning('id').executeTakeFirstOrThrow();
  await db.insertInto('class_campus_placements').values({ school_id: schoolId, class_section_id: classId, campus_id: south.id,
    effective_from: date, assigned_by: owner.id }).execute();
  const base = { term_id: termId, weekday, slot_type: 'activity' as const };
  const [first, second] = await db.insertInto('timetable_slots').values([
    { ...base, class_section_id: classId, teacher_user_id: teacher.id, period_number: 1,
      title: 'Room-linked workshop', starts_at: '09:00', ends_at: '09:45', space_id: north.room, room: 'Room 101' },
    { ...base, class_section_id: classId, teacher_user_id: teacher.id, period_number: 2,
      title: 'Class-campus workshop', starts_at: '10:00', ends_at: '10:45', room: '' },
    { ...base, class_section_id: otherClass.id, teacher_user_id: otherTeacher.id, period_number: 1,
      title: 'Unrelated private workshop', starts_at: '09:00', ends_at: '09:45', space_id: privateCampus.room, room: 'Room 101' },
  ]).returning(['id', 'period_number']).execute();
  const draft = (await sql<{ id: string }>`INSERT INTO schedule_versions(school_id,term_id,class_section_id,starts_on,ends_on,created_by)
    VALUES(${schoolId}::uuid,${termId}::uuid,${classId}::uuid,${date}::date,${date}::date,${owner.id}::uuid) RETURNING id`.execute(db)).rows[0]!;
  await sql`INSERT INTO schedule_periods(id,version_id,weekday,period_number,starts_at,ends_at,title,slot_type,space_id,teacher_user_id)
    VALUES(${first!.id}::uuid,${draft.id}::uuid,${weekday},1,'09:00','09:45','Unpublished room change','activity',${privateCampus.room}::uuid,${teacher.id}::uuid)`.execute(db);
  // Timetable viewing follows the fixture teacher's current class authority.
  await sql`UPDATE staff_responsibility_types SET capability_permissions=capability_permissions||ARRAY['timetable.view']::text[]
    WHERE id=${fixture.roleId}::uuid`.execute(db);
  return { ...fixture, north, south, privateCampus, first: first!.id, second: second!.id };
}

/** Synthetic school day with one physical lesson in North and one roomless lesson for a South class. */
export async function prepareCampusAttendanceWorkFixture(db: DatabaseService, f: Awaited<ReturnType<typeof createTimetableCampusReadersFixture>>) {
  const { schoolId, owner, teacher, termId, classId } = f;
  const subject = await db.insertInto('subjects').values({school_id:schoolId,name:'Attendance workshop',code:'ATT-WORK',short_name:'Workshop'})
    .returning('id').executeTakeFirstOrThrow();
  const timezone = new Date().getUTCHours() === 0 ? 'Asia/Kolkata' : 'UTC';
  await db.updateTable('schools').set({timezone,attendance_submission_cutoff:'00:00'}).where('id','=',schoolId).execute();
  await sql`UPDATE staff_responsibility_types SET capability_permissions=capability_permissions||ARRAY['attendance.view','attendance.record']
      WHERE id=${f.roleId}::uuid`.execute(db);
  await db.updateTable('timetable_slots').set({slot_type:'class',subject_id:subject.id,starts_at:'00:00',ends_at:'00:01'})
    .where('id','=',f.first).execute();
  await db.updateTable('timetable_slots').set({slot_type:'class',subject_id:subject.id,starts_at:'00:01',ends_at:'00:02'})
    .where('id','=',f.second).execute();
  await sql`INSERT INTO institution_operating_rules(school_id,updated_by,attendance_academic_mode,
      attendance_session_close_after_minutes)
    VALUES(${schoolId}::uuid,${owner.id}::uuid,'scheduled_session',0)
    ON CONFLICT(school_id) DO UPDATE SET attendance_academic_mode='scheduled_session',attendance_session_close_after_minutes=0`.execute(db);
  const fixtures = (await sql<{id:string;schedule_slot_id:string}>`
    INSERT INTO attendance_session_registers(school_id,class_section_id,term_id,subject_id,schedule_slot_id,
      session_date,period_number,starts_at,ends_at,title,room,scheduled_teacher_id)
    VALUES(${schoolId}::uuid,${classId}::uuid,${termId}::uuid,${subject.id}::uuid,${f.first}::uuid,
      ${f.date}::date,1,'00:00','00:01','North workshop','Room 101',${teacher.id}::uuid),
      (${schoolId}::uuid,${classId}::uuid,${termId}::uuid,${subject.id}::uuid,${f.second}::uuid,
      ${f.date}::date,2,'00:01','00:02','South workshop','',${teacher.id}::uuid)
    RETURNING id,schedule_slot_id`.execute(db)).rows;
  return {northSession:fixtures.find(row=>row.schedule_slot_id===f.first)!.id,southSession:fixtures.find(row=>row.schedule_slot_id===f.second)!.id};
}
