import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
const pool = new Pool({ connectionString: isolated ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/unused', max: 1 });
afterAll(() => pool.end());

describe.skipIf(!isolated)('responsibility class label upgrade', () => {
  it('repairs only generated Live labels and formats subsequent batch and class projections', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const school = (await client.query("INSERT INTO schools(name,code) VALUES('Label test',$1) RETURNING id", [`label-${randomUUID().slice(0, 8)}`])).rows[0]!.id;
      const groups = (await client.query(`INSERT INTO class_sections(school_id,academic_year,grade,section,cohort_kind) VALUES
        ($1,'2026-27','JEE Dropper','Batch A','coaching_batch'),
        ($1,'2026-27','Grade 10','A','class'),
        ($1,'2026-27','Custom','B','class'),
        ($1,'2026-27','Named','C','class') RETURNING id,grade`, [school])).rows;
      const id = (grade: string) => groups.find(group => group.grade === grade)!.id;
      await client.query(`UPDATE campus_model_entities SET label=CASE domain_id
        WHEN $2::text THEN 'Class JEE DropperBatch A'
        WHEN $3::text THEN 'Class Grade 10A'
        WHEN $4::text THEN 'Class CustomB' ELSE 'My custom name' END,
        metadata=CASE WHEN domain_id=$4::text THEN '{}'::jsonb ELSE metadata END
        WHERE school_id=$1 AND domain='academic_structure' AND domain_id=ANY($5::text[])`,
      [school, id('JEE Dropper'), id('Grade 10'), id('Custom'), groups.map(group => group.id)]);
      const simulation = `scenario:${randomUUID()}:run:${randomUUID()}`;
      await client.query(`INSERT INTO execution_environment_namespaces(namespace_id,realm_id,environment_kind,source_namespace_id,status,expires_at)
        SELECT $2,realm_id,'simulation',namespace_id,'active',now()+interval '1 day' FROM execution_environment_namespaces
        WHERE namespace_id='live:'||$1::text`, [school, simulation]);
      await client.query(`INSERT INTO campus_model_entities(school_id,realm_id,environment_namespace_id,kind,domain,domain_id,label,lifecycle_state,source_revision,metadata)
        SELECT school_id,realm_id,$3,kind,domain,domain_id,label,lifecycle_state,source_revision,metadata
        FROM campus_model_entities WHERE school_id=$1 AND domain='academic_structure' AND domain_id=$2::text`, [school, id('JEE Dropper'), simulation]);
      const definition = (await client.query("SELECT pg_get_functiondef('ensure_live_responsibility_scope(uuid,text,uuid)'::regprocedure) AS source")).rows[0].source as string;
      expect(definition).toContain('academic_class_label(section.cohort_kind,section.grade,section.section)');
      await client.query(definition.replace('academic_class_label(section.cohort_kind,section.grade,section.section)', "'Class '||section.grade||section.section"));
      await client.query(await readFile(new URL('../migrations/348_responsibility_class_labels.sql', import.meta.url), 'utf8'));
      const labels = async () => (await client.query("SELECT domain_id,label FROM campus_model_entities WHERE school_id=$1 AND domain='academic_structure' AND environment_namespace_id='live:'||$1::text", [school])).rows;
      expect(await labels()).toEqual(expect.arrayContaining([
        expect.objectContaining({ domain_id: id('JEE Dropper'), label: 'JEE Dropper Batch A' }),
        expect.objectContaining({ domain_id: id('Grade 10'), label: 'Class Grade 10 A' }),
        expect.objectContaining({ domain_id: id('Custom'), label: 'Class CustomB' }),
        expect.objectContaining({ domain_id: id('Named'), label: 'My custom name' }),
      ]));
      const simulated = (await client.query("SELECT label FROM campus_model_entities WHERE environment_namespace_id=$1 AND domain_id=$2::text", [simulation, id('JEE Dropper')])).rows[0];
      expect(simulated?.label).toBe('Class JEE DropperBatch A');
      await client.query("UPDATE class_sections SET section='Batch B' WHERE id=$1", [id('JEE Dropper')]);
      expect(await labels()).toEqual(expect.arrayContaining([expect.objectContaining({ domain_id: id('JEE Dropper'), label: 'JEE Dropper Batch B' })]));
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
