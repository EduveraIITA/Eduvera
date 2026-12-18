import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { salesDemoAccessConfig, salesDemoOrigin, type SalesDemoCatalogue } from "../src/auth/sales-demo.config.js";
import { configuredSalesDemoSelections, issueSalesDemoGrant, publicSalesDemoCatalogue, readSalesDemoGrantScope, salesDemoGrantScopeCurrent, validSalesDemoPin } from "../src/auth/sales-demo-auth.js";
import { salesDemoClientAddress } from "../src/auth/sales-demo-client.js";
import type { FastifyRequest } from "fastify";

const catalogue: SalesDemoCatalogue = [{ id: "coaching", institution_id: randomUUID(), accounts: [
  { id: "owner", user_id: randomUUID(), label: "Owner", role: "admin" },
  { id: "learner", user_id: randomUUID(), label: "Learner", role: "student" },
] }];
const secret = "fictional-grant-signing-secret-for-unit-tests";
const pin = "2468";
const runtime = {
  SALES_DEMO_ACCESS_ENABLED: true, SALES_DEMO_PIN: pin, SALES_DEMO_CATALOG: JSON.stringify(catalogue),
  DATABASE_URL: "postgresql://127.0.0.1/sales_demo_auth_test",
  NODE_ENV: "test", DEPLOYMENT_ENVIRONMENT: "test", DEMO_MODE: false, PUBLIC_DEMO_ENABLED: false,
};
const hostedUrl = "postgresql://127.0.0.1/thatcampus_sales_demo_ready?host=%2Fcloudsql%2Feduera-511111%3Aasia-south1%3Athatcampus-sales-demo-db";
const hosted = { ...runtime, NODE_ENV: "production", DEPLOYMENT_ENVIRONMENT: "production", PUBLIC_URL: salesDemoOrigin,
  DATABASE_URL: hostedUrl, EVENT_DATABASE_URL: hostedUrl };

