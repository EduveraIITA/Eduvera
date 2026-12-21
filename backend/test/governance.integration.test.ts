import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { Kysely, PostgresDialect, sql } from "kysely";
import { workspaceCommunityProjection, type WorkspaceCommunityProjection } from "../src/campus-model-core/workspace-community-projection.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { linkFixtureStaffIdentity } from "./fixture-human-identity.test-support.js";
import { IsolatedAppHttp } from "./isolated-app-http.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { hashPassword } from "../src/auth/password.js";

const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
const suite = isolated ? describe : describe.skip;

suite("institution governance and policy lifecycle against disposable PostgreSQL", () => {
  const source = isolated ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/governance_unused_test";
  const pool = new Pool({ connectionString: source, max: 2 });
  const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) }) as DatabaseService;
  const app = new IsolatedAppHttp();
  const suffix = randomUUID();
  const futureEffectiveOn = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const password = "Str0ng!GovernanceRiver2026";
  const adminEmail = `governance.admin.${suffix}@example.test`;
  const staffEmail = `governance.staff.${suffix}@example.test`;
  const adminCookies = new Map<string, string>();
  const staffCookies = new Map<string, string>();
  let schoolId: string;
  let versionId: string;
  let adminId: string;
  let staffId: string;

  async function request(cookies: Map<string, string>, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    const headers: Record<string, string> = { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (cookies.get("csrftoken")) headers["X-CSRFToken"] = cookies.get("csrftoken")!;
    const response = await fetch(`${app.base}/api/v1/${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0]!; const at = pair.indexOf("="); cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: response.status, data: await response.json() as any };
  }
  const path = (suffixPath: string) => `schools/${schoolId}/governance/${suffixPath}/`;

  beforeAll(async () => {
    const admin = await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'Meera','Kapoor','admin') RETURNING id", [`gov-admin.${suffix}`, adminEmail, await hashPassword(password)]);
    const staff = await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'Kavita','Mehta','staff') RETURNING id", [`gov-staff.${suffix}`, staffEmail, await hashPassword(password)]);
    const school = await pool.query("INSERT INTO schools(name,code) VALUES('Governance Test Institution',$1) RETURNING id", [`gov-${suffix.slice(0, 12)}`]);
    adminId = admin.rows[0].id; staffId = staff.rows[0].id; schoolId = school.rows[0].id;
    await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$3,'admin'),($2,$3,'staff')", [admin.rows[0].id, staff.rows[0].id, schoolId]);
    await linkFixtureStaffIdentity(db, { school_id: schoolId, user_id: adminId, owner_user_id: adminId });
    await app.start(source);
    await request(adminCookies, "auth/csrf/");
    expect((await request(adminCookies, "auth/login/", { identifier: adminEmail, password })).status).toBe(200);
    await request(staffCookies, "auth/csrf/");
    expect((await request(staffCookies, "auth/login/", { identifier: staffEmail, password })).status).toBe(200);
  }, 30_000);

  afterAll(async () => { await app.stop(); await db.destroy(); });

  it("seeds a configurable institution profile and policy register", async () => {
    const workspace = await request(adminCookies, path("workspace"));
    expect(workspace.status).toBe(200);
    expect(workspace.data.profile).toMatchObject({ institution_kind: "school", capability_packs: ["india_school_core"], revision: 1 });
    expect(workspace.data.metrics.applicable).toBeGreaterThanOrEqual(13);
    expect(workspace.data.families).toContainEqual(expect.objectContaining({ code: "child_protection", risk_level: "high", applicable: true }));
    expect((await request(staffCookies, path("workspace"))).status).toBe(403);
  });

  it("creates an editable institution-defined policy through Core and retains exact replay", async () => {
    const familyId = randomUUID();
    const body = { family_id: familyId, title: "Laboratory equipment allocation", risk_level: "standard" };
    expect((await request(staffCookies, path("custom-policies"), body)).status).toBe(403);
    const first = await request(adminCookies, path("custom-policies"), body);
    expect(first.status, JSON.stringify(first.data)).toBe(201);
    expect(first.data).toMatchObject({ school_id: schoolId, family_id: familyId, title: body.title });
    expect((await request(adminCookies, path("custom-policies"), body)).data).toEqual(first.data);
    expect((await request(adminCookies, path("custom-policies"), { ...body, title: "Different" })).status).toBe(409);
    const workspace = await request(adminCookies, path("workspace"));
    const family = workspace.data.families.find((item: { id: string }) => item.id === familyId);
    expect(family).toMatchObject({ is_custom: true, applicable: true, source_references: [], work_status: "draft", work_revision: 1 });
    const draft = await request(adminCookies, path(`policies/${family.code}/draft`), {
      title: body.title, summary: "Use and return equipment responsibly", body_markdown: "Return the equipment to its designated storage.",
      audience_roles: ["staff"], requires_acknowledgement: true, effective_on: null, review_due_on: null,
      source_note: "", expected_revision: 1,
    });
    expect(draft.status).toBe(201);
    expect(draft.data).toMatchObject({ family_id: familyId, revision: 2, status: "draft" });
    expect((await pool.query("SELECT count(*)::int AS total FROM campus_model_commands WHERE school_id=$1 AND command_type='governance.policy_family.create'", [schoolId])).rows[0].total).toBe(1);
  });
  it("updates profile with optimistic concurrency and audit evidence", async () => {
    const workspace = await request(adminCookies, path("workspace"));
    const input = { ...workspace.data.profile, state_code: "KA", district: "Bengaluru Urban", regulator_codes: ["CBSE"], reviewed_on: "2030-04-01", review_note: "Reviewed against institution affiliation and management records.", expected_revision: workspace.data.profile.revision };
    delete input.school_id; delete input.revision; delete input.created_at; delete input.updated_at; delete input.updated_by;
    const updated = await request(adminCookies, path("profile"), input, "PATCH");
    expect(updated.status).toBe(200);
    expect(updated.data).toMatchObject({ state_code: "KA", regulator_codes: ["CBSE"], revision: 2 });
    expect((await request(adminCookies, path("profile"), input, "PATCH")).status).toBe(409);
  });

  it("prepares a source-backed authority draft without treating app access as adopted power", async () => {
    const prepared = await request(adminCookies, path("authority/draft"), {
      legal_operator_name: "Governance Test Trust",
      lead_officeholder_name: "Meera Kapoor",
      lead_is_current_user: true,
      authority_basis_title: "Governance Test Trust management scheme",
      authority_reference: "GTT-GOV-2026-01",
    });
    expect(prepared.status).toBe(201);
    expect(prepared.data.sources).toContainEqual(expect.objectContaining({
      code: "institution_foundation", verification_state: "recorded",
    }));
    expect(prepared.data.offices).toContainEqual(expect.objectContaining({
      code: "principal", appointment_status: "proposed",
    }));
    expect(prepared.data.rules).toContainEqual(expect.objectContaining({
      code: "routine_learning_record", status: "suggested", decision_mode: "standing",
    }));
    expect(prepared.data.issues).toContainEqual(expect.objectContaining({ code: "source_review" }));
    expect((await request(staffCookies, path("authority"))).status).toBe(403);
    expect((await request(adminCookies, path("authority/draft"), {
      legal_operator_name: "Duplicate", lead_officeholder_name: "Another Person",
      authority_basis_title: "Duplicate scheme", authority_reference: "DUP-1",
    })).status).toBe(409);
  });

  it("drafts, submits and publishes an immutable policy with an explicit single-admin override", async () => {
    const draft = await request(adminCookies, path("policies/child_protection/draft"), {
      title: "Child protection and mandatory reporting", summary: "How our institution protects children and responds to concerns.",
      body_markdown: "All staff must use the protected reporting channel immediately. The designated safeguarding lead records external reporting evidence and restricts case access.",
      audience_roles: ["admin", "staff"], requires_acknowledgement: true, effective_on: futureEffectiveOn, review_due_on: "2027-03-31", source_note: "Reviewed against POCSO reporting duties and the institution safety plan.",
    });
    expect(draft.status).toBe(201); versionId = draft.data.id;
    expect((await request(staffCookies, path("policies/child_protection/draft"), { title: "No access" })).status).toBe(403);
    const submitted = await request(adminCookies, path(`policy-versions/${versionId}/submit`), { expected_revision: draft.data.revision });
    expect(submitted.data.status).toBe("in_review");
    const published = await request(adminCookies, path(`policy-versions/${versionId}/review`), { decision: "publish", expected_revision: submitted.data.revision, note: "Reviewed scope, reporting channel and audience.", override_reason: "This test institution currently has one active administrator; independent review is not yet available." });
    expect(published.status).toBe(201);
    expect(published.data).toMatchObject({ status: "published", review_separation_met: false });
    await expect(pool.query("UPDATE institution_policy_versions SET summary='Changed after publication' WHERE id=$1", [versionId])).rejects.toThrow(/immutable/i);
  });

  it("shows a scheduled published audience policy from its immediate notification and records idempotent acknowledgement", async () => {
    const library = await request(staffCookies, path("policies"));
    expect(library.status).toBe(200);
    expect(library.data.policies).toContainEqual(expect.objectContaining({ id: versionId, code: "child_protection", effective_on: futureEffectiveOn, acknowledgement_id: null }));
    const first = await request(staffCookies, path(`policy-versions/${versionId}/acknowledgements`), { acknowledgement_text: "I acknowledge that policy version 1 was presented to me." });
    const replay = await request(staffCookies, path(`policy-versions/${versionId}/acknowledgements`), { acknowledgement_text: "I acknowledge that policy version 1 was presented to me." });
    expect(first.status).toBe(201); expect(replay.data.id).toBe(first.data.id);
    const refreshed = await request(staffCookies, path("policies"));
    expect(refreshed.data.policies.find((item: { id: string }) => item.id === versionId).acknowledgement_id).toBe(first.data.id);
  });

  it("emits a content-free rejection invalidation to active administrators", async () => {
    const draft = await request(adminCookies, path("policies/child_protection/draft"), {
      title: "Child protection review update", summary: "A reviewable update to the institution child protection route.",
      body_markdown: "All staff continue to use the protected reporting route. This draft clarifies the internal review sequence before the next policy version is adopted.",
      audience_roles: ["admin", "staff"], requires_acknowledgement: true, effective_on: null, review_due_on: "2027-09-30", source_note: "Prepared for a focused governance review.",
    });
    expect(draft.status).toBe(201);
    const submitted = await request(adminCookies, path(`policy-versions/${draft.data.id}/submit`), { expected_revision: draft.data.revision });
    expect(submitted.data.status).toBe("in_review");
    const rejected = await request(adminCookies, path(`policy-versions/${draft.data.id}/review`), {
      decision: "reject", expected_revision: submitted.data.revision, note: "Clarify the review sequence before publication.", override_reason: "",
    });
    expect(rejected.status).toBe(201);
    expect(rejected.data.status).toBe("draft");
    const event = await pool.query("SELECT event_type,aggregate_type,audience_user_ids,payload,notification_user_ids FROM event_outbox WHERE school_id=$1 AND aggregate_id=$2 AND event_type='governance.policy.rejected'", [schoolId, draft.data.id]);
    expect(event.rows).toHaveLength(1);
    expect(event.rows[0]).toMatchObject({
      event_type: "governance.policy.rejected", aggregate_type: "institution_policy_version",
      audience_user_ids: [adminId], notification_user_ids: [],
      payload: { version_id: draft.data.id, revision: rejected.data.revision, change_kind: "rejected" },
    });
    expect(event.rows[0].audience_user_ids).not.toContain(staffId);
    expect(event.rows[0].payload.refresh).toEqual(expect.arrayContaining(["attention", "requests", "governance", "principal.home"]));
    expect(JSON.stringify(event.rows[0].payload)).not.toMatch(/review sequence|note|body_markdown/i);
    const authorized = async (candidate: string) => (await pool.query<{ value: boolean }>(
      "SELECT event_user_is_authorized($1::uuid,'governance.policy.rejected',jsonb_build_object('version_id',$2::text),$3::uuid) AS value",
      [schoolId, draft.data.id, candidate],
    )).rows[0]!.value;
    await expect(authorized(adminId)).resolves.toBe(true);
    await expect(authorized(staffId)).resolves.toBe(false);
    await pool.query("UPDATE school_memberships SET is_active=false WHERE school_id=$1 AND user_id=$2 AND role='admin'", [schoolId, adminId]);
    try { await expect(authorized(adminId)).resolves.toBe(false); }
    finally { await pool.query("UPDATE school_memberships SET is_active=true WHERE school_id=$1 AND user_id=$2 AND role='admin'", [schoolId, adminId]); }
  });

  it("writes lifecycle and acknowledgement events without exposing policy bodies", async () => {
    const audits = await pool.query("SELECT action FROM institution_governance_audits WHERE school_id=$1 ORDER BY created_at", [schoolId]);
    expect(audits.rows.map((row) => row.action)).toEqual(expect.arrayContaining(["governance.profile.updated", "governance.policy.draft_saved", "governance.policy.submitted", "governance.policy.published", "governance.policy.rejected", "governance.policy.acknowledged"]));
    const outbox = await pool.query("SELECT event_type,payload FROM event_outbox WHERE aggregate_id=$1 ORDER BY created_at", [versionId]);
    expect(outbox.rows.map((row) => row.event_type)).toEqual(expect.arrayContaining(["governance.policy.submitted", "governance.policy.published", "governance.policy.acknowledged"]));
    expect(JSON.stringify(outbox.rows)).not.toContain("protected reporting channel");
  });
  it("refuses a foreign pack, halts pending publication, and keeps the exact acknowledged policy", async () => {
    const before = await request(adminCookies, path("workspace"));
    const pending = before.data.families.find((family: { code: string }) => family.code === "child_protection");
    const submitPath = path(`policy-versions/${pending.work_version_id}/submit`);
    const submitted = await request(adminCookies, submitPath, { expected_revision: pending.work_revision });
    expect(submitted.status).toBe(201);
    const libraryBefore = await request(staffCookies, path("policies"));
    const historical = libraryBefore.data.policies.find((item: { id: string }) => item.id === versionId);
    expect(historical.acknowledgement_id).toBeTruthy();
    const profile = { ...before.data.profile, country_code: "GB", state_code: "ENG", district: "London",
      expected_revision: before.data.profile.revision };
    const wrongPack = await request(adminCookies, path("profile"), { ...profile, capability_packs: ["india_college_core"] }, "PATCH");
    expect(wrongPack.status).toBe(400);
    expect(JSON.stringify(wrongPack.data)).toContain("governance.policy_pack_country_mismatch");
    expect((await request(adminCookies, path("profile"), { ...profile, country_code: "ZZ" }, "PATCH")).status).toBe(400);
    const updated = await request(adminCookies, path("profile"), profile, "PATCH");
    expect(updated.status).toBe(200);
    expect(updated.data).toMatchObject({ country_code: "GB", capability_packs: ["school_core"], revision: profile.expected_revision + 1 });

    const workspace = await request(adminCookies, path("workspace"));
    expect(workspace.data.metrics.applicable).toBe(1);
    expect(workspace.data.families).toContainEqual(expect.objectContaining({ title: "Laboratory equipment allocation", is_custom: true, applicable: true }));
    expect(workspace.data.families).toContainEqual(expect.objectContaining({
      code: "child_protection", applicable: false, current_version_id: versionId, work_version_id: pending.work_version_id,
    }));
    const reviewPath = path(`policy-versions/${pending.work_version_id}/review`);
    const publication = { decision: "publish", expected_revision: submitted.data.revision,
      note: "Attempt publication with a changed jurisdiction.", override_reason: "The only current administrator reviewed the submitted policy." };
    const refused = await request(adminCookies, reviewPath, publication);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(refused.data)).toContain("governance.policy_family_unavailable");
    expect((await request(staffCookies, reviewPath, publication)).status).toBe(403);
    expect((await request(staffCookies, path("policies"))).data.policies).toContainEqual(historical);

    const returned = await request(adminCookies, reviewPath, { ...publication, decision: "reject" });
    expect(returned.data.status).toBe("draft");
    expect((await request(adminCookies, submitPath, { expected_revision: returned.data.revision })).status).toBe(409);
    const unrelatedTemplate = workspace.data.families.find((family: { code: string }) => family.code !== "child_protection");
    const newDraft = await request(adminCookies, path(`policies/${unrelatedTemplate.code}/draft`), {
      title: "Foreign template draft", summary: "A draft should be refused for this profile.",
      body_markdown: "No new governance work should be created from a template for a different regulatory context.",
      audience_roles: ["staff"], requires_acknowledgement: false, effective_on: null, review_due_on: null, source_note: "",
    });
    expect(newDraft.status).toBe(409);
    expect((await request(staffCookies, path("policies"))).data.policies).toContainEqual(historical);
  });

  it("refreshes the register and only the correct policy audience across acknowledgement and replacement",async()=>{
    const familyId=randomUUID();
    const created=await request(adminCookies,path("custom-policies"),{family_id:familyId,title:"Fixture resource care",risk_level:"standard"});
    expect(created.status).toBe(201);
    const family=(await request(adminCookies,path("workspace"))).data.families.find((item:{id:string})=>item.id===familyId);
    const publish=async(audience:string[],revision?:number)=>{
      const draft=await request(adminCookies,path(`policies/${family.code}/draft`),{
        title:"Fixture resource care",summary:"Synthetic policy audience lifecycle",body_markdown:"A fictional policy for checking exact source refresh and acknowledgement scope.",
        audience_roles:audience,requires_acknowledgement:true,effective_on:null,review_due_on:null,source_note:"",...(revision?{expected_revision:revision}:{})});
      expect(draft.status,JSON.stringify(draft.data)).toBe(201);
      const submitted=await request(adminCookies,path(`policy-versions/${draft.data.id}/submit`),{expected_revision:draft.data.revision});
      expect(submitted.status).toBe(201);
      const published=await request(adminCookies,path(`policy-versions/${draft.data.id}/review`),{decision:"publish",expected_revision:submitted.data.revision,note:"Synthetic review accepted.",override_reason:"Review solely for an isolated test institution."});
      expect(published.status,JSON.stringify(published.data)).toBe(201);return published.data;
    };
    const first=await publish(["staff"],family.work_revision);
    const event=async(id:string,name:string)=>(await pool.query("SELECT event_type,aggregate_type,aggregate_id,audience_user_ids,notification_user_ids,payload FROM event_outbox WHERE school_id=$1 AND aggregate_id=$2 AND event_type=$3",[schoolId,id,name])).rows[0]!;
    const authorized=async(row:any,candidate:string)=>(await pool.query("SELECT event_user_is_authorized($1,$2,$3::jsonb,$4) AND event_source_is_valid($1,$2,$5,$6,$3::jsonb) AS value",[schoolId,row.event_type,JSON.stringify(row.payload),candidate,row.aggregate_type,row.aggregate_id])).rows[0]!.value;
    const publication=await event(first.id,"governance.policy.published");
    expect(publication.audience_user_ids).toEqual(expect.arrayContaining([adminId,staffId]));
    expect(publication.notification_user_ids).toEqual([staffId]);
    expect(await authorized(publication,adminId)).toBe(true);expect(await authorized(publication,staffId)).toBe(true);
    const acknowledged=await request(staffCookies,path(`policy-versions/${first.id}/acknowledgements`),{acknowledgement_text:"I acknowledge this synthetic policy."});
    expect(acknowledged.status).toBe(201);
    const acknowledgement=await event(first.id,"governance.policy.acknowledged");
    expect(acknowledgement.audience_user_ids).toEqual(expect.arrayContaining([adminId,staffId]));
    expect(acknowledgement.notification_user_ids).toEqual([]);
    expect(await authorized(acknowledgement,adminId)).toBe(true);expect(await authorized(acknowledgement,staffId)).toBe(true);
    const date = new Date().toISOString().slice(0,10);
    const completedPolicies = async (userId:string) => (await sql<{projection:WorkspaceCommunityProjection}>`
      SELECT ${workspaceCommunityProjection(db,schoolId,userId,{localDate:date,through:date,timeZone:"UTC",includeAgenda:false})} AS projection
    `.execute(db)).rows[0]!.projection.acknowledgements;
    expect(await completedPolicies(staffId)).toContainEqual(expect.objectContaining({id:first.id}));
    expect(await completedPolicies(adminId)).not.toContainEqual(expect.objectContaining({id:first.id}));
    const second=await publish(["admin"]);
    expect(await completedPolicies(staffId)).not.toContainEqual(expect.objectContaining({id:first.id}));
    expect(await completedPolicies(adminId)).not.toContainEqual(expect.objectContaining({id:first.id}));
    const retirement=await event(first.id,"governance.policy.retired"), replacement=await event(second.id,"governance.policy.published");
    expect(retirement.audience_user_ids).toEqual(expect.arrayContaining([staffId,adminId]));
    expect(retirement.notification_user_ids).toEqual([]);
    expect(retirement.payload.version_id).toBe(first.id);expect(JSON.stringify(retirement.payload)).not.toContain(second.id);
    expect(await authorized(retirement,staffId)).toBe(true);expect(await authorized(replacement,staffId)).toBe(false);
    expect(await authorized(publication,staffId)).toBe(false);
    expect((await request(staffCookies,path("policies"))).data.policies.some((item:{id:string})=>[first.id,second.id].includes(item.id))).toBe(false);
    const forged={...retirement,aggregate_id:second.id};expect(await authorized(forged,staffId)).toBe(false);
  });

  it("asks for regulatory review when an unreviewed legacy India default conflicts with completed setup", async () => {
    const legacySchool = (await pool.query<{ id: string }>("INSERT INTO schools(name,code) VALUES('Legacy setup institution',$1) RETURNING id",
      [`legacy-${suffix.slice(0, 12)}`])).rows[0]!.id;
    const check = `schools/${legacySchool}/governance`;
    await pool.query("INSERT INTO school_memberships(school_id,user_id,role) VALUES($1,$2,'admin')", [legacySchool, adminId]);
    await pool.query(`INSERT INTO progressive_onboarding_workspaces(school_id,owner_user_id,first_setup_status,first_setup_config)
      VALUES($1,$2,'complete','{"country_code":"AU"}')`, [legacySchool, adminId]);
    await linkFixtureStaffIdentity(db, { school_id: legacySchool, user_id: adminId, owner_user_id: adminId });
    expect((await request(adminCookies, "auth/active-school/", { school_id: legacySchool })).status).toBe(200);
    const pending = await request(adminCookies, `${check}/workspace/`);
    expect(pending.status).toBe(200);
    expect(pending.data).toMatchObject({ profile: { country_code: "" }, suggested_country_code: "AU", metrics: { applicable: 0 } });
    const authority = await request(adminCookies, `${check}/authority/draft/`, {
      legal_operator_name: "Australian learning trust", lead_officeholder_name: "Meera Kapoor", lead_is_current_user: true,
      authority_basis_title: "Learning trust charter", authority_reference: "AUS-GOV-1",
    });
    expect(authority.status, JSON.stringify(authority.data)).toBe(201);
    expect(authority.data.sources).toContainEqual(expect.objectContaining({ code: "institution_foundation", jurisdiction: "" }));
    const confirmed = await request(adminCookies, `${check}/profile/`, {
      ...pending.data.profile, country_code: "AU", expected_revision: pending.data.profile.revision,
    }, "PATCH");
    expect(confirmed.data).toMatchObject({ country_code: "AU", capability_packs: ["school_core"] });
  });

});
