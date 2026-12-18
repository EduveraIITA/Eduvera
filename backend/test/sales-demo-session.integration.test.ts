import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as appConfig from "../src/config.js";
import { AuthService } from "../src/auth/auth.service.js";
import { availableSalesDemoSelections, issueSalesDemoGrant, salesDemoPinFailureBucket } from "../src/auth/sales-demo-auth.js";
import type { SalesDemoAccessConfig } from "../src/auth/sales-demo.config.js";
import { AuditService } from "../src/common/audit.service.js";
import { DatabaseService } from "../src/database/database.service.js";
import { createResourceLoanFixture } from "./resource-loans.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
if (enabled) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.runIf(enabled)("Sales PIN issues ordinary writable sessions only for current catalogue accounts", () => {
  let db: DatabaseService, auth: AuthService, fixture: Awaited<ReturnType<typeof createResourceLoanFixture>>;
  let access: SalesDemoAccessConfig | null, seedAccess: SalesDemoAccessConfig;
  let otherInstitution: string;
  const requestId = randomUUID();
  const syntheticIp = () => `2001:db8:${randomUUID().slice(0,4)}:${randomUUID().slice(0,4)}::1`;
  const request = { ip: syntheticIp(), headers: { "user-agent": "Isolated synthetic sales login" }, requestId } as unknown as FastifyRequest;
  const unlock = (transport: "cookie" | "native" = "cookie") => auth.unlockSalesDemo({ pin: seedAccess.pin }, request, transport);
  const choose = (grant: string, account_id: string, transport: "cookie" | "native" = "cookie", demo_id = "coaching") =>
    auth.loginSalesDemo({ grant,account_id,demo_id }, request, transport);
  beforeAll(async () => {
    process.env.INVITATION_EMAIL_ENABLED = "false";
    db = new DatabaseService();
    fixture = await createResourceLoanFixture(db);
    await db.updateTable("schools").set({ institution_kind: "coaching" }).where("id", "=", fixture.schoolId).execute();
    await db.updateTable("users").set({ email_verified_at: new Date() }).where("id", "in", [fixture.user.id, fixture.borrower.id]).execute();
    otherInstitution = (await db.insertInto("schools").values({ name: "Fictional unrelated campus", code: `PIN-${randomUUID().slice(0,12)}`, institution_kind: "school" }).returning("id").executeTakeFirstOrThrow()).id;
    seedAccess = { pin: "2468", catalogue: [{ id: "coaching", institution_id: fixture.schoolId, accounts: [
      { id: "owner", label: "Owner", user_id: fixture.user.id, role: "admin" },
      { id: "member", label: "Member", user_id: fixture.borrower.id, role: "member" },
    ] }] };
    access = seedAccess;
    const base = appConfig.config();
    vi.spyOn(appConfig,"config").mockImplementation(() => ({ ...base, SALES_DEMO_ACCESS_ENABLED: Boolean(access), salesDemoAccess: access }));
    auth = new AuthService(db, new AuditService(db), {} as never, {} as never);
  },60_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    if (db) {
      if (fixture) await db.deleteFrom("auth_sessions").where("user_id","in",[fixture.user.id,fixture.borrower.id]).execute();
      await db.destroy();
    }
  });

  it("rejects disabled, wrong PIN, unavailable slots and cross-account grant selection without creating a session", async () => {
    access = null;
    try { await expect(unlock()).rejects.toMatchObject({ status:404 }); }
    finally { access=seedAccess; }
    await expect(auth.unlockSalesDemo({pin:"1111"},request,"cookie")).rejects.toMatchObject({status:401});
    const unlocked=await unlock();
    expect(unlocked.demos).toMatchObject([{id:"coaching",available:true,accounts:[{id:"owner"},{id:"member"}]},
      {id:"school",available:false,accounts:[]},{id:"engineering",available:false,accounts:[]}]);
    await expect(choose(unlocked.grant,"not-configured")).rejects.toMatchObject({status:401});
    await expect(choose(unlocked.grant,"owner","cookie","school")).rejects.toMatchObject({status:401});
    await expect(choose(unlocked.grant,fixture.borrower.id)).rejects.toMatchObject({status:401});
    await expect(choose(unlocked.grant,"member","native")).rejects.toMatchObject({status:401});
    const available=await availableSalesDemoSelections(db,seedAccess.catalogue,new Date());
    const expired=issueSalesDemoGrant(seedAccess,appConfig.config().COOKIE_SECRET,available,"cookie",request.ip,new Date(Date.now()-301_000));
    await expect(choose(expired.grant,"owner")).rejects.toMatchObject({status:401});
    const sessions=await db.selectFrom("auth_sessions").select("token_hash").where("user_id","in",[fixture.user.id,fixture.borrower.id]).execute();
    expect(sessions).toHaveLength(0);
  });

  it("issues the exact selected normal account for web and native and retains ordinary campus/session controls", async () => {
    const unlocked=await unlock();
    const web=await choose(unlocked.grant,"owner");
    expect(web.sales_demo_selection).toEqual({demo_id:"coaching",account_id:"owner"});
    expect(web.user).toMatchObject({id:fixture.user.id,active_school_id:fixture.schoolId});
    expect(web.session.rawToken).not.toMatch(/^tc_native_/u);
    expect(await auth.resolveSession(web.session.rawToken)).toMatchObject({user:{id:fixture.user.id,active_school_id:fixture.schoolId},publicDemo:false});
    // One PIN unlock can select another explicitly allowed profile without
    // knowing anyone's password; the server still chooses the exact actor.
    const member=await choose(unlocked.grant,"member");
    expect(member.user).toMatchObject({id:fixture.borrower.id,active_school_id:fixture.schoolId});
    const nativeUnlock=await unlock("native");
    const native=await choose(nativeUnlock.grant,"member","native");
    expect(native.sales_demo_selection).toEqual({demo_id:"coaching",account_id:"member"});
    expect(native.session.rawToken).toMatch(/^tc_native_[A-Za-z0-9_-]{43}$/u);
    expect(await auth.resolveSession(native.session.rawToken)).toMatchObject({user:{id:fixture.borrower.id,active_school_id:fixture.schoolId},publicDemo:false});
    await expect(auth.selectSchool(native.user,AuthService.tokenHash(native.session.rawToken),{school_id:otherInstitution})).rejects.toMatchObject({status:403});
    const audit=await db.selectFrom("audit_events").select(["action","metadata","actor_id","school_id"]).where("request_id","=",requestId).execute();
    expect(audit).toContainEqual(expect.objectContaining({action:"auth.login.succeeded",actor_id:fixture.borrower.id,school_id:fixture.schoolId,
      metadata:{auth_method:"sales_demo",demo_id:"coaching",account_id:"member",transport:"native"}}));
    expect(JSON.stringify(audit)).not.toContain(native.session.rawToken);
    expect(JSON.stringify(audit)).not.toContain(nativeUnlock.grant);
    for(const session of [web.session,member.session,native.session]) await auth.logout(AuthService.tokenHash(session.rawToken));
  });

  it("rechecks revoked/expanded membership, MFA factor and company operator status before issuance", async () => {
    const member=fixture.borrower.id,school=fixture.schoolId;
    const first=await unlock();
    await db.insertInto("school_memberships").values({school_id:otherInstitution,user_id:member,role:"member"}).execute();
    try { await expect(choose(first.grant,"member")).rejects.toMatchObject({status:401}); }
    finally { await db.deleteFrom("school_memberships").where("school_id","=",otherInstitution).where("user_id","=",member).execute(); }
    const second=await unlock();
    await db.insertInto("school_memberships").values({school_id:school,user_id:member,role:"admin"}).execute();
    try { await expect(choose(second.grant,"member")).rejects.toMatchObject({status:401}); }
    finally { await db.deleteFrom("school_memberships").where("school_id","=",school).where("user_id","=",member).where("role","=","admin").execute(); }
    const third=await unlock();
    await sql`INSERT INTO auth_mfa_factors(user_id,encrypted_secret,secret_iv,secret_tag,status,confirmed_at)
      VALUES(${member}::uuid,${Buffer.from("isolated")},${Buffer.alloc(12)},${Buffer.alloc(16)},'active',now())`.execute(db);
    try {
      await expect(choose(third.grant,"member")).rejects.toMatchObject({status:401});
      expect((await unlock()).demos[0]!.accounts.map(x=>x.id)).toEqual(["owner"]);
    } finally { await sql`DELETE FROM auth_mfa_factors WHERE user_id=${member}::uuid`.execute(db); }
    const fourth=await unlock();
    await sql`INSERT INTO company_operators(user_id) VALUES(${member}::uuid)`.execute(db);
    try { await expect(choose(fourth.grant,"member")).rejects.toMatchObject({status:401}); }
    finally { await sql`DELETE FROM company_operators WHERE user_id=${member}::uuid`.execute(db); }
    const fifth=await unlock();
    await db.updateTable("school_memberships").set({is_active:false}).where("school_id","=",school).where("user_id","=",member).execute();
    try { await expect(choose(fifth.grant,"member")).rejects.toMatchObject({status:401}); }
    finally { await db.updateTable("school_memberships").set({is_active:true}).where("school_id","=",school).where("user_id","=",member).execute(); }
    expect(await db.selectFrom("auth_sessions").select("token_hash").where("user_id","=",member).execute()).toHaveLength(0);
  });

  it("locks the shared web/native PIN after three failures and allows reset only before the cap or after expiry", async () => {
    const ip = { ...request, ip: syntheticIp() } as FastifyRequest;
    const tryPin = (pin: string, transport: "cookie" | "native") => auth.unlockSalesDemo({ pin }, ip, transport);
    const bucket = () => db.selectFrom("api_rate_limit_buckets").selectAll().where("bucket_key", "=", salesDemoPinFailureBucket(ip.ip)).executeTakeFirst();
    await expect(tryPin("1111","cookie")).rejects.toMatchObject({ status:401, response:{fields:{attempts_remaining:2}} });
    await expect(tryPin("1111","native")).rejects.toMatchObject({ status:401, response:{fields:{attempts_remaining:1}} });
    await expect(tryPin("1111","cookie")).rejects.toMatchObject({ status:429, response:{code:"sales_pin_locked",fields:{retry_after_seconds:900}} });
    const locked = await bucket();
    expect(locked).toMatchObject({ hits:3 });
    await expect(tryPin(seedAccess.pin,"native")).rejects.toMatchObject({ status:429, response:{code:"sales_pin_locked"} });
    await expect(tryPin("1111","cookie")).rejects.toMatchObject({ status:429 });
    expect(await bucket()).toEqual(locked);
    await db.updateTable("api_rate_limit_buckets").set({expires_at:new Date(Date.now()-1000)}).where("bucket_key","=",salesDemoPinFailureBucket(ip.ip)).execute();
    expect((await tryPin(seedAccess.pin,"native")).demos[0]?.available).toBe(true);
    expect(await bucket()).toBeUndefined();
    await expect(tryPin("1111","native")).rejects.toMatchObject({status:401,response:{fields:{attempts_remaining:2}}});
    await expect(tryPin("1111","cookie")).rejects.toMatchObject({status:401,response:{fields:{attempts_remaining:1}}});
    expect((await tryPin(seedAccess.pin,"cookie")).demos[0]?.available).toBe(true);
    await expect(tryPin("1111","native")).rejects.toMatchObject({status:401,response:{fields:{attempts_remaining:2}}});
    expect(await bucket()).toMatchObject({hits:1});
  });

  it("serializes concurrent incorrect PINs across separate transports, including a missing bucket", async () => {
    const ip = {...request, ip:syntheticIp()} as FastifyRequest;
    const attempts=await Promise.allSettled(Array.from({length:5},(_,index)=>auth.unlockSalesDemo({pin:"1111"},ip,index%2?"cookie":"native")));
    expect(attempts.every(result=>result.status==="rejected")).toBe(true);
    const statuses=attempts.flatMap(result=>result.status==="rejected"?[result.reason.status]:[]).sort((a,b)=>a-b);
    expect(statuses).toEqual([401,401,429,429,429]);
    const key=salesDemoPinFailureBucket(ip.ip);
    const bucket=await db.selectFrom("api_rate_limit_buckets").selectAll().where("bucket_key","=",key).executeTakeFirstOrThrow();
    expect(bucket.hits).toBe(3);
    await expect(auth.unlockSalesDemo({pin:seedAccess.pin},ip,"native")).rejects.toMatchObject({status:429,response:{code:"sales_pin_locked"}});
    expect(await db.selectFrom("api_rate_limit_buckets").selectAll().where("bucket_key","=",key).executeTakeFirst()).toEqual(bucket);
  });
});
