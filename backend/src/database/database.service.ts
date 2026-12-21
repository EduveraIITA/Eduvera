import { Injectable, Logger, OnApplicationShutdown, Optional,type OnModuleInit } from "@nestjs/common";
import { Kysely } from "kysely";
import { Pool, types as pgTypes } from "pg";
import { config } from "../config.js";
import { assertSupportedPostgreSqlVersion,postgresClientConnectionConfig } from "./connection-policy.js";
import {
  ExecutionDataPlaneRegistry,
  ExecutionDataPlaneScope,
} from "./execution-data-plane.js";
import { ExecutionRoutingPostgresDialect } from "./execution-routing-postgres.dialect.js";
import type { Database } from "./types.js";
import { ManagedOutboxWakePublisher, OutboxCommitWake } from "./outbox-commit-wake.js";
import { DatabaseQueryMetrics } from "./query-metrics.js";
import { DatabasePoolTelemetry, type DatabasePoolSnapshot } from "./pool-telemetry.js";

@Injectable()
export class DatabaseService extends Kysely<Database> implements OnApplicationShutdown,OnModuleInit {
  private readonly pool: Pool;
  private readonly queries: DatabaseQueryMetrics;
  private readonly poolTelemetry: DatabasePoolTelemetry;

  constructor(
    @Optional() scope?: ExecutionDataPlaneScope,
    @Optional() registry?: ExecutionDataPlaneRegistry,
  ) {
    const settings = config();
    // PostgreSQL DATE is a calendar value, not an instant. Keep it as YYYY-MM-DD
    // so timezone conversion cannot move attendance and leave dates by one day.
    pgTypes.setTypeParser(1082, (value) => value);
    const connection = postgresClientConnectionConfig(settings.DATABASE_URL, {
      name: "DATABASE_URL",
      purpose: "application",
      requireRemoteTls: settings.DEPLOYMENT_ENVIRONMENT === "stage" || settings.DEPLOYMENT_ENVIRONMENT === "production",
    });
    const logger = new Logger(DatabaseService.name);
    const publisher = settings.OUTBOX_WAKE_PUBSUB_TOPIC ? new ManagedOutboxWakePublisher(settings.OUTBOX_WAKE_PUBSUB_TOPIC,
      () => logger.warn({ event: "managed_outbox_wake_failed" })) : undefined;
    const wake = publisher ? new OutboxCommitWake(() => publisher.wake()) : undefined;
    const pool = new Pool({
      ...connection,
      ...(wake ? { options: "-c thatcampus.request_wake_enabled=on -c client_min_messages=notice" } : {}),
      max: settings.DATABASE_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: "omnischool_node_api",
      statement_timeout:settings.DATABASE_QUERY_TIMEOUT_MS,
      idle_in_transaction_session_timeout:settings.DATABASE_IDLE_TRANSACTION_TIMEOUT_MS,
    });
    const executionScope = scope ?? new ExecutionDataPlaneScope();
    const dataPlaneRegistry = registry ?? new ExecutionDataPlaneRegistry();
    const queries=new DatabaseQueryMetrics();
    if (wake) pool.on("release", (_error, client) => wake.detach(client));
    // node-postgres emits errors on idle connections after a primary restart
    // or failover. The pool removes that client; handle the event so it can
    // acquire a replacement without crashing the application process.
    pool.on("error", error => logger.warn({ event: "database_idle_client_disconnected", code: (error as { code?: string }).code ?? "connection_lost" }));
    const poolTelemetry = new DatabasePoolTelemetry(pool, {
      onAcquisitionFailure: snapshot => logger.warn({ event: "database_pool_acquisition_failed", ...snapshot }),
    });
    super({
      dialect: new ExecutionRoutingPostgresDialect(
        // Kysely's structural adapter uses Promise acquisition. The original pg
        // Pool and its Promise/callback overloads remain untouched.
        { pool: {
          connect: async () => {
            const client = await poolTelemetry.observeAcquisition(() => pool.connect());
            wake?.attach(client);
            return client;
          },
          end: () => pool.end(),
        } },
        executionScope,
        dataPlaneRegistry,
        wake,
      ),
      log(event){queries.record(event.queryDurationMillis,event.level==='error');},
    });
    this.pool = pool;
    this.queries=queries;
    this.poolTelemetry=poolTelemetry;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.destroy();
  }

  async onModuleInit():Promise<void>{
    const result=await this.pool.query<{version:number}>("SELECT current_setting('server_version_num')::int AS version");
    assertSupportedPostgreSqlVersion(result.rows[0]!.version);
  }

  async ping(): Promise<void> {
    await this.pool.query("SELECT 1");
  }
  runWithRequestQueryMetrics<T>(method: string, routeTemplate: string | undefined, callback: () => T): T {
    return this.queries.runForRequest(method, routeTemplate, callback);
  }

  poolSnapshot(): DatabasePoolSnapshot { return this.poolTelemetry.snapshot(); }
  prometheusMetrics():string{return this.queries.prometheus()+this.poolTelemetry.prometheus();}
}
