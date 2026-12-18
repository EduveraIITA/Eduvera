import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import { z } from "zod";
import type { Database } from "../database/types.js";
import { salesDemoAccountId, salesDemoId, salesDemoSlots, type SalesDemoAccessConfig, type SalesDemoCatalogue } from "./sales-demo.config.js";

export type SalesDemoTransport = "cookie" | "native";
const grantLifetimeMs = 5 * 60_000;
const pinFailureLimit = 3;
const pinLockoutSeconds = 15 * 60;

export const salesDemoUnlockInput = z.object({ pin: z.string().regex(/^\d{4}$/u) }).strict();
export const salesDemoLoginInput = z.object({
  grant: z.string().min(1).max(1024),
  demo_id: salesDemoId,
  account_id: salesDemoAccountId,
}).strict();

export function validSalesDemoPin(pin: string, expected: string): boolean {
  return /^\d{4}$/u.test(pin) && /^\d{4}$/u.test(expected) && timingSafeEqual(Buffer.from(pin), Buffer.from(expected));
}

export function salesDemoPinFailureBucket(ip: string): string {
  return createHash("sha256").update("sales-demo:unlock:failures:v1\0").update(ip).digest("hex");
}

type PinAdmission = { accepted: true } | { accepted: false; remaining: number; retryAfterSeconds: number | null };

/** Serialize validation before comparing the PIN. An advisory transaction lock
 * also covers the absent-counter case, so simultaneous wrong/correct requests
 * across Cloud Run processes or web/native transports cannot exceed the cap.
 * The durable counter commits before AuthService sends an error response. */
