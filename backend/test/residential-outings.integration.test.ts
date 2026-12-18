import { randomUUID } from 'node:crypto';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool, types } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { createLiveExecutionEnvironment } from '../src/campus-model-core/execution-environment.runtime.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import { DepartureCoordinationService } from '../src/departure-coordination/departure-coordination.service.js';
import { TransportDutyModelBridgeService } from '../src/departure-coordination/transport-duty-model-bridge.service.js';
import { GateService } from '../src/gate/gate.service.js';
import { GovernanceService } from '../src/governance/governance.service.js';
import { SchoolEventService } from '../src/school/school-event.service.js';
import { ResidentialOutingReturnNoticesService } from '../src/departure-coordination/residential-outing-return-notices.service.js';
import { CampusModelCoreService } from '../src/campus-model-core/campus-model-core.service.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { createSimulationBranch, SimulationBranchDriver } from '../src/database/simulation-branch.driver.js';
import { SimulationSnapshotStore } from '../src/database/simulation-snapshot-store.js';
import { simulationRequestEnvironment } from '../src/database/simulation-world.service.js';
import { ResidentialOutingsService } from '../src/departure-coordination/residential-outings.service.js';
import { accommodationServices } from './accommodation.test-support.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { resourceLoanRequest } from './resource-loans.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
const url = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : 'postgresql://invalid.invalid/unused_residential_outings_test';
const simulationTarget = process.env.RESIDENTIAL_OUTING_SIMULATION_TEST_TARGET_URL;
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url, max: 4 }) }) }) as DatabaseService;
afterAll(() => db.destroy());

async function fixture() {
  const f = await createClassPracticeFixture(db);
  const { accommodation, topology, core } = accommodationServices(db);
  const events = new SchoolEventService(db,core);
  const departure = new DepartureCoordinationService(db,events,new TransportDutyModelBridgeService(new GovernanceService(db,events,core),core));
  const service = new ResidentialOutingsService(db,core,departure), school = f.schoolId;
  const campus = await db.insertInto('institution_campuses').values({school_id:school,name:'Fictional boarding campus',code:'BOARDING',is_primary:true,timezone:'UTC',campus_type:'main'}).returning('id').executeTakeFirstOrThrow();
  const coordinator = await db.transaction().execute(tx => core.resolveAccountEndpoint(tx, {
    school_id: school, user_id: f.owner.id, at: new Date().toISOString(),
  }));
  if (!coordinator.acting) throw new Error('Fixture owner is not an acting account endpoint.');
  const type = await accommodation.saveRoomType(f.owner, school, {
    command_id: randomUUID(), expected_revision: 0, name: 'Fictional boarding', default_capacity: 2, allocation_mode: 'shared',
  });
  const space = await topology.createSpace(f.owner, school, {
    campus_id: campus.id, name: 'Fictional hostel room', code: 'TEST-RESIDENTIAL', kind: 'residential_room', is_bookable: false,
  }, resourceLoanRequest(f.owner));
  const room = await accommodation.saveRoom(f.owner, school, {
    command_id: randomUUID(), expected_revision: 0, space_id: space.id, room_type_id: type.id, sleeping_capacity: 2, allocation_mode: 'shared',
  });
  const time = new Date();
  const at = (offset: number) => new Date(time.getTime() + offset * 86_400_000).toISOString();
  const stay = await accommodation.offer(f.owner, school, {
    command_id: randomUUID(), expected_revision: 0, resident_person_id: f.learner.personId, room_id: room.id,
    coordinator_person_id: coordinator.person_id, recorder_person_id: coordinator.person_id, starts_at: at(-1), ends_at: at(14),
    access_mode: 'no_tracked_item', arrangement_basis: 'coordinator_allocation',
  });
  const moveIn = () => accommodation.act(f.owner, school, stay.id, {
    command_id: randomUUID(), expected_revision: stay.revision, action: 'move_in', method: 'in_person', observed_at: time.toISOString(),
  });
  const relationship = await db.selectFrom('guardian_relationships').select('id').where('school_id','=',school).where('student_id','=',f.learner.id).executeTakeFirstOrThrow();
  const authority = await db.insertInto('departure_collection_authorities').values({
    school_id: school, student_id: f.learner.id, guardian_relationship_id: relationship.id, valid_from: f.date,
    verification_method: 'in_person', verification_note: 'Fictional current pickup authority', granted_by: f.owner.id,
  }).returning('id').executeTakeFirstOrThrow();
  const day = at(1).slice(0,10);
  const input = { command_id: randomUUID(), student_id: f.learner.id, authority_id: authority.id,
    pickup_from: day+'T10:00:00Z', pickup_until: day+'T15:00:00Z', return_by: at(3),
    destination: 'Fictional guardian residence', reason: 'Test overnight outing',
  };
  return { f, service, school, stay, moveIn, input, authority, core };
}

