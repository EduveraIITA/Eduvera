import { z } from "zod";

export const salesDemoOrigin = "https://thatcampus-sales-demo-367469594690.asia-south1.run.app";
export const salesDemoSlots = [
  { id: "coaching", label: "Coaching centre", institution_kind: "coaching" },
  { id: "school", label: "School", institution_kind: "school" },
  { id: "engineering", label: "Engineering institute", institution_kind: "college" },
] as const;
export const salesDemoId = z.enum(["coaching", "school", "engineering"]);
export const salesDemoAccountId = z.string().regex(/^[a-z][a-z0-9_-]{0,39}$/u);

const accountSchema = z.object({
  id: salesDemoAccountId,
  user_id: z.uuid(),
  label: z.string().trim().min(1).max(80),
  role: z.enum(["admin", "staff", "student", "guardian", "member"]),
}).strict();
const catalogueSchema = z.array(z.object({
  id: salesDemoId,
  institution_id: z.uuid(),
  accounts: z.array(accountSchema).min(1).max(30),
}).strict()).max(3);

export type SalesDemoCatalogue = z.infer<typeof catalogueSchema>;
export type SalesDemoId = z.infer<typeof salesDemoId>;
export type SalesDemoAccount = z.infer<typeof accountSchema>;

export interface SalesDemoAccessConfig {
  readonly pin: string;
  readonly catalogue: SalesDemoCatalogue;
}

interface SalesDemoRuntime {
  SALES_DEMO_ACCESS_ENABLED: boolean;
  SALES_DEMO_PIN?: string | undefined;
  SALES_DEMO_CATALOG?: string | undefined;
  DATABASE_URL: string;
  EVENT_DATABASE_URL?: string | undefined;
  PUBLIC_URL?: string | undefined;
  NODE_ENV: string;
  DEPLOYMENT_ENVIRONMENT: string;
  DEMO_MODE: boolean;
  PUBLIC_DEMO_ENABLED: boolean;
}

/** An enabled managed deployment must be the separately approved fictional
 * sales service and its exact dedicated database, even if an opt-in flag or
 * catalogue was accidentally copied to another application's environment. */
export function salesDemoAccessConfig(runtime: SalesDemoRuntime, cloudService: string | undefined): SalesDemoAccessConfig | null {
  if (!runtime.SALES_DEMO_ACCESS_ENABLED) return null;
  if (runtime.DEMO_MODE || runtime.PUBLIC_DEMO_ENABLED) throw new Error("Sales demo access requires ordinary writable account sessions.");
  const target = (value: string) => {
    try { return new URL(value); } catch { throw new Error("Sales demo access requires a valid isolated database binding."); }
  };
  const database = target(runtime.DATABASE_URL);
  const eventDatabase = runtime.EVENT_DATABASE_URL ? target(runtime.EVENT_DATABASE_URL) : undefined;
  const name = decodeURIComponent(database.pathname).replace(/^\//u, "");
  const socket = "/cloudsql/eduera-511111:asia-south1:thatcampus-sales-demo-db";
  const dedicated = (url: URL) => decodeURIComponent(url.pathname) === "/thatcampus_sales_demo_ready" && url.searchParams.get("host") === socket;
  const noLocalOverrides = (url: URL) => !["host", "hostaddr", "service", "port", "dbname", "database"].some(key => url.searchParams.has(key));
  const localTest = !cloudService && ["development", "test"].includes(runtime.DEPLOYMENT_ENVIRONMENT) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(database.hostname) &&
    /(?:^|[_-])(?:test|ci)(?:[_-]|$)/iu.test(name) &&
    !/(?:^|[_-])(?:prod|production|live|stage|staging|shared|supabase)(?:[_-]|$)/iu.test(name) &&
    noLocalOverrides(database) &&
    (!eventDatabase || eventDatabase.hostname === database.hostname && (eventDatabase.port || "5432") === (database.port || "5432") &&
      eventDatabase.pathname === database.pathname && noLocalOverrides(eventDatabase));
  const hosted = runtime.NODE_ENV === "production" && runtime.DEPLOYMENT_ENVIRONMENT === "production" &&
    cloudService === "thatcampus-sales-demo" && runtime.PUBLIC_URL === salesDemoOrigin &&
    dedicated(database) && Boolean(eventDatabase && dedicated(eventDatabase));
  if (!hosted && !localTest) throw new Error("Sales demo access is restricted to the dedicated sales service or isolated local test data.");
  if (!runtime.SALES_DEMO_PIN || !/^\d{4}$/u.test(runtime.SALES_DEMO_PIN)) throw new Error("Sales demo access requires a four-digit server PIN.");
  let decoded: unknown;
  try { decoded = JSON.parse(runtime.SALES_DEMO_CATALOG ?? "[]"); }
  catch { throw new Error("Sales demo catalogue must be valid JSON."); }
  const parsed = catalogueSchema.safeParse(decoded);
  if (!parsed.success) throw new Error("Sales demo catalogue must contain exact institution and account identities.");
  const catalogue = parsed.data;
  const unique = (values: string[]) => new Set(values.map(value => value.toLowerCase())).size === values.length;
  if (!unique(catalogue.map(slot => slot.id)) || !unique(catalogue.map(slot => slot.institution_id)) ||
      !unique(catalogue.flatMap(slot => slot.accounts.map(account => account.user_id))) ||
      catalogue.some(slot => !unique(slot.accounts.map(account => account.id)))) {
    throw new Error("Sales demo catalogue contains duplicate identities.");
  }
  return { pin: runtime.SALES_DEMO_PIN, catalogue };
}
