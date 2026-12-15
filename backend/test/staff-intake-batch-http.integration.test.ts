import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

describe.runIf(process.env.TEST_DATABASE_ISOLATED === 'true')('reviewed staff CSV through authenticated HTTP', () => {
  const app = new IsolatedAppHttp();
  let db: DatabaseService;

  beforeAll(async () => {
    const url = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    db = new DatabaseService();
    await app.start(url);
  }, 30_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  it('commits both person paths, retains an exact scoped receipt, and rolls back a later failed row', async () => {
    const password = 'Staff-CSV-Test-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const admin = app.session(), teacher = app.session(), observer = app.session();
    const separate = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    await Promise.all([admin.login(f.owner.username, password, f.schoolId), teacher.login(f.teacher.username, password, f.schoolId),
      observer.login(separate.owner.username, password, separate.schoolId)]);
    const root = `/api/v1/schools/${f.schoolId}`;
    const campus = await admin.json<{ id: string }>(root + '/institution-setup/campuses/', 'POST', {
      name: 'Synthetic staffed campus', code: 'STAFF-CSV', campus_type: 'main', timezone: 'Asia/Kolkata',
    });
    const existing = await db.insertInto('school_people').values({ school_id: f.schoolId, first_name: 'Existing CSV Worker' })
      .returning(['id', 'revision']).executeTakeFirstOrThrow();
    const source = root + '/staff/profiles/intake-batches/';
    const placement = { campus_id: campus.id, effective_from: f.date };
    const profile = { staff_kind: 'non_teaching', designation: 'Library assistant', employment_type: 'part_time', joined_on: null };
    const batch = { idempotency_key: randomUUID(), campus_placement: placement, rows: [
      { row_number: 2, profile: { ...profile, staff_code: 'CSV-NEW', new_person: { first_name: 'New CSV Worker' } } },
      { row_number: 3, profile: { ...profile, staff_code: 'CSV-EXISTING', person: { id: existing.id, expected_revision: existing.revision } } },
    ] };
    const receiptPath = source + batch.idempotency_key + '/';
    expect((await teacher.request(source, 'POST', batch)).status).toBe(403);
    expect((await observer.request(source, 'POST', batch)).status).toBe(403);
    expect((await admin.request(receiptPath)).status).toBe(404);
    const initialInvites = await db.selectFrom('school_invitations').select('id').where('school_id', '=', f.schoolId).execute();
    const [first, retry] = await Promise.all([admin.json(source, 'POST', batch), admin.json(source, 'POST', batch)]);
    expect(first).toEqual(retry);
    expect(await admin.json(receiptPath)).toEqual(first);
    expect(first).toMatchObject({ command_id: batch.idempotency_key, school_id: f.schoolId, namespace_id: `live:${f.schoolId}`,
      ...placement, profiles: [
        { row_number: 2, staff_code: 'CSV-NEW' },
        { row_number: 3, staff_code: 'CSV-EXISTING', person_id: existing.id },
      ],
    });
    expect((await teacher.request(receiptPath)).status).toBe(403);
    expect((await observer.request(receiptPath)).status).toBe(403);
    expect((await admin.request(source, 'POST', { ...batch, rows: batch.rows.slice(0, 1) })).status).toBe(409);
    const stored = await db.selectFrom('staff_profiles').select(['id', 'user_id', 'status']).where('school_id', '=', f.schoolId)
      .where('staff_code', 'in', ['CSV-NEW', 'CSV-EXISTING']).execute();
    expect(stored).toHaveLength(2);
    expect(stored.every(row => row.user_id === null && row.status === 'onboarding')).toBe(true);
    expect(await db.selectFrom('staff_campus_assignments').select('campus_id').where('staff_profile_id', 'in', stored.map(row => row.id)).execute())
      .toEqual([{ campus_id: campus.id }, { campus_id: campus.id }]);
    expect(await db.selectFrom('school_invitations').select('id').where('school_id', '=', f.schoolId).execute()).toEqual(initialInvites);

    const rollbackKey = randomUUID();
    const refused = await admin.request(source, 'POST', { ...batch, idempotency_key: rollbackKey, rows: [
      { row_number: 2, profile: { ...profile, staff_code: 'CSV-ROLLBACK', new_person: { first_name: 'Rollback CSV Worker' } } },
      { row_number: 3, profile: { ...profile, staff_code: 'csv-existing', new_person: { first_name: 'Another Worker' } } },
    ] });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: { code: 'staff_batch_rolled_back', fields: { command_id: rollbackKey, row_number: 3 } } });
    expect((await admin.request(source + rollbackKey + '/')).status).toBe(404);
    expect(await db.selectFrom('staff_profiles').select('id').where('school_id', '=', f.schoolId).where('staff_code', '=', 'CSV-ROLLBACK').execute()).toEqual([]);
    expect(await db.selectFrom('school_people').select('id').where('school_id', '=', f.schoolId).where('first_name', '=', 'Rollback CSV Worker').execute()).toEqual([]);
  }, 30_000);

  it('reviews required employment checks and the first role as one atomic staff action', async () => {
    const password = 'Staff-Activation-Test-' + randomUUID();
    const f = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    const admin = app.session(), teacher = app.session();
    await Promise.all([admin.login(f.owner.username, password, f.schoolId), teacher.login(f.teacher.username, password, f.schoolId)]);
    const root = `/api/v1/schools/${f.schoolId}`;
    const campus = await admin.json<{ id: string }>(root + '/institution-setup/campuses/', 'POST', {
      name: 'Synthetic activation campus', code: 'STAFF-START', campus_type: 'main', timezone: 'Asia/Kolkata',
    });
    const intake = await admin.json<{ profile: { id: string; revision: number; status: string } }>(root + '/staff/profiles/', 'POST', {
      idempotency_key: randomUUID(), campus_placement: { campus_id: campus.id, effective_from: f.date },
      staff_code: 'NEW-STARTER', new_person: { first_name: 'New Role Starter' },
      staff_kind: 'teaching', designation: 'Class teacher', employment_type: 'full_time', joined_on: null,
    });
    const profile = intake.profile;
    expect(profile.status).toBe('onboarding');
    const stored = () => db.selectFrom('staff_profiles').select(['revision', 'status', 'user_id']).where('id', '=', profile.id).executeTakeFirstOrThrow();
    const items = () => db.selectFrom('staff_onboarding_items').select(['id', 'item_key', 'required', 'completed_at'])
      .where('staff_profile_id', '=', profile.id).orderBy('id').execute();
    const assignments = () => db.selectFrom('staff_responsibility_assignments').select(['id', 'class_section_id', 'status'])
      .where('staff_profile_id', '=', profile.id).execute();
    const role = await db.selectFrom('staff_responsibility_types').select(['id','revision'])
      .where('school_id', '=', f.schoolId).where('code', '=', 'class_teacher').executeTakeFirstOrThrow();
    const originalItems = await items(), originalProfile = await stored();
    const required = originalItems.filter(item => item.required);
    expect(required).toHaveLength(4);
    const action = {
      command_id: randomUUID(), expected_revision: profile.revision, completed_check_ids: required.map(item => item.id),
      assignment: { role_id: role.id, expected_role_revision: role.revision, scope_id: f.classId, subject_id: null, starts_on: f.date },
    };
    const path = root + `/staff/profiles/${profile.id}/activation-role/`;
    expect((await teacher.request(path, 'POST', action)).status).toBe(403);
    expect((await admin.request(path, 'POST', { ...action, completed_check_ids: action.completed_check_ids.slice(1) })).status).toBe(422);
    const failed = await admin.request(path, 'POST', { ...action, assignment: { ...action.assignment, expected_role_revision: role.revision + 1 } });
    expect(failed.status).toBe(422);
    expect(await failed.json()).toMatchObject({ error: { code: 'staff.activation_role_rolled_back',
      fields: { command_id: action.command_id, staff_profile_id: profile.id } } });
    expect(await items()).toEqual(originalItems);
    expect(await stored()).toEqual(originalProfile);
    expect(await assignments()).toEqual([]);

    const [receipt, replay] = await Promise.all([admin.json(path, 'POST', action), admin.json(path, 'POST', action)]);
    expect(receipt).toEqual(replay);
    expect(receipt).toMatchObject({ command_id: action.command_id, school_id: f.schoolId, namespace_id: `live:${f.schoolId}`,
      staff_profile_id: profile.id, profile_revision: profile.revision + 1, status: 'active', completed_check_ids: action.completed_check_ids,
      assignment: { staff_profile_id: profile.id, class_section_id: f.classId, role_revision: role.revision, starts_on: f.date, status: 'active' },
    });
    expect(await assignments()).toHaveLength(1);
    expect(await stored()).toMatchObject({ status: 'active', user_id: null });
    expect((await items()).filter(item => item.required).every(item => item.completed_at)).toBe(true);
    expect((await items()).find(item => item.item_key === 'account_access')?.completed_at).toBeNull();
    expect((await admin.request(path, 'POST', { ...action, assignment: { ...action.assignment, ends_on: f.date } })).status).toBe(409);
  }, 30_000);

});
