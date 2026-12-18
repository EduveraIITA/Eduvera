import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import type { Database } from '../src/database/types.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
// No default dist fallback. IsolatedAppHttp also validates the explicit current
// temporary build's path before it imports AppModule or starts its loopback API.
const compiledRoot = process.env.ACADEMIC_CATALOGUE_HTTP_COMPILED_ROOT
  ?? process.env.VISIT_ONBOARDING_HTTP_COMPILED_ROOT;
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL)
  : 'postgresql://invalid.invalid/catalogue_http_unused_test';
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 2 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp();
afterAll(async () => { await app.stop(); await db.destroy(); }, 10_000);

type ClassRow = { id: string; school_id: string; revision: number; academic_year: string; grade: string; section: string; board: string; room_number: string };
type Confirmation = { handler: string; school_id: string; kind: string; source_id: string; command_id: string; state: string; expected_revision: number; result: ClassRow };

describe.skipIf(!enabled)('academic catalogue recovery through the current compiled ordinary HTTP application', () => {
  beforeAll(async () => {
    try {
      if (!compiledRoot) throw new Error('An explicit ACADEMIC_CATALOGUE_HTTP_COMPILED_ROOT or VISIT_ONBOARDING_HTTP_COMPILED_ROOT is required; normal dist startup is forbidden.');
      await app.start(source, { compiledRoot, publicUrl: 'https://catalogue-http.example.test' });
    } catch (cause) {
      // Vitest's JSON reporter can omit suite-hook errors. Retain the failing
      // startup phase in the runner log as well, without any connection URL.
      const failure = `${cause instanceof Error ? cause.stack ?? cause.message : String(cause)}\n${app.failureDiagnostics()}`
        .replaceAll(source, '<owned isolated database URL>')
        .replace(/postgres(?:ql)?:\/\/[^\s"'<>)]*/gu, '<redacted PostgreSQL URL>').slice(-12_000);
      const message = `Academic catalogue compiled HTTP startup failed:\n${failure}`;
      process.stderr.write(`${message}\n`);
      throw new Error(message);
    }
  }, 30_000);

  it('makes a first protected recipient eligible on the campus date even when PostgreSQL is already on the next day', async () => {
    const suffix = randomUUID(), password = `Care-${randomUUID()}!`;
    const account = await db.insertInto('users').values({
      username: `care-date-${suffix}`, email: `care-date-${suffix}@example.test`,
      password_hash: await hashPassword(password), first_name: 'Synthetic', last_name: 'Founder', role: 'admin',
    }).returning(['id', 'email', 'first_name', 'last_name']).executeTakeFirstOrThrow();
    const core = new CampusModelCoreService(db, new ExecutionDataPlaneScope());
    const { school, clock } = await db.transaction().execute(async tx => {
      await sql`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`.execute(tx);
      const school = await new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, account, 'Pacific/Pago_Pago');
      const clock = (await sql<{ server_date: string; campus_date: string }>`SELECT CURRENT_DATE::text AS server_date,
        (CURRENT_TIMESTAMP AT TIME ZONE 'Pacific/Pago_Pago')::date::text AS campus_date`.execute(tx)).rows[0]!;
      return { school, clock };
    });
    expect(clock.server_date > clock.campus_date).toBe(true);
    const founder = app.session();
    await founder.login(account.email, password, school);
    const care = `/api/v1/schools/${school}/restricted-care`;
    expect(await founder.json(`${care}/workspace/`)).toMatchObject({
      routes: { primary: 1 }, team: [expect.objectContaining({ user_id: account.id, valid_from: clock.campus_date })],
    });
    await founder.json(`${care}/team-assignments/`, 'POST', {
      user_id: account.id, role_kind: 'designated_lead', route_kind: 'primary', valid_from: clock.campus_date, valid_until: null,
    });
    expect(await founder.json(`${care}/workspace/`)).toMatchObject({
      routes: { primary: 1 }, team: [expect.any(Object), expect.any(Object)],
    });
  }, 30_000);

  it('sets up a selected class in its teaching calendar through authenticated Attendance setup', async () => {
    const suffix = randomUUID(), password = `Calendar-${randomUUID()}!`;
    const account = await db.insertInto('users').values({
      username: `calendar-${suffix}`, email: `calendar-${suffix}@example.test`,
      password_hash: await hashPassword(password), first_name: 'Calendar', last_name: 'Founder', role: 'admin',
    }).returning(['id', 'email', 'first_name', 'last_name']).executeTakeFirstOrThrow();
    const core = new CampusModelCoreService(db, new ExecutionDataPlaneScope());
    const school = await db.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, account, 'UTC'));
    const founder = app.session();
    await founder.login(account.email, password, school);
    const claim = () => ({ catalog_id:randomUUID(), command_id:randomUUID() });
    const catalogue = `/api/v1/schools/${school}/catalog`;
    const calendar = await founder.json<{id:string}>(catalogue + '/calendars/', 'POST', { ...claim(), name:'Degree calendar' });
    const today = new Date().toISOString().slice(0, 10);
    const baseTerm = { name:'Semester one', academic_year:'2026-27', starts_on:today,
      ends_on:new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0,10) };
    const term = await founder.json<{id:string}>(catalogue + '/terms/', 'POST', {
      ...claim(), ...baseTerm, calendar_id:calendar.id, period_kind:'teaching',
    });
    const intake = await founder.json<{id:string}>(catalogue + '/terms/', 'POST', {
      ...claim(), ...baseTerm, name:'Degree intake', calendar_id:calendar.id, period_kind:'intake',
    });
    const legacy = await founder.json<{id:string}>(catalogue + '/terms/', 'POST', baseTerm);
    const group = await founder.json<{id:string}>(catalogue + '/classes/', 'POST', {
      ...claim(), calendar_id:calendar.id, academic_year:baseTerm.academic_year, grade:'Civil Eng', section:'A',
      planning_term_id:term.id,
    });
    const campus = await founder.json<{id:string}>(`/api/v1/schools/${school}/institution-setup/campuses/`, 'POST', {
      name:'Engineering campus', code:'ENG', campus_type:'main',
    });
    const windows = `/api/v1/schools/${school}/campus-term-windows`;
    expect((await founder.request(`${windows}/${intake.id}/${campus.id}`)).status).toBe(404);
    expect((await founder.request(`${windows}/${term.id}/${campus.id}`)).status).toBe(200);
    expect(await founder.json(`/api/v1/schools/${school}/administration/`)).toMatchObject({
      terms:[{ id:legacy.id, calendar_id:null }], classes:[],
      named_academics:{terms:expect.arrayContaining([expect.objectContaining({ id:term.id, calendar_id:calendar.id })]), classes:[{id:group.id}]},
    });
    const body = { existing_class_id: group.id, participant_names: ['Synthetic Learner'],
      responsible: { kind: 'current_user', self_teaches: true },
      session: { starts_at: '09:00', ends_at: '10:00', weekdays: [1, 2, 3, 4, 5, 6, 7] } };
    const path = `/api/v1/schools/${school}/get-started/attendance/`;
    expect(await founder.json(path, 'POST', body)).toMatchObject({
      resources: { class_section_id: group.id, term_id: term.id },
      destination: `/areas/attendance/registers?class_section_id=${group.id}&date=${today}`,
    });
    expect(await founder.json(path, 'POST', body)).toMatchObject({
      resources: { class_section_id: group.id, term_id: term.id },
      created: { group: false, participants: 0, assignment: false, sessions: 0 },
    });
    expect(await db.selectFrom('enrollments').select('term_id').where('class_section_id', '=', group.id).execute())
      .toEqual([{ term_id: term.id }]);
  }, 30_000);

  it('lets a fresh founder prepare a year, activate a legacy term, review attendance and enroll learners', async () => {
    const suffix = randomUUID(), password = `Beta-${randomUUID()}!`;
    const account = await db.insertInto('users').values({
      username: `beta-founder-${suffix}`, email: `beta-founder-${suffix}@example.test`,
      password_hash: await hashPassword(password), first_name: '', last_name: '', role: 'admin',
    }).returning(['id', 'email', 'first_name', 'last_name']).executeTakeFirstOrThrow();
    const core = new CampusModelCoreService(db, new ExecutionDataPlaneScope());
    const school = await db.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, account, 'UTC'));
    const work = await db.selectFrom('staff_profiles').select(['person_id', 'status', 'staff_kind', 'employment_type'])
      .where('school_id', '=', school).where('user_id', '=', account.id).executeTakeFirstOrThrow();
    expect(work).toMatchObject({ status: 'active', staff_kind: 'non_teaching', employment_type: 'unspecified' });
    const founder = app.session();
    await founder.login(account.email, password, school);
    const root = `/api/v1/schools/${school}`;
    const careWorkspace = await founder.json<{ team: { id: string; status: string; revision: number; user_id: string }[] }>(`${root}/restricted-care/workspace/`);
    for (const assignment of careWorkspace.team.filter(item => item.status === 'active')) {
      expect(assignment.user_id).toBe(account.id);
      await founder.json(`${root}/restricted-care/team-assignments/${assignment.id}/revoke/`, 'POST', {
        expected_revision: assignment.revision, reason: 'Exercise the unconfigured intake path in this synthetic workspace.',
      });
    }
    const concern = {
      command_id: randomUUID(), student_id: null, intake_route: 'primary', source_kind: 'staff_observation', urgency: 'priority',
      concern_category: 'physical_safety', safety_state: 'unknown', ordinary_handler_involved: false, observed_at: null,
      details: 'Synthetic protected record for the account display-name check.',
    };
    const unrouted = await founder.request(`${root}/restricted-care/cases/`, 'POST', concern);
    expect(unrouted.status).toBe(409);
    expect(await unrouted.json()).toMatchObject({ error: { fields: { care_command_refused: { reason: 'route_unavailable', receipt_state: 'absent' } } } });
    expect(await founder.json(`${root}/restricted-care/workspace/`)).toMatchObject({ routes: { primary: 0 }, cases: [] });
    await founder.json(`${root}/restricted-care/team-assignments/`, 'POST', {
      user_id: account.id, role_kind: 'designated_lead', route_kind: 'primary',
      valid_from: new Date().toISOString().slice(0, 10), valid_until: null,
    });
    const care = await founder.json<{ id: string }>(`${root}/restricted-care/cases/`, 'POST', { ...concern, command_id: randomUUID() });
    expect(await founder.json(`${root}/restricted-care/workspace/`)).toMatchObject({
      routes: { primary: 1 }, cases: [expect.objectContaining({ id: care.id, owner_name: 'Case owner' })],
    });
    expect(await founder.json(`${root}/restricted-care/cases/${care.id}/`)).toMatchObject({
      case: { owner_name: 'Case owner' }, audits: [expect.objectContaining({ actor_name: 'Campus team member' })],
    });
    await founder.json('/api/v1/auth/profile/details/', 'PATCH', {
      expected_revision: 0, client_request_id: randomUUID(), name: 'Jordan Taylor',
      expected_first_name: '', expected_last_name: '', education_background: '', contact_phone: '',
    });
    expect(await db.selectFrom('school_people').select('first_name').where('id', '=', work.person_id).executeTakeFirst()).toEqual({ first_name: 'Jordan Taylor' });
    expect(await founder.json(`${root}/people/participants?search=Jordan%20Taylor`)).toMatchObject({
      results: [expect.objectContaining({ id: work.person_id, label: 'Jordan Taylor' })],
    });
    expect(await founder.json(`${root}/restricted-care/cases/${care.id}/`)).toMatchObject({
      case: { owner_name: 'Jordan Taylor' }, audits: [expect.objectContaining({ actor_name: 'Jordan Taylor' })],
    });
    await founder.json(`${root}/facilities/settings`, 'POST', {
      command_id: randomUUID(), expected_revision: 0, handler_person_id: work.person_id, verifier_mode: 'reporter',
    });
    const repair = await founder.json<{ id: string }>(`${root}/facilities/repairs`, 'POST', {
      command_id: randomUUID(), expected_revision: 0, problem: 'Synthetic broken window latch', location_note: 'Study room', urgent: false,
    });
    expect(await founder.json(`${root}/facilities/repairs/${repair.id}`)).toMatchObject({
      handler: { id: work.person_id, label: 'Jordan Taylor' }, history: [expect.objectContaining({ actor_label: 'Jordan Taylor' })],
    });
    expect(await founder.json(`/api/v1/schools/${school}/academic-reports/policies/`, 'POST', {
      name: 'Beta grading', code: 'BETA', idempotency_key: randomUUID(),
      configuration: { result_format: 'percentage', bands: [
        { code: 'P', label: 'Pass', minimum_percentage: 0, maximum_percentage: 100, passed: true },
      ] },
    })).toMatchObject({ status: 'draft', name: 'Beta grading' });

    const today = new Date(), date = (days: number) => new Date(today.getTime() + days * 86400000).toISOString().slice(0, 10);
    const before = `${today.getUTCFullYear()}–${String(today.getUTCFullYear() + 1).slice(-2)}`;
    const nextYear = today.getUTCFullYear() + 1, next = `${nextYear}–${String(nextYear + 1).slice(-2)}`;
    const prepare = { school_id: school, idempotency_key: randomUUID(), academic_year: next,
      terms: [{ name: 'Prepared term', starts_on: date(85), ends_on: date(115) }] };
    const prepared = await founder.json<{ term_id: string }>('/api/v1/schedule-planning/years', 'POST', prepare);
    expect(await db.selectFrom('academic_terms').select(['academic_year', 'is_active']).where('id', '=', prepared.term_id).executeTakeFirst())
      .toEqual({ academic_year: next.replace('–', '-'), is_active: false });
    const legacy = await db.insertInto('academic_terms').values({
      school_id: school, academic_year: before, name: 'Term 1', starts_on: date(-7), ends_on: date(45),
      attendance_threshold: '85.00', is_active: false,
    }).returning(['id', 'revision']).executeTakeFirstOrThrow();
    const classId = randomUUID();
    const catalogue = `/api/v1/schools/${school}/catalog`;
    expect(await founder.json(`${catalogue}/classes/`, 'POST', { academic_year: before.replace('–', '-'), grade: '7', section: 'A',
      catalog_id: classId, command_id: randomUUID() })).toMatchObject({ id: classId, academic_year: before });
    expect(await founder.json(`${catalogue}/terms/${legacy.id}/`, 'PATCH', {
      academic_year: before.replace('–', '-'), name: 'Term 1', starts_on: date(-7), ends_on: date(45),
      is_active: true, expected_revision: legacy.revision, catalog_id: legacy.id, command_id: randomUUID(),
    })).toMatchObject({ academic_year: before, is_active: true });

    const scope = await founder.json<{ authority: { capabilities: string[] }; register_navigation: { all: boolean } }>('/api/v1/attendance/workspace?surface=thresholds');
    expect(scope.authority.capabilities).toContain('attendance.thresholds.view');
    expect(scope.register_navigation.all).toBe(false);
    expect((await founder.request('/api/v1/attendance/workspace?surface=registers')).status).toBe(403);
    expect(await founder.json(`/api/v1/people/enrollment-options?school_id=${school}`))
      .toMatchObject({ results: [expect.objectContaining({ class_section_id: classId, term_id: legacy.id })] });
    const roster = { school_id: school, class_section_id: classId, term_id: legacy.id, enrolled_on: date(0) };
    const person = await db.insertInto('school_people').values({ school_id: school, first_name: 'Existing learner' }).returning(['id','revision']).executeTakeFirstOrThrow();
    for (const details of [
      { first_name: 'New learner', admission_number: 'BETA-001', roll_number: 1 },
      { person: { id: person.id, expected_revision: person.revision }, admission_number: 'BETA-002', roll_number: 2 },
    ]) {
      const result = await founder.json<{ id: string }>('/api/v1/people/enrollment-reviews', 'POST', { ...roster, ...details });
      expect((await founder.request(`/api/v1/people/enrollment-reviews/${result.id}/commit`, 'POST', {})).status).toBe(200);
    }
    expect(await db.selectFrom('enrollments').select('student_id').where('term_id', '=', legacy.id).execute()).toHaveLength(2);

    const intake = '/api/v1/people/enrollment-reviews';
    const discard = await founder.json<{ id: string }>(intake, 'POST', {
      ...roster, first_name: 'Discarded learner', admission_number: 'BETA-003', roll_number: 3,
    });
    const discardHref = `${intake}/${discard.id}/discard`;
    const stranger = app.session();
    expect((await stranger.request(discardHref, 'POST', {})).status).toBe(401);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await founder.json(discardHref, 'POST', {})).toEqual({ id: discard.id, status: 'discarded' });
    }
    expect((await founder.request(`${intake}/${discard.id}/commit`, 'POST', {})).status).toBe(409);
    expect(await db.selectFrom('students').select('id').where('school_id', '=', school)
      .where('admission_number', '=', 'BETA-003').execute()).toHaveLength(0);
    const race = await founder.json<{ id: string }>(intake, 'POST', {
      ...roster, first_name: 'Race learner', admission_number: 'BETA-004', roll_number: 4,
    });
    const [commitResult, discardResult] = await Promise.all([
      founder.request(`${intake}/${race.id}/commit`, 'POST', {}),
      founder.json<{ id: string; status: 'discarded' | 'committed' }>(`${intake}/${race.id}/discard`, 'POST', {}),
    ]);
    expect(discardResult.id).toBe(race.id);
    expect([200, 409]).toContain(commitResult.status);
    expect(discardResult.status).toBe(commitResult.status === 200 ? 'committed' : 'discarded');
    expect(await db.selectFrom('students').select('id').where('school_id', '=', school)
      .where('admission_number', '=', 'BETA-004').execute()).toHaveLength(commitResult.status === 200 ? 1 : 0);

    const enrollment = await db.selectFrom('enrollments').select(['id', 'student_id', 'revision'])
      .where('term_id', '=', legacy.id).where('roll_number', '=', 1).executeTakeFirstOrThrow();
    const change = await founder.json<{ id: string }>(`/api/v1/people/students/${enrollment.student_id}/enrollment-change-reviews`, 'POST', {
      school_id: school, expected_enrollment_id: enrollment.id, expected_revision: enrollment.revision,
      action: 'withdraw', effective_on: date(0), reason: 'Synthetic withdrawal review',
    });
    const changeReview = `/api/v1/people/enrollment-change-reviews/${change.id}`;
    expect(await founder.json(changeReview + '/discard', 'POST', {})).toEqual({ id: change.id, status: 'discarded' });
    expect((await founder.request(changeReview + '/commit', 'POST', {})).status).toBe(409);
    expect(await db.selectFrom('enrollments').select('revision').where('id', '=', enrollment.id).executeTakeFirst()).toEqual({ revision: enrollment.revision });
  }, 30_000);

  it('preserves exact accepted receipts across later edits, proves stale refusal and rechecks permissions and session revocation', async () => {
    const suffix = randomUUID(), password = `Private-${randomUUID()}!`;
    // Fixture identity/provisional campus authority uses the real onboarding
    // owner. Every catalogue change/receipt below goes through the HTTP app.
    const account = await db.insertInto('users').values({
      username: `catalogue-http-${suffix}`, email: `catalogue-http-${suffix}@example.test`,
      password_hash: await hashPassword(password), first_name: 'Campus', last_name: 'Coordinator',
      role: 'admin', email_verified_at: new Date(),
    }).returning(['id', 'email', 'first_name', 'last_name']).executeTakeFirstOrThrow();
    const core = new CampusModelCoreService(db, new ExecutionDataPlaneScope());
    const school = await db.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, account, 'UTC'));
    const actor = app.session(); await actor.login(account.email, password, school);
    const root = `/api/v1/schools/${school}/catalog/classes`, id = randomUUID();
    const original = { academic_year: '2026-27', grade: 'MTech', section: 'A', board: '', room_number: 'CC2-201',
      catalog_id: id, command_id: randomUUID() };
    const confirmation = (command: string) => `${root}/${id}/commands/${command}/`;
    expect((await app.session().request(confirmation(original.command_id))).status).toBe(401);
    expect((await actor.request(`${root}/`, 'POST', original, false)).status).toBe(403);
    expect(await db.selectFrom('class_sections').select('id').where('id', '=', id).execute()).toEqual([]);
    expect(await db.selectFrom('campus_model_commands').select('id').where('correlation_id', '=', original.command_id).execute()).toEqual([]);

    const createdResponse = await actor.request(`${root}/`, 'POST', original);
    expect(createdResponse.status).toBe(201);
    const created = await createdResponse.json() as ClassRow;
    expect(created).toMatchObject({ id, school_id: school, revision: 1, room_number: 'CC2-201' });
    const firstEdit = { ...original, command_id: randomUUID(), expected_revision: 1,
      confirmed: true, change_reason: '', room_number: 'CC2-202' };
    const edited = await actor.json<ClassRow>(`${root}/${id}/`, 'PATCH', firstEdit);
    expect(edited).toMatchObject({ id, revision: 2, room_number: 'CC2-202' });
    const secondEdit = { ...firstEdit, command_id: randomUUID(), expected_revision: 2, room_number: 'CC2-203' };
    expect(await actor.json<ClassRow>(`${root}/${id}/`, 'PATCH', secondEdit)).toMatchObject({ id, revision: 3, room_number: 'CC2-203' });

    // Simulate a response lost after acceptance by submitting the retained exact
    // command again only after a later revision exists. No latest-row matching.
    expect(await actor.json<ClassRow>(`${root}/`, 'POST', original)).toEqual(created);
    expect(await actor.json<ClassRow>(`${root}/${id}/`, 'PATCH', firstEdit)).toEqual(edited);
    expect(await actor.json<Confirmation>(confirmation(original.command_id))).toMatchObject({
      handler: 'academic.catalogue', school_id: school, kind: 'classes', source_id: id,
      command_id: original.command_id, state: 'accepted', expected_revision: 0, result: created,
    });
    expect(await actor.json<Confirmation>(confirmation(firstEdit.command_id))).toMatchObject({
      command_id: firstEdit.command_id, state: 'accepted', expected_revision: 1, result: edited,
    });
    const changed = await actor.request(`${root}/${id}/`, 'PATCH', { ...firstEdit, room_number: 'Different payload' });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: { status: 409, detail: 'This command was already used with different catalogue details.' } });

    const stale = { ...firstEdit, command_id: randomUUID(), room_number: 'Stale unaccepted choice' };
    const refused = await actor.request(`${root}/${id}/`, 'PATCH', stale);
    expect(refused.status).toBe(409); expect(refused.headers.get('content-type')).toContain('application/json');
    const envelope = await refused.json() as { error: { request_id: string; fields: { catalogue_obsolete: unknown } } };
    expect(envelope).toMatchObject({ error: { status: 409, code: 'catalogue_revision_obsolete', fields: { catalogue_obsolete: {
      confirmation: 'permanently_inapplicable', receipt_state: 'absent', handler: 'academic.catalogue',
      source_id: id, command_id: stale.command_id, expected_revision: 1, current_revision: 3,
    } } } });
    expect(envelope.error.request_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(await db.selectFrom('campus_model_commands').select('id').where('correlation_id', '=', stale.command_id).execute()).toEqual([]);
    expect(await db.selectFrom('class_sections').select(['revision', 'room_number']).where('id', '=', id).execute()).toEqual([{ revision: 3, room_number: 'CC2-203' }]);
    for (const query of [
      sql<{ count: number }>`SELECT count(*)::int AS count FROM school_operations_audit WHERE school_id=${school}::uuid AND target_id=${id}::uuid`,
      sql<{ count: number }>`SELECT count(*)::int AS count FROM event_outbox WHERE school_id=${school}::uuid AND aggregate_id=${id}::uuid AND event_type='administration.updated'`,
      sql<{ count: number }>`SELECT count(*)::int AS count FROM campus_model_events WHERE school_id=${school}::uuid AND source_domain='academic_catalogue' AND source_record_id=${id}`,
    ]) expect((await query.execute(db)).rows).toEqual([{ count: 3 }]);

    const duplicate = { ...original, catalog_id: randomUUID(), command_id: randomUUID() };
    const conflict = await actor.request(`${root}/`, 'POST', duplicate);
    expect(conflict.status).toBe(409);
    const refusal = (await conflict.json() as { error: { fields: { catalogue_refusal: unknown } } }).error.fields.catalogue_refusal;
    expect(refusal).toMatchObject({ receipt_state: 'completed', terminal_state: 'conflicted', handler: 'academic.catalogue',
      school_id: school, actor_user_id: account.id, environment_namespace_id: `live:${school}`, kind: 'classes',
      source_id: duplicate.catalog_id, command_id: duplicate.command_id, expected_revision: 0, reason_code: 'academic_catalogue_duplicate' });
    expect(await db.selectFrom('class_sections').select('id').where('id', '=', duplicate.catalog_id).execute()).toEqual([]);
    expect(await db.selectFrom('campus_model_commands').select('state').where('correlation_id', '=', duplicate.command_id).execute()).toEqual([{ state: 'conflicted' }]);
    expect(await db.selectFrom('campus_model_entities').select('lifecycle_state').where('school_id', '=', school)
      .where('domain', '=', 'academic_catalogue').where('domain_id', '=', duplicate.catalog_id).execute()).toEqual([{ lifecycle_state: 'planned' }]);
    await actor.json(`${root}/${id}/`, 'PATCH', { ...secondEdit, command_id: randomUUID(), expected_revision: 3, section: 'B' });
    const replayedRefusal = await actor.request(`${root}/`, 'POST', duplicate);
    expect(replayedRefusal.status).toBe(409);
    expect(await replayedRefusal.json()).toMatchObject({ error: { code: 'catalogue_command_refused', fields: { catalogue_refusal: refusal } } });
    const changedDuplicate = await actor.request(`${root}/`, 'POST', { ...duplicate, room_number: 'Another intent' });
    expect(changedDuplicate.status).toBe(409);
    expect(await changedDuplicate.json()).toMatchObject({ error: { detail: 'This command was already used with different catalogue details.' } });

    // Fixture authority revocation, not a shadow catalogue writer. The existing
    // cookie remains authenticated but may neither reveal nor replay a receipt.
    await db.updateTable('school_memberships').set({ role: 'member' }).where('school_id', '=', school).where('user_id', '=', account.id).execute();
    expect((await actor.request(confirmation(original.command_id))).status).toBe(403);
    expect((await actor.request(`${root}/`, 'POST', original)).status).toBe(403);
    expect((await actor.request(`${root}/`, 'POST', duplicate)).status).toBe(403);
    expect((await actor.request('/api/v1/auth/logout/', 'POST', {})).status).toBe(204);
    expect((await actor.request(confirmation(original.command_id))).status).toBe(401);
    expect(await db.selectFrom('class_sections').select(['revision', 'room_number']).where('id', '=', id).execute()).toEqual([{ revision: 4, room_number: 'CC2-203' }]);
  }, 120_000);
  it('atomically saves a room with the class and replays both without duplicating placement', async () => {
    const password = `Placement-${randomUUID()}!`, suffix = randomUUID();
    const account = await db.insertInto('users').values({
      username: `class-place-${suffix}`, email: `class-place-${suffix}@example.test`, password_hash: await hashPassword(password),
      first_name: 'Class', last_name: 'Placement', role: 'admin', email_verified_at: new Date(),
    }).returning(['id', 'email', 'first_name', 'last_name']).executeTakeFirstOrThrow();
    const core = new CampusModelCoreService(db, new ExecutionDataPlaneScope());
    const school = await db.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, account, 'UTC'));
    const admin = app.session();
    await admin.login(account.email, password, school);
    const root = `/api/v1/schools/${school}`, topology = root + '/institution-setup', classes = root + '/catalog/classes/';
    const campus = await admin.json<{ id: string }>(topology + '/campuses/', 'POST', {
      name: 'Teaching campus', code: 'TEACH', campus_type: 'main', timezone: 'Asia/Kolkata',
    });
    const room = async (kind: string) => admin.json<{ id: string }>(topology + '/spaces/', 'POST', {
      name: kind, code: kind.toUpperCase(), kind, campus_id: campus.id,
    });
    const seminar = await room('seminar_hall'), dining = await room('dining_hall');
    const input = (section: string) => ({ academic_year: '2026-27', grade: 'MTech', section, room_number: '', board: '',
      catalog_id: randomUUID(), command_id: randomUUID() });
    const auto = input('A');
    expect(await admin.json(classes, 'POST', auto)).toMatchObject({ initial_placement: { campus_id: campus.id, home_space_id: null } });
    const request = { ...input('B'), campus_id: campus.id, home_space_id: seminar.id };
    const created = await admin.json<ClassRow>(classes, 'POST', request);
    expect(created).toMatchObject({ id: request.catalog_id, initial_placement: {
      school_id: school, class_section_id: request.catalog_id, campus_id: campus.id, home_space_id: seminar.id, revision: 1,
    } });
    expect(await admin.json(classes, 'POST', request)).toEqual(created);
    expect(await admin.json(classes + request.catalog_id + '/commands/' + request.command_id + '/')).toMatchObject({ result: created });
    expect((await admin.request(classes, 'POST', { ...request, home_space_id: dining.id })).status).toBe(409);
    const invalid = { ...input('C'), campus_id: campus.id, home_space_id: dining.id };
    const refusal = await admin.request(classes, 'POST', invalid);
    expect(refusal.status).toBe(409);
    expect(await refusal.json()).toMatchObject({ error: { code: 'catalogue_command_refused', fields: { catalogue_refusal: {
      source_id: invalid.catalog_id, reviewed_request: { values: { campus_id: campus.id, home_space_id: dining.id } },
    } } } });
    expect((await admin.request(classes, 'POST', invalid)).status).toBe(409);
    expect(await db.selectFrom('class_sections').select('id').where('id', '=', invalid.catalog_id).execute()).toHaveLength(0);
    expect(await db.selectFrom('class_campus_placements').select('home_space_id')
      .where('class_section_id', '=', request.catalog_id).execute()).toEqual([{ home_space_id: seminar.id }]);

    await admin.json(topology + '/campuses/', 'POST', { name: 'Second campus', code: 'SECOND', campus_type: 'branch' });
    const unplaced = await admin.json<ClassRow>(classes, 'POST', input('D'));
    expect(unplaced).not.toHaveProperty('initial_placement');
    const term = await admin.json<{ id: string }>(root + '/catalog/terms/', 'POST', {
      name: 'Coaching term', academic_year: '2026-27', starts_on: '2026-07-01', ends_on: '2027-06-30',
    });
    const inactive = await admin.json<{ id: string }>(root + '/catalog/terms/', 'POST', {
      name: 'Closed semester', academic_year: '2026-27', starts_on: '2026-07-01', ends_on: '2026-07-30', is_active: false,
    });
    const wrongYear = await admin.json<{ id: string }>(root + '/catalog/terms/', 'POST', {
      name: 'Earlier semester', academic_year: '2025-26', starts_on: '2025-07-01', ends_on: '2026-06-30',
    });
    for (const planning_term_id of [randomUUID(), inactive.id, wrongYear.id]) {
      const invalid = { ...input('Rejected'), planning_term_id };
      const denied = await admin.request(classes, 'POST', invalid);
      expect(denied.status).toBe(409);
      expect(await denied.json()).toMatchObject({ error: { code: 'catalogue_command_refused', fields: {
        catalogue_refusal: { reviewed_request: { values: { planning_term_id } } },
      } } });
      expect((await admin.request(classes, 'POST', invalid)).status).toBe(409);
    }
    const coaching = { ...input('Batch A'), grade: 'JEE Dropper', cohort_kind: 'coaching_batch',
      shift_starts_at: '14:30', shift_ends_at: '17:30', campus_id: campus.id, home_space_id: seminar.id, planning_term_id: term.id };
    for (const invalidShift of [{ shift_ends_at: '13:00' }, { shift_ends_at: '' }, { shift_ends_at: '17:30:05' }, { cohort_kind: 'class' }]) {
      expect((await admin.request(classes, 'POST', { ...coaching, ...invalidShift })).status).toBe(400);
    }
    const savedBatch = await admin.json(classes, 'POST', coaching);
    expect(savedBatch).toMatchObject({ id: coaching.catalog_id, planning_term_id: term.id, cohort_kind: 'coaching_batch', shift_starts_at: '14:30:00', shift_ends_at: '17:30:00',
      initial_placement: { campus_id: campus.id, home_space_id: seminar.id } });
    expect(await admin.json(classes, 'POST', coaching)).toEqual(savedBatch);
    expect((await admin.request(classes, 'POST', { ...coaching, shift_ends_at: '18:00' })).status).toBe(409);
    expect((await admin.request(classes, 'POST', { ...coaching, planning_term_id: null })).status).toBe(409);
    expect(await admin.json(root + '/administration/')).toMatchObject({ supports_class_planning_term: true,
      classes: expect.arrayContaining([expect.objectContaining({ id: coaching.catalog_id, planning_term_id: term.id })]),
    });
    expect(await admin.json('/api/v1/schedule-planning?term_id=' + term.id)).toMatchObject({
      classes: expect.arrayContaining([expect.objectContaining({ id: coaching.catalog_id, name: 'JEE Dropper Batch A',
        shift_starts_at: '14:30:00', shift_ends_at: '17:30:00' })]),
    });
    expect(await admin.json('/api/v1/people/enrollment-options?school_id=' + school)).toMatchObject({
      results: expect.arrayContaining([expect.objectContaining({ class_section_id: coaching.catalog_id, term_id: term.id,
        class_name: 'JEE Dropper Batch A' })]),
    });
    const copiedYear = await admin.json<{ term_id: string }>('/api/v1/schedule-planning/years', 'POST', {
      school_id: school, idempotency_key: randomUUID(), academic_year: '2029-30', source_year: '2026-27',
      terms: [{ name: 'Copied coaching term', starts_on: '2029-07-01', ends_on: '2030-06-30' }],
    });
    expect(await admin.json('/api/v1/schedule-planning?term_id=' + copiedYear.term_id)).toMatchObject({
      classes: expect.arrayContaining([expect.objectContaining({ academic_year: '2029-30', name: 'JEE Dropper Batch A',
        cohort_kind: 'coaching_batch', shift_starts_at: '14:30:00', shift_ends_at: '17:30:00' })]),
      terms: expect.arrayContaining([expect.objectContaining({ id: copiedYear.term_id, is_active: false })]),
    });
    const legacyEdit = { ...input('Batch A'), grade: 'JEE Dropper', catalog_id: coaching.catalog_id, board: 'Updated by legacy client',
      expected_revision: 1, confirmed: true, change_reason: '' };
    const editPath = classes + coaching.catalog_id + '/';
    expect(await admin.json(editPath, 'PATCH', legacyEdit)).toMatchObject({ revision: 2, shift_starts_at: '14:30:00', shift_ends_at: '17:30:00', planning_term_id: term.id });
    expect(await admin.json(editPath, 'PATCH', { ...legacyEdit, command_id: randomUUID(), expected_revision: 2,
      cohort_kind: 'coaching_batch', shift_starts_at: '', shift_ends_at: '', planning_term_id: null }))
      .toMatchObject({ revision: 3, cohort_kind: 'coaching_batch', shift_starts_at: null, shift_ends_at: null, planning_term_id: null });
    expect(await admin.json(editPath + 'commands/' + coaching.command_id + '/')).toMatchObject({ result: savedBatch });
  }, 30000);

  it('creates a reviewed matrix once and rolls back the whole batch when any class exists', async () => {
    const password = `Matrix-${randomUUID()}!`, suffix = randomUUID();
    const founder = await db.insertInto('users').values({
      username: `class-matrix-${suffix}`, email: `class-matrix-${suffix}@example.test`, password_hash: await hashPassword(password),
      first_name: 'Class', last_name: 'Matrix', role: 'admin', email_verified_at: new Date(),
    }).returning(['id', 'email', 'first_name', 'last_name']).executeTakeFirstOrThrow();
    const core = new CampusModelCoreService(db, new ExecutionDataPlaneScope());
    const school = await db.transaction().execute(tx => new ProgressiveWorkspaceProvisioner(core).createForAccount(tx, founder, 'UTC'));
    const admin = app.session();
    await admin.login(founder.email, password, school);
    const root = `/api/v1/schools/${school}`, endpoint = root + '/catalog/class_matrix/';
    const campus = await admin.json<{ id: string }>(root + '/institution-setup/campuses/', 'POST', {
      name: 'Teaching campus', code: 'TEACH', campus_type: 'main', timezone: 'Asia/Kolkata',
    });
    const command = { catalog_id: randomUUID(), command_id: randomUUID() };
    const matrix = { academic_year: '2026–27', grades: ['1', '2'], sections: ['A', 'B'], board: 'Synthetic',
      campus_id: campus.id, ...command };
    expect((await admin.request(endpoint, 'POST', { ...matrix, grades: ['1', '1'] })).status).toBe(400);
    expect((await admin.request(endpoint, 'POST', { ...matrix, grades: Array.from({ length: 51 }, (_, i) => String(i)) })).status).toBe(400);
    const created = await admin.json<{ classes: Array<{ id: string; grade: string; section: string; campus_id: string }> }>(endpoint, 'POST', matrix);
    expect(created.classes.map(item => [item.grade, item.section, item.campus_id])).toEqual([
      ['1', 'A', campus.id], ['1', 'B', campus.id], ['2', 'A', campus.id], ['2', 'B', campus.id],
    ]);
    expect(await admin.json(endpoint, 'POST', matrix)).toEqual(created);
    expect(await admin.json(endpoint + command.catalog_id + '/commands/' + command.command_id + '/')).toMatchObject({ result: created });
    expect((await admin.request(endpoint, 'POST', { ...matrix, grades: ['5'], command_id: randomUUID() })).status).toBe(409);
    expect((await admin.request(endpoint, 'POST', { ...matrix, sections: ['C'] })).status).toBe(409);

    const invalid = { ...matrix, grades: ['1', '3'], catalog_id: randomUUID(), command_id: randomUUID() };
    const refusal = await admin.request(endpoint, 'POST', invalid);
    expect(refusal.status).toBe(409);
    const detail = await refusal.json() as { error: { fields: { catalogue_refusal: unknown } } };
    expect(detail).toMatchObject({ error: { code: 'catalogue_command_refused', fields: { catalogue_refusal: {
      reason_code: 'academic_catalogue_duplicate', source_id: invalid.catalog_id,
    } } } });
    const replayedRefusal = await (await admin.request(endpoint, 'POST', invalid)).json() as typeof detail;
    expect(replayedRefusal.error.fields.catalogue_refusal).toEqual(detail.error.fields.catalogue_refusal);
    expect(await db.selectFrom('class_sections').select('id').where('school_id', '=', school).where('grade', '=', '3').execute()).toHaveLength(0);
    expect(await db.selectFrom('class_campus_placements').select('id').where('school_id', '=', school).execute()).toHaveLength(4);
    const calendar = await admin.json<{ id: string }>(root + '/catalog/calendars/', 'POST', {
      catalog_id: randomUUID(), command_id: randomUUID(), name: 'Independent programme',
    });
    const scoped = { ...matrix, calendar_id: calendar.id, catalog_id: randomUUID(), command_id: randomUUID() };
    const scopedResult = await admin.json<{ classes: Array<{ id: string; calendar_id: string }> }>(endpoint, 'POST', scoped);
    expect(scopedResult.classes).toHaveLength(4);
    expect(scopedResult.classes.every(row => row.calendar_id === calendar.id)).toBe(true);
    expect(await admin.json(endpoint, 'POST', scoped)).toEqual(scopedResult);
    expect(await admin.json(endpoint + scoped.catalog_id + '/commands/' + scoped.command_id + '/')).toMatchObject({ result: scopedResult });
    expect(await admin.json(endpoint, 'POST', matrix)).toEqual(created);
    const duplicate = { ...scoped, grades: ['1', '3'], catalog_id: randomUUID(), command_id: randomUUID() };
    const scopedRefusal = await admin.request(endpoint, 'POST', duplicate);
    expect(scopedRefusal.status).toBe(409);
    expect(await scopedRefusal.json()).toMatchObject({ error: { code: 'catalogue_command_refused', fields: { catalogue_refusal: {
      reason_code: 'academic_catalogue_duplicate', source_id: duplicate.catalog_id,
    } } } });
    const missing = { ...scoped, calendar_id: randomUUID(), catalog_id: randomUUID(), command_id: randomUUID() };
    expect((await admin.request(endpoint, 'POST', missing)).status).toBe(409);
    expect(await db.selectFrom('class_sections').select('id').where('school_id', '=', school).where('calendar_id', '=', calendar.id).execute()).toHaveLength(4);
    expect(await db.selectFrom('class_sections').select('id').where('school_id', '=', school).where('grade', '=', '3').execute()).toHaveLength(0);

  }, 30000);

});
