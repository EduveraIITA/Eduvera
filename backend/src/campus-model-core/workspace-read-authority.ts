import { AsyncLocalStorage } from "node:async_hooks";
import { ForbiddenException } from "@nestjs/common";
import type { Kysely, Transaction } from "kysely";
import type { Database } from "../database/types.js";
import type { AuthUser } from "../common/request.js";
import { effectiveSchoolAccess, institutionSchoolPermission, schoolPermission, type AccessSource } from "../roles/authorization.js";
import type { HumanAgentAccountResolution } from "./contracts.js";
import type { ActingHumanAgentIdentity, HumanAgentIdentityPort } from "./human-agent-identity.port.js";
import { executionEnvironmentStorage, executionNow } from "./execution-time.runtime.js";
import { PERMISSIONS } from "../roles/permissions.js";

/** Immutable facts captured together with the Core responsibility projection.
 * A domain must explicitly opt into these facts in its read-only projection;
 * domain commands and exact resource permission checks use their usual SQL. */
export interface WorkspaceReadAuthority {
  readonly actor: ActingHumanAgentIdentity;
  readonly namespace: string;
  readonly at: string;
  readonly role: string;
  readonly membershipKeys: readonly string[];
  readonly sources: readonly Readonly<AccessSource>[];
}
const scope = new AsyncLocalStorage<{ authority: WorkspaceReadAuthority | undefined; active: boolean }>();

export async function runWorkspaceReadAuthority<T>(authority: WorkspaceReadAuthority | undefined, read: () => Promise<T>): Promise<T> {
  const frame = { authority, active: true };
  return scope.run(frame, async () => {
    try { return await read(); }
    finally { frame.active = false; }
  });
}

function current(userId: string, schoolId: string, at: string): WorkspaceReadAuthority | undefined {
  const frame = scope.getStore();
  const authority = frame?.active ? frame.authority : undefined;
  const environment = executionEnvironmentStorage.getStore();
  if (!authority || environment?.kind !== "live"
    || authority.namespace !== environment.namespace_id
    || environment.institution_id !== schoolId
    || authority.actor.school_id !== schoolId || authority.actor.user_id !== userId
    || authority.at !== at) return undefined;
  return authority;
}

/** Read-only owners can reuse the exact current actor and active membership
 * roles only inside the fenced Workspace composition. */
export function workspaceReadIdentity(userId: string, schoolId: string) {
  const authority = current(userId, schoolId, executionNow().toISOString());
  if (!authority) return undefined;
  return { actor: authority.actor, roles: authority.membershipKeys.map(key=>key.split(":",1)[0]!) };
}

export function hasWorkspaceReadAuthority(userId: string, schoolId: string, at: string) {
  return Boolean(current(userId, schoolId, at));
}

export function resolveWorkspaceReadActor(identities: HumanAgentIdentityPort, db: Transaction<Database>, input: HumanAgentAccountResolution) {
  const authority = current(input.user_id, input.school_id, input.at);
  return authority ? Promise.resolve({ ...authority.actor }) : identities.resolveAccountEndpoint(db, input);
}

export async function workspaceReadSchoolAccess(db: Kysely<Database> | Transaction<Database>, userId: string, schoolId: string,
  permission?: string, lock = false) {
  const authority = current(userId, schoolId, executionNow().toISOString());
  if (!authority) return effectiveSchoolAccess(db, userId, schoolId, permission, lock);
  if (permission && !PERMISSIONS.some(item => item.code === permission)) throw new ForbiddenException(`Unknown school permission ${permission}.`);
  return { role: authority.role, sources: authority.sources.filter(item => !permission || item.permission === permission).map(item => ({ ...item })) };
}

export async function workspaceReadInstitutionPermission(db: Transaction<Database>, user: AuthUser, schoolId: string, permission: string, lock = false) {
  if (!current(user.id, schoolId, executionNow().toISOString())) return institutionSchoolPermission(db, user, schoolId, permission, lock);
  const access = await workspaceReadSchoolAccess(db, user.id, schoolId, permission, lock);
  const sources = access.sources.filter(source => source.scope_kind === "institution");
  if (access.role !== "admin" && !sources.length) throw new ForbiddenException(`Institution-scoped school permission ${permission} is required.`);
  return { ...access, sources };
}

export async function workspaceReadPermission(db: Transaction<Database>, user: AuthUser, schoolId: string, permission: string, lock = false) {
  if (!current(user.id, schoolId, executionNow().toISOString())) return schoolPermission(db, user, schoolId, permission, lock);
  const access = await workspaceReadSchoolAccess(db, user.id, schoolId, permission, lock);
  if (access.role !== "admin" && !access.sources.length) throw new ForbiddenException(`School permission ${permission} is required.`);
  return access;
}
