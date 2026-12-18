import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as appConfig from '../src/config.js';
import * as emailTransport from '../src/common/email-transport.js';
import { hashPassword } from '../src/auth/password.js';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { VisitOnboardingIdentity } from '../src/gate/visit-onboarding-identity.js';
import { VisitOnboardingModel } from '../src/gate/visit-onboarding.model.js';
import { VisitOnboardingService } from '../src/gate/visit-onboarding.service.js';
import { IsolatedAppHttp } from './isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
import { createVisitGuestFixture, visitGuestLater } from './visit-guest-view.test-support.js';
const enabled = process.env.TEST_DATABASE_ISOLATED === 'true' && Boolean(process.env.VISIT_ONBOARDING_HTTP_COMPILED_ROOT);
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/visit_registration_http_unused_test';
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const app = new IsolatedAppHttp(); afterAll(async () => { await app.stop(); await db.destroy(); }); afterEach(() => vi.restoreAllMocks());
describe.runIf(enabled)('Current compiled visitor registration through ordinary application guards', () => {
  it('authenticates a new neutral visitor, admits only exact registered views and denies management/private organiser access', async () => {
    const password = 'Synthetic-Registration-Owner-2026!', f = await createVisitGuestFixture(db, { passwordHash: await hashPassword(password) });
    await app.start(source, { compiledRoot: process.env.VISIT_ONBOARDING_HTTP_COMPILED_ROOT!, publicUrl: 'https://visit-onboarding.example.test', startupTimeoutMs: 90_000 });
    const manager = app.session(); await manager.login(f.user.email, password, f.schoolId);
    const root = `/api/v1/gate/schools/${f.schoolId}/visit-arrangements`;
    const campus = await manager.json<{ id: string }>(`/api/v1/schools/${f.schoolId}/institution-setup/campuses/`, 'POST', {
      name: 'Perth Campus', code: 'VISITOR-PERTH', campus_type: 'branch', timezone: 'Australia/Perth',
    });
    const updated = await manager.json<{ visit: { revision: number; starts_at: string } }>(`${root}/${f.visit.id}/update/`, 'POST',
      f.visitInput({ command_id: randomUUID(), expected_revision: 1, place_id: null, campus_id: campus.id,
        destination_clock: { campus_id: campus.id, timezone: 'Australia/Perth' } }));
    const visitRevision = updated.visit.revision;
    const command = { command_id: randomUUID(), expected_revision: 0, expected_visit_revision: visitRevision, action: 'issue', ends_at: visitGuestLater(f.now, 300) };
    const issued = await manager.json<{ join_url: string; current: { id: string } }>(`${root}/${f.visit.id}/onboarding-link/`, 'POST', command);
    const token = new URLSearchParams(new URL(issued.join_url).hash.slice(1)).get('token')!;
    const revealed = await manager.request(`${root}/${f.visit.id}/onboarding-link/reveal/`, 'POST', { expected_revision: 1, expected_visit_revision: visitRevision });
    expect(revealed.headers.get('cache-control')).toContain('no-store'); expect((await revealed.json() as { join_url: string }).join_url).toBe(issued.join_url);
    const anonymous = app.session();
    expect((await anonymous.request('/api/v1/auth/visit-onboarding/preview/', 'POST', { token }, false)).status).toBe(403);
    const preview = await anonymous.request('/api/v1/auth/native/visit-onboarding/preview/', 'POST', { token }, false); expect(preview.status).toBe(200);
    expect(preview.headers.get('cache-control')).toContain('no-store'); const invite = await preview.json();
    expect(invite).toMatchObject({ timezone: 'Australia/Perth', visit: { starts_at: updated.visit.starts_at } });
    expect(invite).not.toHaveProperty('question');

    // A synthetic independent mailbox exercises the owning proof/account service;
    // it is not seeded into a challenge or returned by a public endpoint.
    const address = `registration-http-${randomUUID()}@example.test`, visitorPassword = 'Synthetic-Registration-Visitor-2026!', core = new CampusModelCoreService(db, new ExecutionDataPlaneScope()),
      onboarding = new VisitOnboardingService(db, core, new VisitOnboardingIdentity(core), new VisitOnboardingModel(core, core, core));
    let code = ''; const settings = appConfig.config(); vi.spyOn(appConfig, 'config').mockReturnValue({ ...settings, INVITATION_EMAIL_ENABLED: true });
    vi.spyOn(emailTransport, 'sendTransactionalEmail').mockImplementation(message => { if (message.to !== address) return Promise.reject(new Error('Unexpected synthetic mailbox.')); code = /confirmation code is:\s*(\d{6})/.exec(message.text)?.[1] ?? ''; return Promise.resolve(); });
    const proof = await onboarding.proof({ token, email: address }, `isolated-http:${randomUUID()}`);
    expect(await onboarding.account({ token, email: address, challenge_id: proof.challenge_id, code, first_name: 'Fictional HTTP Visitor', last_name: '', password: visitorPassword })).toEqual({ status: 'created' });
    vi.restoreAllMocks();
    const visitor = app.session(); await visitor.json('/api/v1/auth/csrf/'); await visitor.json('/api/v1/auth/login/', 'POST', { identifier: address, password: visitorPassword });
    const join = { token, command_id: randomUUID() };
    expect((await visitor.request('/api/v1/auth/visit-onboarding/join/', 'POST', join, false)).status).toBe(403);
    const accepted = await visitor.json<{ school_id: string; visit_id: string; registration_id: string }>('/api/v1/auth/visit-onboarding/join/', 'POST', join);
    expect(accepted).toMatchObject({ school_id: f.schoolId, visit_id: f.visit.id });
    expect(await visitor.json('/api/v1/auth/visit-onboarding/join/', 'POST', join)).toMatchObject({ registration_id: accepted.registration_id, replayed: true });
    await visitor.json('/api/v1/auth/active-school/', 'POST', { school_id: f.schoolId });
    const list = await visitor.json(`${root}/registered/`);
    expect(list).toMatchObject({ visits: [{ id: f.visit.id, starts_at: updated.visit.starts_at, schedule_timezone: 'Australia/Perth' }] });
    const own = await visitor.json(`${root}/${f.visit.id}/participant/`); expect(own).toMatchObject({ timezone: 'Australia/Perth', visit: { starts_at: updated.visit.starts_at }, entry_permission: false, presence_confirmed: false }); expect(own).not.toHaveProperty('question');
    const workspace = await visitor.json<{ areas: Array<{ capabilities: string[]; surfaces: Array<{ href: string }> }> }>('/api/v1/workspace/');
    expect(workspace.areas.flatMap(area => area.capabilities)).toContain('gate.visits.registered');
    expect(workspace.areas.flatMap(area => area.capabilities)).not.toContain('gate.manage');
    const preferences = `/api/v1/schools/${f.schoolId}/institution-setup/preferences/`;
    expect(await manager.json(preferences)).toMatchObject({ school_id: f.schoolId });
    expect(await manager.json(`${preferences}campuses/${campus.id}/`)).toMatchObject({ campus_format: { campus_id: campus.id } });
    expect((await visitor.request(preferences)).status).toBe(403);
    expect((await visitor.request(`${preferences}campuses/${campus.id}/`)).status).toBe(403);
    for (const path of [`${root}/options/`, `${root}/${f.visit.id}/`, `${root}/${f.visit.id}/sharing/`, `${root}/${f.visit.id}/onboarding-link/`,
      `/api/v1/schools/${f.schoolId}/people/participants/`, `/api/v1/schools/${f.schoolId}/campus-scenes/`]) expect((await visitor.request(path)).status).toBe(403);
    expect([403, 404]).toContain((await visitor.request(`${root}/${f.visit.id}/shared/`)).status);
    expect([403, 404]).toContain((await visitor.request(`${root}/${f.visit.id}/shared/questions/`, 'POST', { command_id: randomUUID(), expected_revision: 0, share_id: issued.current.id, note: 'Not an organiser.' })).status);
    await manager.json(`${root}/${f.visit.id}/onboarding-link/`, 'POST', { command_id: randomUUID(), expected_revision: 1, expected_visit_revision: visitRevision, action: 'revoke' });
    expect((await visitor.json<{ visits: unknown[] }>(`${root}/registered/`)).visits).toEqual([]);
    expect((await visitor.request(`${root}/${f.visit.id}/participant/`)).status).toBe(404);
  }, 150_000);
});
