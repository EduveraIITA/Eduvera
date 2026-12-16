import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { CompiledQuery, Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import type { Database } from '../src/database/types.js';
import type { AuthUser } from '../src/common/request.js';
import { NoticesService } from '../src/notices/notices.service.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
const pool = new Pool({ connectionString: isolated ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/unused', max: 2 });
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
afterAll(() => db.destroy());

describe.skipIf(!isolated)('notice audience references', () => {
  it('formats classes and coaching batches while preserving teacher and institution scope', async () => {
    const rollback = new Error('rollback test data');
    try { await db.transaction().execute(async trx => {
    const query = <T = unknown>(text: string, parameters: unknown[] = []) => trx.executeQuery<T>(CompiledQuery.raw(text, parameters));
    const suffix = randomUUID().slice(0, 8);
    const schools = (await query<{ id: string }>(`INSERT INTO schools(name,code) VALUES('Notice labels',$1),('Other institution',$2) RETURNING id`, [`nl-${suffix}`, `other-${suffix}`])).rows;
    const school = schools[0]!.id, other = schools[1]!.id;
    const teacher = (await query(`INSERT INTO users(username,email,password_hash,first_name,last_name,role)
      VALUES($1,$2,'test-only','Test','Teacher','staff') RETURNING *`, [`teacher-${suffix}`, `teacher-${suffix}@example.test`])).rows[0] as AuthUser;
    await query("INSERT INTO school_memberships(school_id,user_id,role) VALUES($1,$2,'staff')", [school, teacher.id]);
    const groups = (await query<{ id: string; grade: string }>(`INSERT INTO class_sections(school_id,academic_year,grade,section,cohort_kind) VALUES
      ($1,'2026-27','Grade 10','A','class'),($1,'2026-27','JEE Dropper','Batch A','coaching_batch'),
      ($1,'2026-27','Private','B','class'),($2,'2026-27','Other','Z','class') RETURNING id,grade`, [school, other])).rows;
    const group = (grade: string) => groups.find(row => row.grade === grade)!.id;
    for (const grade of ['Grade 10', 'JEE Dropper']) await query(`INSERT INTO class_section_staff_assignments
      (school_id,class_section_id,user_id,role,valid_from,assigned_by) VALUES($1,$2,$3,'class_teacher',current_date,$3)`, [school, group(grade), teacher.id]);
    const service = new NoticesService(db as never, {} as never);
    const references = (service as unknown as { authoringReferences(db: unknown, user: AuthUser, scope: {school_id: string; role: 'staff' | 'admin'}): Promise<{classes: {id: string; name: string}[]}> }).authoringReferences.bind(service);
    const staff = await references(trx, teacher, { school_id: school, role: 'staff' });
    expect(staff.classes).toEqual(expect.arrayContaining([{ id: group('Grade 10'), name: 'Class Grade 10 A' }, { id: group('JEE Dropper'), name: 'JEE Dropper Batch A' }]));
    expect(staff.classes.map(item => item.id)).not.toContain(group('Private'));
    expect(staff.classes.map(item => item.id)).not.toContain(group('Other'));
    const admin = await references(trx, teacher, { school_id: school, role: 'admin' });
    expect(admin.classes.map(item => item.id)).toContain(group('Private'));
    expect(admin.classes.map(item => item.id)).not.toContain(group('Other'));
    expect(admin.classes.find(item => item.id === group('JEE Dropper'))?.name).toBe('JEE Dropper Batch A');
    throw rollback;
    }); } catch (error) { if (error !== rollback) throw error; }
  });
});
