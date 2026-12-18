import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InstitutionFirstSetup, InstitutionFirstSetupResume, InstitutionStarterCatalogue, SaveInstitutionFirstSetup } from "../../packages/contracts/src/institution-first-setup.js";
import { DatabaseService } from "../src/database/database.service.js";
import { IsolatedAppHttp } from "./isolated-app-http.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

interface WorkspaceResponse {
  active_school_id: string;
  workspace: { display_name: string; timezone: string; verification_status: string };
  first_setup: InstitutionFirstSetup;
  first_setup_starter_catalogue?: InstitutionStarterCatalogue;
  first_setup_receipt?: { request_id: string; revision: number; replayed: boolean };
  goals: { selected: string[] };
}

const workspacePath = "/api/v1/onboarding/workspace/";
const profilePath = "/api/v1/onboarding/workspace-profile/";
const password = "FirstSetup!Synthetic!948027";
const defaults: SaveInstitutionFirstSetup["profile"] = {
  country_code: null, subdivision_code: null, locale: null, delivery: null, campus_id: null,
  confirmed_timezone: null, education_modes: [], education_levels: [], terminology: {},
};

describe.runIf(process.env.TEST_DATABASE_ISOLATED === "true")("Institution first setup through ordinary HTTP", () => {
  const app = new IsolatedAppHttp();
  let db: DatabaseService;

  beforeAll(async () => {
    const url = requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
    db = new DatabaseService();
    await app.start(url, { startupTimeoutMs: 90_000 });
  }, 100_000);
  afterAll(async () => { await app.stop(); await db?.destroy(); });

  async function founder(goals = ["attendance", "timetable"]) {
    const session = app.session();
    const email = `institution-start-${randomUUID()}@example.test`;
    await session.json("/api/v1/auth/csrf/");
    const { user } = await session.json<{ user: { id: string } }>("/api/v1/auth/register/", "POST", { email, password });
    const before = await session.json<{ onboarding: { first_setup_resume: InstitutionFirstSetupResume | null } }>("/api/v1/auth/me/");
    expect(before.onboarding.first_setup_resume).toBeNull();
    const data = await session.json<WorkspaceResponse>(workspacePath, "POST", { goals });
    return { data, id: data.active_school_id, session, email, actor: user.id };
  }

  it("resumes mixed-institution setup across sessions and replays an accepted request without another effect", async () => {
    const f = await founder();
    expect(f.data.first_setup).toMatchObject({ status: "not_started", revision: 0, offer_onboarding: true, clock_confirmed: false });
    const input: SaveInstitutionFirstSetup = {
      request_id: randomUUID(), workspace_id: f.id, action: "save_draft", expected_revision: 0,
      profile: {
        ...defaults, display_name: "Université Example", country_code: "ca", subdivision_code: "ca-qc",
        locale: "fr-ca", delivery: "hybrid", confirmed_timezone: "America/Toronto",
        education_modes: ["school", "higher_education"], education_levels: ["upper_secondary", "undergraduate"],
        terminology: { subject: "Module", academic_period: "Session" },
      },
    };
    const draft = await f.session.json<WorkspaceResponse>(profilePath, "PATCH", input);
    expect(draft.workspace).toMatchObject({ display_name: "Your campus", timezone: "UTC" });
    expect(draft.first_setup).toMatchObject({
      status: "draft", revision: 1, country_code: "CA", subdivision_code: "CA-QC",
      locale: "fr-CA", draft_display_name: "Université Example", clock_confirmed: false,
    });
    const otherDevice = app.session();
    await otherDevice.login(f.email, password, f.id);
    const resumed = await otherDevice.json<{ onboarding: { first_setup_resume: InstitutionFirstSetupResume | null } }>("/api/v1/auth/me/");
    expect(resumed.onboarding.first_setup_resume).toMatchObject({
      kind: "institution_first_setup", path: "/onboarding/start?step=profile", actor_user_id: f.actor, school_id: f.id,
    });
    expect((await otherDevice.json<WorkspaceResponse>(workspacePath)).first_setup).toEqual(draft.first_setup);
    expect((await f.session.request(profilePath, "PATCH", { ...input, request_id: randomUUID() })).status).toBe(409);
    const complete = { ...input, request_id: randomUUID(), action: "complete", expected_revision: 1 } as const;
    const [accepted, replay] = await Promise.all([
      otherDevice.json<WorkspaceResponse>(profilePath, "PATCH", complete),
      f.session.json<WorkspaceResponse>(profilePath, "PATCH", complete),
    ]);
    expect([accepted.first_setup_receipt?.replayed, replay.first_setup_receipt?.replayed].sort()).toEqual([false, true]);
    expect(accepted.first_setup).toMatchObject({ status: "complete", revision: 2, offer_onboarding: false,
      clock_confirmed: true, draft_display_name: null });
    expect(accepted.workspace).toMatchObject({ display_name: "Université Example", timezone: "America/Toronto", verification_status: "not_verified" });
    expect(accepted.goals.selected).toEqual(["attendance", "timetable"]);
    expect((await f.session.request(profilePath, "PATCH", {
      ...complete, profile: { ...complete.profile, locale: "en-CA" },
    })).status).toBe(409);
    const after = await f.session.json<{ onboarding: { first_setup_resume: InstitutionFirstSetupResume | null } }>("/api/v1/auth/me/");
    expect(after.onboarding.first_setup_resume).toBeNull();
    const event = await db.selectFrom("event_outbox").select("id").where("school_id", "=", f.id)
      .where("idempotency_key", "=", `institution-first-setup:${complete.request_id}:${f.id}`).execute();
    expect(event).toHaveLength(1);
    const edit = { ...complete, request_id: randomUUID(), expected_revision: 2,
      profile: { ...complete.profile, locale: "en-CA" } };
    expect((await f.session.json<WorkspaceResponse>(profilePath, "PATCH", edit)).first_setup).toMatchObject({ revision: 3, locale: "en-CA" });
    const lateReplay = await f.session.json<WorkspaceResponse>(profilePath, "PATCH", complete);
    expect(lateReplay.first_setup).toMatchObject({ revision: 3, locale: "en-CA" });
    expect(lateReplay.first_setup_receipt).toMatchObject({ revision: 2, replayed: true });
    const legacyDevice = await f.session.json<WorkspaceResponse>(workspacePath, "POST", { timezone: "Europe/London" });
    expect(legacyDevice.active_school_id).toBe(f.id);
    expect(legacyDevice.workspace.timezone).toBe("America/Toronto");
  }, 30_000);

  it("lets ordinary staff read approved presentation settings without topology or founder drafts", async () => {
    const f = await founder(), foreign = await founder();
    const email = `preferences-staff-${randomUUID()}@example.test`;
    const staff = app.session();
    await staff.json("/api/v1/auth/csrf/");
    const { user } = await staff.json<{ user: { id: string } }>("/api/v1/auth/register/", "POST", { email, password });
    await db.insertInto("school_memberships").values({ school_id: f.id, user_id: user.id, role: "staff" }).execute();
    await staff.login(email, password, f.id);

    const topology = `/api/v1/schools/${f.id}/institution-setup/`;
    const display = topology + "preferences/";
    const draft = {
      workspace_id: f.id, request_id: randomUUID(), action: "save_draft", expected_revision: 0,
      profile: { ...defaults, display_name: "Private founder draft", country_code: "GB", calendar_week_start: 0,
        delivery: "physical", confirmed_timezone: "Europe/London",
        education_modes: ["higher_education"], terminology: { subject: "Private label" } },
    } satisfies SaveInstitutionFirstSetup;
    await f.session.json(profilePath, "PATCH", draft);
    expect((await staff.request(topology)).status).toBe(403);
    expect(await staff.json(display)).toEqual({
      schema_version: 1, school_id: f.id, profile_revision: null, locale: null, locale_source: "app_default", calendar_week_start: null,
      education_modes: [], terminology: {},
    });
    expect((await foreign.session.request(display)).status).toBe(403);
    expect((await app.session().request(display)).status).toBe(401);

    const complete = { ...draft, request_id: randomUUID(), expected_revision: 1, action: "complete",
      profile: { ...draft.profile, display_name: "Example university", terminology: { subject: "Module" } } } as const;
    await f.session.json(profilePath, "PATCH", complete);
    expect(await staff.json(display)).toEqual({
      schema_version: 1, school_id: f.id, profile_revision: 2, locale: "en-GB", locale_source: "country_default", calendar_week_start: 0,
      education_modes: ["higher_education"], terminology: { subject: "Module" },
    });
    const siteInput = { name: "Perth study centre", code: "PERTH", campus_type: "learning_centre", country_code: "AU", timezone: "Australia/Perth" };
    const site = await f.session.json<{ id: string; revision: number }>(topology + "campuses/", "POST", {
      ...siteInput, format_locale: "EN-us", terminology: { learning_group: "Cohort" },
    });
    const siteDisplay = `${display}campuses/${site.id}/`;
    const siteWrite = `${topology}campuses/${site.id}/`;
    expect(await staff.json(siteDisplay)).toMatchObject({
      locale: "en-GB", terminology: { subject: "Module" },
      campus_format: { campus_id: site.id, revision: site.revision, locale: "en-US", source: "campus" },
      campus_terminology: { campus_id: site.id, revision: site.revision, overrides: { learning_group: "Cohort" } },
    });
    const invalidCampusRead = `/api/v1/schools/${foreign.id}/institution-setup/preferences/campuses/${site.id}/`;
    expect((await foreign.session.request(invalidCampusRead)).status).toBe(404);
    expect((await staff.request(siteWrite, "PATCH", { ...siteInput, expected_revision: site.revision, format_locale: null })).status).toBe(403);
    expect((await f.session.request(siteWrite, "PATCH", { ...siteInput, expected_revision: site.revision, format_locale: "bad_format" })).status).toBe(400);
    const { timezone: _originalZone, ...legacyInput } = siteInput; void _originalZone;
    const legacySite = await f.session.json<{ revision: number }>(siteWrite, "PATCH", { ...legacyInput, expected_revision: site.revision });
    expect(legacySite).toMatchObject({ format_locale: "en-US", timezone: "Australia/Perth", terminology: { learning_group: "Cohort" } });
    expect((await f.session.request(siteWrite, "PATCH", { ...legacyInput, expected_revision: site.revision, format_locale: null })).status).toBe(409);
    const resetSite = await f.session.json<{ revision: number }>(siteWrite, "PATCH", { ...legacyInput, expected_revision: legacySite.revision, format_locale: null, terminology: {} });
    expect(resetSite).toMatchObject({ format_locale: null, timezone: "Australia/Perth" });
    expect(await staff.json(siteDisplay)).toMatchObject({
      campus_format: { campus_id: site.id, revision: resetSite.revision, locale: "en-GB", source: "institution" },
      campus_terminology: { campus_id: site.id, revision: resetSite.revision, overrides: {} },
    });
    expect((await staff.request(profilePath, "PATCH", complete)).status).toBe(404);
    const { calendar_week_start: _omitted, ...legacyProfile } = complete.profile; void _omitted;
    await f.session.json(profilePath, "PATCH", {
      ...complete, request_id: randomUUID(), expected_revision: 2,
      profile: { ...legacyProfile, locale: "en-AU", terminology: {} },
    });
    const returning = app.session();
    await returning.login(email, password, f.id);
    expect(await returning.json(display)).toEqual({
      schema_version: 1, school_id: f.id, profile_revision: 3, locale: "en-AU", locale_source: "explicit", calendar_week_start: 0,
      education_modes: ["higher_education"], terminology: {},
    });
    const reset = { ...complete, request_id: randomUUID(), expected_revision: 3,
      profile: { ...legacyProfile, locale: "en-AU", calendar_week_start: null } };
    for (const invalid of [7, -1, 1.5, "0"]) {
      expect((await f.session.request(profilePath, "PATCH", {
        ...reset, profile: { ...reset.profile, calendar_week_start: invalid },
      })).status).toBe(400);
    }
    expect((await f.session.json<WorkspaceResponse>(profilePath, "PATCH", reset)).first_setup)
      .toMatchObject({ revision: 4, calendar_week_start: null });
    expect(await returning.json(display)).toMatchObject({ profile_revision: 4, locale: "en-AU", calendar_week_start: null });
    expect((await f.session.json<WorkspaceResponse>(profilePath, "PATCH", reset)).first_setup_receipt)
      .toMatchObject({ revision: 4, replayed: true });
    await db.updateTable("school_memberships").set({ is_active: false })
      .where("school_id", "=", f.id).where("user_id", "=", user.id).execute();
    expect((await returning.request(display)).status).toBe(403);
    expect((await returning.request(siteDisplay)).status).toBe(403);
  }, 30_000);

  it("rechecks returning access and exact setup receipts after an institution switch and role downgrade", async () => {
    const first = await founder(), second = await founder();
    const complete = (workspaceId: string, displayName: string, country: string, zone: string, subject: string) => ({
      workspace_id: workspaceId, request_id: randomUUID(), action: "complete", expected_revision: 0,
      profile: { ...defaults, display_name: displayName, country_code: country, delivery: "physical",
        confirmed_timezone: zone, education_modes: ["school", "higher_education"], terminology: { subject } },
    } satisfies SaveInstitutionFirstSetup);
    const firstProfile = complete(first.id, "Méridien 学習", "GB", "Europe/London", "Seminar unit");
    const secondProfile = complete(second.id, "Horizon College", "AU", "Australia/Perth", "Study unit");
    await first.session.json(profilePath, "PATCH", firstProfile);
    await second.session.json(profilePath, "PATCH", secondProfile);
    await db.insertInto("school_memberships").values({ school_id: second.id, user_id: first.actor, role: "staff" }).execute();

    const campusInput = { name: "Perth centre", code: "PERTH", campus_type: "learning_centre",
      country_code: "AU", timezone: "Australia/Perth", terminology: { subject: "Practicum" } };
    const firstRoot = `/api/v1/schools/${first.id}/institution-setup/`;
    const secondRoot = `/api/v1/schools/${second.id}/institution-setup/`;
    const campus = await first.session.json<{ id: string; revision: number }>(firstRoot + "campuses/", "POST", campusInput);
    const firstPreferences = firstRoot + "preferences/";
    const secondPreferences = secondRoot + "preferences/";
    const campusPreferences = `${firstPreferences}campuses/${campus.id}/`;
    const campusWrite = `${firstRoot}campuses/${campus.id}/`;
    const returning = app.session();
    await returning.login(first.email, password, first.id);
    expect(await returning.json(firstPreferences)).toMatchObject({
      school_id: first.id, locale: "en-GB", terminology: { subject: "Seminar unit" },
    });
    expect(await returning.json(campusPreferences)).toMatchObject({
      campus_terminology: { campus_id: campus.id, overrides: { subject: "Practicum" } },
    });
    expect((await returning.request(secondPreferences)).status).toBe(403);

    await returning.json("/api/v1/auth/active-school/", "POST", { school_id: second.id });
    expect(await returning.json(secondPreferences)).toMatchObject({
      school_id: second.id, locale: "en-AU", terminology: { subject: "Study unit" },
    });
    expect((await returning.request(firstPreferences)).status).toBe(403);
    expect((await returning.request(campusPreferences)).status).toBe(403);
    expect((await returning.request(`${secondPreferences}campuses/${campus.id}/`)).status).toBe(404);
    expect((await returning.request(profilePath, "PATCH", firstProfile)).status).toBe(403);

    await returning.json("/api/v1/auth/active-school/", "POST", { school_id: first.id });
    const reset = { ...firstProfile, request_id: randomUUID(), expected_revision: 1,
      profile: { ...firstProfile.profile, terminology: {} } };
    const latest = await first.session.json<WorkspaceResponse>(profilePath, "PATCH", reset);
    expect(latest.first_setup).toMatchObject({ revision: 2, terminology: {} });
    expect(await returning.json(firstPreferences)).toMatchObject({ profile_revision: 2, terminology: {} });
    expect((await returning.request(profilePath, "PATCH", { ...reset, request_id: randomUUID() })).status).toBe(409);
    expect((await returning.json<WorkspaceResponse>(profilePath, "PATCH", reset)).first_setup_receipt)
      .toMatchObject({ revision: 2, replayed: true });

    await db.updateTable("school_memberships").set({ role: "staff" })
      .where("school_id", "=", first.id).where("user_id", "=", first.actor).execute();
    expect(await returning.json(firstPreferences)).toMatchObject({ profile_revision: 2, terminology: {} });
    expect((await returning.request(firstRoot)).status).toBe(403);
    expect((await returning.request(campusWrite, "PATCH", { ...campusInput, expected_revision: campus.revision })).status).toBe(403);
    expect((await returning.request(profilePath, "PATCH", reset)).status).toBe(404);
    expect((await returning.request(profilePath, "PATCH", { ...reset, expected_revision: 2, request_id: randomUUID() })).status).toBe(404);

    await db.updateTable("school_memberships").set({ is_active: false })
      .where("school_id", "=", first.id).where("user_id", "=", first.actor).execute();
    expect((await returning.request(firstPreferences)).status).toBe(403);
    expect((await returning.request(campusPreferences)).status).toBe(403);
    await returning.json("/api/v1/auth/active-school/", "POST", { school_id: second.id });
    expect(await returning.json(secondPreferences)).toMatchObject({ school_id: second.id, locale: "en-AU" });
  }, 30_000);

  it("distinguishes an upcoming teaching day from a published closure on the same date", async () => {
    const f = await founder();
    const zone = "Australia/Perth";
    const dateAt = (milliseconds: number) => new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeZone: zone })
      .format(new Date(milliseconds));
    const now = Date.now();
    const day = dateAt(now);
    const nextLesson = dateAt(now + 7 * 86_400_000);
    const year = day.slice(0, 4);
    await f.session.json(profilePath, "PATCH", {
      workspace_id: f.id, request_id: randomUUID(), expected_revision: 0, action: "complete",
      profile: { ...defaults, country_code: "AU", delivery: "physical", confirmed_timezone: zone, education_modes: ["school"] },
    });
    const term = await f.session.json<{ id: string }>(`/api/v1/schools/${f.id}/catalog/terms/`, "POST", {
      catalog_id: randomUUID(), command_id: randomUUID(), name: "Calendar-year teaching period", academic_year: year,
      starts_on: `${year}-01-01`, ends_on: `${nextLesson.slice(0, 4)}-12-31`,
    });
    const setup = await f.session.json<{ destination: string; resources: { term_id: string } }>(
      `/api/v1/schools/${f.id}/get-started/attendance/`, "POST", {
        group_name: "Banksia", participant_names: ["Riley Wren"], responsible: { kind: "current_user", self_teaches: true },
        session: { starts_at: "09:00", ends_at: "10:00" },
      },
    );
    expect(setup.resources.term_id).toBe(term.id);
    const classId = new URL(setup.destination, "https://example.test").searchParams.get("class_section_id");
    expect(classId).toBeTruthy();
    const register = `/api/v1/attendance-registers/${classId}/?date=${nextLesson}`;
    expect(await f.session.json(register)).toMatchObject({
      date: nextLesson, availability: { can_mark: false, reason: "Attendance opens on the selected date." },
      periods: [expect.any(Object)], register: { state: "draft", revision: 0 },
    });
    await f.session.json("/api/v1/principal/calendar/closures/", "POST", {
      term_id: term.id, starts_on: nextLesson, ends_on: nextLesson, kind: "local_holiday",
      label: "Staff development day", reason: "No teaching on the staff development day.",
    });
    expect(await f.session.json(register)).toMatchObject({
      date: nextLesson, availability: { can_mark: false, reason: "No attendance is required because this class has no scheduled lesson." },
      periods: [], register: { state: "draft", revision: 0 },
    });
    expect(await db.selectFrom("attendance_registers").select("id").where("class_section_id", "=", classId!).where("date", "=", nextLesson).execute()).toEqual([]);
  }, 30_000);

  it("retains reviewed starter terms while formats or older clients change unrelated preferences", async () => {
    const f = await founder(["assignments"]);
    const version = f.data.first_setup_starter_catalogue?.version;
    expect(version).toBe(1);
    const reviewed: SaveInstitutionFirstSetup = {
      workspace_id: f.id, request_id: randomUUID(), expected_revision: 0, action: "complete",
      profile: { ...defaults, country_code: "GB", education_modes: ["higher_education"], terminology: { teaching_group: "Seminar" } },
      starter_template: { id: "higher_education-gb", version: version! },
    };
    expect((await f.session.request(profilePath, "PATCH", { ...reviewed, action: "save_draft" })).status).toBe(400);
    expect((await f.session.request(profilePath, "PATCH", { ...reviewed, starter_template: { id: "higher_education-au", version } })).status).toBe(409);
    expect((await f.session.request(profilePath, "PATCH", { ...reviewed, starter_template: { id: "higher_education-gb", version: 99 } })).status).toBe(409);
    const saved = await f.session.json<WorkspaceResponse>(profilePath, "PATCH", reviewed);
    expect(saved.first_setup).toMatchObject({ status: "complete", revision: 1, locale: null, terminology: { teaching_group: "Seminar" },
      starter_template: { id: "higher_education-gb", version, terminology: { subject: "Module", teaching_group: "Section" } } });
    const preferences = `/api/v1/schools/${f.id}/institution-setup/preferences/`;
    expect(await f.session.json(preferences)).toMatchObject({ locale: "en-GB", locale_source: "country_default" });
    expect((await f.session.json<WorkspaceResponse>(profilePath, "PATCH", reviewed)).first_setup_receipt).toMatchObject({ revision: 1, replayed: true });
    const { starter_template: _oldTemplate, ...legacy } = reviewed; void _oldTemplate;
    const update = { ...legacy, request_id: randomUUID(), expected_revision: 1, profile: { ...legacy.profile, locale: "en-AU" } };
    expect((await f.session.json<WorkspaceResponse>(profilePath, "PATCH", update)).first_setup.starter_template).toEqual(saved.first_setup.starter_template);
    const returning = app.session();
    await returning.login(f.email, password, f.id);
    expect(await returning.json(preferences)).toMatchObject({ locale: "en-AU", locale_source: "explicit",
      terminology: { teaching_group: "Seminar" }, starter_template: saved.first_setup.starter_template });
    const apply = { ...update, expected_revision: 2, request_id: randomUUID(), starter_template: { id: "higher_education-au", version } };
    expect((await returning.json<WorkspaceResponse>(profilePath, "PATCH", apply)).first_setup.starter_template)
      .toMatchObject({ id: "higher_education-au", terminology: { subject: "Unit" } });
    expect(await returning.json(preferences)).toMatchObject({ locale: "en-AU", terminology: { teaching_group: "Seminar" },
      starter_template: { id: "higher_education-au", terminology: { subject: "Unit" } } });
    expect((await f.session.json<WorkspaceResponse>(profilePath, "PATCH", reviewed)).first_setup_receipt).toMatchObject({ revision: 1, replayed: true });
  }, 30_000);

  it("keeps existing campus timezone authority and rejects cross-workspace edits", async () => {
    const first = await founder(), other = await founder();
    await first.session.json(workspacePath, "POST", { timezone: "UTC" });
    const london = await first.session.json<{ id: string; revision: number }>(`/api/v1/schools/${first.id}/institution-setup/campuses/`, "POST", {
      name: "London campus", code: "LON", campus_type: "main", timezone: "Europe/London",
    });
    const setup: SaveInstitutionFirstSetup = {
      request_id: randomUUID(), workspace_id: first.id, action: "complete", expected_revision: 0,
      profile: { ...defaults, delivery: "physical", campus_id: london.id, confirmed_timezone: "America/New_York" },
    };
    expect((await other.session.request(profilePath, "PATCH", setup)).status).toBe(403);
    expect((await first.session.request(profilePath, "PATCH", setup)).status).toBe(409);
    expect((await first.session.request(profilePath, "PATCH", {
      ...setup, profile: { ...setup.profile, country_code: "GB", subdivision_code: "IN-MH" },
    })).status).toBe(400);
    expect((await first.session.request(profilePath, "PATCH", {
      ...setup, profile: { ...setup.profile, confirmed_timezone: "+00:00" },
    })).status).toBe(400);
    const saved = await first.session.json<WorkspaceResponse>(profilePath, "PATCH", {
      ...setup, profile: { ...setup.profile, confirmed_timezone: "Europe/London" },
    });
    expect(saved.first_setup).toMatchObject({ campus_id: london.id, clock_confirmed: true, confirmed_timezone: "Europe/London" });
    expect(saved.workspace.timezone).toBe("UTC");
    const campusPath = `/api/v1/schools/${first.id}/institution-setup/campuses/${london.id}/`;
    const edit = { name: "London campus renamed", code: "LON", campus_type: "main", expected_revision: london.revision };
    const renamed = await first.session.json<{ name: string; timezone: string }>(campusPath, "PATCH", edit);
    expect(renamed).toMatchObject({ name: edit.name, timezone: "Europe/London" });
    expect((await first.session.request(campusPath, "PATCH", edit)).status).toBe(409);
    const site = await db.selectFrom("institution_campuses").select("timezone").where("id", "=", london.id).executeTakeFirstOrThrow();
    expect(site.timezone).toBe("Europe/London");
    const inherited = await first.session.json<{ timezone: string }>(`/api/v1/schools/${first.id}/institution-setup/campuses/`, "POST", {
      name: "London branch", code: "LON-BR", campus_type: "branch", parent_campus_id: london.id,
    });
    expect(inherited.timezone).toBe("Europe/London");
    const institutionClock = await first.session.json<{ timezone: string }>(`/api/v1/schools/${first.id}/institution-setup/campuses/`, "POST", {
      name: "Independent branch", code: "IND-BR", campus_type: "branch",
    });
    expect(institutionClock.timezone).toBe("UTC");

  }, 30_000);

  it("keeps an implicit academic year from overlapping until a separate calendar can be selected", async () => {
    const f = await founder();
    const year = new Date().getUTCFullYear() + 2;
    const prepare = (label: number, starts: string, ends: string) => ({
      school_id: f.id,
      idempotency_key: randomUUID(),
      academic_year: String(label),
      terms: [{ name: "Semester 1", starts_on: starts, ends_on: ends }],
    });
    const path = "/api/v1/schedule-planning/years";
    const original = prepare(year, `${year}-01-10`, `${year}-06-20`);
    await f.session.json(path, "POST", original);
    const overlapping = prepare(year + 1, `${year}-02-01`, `${year}-07-20`);
    const conflict = await f.session.request(path, "POST", overlapping);
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).toContain("These dates overlap an existing academic year.");
    const periods = await db.selectFrom("academic_terms").select(["academic_year", "name"])
      .where("school_id", "=", f.id).execute();
    expect(periods).toEqual([{ academic_year: String(year), name: "Semester 1" }]);
  }, 30_000);

  it("rejects new unknown countries, keeps existing codes on unrelated edits and does not copy them to a new site", async () => {
    const f = await founder(["gate"]);
    const save = (country_code: string, expected_revision: number, request_id = randomUUID()) => ({
      request_id, workspace_id: f.id, action: "complete",
      expected_revision, profile: { ...defaults, country_code, delivery: "physical", confirmed_timezone: "Pacific/Auckland",
        display_name: "Legacy geography example" },
    });
    const prefs = `/api/v1/schools/${f.id}/institution-setup/preferences/`;
    const campuses = `/api/v1/schools/${f.id}/institution-setup/campuses/`;
    const gate = `/api/v1/schools/${f.id}/get-started/gate/`;
    expect((await f.session.request(profilePath, "PATCH", save("ZZ", 0))).status).toBe(400);
    expect(await f.session.json(workspacePath)).toMatchObject({ first_setup: { revision: 0 } });

    const valid = save("NZ", 0);
    expect(await f.session.json(profilePath, "PATCH", valid)).toMatchObject({ first_setup: { revision: 1, country_code: "NZ" } });
    await sql`UPDATE progressive_onboarding_workspaces
      SET first_setup_config=jsonb_set(first_setup_config,'{country_code}','"ZZ"'::jsonb)
      WHERE school_id=${f.id}::uuid`.execute(db);
    expect(await f.session.json(prefs)).toMatchObject({ locale: null, locale_source: "app_default" });
    expect((await f.session.request(profilePath, "PATCH", save("QQ", 1))).status).toBe(400);
    const retained = save("ZZ", 1);
    expect(await f.session.json(profilePath, "PATCH", retained)).toMatchObject({ first_setup: { revision: 2, country_code: "ZZ" } });
    expect(await f.session.json(profilePath, "PATCH", retained)).toMatchObject({
      first_setup_receipt: { request_id: retained.request_id, revision: 2, replayed: true },
    });
    const site = { name: "Northern workshop", code: "NORTH", campus_type: "branch", timezone: "Pacific/Auckland" };
    expect((await f.session.request(campuses, "POST", { ...site, country_code: "ZZ" })).status).toBe(400);
    const created = await f.session.json<{ resources: { campus_id: string } }>(gate, "POST", {
      gate_name: "Reception", operator: { kind: "current_user", confirm: true },
    });
    expect(await db.selectFrom("institution_campuses").select(["country_code", "timezone"])
      .where("id", "=", created.resources.campus_id).executeTakeFirstOrThrow()).toEqual({ country_code: null, timezone: "Pacific/Auckland" });

    const branch = await f.session.json<{ id: string; revision: number }>(campuses, "POST", { ...site, country_code: "AU" });
    const legacy = await db.updateTable("institution_campuses").set({ country_code: "ZZ" })
      .where("id", "=", branch.id).returning("revision").executeTakeFirstOrThrow();
    const branchPath = campuses + branch.id + "/";
    expect((await f.session.request(branchPath, "PATCH", { ...site, country_code: "QQ", expected_revision: legacy.revision })).status).toBe(400);
    const edited = await f.session.json<{ revision: number }>(branchPath, "PATCH", {
      ...site, name: "Northern workshop annex", expected_revision: legacy.revision,
    });
    expect(edited).toMatchObject({ country_code: "ZZ", name: "Northern workshop annex" });
    const retainedSite = await f.session.json<{ revision: number }>(branchPath, "PATCH", {
      ...site, country_code: "ZZ", expected_revision: edited.revision,
    });
    expect(retainedSite).toMatchObject({ country_code: "ZZ" });
    expect(await f.session.json(branchPath, "PATCH", { ...site, country_code: "NZ", expected_revision: retainedSite.revision }))
      .toMatchObject({ country_code: "NZ", timezone: "Pacific/Auckland" });
    expect(await f.session.json(profilePath, "PATCH", save("NZ", 2))).toMatchObject({ first_setup: { country_code: "NZ" } });
    expect(await f.session.json(prefs)).toMatchObject({ locale: "en-NZ", locale_source: "country_default" });
  }, 30_000);

  it("lets Gate continue after an explicit skip once the first physical clock is confirmed", async () => {
    const f = await founder(["gate"]);
    const gatePath = `/api/v1/schools/${f.id}/get-started/gate/`;
    const payload = { gate_name: "Reception", operator: { kind: "current_user", confirm: true } };
    const skipped = await f.session.json<WorkspaceResponse>(profilePath, "PATCH", {
      request_id: randomUUID(), workspace_id: f.id, action: "skip", expected_revision: 0,
      profile: { ...defaults, display_name: "Unsaved location" },
    });
    expect(skipped.first_setup).toMatchObject({ status: "skipped", offer_onboarding: false, clock_confirmed: false, draft_display_name: null });
    expect(skipped.workspace.display_name).toBe("Your campus");
    expect(await f.session.json(`/api/v1/schools/${f.id}/get-started/`)).toMatchObject({
      first_gate_clock: { state: "confirmation_required", destination: "/more/setup/institution?view=settings" },
    });
    expect((await f.session.request(gatePath, "POST", payload)).status).toBe(400);
    await f.session.json(profilePath, "PATCH", {
      request_id: randomUUID(), workspace_id: f.id, action: "complete", expected_revision: 1,
      profile: { ...defaults, country_code: "NZ", delivery: "physical", confirmed_timezone: "Pacific/Auckland" },
    });
    const localDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit" }).format();
    const before = localDate();
    const created = await f.session.json<{ status: string; resources: { campus_id: string; operator_assignment_id: string } }>(gatePath, "POST", payload);
    expect(created.status).toBe("working");
    const site = await db.selectFrom("institution_campuses").select(["timezone", "country_code"])
      .where("id", "=", created.resources.campus_id).executeTakeFirstOrThrow();
    expect(site).toEqual({ timezone: "Pacific/Auckland", country_code: "NZ" });
    const appointment = await db.selectFrom("staff_responsibility_assignments").select("starts_on")
      .where("id", "=", created.resources.operator_assignment_id).executeTakeFirstOrThrow();
    expect([before, localDate()]).toContain(appointment.starts_on);
  }, 30_000);
});
