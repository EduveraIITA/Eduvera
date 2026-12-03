import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { DatabaseService } from '../src/database/database.service.js';
import type { sourceBoundFacilitiesReport } from '../src/facilities/facilities.contracts.js';
import { createFacilitiesFixture } from './facilities.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated=process.env.TEST_DATABASE_ISOLATED==='true';
if(isolated)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)('Exact source-bound repair reports through the Facilities API',()=>{
 let db:DatabaseService;
 beforeAll(()=>{db=new DatabaseService();});
 afterAll(async()=>{await db?.destroy();});

 async function readyCampus(){
  const f=await createFacilitiesFixture(db);
  const settings=await f.run(()=>f.facilities.saveSettings(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:0,
   handler_person_id:f.custodianPersonId,verifier_mode:'reporter'}));
  const updateSettings=()=>f.run(()=>f.facilities.saveSettings(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:settings.revision,
   handler_person_id:f.custodianPersonId,verifier_mode:'handler'}));
  const input:z.input<typeof sourceBoundFacilitiesReport>={command_id:randomUUID(),expected_revision:0,expected_intake_revision:settings.revision,
   location_note:'Fictional west staircase',problem:'Fictional loose stair tread',space_id:null,holding_id:null,asset_impact:null,urgent:false};
  const count=()=>db.selectFrom('facilities_repairs').select('id').where('school_id','=',f.schoolId).execute();
  return {...f,input,settings,updateSettings,count};
 }

 it('admits a preconditioned ordinary API report only for its exact current or retained intake revision',async()=>{
  const f=await readyCampus();
  const reviewed=(input:z.input<typeof sourceBoundFacilitiesReport>)=>f.run(()=>f.facilities.report(f.borrower,f.schoolId,input));
  await expect(reviewed({...f.input,workspace_review:{thread_id:randomUUID()}} as typeof f.input)).rejects.toThrow();
  expect(await f.count()).toEqual([]);
  await expect(reviewed(f.input)).resolves.toMatchObject({id:f.input.command_id,revision:1,state:'reported'});
  await f.updateSettings();
  await expect(reviewed(f.input)).resolves.toMatchObject({id:f.input.command_id,revision:1,state:'reported'});
  await expect(reviewed({...f.input,expected_intake_revision:2})).rejects.toThrow(/repair intake changed/i);
  await expect(reviewed({...f.input,command_id:randomUUID()})).rejects.toThrow(/repair intake changed/i);
  expect(await f.count()).toEqual([{id:f.input.command_id}]);
 });
});
