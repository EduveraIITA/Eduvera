import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

describe.runIf(process.env.TEST_DATABASE_ISOLATED === 'true')('Legacy founder recovery over compiled HTTP', () => {
  const app = new IsolatedAppHttp();
  let db: DatabaseService;

  beforeAll(async () => {
    const url = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    db = new DatabaseService();
    await app.start(url);
  }, 30_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  async function founder() {
    const session = app.session();
    await session.json('/api/v1/auth/csrf/');
    const { user } = await session.json<{ user: { id: string } }>('/api/v1/auth/register/', 'POST', {
      email: `legacy-founder-${randomUUID()}@example.test`, password: 'Legacy!Synthetic!827401',
    });
    const { active_school_id: school } = await session.json<{ active_school_id: string }>('/api/v1/onboarding/workspace/', 'POST', {
      guidance: 'whole_campus', timezone: 'UTC',
    });
    const original = await db.selectFrom('staff_profiles').selectAll()
      .where('school_id', '=', school).where('user_id', '=', user.id).executeTakeFirstOrThrow();
    return { session, school, user: user.id, original, root: `/api/v1/schools/${school}` };
  }

  it('places newly attached staff only when the current campus is unambiguous', async () => {
    const { session, school, root } = await founder();
    const setup = `${root}/institution-setup`, profiles = `${root}/staff/profiles/`;
    const person = (first_name: string) => session.json<{ id: string }>(`${root}/people/participants`, 'POST', { first_name, idempotency_key: randomUUID() });
    const createWork = async (first_name: string, staff_code: string) => {
      const { id } = await person(first_name);
      const source = await session.json<{ id: string; revision: number }>(`${root}/people/participants/${id}`);
      const input = {
        person: { id: source.id, expected_revision: source.revision }, idempotency_key: randomUUID(), staff_code,
        staff_kind: 'non_teaching', designation: 'Library assistant', employment_type: 'unspecified', joined_on: null,
      };
      return { input, result: await session.json<{ profile: { id: string }; campus_placement?: { campus_id: string; effective_from: string } }>(profiles, 'POST', input) };
    };
    const unplaced = await createWork('Before branches', 'B-01');
    expect(unplaced.result.campus_placement).toBeUndefined();
    const main = await session.json<{ id: string }>(`${setup}/campuses/`, 'POST', {
      name: 'Main Campus', code: 'MAIN', campus_type: 'main', timezone: 'Asia/Kolkata',
    });
    const initial = await createWork('Single campus worker', 'S-01');
    const effectiveDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format();
    expect(initial.result).toMatchObject({ invitation: null, campus_placement: { campus_id: main.id, effective_from: effectiveDate } });
    expect(await session.json(`${profiles}intake/${initial.input.idempotency_key}/`)).toEqual(initial.result);
    const legacy = await session.json<{ profile: { id: string } }>(profiles, 'POST', {
      first_name: 'Legacy worker', email: `legacy-placement-${randomUUID()}@example.test`, staff_code: 'L-01', staff_kind: 'non_teaching',
      designation: 'Library assistant', employment_type: 'unspecified', joined_on: null,
    });
    await session.json(`${setup}/campuses/`, 'POST', { name: 'North Campus', code: 'NORTH', campus_type: 'branch' });
    const later = await createWork('Multiple campus worker', 'M-01');
    expect(later.result.campus_placement).toBeUndefined();
    expect(await session.json(profiles, 'POST', initial.input)).toEqual(initial.result);
    const placements = await db.selectFrom('staff_campus_assignments').select(['staff_profile_id', 'campus_id'])
      .where('school_id', '=', school).execute();
    expect(placements).toHaveLength(2);
    const readiness = async () => {
      const result = await session.json<{ readiness: Array<{ key: string; detail: string; complete: boolean }> }>(`${setup}/`);
      return result.readiness.find(item => item.key === 'staff');
    };
    expect(await readiness()).toMatchObject({ detail: '2/5 assigned', complete: false });
    await db.updateTable('staff_profiles').set({ status: 'inactive' }).where('school_id', '=', school)
      .where('id', 'in', [unplaced.result.profile.id, later.result.profile.id]).execute();
    expect(await readiness()).toMatchObject({ detail: '2/3 assigned', complete: false });
    expect(placements).toEqual(expect.arrayContaining([initial, { result: legacy }].map(({ result }) => ({
      staff_profile_id: result.profile.id, campus_id: main.id,
    }))));
  }, 60_000);

  it('restores the original acting person and new campus access while retaining the unfinished competing record', async () => {
    const owner = await founder(), denied = await founder(), revoked = await founder();
    async function conflict(f: typeof owner, preserveReview = false) {
      await db.deleteFrom('staff_profiles').where('id', '=', f.original.id).execute();
      const placeholder = await db.insertInto('school_people').values({
        school_id: f.school, first_name: 'Account', last_name: 'Owner',
      }).returning('id').executeTakeFirstOrThrow();
      const profile = await db.insertInto('staff_profiles').values({
        school_id: f.school, user_id: f.user, person_id: placeholder.id, staff_code: 'STF-001',
        staff_kind: 'teaching', designation: 'Legacy intake', employment_type: 'full_time', joined_on: '2026-12-01',
        status: 'onboarding', created_by: f.user, updated_by: f.user,
      }).returning('id').executeTakeFirstOrThrow();
      if (preserveReview) await db.insertInto('staff_onboarding_items').values({
        school_id: f.school, staff_profile_id: profile.id, item_key: 'identity', label: 'Reviewed identity',
        completed_at: new Date(), completed_by: f.user,
      }).execute();
      return { profile: profile.id, person: placeholder.id };
    }
    await db.updateTable('users').set({ first_name: 'Dr. Meera', last_name: 'Nair' }).where('id', '=', owner.user).execute();
    const duplicate = await conflict(owner), reviewed = await conflict(denied, true);
    const identities = new CampusModelCoreService(db);
    const endpoint = await db.selectFrom('campus_model_agent_endpoints').select(['id', 'revision'])
      .where('school_id', '=', revoked.school).where('user_id', '=', revoked.user).executeTakeFirstOrThrow();
    await db.transaction().execute(tx => identities.closeAccountEndpoint(tx, {
      school_id: revoked.school, endpoint_id: endpoint.id, expected_revision: endpoint.revision,
      actor_user_id: revoked.user, effective_at: new Date().toISOString(), disposition: 'revoked',
      reason: 'Explicit synthetic revocation before upgrade', source_domain: 'auth',
      source_record_id: randomUUID(), source_revision: 1, idempotency_key: randomUUID(),
    }));
    const revokedProfile = await conflict(revoked);
    const people = (root: string) => root + '/people/participants';
    type Person = { id: string; label: string; account_state: string; is_you: boolean };
    const before = await owner.session.json<{ results: Person[] }>(people(owner.root));
    for (const id of [owner.original.person_id, duplicate.person]) {
      expect(before.results.find(row => row.id === id)).toMatchObject({ account_state: 'inactive', is_you: false });
    }
    expect((await owner.session.request(owner.root + '/resources/workspace')).status).toBe(403);
    const migration = await readFile(new URL('../migrations/302_progressive_founder_identity_recovery.sql', import.meta.url), 'utf8');
    await db.transaction().execute(async tx => { await sql.raw(migration).execute(tx); });
    await db.transaction().execute(async tx => { await sql.raw(migration).execute(tx); });

    const after = await owner.session.json<{ results: Person[] }>(people(owner.root));
    expect(after.results.filter(row => row.is_you)).toEqual([expect.objectContaining({
      id: owner.original.person_id, label: 'Dr. Meera Nair', account_state: 'active',
    })]);
    expect(after.results.find(row => row.id === duplicate.person)).toMatchObject({ account_state: 'not_linked', is_you: false });
    expect(await db.selectFrom('staff_profiles').select(['person_id', 'status', 'user_id']).where('id', '=', duplicate.profile).executeTakeFirstOrThrow())
      .toEqual({ person_id: duplicate.person, status: 'onboarding', user_id: null });
    expect(await db.selectFrom('staff_profiles').select(['person_id', 'status']).where('school_id', '=', owner.school).where('user_id', '=', owner.user).execute())
      .toEqual([{ person_id: owner.original.person_id, status: 'active' }]);
    expect(await db.selectFrom('staff_profiles').select('user_id').where('id', '=', reviewed.profile).executeTakeFirstOrThrow())
      .toEqual({ user_id: denied.user });
    expect((await owner.session.request(owner.root + '/resources/workspace')).status).toBe(200);
    const workspace = await owner.session.json<{ areas: Array<{ key: string; surfaces: Array<{ key: string; href: string }> }> }>('/api/v1/workspace/');
    expect(workspace.areas.find(area => area.key === 'attendance')?.surfaces).toContainEqual(expect.objectContaining({
      key: 'registers', href: '/areas/attendance/registers?projection_only=1',
    }));
    expect((await owner.session.request(owner.root + '/activities/registers?projection_only=1')).status).toBe(200);
    expect((await denied.session.request(denied.root + '/activities/registers?projection_only=1')).status).toBe(403);
    expect(await db.selectFrom('staff_profiles').select('user_id').where('id', '=', revokedProfile.profile).executeTakeFirstOrThrow())
      .toEqual({ user_id: revoked.user });
    expect((await revoked.session.request(revoked.root + '/resources/workspace')).status).toBe(403);
    expect((await denied.session.request(denied.root + '/resources/workspace')).status).toBe(403);
  }, 30_000);

  it('updates the generated Main clock while preserving a deliberately configured campus clock', async () => {
    const f = await founder();
    const generated = await db.insertInto('institution_campuses').values({
      school_id: f.school, name: 'Generated Main', code: 'MAIN', campus_type: 'main', is_primary: true, timezone: 'UTC',
    }).returning('id').executeTakeFirstOrThrow();
    const branch = await f.session.json<{ id: string }>(f.root + '/institution-setup/campuses/', 'POST', {
      name: 'Independent branch', code: 'BRANCH', campus_type: 'branch', timezone: 'UTC',
    });
    await f.session.json('/api/v1/onboarding/workspace-profile/', 'PATCH', {
      display_name: 'Private campus', timezone: 'Asia/Kolkata',
    });
    const campusClock = (id: string) => db.selectFrom('institution_campuses').select('timezone')
      .where('school_id', '=', f.school).where('id', '=', id).executeTakeFirstOrThrow();
    expect(await campusClock(generated.id)).toEqual({ timezone: 'Asia/Kolkata' });
    expect(await campusClock(branch.id)).toEqual({ timezone: 'UTC' });
    await Promise.all([
      f.session.json('/api/v1/onboarding/workspace-profile/', 'PATCH', { display_name: 'Private campus', timezone: 'Asia/Dubai' }),
      f.session.json('/api/v1/onboarding/workspace-profile/', 'PATCH', { display_name: 'Private campus', timezone: 'Australia/Perth' }),
    ]);
    const current = await db.selectFrom('schools').select('timezone').where('id', '=', f.school).executeTakeFirstOrThrow();
    expect(await campusClock(generated.id)).toEqual(current);
    expect(await campusClock(branch.id)).toEqual({ timezone: 'UTC' });
  }, 30_000);
});
