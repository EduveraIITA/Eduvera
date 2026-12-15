import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.js';
import { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

describe.runIf(process.env.TEST_DATABASE_ISOLATED === 'true')('App feedback HTTP', () => {
  const app = new IsolatedAppHttp();
  let db: DatabaseService;
  beforeAll(async () => {
    const source = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    db = new DatabaseService();
    const compiledRoot = process.env.APP_FEEDBACK_HTTP_COMPILED_ROOT;
    await app.start(source, compiledRoot ? { compiledRoot } : {});
  }, 30_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  it('persists the exact message once and restricts review to company operators', async () => {
    const password = randomUUID();
    const fixture = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    await sql`INSERT INTO company_operators(user_id) VALUES (${fixture.owner.id}::uuid)`.execute(db);
    const reporter = app.session(), operator = app.session();
    await reporter.login(fixture.teacher.username, password, fixture.schoolId);
    await operator.login(fixture.owner.username, password, fixture.schoolId);
    const write = '/api/v1/auth/profile/feedback/', read = '/api/v1/company/app-feedback/';
    const body = { request_id: randomUUID(), message: 'Please keep “Today” easy to scan.\nधन्यवाद 🌱' };
    expect((await app.session().request(write, 'POST', body)).status).toBe(401);
    expect((await reporter.request(write, 'POST', body, false)).status).toBe(403);
    for (const message of [' ', 'x'.repeat(4001)]) {
      expect((await reporter.request(write, 'POST', { ...body, message })).status).toBe(400);
    }
    const receipt = await reporter.json<{ id: string }>(write, 'POST', body);
    expect(await reporter.json(write, 'POST', body)).toEqual(receipt);
    expect((await reporter.request(write, 'POST', { ...body, message: 'a different message' })).status).toBe(409);
    const saved = await sql`SELECT author_id, message FROM app_feedback WHERE id = ${receipt.id}::uuid`.execute(db);
    expect(saved.rows).toEqual([{ author_id: fixture.teacher.id, message: body.message }]);
    expect((await reporter.request(read)).status).toBe(403);
    const inbox = await operator.json<{ items: { id: string; message: string }[] }>(read);
    expect(inbox.items.filter(item => item.id === receipt.id)).toEqual([
      expect.objectContaining({ id: receipt.id, message: body.message }),
    ]);
  }, 30_000);
});
