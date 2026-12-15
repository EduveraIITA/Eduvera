import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import type { Database } from '../src/database/types.js';
import { DepartureCoordinationService } from '../src/departure-coordination/departure-coordination.service.js';
import { TransportDutyModelBridgeService } from '../src/departure-coordination/transport-duty-model-bridge.service.js';
import { GateService } from '../src/gate/gate.service.js';
import { GovernanceService } from '../src/governance/governance.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/guardian_pickup_unused_test';
const target = process.env.GUARDIAN_PICKUP_SIMULATION_TEST_TARGET_URL;
types.setTypeParser(1082, value => value);
const live = new Kysely<Database>({dialect: new PostgresDialect({pool: new Pool({connectionString: source,max: 3})})}) as DatabaseService;
afterAll(() => live.destroy());
function services(db: DatabaseService) {
  const scope = new ExecutionDataPlaneScope(), core = new CampusModelCoreService(db, scope);
  const events = new SchoolEventService(db, core, core, scope);
  return { gate: new GateService(db, events, core), departure: new DepartureCoordinationService(db, events, new TransportDutyModelBridgeService(new GovernanceService(db, events, core), core)) };
}
async function fixture() {
  const f = await createClassPracticeFixture(live);
  const { gate, departure } = services(live);
  const school = f.schoolId, learner = f.learner.id;
  await live.insertInto('departure_policies').values({school_id:school,change_cutoff:'23:59:59'}).onConflict(conflict =>
    conflict.column('school_id').doUpdateSet({change_cutoff:'23:59:59'})).execute();
  const relation = await live.selectFrom('guardian_relationships').select('id').where('school_id','=',school).where('student_id','=',learner).executeTakeFirstOrThrow();
  const authority = await departure.createAuthority(f.owner,school,{student_id:learner,guardian_relationship_id:relation.id,
    valid_from:f.date, verification_method:'in_person', verification_note:'Verified fictional pickup authority'});
  const request = await departure.requestChange(f.guardian,{student_id:learner,service_date:f.date,mode:'guardian_pickup',authority_id:authority.id,
    reason:'Fictional visit home'});
  expect((await departure.family(f.guardian,learner)).pickup_pass).toBeNull();
  await departure.decideRequest(f.owner,school,request.id,{decision:'approved',expected_revision:request.revision,note:'Approved fictional pickup'});
  const planned = (await departure.family(f.guardian,learner)).plan;
  expect(planned.state).toBe('planned');
  expect((await departure.family(f.guardian,learner)).pickup_pass).toBeNull();
  const ready = await departure.planAction(f.owner,school,planned.id,'ready',{expected_revision:planned.revision});
  await gate.movement(f.owner,school,{student_id:learner,direction:'in',identity_verified:true,command_id:randomUUID()});
  const input = {student_id:learner,plan_id:ready.id,expected_revision:ready.revision};
  return {f,gate,departure,school,learner,input,authority};
}
const exit = (student: string, qr: string) => ({student_id:student,qr,direction:'out',identity_verified:true,command_id:randomUUID()});

