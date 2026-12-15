import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { ExecutionDataPlaneScope } from "../src/database/execution-data-plane.js";
import { createSimulationBranch, SimulationBranchDriver } from "../src/database/simulation-branch.driver.js";
import { SimulationSnapshotStore } from "../src/database/simulation-snapshot-store.js";
import { simulationRequestEnvironment } from "../src/database/simulation-world.service.js";
import type { Database } from "../src/database/types.js";
import { GateService } from "../src/gate/gate.service.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { createResourceLoanFixture } from "./resource-loans.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const source = enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/gate_correction_unused_test";
const target = process.env.GATE_CORRECTION_WORLD_TARGET_URL;
const live = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: source, max: 3 }) }) }) as DatabaseService;
const service = (db: DatabaseService) => {
  const scope = new ExecutionDataPlaneScope(), core = new CampusModelCoreService(db, scope);
  return new GateService(db, new SchoolEventService(db, core, core, scope), core);
};
afterAll(() => live.destroy());

describe.skipIf(!enabled || !target)("Gate movement correction in real copy-on-write worlds", () => {
  it("removes the erroneous movement from one branch's current state and keeps both source and sibling evidence", async () => {
    process.env.INVITATION_EMAIL_ENABLED = "false";
    const f = await createResourceLoanFixture(live), gate = service(live);
    const student = await live.insertInto("students").values({
      school_id: f.schoolId, person_id: f.borrowerPersonId, admission_number: randomUUID().slice(0, 10),
      user_id: null, date_of_birth: null, blood_group: null, emergency_contact: null,
    }).returning("id").executeTakeFirstOrThrow();
    const entry = await f.run(() => gate.movement(f.user, f.schoolId, {
      identity_verified: true, student_id: student.id, direction: "in", command_id: randomUUID(),
    }));
    const visitor = await f.run(() => gate.visitor(f.user,f.schoolId,{name:"Fictional branch visitor",phone:"9876543210"}));
    const exit = await f.run(() => gate.visitorAction(f.user,f.schoolId,visitor.id,"out",{expected_revision:visitor.revision}));
    const correctionVisitor = {command_id:randomUUID(),kind:"visitor",movement_id:visitor.id,reason:"Incorrect visitor checkout in rehearsal",
      visitor_movement:{direction:"out",expected_revision:exit.visitor.revision}};
    const store = new SimulationSnapshotStore(source, requireIsolatedTestDatabaseUrl(target), 3);
    const opened: DatabaseService[] = [];
    try {
      const snapshot = await store.capture(f.schoolId, f.now);
      const open = async () => {
        const scenarioId = randomUUID(), runId = randomUUID(), namespace = `scenario:${scenarioId}:run:${runId}` as const;
        const branch = await createSimulationBranch(store.pool, snapshot, { run_id: runId, school_id: f.schoolId, scenario_id: scenarioId, namespace_id: namespace });
        const driver = new SimulationBranchDriver(store.pool, branch, snapshot), base = new PostgresDialect({ pool: store.pool });
        const db = new Kysely<Database>({ dialect: {
          createDriver: () => driver, createAdapter: () => base.createAdapter(),
          createQueryCompiler: () => base.createQueryCompiler(), createIntrospector: database => base.createIntrospector(database),
        } }) as DatabaseService;
        opened.push(db);
        const at = new Date(Date.parse(f.now) + 60_000).toISOString();
        const environment = simulationRequestEnvironment({ institution_id: f.schoolId, scenario_id: scenarioId, run_id: runId,
          virtual_now: at, source_snapshot_ref: `sha256:${snapshot.content_hash}`, manifest_ref: "gate-correction-fixture", checked_at: f.now });
        return { db, gate: service(db), run: <T>(fn: () => Promise<T>) => executionEnvironmentStorage.run(environment, fn), at };
      };
      const branch = await open(), sibling = await open();
      const correction = { command_id: randomUUID(), movement_id: entry.id, kind: "student", reason: "Incorrect entry in this rehearsal" };
      await branch.run(async () => {
        const receipt = await branch.gate.correctMovement(f.user, f.schoolId, correction);
        expect(new Date(receipt.recorded_at).toISOString()).toBe(branch.at);
        expect(await branch.gate.correctMovement(f.user, f.schoolId, correction)).toEqual(receipt);
        expect(await branch.gate.student(f.user, f.schoolId, student.id)).toMatchObject({ direction: null });
        expect(await branch.db.selectFrom("campus_model_observations").select("state").where("source_record_id", "=", entry.id).execute())
          .toEqual([{ state: "superseded" }]);
        const visitorReceipt = await branch.gate.correctMovement(f.user,f.schoolId,correctionVisitor);
        expect(visitorReceipt).toMatchObject({visitor_movement:{state:"inside",revision:exit.visitor.revision+1}});
        expect(await branch.gate.correctMovement(f.user,f.schoolId,correctionVisitor)).toEqual(visitorReceipt);
        const focused = (await branch.gate.workspace(f.user,f.schoolId,{visitor_id:visitor.id})).focused_visitor;
        expect(focused).toMatchObject({state:"inside",checked_out_at:null});
        expect(await branch.db.selectFrom("campus_model_observations").select("state")
          .where("source_record_id","=",visitor.id+":"+exit.visitor.revision).execute()).toEqual([{state:"superseded"}]);

      });
      for (const world of [{ db: live, gate, run: f.run }, sibling]) {
        await world.run(async () => {
          expect(await world.gate.student(f.user, f.schoolId, student.id)).toMatchObject({ direction: "in" });
          expect(await world.db.selectFrom("gate_movement_corrections").select("id").where("school_id", "=", f.schoolId).execute()).toEqual([]);
          expect(await world.db.selectFrom("campus_model_observations").select("state").where("source_record_id", "=", entry.id).execute())
            .toEqual([{ state: "accepted" }]);
          expect((await world.gate.workspace(f.user,f.schoolId,{visitor_id:visitor.id})).focused_visitor)
            .toMatchObject({state:"out",checked_out_at:expect.any(Date)});
          expect((await sql`SELECT id FROM gate_visitor_movement_corrections WHERE school_id=${f.schoolId}::uuid`.execute(world.db)).rows)
            .toEqual([]);

        });
      }
    } finally {
      for (const db of opened) await db.destroy();
      await store.pool.end();
    }
  }, 120_000);
});
