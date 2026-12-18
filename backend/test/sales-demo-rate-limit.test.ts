import fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { rateLimitHook } from "../src/common/rate-limit.js";
import type { DatabaseService } from "../src/database/database.service.js";

describe("sales PIN unlock shares bounded per-IP and global guessing limits", () => {
  const app = fastify();
  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("DEPLOYMENT_ENVIRONMENT", "test");
    vi.stubEnv("DATABASE_URL", "postgresql://127.0.0.1:1/sales_demo_rate_limit_test");
    vi.stubEnv("EVENT_DATABASE_URL", undefined);
    vi.stubEnv("SALES_DEMO_ACCESS_ENABLED", "true");
    vi.stubEnv("SALES_DEMO_PIN", "2468");
    vi.stubEnv("SALES_DEMO_CATALOG", "[]");
    vi.stubEnv("DEMO_MODE", "false");
    vi.stubEnv("PUBLIC_DEMO_ENABLED", "false");
    vi.stubEnv("INVITATION_EMAIL_ENABLED", "false");
    vi.stubEnv("CAMPUS_SIMULATION_DATABASE_URL", undefined);
    vi.stubEnv("RATE_LIMIT_STORE", "memory");
    app.addHook("onRequest", rateLimitHook({} as DatabaseService));
    for (const prefix of ["", "native/"]) {
      app.post(`/api/v1/auth/${prefix}sales-demo/unlock/`, () => ({ accepted: true }));
      app.post(`/api/v1/auth/${prefix}sales-demo/login/`, () => ({ accepted: true }));
    }
    await app.ready();
  });
  afterAll(async () => { await app.close(); vi.unstubAllEnvs(); });
  const unlock = (remoteAddress: string, native: boolean) => app.inject({ method: "POST", url: `/api/v1/auth/${native ? "native/" : ""}sales-demo/unlock/`, remoteAddress });
  it("throttles alternating web/native IP attempts before the PIN handler and limits distributed guessing", async () => {
    for (let i = 0; i < 12; i++) expect((await unlock("192.0.2.43", i % 2 === 0)).statusCode).toBe(200);
    expect((await unlock("192.0.2.43", false)).statusCode).toBe(429);
    // Already-throttled IP calls do not count again against the global allowance.
    for (let i = 0; i < 38; i++) expect((await unlock(`198.51.100.${i + 1}`, i % 2 === 0)).statusCode).toBe(200);
    const distributed = await unlock("203.0.113.8", true);
    expect(distributed.statusCode).toBe(429);
    expect(Number(distributed.headers["retry-after"])).toBeGreaterThan(0);
    // A previously unlocked strong grant still has its own ordinary sign-in budget.
    expect((await app.inject({ method: "POST", url: "/api/v1/auth/native/sales-demo/login/", remoteAddress: "192.0.2.43" })).statusCode).toBe(200);
  });
});