describe.runIf(enabled)('Guardian pickup credential', () => {
  it('separates request approval, readiness, one-time credential and physical pickup', async () => {
    const {f,gate,departure,school,learner,input}=await fixture();
    expect((await departure.family(f.guardian,learner)).pickup_pass).toEqual({plan_id:input.plan_id,plan_revision:input.expected_revision});
    await expect(gate.issueGuardianPickupPass(f.owner,school,input)).rejects.toThrow('school-approved collection');
    await expect(gate.issueGuardianPickupPass(f.guardian,school,{...input,expected_revision:input.expected_revision-1})).rejects.toThrow('school-approved collection');
    await expect(gate.issueGuardianPickupPass({...f.guardian,active_school_id:randomUUID()},school,input)).rejects.toThrow('institution');
    const first=await gate.issueGuardianPickupPass(f.guardian,school,input);
    const replacement=await gate.issueGuardianPickupPass(f.guardian,school,input);
    expect(replacement.qr).not.toBe(first.qr);
    await expect(gate.scan(f.owner,school,{qr:first.qr})).rejects.toThrow('already been used');
    expect((await gate.student(f.owner,school,learner)).direction).toBe('in');
    expect(await live.selectFrom('departure_handovers').select('id').where('student_id','=',learner).execute()).toEqual([]);
    await gate.scan(f.owner,school,{qr:replacement.qr});
    await gate.movement(f.owner,school,exit(learner,replacement.qr));
    await expect(gate.scan(f.owner,school,{qr:replacement.qr})).rejects.toThrow('already been used');
    expect((await departure.family(f.guardian,learner)).pickup_pass).toBeNull();
    expect(await live.selectFrom('departure_handovers').select('outcome').where('student_id','=',learner).execute()).toEqual([{outcome:'handed_over'}]);
  },30_000);

  it('rechecks the collecting account and exact plan revision at the gate', async () => {
    const {f,gate,school,learner,input}=await fixture();
    const credential=await gate.issueGuardianPickupPass(f.guardian,school,input);
    await live.updateTable('departure_plans').set({revision:input.expected_revision+1}).where('id','=',input.plan_id).execute();
    await expect(gate.scan(f.owner,school,{qr:credential.qr})).rejects.toThrow('arrangement has changed');
    const current=await gate.issueGuardianPickupPass(f.guardian,school,{...input,expected_revision:input.expected_revision+1});
    await live.updateTable('school_memberships').set({is_active:false}).where('school_id','=',school).where('user_id','=',f.guardian.id).execute();
    await expect(gate.movement(f.owner,school,exit(learner,current.qr))).rejects.toThrow('revoked or has expired');
    expect(await live.selectFrom('departure_handovers').select('id').where('student_id','=',learner).execute()).toEqual([]);
  },30_000);

  it.runIf(Boolean(target))('issues and consumes branch-only credentials at the virtual clock without changing Live or a sibling', async () => {
    const {f,gate,departure,school,learner,input}=await fixture();
    const livePass=await gate.issueGuardianPickupPass(f.guardian,school,input), captured=new Date();
    const store=new SimulationSnapshotStore(source,requireIsolatedTestDatabaseUrl(target),3);
    const opened:DatabaseService[]=[];
    try {
      const snapshot=await store.capture(school,captured.toISOString());
      const open=async()=>{
        const scenario=randomUUID(),run=randomUUID(),namespace=`scenario:${scenario}:run:${run}` as const;
        const branch=await createSimulationBranch(store.pool,snapshot,{run_id:run,school_id:school,scenario_id:scenario,namespace_id:namespace});
        const driver=new SimulationBranchDriver(store.pool,branch,snapshot),base=new PostgresDialect({pool:store.pool});
        const db=new Kysely<Database>({dialect:{createDriver:()=>driver,createAdapter:()=>base.createAdapter(),
          createQueryCompiler:()=>base.createQueryCompiler(),createIntrospector:database=>base.createIntrospector(database)}}) as DatabaseService;
        opened.push(db);
        return {...services(db),db,run:<T>(minutes:number,fn:()=>Promise<T>)=>executionEnvironmentStorage.run(simulationRequestEnvironment({
          institution_id:school,scenario_id:scenario,run_id:run,virtual_now:new Date(captured.getTime()+minutes*60_000).toISOString(),
          source_snapshot_ref:`sha256:${snapshot.content_hash}`,manifest_ref:'guardian-pickup-fixture',checked_at:captured.toISOString(),
        }),fn)};
      };
      const active=await open(), sibling=await open();
      await active.run(0,async()=> {
        await expect(active.gate.scan(f.owner,school,{qr:livePass.qr})).rejects.toThrow('not found');
      });
      const qr=await active.run(0,()=>active.gate.issueGuardianPickupPass(f.guardian,school,input));
      await expect(gate.scan(f.owner,school,{qr:qr.qr})).rejects.toThrow('not found');
      await expect(gate.scan(f.owner,school,{qr:livePass.qr})).resolves.toMatchObject({kind:'pickup'});
      expect(new Date(qr.expires_at).getTime()).toBe(captured.getTime()+15*60_000);
      await active.run(16,async()=>{
        await expect(active.gate.scan(f.owner,school,{qr:qr.qr})).rejects.toThrow('expired');
        const replacement=await active.gate.issueGuardianPickupPass(f.guardian,school,input);
        const movement=await active.gate.movement(f.owner,school,exit(learner,replacement.qr));
        expect((await active.departure.family(f.guardian,learner)).pickup_pass).toBeNull();
        expect(await active.db.selectFrom('departure_handovers').select('gate_event_id').where('student_id','=',learner).execute())
          .toEqual([{gate_event_id:movement.id}]);
        const review=(await active.gate.workspace(f.owner,school)).activity.find(item=>item.id===movement.id)?.pickup_exit;
        expect(review).toMatchObject({outing:null});
        const correction={command_id:randomUUID(),kind:'student',movement_id:movement.id,pickup_exit:review!,reason:'Correct the synthetic checkpoint exit'};
        const saved=await active.gate.correctMovement(f.owner,school,correction);
        expect(saved).toMatchObject({pickup_exit:{replacement_state:'planned'}});
        expect(await active.gate.correctMovement(f.owner,school,correction)).toEqual(saved);
        expect(await active.gate.student(f.owner,school,learner)).toMatchObject({direction:'in',plan_state:'planned'});
        await expect(active.gate.scan(f.owner,school,{qr:replacement.qr})).rejects.toThrow('already been used');
      });
      expect((await departure.family(f.guardian,learner)).pickup_pass).toMatchObject({plan_id:input.plan_id});
      expect(await live.selectFrom('departure_handovers').select('id').where('student_id','=',learner).execute()).toEqual([]);
      await sibling.run(16,async()=>{
        expect((await sibling.departure.family(f.guardian,learner)).pickup_pass).toMatchObject({plan_id:input.plan_id});
        expect(await sibling.db.selectFrom('departure_handovers').select('gate_event_id').where('student_id','=',learner).execute()).toEqual([]);
        await expect(sibling.gate.scan(f.owner,school,{qr:qr.qr})).rejects.toThrow('not found');
      });
    } finally {
      for(const db of opened) await db.destroy();
      await store.pool.end();
    }
  },120_000);
});