async function departedFixture() {
  const { f, service, school, moveIn, input, core } = await fixture();
  await moveIn();
  const events = new SchoolEventService(db, core);
  const departure = new DepartureCoordinationService(db, events, new TransportDutyModelBridgeService(new GovernanceService(db, events, core), core));
  const gate = new GateService(db, events, core);
  const base = Date.now(), clock = (minute: number) => new Date(base + minute * 60_000);
  const run = <T>(minute: number, fn: () => Promise<T>) => executionEnvironmentStorage.run(createLiveExecutionEnvironment({
    institution_id: school, clock: { now: () => clock(minute), nowIso: () => clock(minute).toISOString() },
  }), fn);
  const sent = await service.request(f.guardian, school, {
    ...input, pickup_from: clock(-1).toISOString(), pickup_until: clock(2).toISOString(), return_by: clock(3).toISOString(),
  });
  const approved = await service.decide(f.owner, school, sent.id, {
    command_id: randomUUID(), expected_revision: 1, decision: 'approve', note: 'Fictional overnight approval',
  });
  const queued = (await departure.residentialPickupQueue(f.owner,school,approved.id))[0];
  expect(queued).toMatchObject({id:approved.id,revision:approved.revision,disposition:'prepare',collector_name:'Guardian',plan:null});
  expect(queued).not.toHaveProperty('destination');
  expect(queued).not.toHaveProperty('reason');
  const prepare = { command_id:randomUUID(),expected_revision:approved.revision,existing_plan:null };
  await expect(departure.prepareResidentialPickup(f.guardian,school,approved.id,prepare)).rejects.toThrow('permission');
  const prepared = await departure.prepareResidentialPickup(f.owner,school,approved.id,prepare);
  expect(prepared).toMatchObject({id:approved.id,revision:3,pickup_plan_revision:1,state:'approved'});
  expect(await departure.prepareResidentialPickup(f.owner,school,approved.id,prepare)).toEqual(prepared);
  await expect(departure.prepareResidentialPickup(f.owner,school,approved.id,{...prepare,expected_revision:3})).rejects.toThrow('another action');
  expect(await departure.residentialPickupQueue(f.owner,school,approved.id)).toMatchObject([{id:approved.id,disposition:'prepared'}]);
  expect((await departure.family(f.guardian,f.learner.id)).pickup_pass).toBeNull();
  const plan = await departure.planAction(f.owner, school, prepared.pickup_plan_id, 'ready', { expected_revision: prepared.pickup_plan_revision });
  expect(await departure.residentialPickupQueue(f.owner,school,approved.id)).toMatchObject([{id:approved.id,disposition:'ready'}]);
  await expect(departure.recordHandover(f.owner,school,plan.id, {
    expected_revision:plan.revision,outcome:'handed_over',evidence_method:'in_person_verification',
    note:'Office handover without recording gate exit',occurred_at:new Date().toISOString(),
  })).rejects.toThrow('in In & Out');
  const pass = await gate.issueGuardianPickupPass(f.guardian, school, {
    student_id: f.learner.id, plan_id: plan.id, expected_revision: plan.revision,
  });
  const inMovement = { student_id: f.learner.id, direction: 'in', identity_verified: true, command_id: randomUUID() };
  await gate.movement(f.owner, school, inMovement);
  await run(2, async () => {
    await expect(gate.scan(f.owner, school, {qr:pass.qr})).rejects.toThrow(/open pickup window|revoked or has expired/);
    await expect(gate.movement(f.owner, school, { ...inMovement, command_id:randomUUID(),direction:'out',qr:pass.qr }))
      .rejects.toThrow('open pickup window');
  });
  const scanned = await gate.scan(f.owner, school, {qr: pass.qr});
  expect(scanned).toMatchObject({student:{direction:'in',residential_outing:{id:approved.id,state:'approved'}}});
  const outMovement = { student_id: f.learner.id, direction: 'out', qr: pass.qr, identity_verified: true, command_id: randomUUID() };
  await expect(gate.movement(f.owner, school, outMovement)).rejects.toThrow('Review the current residential outing');
  const exit = { ...outMovement, residential_outing:{id:approved.id,expected_revision:prepared.revision} };
  const departed = await gate.movement(f.owner, school, exit);
  expect(departed).toMatchObject({residential_outing:{id:approved.id,state:'away',revision:4}});
  expect(await gate.movement(f.owner, school, exit)).toEqual(departed);
  await expect(gate.movement(f.owner, school, {...exit, residential_outing:{...exit.residential_outing,expected_revision:4}})).rejects.toThrow('movement reference');
  return { f, service, school, gate, departure, approved, inMovement, departed, pass, run, clock };
}

