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
  it("declares an accepted future account-end transition only for the affected current actor",async()=>{
    const f=await createFacilitiesFixture(db), repository=new WorkspaceRepository(db,new ResponsibilityProjectionService(f.core),f.core);
    await f.run(async()=>{
      const at=new Date(f.now), until=new Date(at.getTime()+30_000).toISOString();
      const current=await db.transaction().execute(tx=>f.core.resolveAccountEndpoint(tx,{school_id:f.schoolId,user_id:f.borrower.id,at:f.now}));
      if(!current.acting) throw new Error("Fixture borrower is unavailable");
      const endpoint=await db.selectFrom("campus_model_agent_endpoints").select("revision").where("id","=",current.endpoint_id).executeTakeFirstOrThrow();
      await db.transaction().execute(tx=>f.core.closeAccountEndpoint(tx,{
        school_id:f.schoolId,endpoint_id:current.endpoint_id,actor_user_id:f.user.id,
        expected_revision:endpoint.revision,effective_at:until,disposition:"ended",
        reason:"Fictional scheduled account transition",source_domain:"people",source_record_id:current.endpoint_id,
        source_revision:endpoint.revision+1,idempotency_key:randomUUID(),
      }));
      const environment=executionEnvironmentStorage.getStore()!;
      const deadline=async(user:typeof f.user)=>{
        const snapshot=await repository.load({user_id:user.id,school_id:f.schoolId,at,execution_environment:environment});
        return runWorkspaceReadAuthority(snapshot.read_authority,async()=>(await repository.operationalDiscovery(user,snapshot,at))?.nextTransition);
      };
      expect(await deadline(f.borrower)).toBe(until);
      expect(await deadline(f.user)).not.toBe(until);
      const expired=await db.transaction().execute(tx=>f.core.resolveAccountEndpoint(tx,{school_id:f.schoolId,user_id:f.borrower.id,at:until}));
      expect(expired.acting).toBe(false);
    });
  },60000);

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
      const completed=await f.facilities.report(f.borrower,f.schoolId,{command_id:randomUUID(),expected_revision:0,problem:"Synthetic completed repair",location_note:"Synthetic location"});
      const accepted=await f.facilities.act(f.user,f.schoolId,completed.id,{command_id:randomUUID(),expected_revision:completed.revision,action:"accept"});
      const fixed=await f.facilities.act(f.user,f.schoolId,completed.id,{command_id:randomUUID(),expected_revision:accepted.revision,action:"complete",note:"Synthetic repair complete."});
      await f.facilities.act(f.borrower,f.schoolId,completed.id,{command_id:randomUUID(),expected_revision:fixed.revision,action:"verify"});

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
        const directRecent=await f.facilities.recentVerifiedWork(user,f.schoolId);
        expect(directRecent).toHaveLength(1);
        const groupedRecent=await runWorkspaceReadAuthority(snapshot.read_authority,()=>f.facilities.recentVerifiedWork(user,f.schoolId,{},actual?.recentRepairFacts));
        expect(groupedRecent).toEqual(directRecent);
        expect(actual?.workSources.recentRepairs).toBe(true);

        expect(actual?.workSources).toMatchObject({facilities:true,resources:false,accommodation:false,dining:false,visits:false,gate:false,staffLeave:false});
        expect(actual?.dining.has_services).toBe(true);
        if(user.id===f.borrower.id)expect(actual?.resources.has_loans).toBe(true);
        await repository.assertReadAuthority(snapshot.read_authority!);
      }
      const beforeRevocation=await repository.load({user_id:f.borrower.id,school_id:f.schoolId,at:new Date(f.now),execution_environment:environment});
      await db.updateTable("school_memberships").set({is_active:false}).where("school_id","=",f.schoolId).where("user_id","=",f.borrower.id).execute();
      await expect(repository.assertReadAuthority(beforeRevocation.read_authority!)).rejects.toThrow("access changed while loading");
    });
  },60000);
});
