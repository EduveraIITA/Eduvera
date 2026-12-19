import { readFile, writeFile, rename, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { IsolatedAppHttp } from '../../test/isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from '../../test/test-database.js';
import { demoLogins, type DemoContext, type DemoRole } from './shared.js';

const databaseUrl = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
if (!/^\/thatcampus_sales_demo_test_\d+$/u.test(new URL(databaseUrl).pathname)) {
  throw new Error('Refusing to seed anything except a dedicated school sales-demo fixture database.');
}
const stateDir = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-school');
const keys = JSON.parse(await readFile(resolve(stateDir, 'keys.json'), 'utf8'));
const password = (await readFile(resolve(stateDir, 'password'), 'utf8')).trim();
if (!password || password.length < 12) throw new Error('Provide the agreed shared password outside source.');
const clockName = process.env.SALES_DEMO_CLOCK_NAME ?? 'clock.txt';
if (!/^clock(?:-[a-z]+)?\.txt$/u.test(clockName)) throw new Error('Invalid fixture clock name.');
const clockFile = resolve(stateDir, clockName);
const phase = process.argv[2];
const app = new IsolatedAppHttp();
const statePath = resolve(stateDir, 'foundation.json');
const newApi = () => app.session();

// Only the isolated, disposable compiled copy is clock-instrumented. The
// auth control plane retains real Date.now(), token TTLs and all authority.
async function prepareCompiledFixtureClock() {
  const compiled = await realpath(process.env.ISOLATED_APP_HTTP_COMPILED_ROOT ?? '');
  const temp = await realpath(process.env.TMPDIR ?? '/tmp');
  if (!compiled.startsWith(`${temp}/thatcampus-visit-onboarding-build-`) || !compiled.endsWith('/dist')) {
    throw new Error('Sales history must use its disposable compiled test copy.');
  }
  const path = resolve(compiled, 'campus-model-core/execution-time.runtime.js');
  const source = await readFile(path, 'utf8');
  const original = 'return clock ? new Date(clock.now().getTime()) : new Date();';
  const replacement = `return clock ? new Date(clock.now().getTime()) : (process.env.SALES_DEMO_CLOCK_FILE ? new Date(readFixtureClock(process.env.SALES_DEMO_CLOCK_FILE, 'utf8').trim() || Date.now()) : new Date());`;
  if (!source.includes(replacement)) {
    if (source.split(original).length !== 2) throw new Error('The compiled execution clock seam changed.');
    await writeFile(path, `import { readFileSync as readFixtureClock } from 'node:fs';
${source.replace(original,replacement)}`);
  }
}
const writeJson = async (path: string, data: unknown) => {
  await writeFile(`${path}.tmp`, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await rename(`${path}.tmp`, path);
};
const advanceClock = async (iso: string) => {
  if (iso && !Number.isFinite(Date.parse(iso))) throw new Error('Invalid sales fixture clock');
  await writeFile(`${clockFile}.tmp`, iso, { mode: 0o600 });
  await rename(`${clockFile}.tmp`, clockFile);
};

async function restoreFoundation(): Promise<DemoContext> {
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  const { database, ...data } = state;
  if (database !== new URL(databaseUrl).pathname) throw new Error('Foundation belongs to another database.');
  const actors = {} as DemoContext['actors'];
  for (const [role, email] of Object.entries(demoLogins)) {
    const session = newApi();
    await session.login(email, password, state.schoolId);
    actors[role as DemoRole] = session;
  }
  return { ...data, actors, advanceClock };
}

async function verifyIdentities(ctx: DemoContext) {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    await db.query('BEGIN');
    const schools = await db.query('SELECT id, name FROM schools');
    if (schools.rows.length !== 1 || schools.rows[0]?.id !== ctx.schoolId) {
      throw new Error('Expected one isolated demo institution; refuse account normalization.');
    }
    const accounts = await db.query('SELECT id, username, email, is_active, email_verified_at FROM users ORDER BY email');
    if (accounts.rows.length !== Object.keys(demoLogins).length) throw new Error('Unexpected number of login accounts in seed.');
    for (const [role, email] of Object.entries(demoLogins)) {
      const account = accounts.rows.find(row => row.email === email);
      if (!account || !account.is_active || !account.email_verified_at || account.id !== ctx.actorUserIds[role as DemoRole]) {
        throw new Error(`Cannot confirm exact active verified ${role} identity`);
      }
      if (role === 'owner') continue;
      const userName = email.split('@')[0]!;
      // Sign-up chooses a generated username. The fixture administrator assigns
      // requested short login aliases only to the exact verified synthetic users.
      const result = await db.query('UPDATE users SET username=$1 WHERE id=$2 AND email=$3 AND is_active RETURNING id', [userName,account.id,email]);
      if (result.rowCount !== 1) throw new Error(`Cannot normalize exact ${role} login alias`);
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { await db.end(); }
}

async function verifyRoleReads(ctx: DemoContext) {
  const roles: Record<string, unknown> = {};
  for (const [role, email] of Object.entries(demoLogins)) {
    const login = role === 'owner' ? email : email.split('@')[0]!;
    const session = newApi();
    await session.login(login,password,ctx.schoolId);
    const manifest = await session.json<any>('/api/v1/workspace');
    const identity = await session.json<any>('/api/v1/auth/me/');
    if (manifest.context?.institution_id !== ctx.schoolId || manifest.context?.actor_user_id !== ctx.actorUserIds[role as DemoRole]) {
      throw new Error(`Wrong scope or identity for ${role}`);
    }
    const areas = (manifest.areas ?? []).map((area: any) => ({ key: area.key, surfaces: (area.surfaces ?? []).map((surface: any) => surface.href) }));
    roles[role] = { login, identity: identity.user?.id ?? ctx.actorUserIds[role as DemoRole], areas, todayCount: manifest.today?.items?.length ?? null, workCounts: manifest.work?.counts ?? null };
    await session.request('/api/v1/auth/logout/', 'POST');
  }
  return roles;
}

try {
  if (phase === 'foundation') await advanceClock('2026-12-05T03:30:00Z');
  if (phase === 'operations' || phase === 'verify' || phase === 'academic-results' || phase === 'layout' || phase === 'finance' || phase === 'agenda' || phase === 'current-attendance') await advanceClock('');
  await prepareCompiledFixtureClock();
  await app.start(databaseUrl, { startupTimeoutMs: 90_000, salesDemoFixture: { clockFile, restrictedCaseKey: keys.restrictedCaseKey, cookieSecret: keys.cookieSecret } });
  if (phase === 'foundation') {
    const { seedFoundation } = await import('./foundation.js');
    const ctx = await seedFoundation(newApi, password);
    await verifyIdentities(ctx);
    await writeJson(statePath, {
      database: new URL(databaseUrl).pathname, schoolId: ctx.schoolId, campusId: ctx.campusId, termId: ctx.termId, calendarId: ctx.calendarId,
      batches: ctx.batches, staff: ctx.staff, places: ctx.places, subjects: ctx.subjects, actorUserIds: ctx.actorUserIds,
    });
    console.log(JSON.stringify({ phase, schoolId: ctx.schoolId, learners: ctx.batches.reduce((n,b) => n+b.learners.length,0), staff: ctx.staff.length, actors: Object.keys(ctx.actors) }));
  } else if (phase === 'academics') {
    const { seedAcademics } = await import('./academics.js');
    const ctx = await restoreFoundation();
    const receipt = await seedAcademics(ctx);
    await writeJson(resolve(stateDir,'academics-receipt.json'), receipt ?? { status: 'completed' });
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'academic-results') {
    const { seedAcademicResults } = await import('./academics.js');
    const ctx = await restoreFoundation();
    const receipt = await seedAcademicResults(ctx);
    await writeJson(resolve(stateDir,'academic-results-receipt.json'), receipt);
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'operations') {
    const { seedOperations } = await import('./operations.js');
    const ctx = await restoreFoundation();
    const { seedOrganization } = await import('./foundation.js');
    const organization = await seedOrganization(ctx);
    const receipt = { organization, ...await seedOperations(ctx) };
    await writeJson(resolve(stateDir,'operations-receipt.json'), receipt);
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'layout') {
    const ctx = await restoreFoundation();
    const { seedVirtualCampus } = await import('./layout.js');
    const receipt = await seedVirtualCampus(ctx, stateDir);
    await writeJson(resolve(stateDir,'layout-receipt.json'), receipt);
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'finance') {
    const ctx = await restoreFoundation();
    const { seedSchoolFinance } = await import('./finance.js');
    const receipt = await seedSchoolFinance(ctx);
    await writeJson(resolve(stateDir,'finance-receipt.json'), receipt);
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'agenda') {
    const ctx = await restoreFoundation();
    const { seedSchoolAgenda } = await import('./agenda.js');
    const receipt = await seedSchoolAgenda(ctx);
    await writeJson(resolve(stateDir,'agenda-receipt.json'), receipt);
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'current-attendance') {
    const ctx = await restoreFoundation();
    const { seedCurrentAttendance } = await import('./academics.js');
    const receipt = await seedCurrentAttendance(ctx);
    await writeJson(resolve(stateDir,'current-attendance-receipt.json'), receipt);
    console.log(JSON.stringify({ phase, receipt }));
  } else if (phase === 'verify') {
    const ctx = await restoreFoundation();
    const roles = await verifyRoleReads(ctx);
    await writeJson(resolve(stateDir,'role-verification.json'), roles);
    console.log(JSON.stringify({ phase, roleCount: Object.keys(roles).length, roles }));
  } else throw new Error('Expected foundation, academics, academic-results, operations, layout, finance, agenda, current-attendance or verify.');
} finally { await app.stop(); }
