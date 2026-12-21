import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { institutionLocalDate } from '../src/institution-activation/progressive-setup.contracts.js';
import { hashPassword } from '../src/auth/password.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { createLearningAssignmentFixture } from './learning-assignments.test-support.js';
import { createLearningOfferingFixture } from './learning-offerings.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/workspace_campus_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();
const dateAfter = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
type Workspace = {
  context: { campus_id?: string | null; time_zone?: string; operating_time_zone?: string; local_date?: string; campuses?: Array<{ id: string; name: string }> };
  generated_at: string;
  today: { agenda_included?: boolean; now: Array<{ title: string; time_zone?: string; local_date?: string; href?: string }>; next: Array<{ title: string; time_zone?: string; local_date?: string; href?: string }>; attention: { total: number } };
  work: { items: Array<{ id: string; href: string; source?: { id: string } }>; total: number; counts: { needs_me: number; waiting: number } };
};

describe.runIf(enabled)('Campus filtering through authenticated Today and Work', () => {
  beforeAll(() => app.start(source), 30_000);
  afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

  it('filters authorized schedules and repair work while retaining unlocated reports', async () => {
    const f = await createLearningOfferingFixture(db), password = `Fixture-workspace-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [f.owner.id, f.learner.actor.id]).execute();
    const owner = app.session(), reporter = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    await reporter.login(f.learner.actor.email, password, f.schoolId);
    const base = `/api/v1/schools/${f.schoolId}`, setup = `${base}/institution-setup`, facilities = `${base}/facilities`;
    async function branch(name: string, code: string) {
      const campus = await owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', { name, code, campus_type: 'branch' });
      const room = await owner.json<{ id: string }>(`${setup}/spaces/`, 'POST', { campus_id: campus.id, name: 'Room 101', code: 'ROOM', kind: 'classroom' });
      return { campus, room };
    }
    const north = await branch('North Campus', 'NORTH'), south = await branch('South Campus', 'SOUTH');
    const options = await owner.json<{ actor: { person_id: string } }>(`${facilities}/options`);
    await owner.json(`${facilities}/settings`, 'POST', {
      command_id: randomUUID(), expected_revision: 0, handler_person_id: options.actor.person_id, verifier_mode: 'reporter',
    });
    const repair = (problem: string, space?: string) => reporter.json<{ id: string }>(`${facilities}/repairs`, 'POST', {
      command_id: randomUUID(), expected_revision: 0, problem, urgent: false,
      ...(space ? { space_id: space } : { location_note: 'Unlinked fixture description' }),
    });
    const northRepair = await repair('North repair report', north.room.id);
    const southRepair = await repair('South repair report', south.room.id);
    const unlocated = await repair('Repair report without a linked room');

    const start = dateAfter(2);
    const plans = `${base}/activities/plans`;
    for (const [title, room, person] of [['North published session', north.room.id, f.learner.id],
      ['South published session', south.room.id, f.secondLearner.id]] as const) {
      const draft = await owner.json<{ id: string; revision: number }>(plans, 'POST', {
        idempotency_key: randomUUID(), title, purpose: 'meeting', timezone: 'UTC',
        starts_on: start, recurrence: 'once', starts_at: '09:00', ends_at: '10:00',
        space_id: room, person_ids: [person], location_kind: 'on_campus',
      });
      await owner.json(`${plans}/${draft.id}/publish`, 'POST', { idempotency_key: randomUUID(), expected_revision: draft.revision });
    }
    const api = '/api/v1/workspace/?projection_only=1';
    const scoped = (id: string) => `${api}&campus_id=${id}`;
    const titles = (value: Workspace) => value.today.next.map(item => item.title);
    const workIds = (value: Workspace) => value.work.items.map(item => item.source?.id);
    const all = await owner.json<Workspace>(api), northern = await owner.json<Workspace>(scoped(north.campus.id));
    const southern = await owner.json<Workspace>(scoped(south.campus.id));
    expect(all.context).toMatchObject({ campus_id: null, campuses: [{ id: north.campus.id }, { id: south.campus.id }] });
    expect(northern.context.campus_id).toBe(north.campus.id);
    const navigation = await owner.json<Workspace>(`${scoped(north.campus.id)}&view=navigation`);
    expect(navigation.today).toMatchObject({ agenda_included: false, now: [], next: [] });
    expect(navigation.work.counts).toEqual(northern.work.counts);
    expect(navigation.work.items.map(item => item.id).sort()).toEqual(northern.work.items.map(item => item.id).sort());

    expect(titles(all)).toEqual(expect.arrayContaining(['North published session', 'South published session']));
    expect(titles(northern)).toContain('North published session');
    expect(titles(northern)).not.toContain('South published session');
    expect(titles(southern)).toContain('South published session');
    expect(titles(southern)).not.toContain('North published session');
    expect(workIds(northern)).toEqual(expect.arrayContaining([northRepair.id, unlocated.id]));
    expect(workIds(northern)).not.toContain(southRepair.id);
    expect(workIds(southern)).toEqual(expect.arrayContaining([southRepair.id, unlocated.id]));
    expect(workIds(southern)).not.toContain(northRepair.id);
    expect(northern.today.attention.total).toBe(all.today.attention.total - 1);
    expect(southern.work.counts.needs_me).toBe(all.work.counts.needs_me - 1);
    const reporterSouth = await reporter.json<Workspace>(scoped(south.campus.id));
    expect(titles(reporterSouth)).not.toContain('South published session');
    expect((await owner.request(scoped(randomUUID()))).status).toBe(422);
    expect((await app.session().request(scoped(north.campus.id))).status).toBe(401);
  }, 60_000);
  it('projects the selected campus day and keeps each activity on its published clock', async () => {
    const f = await createLearningOfferingFixture(db), password = `Fixture-campus-clock-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) }).where('id', '=', f.owner.id).execute();
    const owner = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    const base = `/api/v1/schools/${f.schoolId}`, setup = `${base}/institution-setup`;
    const create = async (name: string, code: string, timezone: string) => {
      const campus = await owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', { name, code, campus_type: 'branch', timezone });
      const room = await owner.json<{ id: string }>(`${setup}/spaces/`, 'POST', { campus_id: campus.id, name: 'Seminar room', code: 'SEMINAR', kind: 'classroom' });
      return { ...campus, room: room.id, timezone };
    };
    const east = await create('Kiritimati Campus', 'EAST', 'Pacific/Kiritimati');
    const west = await create('Honolulu Campus', 'WEST', 'Pacific/Honolulu');
    const plans = `${base}/activities/plans`;
    const date = dateAfter(2);
    const draft = await owner.json<{ id: string; revision: number }>(plans, 'POST', {
      idempotency_key: randomUUID(), title: 'Helsinki seminar', purpose: 'meeting', timezone: 'Europe/Helsinki',
      starts_on: date, recurrence: 'once', starts_at: '09:00', ends_at: '10:00',
      space_id: east.room, person_ids: [f.learner.id], location_kind: 'on_campus',
    });
    await owner.json(`${plans}/${draft.id}/publish`, 'POST', { idempotency_key: randomUUID(), expected_revision: draft.revision });

    const route = '/api/v1/workspace/?projection_only=1';
    const all = await owner.json<Workspace>(route);
    const selected = (site: typeof east) => owner.json<Workspace>(`${route}&campus_id=${site.id}`);
    const [eastern, western] = await Promise.all([selected(east), selected(west)]);
    expect(eastern.context).toMatchObject({ campus_id: east.id, time_zone: 'UTC', operating_time_zone: east.timezone,
      local_date: institutionLocalDate(east.timezone, new Date(eastern.generated_at)) });
    expect(western.context).toMatchObject({ campus_id: west.id, time_zone: 'UTC', operating_time_zone: west.timezone,
      local_date: institutionLocalDate(west.timezone, new Date(western.generated_at)) });
    expect(eastern.context.local_date).not.toBe(western.context.local_date);
    expect(all.context).toMatchObject({ campus_id: null, time_zone: 'UTC', operating_time_zone: 'UTC',
      local_date: institutionLocalDate('UTC', new Date(all.generated_at)) });
    const agenda = eastern.today.next.find(item => item.title === 'Helsinki seminar');
    expect(agenda).toMatchObject({ time_zone: 'Europe/Helsinki', local_date: date, href: expect.stringContaining(`date=${date}`) });
    expect(western.today.next.find(item => item.title === 'Helsinki seminar')).toBeUndefined();
  }, 60_000);

  it('prepares an unplaced class on the selected campus day and projects the accepted clock', async () => {
    const password = `Fixture-retained-clock-${randomUUID()}!`;
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const owner = app.session(), learner = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    await learner.login(f.learner.actor.email, password, f.schoolId);
    const now = new Date(), starts = new Date(+now + 10 * 60_000), ends = new Date(+now + 20 * 60_000);
    const zones = [
      ['Pacific/Kiritimati', 'Pacific/Honolulu'],
      ['Pacific/Auckland', 'Pacific/Pago_Pago'],
    ] as const;
    const pair = zones.find(([eastZone, westZone]) => institutionLocalDate(eastZone, now) !== institutionLocalDate(westZone, now)
      && [eastZone, westZone].every(zone => institutionLocalDate(zone, now) === institutionLocalDate(zone, ends)));
    expect(pair, 'Choose two different operating days with time left to publish').toBeDefined();
    const [northZone, southZone] = pair!;
    const wallClock = new Intl.DateTimeFormat('en-GB', { timeZone: southZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    await db.updateTable('schools').set({ timezone: northZone }).where('id', '=', f.schoolId).execute();
    const setup = `/api/v1/schools/${f.schoolId}/institution-setup`;
    const west = await owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', {
      name: 'Honolulu Campus', code: 'WEST', campus_type: 'branch', timezone: southZone,
    });
    const room = await owner.json<{ id: string }>(`${setup}/spaces/`, 'POST', {
      campus_id: west.id, name: 'West learning studio', code: 'WEST-LAB', kind: 'classroom',
    });
    const date = institutionLocalDate(southZone, now);
    const dayPlan = '/api/v1/day-plans/';
    const command = () => ({ school_id: f.schoolId, idempotency_key: randomUUID() });
    const east = await owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', {
      name: 'East campus', code: 'EAST', campus_type: 'branch', timezone: northZone,
    });
    const input = { date, class_section_id: f.classId };
    const legacy = await owner.request(dayPlan, 'POST', { ...command(), ...input });
    expect(legacy.status).toBe(400);
    expect(await legacy.text()).toContain('Past day plans are read-only');
    expect((await owner.request(dayPlan, 'POST', {
      ...command(), ...input, planning_campus_id: randomUUID(),
    })).status).toBe(400);
    const intended = { ...command(), ...input, planning_campus_id: west.id };
    const draft = await owner.json<{ id: string; revision: number }>(dayPlan, 'POST', intended);
    expect(await owner.json(dayPlan, 'POST', intended)).toEqual(draft);
    expect((await owner.request(dayPlan, 'POST', {
      ...command(), ...input, planning_campus_id: east.id,
    })).status).toBe(409);
    expect((await learner.request(dayPlan, 'POST', { ...intended, ...command() })).status).toBe(403);
    const read = `${dayPlan}${draft.id}/?school_id=${f.schoolId}`;
    const expectedClock = {
      timezone: southZone, campus_id: west.id,
      starts_at: new Date(Math.floor(+starts / 60000) * 60000).toISOString(),
      ends_at: new Date(Math.floor(+ends / 60000) * 60000).toISOString(),
    };
    expect(await owner.json(read)).toMatchObject({
      planning_campus_id: west.id, context: { today: date, timezone: southZone, class_campus_id: null },
    });
    const period = { period_number: 1, starts_at: wallClock.format(starts), ends_at: wallClock.format(ends), title: 'West studio session',
      slot_type: 'class', room: '', teacher_user_id: f.teacher.id, cancelled: false, materials: [] };
    const saved = await owner.json<{ revision: number }>(`${dayPlan}${draft.id}/save/`, 'POST', {
      ...command(), expected_revision: draft.revision, reason: 'Location and verified time window', notice: '',
      periods: [period],
    });
    expect(await owner.json(read)).toMatchObject({ periods: [{ operating_clock: expectedClock }] });
    const placed = await owner.json<{ revision: number }>(`${dayPlan}${draft.id}/save/`, 'POST', {
      ...command(), expected_revision: saved.revision, reason: 'Use the booked studio', notice: '',
      periods: [{ ...period, space_id: room.id, room: 'West learning studio' }],
    });
    await owner.json(`${dayPlan}${draft.id}/publish/`, 'POST', { ...command(), expected_revision: placed.revision });
    expect(await owner.json(read)).toMatchObject({ published_periods: [{ operating_clock: expectedClock }] });
    const route = '/api/v1/workspace/?projection_only=1';
    const [all, selected] = await Promise.all([
      learner.json<Workspace>(route), learner.json<Workspace>(`${route}&campus_id=${west.id}`),
    ]);
    expect(all.context.local_date).not.toBe(date);
    expect(selected.context).toMatchObject({ time_zone: northZone, operating_time_zone: southZone, local_date: date });
    const item = expect.objectContaining({ title: 'West studio session', time_zone: southZone, local_date: date,
      href: expect.stringContaining(`date=${date}`) });
    expect([...selected.today.now, ...selected.today.next]).toContainEqual(item);
    expect([...all.today.now, ...all.today.next]).toContainEqual(item);
  }, 60_000);

  it('filters assignment submissions and reviews by the current class placement without changing exact access', async () => {
    const fixture = await createLearningAssignmentFixture(db), password = `Fixture-class-work-${randomUUID()}!`;
    const assignment = await fixture.publish();
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [fixture.owner.id, fixture.learner.actor.id, fixture.teacher.id]).execute();
    const owner = app.session(), learner = app.session(), teacher = app.session();
    await owner.login(fixture.owner.email, password, fixture.schoolId);
    await learner.login(fixture.learner.actor.email, password, fixture.schoolId);
    await teacher.login(fixture.teacher.email, password, fixture.schoolId);
    const setup = `/api/v1/schools/${fixture.schoolId}/institution-setup`;
    const branch = (name: string, code: string) => owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', { name, code, campus_type: 'branch' });
    const north = await branch('North Campus', 'NORTH'), south = await branch('South Campus', 'SOUTH');
    const scopedWork = async (session: typeof learner, campus?: string) => {
      const { work } = await session.json<Workspace>(`/api/v1/workspace/?projection_only=1${campus ? `&campus_id=${campus}` : ''}`);
      return work.items.find(item => new URLSearchParams(item.href.split('?')[1]).get('assignment') === assignment.assignment_id);
    };
    const unlocated = await scopedWork(learner, south.id);
    expect(unlocated).toBeDefined();

    const location = `${setup}/classes/${fixture.classId}/location/`;
    const northPlacement = await owner.json<{ revision: number }>(location, 'PATCH', {
      campus_id: north.id, effective_from: dateAfter(-1), expected_current_revision: null,
    });
    await owner.json(location, 'PATCH', {
      campus_id: south.id, effective_from: dateAfter(2), expected_current_revision: northPlacement.revision,
    });
    expect(await scopedWork(learner, north.id)).toMatchObject({ href: unlocated!.href });
    expect(await scopedWork(learner, south.id)).toBeUndefined();
    expect(await scopedWork(learner)).toMatchObject({ href: unlocated!.href });
    const exact = `/api/v1/learning/assignments/${assignment.assignment_id}/work/${fixture.learner.id}/`;
    expect((await learner.request(exact)).status).toBe(200);

    await fixture.assignments.saveWork(fixture.learner.actor, assignment.assignment_id, fixture.learner.id, {
      command_id: randomUUID(), expected_revision: 0, body: 'Synthetic assignment response',
    });
    await fixture.assignments.submit(fixture.learner.actor, assignment.assignment_id, fixture.learner.id, {
      command_id: randomUUID(), expected_revision: 1, attempt_id: randomUUID(),
    });
    expect(await scopedWork(teacher, north.id)).toBeDefined();
    expect(await scopedWork(teacher, south.id)).toBeUndefined();
    expect(await scopedWork(learner, north.id)).toBeDefined();
    expect(await scopedWork(learner, south.id)).toBeUndefined();
    expect((await teacher.request(exact)).status).toBe(200);
  }, 60_000);

  it('anchors a repair to its reported room when linked equipment moves to a sibling campus', async () => {
    const fixture = await createLearningOfferingFixture(db), password = `Fixture-repair-location-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) }).where('id', '=', fixture.owner.id).execute();
    const owner = app.session();
    await owner.login(fixture.owner.email, password, fixture.schoolId);
    const base = `/api/v1/schools/${fixture.schoolId}`, setup = `${base}/institution-setup`, facilities = `${base}/facilities`;
    const campus = (name: string, code: string) => owner.json<{ id: string }>(`${setup}/campuses/`, 'POST', { name, code, campus_type: 'branch' });
    const north = await campus('North Campus', 'NORTH'), south = await campus('South Campus', 'SOUTH');
    const room = await owner.json<{ id: string }>(`${setup}/spaces/`, 'POST', {
      campus_id: north.id, name: 'Room 101', code: 'ROOM', kind: 'classroom',
    });
    const type = await owner.json<{ id: string }>(`${setup}/resource-types/`, 'POST', {
      code: 'PROJECTOR', name: 'Projector', category: 'display', tracking_mode: 'individual', unit_label: 'items',
    });
    const item = { resource_type_id: type.id, name: 'Lab projector', asset_tag: 'BRANCH-MOVE' };
    const holding = await owner.json<{ id: string; revision: number }>(`${setup}/assets/`, 'POST', {
      ...item, campus_id: north.id, space_id: room.id,
    });
    const { actor } = await owner.json<{ actor: { person_id: string } }>(`${facilities}/options`);
    await owner.json(`${facilities}/settings`, 'POST', {
      command_id: randomUUID(), expected_revision: 0, handler_person_id: actor.person_id, verifier_mode: 'reporter',
    });
    const report = (problem: string, space_id?: string) => owner.json<{ id: string }>(`${facilities}/repairs`, 'POST', {
      command_id: randomUUID(), expected_revision: 0, problem, holding_id: holding.id, ...(space_id ? { space_id } : {}),
    });
    const roomReport = await report('Projector mount bent in Room 101', room.id);
    const itemReport = await report('Projector power button sticks');
    await owner.json(`${setup}/assets/${holding.id}/`, 'PATCH', {
      ...item, campus_id: south.id, space_id: null, expected_revision: holding.revision,
    });

    for (const [branch, expected, sibling] of [[north, roomReport, itemReport], [south, itemReport, roomReport]] as const) {
      const repairs = await owner.json(`${facilities}/workspace?campus_id=${branch.id}`);
      expect(repairs).toMatchObject({ repairs: [{ id: expected.id }], pagination: { total: 1 }, totals: { open: 1 } });
      const workspace = await owner.json<Workspace>(`/api/v1/workspace/?projection_only=1&campus_id=${branch.id}`);
      const workIds = workspace.work.items.map(item => item.source?.id);
      expect(workIds).toContain(expected.id);
      expect(workIds).not.toContain(sibling.id);
    }
  }, 60_000);

  it('keeps unlocated attendance work and filters positioned reviews without changing exact source access', async () => {
    const f = await createLearningOfferingFixture(db), password = `Fixture-review-workspace-${randomUUID()}!`;
    await db.updateTable('users').set({ password_hash: await hashPassword(password) })
      .where('id', 'in', [f.owner.id, f.learner.actor.id]).execute();
    const owner = app.session(), learner = app.session();
    await owner.login(f.owner.email, password, f.schoolId);
    await learner.login(f.learner.actor.email, password, f.schoolId);
    const base = `/api/v1/schools/${f.schoolId}`, setup = base + '/institution-setup', schedule = base + '/activities';
    const north = await owner.json<{id: string}>(setup + '/campuses/', 'POST', { name: 'North Review', code: 'NORTH', campus_type: 'main' });
    const south = await owner.json<{id: string}>(setup + '/campuses/', 'POST', { name: 'South Review', code: 'SOUTH', campus_type: 'branch' });
    const room = await owner.json<{id: string}>(setup + '/spaces/', 'POST', { name: 'Review Room', code: 'ROOM', kind: 'classroom', campus_id: north.id });
    const actor = await owner.json<{ actor: { person_id: string } }>(base + '/facilities/options');
    const date = dateAfter(0);
    const pending = async (title: string, person: string, space?: string) => {
      const plans = schedule + '/plans';
      const draft = await owner.json<{ id: string; revision: number }>(plans, 'POST', {
        idempotency_key: randomUUID(), title, purpose: 'training', timezone: 'UTC', starts_on: date,
        recurrence: 'once', starts_at: '00:00', ends_at: '23:59', person_ids: [person], attendance_mode: 'roll_call',
        recorder_person_id: actor.actor.person_id, reviewer_person_id: actor.actor.person_id,
        ...(space ? { location_kind: 'on_campus', space_id: space } : {}),
      });
      await owner.json(plans + '/' + draft.id + '/publish', 'POST', { idempotency_key: randomUUID(), expected_revision: draft.revision });
      const occurrences = await owner.json<{ items: Array<{ id: string; plan_version_id: string }> }>(schedule + '/occurrences?from=' + date + '&until=' + date);
      const occurrence = occurrences.items.find(item => item.plan_version_id === draft.id)!;
      const { register } = await owner.json<{ register: { id: string; revision: number } }>(schedule + '/registers/for-occurrence/' + occurrence.id);
      const path = schedule + '/registers/' + register.id;
      await owner.json(path + '/submit', 'POST', { expected_revision: register.revision, records: [{ person_id: person, status: 'present' }] });
      return { path, workId: 'activity-attendance-review:' + register.id };
    };
    const located = await pending('North activity review', f.learner.id, room.id);
    const unlocated = await pending('Activity without a linked place', f.secondLearner.id);
    const scoped = (id: string) => '/api/v1/workspace/?projection_only=1&campus_id=' + id;
    const northView = await owner.json<Workspace>(scoped(north.id)), southView = await owner.json<Workspace>(scoped(south.id));
    const workIds = (view: Workspace) => view.work.items.map(item => item.id);
    expect(workIds(northView)).toEqual(expect.arrayContaining([located.workId, unlocated.workId]));
    expect(workIds(southView)).toContain(unlocated.workId);
    expect(workIds(southView)).not.toContain(located.workId);
    expect(northView.today.attention.total).toBe(southView.today.attention.total + 1);
    expect(workIds(await learner.json<Workspace>(scoped(north.id)))).not.toContain(located.workId);
    const review = await owner.json<{ register: { revision: number }; capabilities: { can_finalize: boolean } }>(located.path);
    expect(review.capabilities.can_finalize).toBe(true);
    await owner.json(located.path + '/finalize', 'POST', { expected_revision: review.register.revision });
    const completedView = await owner.json<Workspace & { work: { completed: Array<{ id: string; status_label: string }> } }>(scoped(north.id));
    expect(workIds(completedView)).not.toContain(located.workId);
    expect(completedView.work.completed).toContainEqual(expect.objectContaining({ id: located.workId.replace('review:', 'submitted:'), status_label: 'Submitted' }));
    const learnerView = await learner.json<{ work: { completed: Array<{ id: string }> } }>(scoped(north.id));
    expect(learnerView.work.completed.map(item => item.id)).not.toContain(located.workId.replace('review:', 'submitted:'));
  }, 60_000);

});
