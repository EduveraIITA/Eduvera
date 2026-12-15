import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool, types } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { createSimulationBranch, SimulationBranchDriver } from "../src/database/simulation-branch.driver.js";
import { SimulationSnapshotStore, type StoredSimulationSnapshot } from "../src/database/simulation-snapshot-store.js";
import { simulationRequestEnvironment } from "../src/database/simulation-world.service.js";
import { readAccommodationReadiness, resolveAccommodationContinuation } from "../src/institution-onboarding/accommodation-readiness.js";
import { accommodationServices, createAccommodationFixture } from "./accommodation.test-support.js";
import { resourceLoanRequest } from "./resource-loans.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/accommodation_worlds_unused_test";
const target = process.env.ACCOMMODATION_SIMULATION_TEST_TARGET_URL;
types.setTypeParser(1082, value => value);
const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
beforeAll(() => { process.env.INVITATION_EMAIL_ENABLED = "false"; });
afterAll(() => db.destroy());
const after = (instant: string, days: number) => new Date(Date.parse(instant) + days * 86_400_000).toISOString();
const command = (revision: number) => ({ command_id: randomUUID(), expected_revision: revision });

async function openWorld(store: SimulationSnapshotStore, snapshot: StoredSimulationSnapshot, schoolId: string) {
  const runId = randomUUID(), scenarioId = randomUUID(), namespace = `scenario:${scenarioId}:run:${runId}` as const;
  const branch = await createSimulationBranch(store.pool, snapshot, { run_id: runId, school_id: schoolId,
    scenario_id: scenarioId, namespace_id: namespace });
  const driver = new SimulationBranchDriver(store.pool, branch, snapshot), compiler = new PostgresDialect({ pool: store.pool });
  const database = new Kysely<Database>({ dialect: { createDriver: () => driver, createAdapter: () => compiler.createAdapter(),
    createQueryCompiler: () => compiler.createQueryCompiler(), createIntrospector: connection => compiler.createIntrospector(connection) } }) as DatabaseService;
  const environmentAt = (at: string) => simulationRequestEnvironment({ institution_id: schoolId, scenario_id: scenarioId, run_id: runId,
    virtual_now: at, source_snapshot_ref: `sha256:${snapshot.content_hash}`, manifest_ref: "accommodation-actual-cow", checked_at: snapshot.captured_at });
  return { ...accommodationServices(database), database, namespace,
    run: <T>(fn: () => Promise<T>) => executionEnvironmentStorage.run(environmentAt(snapshot.captured_at), fn),
    runAt: <T>(at: string, fn: () => Promise<T>) => executionEnvironmentStorage.run(environmentAt(at), fn) };
}