describe.runIf(enabled)('Residential outings', () => {
  it('requires an occupied stay, reviewed authority and an exact decision while retaining occupancy', async () => {
    const { f, service, school, stay, moveIn, input } = await fixture();
    expect((await service.family(f.guardian, school, f.learner.id)).can_request).toBe(false);
    await expect(service.request(f.guardian, school, input)).rejects.toThrow('occupied');
    const occupied = await moveIn();
    if (!('actual_move_in_at' in occupied)) throw new Error('Fixture move-in was not retained.');
    await expect(service.family(f.guardian, school, f.secondLearner.id)).rejects.toThrow('unavailable');
    await expect(service.request({...f.guardian,active_school_id:randomUUID()}, school, input)).rejects.toThrow('institution');
    const submitted = await service.request(f.guardian, school, input);
    expect(submitted).toMatchObject({ state: 'submitted', revision: 1 });
    expect(await service.request(f.guardian, school, input)).toEqual(submitted);
    await expect(service.request(f.guardian, school, { ...input, reason: 'Changed input' })).rejects.toThrow('command reference');
    await expect(service.request(f.guardian, school, { ...input, command_id: randomUUID() })).rejects.toThrow('overlaps');
    const approval = { command_id: randomUUID(), expected_revision: 1, decision: 'approve', note: 'Confirmed fictional weekend outing' };
    await expect(service.reviewQueue(f.guardian, school)).rejects.toThrow('permission');
    await expect(service.decide(f.otherTeacher, school, submitted.id, approval)).rejects.toThrow('permission');
    expect(await service.reviewQueue(f.owner, school)).toMatchObject([{ id: submitted.id, state: 'submitted' }]);
    const approved = await service.decide(f.owner, school, submitted.id, approval);
    expect(approved).toMatchObject({ state: 'approved', revision: 2 });
    expect(await service.decide(f.owner, school, submitted.id, approval)).toEqual(approved);
    await expect(service.decide(f.owner, school, submitted.id, { ...approval, command_id: randomUUID() })).rejects.toThrow('outing changed');
    const saved = (await service.family(f.guardian, school, f.learner.id)).outings[0];
    expect(saved).toMatchObject({ state: 'approved', departed_at: null, returned_at: null, overdue: false });
    expect(await db.selectFrom('accommodation_stays').select(['actual_move_in_at','actual_move_out_at','revision']).where('id','=',stay.id).executeTakeFirstOrThrow())
      .toMatchObject({ actual_move_in_at: new Date(occupied.actual_move_in_at!), actual_move_out_at: null, revision: occupied.revision });
    expect(await db.selectFrom('gate_events').select('id').where('student_id','=',f.learner.id).execute()).toEqual([]);
    expect((await sql`SELECT revision FROM residential_outing_receipts WHERE outing_id=${submitted.id}::uuid`.execute(db)).rows).toHaveLength(2);
  }, 30_000);

  it('includes only the exact family and decision-owner outing, then exposes native pickup preparation',async()=>{
    const {f,service,school,moveIn,input,core}=await fixture();
    await moveIn();
    const outing=await service.request(f.guardian,school,input);
    expect(await service.workspaceObligations(f.guardian,school)).toMatchObject([{id:outing.id,state:'submitted',family:true}]);
    expect(await service.workspaceObligations(f.owner,school)).toMatchObject([{id:outing.id,state:'submitted',family:false}]);
    expect(await service.workspaceObligations(f.otherTeacher,school)).toEqual([]);
    expect(await service.workspaceObligations(f.owner,school,randomUUID())).toEqual([]);
    await service.decide(f.owner,school,outing.id,{command_id:randomUUID(),expected_revision:1,decision:'approve',note:'Confirmed outing'});
    const events=new SchoolEventService(db,core);
    const departure=new DepartureCoordinationService(db,events,new TransportDutyModelBridgeService(new GovernanceService(db,events,core),core));
    expect(await service.workspaceObligations(f.owner,school)).toMatchObject([{id:outing.id,state:'approved',family:false}]);
    expect((await departure.workspaceMovement(f.owner,school,f.date,input.return_by.slice(0,10),'UTC')).pickups).toMatchObject([{id:outing.id,disposition:'prepare'}]);
  },30_000);

  it('rechecks collection authority at approval and allows the exact guardian to withdraw', async () => {
    const { f, service, school, moveIn, input, authority } = await fixture();
    await moveIn();
    const outing = await service.request(f.guardian, school, input);
    await db.updateTable('departure_collection_authorities').set({ status: 'revoked', revoked_by: f.owner.id, revoked_at: new Date(), revocation_reason: 'Fictional revoked authority', revision: 2 }).where('id','=',authority.id).execute();
    await expect(service.decide(f.owner, school, outing.id, {
      command_id: randomUUID(), expected_revision: 1, decision: 'approve', note: 'Fictional approval after revocation',
    })).rejects.toThrow('no longer authorized');
    const withdrawal = { command_id: randomUUID(), expected_revision: 1, decision: 'withdraw', note: 'Plans changed' };
    expect(await service.decide(f.guardian, school, outing.id, withdrawal)).toMatchObject({ state: 'withdrawn', revision: 2 });
    expect((await service.family(f.guardian, school, f.learner.id)).authorities).toEqual([]);
  }, 30_000);

  it('links an already verified matching plan only by its reviewed identity and rejects a different plan', async () => {
    const { f, service, school, moveIn, input, authority, core } = await fixture();
    await moveIn();
    const events = new SchoolEventService(db,core);
    const departure = new DepartureCoordinationService(db,events,new TransportDutyModelBridgeService(new GovernanceService(db,events,core),core));
    const requested = await service.request(f.guardian,school,input);
    const approved = await service.decide(f.owner,school,requested.id,{
      command_id:randomUUID(),expected_revision:1,decision:'approve',note:'Reviewed fictional home visit',
    });
    const serviceDate = input.pickup_from.slice(0,10);
    const conflict = await departure.createPlan(f.owner,school,{
      student_id:f.learner.id,service_date:serviceDate,mode:'external_transport',external_arrangement:'Existing fictional transport',
    });
    const action = {command_id:randomUUID(),expected_revision:approved.revision,existing_plan:null};
    expect(await departure.residentialPickupQueue(f.owner,school,approved.id)).toMatchObject([{disposition:'conflict',plan:null}]);
    await expect(departure.prepareResidentialPickup(f.owner,school,approved.id,action)).rejects.toThrow('current dated departure');
    expect((await db.selectFrom('departure_plans').selectAll().where('id','=',conflict.id).executeTakeFirstOrThrow()).is_current).toBe(true);

    const plan = await departure.createPlan(f.owner,school,{
      student_id:f.learner.id,service_date:serviceDate,mode:'guardian_pickup',authority_id:authority.id,
    });
    expect(await departure.residentialPickupQueue(f.owner,school,approved.id)).toMatchObject([{disposition:'link_existing',plan:{id:plan.id,revision:plan.revision}}]);
    await expect(departure.prepareResidentialPickup(f.owner,school,approved.id,{
      ...action,existing_plan:{id:conflict.id,revision:conflict.revision},
    })).rejects.toThrow('dated departure changed');
    const linked = await departure.prepareResidentialPickup(f.owner,school,approved.id,{
      ...action,existing_plan:{id:plan.id,revision:plan.revision},
    });
    expect(linked).toMatchObject({pickup_plan_id:plan.id,pickup_plan_revision:plan.revision});
    await expect(departure.createPlan(f.owner,school,{
      student_id:f.learner.id,service_date:serviceDate,mode:'external_transport',external_arrangement:'Unreviewed replacement',
    })).rejects.toThrow('Resolve the linked residential outing');
    await service.decide(f.owner,school,approved.id,{
      command_id:randomUUID(),expected_revision:linked.revision,decision:'cancel',note:'Fictional outing cancelled',
    });
    expect((await db.selectFrom('departure_plans').selectAll().where('id','=',plan.id).executeTakeFirstOrThrow()))
      .toMatchObject({source:'administrator',state:'planned',revision:plan.revision,is_current:true});
  }, 30_000);

  it('corrects a mistaken outing pickup and requires a separate fresh gate departure', async () => {
    const {f,service,school,gate,departure,approved,departed,pass,inMovement}=await departedFixture();
    const pickup=(await gate.workspace(f.owner,school)).activity.find(item=>item.id===departed.id)?.pickup_exit;
    expect(pickup).toMatchObject({outing:{id:approved.id,revision:4}});
    const correction={command_id:randomUUID(),kind:'student',movement_id:departed.id,reason:'Learner remained at the checkpoint',pickup_exit:pickup!};
    await expect(gate.correctMovement(f.owner,school,{...correction,pickup_exit:{...pickup,outing:null}})).rejects.toThrow(/current residential outing/);
    const saved=await gate.correctMovement(f.owner,school,correction);
    expect(saved).toMatchObject({pickup_exit:{outing:{id:approved.id,revision:5},replacement_state:'planned'}});
    expect(await gate.correctMovement(f.owner,school,correction)).toEqual(saved);
    expect(await service.reviewQueue(f.owner,school,approved.id)).toMatchObject([{state:'approved',departed_at:null,revision:5}]);
    await expect(gate.scan(f.owner,school,{qr:pass.qr})).rejects.toThrow(/already been used/);
    const prepared=(await departure.residentialPickupQueue(f.owner,school,approved.id))[0]!;
    expect(prepared).toMatchObject({disposition:'prepared',plan:{id:expect.any(String),revision:4}});
    expect((await departure.family(f.guardian,f.learner.id)).plan).toMatchObject({id:prepared.plan!.id,state:'planned'});
    const plan=await departure.planAction(f.owner,school,prepared.plan!.id,'ready',{expected_revision:prepared.plan!.revision});
    const next=await gate.issueGuardianPickupPass(f.guardian,school,{student_id:f.learner.id,plan_id:plan.id,expected_revision:plan.revision});
    expect(await gate.movement(f.owner,school,{...inMovement,command_id:randomUUID(),direction:'out',qr:next.qr,
      residential_outing:{id:approved.id,expected_revision:5}})).toMatchObject({residential_outing:{state:'away',revision:6}});
  });

  it('links the exact approved outing to one pickup and one physical return, with overdue visible only while away', async () => {
    const { f, service, school, gate, approved, inMovement, run } = await departedFixture();
    expect((await service.reviewQueue(f.owner, school))[0]).toMatchObject({state:'away',overdue:false});
    await run(4, async () => {
      expect((await service.reviewQueue(f.owner, school))[0]).toMatchObject({state:'away',overdue:true});
      const entry = {...inMovement,command_id:randomUUID()};
      await expect(gate.movement(f.owner, school, entry)).rejects.toThrow('Review the current residential outing');
      const returned = await gate.movement(f.owner, school, {...entry,residential_outing:{id:approved.id,expected_revision:4}});
      expect(returned).toMatchObject({residential_outing:{id:approved.id,state:'returned',revision:5}});
      expect((await service.family(f.guardian, school, f.learner.id)).outings[0]).toMatchObject({state:'returned',overdue:false});
      const correction = {command_id:randomUUID(),kind:'student',movement_id:returned.id,reason:'Wrong return recorded',
        outing_return:{id:approved.id,expected_revision:5}};
      const {outing_return:unused,...unbound} = correction;
      await expect(gate.correctMovement(f.owner,school,unbound)).rejects.toThrow('Review the current residential outing');
      await expect(gate.correctMovement(f.otherTeacher,school,correction)).rejects.toThrow();
      await expect(gate.correctMovement(f.owner,school,{...correction,outing_return:{...unused,expected_revision:4}}))
        .rejects.toThrow('Review the current residential outing');
      const corrected = await gate.correctMovement(f.owner,school,correction);
      expect(corrected).toMatchObject({movement_id:returned.id,outing_return:{id:approved.id,state:'away',revision:6}});
      expect(await gate.correctMovement(f.owner,school,correction)).toEqual(corrected);
      await expect(gate.correctMovement(f.owner,school,{...correction,reason:'Changed reason'})).rejects.toThrow('different gate correction');
      expect(await gate.movementCorrectionConfirmation(f.owner,school,correction.command_id)).toEqual({state:'accepted',result:corrected});
      expect((await service.family(f.guardian,school,f.learner.id)).outings[0]).toMatchObject({
        state:'away',returned_at:null,overdue:true,revision:6,
      });
      expect(await db.selectFrom('gate_events').select('direction').where('id','=',returned.id).executeTakeFirst()).toEqual({direction:'in'});
      expect((await sql<{effective:boolean}>`SELECT gate_movement_is_effective(${returned.id}::uuid,NULL,${corrected.recorded_at}) effective`.execute(db)).rows)
        .toEqual([{effective:false}]);
      await expect(gate.correctMovement(f.owner,school,{...correction,command_id:randomUUID()})).rejects.toThrow('latest effective');
    });
  }, 30_000);

  it('withdraws the family credential from an outing plan cancelled before gate dispatch', async () => {
    const { f, service, school, moveIn, input, core } = await fixture();
    await moveIn();
    const events = new SchoolEventService(db,core);
    const departure = new DepartureCoordinationService(db,events,new TransportDutyModelBridgeService(new GovernanceService(db,events,core),core));
    const gate = new GateService(db,events,core);
    const now = Date.now();
    const requested = await service.request(f.guardian,school,{
      ...input,pickup_from:new Date(now-30_000).toISOString(),pickup_until:new Date(now+120_000).toISOString(),
      return_by:new Date(now+3600_000).toISOString(),
    });
    const approved = await service.decide(f.owner,school,requested.id,{
      command_id:randomUUID(),expected_revision:1,decision:'approve',note:'Reviewed fictional outing',
    });
    const prepared = await departure.prepareResidentialPickup(f.owner,school,approved.id,{
      command_id:randomUUID(),expected_revision:approved.revision,existing_plan:null,
    });
    const plan = await departure.planAction(f.owner,school,prepared.pickup_plan_id,'ready',{expected_revision:prepared.pickup_plan_revision});
    const pass = await gate.issueGuardianPickupPass(f.guardian,school,{
      student_id:f.learner.id,plan_id:plan.id,expected_revision:plan.revision,
    });
    await service.decide(f.owner,school,approved.id,{
      command_id:randomUUID(),expected_revision:prepared.revision,decision:'cancel',note:'Fictional outing cancelled',
    });
    expect((await departure.family(f.guardian,f.learner.id))).toMatchObject({pickup_pass:null,plan:{state:'cancelled',id:plan.id}});
    await expect(gate.scan(f.owner,school,{qr:pass.qr})).rejects.toThrow('arrangement has changed');
    expect(await db.selectFrom('departure_handovers').select('id').where('student_id','=',f.learner.id).execute()).toEqual([]);
  }, 30_000);

  it.runIf(Boolean(simulationTarget))('sends two exact, deduplicated overdue notices only in the selected branch', async () => {
    const { f, service, school, approved, inMovement, clock } = await departedFixture();
    const captured = new Date(), store = new SimulationSnapshotStore(url, requireIsolatedTestDatabaseUrl(simulationTarget), 3);
    const opened: DatabaseService[] = [];
    try {
      const snapshot = await store.capture(school,captured.toISOString());
      const open = async () => {
        const scenario = randomUUID(), run = randomUUID(), namespace = `scenario:${scenario}:run:${run}` as const;
        const branch = await createSimulationBranch(store.pool,snapshot,{run_id:run,school_id:school,scenario_id:scenario,namespace_id:namespace});
        const driver = new SimulationBranchDriver(store.pool,branch,snapshot), base = new PostgresDialect({pool:store.pool});
        const selected = new Kysely<Database>({dialect:{
          createDriver:()=>driver,createAdapter:()=>base.createAdapter(),createQueryCompiler:()=>base.createQueryCompiler(),
          createIntrospector:database=>base.createIntrospector(database),
        }}) as DatabaseService;
        opened.push(selected);
        const scope = new ExecutionDataPlaneScope(), core = new CampusModelCoreService(selected,scope);
        const events = new SchoolEventService(selected,core,core,scope);
        return {
          db:selected,
          worker:new ResidentialOutingReturnNoticesService(selected,scope,events),
          gate:new GateService(selected,events,core),
          at:<T>(minute:number,fn:()=>Promise<T>)=>executionEnvironmentStorage.run(simulationRequestEnvironment({
            institution_id:school,scenario_id:scenario,run_id:run,virtual_now:clock(minute).toISOString(),
            source_snapshot_ref:`sha256:${snapshot.content_hash}`,manifest_ref:'residential-outing-fixture',checked_at:captured.toISOString(),
          }),fn),
        };
      };
      const selected = await open(), sibling = await open();
      const notices = (world: DatabaseService) => world.selectFrom('notifications')
        .select(['id','recipient_id','link','title','body'])
        .where('title','=','Residential outing return overdue')
        .where('recipient_id','in',[f.owner.id,f.guardian.id,f.otherTeacher.id]).execute();
      const visible = async (world: DatabaseService, id: string, actor: string) =>
        (await sql<{allowed:boolean}>`SELECT notification_is_currently_visible(${id}::uuid,${actor}::uuid) allowed`.execute(world)).rows[0]?.allowed;
      await selected.at(1,async()=>expect(await selected.worker.enqueueDue()).toBe(0));
      await selected.at(3,async()=>expect(await selected.worker.enqueueDue()).toBe(0));
      await selected.at(4,async()=>{
        const counts = await Promise.all([selected.worker.enqueueDue(),selected.worker.enqueueDue()]);
        expect(counts.reduce((sum,count)=>sum+count,0)).toBe(2);
        expect(await selected.worker.enqueueDue()).toBe(0);
        const rows = await notices(selected.db);
        expect(rows).toHaveLength(2);
        const coordinator = rows.find(notice=>notice.recipient_id===f.owner.id)!;
        const guardian = rows.find(notice=>notice.recipient_id===f.guardian.id)!;
        expect(coordinator.link).toBe(`/areas/accommodation?view=stays&outing=${approved.id}`);
        expect(guardian.link).toBe(`/areas/departure/plan?scope=dependent&student_id=${f.learner.id}&outing=${approved.id}`);
        expect(coordinator.body).not.toContain('Sana');
        expect(guardian.body).not.toContain('Fictional');
        expect(await visible(selected.db,coordinator.id,f.owner.id)).toBe(true);
        expect(await visible(selected.db,coordinator.id,f.otherTeacher.id)).toBe(false);
        expect(await visible(selected.db,guardian.id,f.guardian.id)).toBe(true);
        await selected.db.updateTable('school_memberships').set({is_active:false})
          .where('school_id','=',school).where('user_id','=',f.guardian.id).where('role','=','guardian').execute();
        expect(await visible(selected.db,guardian.id,f.guardian.id)).toBe(false);
        expect(await selected.worker.enqueueDue()).toBe(0);
        const returned = await selected.gate.movement(f.owner,school,{
          ...inMovement,command_id:randomUUID(),residential_outing:{id:approved.id,expected_revision:4},
        });
        expect(returned.residential_outing?.state).toBe('returned');
        expect(await visible(selected.db,coordinator.id,f.owner.id)).toBe(false);
        expect(await selected.worker.enqueueDue()).toBe(0);
        expect(await notices(selected.db)).toHaveLength(2);
        const corrected = await selected.gate.correctMovement(f.owner,school,{
          command_id:randomUUID(),kind:'student',movement_id:returned.id,reason:'The recorded return was mistaken',
          outing_return:{id:approved.id,expected_revision:5},
        });
        expect(corrected).toMatchObject({outing_return:{state:'away',revision:6}});
        expect(await selected.worker.enqueueDue()).toBe(1);
        expect(await selected.worker.enqueueDue()).toBe(0);
        const nextNotices = await notices(selected.db);
        expect(nextNotices).toHaveLength(3);
        const replacement = nextNotices.find(notice=>!rows.some(previous=>notice.id===previous.id))!;
        expect(replacement.recipient_id).toBe(f.owner.id);
        expect(await visible(selected.db,replacement.id,f.owner.id)).toBe(true);
        expect(await visible(selected.db,coordinator.id,f.owner.id)).toBe(false);
      });
      await selected.at(5,async()=>{
        const nextReturn = await selected.gate.movement(f.owner,school,{
          ...inMovement,command_id:randomUUID(),residential_outing:{id:approved.id,expected_revision:6},
        });
        expect(nextReturn.residential_outing).toMatchObject({state:'returned',revision:7});
      });
      await sibling.at(4,async()=>{
        expect(await notices(sibling.db)).toHaveLength(0);
      });
      expect(await notices(db)).toHaveLength(0);
      expect(await service.reviewQueue(f.owner,school,approved.id)).toMatchObject([{state:'away',revision:4}]);
    } finally {
      for (const world of opened) await world.destroy();
      await store.pool.end();
    }
  },120_000);
});
