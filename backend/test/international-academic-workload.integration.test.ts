import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import type { Database } from '../src/database/types.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { createLearningOfferingFixture } from './learning-offerings.test-support.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true' && process.env.RUN_INTERNATIONAL_ACADEMIC_WORKLOAD === '1';
const databaseUrl = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/workload_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({
  dialect: new PostgresDialect({ pool: new Pool({ connectionString: databaseUrl, max: 3 }) }),
}) as DatabaseService;

let app = new IsolatedAppHttp();
const programmes = 12, coursesPerProgramme = 6, plansPerCourse = 2;
const catalogueId = () => ({ catalog_id: randomUUID(), command_id: randomUUID() });
type Saved = { id: string; revision: number };
type Plan = Saved & { offering_id: string; space_id: string; starts_on: string; starts_at: string; timezone: string };
type Course = Saved & { academic_context: { calendar_id: string; term_id: string; programme_id: string }; learner_count?: number };

describe.runIf(enabled)('International academic workload through ordinary authenticated routes', () => {
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('paginates mixed programmes and sites, retains catalogues and replays exact source commands', async () => {
    if (!process.env.ISOLATED_APP_HTTP_COMPILED_ROOT) throw new Error('Use an explicit isolated build.');
    await app.start(databaseUrl);
    process.env.INVITATION_EMAIL_ENABLED = 'false';
    const f = await createLearningOfferingFixture(db);
    const password = `Synthetic-Workload-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [f.owner.id, f.learner.actor.id]).execute();
    let owner = app.session();
    const learner = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    await learner.login(f.learner.actor.email, password, f.schoolId);
    const school = `/api/v1/schools/${f.schoolId}`;
    const topology = `${school}/institution-setup`;
    const learning = '/api/v1/learning/offerings/';
    const plansPath = `${school}/activities/plans`;
    const date = (days: number) => new Date(Date.parse(f.today + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);
    const day = date(4), year = f.today.slice(0, 4);
    const academicYear = `${year}-${String(Number(year) + 1).slice(-2)}`;
    const sites: { campus: Saved; room: Saved; timezone: string }[] = [];
    for (const [name, timezone, locale] of [
      ['London', 'Europe/London', 'en-GB'], ['Perth', 'Australia/Perth', 'en-AU'],
      ['New York', 'America/New_York', 'en-US'], ['Kathmandu', 'Asia/Kathmandu', 'en-GB'],
    ] as const) {
      const campus = await owner.json<Saved>(topology + '/campuses/', 'POST', {
        name, code: name.replaceAll(' ', '-'), campus_type: sites.length ? 'branch' : 'main', is_primary: !sites.length,
        timezone, format_locale: locale,
      });
      const room = await owner.json<Saved>(topology + '/spaces/', 'POST', {
        campus_id: campus.id, name: 'Seminar room', code: 'ROOM', kind: 'classroom',
      });
      sites.push({ campus, room, timezone });
    }
    const classReceipt = await owner.json<Saved>(school + '/catalog/classes/', 'POST', {
      ...catalogueId(), grade: 'Year 8', section: 'A', academic_year: academicYear,
    });
    const allCourses: Course[] = [], allPlans: Plan[] = [];
    let firstPlanRequest: object | undefined, firstCourseRequest: object | undefined;
    for (let index = 0; index < programmes; index++) {
      const code = `SCALE-${String(index + 1).padStart(2, '0')}`;
      const calendar = await owner.json<Saved>(school + '/catalog/calendars/', 'POST', { ...catalogueId(), name: `Calendar ${code}` });
      const term = await owner.json<Saved>(school + '/catalog/terms/', 'POST', {
        ...catalogueId(), calendar_id: calendar.id, period_kind: 'teaching', academic_year: academicYear,
        name: 'Semester I', starts_on: date(-14), ends_on: date(94), attendance_threshold: 85, is_active: true,
      });
      const programme = await owner.json<Saved>(learning + 'programmes/' + randomUUID() + '/', 'PUT', {
        request_id: randomUUID(), expected_revision: 0, code, name: `Programme ${code}`, award: 'Degree',
        department_id: null, default_calendar_id: calendar.id, terminology: { subject: `Unit ${code}` },
      });
      const subject = await owner.json<Saved>(school + '/catalog/subjects/', 'POST', {
        ...catalogueId(), code, name: `Study unit ${code}`, short_name: code, color: '#2563EB', icon: 'book-open',
      });
      for (let section = 0; section < coursesPerProgramme; section++) {
        const courseCode = `${code}-${section + 1}`;
        const body = { offering_id: randomUUID(), command_id: randomUUID(), name: `${courseCode} Seminar`,
          instructor: f.reference(f.instructor.person), participants: [f.reference(index % 2 === 0 ? f.learner.person : f.secondLearner.person)],
          starts_on: f.today, academic_context: { term_id: term.id, subject_id: subject.id,
            course_code: courseCode, credits: 4, programme_id: programme.id, programme_key: code },
        };
        firstCourseRequest ??= body;
        const course = await owner.json<Course>(learning, 'POST', body);
        expect(course.academic_context).toMatchObject({ programme_id: programme.id, calendar_id: calendar.id, term_id: term.id });
        allCourses.push(course);
        for (let slot = 0; slot < plansPerCourse; slot++) {
          const site = sites[(index + section + slot) % sites.length]!;
          const input = { idempotency_key: randomUUID(), title: `${courseCode} seminar ${slot + 1}`,
            purpose: 'teaching', timezone: site.timezone, starts_on: day, ends_on: day, recurrence: 'once',
            starts_at: slot ? '14:00' : '10:00', ends_at: slot ? '15:00' : '11:00',
            offering_id: course.id, lead_person_id: f.instructor.id, location_kind: 'on_campus', space_id: site.room.id,
          };
          firstPlanRequest ??= input;
          allPlans.push(await owner.json<Plan>(plansPath, 'POST', input));
        }
      }
    }
    const published = await owner.json<Plan>(plansPath + '/' + allPlans[0]!.id + '/publish', 'POST', {
      idempotency_key: randomUUID(), expected_revision: allPlans[0]!.revision,
    });
    const planRange = `${plansPath}?from=${day}&until=${day}`;
    const plans = await owner.json<{ items: Plan[]; total: number; total_pages: number }>(planRange);
    expect(plans.total).toBe(programmes * coursesPerProgramme * plansPerCourse);
    expect(plans.items).toHaveLength(25);
    const seen = new Set(plans.items.map(plan => plan.id));
    for (let page = 2; page <= plans.total_pages; page++) {
      const batch = await owner.json<typeof plans>(planRange + '&page=' + page);
      for (const plan of batch.items) { expect(seen.has(plan.id)).toBe(false); seen.add(plan.id); }
    }
    expect(seen).toEqual(new Set(allPlans.map(plan => plan.id)));
    for (const site of sites) {
      const scoped = await owner.json<typeof plans>(planRange + '&campus_id=' + site.campus.id);
      const expected = allPlans.filter(plan => plan.space_id === site.room.id);
      expect(scoped.total).toBe(expected.length);
      expect(scoped.items.every(plan => plan.space_id === site.room.id && plan.timezone === site.timezone)).toBe(true);
    }
    const courseList = learning + '?kind=course';
    const firstCourses = await owner.json<{ items: Course[]; has_more: boolean }>(courseList);
    expect(firstCourses.items).toHaveLength(10);
    expect(firstCourses.items.every(course => course.learner_count === 1)).toBe(true);
    const seenCourses = new Set(firstCourses.items.map(course => course.id));
    let hasMore = firstCourses.has_more;
    for (let page = 2; hasMore; page++) {
      const batch = await owner.json<typeof firstCourses>(courseList + '&page=' + page);
      for (const course of batch.items) { expect(seenCourses.has(course.id)).toBe(false); seenCourses.add(course.id); }
      hasMore = batch.has_more;
    }
    expect(seenCourses).toEqual(new Set(allCourses.map(course => course.id)));
    expect(await owner.json(courseList + '&search=SCALE-12-6')).toMatchObject({ items: [{ id: allCourses.at(-1)!.id }] });
    expect(await learner.json(courseList + '&search=SCALE-12-6')).toMatchObject({ items: [] });
    const enrolledCourse = await learner.json<Course>(learning + allCourses[0]!.id + '/');
    expect(enrolledCourse.id).toBe(allCourses[0]!.id);
    expect(enrolledCourse).not.toHaveProperty('learner_count');
    expect((await learner.request(learning + allCourses.at(-1)!.id + '/')).status).toBe(403);
    expect((await learner.request(planRange)).status).toBe(403);
    expect(await learner.json(plansPath + '/' + published.id)).toMatchObject({ id: published.id, can_edit: false });
    expect(await owner.json(learning, 'POST', firstCourseRequest)).toEqual({ ...allCourses[0], replayed: true });
    expect(await owner.json(plansPath, 'POST', firstPlanRequest)).toEqual(allPlans[0]);
    expect(await owner.json(plansPath + '/' + published.id)).toMatchObject({ id: published.id, revision: published.revision });
    expect(await owner.json(learning + 'programmes/')).toMatchObject({
      programmes: expect.arrayContaining([expect.objectContaining({ code: 'SCALE-12' })]),
    });

    const indexes = (await sql<{ tablename: string; indexname: string; indexdef: string }>`
      SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname=current_schema()
        AND tablename IN ('schedule_versions','schedule_periods','schedule_plan_people','schedule_plan_groups',
          'schedule_plan_supersessions','learning_offerings','learning_offering_teaching_assignments',
          'learning_offering_enrollments','learning_offering_academic_contexts')
      ORDER BY tablename,indexname`.execute(db)).rows;
    expect(indexes).toEqual(expect.arrayContaining([
      expect.objectContaining({ tablename: 'schedule_periods', indexdef: expect.stringContaining('(version_id, weekday, period_number)') }),
      expect.objectContaining({ tablename: 'learning_offerings', indexdef: expect.stringContaining('(school_id, state, name, id)') }),
    ]));
    // Restart only the isolated API. The fixture and PostgreSQL caches remain
    // in place, so the first sample is cold for this application instance.
    await app.stop();
    app = new IsolatedAppHttp();
    await app.start(databaseUrl);
    owner = app.session();
    await owner.login(f.owner.email, password, f.schoolId);

    const metrics = async () => {
      const response = await fetch(app.base + '/metrics');
      expect(response.ok).toBe(true);
      const count = /^thatcampus_database_query_duration_seconds_count (\d+)$/m.exec(await response.text());
      expect(count).not.toBeNull();
      return Number(count![1]);
    };
    const idle = await metrics();
    const samplingOverhead = (await metrics()) - idle;
    const sample = async (path: string) => {
      const before = await metrics(), started = performance.now();
      const response = await owner.request(path);
      expect(response.ok).toBe(true);
      const bytes = Buffer.byteLength(await response.text()), elapsedMs = performance.now() - started;
      return { ms: Number(elapsedMs.toFixed(1)), queries: (await metrics()) - before - samplingOverhead, bytes };
    };
    const endpoints = { firstPlanPage: planRange, firstCoursePage: courseList, programmeCatalogue: learning + 'programmes/',
      exactCourse: learning + allCourses[0]!.id + '/', exactPlan: plansPath + '/' + published.id };
    const measurements: Record<string, Awaited<ReturnType<typeof sample>>[]> = {};
    for (const [key, path] of Object.entries(endpoints)) {
      measurements[key] = [];
      for (let repeat = 0; repeat < 8; repeat++) measurements[key]!.push(await sample(path));
    }
    // Leave headroom for request-wide policy checks while catching per-record SQL reads.
    expect(Math.max(...measurements.firstPlanPage!.map(row => row.queries))).toBeLessThanOrEqual(30);
    expect(Math.max(...measurements.firstCoursePage!.map(row => row.queries))).toBeLessThanOrEqual(25);
    const receipt = {
      workload: { sites: sites.length, programmes, calendars: programmes, sameNamedPeriods: programmes,
        schoolClass: classReceipt.id ? 1 : 0, courses: allCourses.length, plans: allPlans.length, published: 1 },
      paging: { planPageSize: 25, planPages: plans.total_pages, coursePageSize: 10 },
      firstSample: "First call on a fresh isolated API after sign-in, with the PostgreSQL instance already running",
      samplingOverhead, indexes, measurements,
    };
    if (process.env.INTERNATIONAL_WORKLOAD_PROOF) await writeFile(process.env.INTERNATIONAL_WORKLOAD_PROOF, JSON.stringify(receipt, null, 2) + '\n');
  }, 180_000);
});
