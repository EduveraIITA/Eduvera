import { WorkspaceAccommodationReadModel } from "../campus-model-core/workspace-accommodation-read-model.js";
import { parseArgs } from "node:util";
import { z } from "zod";
import { WorkspaceFactRecovery, type WorkspaceFactSource } from "../campus-model-core/workspace-fact-recovery.js";
import { WorkspaceDiningReadModel } from "../campus-model-core/workspace-dining-read-model.js";
import { WorkspaceRepairReadModel } from "../campus-model-core/workspace-repair-read-model.js";
import { WorkspaceResourceLoanReadModel } from "../campus-model-core/workspace-resource-loan-read-model.js";
import { DatabaseService } from "./database.service.js";
import { ExecutionDataPlaneScope } from "./execution-data-plane.js";

const { values } = parseArgs({ options: {
  school: { type: "string" },
  source: { type: "string", default: "all" },
  apply: { type: "boolean", default: false },
} });
if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL explicitly to the authorized Live database.");
const school = z.string().uuid().parse(values.school);
const selection = z.enum(["all", "repairs", "resource_returns", "dining_sessions", "dining_issues", "accommodation_stays"]).parse(values.source);
const sources: WorkspaceFactSource[] = selection === "all" ? ["repairs", "resource_returns", "dining_sessions", "dining_issues", "accommodation_stays"] : [selection];
const scope = new ExecutionDataPlaneScope(), db = new DatabaseService(scope);
const recovery = new WorkspaceFactRecovery(db, scope, new WorkspaceRepairReadModel(scope), new WorkspaceResourceLoanReadModel(scope), new WorkspaceDiningReadModel(scope),new WorkspaceAccommodationReadModel(scope));
try {
  await db.onModuleInit();
  // An explicit institution must exist. Never scan another tenant on an empty ID.
  await db.selectFrom("schools").select("id").where("id", "=", school).executeTakeFirstOrThrow();
  for (const source of sources) {
    async function scan(repair: boolean) {
      let after: string | null = null, inspected = 0, mismatched = 0, rebuilt = 0;
      const unresolved: Array<{ id: string; revision: number; recoverable: boolean }> = [];
      for (;;) {
        const rows = await recovery.scan(school, source, after);
        if (!rows.length) break;
        inspected += rows.length;
        for (const row of rows) {
          if (row.matches) continue;
          mismatched++;
          if (repair && row.recoverable) {
            await recovery.rebuild(school, source, row.id);
            rebuilt++;
          } else {
            unresolved.push({ id: row.id, revision: row.revision, recoverable: row.recoverable });
          }
        }
        after = rows.at(-1)!.id;
      }
      return { inspected, mismatched, rebuilt, unresolved };
    }
    const initial = await scan(values.apply);
    const final = values.apply ? await scan(false) : initial;
    console.log(JSON.stringify({ school_id: school, source, mode: values.apply ? "rebuild" : "verify", initial, final }));
    if (final.mismatched) process.exitCode = 1;
  }
} finally {
  await db.destroy();
}
