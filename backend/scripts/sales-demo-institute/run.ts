import { readFile, writeFile, rename, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { IsolatedAppHttp } from '../../test/isolated-app-http.test-support.js';
import { requireIsolatedTestDatabaseUrl } from '../../test/test-database.js';
import { demoLogins, type InstituteContext, type DemoRole } from './shared.js';

const databaseUrl = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
if (!/^\/thatcampus_sales_demo_test_\d+$/u.test(new URL(databaseUrl).pathname)) {
  throw new Error('Refusing to seed anything except a dedicated engineering sales-demo fixture database.');
}
const stateDir = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-institute');
const keys = JSON.parse(await readFile(resolve(stateDir, 'keys.json'), 'utf8'));
const password = (await readFile(resolve(stateDir, 'password'), 'utf8')).trim();
if (!password || password.length < 12) throw new Error('Provide the agreed shared password outside source.');
const clockName = process.env.SALES_DEMO_CLOCK_NAME ?? 'clock.txt';
if (!/^clock(?:-[a-z]+)?\.txt$/u.test(clockName)) throw new Error('Invalid fixture clock name.');
const clockFile = resolve(stateDir, clockName);
const phase = process.argv[2];
const foundationInstant = '2026-07-20T03:30:00Z';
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

// The initial realm trigger uses a PostgreSQL wall-clock default. In the
// empty disposable donor only, bind that one timestamp to the fixture clock
// during ordinary institution creation. Contract validation and all actor,
// receipt, version and effective-date checks continue to execute normally.
async function prepareFoundationContractClock(): Promise<() => Promise<void>> {
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const result = await db.query(`SELECT current_database() AS database,
      (SELECT count(*)::int FROM schools) AS schools,
      (SELECT count(*)::int FROM realm_model_contract_activations) AS activations,
      (SELECT column_default FROM information_schema.columns WHERE table_schema='public'
        AND table_name='realm_model_contract_activations' AND column_name='effective_from') AS default_value`);
    const value = result.rows[0];
    if (value.database !== new URL(databaseUrl).pathname.slice(1) || value.schools !== 0 || value.activations !== 0 || value.default_value !== 'now()') {
      throw new Error('Initial contract clock requires the exact empty isolated donor and ordinary timestamp default.');
    }
    await db.query("ALTER TABLE public.realm_model_contract_activations ALTER COLUMN effective_from SET DEFAULT TIMESTAMPTZ '2026-07-20T03:30:00Z'");
  } finally { await db.end(); }
  return async () => {
    const restore = new Client({ connectionString: databaseUrl });
    await restore.connect();
    try {
      await restore.query('ALTER TABLE public.realm_model_contract_activations ALTER COLUMN effective_from SET DEFAULT now()');
      const result = await restore.query(`SELECT count(*)::int AS activations,
        count(*) FILTER(WHERE effective_from=TIMESTAMPTZ '2026-07-20T03:30:00Z')::int AS exact_clock
        FROM public.realm_model_contract_activations`);
      await writeJson(resolve(stateDir,'foundation-clock-receipt.json'),{...result.rows[0], default_restored: true, fixture_instant:foundationInstant});
    } finally { await restore.end(); }
  };
}

async function restoreFoundation(): Promise<InstituteContext> {
  const state = JSON.parse(await readFile(statePath, 'utf8'));
  const { database, ...data } = state;
  if (database !== new URL(databaseUrl).pathname) throw new Error('Foundation belongs to another engineering database.');
  const actors = {} as InstituteContext['actors'];
  for (const [role, email] of Object.entries(demoLogins)) {
    const session = newApi();
    await session.login(email, password, state.schoolId);
    actors[role as DemoRole] = session;
  }
  return { ...data, actors, advanceClock };
}

async function verifyIdentities(ctx: InstituteContext) {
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

async function verifyRoleReads(ctx: InstituteContext) {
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

let restoreContractClock: (() => Promise<void>) | undefined;
try {
  await advanceClock(phase === 'foundation' ? foundationInstant : phase === 'academics' ? '2026-12-01T03:30:00Z' : '');
  await prepareCompiledFixtureClock();
  const foundation = phase === 'foundation' ? await import('./foundation.js') : undefined;
  const readRecipientProof = foundation ? await foundation.prepareRecipientMailbox(process.env.ISOLATED_APP_HTTP_COMPILED_ROOT!, stateDir, databaseUrl) : undefined;
  if (foundation) restoreContractClock = await prepareFoundationContractClock();
  await app.start(databaseUrl, { startupTimeoutMs: 90_000, salesDemoFixture: { clockFile, restrictedCaseKey: keys.restrictedCaseKey, cookieSecret: keys.cookieSecret } });
  if (phase === 'foundation') {
    if (!foundation || !readRecipientProof) throw new Error('Isolated recipient mailbox required.');
    const ctx = await foundation.seedFoundation(newApi, password, readRecipientProof);
    await verifyIdentities(ctx);
    const { actors: _actors, advanceClock: _clock, ...data } = ctx;
    await writeJson(statePath, { ...data, database: new URL(databaseUrl).pathname });
    console.log(JSON.stringify({ phase, schoolId: ctx.schoolId, campuses: ctx.campuses.map(c => ({ key: c.key, learners: c.intakes.reduce((n,i) => n+i.learners.length, 0), staff: c.staff.length, places: Object.keys(c.places).length })), accounts: Object.keys(ctx.actorUserIds) }));
  } else {
    const ctx = await restoreFoundation();
    let receipt: unknown;
    if (phase === 'academics') {
      const { seedAcademics } = await import('./academics.js');
      receipt = await seedAcademics(ctx, stateDir);
    } else if (phase === 'attendance') {
      const { seedAttendance } = await import('./academics.js');
      receipt = await seedAttendance(ctx, stateDir);
    } else if (phase === 'results') {
      const { seedResults } = await import('./academics.js');
      receipt = await seedResults(ctx, stateDir);
    } else if (phase === 'assessment-work') {
      const { seedAssessmentWork } = await import('./academics.js');
      receipt = await seedAssessmentWork(ctx, stateDir);
    } else if (phase === 'assignments') {
      const { seedAssignments } = await import('./academics.js');
      receipt = await seedAssignments(ctx, stateDir);
    } else if (phase === 'operations') {
      const { seedOperations } = await import('./operations.js');
      receipt = await seedOperations(ctx);
    } else if (phase === 'finance') {
      const { seedFinance } = await import('./finance.js');
      receipt = await seedFinance(ctx);
    } else if (phase === 'agenda') {
      const { seedAgenda } = await import('./agenda.js');
      receipt = await seedAgenda(ctx);
    } else if (phase === 'layout') {
      const { seedVirtualCampuses } = await import('./layout.js');
      receipt = await seedVirtualCampuses(ctx, stateDir);
    } else if (phase === 'verify') {
      receipt = await verifyRoleReads(ctx);
    } else throw new Error('Expected foundation, academics, attendance, results, assignments, operations, finance, agenda, layout or verify.');
    await writeJson(resolve(stateDir, `${phase}-receipt.json`), receipt ?? { status: 'completed' });
    console.log(JSON.stringify({ phase, status: 'completed' }));
  }
} finally {
  try { await app.stop(); } finally { await restoreContractClock?.(); }
}
