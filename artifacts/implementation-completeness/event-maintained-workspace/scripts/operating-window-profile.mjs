import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
const backend = resolve(process.env.BACKEND_CWD || 'backend');
const require = createRequire(`${backend}/package.json`);
require('reflect-metadata');
const { Kysely, DummyDriver, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } = require('kysely');
const { Pool } = require('pg');
const { CampusModelCoreService } = await import(pathToFileURL(`${backend}/dist/campus-model-core/campus-model-core.service.js`));
const url = new URL(process.env.DATABASE_URL);
assert.ok(['localhost','127.0.0.1'].includes(url.hostname) && /[_-]test[_-]/u.test(url.pathname), 'Disposable local database required');
const pool = new Pool({connectionString:url.toString(),options:'-c statement_timeout=15000'});
let compiled;
class Capture extends DummyDriver {
  async acquireConnection() {
    return { async executeQuery(query) { compiled = query; return {rows:[]}; }, async *streamQuery() { yield {rows:[]}; } };
  }
}
const db = new Kysely({dialect:{createDriver:()=>new Capture(),createAdapter:()=>new PostgresAdapter(),createQueryCompiler:()=>new PostgresQueryCompiler(),createIntrospector:d=>new PostgresIntrospector(d)}});
try {
  const ids = (await pool.query(`SELECT school.id school,agent.id agent FROM schools school JOIN campus_model_agents agent ON agent.school_id=school.id
    JOIN campus_model_agent_endpoints endpoint ON endpoint.agent_id=agent.id JOIN users account ON account.id=endpoint.user_id
    WHERE school.name='Aaroh Learning Centre' AND account.username='dc_admin' LIMIT 1`)).rows[0];
  assert.ok(ids);
  const at=new Date(), inputs=Array.from({length:8},(_,index)=>{
    const start=new Date(at); start.setUTCDate(start.getUTCDate()+index); start.setUTCHours(0,0,0,0);
    const end=new Date(start.getTime()+86400000);
    return {school_id:ids.school,date:start.toISOString().slice(0,10),recorded_as_of:at.toISOString(),responsible_agent_id:ids.agent,
      overlap:{starts_at:start.toISOString(),ends_at:end.toISOString()}};
  });
  await new CampusModelCoreService(db).listOperatingDays(inputs);
  const result=await pool.query('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+compiled.sql,compiled.parameters);
  const plan=result.rows[0]['QUERY PLAN'][0];
  const nodes=[];
  function walk(node) {
    nodes.push({type:node['Node Type'],relation:node['Relation Name'],rows:node['Actual Rows'],loops:node['Actual Loops'],ms:node['Actual Total Time']});
    for(const child of node.Plans||[])walk(child);
  }
  walk(plan.Plan);
  console.log(JSON.stringify({windowCount:inputs.length,planningMs:plan['Planning Time'],executionMs:plan['Execution Time'],estimatedCost:plan.Plan['Total Cost'],nodes},null,2));
} finally { await db.destroy(); await pool.end(); }
