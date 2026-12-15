import { examAmendmentFixture, placeSameNamedExamRooms } from './exam-amendments.test-support.js';
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import { DatabaseService } from "../src/database/database.service.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { IsolatedAppHttp } from "./isolated-app-http.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

describe.runIf(process.env.TEST_DATABASE_ISOLATED === "true")("Retained campus and resource saves over compiled HTTP", () => {
  const app = new IsolatedAppHttp(), password = "Synthetic-Retained-" + randomUUID();
  let db: DatabaseService;
  let fixture: Awaited<ReturnType<typeof createClassPracticeFixture>>;
  beforeAll(async () => {
    db = new DatabaseService();
    fixture = await createClassPracticeFixture(db, { passwordHash: await hashPassword(password) });
    await app.start(requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL));
  }, 30_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  it("qualifies duplicate examination rooms in authorized choices, exact details and revision review", async () => {
    const exam = await examAmendmentFixture(db);
    const rooms = await placeSameNamedExamRooms(exam);
    await db.updateTable('users').set({password_hash:await hashPassword(password)}).where('id','in',[exam.owner.id,exam.invigilator.id]).execute();
    const admin = app.session(), staff = app.session();
    await admin.login(exam.owner.username,password,exam.schoolId);
    await staff.login(exam.invigilator.username,password,exam.schoolId);
    const root = `/api/v1/schools/${exam.schoolId}/assessments`;
    type Space = {id:string; code:string; location_label:string};
    type Workspace = {references?: {spaces?: Space[]}};
    const expected = ({id, code, location_label}: Space) => ({id, code, location_label});
    const workspace = await admin.json<Workspace>(root+'/workspace/');
    expect(workspace.references?.spaces).toEqual(expect.arrayContaining([
      expect.objectContaining(expected(rooms.first)),expect.objectContaining(expected(rooms.second)),
    ]));
    expect((await staff.json<Workspace>(root+'/workspace/')).references?.spaces).toBeUndefined();
    const details = await admin.json<{exam_operation:{space:Space}}>(root+`/${exam.assessment.id}/`);
    expect(details.exam_operation.space).toMatchObject(expected(rooms.first));
    const sitting = await exam.sitting(), assessment = await exam.source();
    const previewUrl = root+`/${exam.assessment.id}/sitting/schedule-amendments/preview/`;
    const payload = {expected_assessment_revision:assessment.revision,expected_sitting_revision:sitting.revision,
      scheduled_at:new Date(sitting.starts_at).toISOString(),duration_minutes:60,space_id:rooms.second.id,
      invigilator_user_ids:[exam.invigilator.id],reason:'Move to the West Wing hall.'};
    expect((await staff.request(previewUrl,'POST',payload)).status).toBe(403);
    expect(await admin.json(previewUrl,'POST',payload)).toMatchObject({can_publish:true,proposed:{
      space_id:rooms.second.id,space_code:rooms.second.code,space_location_label:rooms.second.location_label,
    }});
    expect(await exam.sitting()).toEqual(sitting);
  });

  it("serializes cancellation with campus creation and never replays a committed non-keyed save", async () => {
    const { owner, teacher, schoolId } = fixture;
    const admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup`;
    const input = (code: string) => ({ name: `Synthetic ${code}`, code, campus_type: "branch", timezone: "UTC" });
    const save = (id: string, code: string) => admin.request(root + "/campuses/", "POST", input(code), true, { "x-thatcampus-retained-action": id });
    const discardPath = (id: string) => `${root}/retained-writes/${id}/discard/`;
    const status = (id: string) => admin.json(discardPath(id), "POST", {});
    const declined = randomUUID();
    expect((await staff.request(discardPath(declined), "POST", {})).status).toBe(403);
    expect(await status(declined)).toEqual({ id: declined, status: "discarded" });
    expect((await save(declined, "RETIRED")).status).toBe(409);
    expect(await status(declined)).toEqual({ id: declined, status: "discarded" });
    expect(await db.selectFrom("institution_campuses").select("id").where("school_id", "=", schoolId).where("code", "=", "RETIRED").execute()).toHaveLength(0);

    const accepted = randomUUID();
    expect((await save(accepted, "ACCEPTED")).status).toBe(201);
    expect(await status(accepted)).toEqual({ id: accepted, status: "committed" });
    expect((await save(accepted, "CHANGED")).status).toBe(409);

    const racing = randomUUID();
    const [saved, cancelled] = await Promise.all([save(racing, "RACING"), status(racing)]);
    const code = await db.selectFrom("institution_campuses").select("code").where("school_id", "=", schoolId).where("code", "=", "RACING").execute();
    expect(cancelled).toEqual({ id: racing, status: saved.status === 201 ? "committed" : "discarded" });
    expect(code).toHaveLength(saved.status === 201 ? 1 : 0);
    expect([201, 409]).toContain(saved.status);
  });

  it("retires the exact resource item and loan requests without touching committed records", async () => {
    const { owner, schoolId, learner } = fixture;
    const admin = app.session();
    await admin.login(owner.username, password, schoolId);
    const base = `/api/v1/schools/${schoolId}`, root = base + "/resources";
    const campus = await admin.json<{ id: string }>(base + "/institution-setup/campuses/", "POST", { name: "Resource campus", code: "RESOURCE", campus_type: "main", timezone: "UTC" });
    const itemInput = { campus_id: campus.id, name: "Resource for retention", quantity: 1 };
    const item = randomUUID(), next = randomUUID();
    const discardItem = (id: string) => admin.json(`${root}/items/retained-writes/${id}/discard`, "POST", {});
    expect(await discardItem(item)).toEqual({ id: item, status: "discarded" });
    expect((await admin.request(root + "/items", "POST", { ...itemInput, command_id: item })).status).toBe(409);
    const saved = await admin.json<{ id: string }>(root + "/items", "POST", { ...itemInput, command_id: next });
    expect(saved.id).toBe(next);
    expect(await discardItem(next)).toEqual({ id: next, status: "committed" });
    const catalogue = await admin.json<{ holdings: Array<{ id: string; quantity: number; unit_label: string }> }>(base + "/institution-setup/");
    expect(catalogue.holdings.find(holding => holding.id === next)).toMatchObject({ quantity: 1, unit_label: "item" });

    const loanInput = { expected_revision: 0, holding_id: saved.id, borrower_person_id: learner.personId,
      due_at: new Date(Date.now() + 86_400_000).toISOString(), custody_confirmed: true, custody_purpose: "Synthetic equipment loan", components: [] };
    const loan = randomUUID(), other = randomUUID();
    const discardLoan = (id: string) => admin.json(`${root}/loans/${id}/retained-writes/${id}/discard`, "POST", {});
    expect(await discardLoan(loan)).toEqual({ id: loan, status: "discarded" });
    expect((await admin.request(root + "/loans", "POST", { ...loanInput, command_id: loan })).status).toBe(409);
    expect((await admin.request(root + "/loans", "POST", { ...loanInput, command_id: other })).status).toBe(201);
    expect(await discardLoan(other)).toEqual({ id: other, status: "committed" });
    expect(await db.selectFrom("resource_loans").select("id").where("school_id", "=", schoolId).execute()).toEqual([{ id: other }]);
  });

  it("keeps exam seating and AV notes with the canonical room across retry and legacy editing", async () => {
    const { owner, teacher, schoolId } = fixture;
    const admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup/`;
    const campus = await admin.json<{ id: string }>(root + "campuses/", "POST", {
      name: "Synthetic examination campus", code: "EXAM-ROOM", campus_type: "branch", timezone: "Asia/Kolkata",
    });
    const room = { campus_id: campus.id, name: "Synthetic lecture hall", code: "FIX-HALL", kind: "seminar_hall", capacity: 60 };
    const details = { exam_capacity: 25, av_notes: "HDMI at the lectern" };
    const creation = { ...room, ...details, create_campus_if_missing: true, idempotency_key: randomUUID() };
    expect((await staff.request(root + "spaces/", "POST", creation)).status).toBe(403);
    expect((await admin.request(root + "spaces/", "POST", { ...creation, exam_capacity: 61 })).status).toBe(400);
    const created = await admin.json<{ id: string; revision: number }>(root + "spaces/", "POST", creation);
    expect(created).toMatchObject({ ...room, ...details, revision: 1 });
    expect(await admin.json(root + "spaces/", "POST", creation)).toEqual(created);
    expect((await admin.request(root + "spaces/", "POST", { ...creation, av_notes: "Changed" })).status).toBe(409);
    const path = root + "spaces/" + created.id + "/";
    expect((await admin.request(path, "PATCH", { ...room, capacity: 24, expected_revision: 1 })).status).toBe(400);
    expect(await admin.json(path, "PATCH", { ...room, name: "Renamed lecture hall", expected_revision: 1 }))
      .toMatchObject({ ...details, capacity: 60, revision: 2 });
    const assessment = await admin.json<{ references: { spaces: Array<{ id: string }> } }>(
      `/api/v1/schools/${schoolId}/assessments/workspace/`);
    expect(assessment.references.spaces.find(space => space.id === created.id)).toMatchObject({ ...details, capacity: 60 });
    expect(await admin.json(path, "PATCH", { ...room, exam_capacity: null, expected_revision: 2 }))
      .toMatchObject({ exam_capacity: null, av_notes: details.av_notes, capacity: 60, revision: 3 });
    const catalogue = await admin.json<{ supports_room_exam_setup: boolean; spaces: Array<{ id: string }> }>(root);
    expect(catalogue.supports_room_exam_setup).toBe(true);
    expect(catalogue.spaces.find(space => space.id === created.id)).toMatchObject({ exam_capacity: null, av_notes: details.av_notes });
  });

  it("saves equipment identity and dates, preserves legacy edits and rejects stale, invalid or unauthorized writes", async () => {
    const { owner, teacher, schoolId } = fixture;
    const admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup/`;
    const campus = await admin.json<{ id: string }>(root + "campuses/", "POST", {
      name: "Synthetic equipment campus", code: "EQUIPMENT", campus_type: "branch", timezone: "Asia/Kolkata",
    });
    const type = (code: string, tracking_mode: "pooled" | "individual") => admin.json<{ id: string; revision: number }>(
      root + "resource-types/", "POST", { name: `Synthetic ${code}`, code, category: "safety", tracking_mode, unit_label: "item" },
    );
    const exact = await type("FIX-SAFE", "individual"), pooled = await type("FIX-POOL", "pooled");
    const record = { campus_id: campus.id, resource_type_id: exact.id, name: "Synthetic safety kit", asset_tag: "FIX-SK-1" };
    const details = { serial_number: "AB-012/9", manufacturer: "Synthetic Maker", model_name: "Safe 1",
      next_inspection_on: "2028-02-29", expires_on: "2030-11-02", warranty_ends_on: "2029-01-31", maintenance_contract_ends_on: "2029-10-01" };
    const asset = root + "assets/";
    expect((await staff.request(asset, "POST", { ...record, ...details })).status).toBe(403);
    expect((await staff.request(root)).status).toBe(403);
    expect((await admin.request(asset, "POST", { ...record, next_inspection_on: "2027-02-29" })).status).toBe(400);
    expect((await admin.request(asset, "POST", { ...record, serial_number: "x".repeat(121) })).status).toBe(400);
    expect((await admin.request(asset, "POST", { ...record, resource_type_id: pooled.id, asset_tag: null, ...details })).status).toBe(400);
    const created = await admin.json<{ id: string; revision: number }>(asset, "POST", { ...record, ...details });
    expect(created).toMatchObject({ ...details, revision: 1 });
    expect((await admin.request(root + "resource-types/" + exact.id + "/", "PATCH", {
      name: "Synthetic FIX-SAFE", code: "FIX-SAFE", category: "safety", tracking_mode: "pooled", unit_label: "item",
      expected_revision: exact.revision,
    })).status).toBe(409);
    const item = asset + created.id + "/";
    expect(await admin.json(item, "PATCH", { ...record, name: "Synthetic kit revised", expected_revision: 1 }))
      .toMatchObject({ ...details, revision: 2 });
    expect((await admin.request(item, "PATCH", { ...record, expected_revision: 1, expires_on: null })).status).toBe(409);
    expect((await admin.request(item, "PATCH", { ...record, resource_type_id: pooled.id, asset_tag: null, expected_revision: 2 })).status).toBe(400);
    const command = randomUUID();
    const update = { ...record, expected_revision: 2, expires_on: null, next_inspection_on: "2028-03-01" };
    const save = () => admin.request(item, "PATCH", update, true, { "x-thatcampus-retained-action": command });
    expect((await save()).status).toBe(200);
    expect((await save()).status).toBe(409);
    const catalogue = await admin.json<{ supports_equipment_details: boolean; holdings: Array<{ id: string }> }>(root);
    expect(catalogue.supports_equipment_details).toBe(true);
    const result = { ...details, expires_on: null, next_inspection_on: "2028-03-01", revision: 3 };
    expect(catalogue.holdings.find(row => row.id === created.id)).toMatchObject(result);
    expect(await db.selectFrom("campus_resource_holdings").selectAll().where("id", "=", created.id).executeTakeFirstOrThrow())
      .toMatchObject(result);
  });

  it("returns exact source approval, pause and revocation receipts for the setup journal", async () => {
    const { owner, teacher, schoolId } = fixture;
    const admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup`, path = root + "/observation-sources/";
    const body = { kind: "device", label: "Synthetic North Gate reader", external_ref: randomUUID(),
      capabilities: ["observe:gate.movement"], scope_type: "institution", scope_id: null };
    expect((await staff.request(path, "POST", body)).status).toBe(403);
    const created = await admin.json<{ id: string }>(path, "POST", body);
    expect(created).toMatchObject({ school_id: schoolId, label: body.label, external_ref: body.external_ref,
      capabilities: body.capabilities, scope_domain_id: null, revision: 1, status: "active" });
    const state = path + created.id + "/status/";
    expect(await admin.json(state, "PATCH", { expected_revision: 1, status: "suspended" }))
      .toMatchObject({ id: created.id, school_id: schoolId, revision: 2, status: "suspended" });
    expect(await admin.json(state, "PATCH", { expected_revision: 2, status: "revoked" }))
      .toMatchObject({ id: created.id, school_id: schoolId, revision: 3, status: "revoked", capabilities: [] });
    const fresh = await admin.json<{ observation_sources: Array<{ id: string }> }>(root + "/");
    expect(fresh.observation_sources.find(source => source.id === created.id))
      .toMatchObject({ status: "revoked", capabilities: [] });
  });


  it("reconciles exact source commands after commit or discard without replaying effects", async () => {
    const { owner, teacher, schoolId } = fixture;
    const admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup`, path = root + "/observation-sources/";
    const receipt = (id: string) => path + "receipts/" + id + "/";
    const discard = (id: string) => root + "/retained-writes/" + id + "/discard/";
    const body = { kind: "device", label: "Synthetic durable reader", external_ref: randomUUID(),
      capabilities: ["observe:gate.movement"], scope_type: "institution", scope_id: null, command_id: randomUUID() };
    const headers = { "x-thatcampus-retained-action": body.command_id };
    expect((await admin.request(path, "POST", body, true, { "x-thatcampus-retained-action": randomUUID() })).status).toBe(400);
    const [first, duplicate] = await Promise.all([
      admin.request(path, "POST", body, true, headers), admin.request(path, "POST", body, true, headers),
    ]);
    expect(first.status).toBe(201);
    expect(duplicate.status).toBe(201);
    const created = await first.json() as { id: string; command_id: string };
    expect(created.command_id).toBe(body.command_id);
    expect(await duplicate.json()).toEqual(created);
    expect(await admin.json(receipt(body.command_id))).toEqual(created);
    expect(await admin.json(discard(body.command_id), "POST", {})).toMatchObject({ status: "committed" });
    expect((await admin.request(path, "POST", { ...body, label: "Conflicting input" })).status).toBe(409);
    expect((await staff.request(receipt(body.command_id))).status).toBe(403);
    const statePath = path + created.id + "/status/";
    const pause = { expected_revision: 1, status: "suspended", command_id: randomUUID() };
    const paused = await admin.json(statePath, "PATCH", pause);
    expect(paused).toMatchObject({ id: created.id, command_id: pause.command_id, status: "suspended", revision: 2 });
    const revoked = await admin.json(statePath, "PATCH", { expected_revision: 2, status: "revoked", command_id: randomUUID() });
    expect(revoked).toMatchObject({ status: "revoked", revision: 3 });
    expect(await admin.json(statePath, "PATCH", pause)).toEqual(paused);
    expect(await admin.json(receipt(pause.command_id))).toEqual(paused);
    expect(await admin.json(receipt(body.command_id))).toEqual(created);
    const pending = { ...body, external_ref: randomUUID(), command_id: randomUUID() };
    expect(await admin.json(discard(pending.command_id), "POST", {})).toMatchObject({ status: "discarded" });
    expect((await admin.request(path, "POST", pending)).status).toBe(409);
    expect((await admin.request(receipt(pending.command_id))).status).toBe(404);
    const current = await admin.json<{ observation_sources: Array<{ id: string; external_ref: string }> }>(root + "/");
    expect(current.observation_sources.filter(row => row.external_ref === body.external_ref)).toEqual([
      expect.objectContaining({ id: created.id, status: "revoked", revision: 3 }),
    ]);
    expect(current.observation_sources.some(row => row.external_ref === pending.external_ref)).toBe(false);
  });

  it("saves four employment checks in one revision and assigns both founder and unlinked active staff", async () => {
    const { owner, schoolId } = fixture, admin = app.session();
    await admin.login(owner.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}`, staff = root + "/staff";
    const person = await admin.json<{ id: string }>(root + "/people/participants", "POST", {
      first_name: "Synthetic Priya", last_name: "Sharma", idempotency_key: randomUUID(),
    });
    const source = await admin.json<{ revision: number }>(root + "/people/participants/" + person.id);
    const {profile} = await admin.json<{profile: { id: string; revision: number } }>(staff + "/profiles/", "POST", {
      person: { id: person.id, expected_revision: source.revision }, idempotency_key: randomUUID(),
      staff_code: "PRIYA-TEST", staff_kind: "teaching", designation: "Synthetic teacher", employment_type: "unspecified", joined_on: null,
    });
    const checks = await db.selectFrom("staff_onboarding_items").select("id")
      .where("staff_profile_id", "=", profile.id).where("required", "=", true).execute();
    expect(checks).toHaveLength(4);
    const endpoint = staff + `/profiles/${profile.id}/onboarding/`;
    const items = checks.map(item => ({ item_id: item.id, completed: true, note: "Synthetic reviewed check" }));
    expect((await admin.request(endpoint, "PATCH", { items: [items[0], items[0]], expected_revision: profile.revision })).status).toBe(400);
    expect(await admin.json(endpoint, "PATCH", { items, expected_revision: profile.revision }))
      .toMatchObject({ id: profile.id, revision: profile.revision + 1, status: "active", user_id: null });
    expect((await admin.request(endpoint, "PATCH", { items, expected_revision: profile.revision })).status).toBe(409);

    const founder = await db.selectFrom("staff_profiles").selectAll()
      .where("school_id", "=", schoolId).where("user_id", "=", owner.id).executeTakeFirstOrThrow();
    const role = await admin.json<{ id: string }>(staff + "/access-roles/", "POST", {
      name: "Synthetic register reader", context_kind: "class", permissions: ["attendance.view"],
    });
    const scope = await db.selectFrom("class_sections").select("id")
      .where("school_id", "=", schoolId).limit(1).executeTakeFirstOrThrow();
    const assignment = (id: string) => ({
      role_id: role.id, staff_profile_id: id, scope_id: scope.id, starts_on: "2026-12-01",
    });
    for (const id of [founder.id, profile.id]) {
      expect(await admin.json(staff + "/role-assignments/", "POST", assignment(id)))
        .toMatchObject({ staff_profile_id: id, status: "active" });
    }
    expect((await admin.request(staff + "/role-assignments/", "POST", assignment(profile.id))).status).toBe(409);
    const workspace = await admin.json<{ role_assignments: Array<{ staff_profile_id: string; user_id: string | null }> }>(staff + "/workspace/");
    expect(workspace.role_assignments).toContainEqual(expect.objectContaining({ staff_profile_id: profile.id, user_id: null }));
  });

  it("creates or attaches staff and places them atomically with an actor-scoped receipt", async () => {
    const { owner, teacher, schoolId } = fixture;
    const admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}`, path = root + "/staff/profiles/";
    const campus = await admin.json<{ id: string }>(root + "/institution-setup/campuses/", "POST", {
      name: "Synthetic staff placement campus", code: "STAFF-INTAKE", campus_type: "branch", timezone: "Asia/Kolkata",
    });
    const command = randomUUID(), stamp = command.slice(0, 8);
    const common = {
      staff_code: "INTAKE-" + stamp, staff_kind: "non_teaching", designation: "Synthetic warden", employment_type: "unspecified",
      joined_on: null, idempotency_key: command, campus_placement: { campus_id: campus.id, effective_from: "2026-12-01" },
    };
    const input = { ...common, new_person: { first_name: "Synthetic Staff " + stamp, last_name: "Placement" } };
    const receipt = path + "intake/" + command + "/";
    expect((await staff.request(path, "POST", input)).status).toBe(403);
    expect((await admin.request(path, "POST", { ...input, campus_placement: { ...input.campus_placement, campus_id: randomUUID() } })).status).toBe(404);
    expect((await admin.request(receipt)).status).toBe(404);
    expect(await db.selectFrom("school_people").select("id").where("school_id", "=", schoolId)
      .where("first_name", "=", input.new_person.first_name).execute()).toHaveLength(0);
    const created = await admin.json<{ person_id: string; profile: { id: string } }>(path, "POST", input);
    expect(created).toMatchObject({ command_id: command, invitation: null,
      profile: { person_id: created.person_id, user_id: null, school_id: schoolId, staff_code: input.staff_code },
      campus_placement: { staff_profile_id: created.profile.id, campus_id: campus.id, effective_from: input.campus_placement.effective_from },
    });
    expect(await admin.json(receipt)).toEqual(created);
    expect((await staff.request(receipt)).status).toBe(403);
    expect(await admin.json(path, "POST", input)).toEqual(created);
    expect((await admin.request(path, "POST", { ...input, designation: "Different" })).status).toBe(409);
    expect((await admin.request(path, "POST", { ...input, staff_code: "DUPLICATE-NAME", idempotency_key: randomUUID() })).status).toBe(422);
    expect(await db.selectFrom("staff_campus_assignments").select("campus_id").where("staff_profile_id", "=", created.profile.id)
      .execute()).toEqual([{ campus_id: campus.id }]);

    const existing = await admin.json<{ id: string }>(root + "/people/participants", "POST",
      { first_name: "Synthetic existing " + stamp, idempotency_key: randomUUID() });
    const { revision } = await admin.json<{ revision: number }>(root + "/people/participants/" + existing.id);
    const attach = { ...common, person: { id: existing.id, expected_revision: revision }, staff_code: "ATTACH-" + stamp, idempotency_key: randomUUID() };
    expect((await admin.request(path, "POST", { ...attach, person: { id: existing.id, expected_revision: revision + 1 } })).status).toBe(422);
    expect(await admin.json(path, "POST", attach)).toMatchObject({ person_id: existing.id,
      campus_placement: { campus_id: campus.id }, invitation: null });
  });

  it("restricts home rooms to active teaching spaces and keeps current and future placements valid", async () => {
    const { owner, schoolId } = fixture;
    const admin = app.session();
    await admin.login(owner.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup`;
    const campus = await admin.json<{ id: string }>(root + "/campuses/", "POST", {
      name: "Synthetic teaching campus", code: "TEACHING", campus_type: "branch", timezone: "UTC",
    });
    const section = await db.insertInto("class_sections").values({ school_id: schoolId, grade: "Test", section: "SEMINAR", academic_year: "2026-27" })
      .returning("id").executeTakeFirstOrThrow();
    const date = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const placement = `${root}/classes/${section.id}/location/`;
    const home = (spaceId: string) => admin.request(placement, "PATCH", {
      campus_id: campus.id, home_space_id: spaceId, effective_from: date(-1), expected_current_revision: null,
    });
    let seminar = '';
    for (const kind of ["clinic", "dining_hall", "parking", "server_room", "seminar_hall", "other"]) {
      const place = await admin.json<{ id: string; kind: string }>(root + "/spaces/", "POST", {
        campus_id: campus.id, name: `Synthetic ${kind}`, code: kind.toUpperCase(), kind,
      });
      expect(place.kind).toBe(kind);
      if (kind === "seminar_hall") seminar = place.id;
      else expect((await home(place.id)).status).toBe(422);
    }
    expect((await home(seminar)).status).toBe(200);
    expect(await db.selectFrom("class_campus_placements").select(["home_space_id", "campus_id"])
      .where("class_section_id", "=", section.id).execute()).toEqual([{ home_space_id: seminar, campus_id: campus.id }]);
    const edit = (fields: Record<string, unknown>) => ({ campus_id: campus.id, code: 'SEMINAR_HALL',
      name: 'Synthetic seminar hall', kind: 'seminar_hall', expected_revision: 1, ...fields });
    const roomPath = `${root}/spaces/${seminar}/`;
    for (const next of [{status:'inactive'}, {kind:'dining_hall'}]) {
      const refusal = await admin.request(roomPath, "PATCH", edit(next));
      expect(refusal.status).toBe(422);
      expect(await refusal.json()).toMatchObject({error:{detail:expect.stringContaining('current and future class home rooms')}});
    }
    expect((await admin.request(`${root}/campuses/${campus.id}/`,"PATCH",{
      name:'Synthetic teaching campus',code:'TEACHING',campus_type:'virtual',timezone:'UTC',expected_revision:1,
    })).status).toBe(422);
    const building = await admin.json<{id:string}>(root+'/spaces/','POST',{
      campus_id:campus.id,name:'Teaching wing',code:'WING',kind:'building',
    });
    const renamed = await admin.json<{revision:number}>(roomPath,"PATCH",edit({parent_space_id:building.id}));
    expect(await admin.json(root+'/')).toMatchObject({classes:expect.arrayContaining([
      expect.objectContaining({id:section.id,home_space_id:seminar,home_space_available:true}),
    ])});
    await admin.json(placement,"PATCH",{campus_id:campus.id,home_space_id:null,effective_from:date(0),expected_current_revision:1});
    const future = await db.insertInto("class_sections").values({school_id:schoolId,grade:"Test",section:"FUTURE",academic_year:"2026-27"})
      .returning("id").executeTakeFirstOrThrow();
    await admin.json(`${root}/classes/${future.id}/location/`,"PATCH",{
      campus_id:campus.id,home_space_id:seminar,effective_from:date(2),expected_current_revision:null,
    });
    expect((await admin.request(roomPath,"PATCH",edit({status:"inactive",expected_revision:renamed.revision,parent_space_id:building.id}))).status).toBe(422);
    expect(await db.selectFrom("campus_spaces").select(["status","parent_space_id","revision"]).where("id","=",seminar).executeTakeFirstOrThrow())
      .toEqual({status:"active",parent_space_id:building.id,revision:renamed.revision});
    // Legacy invalid room evidence remains linked while readiness stops counting it as available.
    await db.updateTable("campus_spaces").set({kind:"dining_hall"}).where("id","=",seminar).execute();
    const existingPlacement = await db.selectFrom("class_campus_placements").select("id").where("class_section_id","=",future.id).executeTakeFirstOrThrow();
    await db.updateTable("class_campus_placements").set({effective_from:date(0)}).where("id","=",existingPlacement.id).execute();
    expect(await admin.json(root+'/')).toMatchObject({classes:expect.arrayContaining([
      expect.objectContaining({id:future.id,home_space_id:seminar,home_space_available:false}),
    ])});

  });

  it("imports nested places and mixed equipment atomically with exact receipts", async () => {
    const { owner, teacher, schoolId } = fixture, admin = app.session(), staff = app.session();
    await admin.login(owner.username, password, schoolId);
    await staff.login(teacher.username, password, schoolId);
    const root = `/api/v1/schools/${schoolId}/institution-setup`, endpoint = root + "/imports/";
    const campus = await admin.json<{ id: string }>(root + "/campuses/", "POST", {
      name: "Synthetic import campus", code: "IMPORT", campus_type: "branch",
    });
    const namedSpace = (code: string, kind: string, parent_code: string | null = null) =>
      ({ name: `Synthetic ${code}`, code, kind, parent_code, capacity: null });
    const command = randomUUID(), importPlaces = { kind: "spaces", campus_id: campus.id, command_id: command, rows: [
      { ...namedSpace("ROOM", "classroom", "FIRST"), capacity: 36 },
      namedSpace("BUILDING", "building"), namedSpace("FIRST", "floor", "BUILDING"),
    ] };
    expect((await staff.request(endpoint, "POST", importPlaces)).status).toBe(403);
    expect((await admin.request(endpoint, "POST", importPlaces, true, { "x-thatcampus-retained-action": randomUUID() })).status).toBe(400);
    const receipt = await admin.json<{ rows: { id: string; parent_space_id: string | null }[] }>(endpoint, "POST", importPlaces);
    expect(receipt.rows[0]?.parent_space_id).toBe(receipt.rows[2]?.id);
    expect(receipt.rows[2]?.parent_space_id).toBe(receipt.rows[1]?.id);
    expect(await admin.json(endpoint + command + "/")).toEqual(receipt);
    expect(await admin.json(endpoint, "POST", importPlaces)).toEqual(receipt);
    expect((await admin.request(endpoint, "POST", { ...importPlaces, rows: importPlaces.rows.slice(1) })).status).toBe(409);
    expect((await staff.request(endpoint + command + "/")).status).toBe(403);
    expect(await admin.json(`${root}/retained-writes/${command}/discard/`, "POST", {})).toMatchObject({ status: "committed" });
    const discarded = randomUUID();
    await admin.json(`${root}/retained-writes/${discarded}/discard/`, "POST", {});
    expect((await admin.request(endpoint, "POST", { ...importPlaces, command_id: discarded, rows: [namedSpace("DISCARDED", "office")] })).status).toBe(409);
    expect((await admin.request(endpoint, "POST", { ...importPlaces, command_id: randomUUID(), rows: [namedSpace("CYCLE-A", "building", "CYCLE-B"), namedSpace("CYCLE-B", "floor", "CYCLE-A")] })).status).toBe(422);
    expect(await db.selectFrom("campus_spaces").select("id").where("campus_id", "=", campus.id).execute()).toHaveLength(3);

    for (const [code, tracking_mode] of [["CHAIR", "pooled"], ["EXTINGUISHER", "individual"]] as const) {
      await admin.json(root + "/resource-types/", "POST", { code, name: `Synthetic ${code}`, category: "other", tracking_mode, unit_label: "items" });
    }
    const importEquipment = { kind: "equipment", campus_id: campus.id, command_id: randomUUID(), rows: [
      { name: "Synthetic chairs", resource_type_code: "CHAIR", place_code: "ROOM", quantity: 12, asset_tag: null },
      { name: "Synthetic extinguisher", resource_type_code: "EXTINGUISHER", place_code: "FIRST", quantity: 1, asset_tag: "TEST-FE-01" },
    ] };
    const invalid = { ...importEquipment, command_id: randomUUID(), rows: [importEquipment.rows[0], { ...importEquipment.rows[1], quantity: 2 }] };
    expect((await admin.request(endpoint, "POST", invalid)).status).toBe(422);
    expect(await db.selectFrom("campus_resource_holdings").select("id").where("campus_id", "=", campus.id).execute()).toHaveLength(0);
    const saved = await admin.json<{ rows: { space_id: string }[] }>(endpoint, "POST", importEquipment);
    expect(saved.rows[0]?.space_id).toBe(receipt.rows[0]?.id);
    expect(saved.rows[1]?.space_id).toBe(receipt.rows[2]?.id);
    expect(await admin.json(endpoint + importEquipment.command_id + "/")).toEqual(saved);
    expect(await admin.json(endpoint, "POST", importEquipment)).toEqual(saved);
    expect(await db.selectFrom("campus_resource_holdings").select("quantity").where("campus_id", "=", campus.id).orderBy("quantity").execute())
      .toEqual([{ quantity: 1 }, { quantity: 12 }]);
  }, 30000);

});
