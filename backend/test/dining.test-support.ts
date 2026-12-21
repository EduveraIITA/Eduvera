import { WorkspaceDiningReadModel } from "../src/campus-model-core/workspace-dining-read-model.js";
import { CampusModelCoreService } from "../src/campus-model-core/campus-model-core.service.js";
import { CoordinationConfigurationService } from "../src/campus-model-core/coordination-configuration.service.js";
import { ExecutionDataPlaneScope } from "../src/database/execution-data-plane.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { DiningService } from "../src/dining/dining.service.js";
import { DiningAccess } from "../src/dining/dining.access.js";
import { DiningModel } from "../src/dining/dining.model.js";
import { DiningWeeklyService } from "../src/dining/dining-weekly.service.js";
import {
  createResourceLoanFixture,
  resourceLoanRequest,
  resourceLoanServices,
} from "./resource-loans.test-support.js";
export function diningServices(db: DatabaseService) {
  const services = resourceLoanServices(db),
    core = new CampusModelCoreService(db, new ExecutionDataPlaneScope()),
    diningAccess = new DiningAccess(core),
    diningModel = new DiningModel(
      core,
      core,
      core,
      new CoordinationConfigurationService(core),
      core,
      new WorkspaceDiningReadModel(new ExecutionDataPlaneScope()),
    ),
    diningWeekly = new DiningWeeklyService(db, core),
    dining = new DiningService(db, diningAccess, diningModel, diningWeekly);
  return { ...services, core, diningAccess, diningModel, dining };
}
export async function createDiningFixture(db: DatabaseService) {
  return { ...(await createResourceLoanFixture(db)), ...diningServices(db) };
}

export async function createDiningPlaceChoices(f: Awaited<ReturnType<typeof createDiningFixture>>) {
  return f.run(async () => {
    const req = resourceLoanRequest(f.user);
    const south = await f.topology.createCampus(f.user, f.schoolId, {
      name: "South Campus", code: "SOUTH", campus_type: "branch", timezone: "UTC",
    }, req);
    async function hall(campusId: string, wing: string, code: string) {
      const parent = await f.topology.createSpace(f.user, f.schoolId, {
        campus_id: campusId, name: wing, code: `${code}-WING`, kind: "building",
      }, resourceLoanRequest(f.user));
      return f.topology.createSpace(f.user, f.schoolId, {
        campus_id: campusId, parent_space_id: parent.id, name: "Dining Hall", code, kind: "dining_hall",
      }, resourceLoanRequest(f.user));
    }
    const first = await hall(f.campusId, "Central Pavilion", "MAIN-MESS");
    const second = await hall(south.id, "South Pavilion", "SOUTH-MESS");
    if (typeof first.id !== "string" || typeof second.id !== "string") {
      throw new Error("Fixture serving halls must have canonical place IDs.");
    }
    return { first: { id: first.id, label: "Resources room › Central Pavilion › Dining Hall (MAIN-MESS)" },
      second: { id: second.id, label: "South Campus › South Pavilion › Dining Hall (SOUTH-MESS)" } };
  });
}