describe.skipIf(!enabled || !target)("Accommodation in actual selected COW worlds", () => {
  it("keeps offers, accepted plans, reported occupancy and actual key custody separate in one branch", async () => {
    const f = await createAccommodationFixture(db), store = new SimulationSnapshotStore(source, requireIsolatedTestDatabaseUrl(target), 3);
    const opened: DatabaseService[] = [];
    let roomId = "", stayId = "", futureId = "", keyId = "";
    const end = after(f.now, 1), extensionEnd = after(f.now, 2), late = after(f.now, 3);
    try {
      await f.run(async () => {
        expect((await readAccommodationReadiness(db, f.core, f.user, f.schoolId)).operation.state).toBe("needs_rooms");
        const space = await f.topology.createSpace(f.user, f.schoolId, { campus_id: f.campusId, name: "Fictional temporary room",
          code: `TEMP-${randomUUID().slice(0, 8)}`, kind: "residential_room" }, resourceLoanRequest(f.user));
        const type = await f.accommodation.saveRoomType(f.user, f.schoolId, { ...command(0), name: "Single temporary room",
          default_capacity: 1, allocation_mode: "whole_room" });
        const room = await f.accommodation.saveRoom(f.user, f.schoolId, { ...command(0), space_id: space.id,
          room_type_id: type.id, sleeping_capacity: 1, allocation_mode: "whole_room" });
        roomId = room.id;
        expect((await readAccommodationReadiness(db, f.core, f.user, f.schoolId)).operation.state).toBe("ready_to_offer");
        const key = await f.resources.createItem(f.user, f.schoolId, { command_id: randomUUID(), campus_id: f.campusId,
          name: "Fictional temporary room key", asset_tag: `KEY-${randomUUID().slice(0, 8)}` }, resourceLoanRequest(f.user));
        keyId = key.id;
        const offered = await f.accommodation.offer(f.user, f.schoolId, { ...command(0), resident_person_id: f.borrowerPersonId,
          coordinator_person_id: f.custodianPersonId, recorder_person_id: f.custodianPersonId, room_id: roomId,
          starts_at: f.now, ends_at: end, instructions: "Private fictional access instructions", access_mode: "tracked_required" });
        stayId = offered.id;
        expect((await readAccommodationReadiness(db, f.core, f.user, f.schoolId)).operation.state).toBe("offer_recorded");
        // Adjacent half-open plans are not a double booking. Neither is occupancy.
        futureId = (await f.accommodation.offer(f.user, f.schoolId, { ...command(0), resident_person_id: f.custodianPersonId,
          coordinator_person_id: f.custodianPersonId, recorder_person_id: f.custodianPersonId, room_id: roomId,
          starts_at: end, ends_at: extensionEnd, access_mode: "no_tracked_item" })).id;
      });
      const snapshot = await store.capture(f.schoolId, f.now);
      for (const name of ["accommodation_room_types", "accommodation_rooms", "accommodation_places", "accommodation_stays",
        "accommodation_receipts", "accommodation_setup_receipts", "accommodation_access_loans"]) expect(snapshot.counts).toHaveProperty(name);
      expect(snapshot.counts.accommodation_stays).toBe(2);
      const world = await openWorld(store, snapshot, f.schoolId); opened.push(world.database);
      const sibling = await openWorld(store, snapshot, f.schoolId); opened.push(sibling.database);
      let revision = 1, loanId = "";
      let generatedRoomId = "";
      await world.run(async () => {
        const roomSpace = await world.topology.createSpace(f.user, f.schoolId, {
          campus_id: f.campusId, name: "Shared drill room", code: "DRILL-SHARED", kind: "residential_room",
        }, resourceLoanRequest(f.user));
        const type = await world.accommodation.saveRoomType(f.user, f.schoolId, { ...command(0), name: "Shared drill type",
          default_capacity: 4, allocation_mode: "shared" });
        const input = { ...command(0), space_id: roomSpace.id, room_type_id: type.id,
          sleeping_capacity: 4, allocation_mode: "shared", generate_named_beds: true };
        const finish = world.accommodationModel.finishSetup.bind(world.accommodationModel);
        const injected = vi.spyOn(world.accommodationModel, "finishSetup").mockImplementation(async (tx, user, receipt, prepared) => {
          if (receipt.kind === "place" && receipt.name === "Bed B") throw new Error("Bed setup interrupted");
          return finish(tx, user, receipt, prepared);
        });
        try {
          await expect(world.accommodation.saveRoom(f.user, f.schoolId, input)).rejects.toThrow("Bed setup interrupted");
        } finally { injected.mockRestore(); }
        expect(await world.accommodation.setupConfirmation(f.user, f.schoolId, input.command_id)).toEqual({ state: "not_found" });
        expect(await world.database.selectFrom("accommodation_places").select("id")
          .where("room_id", "=", input.command_id).execute()).toEqual([]);
        const generated = await world.accommodation.saveRoom(f.user, f.schoolId, input);
        expect(generated.places.map(place => place.label)).toEqual(["Bed A", "Bed B", "Bed C", "Bed D"]);
        expect(await world.accommodation.saveRoom(f.user, f.schoolId, input)).toEqual(generated);
        generatedRoomId = generated.id;
        expect(await world.accommodation.room(f.user, f.schoolId, generated.id)).toMatchObject({
          occupied_places: 0, places: [{ status: "vacant" }, { status: "vacant" },
            { status: "vacant" }, { status: "vacant" }],
        });
        // Inspect the functions actually installed in this captured branch,
        // not merely the source text of the Live migration. Both authority
        // helpers must resolve the same selected clock as domain operations.
        const clockHelpers = (await sql<{ person_helper: string; recipient_helper: string }>`SELECT
          pg_get_functiondef('accommodation_person_available(uuid,uuid)'::regprocedure) AS person_helper,
          pg_get_functiondef('accommodation_event_recipient_valid(uuid,jsonb,uuid)'::regprocedure) AS recipient_helper`
          .execute(world.database)).rows[0]!;
        expect(clockHelpers.person_helper).toContain("simulation_now");
        expect(clockHelpers.recipient_helper).toContain("simulation_now");
        const before = (await world.accommodation.work(f.borrower, f.schoolId)).needs_me.find(item => item.stay_id === stayId)!;
        expect(before).toMatchObject({ action: "respond", revision: 1, due_at: null });
        expect(before.message_id).toBeTruthy();
        await expect(world.accommodation.act(f.user, f.schoolId, stayId, { ...command(revision), action: "accept" })).rejects.toThrow();
        const picker = { people_scope: "resident", person_id: f.borrowerPersonId };
        expect((await world.accommodation.options(f.user, f.schoolId, picker)).people).toEqual([]);
        const accept = { ...command(revision), action: "accept" };
        revision = (await world.accommodation.act(f.borrower, f.schoolId, stayId, accept)).revision;
        expect(await world.accommodation.act(f.borrower, f.schoolId, stayId, accept)).toMatchObject({ revision, state: "accepted" });
        expect((await world.accommodation.options(f.user, f.schoolId, picker)).people)
          .toContainEqual(expect.objectContaining({ id: f.borrowerPersonId }));
        expect(await sibling.run(async () => (await sibling.accommodation.options(f.user, f.schoolId, picker)).people)).toEqual([]);
        expect(await f.run(async () => (await f.accommodation.options(f.user, f.schoolId, picker)).people)).toEqual([]);
        const acceptanceNotice = await world.database.selectFrom("notifications").select("id")
          .where("recipient_id", "=", f.user.id).where("title", "=", "Accommodation stay accepted")
          .where("link", "=", `/areas/accommodation?stay_id=${stayId}`).executeTakeFirstOrThrow();
        expect(await db.selectFrom("notifications").select("id").where("id", "=", acceptanceNotice.id).execute()).toEqual([]);
        await expect(world.accommodation.act(f.borrower, f.schoolId, stayId, { ...accept, note: "Changed retry commitment" })).rejects.toThrow();
        expect(await world.accommodation.detail(f.borrower, f.schoolId, stayId)).toMatchObject({ state: "accepted", actual_move_in_at: null, access_settled: false });
        expect((await readAccommodationReadiness(world.database, world.core, f.borrower, f.schoolId)).operation)
          .toMatchObject({ state: "arrangement_recorded", environment_namespace_id: world.namespace, scope: { kind: "stay", id: stayId } });
        expect(await resolveAccommodationContinuation(world.database, world.core, f.borrower, f.schoolId,
          `/areas/accommodation?stay_id=${stayId}`)).not.toBeNull();
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId,
          { ...command(revision), action: "move_in", observed_at: f.now, method: "in_person" })).revision;
        expect((await world.accommodation.work(f.user, f.schoolId)).needs_me.find(item => item.stay_id === stayId)).toBeUndefined();
        expect((await world.accommodation.work(f.borrower, f.schoolId)).waiting.find(item => item.stay_id === stayId)).toBeUndefined();
        expect(await world.accommodation.detail(f.user, f.schoolId, stayId)).toMatchObject({
          allowed_actions: { move_out: true }, actual_move_out_at: null,
        });
        const issue = { ...command(0), holding_id: keyId, borrower_person_id: f.borrowerPersonId, due_at: end,
          custody_confirmed: true, custody_purpose: "Fictional temporary room access",
          accommodation_source: { stay_id: stayId, revision } };
        const loan = await world.resources.issue(f.user, f.schoolId, issue); loanId = loan.id;
        expect(await world.resources.issue(f.user, f.schoolId, issue)).toMatchObject({ id: loanId, revision: 1 });
        expect(await world.accommodation.detail(f.user, f.schoolId, stayId)).toMatchObject({
          can_issue_access: false, pending_access_loan: { loan_id: loanId }, access_settled: false,
        });
        expect(await db.selectFrom("resource_loans").select("id").where("id", "=", loanId).execute()).toEqual([]);
        expect(await sibling.run(() => sibling.database.selectFrom("resource_loans").select("id").where("id", "=", loanId).execute())).toEqual([]);
        const link = { ...command(revision), loan_id: loanId, return_required: true };
        const withLoan = await world.accommodation.linkAccess(f.user, f.schoolId, stayId, link);
        expect(withLoan).toMatchObject({ pending_access_loan: null, access_loans: [{ loan_id: loanId }] });
        revision = withLoan.revision;
        expect(await world.accommodation.linkAccess(f.user, f.schoolId, stayId, link)).toMatchObject({ revision });
        await expect(world.accommodation.act(f.user, f.schoolId, stayId,
          { ...command(revision), action: "extend", ends_at: extensionEnd, note: "Fictional repair took longer" })).rejects.toThrow();
        await world.accommodation.act(f.user, f.schoolId, futureId,
          { ...command(1), action: "cancel", note: "Future resident chose another place" });
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId,
          { ...command(revision), action: "extend", ends_at: extensionEnd, note: "Fictional repair took longer" })).revision;
        expect((await world.accommodation.work(f.borrower, f.schoolId)).needs_me.find(item => item.stay_id === stayId))
          .toMatchObject({ action: "respond", revision, due_at: null });
        revision = (await world.accommodation.act(f.borrower, f.schoolId, stayId,
          { ...command(revision), action: "decline_extension" })).revision;
        expect(await world.accommodation.detail(f.borrower, f.schoolId, stayId)).toMatchObject({ state: "accepted", planned_ends_at: end,
          proposed_ends_at: null, actual_move_in_at: f.now, actual_move_out_at: null });
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId,
          { ...command(revision), action: "extend", ends_at: extensionEnd, note: "Resident reviewed a new alternative" })).revision;
        revision = (await world.accommodation.act(f.borrower, f.schoolId, stayId,
          { ...command(revision), action: "accept_extension" })).revision;
      });
      await world.runAt(late, async () => {
        expect((await sql<{ instant: Date }>`SELECT now() AS instant`.execute(world.database)).rows[0]!.instant.toISOString()).toBe(late);
        expect(await world.accommodation.detail(f.borrower, f.schoolId, stayId)).toMatchObject({ state: "accepted", overstayed: true,
          planned_ends_at: extensionEnd, actual_move_out_at: null, access_settled: false });
        expect((await world.accommodation.work(f.user, f.schoolId)).needs_me.find(item => item.stay_id === stayId))
          .toMatchObject({ action: "review_end", due_at: null, detail: "Fictional temporary room" });
        await expect(world.accommodation.offer(f.user, f.schoolId, { ...command(0), resident_person_id: f.custodianPersonId,
          coordinator_person_id: f.custodianPersonId, recorder_person_id: f.custodianPersonId, room_id: roomId,
          starts_at: late, ends_at: after(late, 1), access_mode: "no_tracked_item" })).rejects.toThrow();
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId, { ...command(revision), action: "move_out",
          observed_at: late, method: "in_person", destination_note: "Fictional original room after separate checks" })).revision;
        const departed = await world.accommodation.detail(f.user, f.schoolId, stayId);
        const departureReceipt = departed.history.find(receipt => receipt.action === "moved_out")!;
        expect(departureReceipt.id).toBeTruthy();
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId, { ...command(revision), action: "correct_move",
          movement: "move_out", retract: true, supersedes_receipt_id: departureReceipt.id,
          note: "Wrong departure recorded; resident has not actually left" })).revision;
        const restored = await world.accommodation.detail(f.borrower, f.schoolId, stayId);
        expect(restored).toMatchObject({ state: "accepted", actual_move_in_at: f.now, actual_move_out_at: null,
          overstayed: true, planned_ends_at: extensionEnd, access_settled: false });
        expect(restored.history[0]).toMatchObject({ action: "movement_corrected", movement_kind: "move_out",
          movement_retracted: true, supersedes_receipt_id: departureReceipt.id });
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId, { ...command(revision), action: "move_out",
          observed_at: late, method: "in_person", destination_note: "Fictional original room after actual departure" })).revision;
        await expect(world.accommodation.act(f.user, f.schoolId, stayId, { ...command(revision), action: "close" })).rejects.toThrow();
        let loan = await world.resources.detail(f.user, f.schoolId, loanId);
        loan = await world.resources.recordReturn(f.user, f.schoolId, loanId, { ...command(loan.revision), observed_at: late,
          parts: [{ part_id: loan.parts[0]!.id, quantity: 1, condition: "usable" }] });
        expect(loan).toMatchObject({ state: "returned", outstanding_count: 0 });
        expect(await world.accommodation.detail(f.user, f.schoolId, stayId)).toMatchObject({ access_settled: true });
        expect((await world.accommodation.work(f.user, f.schoolId)).needs_me.find(item => item.stay_id === stayId)?.action).not.toBe("return_access");
        const close = { ...command(revision), action: "close" };
        revision = (await world.accommodation.act(f.user, f.schoolId, stayId, close)).revision;
        expect(await world.accommodation.act(f.user, f.schoolId, stayId, close)).toMatchObject({ state: "closed", revision });
        expect((await world.accommodation.work(f.user, f.schoolId)).needs_me.find(item => item.stay_id === stayId)).toBeUndefined();
        expect((await world.accommodation.work(f.borrower, f.schoolId)).waiting.find(item => item.stay_id === stayId)).toBeUndefined();
        const grants = await sql<{ count: number }>`SELECT count(*)::int AS count FROM campus_model_agent_authorities
          WHERE school_id=${f.schoolId}::uuid AND grant_source='approved_coordination_policy' AND revoked_at IS NULL
            AND constraints->>'source_domain'='accommodation' AND constraints->>'source_record_id'=${stayId}`.execute(world.database);
        expect(grants.rows[0]!.count).toBe(0);
        const updates = await world.database.selectFrom("event_outbox").select("payload").where("school_id", "=", f.schoolId)
          .where("event_type", "=", "accommodation.updated").execute();
        expect(updates.length).toBeGreaterThan(0);
        expect(JSON.stringify(updates)).not.toMatch(/Private fictional|resident_person_id|instructions|actual_move|destination_note/u);
      });
      const unchanged = async (services: ReturnType<typeof accommodationServices>) => {
        expect(await services.accommodation.detail(f.borrower, f.schoolId, stayId)).toMatchObject({ state: "offered", revision: 1,
          planned_ends_at: end, actual_move_in_at: null, actual_move_out_at: null });
        expect(await services.accommodation.detail(f.user, f.schoolId, futureId)).toMatchObject({ state: "offered", revision: 1 });
        expect(await services.db.selectFrom("resource_loans").select("id").where("school_id", "=", f.schoolId)
          .where("holding_id", "=", keyId).execute()).toHaveLength(0);
      };
      await f.run(() => unchanged(f));
      expect(generatedRoomId).toBeTruthy();
      const generatedRooms = (connection: DatabaseService) => connection.selectFrom("accommodation_rooms")
        .select("id").where("school_id", "=", f.schoolId).where("id", "=", generatedRoomId).execute();
      expect(await f.run(() => generatedRooms(db))).toEqual([]);
      expect(await sibling.run(() => generatedRooms(sibling.database))).toEqual([]);
      await expect(f.run(() => f.accommodation.room(f.user, f.schoolId, generatedRoomId))).rejects.toThrow();
      await expect(sibling.run(() => sibling.accommodation.room(f.user, f.schoolId, generatedRoomId))).rejects.toThrow();
      await sibling.run(() => unchanged(sibling));
      await sibling.run(async () => {
        expect(await sibling.database.selectFrom("notifications").select("id").where("title", "=", "Accommodation stay accepted")
          .where("link", "=", `/areas/accommodation?stay_id=${stayId}`).execute()).toEqual([]);
      });
      expect(await db.selectFrom("accommodation_receipts").select("id").where("school_id", "=", f.schoolId).execute()).toHaveLength(2);
    } finally {
      await Promise.all(opened.map(database => database.destroy()));
      await store.pool.end();
    }
  }, 120_000);

  it("uses native direct allocation and reasoned end changes in one branch without resident-consent or Live effects", async () => {
    const f = await createAccommodationFixture(db), store = new SimulationSnapshotStore(source, requireIsolatedTestDatabaseUrl(target), 3);
    const opened: DatabaseService[] = [];
    let roomId = "";
    let hostelId = "", hostelRevision = 0;
    const hostel = { campus_id: f.campusId, name: 'Fictional residence', code: 'RESIDENCE', kind: 'hostel' };
    try {
      await f.run(async () => {
        const parent = await f.topology.createSpace(f.user, f.schoolId, hostel, resourceLoanRequest(f.user));
        if (typeof parent.id !== 'string' || typeof parent.revision !== 'number') throw new Error('The canonical hostel receipt is incomplete.');
        hostelId = parent.id; hostelRevision = parent.revision;
        const space = await f.topology.createSpace(f.user, f.schoolId, { campus_id: f.campusId, parent_space_id: hostelId,
          name: "Fictional direct-allocation room", code: `DIRECT-${randomUUID().slice(0, 8)}`, kind: "residential_room" }, resourceLoanRequest(f.user));
        const type = await f.accommodation.saveRoomType(f.user, f.schoolId, { ...command(0), name: "Fictional direct single",
          default_capacity: 1, allocation_mode: "whole_room" });
        roomId = (await f.accommodation.saveRoom(f.user, f.schoolId, { ...command(0), space_id: space.id,
          room_type_id: type.id, sleeping_capacity: 1, allocation_mode: "whole_room" })).id;
      });
      const snapshot = await store.capture(f.schoolId, f.now), world = await openWorld(store, snapshot, f.schoolId), sibling = await openWorld(store, snapshot, f.schoolId);
      opened.push(world.database, sibling.database);
      const request = { ...command(0), arrangement_basis: "coordinator_allocation", resident_person_id: f.borrowerPersonId,
        coordinator_person_id: f.custodianPersonId, recorder_person_id: f.custodianPersonId, room_id: roomId,
        starts_at: f.now, ends_at: after(f.now, 1), access_mode: "no_tracked_item" };
      await world.run(async () => {
        const rules = { minimum_age: null, maximum_age: null, gender_rule: '', house_rule: 'Drill House' };
        const changed = await world.topology.updateSpace(f.user, f.schoolId, hostelId, {
          ...hostel, name: 'Branch-only residence', expected_revision: hostelRevision, hostel_eligibility: rules,
        }, resourceLoanRequest(f.user));
        expect((await world.accommodation.options(f.user, f.schoolId, { room_id: roomId })).hostel_eligibility)
          .toMatchObject([{ ...rules, hostel_id: hostelId, revision: changed.revision }]);
        expect((await world.accommodation.options(f.user, f.schoolId, { search: 'Branch-only residence' })).rooms)
          .toMatchObject([{ id: roomId, location_label: expect.stringContaining('Branch-only residence › Fictional direct-allocation room (DIRECT-') }]);
        expect(await world.accommodation.workspace(f.user, f.schoolId, {view:'rooms',state:'active',search:'Branch-only residence'}))
          .toMatchObject({rooms:[{id:roomId}],pagination:{total:1}});
        await expect(world.accommodation.offer(f.user, f.schoolId, request)).rejects.toThrow('Review the current hostel eligibility');
        const allocate = { ...request, hostel_eligibility_review: [{ hostel_id: hostelId, revision: changed.revision }] };
        let stay = await world.accommodation.offer(f.user, f.schoolId, allocate);
        expect(stay).toMatchObject({ state: "accepted", arrangement_basis: "coordinator_allocation", revision: 1,
          accepted_at: f.now, actual_move_in_at: null, history: [{ action: "allocated", response: null, observed_at: null }] });
        const workspace = await world.accommodation.workspace(f.borrower, f.schoolId, {view:'stays',search:'Branch-only residence'});
        expect(workspace).toMatchObject({stays:[{id:stay.id,room_location_label:expect.stringContaining('Branch-only residence')}],
          pagination:{total:1}});
        expect(await world.accommodation.offer(f.user, f.schoolId, allocate)).toMatchObject({ id: stay.id, revision: 1 });
        await expect(world.accommodation.offer(f.user, f.schoolId, { ...allocate, arrangement_basis: "resident_offer" })).rejects.toThrow();
        expect((await world.accommodation.work(f.borrower, f.schoolId)).needs_me).toEqual([]);
        expect((await readAccommodationReadiness(world.database, world.core, f.user, f.schoolId)).operation)
          .toMatchObject({ state: "arrangement_recorded", environment_namespace_id: world.namespace });
        stay = await world.accommodation.act(f.user, f.schoolId, stay.id, { ...command(1), action: "move_in", observed_at: f.now, method: "in_person" });
        expect(await world.accommodation.work(f.user, f.schoolId)).toEqual({ needs_me: [], waiting: [] });
        const change = { ...command(stay.revision), action: "change_end", ends_at: after(f.now, 2), note: "Coordinator approved revised planned end" };
        stay = await world.accommodation.act(f.user, f.schoolId, stay.id, change);
        expect(await world.accommodation.act(f.user, f.schoolId, stay.id, change)).toMatchObject({ id: stay.id, revision: 3 });
        expect(stay).toMatchObject({ planned_ends_at: after(f.now, 2), proposed_ends_at: null, actual_move_in_at: f.now,
          actual_move_out_at: null });
        if (!("history" in stay)) throw new Error("The exact coordinator must retain stay access.");
        expect(stay.history[0]).toMatchObject({ action: "end_changed", response: null });
        expect(await world.accommodation.work(f.user, f.schoolId)).toEqual({ needs_me: [], waiting: [] });
        expect((await world.database.selectFrom("accommodation_receipts").select(["action", "arrangement_basis", "response"])
          .where("school_id", "=", f.schoolId).orderBy("revision").execute())).toEqual([
          { action: "allocated", arrangement_basis: "coordinator_allocation", response: null },
          { action: "moved_in", arrangement_basis: "coordinator_allocation", response: null },
          { action: "end_changed", arrangement_basis: "coordinator_allocation", response: null },
        ]);
      });
      const unchanged = async (services: ReturnType<typeof accommodationServices>) => {
        expect(await services.db.selectFrom("accommodation_stays").select("id").where("school_id", "=", f.schoolId).execute()).toEqual([]);
        expect((await services.accommodation.options(f.user, f.schoolId, { room_id: roomId })).hostel_eligibility).toEqual([]);
        expect(await services.accommodation.workspace(f.user, f.schoolId, {view:'rooms',search:'Branch-only residence'}))
          .toMatchObject({rooms:[],pagination:{total:0}});
        expect((await services.accommodation.options(f.user, f.schoolId, { search: 'Branch-only residence' })).rooms).toEqual([]);
      };
      await f.run(() => unchanged(f));
      await sibling.run(() => unchanged(sibling));
    } finally {
      await Promise.all(opened.map(database => database.destroy()));
      await store.pool.end();
    }
  }, 120_000);
});
