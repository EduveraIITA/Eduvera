import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import pg from 'pg';
import { AppModule } from './dist/app.module.js';
import { DatabaseService } from './dist/database/database.service.js';
import { WorkspaceService } from './dist/workspace/workspace.service.js';
import { liveSessionExecutionEnvironment } from './dist/auth/session-execution-environment.js';
import { executionEnvironmentStorage } from './dist/campus-model-core/execution-time.runtime.js';

if (!process.env.DATABASE_URL?.includes('thatcampus_event_projection_test_') ||
    !process.env.DATABASE_URL.includes('@127.0.0.1:5432/')) throw new Error('Use an isolated local fixture.');
const app = await NestFactory.createApplicationContext(AppModule,{logger:false});
const original = pg.Client.prototype.query;
let capture = null;
pg.Client.prototype.query = function(query, ...args) {
  let measured;
  if (capture) {
    const text = typeof query === 'string' ? query : query?.text;
    if (typeof text === 'string') {
      // Retain only a normalized shape, hash, and table names. Parameter
      // values and raw SQL are deliberately absent from the audit artifact.
      const shape = text.replace(/\s+/g,' ').trim();
      const fingerprint = createHash('sha256').update(shape).digest('hex').slice(0,12);
      const tables = [...new Set([...shape.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+"?([a-z_][a-z_0-9]*)"?/gi)].map(match=>match[1]))];
      const operation = shape.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? '?';
      const item = capture.get(fingerprint) ?? {fingerprint, operation, tables, count:0, totalMs:0, maxMs:0};
      measured = item;
      item.count++;
      capture.set(fingerprint,item);
    }
  }
  if (!measured) return original.apply(this,[query,...args]);
  const start = performance.now();
  const record = () => {
    const elapsed=performance.now()-start;
    measured.totalMs+=elapsed;
    measured.maxMs=Math.max(measured.maxMs,elapsed);
  };
  const index=args.length-1;
  if (typeof args[index]==='function') {
    const callback=args[index];
    args[index]=function(...values){record();return callback.apply(this,values)};
    return original.apply(this,[query,...args]);
  }
  const result=original.apply(this,[query,...args]);
  if(result&&typeof result.then==='function')return result.then(value=>{record();return value},error=>{record();throw error});
  return result;
};
try {
  const db = app.get(DatabaseService), service = app.get(WorkspaceService);
  const school = await db.selectFrom('schools').select('id').where('name','=','Aaroh Learning Centre').executeTakeFirstOrThrow();
  for (const username of ['dc_admin','dc_teacher','dc_parent','dc_ops']) {
    const account = await db.selectFrom('users').select(['id','username','email','first_name','last_name','role','is_active']).where('username','=',username).executeTakeFirstOrThrow();
    const user = {...account,active_school_id:school.id};
    const {environment,view} = liveSessionExecutionEnvironment(school.id);
    for (const navigationOnly of [false,true]) {
      capture=new Map();
      const started=performance.now();
      const result=await executionEnvironmentStorage.run(environment,()=>service.manifest(user,environment,view,{navigationOnly,includeAgenda:!navigationOnly}));
      const duration=Math.round(performance.now()-started);
      const shapes=[...capture.values()].map(item=>({...item,totalMs:Math.round(item.totalMs*10)/10,maxMs:Math.round(item.maxMs*10)/10}));capture=null;
      assert.equal(result.work.coverage,'complete');
      assert.ok(result.read_cursor);
      console.log(JSON.stringify({username,navigationOnly,duration,queries:shapes.reduce((sum,row)=>sum+row.count,0),shapes}));
    }
  }
} finally {
  pg.Client.prototype.query=original;
  await app.close();
}
