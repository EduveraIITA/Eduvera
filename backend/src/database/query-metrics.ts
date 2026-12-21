import { AsyncLocalStorage } from "node:async_hooks";

/** Bounded, content-free telemetry: never retain SQL, binds, people or tenant IDs. */
const buckets = [5, 20, 50, 100, 250, 500, 1000, 5000, 30000, 60000] as const;
const methodNames = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const maxRoutes = 1024;

interface RouteCost {
  route: string;
  method: string;
  requests: number;
  queries: number;
  totalMs: number;
  failures: number;
}

export class DatabaseQueryMetrics {
  private readonly counts = buckets.map(() => 0);
  private count = 0;
  private totalMs = 0;
  private failures = 0;
  private readonly routes = new Map<string, RouteCost>();
  private readonly requestScope = new AsyncLocalStorage<RouteCost | undefined>();
  private readonly unscoped: RouteCost = { route: "unscoped", method: "NONE", requests: 0, queries: 0, totalMs: 0, failures: 0 };
  private readonly overflow: RouteCost = { route: "other_registered_routes", method: "OTHER", requests: 0, queries: 0, totalMs: 0, failures: 0 };

  /** Use the registered Fastify route template. Request URLs, query parameters,
   * and identifiers must never become metric labels. */
  runForRequest<T>(method: string, template: string | undefined, callback: () => T): T {
    if (!template?.startsWith("/api/v1/") || !methodNames.has(method) || !/^\/[a-zA-Z0-9_/:.-]+$/.test(template)) {
      return this.requestScope.run(undefined, callback);
    }
    const key = `${method} ${template}`;
    let route = this.routes.get(key);
    if (!route) {
      route = this.routes.size >= maxRoutes ? this.overflow
        : { route: template, method, requests: 0, queries: 0, totalMs: 0, failures: 0 };
      if (route !== this.overflow) this.routes.set(key, route);
    }
    route.requests++;
    return this.requestScope.run(route, callback);
  }

  record(durationMs: number, failed = false) {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    this.count++;
    this.totalMs += durationMs;
    if (failed) this.failures++;
    for (let index = 0; index < buckets.length; index++) {
      if (durationMs <= buckets[index]!) this.counts[index]!++;
    }
    const route = this.requestScope.getStore() ?? this.unscoped;
    route.queries++;
    route.totalMs += durationMs;
    if (failed) route.failures++;
  }

  prometheus() {
    const routes = [...this.routes.values(), this.unscoped, this.overflow];
    const labels = ({ route, method }: RouteCost) => `{route=${JSON.stringify(route)},method=${JSON.stringify(method)}}`;
    return [
      '# HELP thatcampus_database_query_duration_seconds Application SQL execution including selected-world routing.',
      '# TYPE thatcampus_database_query_duration_seconds histogram',
      ...buckets.map((limit, index) => `thatcampus_database_query_duration_seconds_bucket{le="${limit / 1000}"} ${this.counts[index]}`),
      `thatcampus_database_query_duration_seconds_bucket{le="+Inf"} ${this.count}`,
      `thatcampus_database_query_duration_seconds_sum ${this.totalMs / 1000}`,
      `thatcampus_database_query_duration_seconds_count ${this.count}`,
      '# HELP thatcampus_database_query_failures_total Failed application SQL executions.',
      '# TYPE thatcampus_database_query_failures_total counter',
      `thatcampus_database_query_failures_total ${this.failures}`,
      '# HELP thatcampus_api_database_requests_total Attempts at registered API route templates.',
      '# TYPE thatcampus_api_database_requests_total counter',
      ...routes.filter(route => route !== this.unscoped).map(route => `thatcampus_api_database_requests_total${labels(route)} ${route.requests}`),
      '# HELP thatcampus_api_database_queries_total SQL executions attributed to API requests or unscoped background work.',
      '# TYPE thatcampus_api_database_queries_total counter',
      ...routes.map(route => `thatcampus_api_database_queries_total${labels(route)} ${route.queries}`),
      '# HELP thatcampus_api_database_query_seconds_total Total SQL execution duration by API route template.',
      '# TYPE thatcampus_api_database_query_seconds_total counter',
      ...routes.map(route => `thatcampus_api_database_query_seconds_total${labels(route)} ${route.totalMs / 1000}`),
      '# HELP thatcampus_api_database_query_failures_total Failed SQL executions by API route template.',
      '# TYPE thatcampus_api_database_query_failures_total counter',
      ...routes.map(route => `thatcampus_api_database_query_failures_total${labels(route)} ${route.failures}`),
      '',
    ].join('\n');
  }
}
