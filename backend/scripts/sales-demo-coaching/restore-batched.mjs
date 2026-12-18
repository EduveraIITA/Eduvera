import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import pg from 'pg';

// The source must be the plain INSERT-mode pg_dump of the immutable settled
// archive restored into a disposable database. Each chunk contains complete
// generated SQL statements and all chunks share one transaction.
const archive = resolve(process.env.SALES_DEMO_SQL_ARCHIVE ?? '');
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-coaching');
const database = process.env.SALES_DEMO_RESTORE_DATABASE;
const local = /^thatcampus_sales_demo_test_\d+$/.test(database ?? '');
assert.ok(local || database === 'thatcampus_sales_demo_ready', 'Refusing an unrelated database');
const archiveBytes = await readFile(archive);
const sha256 = createHash('sha256').update(archiveBytes).digest('hex');
assert.equal(sha256, process.env.SALES_DEMO_SQL_SHA256, 'Restore archive hash mismatch');
const sql = archiveBytes.toString('utf8').replace(/^\\(?:un)?restrict [A-Za-z0-9]+\n/gm, '');
const blocks = sql.split(/(?=^--\n-- (?:Name|Data for Name):)|(?=^INSERT INTO public\.)/m);
const chunks = [];
let chunk = '';
for (const block of blocks) {
  if (chunk && chunk.length + block.length > 2_000_000) {
    chunks.push(chunk);
    chunk = '';
  }
  chunk += block;
}
if (chunk) chunks.push(chunk);
const proxyPort=Number(process.env.SALES_DEMO_RESTORE_PORT ?? 5447);
assert.ok(local || [5447,5448].includes(proxyPort), 'Use the reviewed sales-demo SQL proxy');
const connection = local
  ? { host: '127.0.0.1', port: 5432, database }
  : { host: '127.0.0.1', port: proxyPort, database, user: 'thatcampus_sales_demo_restore',
      password: JSON.parse(await readFile(join(state, 'keys.json'), 'utf8')).restorePassword,
      connectionTimeoutMillis: 30_000 };
const client = new pg.Client(connection);
await client.connect();
try {
  const target = (await client.query('select current_database() as db')).rows[0];
  assert.equal(target.db, database);
  await client.query('BEGIN');
  if (!local) await client.query('SET LOCAL ROLE thatcampus_sales_demo_owner');
  const objects = (await client.query(`select count(*)::int as count from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname not like 'pg_%' and n.nspname not in ('information_schema')
    and c.relkind in ('r','p','v','m','f')`)).rows[0];
  assert.equal(objects.count, 0, 'Restore target must be empty');
  for (const [index, batch] of chunks.entries()) {
    await client.query(batch);
    console.log(`${index + 1}/${chunks.length} SQL batches`);
  }
  if (!local) await client.query(await readFile(join(state, 'baseline-acl.sql'), 'utf8'));
  await client.query('SET LOCAL search_path TO public');
  const result = (await client.query(`select
    (select count(*)::int from schools) as schools,
    (select count(*)::int from users) as users,
    (select count(*)::int from students) as students,
    (select count(*)::int from event_outbox where published_at is null and dead_lettered_at is null) as pending,
    (select count(*)::int from notifications) as notifications,
    (select count(*)::int from auth_sessions) as sessions`)).rows[0];
  assert.deepEqual(result, { schools: 1, users: 8, students: 120, pending: 0, notifications: 60, sessions: 0 });
  await client.query('COMMIT');
  console.log(JSON.stringify({ database, inputSha256: sha256, chunks: chunks.length, result,
    strictTransaction: true, aclReapplied: !local }));
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
} finally {
  await client.end();
}
