import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
describe.skipIf(!enabled)('Runtime projection RLS', () => {
  it('permits server roles to maintain facts and append receipts while other roles remain denied', async () => {
    const pool = new Pool({ connectionString: requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) });
    const connection = await pool.connect();
    try {
      await connection.query('BEGIN');
      // Isolated test DB: CI does not normally provision the cloud runtime roles.
      await connection.query(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='thatcampus_dt_runtime') THEN CREATE ROLE thatcampus_dt_runtime NOLOGIN NOBYPASSRLS; END IF; END $$`);
      await connection.query('CREATE ROLE thatcampus_test_untrusted NOLOGIN NOBYPASSRLS');
      await connection.query('GRANT USAGE ON SCHEMA public TO thatcampus_dt_runtime,thatcampus_test_untrusted');
      const facts = ['campus_model_workspace_repair_facts','campus_model_workspace_resource_loan_facts','campus_model_workspace_dining_facts','campus_model_workspace_accommodation_facts'];
      const receipts = ['invitation_state_receipts','gate_pass_invalidation_receipts','fee_checkout_status_receipts','private_owner_change_receipts'];
      const existing = await connection.query(`SELECT 1 FROM pg_policies WHERE policyname='runtime_thatcampus_dt_runtime' AND tablename=$1`,[facts[0]]);
      if (!existing.rowCount) await connection.query(await readFile(new URL('../migrations/419_workspace_runtime_row_policies.sql',import.meta.url),'utf8'));
      for (const table of [...facts,...receipts]) {
        await connection.query(`GRANT SELECT ON public.${table} TO thatcampus_test_untrusted`);
        const owner = await connection.query(`SELECT count(*)::int AS n FROM public.${table}`);
        const row = (await connection.query(`SELECT relrowsecurity FROM pg_class WHERE oid=$1::regclass`,[table])).rows[0];
        expect(row.relrowsecurity).toBe(true);
        const policies = await connection.query('SELECT cmd FROM pg_policies WHERE tablename=$1 AND $2=ANY(roles::text[])',[table,'thatcampus_dt_runtime']);
        expect(policies.rows.map(value=>value.cmd).sort()).toEqual(facts.includes(table)?['ALL']:['INSERT','SELECT']);
        await connection.query('SET LOCAL ROLE thatcampus_dt_runtime');
        expect((await connection.query(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n).toBe(owner.rows[0].n);
        expect((await connection.query(`SELECT has_table_privilege(current_user,$1,'INSERT') AS allowed`,[table])).rows[0].allowed).toBe(true);
        expect((await connection.query(`SELECT has_table_privilege(current_user,$1,'UPDATE') AS allowed`,[table])).rows[0].allowed).toBe(facts.includes(table));
        await connection.query('RESET ROLE');
        await connection.query('SET LOCAL ROLE thatcampus_test_untrusted');
        expect((await connection.query(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n).toBe(0);
        await connection.query('RESET ROLE');
      }
    } finally {
      await connection.query('ROLLBACK');
      connection.release();
      await pool.end();
    }
  });
});
