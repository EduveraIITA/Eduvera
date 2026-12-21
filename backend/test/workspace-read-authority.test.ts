import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "kysely";
import type { Database } from "../src/database/types.js";
import type { AuthUser } from "../src/common/request.js";
import type { HumanAgentIdentityPort } from "../src/campus-model-core/human-agent-identity.port.js";
import { executionEnvironmentStorage } from "../src/campus-model-core/execution-time.runtime.js";
import { createLiveExecutionEnvironment } from "../src/campus-model-core/execution-environment.runtime.js";
import { resolveWorkspaceReadActor, runWorkspaceReadAuthority, workspaceReadInstitutionPermission, workspaceReadSchoolAccess, type WorkspaceReadAuthority } from "../src/campus-model-core/workspace-read-authority.js";
import { isDatabaseConnectionFailure } from "../src/common/errors.js";

const school = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
const at = "2026-12-21T09:30:00.000Z";
const environment = createLiveExecutionEnvironment({ institution_id: school, clock: { now: () => new Date(at), nowIso: () => at } });
const db = {} as Transaction<Database>;
const user = { id, active_school_id: school } as AuthUser;
const authority: WorkspaceReadAuthority = {
  actor: { acting: true, school_id: school, user_id: id, person_id: id, agent_id: id, endpoint_id: id, label: "Fixture", effective_from: at, effective_until: null },
  namespace: `live:${school}`, at, role: "staff", membershipKeys: ["staff:campus"], sources: [
    { permission: "resources.manage", source_type: "assignment", source_id: id, source_name: "Fixture", scope_label: "Room", scope_kind: "assigned_resources", starts_on: "", ends_on: null },
    { permission: "facilities.manage", source_type: "assignment", source_id: id, source_name: "Fixture", scope_label: "Campus", scope_kind: "institution", starts_on: "", ends_on: null },
  ],
};

describe("DT Core read projection authority", () => {
  it("reuses one temporal identity and exact permission source without conferring institution authority", async () => {
    const resolve = vi.fn().mockResolvedValue(authority.actor);
    const port = { resolveAccountEndpoint: resolve } as unknown as HumanAgentIdentityPort;
    await executionEnvironmentStorage.run(environment, () => runWorkspaceReadAuthority(authority, async () => {
      expect(await resolveWorkspaceReadActor(port, db, { school_id: school, user_id: id, at })).toEqual(authority.actor);
      expect(await workspaceReadSchoolAccess(db, id, school, "resources.manage")).toMatchObject({ sources: [authority.sources[0]] });
      await expect(workspaceReadInstitutionPermission(db, user, school, "resources.manage", true)).rejects.toThrow("Institution-scoped");
      expect(await workspaceReadInstitutionPermission(db, user, school, "facilities.manage", true)).toMatchObject({ sources: [authority.sources[1]] });
      expect(resolve).not.toHaveBeenCalled();
      // Commands continue through the original port under the same context.
      await port.resolveAccountEndpoint(db, { school_id: school, user_id: id, at });
      expect(resolve).toHaveBeenCalledTimes(1);
    }));
  });

  it("rejects accidental reuse for another actor, instant, nested context or after completion", async () => {
    const resolve = vi.fn().mockResolvedValue(authority.actor);
    const port = { resolveAccountEndpoint: resolve } as unknown as HumanAgentIdentityPort;
    await executionEnvironmentStorage.run(environment, async () => {
      await runWorkspaceReadAuthority(authority, async () => {
        await resolveWorkspaceReadActor(port, db, { school_id: school, user_id: "33333333-3333-4333-8333-333333333333", at });
        await resolveWorkspaceReadActor(port, db, { school_id: school, user_id: id, at: "2026-12-22T09:30:00.000Z" });
        await runWorkspaceReadAuthority(undefined, () => resolveWorkspaceReadActor(port, db, { school_id: school, user_id: id, at }));
        expect(resolve).toHaveBeenCalledTimes(3);
      });
      await resolveWorkspaceReadActor(port, db, { school_id: school, user_id: id, at });
      expect(resolve).toHaveBeenCalledTimes(4);
    });
  });

  it("recognizes database failover errors without misclassifying ordinary business errors", () => {
    expect(isDatabaseConnectionFailure(Object.assign(new Error("server shutdown"), { code: "57P01" }))).toBe(true);
    expect(isDatabaseConnectionFailure(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isDatabaseConnectionFailure(Object.assign(new Error("unique violation"), { code: "23505" }))).toBe(false);
    expect(isDatabaseConnectionFailure(new Error("application error"))).toBe(false);
  });
});
