/** Drain only the isolated coaching seed with the ordinary application worker.
 * Keep all event history, delivery receipts and normal domain authorization. */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { once } from 'node:events';
import { Client } from 'pg';
import { requireIsolatedTestDatabaseUrl } from '../../test/test-database.js';

const url = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
const database = new URL(url).pathname;
if (!/^\/thatcampus_sales_demo_test_\d+$/u.test(database)) throw new Error('Refusing to settle a non-demo database.');
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-coaching');
const foundation = JSON.parse(await readFile(join(state,'foundation.json'),'utf8'));
if (foundation.database !== database) throw new Error('Demo seed state belongs to another database.');
const keys = JSON.parse(await readFile(join(state,'keys.json'),'utf8'));
const compiled = await realpath(process.env.ISOLATED_APP_HTTP_COMPILED_ROOT ?? '');
const temporary = await realpath(process.env.TMPDIR ?? '/tmp');
if (!compiled.startsWith(`${temporary}/thatcampus-visit-onboarding-build-`) || !compiled.endsWith('/dist')) throw new Error('Use a disposable compiled application.');
const port = 8118;
const origin = `http://127.0.0.1:${port}`;
const log = createWriteStream(join(state,'ordinary-worker.log'),{mode:0o600});
const worker = spawn(process.execPath,[join(compiled,'main.js')],{env:{
  PATH:process.env.PATH,NODE_ENV:'development',DEPLOYMENT_ENVIRONMENT:'development',HOST:'127.0.0.1',PORT:String(port),
  DATABASE_URL:url,EVENT_DATABASE_URL:url,COOKIE_SECRET:keys.cookieSecret,RESTRICTED_CASE_ENCRYPTION_KEY:keys.restrictedCaseKey,
  COOKIE_SECURE:'false',RATE_LIMIT_STORE:'memory',PUBLIC_URL:origin,ALLOWED_ORIGINS:origin,DATABASE_POOL_MAX:'5',
  EVENT_BATCH_SIZE:'100',EVENT_WORKER_INTERVAL_MS:'500',DEMO_MODE:'false',PUBLIC_DEMO_ENABLED:'false',DEMO_PROFILE_SWITCHER_ENABLED:'false',
  INVITATION_EMAIL_ENABLED:'false',RAZORPAY_ENABLED:'false',TELEGRAM_BOT_ENABLED:'false',HOSTED_CAMPUS_SIMULATOR_ENABLED:'false',
  SIMULATION_GC_ENABLED:'false',PHOTO_ATTENDANCE_ENABLED:'false',AGENT_ENABLED:'false',AGENT_PROVIDER:'ollama',AI_PROVIDER:'mock',MATRIX_ENABLED:'false',
  SPA_DIST_DIR:'/nonexistent-sales-demo-worker-spa',UPLOAD_DIR:join(state,'local-dev-files'),PGOPTIONS:'-c jit=off',LOG_LEVEL:'warn',
},stdio:['ignore','pipe','pipe']});
worker.stdout.pipe(log,{end:false});worker.stderr.pipe(log,{end:false});
const db=new Client({connectionString:url});
let summary: Record<string, unknown> | undefined;
try {
  await db.connect();
  const deadline=Date.now()+180_000;
  while(Date.now()<deadline) {
    if(worker.exitCode!==null) throw new Error('Ordinary demo worker stopped before settling. Inspect its private log.');
    const response=await fetch(`${origin}/readyz`,{signal:AbortSignal.timeout(2000)}).catch(()=>null);
    if(response?.ok) {
      const result=await db.query(`SELECT count(*) FILTER(WHERE published_at IS NOT NULL)::int AS published,
        count(*) FILTER(WHERE published_at IS NULL AND dead_lettered_at IS NULL)::int AS pending,
        count(*) FILTER(WHERE dead_lettered_at IS NOT NULL)::int AS dead_letters FROM event_outbox`);
      const row=result.rows[0];
      if(row.dead_letters) throw new Error('Demo event delivery contains retained dead letters. Reconcile before deploying.');
      if(row.pending===0) { summary=row;break; }
    }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  if(!summary) throw new Error('Demo event outbox did not settle within the bounded wait.');
} finally {
  const ended=once(worker,'exit');if(worker.exitCode===null){worker.kill('SIGTERM');await ended;}
  log.end();await db.end();
}
const verification=new Client({connectionString:url});
await verification.connect();
try {
  const result=await verification.query(`SELECT (SELECT count(*)::int FROM schools) AS schools,
    (SELECT count(*)::int FROM notifications) AS notifications,
    (SELECT count(*)::int FROM auth_sessions) AS sessions,
    (SELECT count(*)::int FROM auth_account_tokens WHERE consumed_at IS NULL AND expires_at>now()) AS active_verification_tokens`);
  if(result.rows[0].schools!==1||result.rows[0].active_verification_tokens!==0) throw new Error('Unexpected demo account state.');
  // The auth owner deletes a session on logout. Revocation at this fixture-only
  // export boundary prevents any seed session from being transported to hosting.
  await verification.query('BEGIN');
  const accounts=Object.values(foundation.actorUserIds);
  const revoked=await verification.query('DELETE FROM auth_sessions WHERE user_id=ANY($1::uuid[])',[accounts]);
  if(revoked.rowCount!==result.rows[0].sessions) throw new Error('Unexpected seed session; refuse export.');
  await verification.query('COMMIT');
  const receipt={...summary,...result.rows[0],sessions:0,revoked:revoked.rowCount};
  await writeFile(join(state,'ordinary-worker-receipt.json'),JSON.stringify(receipt,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify(receipt));
} catch(error){await verification.query('ROLLBACK').catch(()=>{});throw error;} finally{await verification.end();}