export async function admitSalesDemoPin(db: Kysely<Database>, body: unknown, expected: string, ip: string): Promise<PinAdmission> {
  const key = salesDemoPinFailureBucket(ip);
  return db.transaction().execute(async tx => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`.execute(tx);
    const bucket = await tx.selectFrom("api_rate_limit_buckets").select(["hits", "expires_at"])
      .where("bucket_key", "=", key).forUpdate().executeTakeFirst();
    // Compare against statement wall time after acquiring the lock; transaction
    // start time could precede another caller's final PIN failure.
    const now = (await sql<{ at: Date }>`SELECT clock_timestamp() AS at`.execute(tx)).rows[0]!.at;
    const expiry = bucket ? new Date(bucket.expires_at).getTime() : 0;
    const failures = bucket && expiry > now.getTime() ? bucket.hits : 0;
    if (failures >= pinFailureLimit) {
      return { accepted: false, remaining: 0, retryAfterSeconds: Math.max(1, Math.ceil((expiry - now.getTime()) / 1000)) };
    }
    const input = salesDemoUnlockInput.safeParse(body);
    if (input.success && validSalesDemoPin(input.data.pin, expected)) {
      if (bucket) await tx.deleteFrom("api_rate_limit_buckets").where("bucket_key", "=", key).execute();
      return { accepted: true };
    }
    const hits = failures + 1;
    const expires_at = new Date(now.getTime() + pinLockoutSeconds * 1000);
    await tx.insertInto("api_rate_limit_buckets").values({ bucket_key: key, hits, expires_at })
      .onConflict(conflict => conflict.column("bucket_key").doUpdateSet({ hits, expires_at })).execute();
    return { accepted: false, remaining: pinFailureLimit - hits, retryAfterSeconds: hits === pinFailureLimit ? pinLockoutSeconds : null };
  });
}

type Selection = {
  demo_id: string;
  institution_id: string;
  account_id: string;
  user_id: string;
  label: string;
  role: string;
  institution_kind: string;
};

export function configuredSalesDemoSelections(catalogue: SalesDemoCatalogue): Selection[] {
  return catalogue.flatMap(slot => slot.accounts.map(account => ({
    demo_id: slot.id, institution_id: slot.institution_id, account_id: account.id,
    user_id: account.user_id, label: account.label, role: account.role,
    institution_kind: salesDemoSlots.find(candidate => candidate.id === slot.id)!.institution_kind,
  })));
}

/** Resolve only the exact configured synthetic account and its sole current
 * campus membership. Labels are configured display data, never account lookup
 * credentials. A missing identity, changed campus, upgraded role, company
 * operator or active MFA account is excluded, including after unlock. */
export async function availableSalesDemoSelections(db: Kysely<Database>, catalogue: SalesDemoCatalogue, at: Date): Promise<Selection[]> {
  const selections = configuredSalesDemoSelections(catalogue);
  if (!selections.length) return [];
  const rows = (await sql<{ demo_id: string; account_id: string }>`
    WITH configured AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(selections)}::jsonb) AS selection(
        demo_id text, institution_id uuid, account_id text, user_id uuid, role text, institution_kind text
      )
    )
    SELECT configured.demo_id,configured.account_id
    FROM configured JOIN users account ON account.id=configured.user_id
      JOIN schools school ON school.id=configured.institution_id
      LEFT JOIN institution_regulatory_profiles profile ON profile.school_id=school.id
      JOIN school_memberships member ON member.school_id=school.id AND member.user_id=account.id
    WHERE account.is_active AND account.email_verified_at IS NOT NULL AND member.is_active
      AND member.access_scope='campus' AND member.role::text=configured.role
      AND COALESCE(NULLIF(school.institution_kind::text,'unspecified'),profile.institution_kind::text)=configured.institution_kind
      AND NOT EXISTS (SELECT FROM school_memberships current_membership
        WHERE current_membership.user_id=account.id AND current_membership.is_active AND (
          current_membership.school_id<>school.id OR current_membership.access_scope<>'campus' OR
          (current_membership.role::text<>configured.role AND NOT (configured.role='admin' AND current_membership.role='staff'))))
      AND NOT EXISTS (SELECT FROM company_operators operator WHERE operator.user_id=account.id AND operator.is_active)
      AND NOT EXISTS (SELECT FROM auth_mfa_factors factor WHERE factor.user_id=account.id AND factor.status='active')
      AND campus_model_account_person_is_active(school.id,account.id,NULL,${at}::timestamptz)
  `.execute(db)).rows;
  const present = new Set(rows.map(row => `${row.demo_id}/${row.account_id}`));
  return selections.filter(selection => present.has(`${selection.demo_id}/${selection.account_id}`));
}

export function publicSalesDemoCatalogue(selections: readonly Selection[]) {
  return salesDemoSlots.map(slot => {
    const accounts = selections.filter(selection => selection.demo_id === slot.id)
      .map(selection => ({ id: selection.account_id, label: selection.label, role: selection.role }));
    return { id: slot.id, label: slot.label, available: accounts.length > 0, accounts };
  });
}

function signingKey(settings: SalesDemoAccessConfig, secret: string) {
  // The high-entropy session secret protects the signature; incorporating the
  // server PIN invalidates old grants immediately when the PIN is rotated.
  return createHmac("sha256", secret).update("thatcampus:sales-demo:grant:v1\0").update(settings.pin).digest();
}

function digest(key: Buffer, purpose: string, value: string) {
  return createHmac("sha256", key).update(purpose).update("\0").update(value).digest("base64url");
}

function scopeDigest(key: Buffer, settings: SalesDemoAccessConfig, available: readonly Selection[]) {
  // In addition to currently eligible accounts, an exact catalogue edit
  // invalidates a grant even when it only changed a previously unavailable slot.
  return digest(key, "scope", JSON.stringify([settings.catalogue, available]));
}

const claimsSchema = z.object({
  expires_at: z.number().int().positive(),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{32}$/u),
  scope: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  client: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  transport: z.enum(["cookie", "native"]),
}).strict();

export function issueSalesDemoGrant(settings: SalesDemoAccessConfig, secret: string, available: readonly Selection[],
  transport: SalesDemoTransport, clientIp: string, at: Date) {
  const key = signingKey(settings, secret);
  const claims = {
    expires_at: at.getTime() + grantLifetimeMs,
    nonce: randomBytes(24).toString("base64url"),
    scope: scopeDigest(key, settings, available),
    client: digest(key, "client", clientIp),
    transport,
  };
  const encoded = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return { grant: `sd1.${encoded}.${digest(key, "signature", encoded)}`, expires_at: new Date(claims.expires_at).toISOString() };
}

/** A grant is usable only for the issuing transport, IP, exact catalogue and
 * still-current authorized accounts. No private claims or credentials are
 * exposed in the token, and edits to its scope or expiry invalidate it. */
export function readSalesDemoGrantScope(grant: string, settings: SalesDemoAccessConfig, secret: string,
  transport: SalesDemoTransport, clientIp: string, at: Date): string | null {
  const parts = grant.split(".");
  if (parts.length !== 3 || parts[0] !== "sd1") return null;
  const encoded = parts[1]!, signature = parts[2]!;
  if (!/^[A-Za-z0-9_-]{1,768}$/u.test(encoded) || !/^[A-Za-z0-9_-]{43}$/u.test(signature)) return null;
  const key = signingKey(settings, secret);
  const expected = digest(key, "signature", encoded);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  let decoded: unknown;
  try { decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")); } catch { return null; }
  const result = claimsSchema.safeParse(decoded);
  if (!result.success) return null;
  const claims = result.data;
  const valid = claims.expires_at > at.getTime() && claims.expires_at <= at.getTime() + grantLifetimeMs &&
    claims.transport === transport && claims.client === digest(key, "client", clientIp);
  return valid ? claims.scope : null;
}

export function salesDemoGrantScopeCurrent(scope: string, settings: SalesDemoAccessConfig, secret: string, available: readonly Selection[]) {
  return scope === scopeDigest(signingKey(settings, secret), settings, available);
}