describe("sales demo configuration and signed unlock grant", () => {
  it("defaults to disabled and gates enabled access to the exact dedicated hosted service or isolated local data", () => {
    expect(salesDemoAccessConfig({ ...hosted, SALES_DEMO_ACCESS_ENABLED: false, SALES_DEMO_PIN: undefined }, "thatcampus-dt")).toBeNull();
    expect(salesDemoAccessConfig(hosted, "thatcampus-sales-demo")).toMatchObject({ catalogue });
    expect(salesDemoAccessConfig(runtime, undefined)).toMatchObject({ catalogue });
    expect(() => salesDemoAccessConfig(hosted, "thatcampus-dt")).toThrow(/dedicated sales service/);
    expect(() => salesDemoAccessConfig({ ...hosted, PUBLIC_URL: "https://app2.thatcampus.com" }, "thatcampus-sales-demo")).toThrow(/dedicated/);
    expect(() => salesDemoAccessConfig({ ...hosted, EVENT_DATABASE_URL: "postgresql://127.0.0.1/thatcampus_dt" }, "thatcampus-sales-demo")).toThrow(/dedicated/);
    expect(() => salesDemoAccessConfig({ ...runtime, DATABASE_URL: "postgresql://127.0.0.1/thatcampus_dt" }, undefined)).toThrow(/isolated local/);
    expect(() => salesDemoAccessConfig({ ...runtime, DATABASE_URL: "postgresql://remote.example/sales_demo_auth_test" }, undefined)).toThrow(/isolated local/);
    expect(() => salesDemoAccessConfig({ ...runtime, EVENT_DATABASE_URL: "postgresql://127.0.0.1/thatcampus_dt" }, undefined)).toThrow(/isolated local/);
    expect(() => salesDemoAccessConfig(runtime, "thatcampus-dt")).toThrow(/isolated local/);
    expect(() => salesDemoAccessConfig({ ...runtime, SALES_DEMO_PIN: undefined }, undefined)).toThrow(/four-digit/);
    expect(() => salesDemoAccessConfig({ ...runtime, PUBLIC_DEMO_ENABLED: true }, undefined)).toThrow(/ordinary writable/);
    expect(() => salesDemoAccessConfig({ ...runtime, SALES_DEMO_CATALOG: JSON.stringify([...catalogue, ...catalogue]) }, undefined)).toThrow(/duplicate/);
  });

  it("includes the three explicit choices, retaining empty unavailable slots without leaking user UUIDs", () => {
    const selections = configuredSalesDemoSelections(catalogue);
    const choices = publicSalesDemoCatalogue(selections);
    expect(choices).toEqual([
      { id: "coaching", label: "Coaching centre", available: true, accounts: [{ id: "owner", label: "Owner", role: "admin" }, { id: "learner", label: "Learner", role: "student" }] },
      { id: "school", label: "School", available: false, accounts: [] },
      { id: "engineering", label: "Engineering institute", available: false, accounts: [] },
    ]);
    for (const selection of selections) expect(JSON.stringify(choices)).not.toContain(selection.user_id);
    expect(JSON.stringify(choices)).not.toContain(catalogue[0]!.institution_id);
  });

  it("uses the validated managed ingress tail and direct local socket, never the caller-controlled forwarded prefix", () => {
    const request = (forwarded: string, ip: string) => ({ headers: { "x-forwarded-for": forwarded }, ip,
      raw: { socket: { remoteAddress: "::ffff:192.0.2.81" } } }) as unknown as FastifyRequest;
    expect(salesDemoClientAddress(request("198.51.100.2, 203.0.113.15", "198.51.100.2"), true)).toBe("203.0.113.15");
    expect(salesDemoClientAddress(request("198.51.100.4, spoof, 203.0.113.15", "198.51.100.4"), true)).toBe("203.0.113.15");
    expect(salesDemoClientAddress(request("198.51.100.4, unknown", "198.51.100.4"), true)).toBe("192.0.2.81");
    expect(salesDemoClientAddress(request("198.51.100.4, fe80::1%eth0", "198.51.100.4"), true)).toBe("192.0.2.81");
    expect(salesDemoClientAddress(request("198.51.100.4, ::ffff:c000:251", "198.51.100.4"), true)).toBe("192.0.2.81");
    expect(salesDemoClientAddress(request("198.51.100.4", "198.51.100.4"), false)).toBe("192.0.2.81");
    expect(salesDemoClientAddress(request("198.51.100.4, 2001:0DB8:0:0:0:0:0:01", "198.51.100.4"), true)).toBe("2001:db8::1");
  });

  it("rejects malformed/wrong PINs and tampered, expired, swapped-transport or changed-scope grants", () => {
    const settings = salesDemoAccessConfig(runtime, undefined)!;
    const available = configuredSalesDemoSelections(catalogue);
    const at = new Date("2026-01-01T08:00:00Z");
    const issued = issueSalesDemoGrant(settings, secret, available, "cookie", "192.0.2.17", at);
    const read = (grant: string, transport: "cookie" | "native" = "cookie", ip = "192.0.2.17", now = at) =>
      readSalesDemoGrantScope(grant, settings, secret, transport, ip, now);
    expect(validSalesDemoPin(pin, pin)).toBe(true);
    expect(validSalesDemoPin("1111", pin)).toBe(false);
    expect(validSalesDemoPin("24", pin)).toBe(false);
    expect(issued.expires_at).toBe("2026-01-01T08:05:00.000Z");
    expect(read(issued.grant, "native")).toBeNull();
    expect(read(issued.grant, "cookie", "192.0.2.22")).toBeNull();
    expect(read(issued.grant, "cookie", "192.0.2.17", new Date(issued.expires_at))).toBeNull();
    expect(read(issued.grant.slice(0, -1) + (issued.grant.endsWith("a") ? "b" : "a"))).toBeNull();
    const scope = read(issued.grant)!;
    expect(scope).toBeTruthy();
    expect(salesDemoGrantScopeCurrent(scope, settings, secret, available)).toBe(true);
    expect(salesDemoGrantScopeCurrent(scope, settings, secret, available.slice(0, 1))).toBe(false);
    expect(readSalesDemoGrantScope(issued.grant, { ...settings, pin: "1111" }, secret, "cookie", "192.0.2.17", at)).toBeNull();
    const payload = Buffer.from(issued.grant.split(".")[1]!, "base64url").toString("utf8");
    for (const selection of available) {
      expect(payload).not.toContain(selection.user_id);
      expect(payload).not.toContain(selection.institution_id);
    }
  });
});
