import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { createTimetableCampusReadersFixture } from './timetable-campus-readers.test-support.js';
import { createLearningOfferingFixture } from './learning-offerings.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/insights_campus_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();
const dateAfter = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
describe.runIf(enabled)('Campus filtering through authenticated Insights', () => {
  beforeAll(() => app.start(source), 30_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('scopes both Insights read models to dated placements and shows a truly empty campus', async () => {
    const f = await createLearningOfferingFixture(db), password = `Fixture-insights-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [f.owner.id, f.learner.actor.id]).execute();
    const owner = app.session(), member = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    await member.login(f.learner.actor.email, password, f.schoolId);
    const base = `/api/v1/schools/${f.schoolId}`, setup = `${base}/institution-setup`;
    const analytics = `${base}/analytics/principal/`, reviews = `${base}/principal-insights/`;
    const branch = (name: string, code: string) => owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', {
      name, code, campus_type: 'branch',
    });
    const north = await branch('North Campus', 'NORTH'), south = await branch('South Campus', 'SOUTH'), empty = await branch('Empty Campus', 'EMPTY');
    const term = await db.insertInto('academic_terms').values({
      school_id:f.schoolId, academic_year:'2026-27', name:'Insights fixture term',
      starts_on:dateAfter(-18), ends_on:dateAfter(28), attendance_threshold:'75', is_active:true,
    }).returning('id').executeTakeFirstOrThrow();

    async function cohort(section: string, campusId: string, personId: string, amount: number) {
      const classRow = await db.insertInto('class_sections').values({
        school_id:f.schoolId, academic_year:'2026-27', grade:'7', section,
      }).returning('id').executeTakeFirstOrThrow();
      await owner.json(`${setup}/classes/${classRow.id}/location/`, 'PATCH', {
        campus_id:campusId, effective_from:dateAfter(-10), expected_current_revision:null,
      });
      const student = await db.insertInto('students').values({
        school_id:f.schoolId, person_id:personId, admission_number:`I-${section}`,
      }).returning('id').executeTakeFirstOrThrow();
      await db.insertInto('enrollments').values({
        student_id:student.id, class_section_id:classRow.id, term_id:term.id, roll_number:1, enrolled_on:dateAfter(-16),
      }).execute();
      await db.insertInto('timetable_slots').values({
        class_section_id:classRow.id, term_id:term.id, weekday:1, period_number:1,
        starts_at:'09:00', ends_at:'10:00', slot_type:'class', title:'Class fixture',
      }).execute();
      await db.insertInto('fee_invoices').values({
        school_id:f.schoolId, student_id:student.id, reference:`INSIGHT-${section}`,
        description:'Fixture invoice', amount_paise:sql`${amount}::bigint`, due_on:dateAfter(-1), created_by:f.owner.id,
      }).execute();
      return classRow.id;
    }

    const northClass = await cohort('A',north.id,f.learner.id,1500);
    const southClass = await cohort('B',south.id,f.secondLearner.id,2200);
    const founder = await db.selectFrom('staff_profiles').select('id').where('school_id','=',f.schoolId)
      .where('user_id','=',f.owner.id).executeTakeFirstOrThrow();
    await owner.json(`${setup}/staff/${founder.id}/campus/`, 'POST', {
      campus_id:north.id, effective_from:dateAfter(-1), expected_current_revision:null,
    });

    expect(await owner.json(analytics)).toMatchObject({
      campus_id:null,institution:{ students:2, configured_classes:2, non_teaching_staff:1 },
    });
    expect(await owner.json(`${analytics}?campus_id=${north.id}`)).toMatchObject({
      campus_id:north.id,classes:[{id:northClass}],
      institution:{students:1,configured_classes:1,non_teaching_staff:1,classes:[{id:northClass}]},
      attendance:{classes:[{id:northClass}]},registers:{classes:[{id:northClass}]},
    });
    expect(await owner.json(`${analytics}?campus_id=${south.id}`)).toMatchObject({
      campus_id:south.id,classes:[{id:southClass}],institution:{students:1,non_teaching_staff:0},
    });
    expect(await owner.json(`${reviews}?campus_id=${south.id}`)).toMatchObject({
      campus_id:south.id, classes:[{id:southClass}],attendance:{classes:[{id:southClass}]},
      schedule:[{planned:1}],fees:[{balance_paise:2200}],
    });
    expect(await owner.json(`${analytics}?campus_id=${empty.id}`)).toMatchObject({
      campus_id:empty.id,classes:[],institution:{students:0,configured_classes:0,non_teaching_staff:0},
      registers:{classes:[],expected:0},
    });
    expect(await owner.json(`${reviews}?campus_id=${empty.id}`)).toMatchObject({
      campus_id:empty.id,classes:[],schedule:[],fees:[],learning:[],deadlines:[],
      attendance:{expected:0,recorded:0},followups:{awaiting:0,overdue:0},
    });
    expect((await owner.request(`${analytics}?campus_id=${north.id}&class_id=${southClass}`)).status).toBe(403);
    expect((await owner.request(`${reviews}?campus_id=${north.id}&class_section_id=${southClass}`)).status).toBe(403);
    for (const path of [analytics,reviews]) {
      expect((await owner.request(`${path}?campus_id=${randomUUID()}`)).status).toBe(422);
      expect((await member.request(`${path}?campus_id=${north.id}`)).status).toBe(403);
      expect((await app.session().request(path)).status).toBe(401);
    }
  }, 60_000);
  it('offers a current branch principal only their appointed aggregate dashboard', async () => {
    const password = `Scoped-insights-${randomUUID()}!`;
    const f = await createTimetableCampusReadersFixture(db, await hashPassword(password));
    const owner = app.session(), viewer = app.session(), other = app.session();
    await owner.login(f.owner.username, password, f.schoolId);
    await viewer.login(f.otherTeacher.username, password, f.schoolId);
    await other.login(f.teacher.username, password, f.schoolId);
    const root = `/api/v1/schools/${f.schoolId}`, staff = root + '/staff', analytics = root + '/analytics/campus/';
    const campus = (id: string) => analytics + '?campus_id=' + id;
    const periods = (id: string) => analytics + 'teaching-periods/?campus_id=' + id;
    const workspace = '/api/v1/workspace/?projection_only=1';
    const scope = await db.selectFrom('staff_profiles').select('id')
      .where('school_id', '=', f.schoolId).where('user_id', '=', f.otherTeacher.id).executeTakeFirstOrThrow();
    const roleInput = { name: 'Branch principal', context_kind: 'campus', permissions: ['insights.campus.view'] };
    expect((await owner.request(staff + '/access-roles/', 'POST', { ...roleInput, context_kind: 'building' })).status).toBe(400);
    expect((await viewer.request(campus(f.south.id))).status).toBe(403);
    const role = await owner.json<{ id: string }>(staff + '/access-roles/', 'POST', roleInput);
    const appoint = (id: string, starts_on: string) => owner.json<{ id: string }>(staff + '/role-assignments/', 'POST',
      { role_id: role.id, staff_profile_id: scope.id, scope_kind: 'campus', scope_id: id, starts_on });
    const current = await appoint(f.south.id, f.date);
    await appoint(f.privateCampus.id, dateAfter(2));
    const access = await viewer.json<{ areas: Array<{ key: string; surfaces: Array<{ key: string; href: string }> }> }>(workspace);
    const surfaces = access.areas.find(area => area.key === 'insights')?.surfaces ?? [];
    expect(surfaces.filter(surface => surface.key.startsWith('campus:'))).toMatchObject([{
      key: 'campus:' + f.south.id, href: '/areas/insights?scope=campus&campus_id=' + f.south.id,
    }]);
    expect(await viewer.json(periods(f.south.id))).toMatchObject({ school_id: f.schoolId,
      campus_id: f.south.id, teaching_periods: [{ id: f.termId, calendar_id: null }] });
    expect((await viewer.request(periods(f.north.id))).status).toBe(403);
    expect((await viewer.request(periods(f.south.id) + '&campus_id=' + f.south.id)).status).toBe(400);
    const result = await viewer.json(campus(f.south.id) + '&teaching_period_id=' + f.termId);
    expect(result).toMatchObject({ school_id: f.schoolId, campus_id: f.south.id, portal: 'campus',
      campuses: [{ id: f.south.id, name: f.south.name }], classes: [{ id: f.classId }],
      attendance: { classes: [{ id: f.classId }] }, institution: { classes: [{ id: f.classId }] },
      registers: { classes: [{ id: f.classId }] }, student: null, selected_student: null,
    });
    const unrelated = await db.selectFrom('class_sections').select('id').where('school_id', '=', f.schoolId)
      .where('id', '!=', f.classId).executeTakeFirstOrThrow();
    expect((await viewer.request(campus(f.south.id) + '&class_id=' + unrelated.id)).status).toBe(403);
    expect((await viewer.request(campus(f.south.id) + '&student_id=' + f.learner.id)).status).toBe(403);
    expect((await viewer.request(campus(f.north.id))).status).toBe(403);
    expect((await viewer.request(campus(f.privateCampus.id))).status).toBe(403);
    expect((await viewer.request(analytics)).status).toBe(400);
    expect((await other.request(campus(f.south.id))).status).toBe(403);
    expect((await viewer.request(root + '/analytics/principal/?campus_id=' + f.south.id)).status).toBe(403);
    expect((await viewer.request(root + '/principal-insights/?campus_id=' + f.south.id)).status).toBe(403);
    expect((await viewer.request(staff + '/access-roles/', 'POST', roleInput)).status).toBe(403);
    await owner.json(staff + '/responsibilities/' + current.id + '/revoke/', 'POST',
      { expected_revision: 1, reason: 'The synthetic appointment ended.' });
    expect((await viewer.request(campus(f.south.id))).status).toBe(403);
    expect((await viewer.request(periods(f.south.id))).status).toBe(403);
    expect((await viewer.request(campus(f.south.id) + '&teaching_period_id=' + f.termId)).status).toBe(403);
    const after = await viewer.json<typeof access>(workspace);
    expect(after.areas.flatMap(area => area.surfaces).some(surface => surface.key === 'campus:' + f.south.id)).toBe(false);
  }, 60_000);

});
