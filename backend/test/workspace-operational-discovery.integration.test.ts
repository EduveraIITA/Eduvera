import { currentPersonRecipients } from "../src/campus-model-core/human-agent-account-projections.js";
import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { ResponsibilityProjectionService } from "../src/campus-model-core/responsibility-projection.service.js";
import { runWorkspaceReadAuthority } from "../src/campus-model-core/workspace-read-authority.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { WorkspaceRepository } from "../src/workspace/workspace.repository.js";
import { accommodationServices } from "./accommodation.test-support.js";
import { diningServices } from "./dining.test-support.js";
import { createFacilitiesFixture } from "./facilities.test-support.js";
import { resourceLoanRequest } from "./resource-loans.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled=process.env.TEST_DATABASE_ISOLATED === "true";
types.setTypeParser(1082,value=>value);
const db=new Kysely<Database>({dialect:new PostgresDialect({pool:new Pool({connectionString:enabled?requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL):"postgresql://invalid.invalid/operational_discovery_unused_test",max:3})})}) as DatabaseService;
beforeAll(()=>{process.env.INVITATION_EMAIL_ENABLED="false"});
afterAll(()=>db.destroy());

describe.skipIf(!enabled)("Core batched operational discovery",()=>{
  it("keeps canonical recipient batches identical to exact current identity and rejects revoked membership",async()=>{
    const f=await createFacilitiesFixture(db);
    const people=[f.custodianPersonId,f.borrowerPersonId,randomUUID()];
    await f.run(async()=>{
      const compare=()=>db.transaction().execute(async tx=>{
        const at=new Date(f.now),batch=await currentPersonRecipients(tx,f.schoolId,[...people,people[0]!],at);
        for(const person of people){
          const one=await f.core.resolvePersonAgent(tx,{school_id:f.schoolId,person_id:person,at:f.now});
          if(one.acting&&one.person_id===person)expect(batch.get(person)).toMatchObject({person_id:person,user_id:one.user_id});
          else expect(batch.has(person)).toBe(false);
        }
        const users=[f.user.id,f.borrower.id];
        const all=(await sql<{person_id:string;user_id:string}>`SELECT person_id,user_id FROM campus_model_current_account_endpoints_for_accounts(${f.schoolId}::uuid,${users}::uuid[],${at}::timestamptz) ORDER BY person_id,user_id`.execute(tx)).rows;
        const separate=(await f.core.listCurrentAccountEndpoints(tx,{school_id:f.schoolId,at:f.now})).filter(row=>users.includes(row.user_id));
        expect(all).toEqual(separate.sort((left,right)=>left.person_id.localeCompare(right.person_id)||left.user_id.localeCompare(right.user_id)));
        return batch;
      });
      expect((await compare()).has(f.borrowerPersonId)).toBe(true);
      await db.updateTable("school_memberships").set({is_active:false}).where("school_id","=",f.schoolId).where("user_id","=",f.borrower.id).execute();
      expect((await compare()).has(f.borrowerPersonId)).toBe(false);
    });
  },60000);
  it("matches four independent owning-domain projections for the actual director and neutral member",async()=>{
    const f=await createFacilitiesFixture(db), {accommodation}=accommodationServices(db), {dining}=diningServices(db);
    await f.run(async()=>{
      await f.facilities.saveSettings(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:0,handler_person_id:f.custodianPersonId,verifier_mode:"reporter"});
      await f.facilities.report(f.borrower,f.schoolId,{command_id:randomUUID(),expected_revision:0,problem:"Synthetic fixture repair",location_note:"Synthetic location"});
      await f.resources.issue(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:0,holding_id:f.holdingId,borrower_person_id:f.borrowerPersonId,
        due_at:new Date(Date.parse(f.now)+86_400_000).toISOString(),custody_confirmed:true,custody_purpose:"Synthetic presence verification"});
      const space=await f.topology.createSpace(f.user,f.schoolId,{campus_id:f.campusId,name:"Fixture dining hall",code:"DINING",kind:"other"},resourceLoanRequest(f.user));
      await dining.saveService(f.user,f.schoolId,{command_id:randomUUID(),expected_revision:0,name:"Fixture lunch",coordinator_person_id:f.custodianPersonId,space_id:space.id});
      const repository=new WorkspaceRepository(db,new ResponsibilityProjectionService(f.core),f.core);
      const environment=executionEnvironmentStorage.getStore()!;
      for (const user of [f.user,f.borrower]){
        const snapshot=await repository.load({user_id:user.id,school_id:f.schoolId,at:new Date(f.now),execution_environment:environment});
        expect(snapshot.read_authority).toBeTruthy();
        const actual=await runWorkspaceReadAuthority(snapshot.read_authority,()=>Promise.resolve(repository.operationalDiscovery(user,snapshot,new Date(f.now))));
        expect(actual).toMatchObject({resources:await f.resources.discovery(user,f.schoolId),facilities:await f.facilities.discovery(user,f.schoolId),
          accommodation:await accommodation.discovery(user,f.schoolId),dining:await dining.discovery(user,f.schoolId)});
        expect(actual?.facilities.has_repairs).toBe(true);
        expect(actual?.workSources).toMatchObject({facilities:true,resources:false,accommodation:false,dining:false,visits:false,gate:false,staffLeave:false});
        expect(actual?.dining.has_services).toBe(true);
        if(user.id===f.borrower.id)expect(actual?.resources.has_loans).toBe(true);
        await repository.assertReadAuthority(snapshot.read_authority!);
      }
    });
  },60000);
});
