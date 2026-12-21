import { config } from "./config.js";

export type CampusRuntimeRole = "combined" | "api" | "stream" | "worker" | "outbox";

/** The same DT Core release exposes independently budgeted execution roles.
 * Combined remains the default for local development and existing deployments. */
export function campusRoleRunsJobs(role: CampusRuntimeRole = config().CAMPUS_RUNTIME_ROLE): boolean {
  return role === "combined" || role === "worker";
}
export function campusRoleRunsOutboxTimer(role: CampusRuntimeRole = config().CAMPUS_RUNTIME_ROLE, resident = config().CAMPUS_OUTBOX_RESIDENT): boolean {
  return campusRoleRunsJobs(role) && resident;
}
export function campusRoleRunsStreams(role: CampusRuntimeRole = config().CAMPUS_RUNTIME_ROLE): boolean {
  return role === "combined" || role === "stream";
}
export function campusRoleServesApp(role: CampusRuntimeRole = config().CAMPUS_RUNTIME_ROLE): boolean {
  return role === "combined" || role === "api";
}

/** Keep authentication and the existing guards on the same event route; the
 * deployment router cannot be the sole protection of internal execution roles. */
export function campusRoleAllowsRequest(role: CampusRuntimeRole, method: string, url: string): boolean {
  const path = url.split("?",1)[0]!.replace(/\/+$/u, "");
  if (path === "/internal/outbox/drain") return role === "outbox" && method === "POST";
  if (role === "combined") return true;
  const stream = path === "/api/v1/events/stream";
  if (role === "api") return !stream;
  if (method === "GET" || method === "HEAD") {
    if (["/healthz", "/readyz", "/metrics", "/releasez"].includes(path)) return true;
  }
  return role === "stream" && stream && (method === "GET" || method === "OPTIONS");
}
