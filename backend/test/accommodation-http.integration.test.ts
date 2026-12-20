import { randomUUID } from "node:crypto";
import { Kysely, PostgresDialect } from "kysely";
import { Pool, types } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import {
  academicScaffoldingCounts,
  createLearningOfferingFixture,
} from "./learning-offerings.test-support.js";
import {
  IsolatedAppHttp,
  type IsolatedHttpSession,
} from "./isolated-app-http.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const source = enabled
  ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL)
  : "postgresql://invalid.invalid/accommodation_http_unused_test";
types.setTypeParser(1082, (value) => value);
const db = new Kysely<Database>({
  dialect: new PostgresDialect({
    pool: new Pool({ connectionString: source, max: 3 }),
  }),
}) as DatabaseService;
const app = new IsolatedAppHttp();
interface Ref {
  id: string;
  revision: number;
}
interface Stay extends Ref {
  state: string;
  accepted_at: string | null;
  actual_move_in_at: string | null;
  actual_move_out_at: string | null;
  access_settled: boolean;
  history: Array<{ id: string; action: string }>;
}
interface Loan extends Ref {
  parts: Array<{ id: string; kind: string }>;
}
interface Manifest {
  areas: Array<{ key: string }>;
  work: {
    items: Array<{
      direction: string;
      href: string;
      source?: { kind: string; id: string };
    }>;
  };
}
const command = (expected_revision = 0) => ({
  command_id: randomUUID(),
  expected_revision,
});
const work = async (session: IsolatedHttpSession, id: string) =>
  (await session.json<Manifest>("/api/v1/workspace/")).work.items.filter(
    (item) => item.href === `/areas/accommodation?stay_id=${id}`,
  );

describe.runIf(enabled)(
  "Accommodation through the ordinary compiled authenticated application",
  () => {
    beforeAll(() => app.start(source, process.env.ACCOMMODATION_HTTP_COMPILED_ROOT ? { compiledRoot: process.env.ACCOMMODATION_HTTP_COMPILED_ROOT } : {}), 30_000);
    afterAll(async () => {
      await app.stop();
      await db.destroy();
    }, 10_000);
    it("builds canonical hostel/room context, respects resident consent and settles real temporary-key custody independently", async () => {
      process.env.INVITATION_EMAIL_ENABLED = "false";
      const f = await createLearningOfferingFixture(db),
        password = `Fictional-Accommodation-${randomUUID()}!`;
      await db
        .updateTable("users")
        .set({ password_hash: await hashPassword(password) })
        .where("id", "in", [
          f.owner.id,
          f.learner.actor.id,
          f.secondLearner.actor.id,
        ])
        .execute();
      const owner = app.session(),
        resident = app.session(),
        other = app.session();
      for (const [session, actor] of [
        [owner, f.owner],
        [resident, f.learner.actor],
        [other, f.secondLearner.actor],
      ] as const)
        await session.login(actor.email, password, f.schoolId);
      const academicBefore = await academicScaffoldingCounts(db, f.schoolId);
      const identity = await db.transaction().execute((tx) =>
        f.core.resolveAccountEndpoint(tx, {
          school_id: f.schoolId,
          user_id: f.owner.id,
          at: new Date().toISOString(),
        }),
      );
      const base = `/api/v1/schools/${f.schoolId}/facilities/accommodation`,
        topology = `/api/v1/schools/${f.schoolId}/institution-setup`;
      expect((await app.session().request(`${base}/workspace`)).status).toBe(
        401,
      );
      await owner.json("/api/v1/onboarding/goals/", "PUT", {
        goals: ["accommodation"],
      });
      const campusCode = `QA-${randomUUID().slice(0, 8)}`;
      const campus = await owner.json<Ref>(`${topology}/campuses/`, "POST", {
        name: "Fictional Riverview campus",
        code: campusCode,
        campus_type: "main",
        is_primary: true,
        timezone: "Pacific/Honolulu",
      });
      const rules = { minimum_age: 14, maximum_age: 18, gender_rule: 'Review the approved residence list', house_rule: 'Maple House' };
      const hostelFields = {
        campus_id: campus.id,
        name: "Fictional Maple hostel",
        code: "MAPLE",
        kind: "hostel",
        is_bookable: false,
      };
      const hostel = await owner.json<Ref>(`${topology}/spaces/`, "POST", { ...hostelFields, hostel_eligibility: rules });
      const space = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        campus_id: campus.id,
        parent_space_id: hostel.id,
        name: "Fictional Room 102",
        code: "MAPLE-102",
        kind: "residential_room",
        is_bookable: false,
      });
      await db.insertInto("campus_spaces").values(Array.from({ length: 27 }, (_, i) => ({
        school_id: f.schoolId, campus_id: campus.id, parent_space_id: null,
        name: `A classroom ${i}`, code: `DISTRACTOR-${i}`, kind: "classroom" as const, capacity: 24,
        created_by: f.owner.id, updated_by: f.owner.id, attributes: {},
      }))).execute();
      const school = await db.selectFrom('schools').select('timezone').where('id', '=', f.schoolId).executeTakeFirstOrThrow();
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: school.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      await f.create({ starts_on: today });
      const learner = f.learner;
      const picker = `${base}/options?`;
      expect(await owner.json(picker + "space_scope=residential_room")).toMatchObject({
        spaces: [{ id: space.id, kind: "residential_room", label: "Fictional Riverview campus › Fictional Maple hostel › Fictional Room 102 (MAPLE-102)" }],
        spaces_has_more: false,
      });
      expect(await resident.json(picker + "space_scope=residential_room")).toMatchObject({ spaces: [] });
      expect(await owner.json(picker + "space_scope=residential_room&space_id=" + hostel.id)).toMatchObject({
        spaces: [expect.objectContaining({ id: space.id })],
      });
      const filtered = await owner.json<{ people: Ref[] }>(picker + "people_scope=resident&person_id=" + identity.person_id);
      expect(filtered.people.map(person => person.id).sort()).toEqual([learner.id, f.secondLearner.id].sort());
      expect((await owner.json<{ people: Ref[] }>(picker + "person_id=" + identity.person_id)).people)
        .toContainEqual(expect.objectContaining({ id: identity.person_id }));
      const typeInput = {
        ...command(),
        name: "Fictional single room",
        default_capacity: 1,
        allocation_mode: "whole_room",
      };
      expect(
        (await resident.request(`${base}/room-types`, "POST", typeInput))
          .status,
      ).toBe(403);
      expect(
        (await owner.request(`${base}/room-types`, "POST", typeInput, false))
          .status,
      ).toBe(403);
      const type = await owner.json<Ref>(
        `${base}/room-types`,
        "POST",
        typeInput,
      );
      const room = await owner.json<Ref>(`${base}/rooms`, "POST", {
        ...command(),
        space_id: space.id,
        room_type_id: type.id,
        sleeping_capacity: 1,
        allocation_mode: "whole_room",
      });
      expect(await owner.json(picker + "space_scope=residential_room&space_id=" + space.id))
        .toMatchObject({ spaces: [] });
      const branch = await owner.json<Ref>(`${topology}/campuses/`, "POST", {
        name: "Fictional Ridge branch", code: "RIDGE", campus_type: "branch", timezone: "UTC",
      });
      const branchHostel = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        ...hostelFields, campus_id: branch.id,
      });
      const branchSpace = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        campus_id: branch.id, parent_space_id: branchHostel.id, name: "Fictional Room 102",
        code: "RIDGE-102", kind: "residential_room",
      });
      const branchLabel = "Fictional Ridge branch › Fictional Maple hostel › Fictional Room 102 (RIDGE-102)";
      expect(await owner.json(picker + "space_scope=residential_room&search=RIDGE-102"))
        .toMatchObject({ spaces: [{ id: branchSpace.id, label: branchLabel }] });
      const branchRoom = await owner.json<Ref>(`${base}/rooms`, "POST", {
        ...command(), space_id: branchSpace.id, room_type_id: type.id, sleeping_capacity: 2, allocation_mode: "shared",
      });
      const bedType = await owner.json<Ref>(`${topology}/resource-types/`, "POST", {
        name: "Fictional bed", code: "BED-FURNISHING", category: "furniture", tracking_mode: "individual", unit_label: "bed",
      });
      const bed = await owner.json<Ref>(`${topology}/assets/`, "POST", {
        resource_type_id: bedType.id, campus_id: branch.id, space_id: branchSpace.id, name: "Fictional twin bed", asset_tag: "RIDGE-BED-01",
      });
      expect(await owner.json(picker + "search=Fictional%20Room%20102")).toMatchObject({ rooms: [
        { id: branchRoom.id, location_label: branchLabel, timezone: "UTC" },
        { id: room.id, timezone: "Pacific/Honolulu", location_label: "Fictional Riverview campus › Fictional Maple hostel › Fictional Room 102 (MAPLE-102)" },
      ] });
      const roomList = `${base}/workspace?view=rooms`;
      const nameQuery = '&search=Fictional%20Room%20102';
      expect(await owner.json(roomList + '&state=active' + nameQuery)).toMatchObject({
        rooms: [{ id: branchRoom.id }, { id: room.id }], pagination: { total: 2 },
      });
      expect(await owner.json(roomList + '&state=active&search=RIDGE-102')).toMatchObject({
        rooms: [{ id: branchRoom.id, location_label: branchLabel }], pagination: { total: 1 },
      });
      const bedChoice = { id: bed.id, label: "Fictional Ridge branch › Fictional Maple hostel › Fictional Room 102 › Fictional twin bed · RIDGE-BED-01" };
      expect(await owner.json(picker + "room_id=" + branchRoom.id + "&search=Ridge%20branch")).toMatchObject({ holdings: [bedChoice] });
      expect(await owner.json(picker + "room_id=" + room.id + "&search=RIDGE-BED-01")).toMatchObject({ holdings: [] });
      expect(await owner.json(picker + "room_id=" + branchRoom.id + "&search=absent&holding_id=" + bed.id)).toMatchObject({ holdings: [bedChoice] });
      await owner.json(`${base}/rooms`, "POST", {
        ...command(branchRoom.revision), id: branchRoom.id, space_id: branchSpace.id, room_type_id: type.id,
        sleeping_capacity: 2, allocation_mode: "shared", active: false, reason: "Closed for fictional work",
      });
      expect(await owner.json(roomList + '&state=closed' + nameQuery)).toMatchObject({
        rooms: [{ id: branchRoom.id, active: false }], pagination: { total: 1 },
      });
      expect(await owner.json(roomList + '&state=active' + nameQuery)).toMatchObject({
        rooms: [{ id: room.id, active: true }], pagination: { total: 1 },
      });
      expect(await owner.json(roomList + '&state=closed' + nameQuery + '&page=2')).toMatchObject({
        rooms: [], pagination: { total: 1, page: 2 },
      });
      expect(await owner.json(roomList + '&state=all' + nameQuery)).toMatchObject({
        rooms: [{ id: branchRoom.id }, { id: room.id }], pagination: { total: 2 },
      });
      expect(await resident.json(roomList + '&state=all&search=RIDGE-102')).toMatchObject({
        rooms: [], pagination: { total: 0 },
      });
      const sharedRoomSpace = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        campus_id: campus.id, parent_space_id: hostel.id, name: "Shared room", code: "MAPLE-SHARED",
        kind: "residential_room", is_bookable: false,
      });
      const batch = {
        ...command(), space_id: sharedRoomSpace.id, room_type_id: type.id, sleeping_capacity: 4,
        allocation_mode: "shared", generate_named_beds: true,
      };
      expect((await owner.request(`${base}/rooms`, "POST", { ...batch, allocation_mode: "whole_room" })).status).toBe(400);
      expect((await owner.request(`${base}/rooms`, "POST", { ...batch, sleeping_capacity: 27 })).status).toBe(400);
      expect((await resident.request(`${base}/rooms`, "POST", batch)).status).toBe(403);
      const generated = await owner.json<Ref & { places: Array<{ id: string; label: string; holding: unknown }> }>(
        `${base}/rooms`, "POST", batch,
      );
      expect(generated.places.map(place => [place.label, place.holding])).toEqual(
        ["Bed A", "Bed B", "Bed C", "Bed D"].map(label => [label, null]),
      );
      expect(new Set(generated.places.map(place => place.id)).size).toBe(4);
      expect(await owner.json(`${base}/rooms`, "POST", batch)).toEqual(generated);
      expect(await owner.json(`${base}/setup/confirmation?command_id=${batch.command_id}`))
        .toMatchObject({ state: "accepted", result: { id: generated.id, revision: 1, kind: "room" } });
      expect((await owner.request(`${base}/rooms`, "POST", { ...batch, sleeping_capacity: 5 })).status).toBe(409);
      expect((await owner.request(`${base}/rooms`, "POST", { ...batch, ...command(1), id: generated.id })).status).toBe(400);
      expect(await db.selectFrom("accommodation_places").select("id").where("school_id", "=", f.schoolId)
        .where("room_id", "=", generated.id).execute()).toHaveLength(4);
      const eastWing = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        campus_id: campus.id, parent_space_id: hostel.id, name: "East Wing", code: "EAST", kind: "wing",
      });
      const floor = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        campus_id: campus.id, parent_space_id: eastWing.id, name: "Floor 1", code: "EAST-F1", kind: "floor",
      });
      expect(await owner.json(`${topology}/spaces/${space.id}/`, "PATCH", {
        campus_id: campus.id, parent_space_id: floor.id, name: "Fictional Room 102", code: "MAPLE-102",
        kind: "residential_room", is_bookable: false, expected_revision: space.revision,
      })).toMatchObject({ id: space.id, parent_space_id: floor.id, revision: space.revision + 1 });
      expect(await db.selectFrom("accommodation_rooms").select(["id", "space_id", "active"])
        .where("id", "=", room.id).executeTakeFirstOrThrow()).toEqual({ id: room.id, space_id: space.id, active: true });
      const refreshed = await owner.json<{ location_path: Array<{ label: string }> }>(`${base}/rooms/${room.id}`);
      expect(refreshed.location_path.map(node => node.label)).toEqual([
        "Fictional Riverview campus", "Fictional Maple hostel", "East Wing", "Floor 1", "Fictional Room 102",
      ]);
      expect((await owner.request(`${topology}/spaces/${space.id}/`, "PATCH", {
        campus_id: campus.id, parent_space_id: floor.id, name: "Fictional Room 102", code: "MAPLE-102",
        kind: "residential_room", status: "inactive", is_bookable: false, expected_revision: space.revision + 1,
      })).status).toBe(422);

      expect(await owner.json(`${base}/options?room_id=${room.id}`)).toMatchObject({ hostel_eligibility: [{ ...rules, hostel_id: hostel.id, revision: hostel.revision }] });
      expect((await resident.request(`${topology}/spaces/${hostel.id}/`, "PATCH", { ...hostelFields, hostel_eligibility: null,
        expected_revision: hostel.revision })).status).toBe(403);
      const currentHostel = await owner.json<Ref>(`${topology}/spaces/${hostel.id}/`, "PATCH", {
        ...hostelFields, hostel_eligibility: { ...rules, maximum_age: 19 }, expected_revision: hostel.revision,
      });
      const reviewed = [{ hostel_id: hostel.id, revision: currentHostel.revision }];
      const offer = {
        ...command(),
        resident_person_id: f.learner.id,
        room_id: room.id,
        coordinator_person_id: identity.person_id,
        recorder_person_id: identity.person_id,
        starts_at: new Date(Date.now() - 1000).toISOString(),
        ends_at: new Date(Date.now() + 86_400_000).toISOString(),
        expected_room_timezone: "Pacific/Honolulu",
        access_mode: "tracked_required",
        instructions: "PRIVATE fictional desk instructions",
        hostel_eligibility_review: reviewed,
      };
      expect((await owner.request(`${base}/stays`, "POST", { ...offer, expected_room_timezone: "UTC" })).status).toBe(422);
      expect((await owner.request(`${base}/stays`, "POST", { ...offer, hostel_eligibility_review: undefined })).status).toBe(422);
      expect((await owner.request(`${base}/stays`, "POST", { ...offer, hostel_eligibility_review: [{ hostel_id: hostel.id, revision: hostel.revision }] })).status).toBe(422);
      expect((await owner.request(`${base}/stays`, "POST", { ...offer, hostel_eligibility_review: [{ hostel_id: floor.id, revision: currentHostel.revision }] })).status).toBe(422);
      expect(await db.selectFrom('accommodation_stays').select('id').where('id', '=', offer.command_id).execute()).toEqual([]);
      let stay = await owner.json<Stay>(`${base}/stays`, "POST", offer);
      expect(stay).toMatchObject({
        id: offer.command_id,
        state: "offered",
        room_timezone: "Pacific/Honolulu",
        planned_starts_at: offer.starts_at,
        planned_ends_at: offer.ends_at,
        revision: 1,
        actual_move_in_at: null,
        history: [{ action: 'offered', note: 'The arranging user confirmed the resident meets the current hostel eligibility rules.' }],
      });
      expect(await owner.json(`${base}/stays`, "POST", offer)).toMatchObject({
        id: stay.id,
        revision: 1,
      });
      await owner.json(`${topology}/spaces/${hostel.id}/`, "PATCH", { ...hostelFields, hostel_eligibility: null, expected_revision: currentHostel.revision });
      await owner.json(`${topology}/campuses/${campus.id}/`, "PATCH", {
        expected_revision: campus.revision, timezone: "Pacific/Auckland",
        name: "Fictional Riverview campus", campus_type: "main", is_primary: true,
        code: campusCode,
      });
      expect(await owner.json(`${base}/rooms/${room.id}`)).toMatchObject({ timezone: "Pacific/Auckland" });
      expect(await owner.json(`${base}/stays`, "POST", offer)).toMatchObject({ id: stay.id, revision: 1 });
      expect(
        (
          await owner.request(`${base}/stays`, "POST", {
            ...offer,
            instructions: "Changed commitment",
          })
        ).status,
      ).toBe(409);
      const path = `${base}/stays/${stay.id}`;
      const stayLocation = "Fictional Riverview campus › Fictional Maple hostel › East Wing › Floor 1 › Fictional Room 102 (MAPLE-102)";
      expect(await resident.json(path)).toMatchObject({room:{id:room.id,label:"Fictional Room 102"},room_location_label:stayLocation,room_timezone:"Pacific/Honolulu",planned_starts_at:offer.starts_at,planned_ends_at:offer.ends_at});
      const stayList = `${base}/workspace?view=stays&state=active&search=`;
      expect(await resident.json(stayList + 'East%20Wing')).toMatchObject({
        stays: [{id:stay.id,room_location_label:stayLocation}],pagination:{total:1},
      });
      expect(await resident.json(stayList + 'MAPLE-102&page=2')).toMatchObject({stays:[],pagination:{total:1,page:2}});
      expect(await other.json(stayList + 'East%20Wing')).toMatchObject({stays:[],pagination:{total:0}});
      expect((await other.request(path)).status).toBe(403);
      expect(await work(resident, stay.id)).toMatchObject([
        { direction: "needs_me" },
      ]);
      expect(JSON.stringify(await work(resident, stay.id))).not.toContain(
        "PRIVATE fictional",
      );
      const act = async (
        session: IsolatedHttpSession,
        action: string,
        extra: Record<string, unknown> = {},
      ) => {
        stay = await session.json<Stay>(`${path}/actions`, "POST", {
          ...command(stay.revision),
          action,
          ...extra,
        });
      };
      expect(
        (
          await owner.request(`${path}/actions`, "POST", {
            ...command(stay.revision),
            action: "accept",
          })
        ).status,
      ).toBe(403);
      await act(resident, "accept");
      const noticesForStay = async (session: IsolatedHttpSession) => (await session.json<{ results: { link: string; title: string; body: string }[] }>("/api/v1/notifications/")).results.filter(row => new URL(row.link, "https://test.invalid").searchParams.get("stay_id") === stay.id);
      expect(await noticesForStay(owner)).toEqual([expect.objectContaining({ title: "Accommodation stay accepted" })]);
      expect(await noticesForStay(other)).toEqual([]);
      expect(stay).toMatchObject({
        state: "accepted",
        actual_move_in_at: null,
      });
      const move = command(stay.revision);
      stay = await owner.json<Stay>(`${path}/actions`, "POST", {
        ...move,
        action: "move_in",
        observed_at: new Date().toISOString(),
      });
      expect(stay.actual_move_in_at).not.toBeNull();
      expect(await noticesForStay(resident)).toEqual([expect.objectContaining({ title: "Accommodation move-in recorded" })]);
      expect(
        await owner.json(`${path}/confirmation?command_id=${move.command_id}`),
      ).toMatchObject({
        state: "accepted",
        result: { id: stay.id, revision: stay.revision },
      });
      const resources = `/api/v1/schools/${f.schoolId}/resources`;
      const key = await owner.json<Ref>(`${resources}/items`, "POST", {
        command_id: randomUUID(),
        campus_id: campus.id,
        name: "Fictional temporary room key",
        asset_tag: `KEY-${randomUUID().slice(0, 8)}`,
      });
      const standby = await owner.json<Ref>(`${resources}/items`, "POST", {
        command_id: randomUUID(), campus_id: campus.id, name: "Fictional spare key", asset_tag: `KEY-${randomUUID().slice(0, 8)}`,
      });
      expect(await owner.json(path)).toMatchObject({ can_issue_access: true, pending_access_loan: null });
      expect(await resident.json(path)).toMatchObject({ can_issue_access: false });
      const issue = {
        ...command(),
        holding_id: key.id,
        borrower_person_id: f.learner.id,
        due_at: offer.ends_at,
        custody_confirmed: true,
        custody_purpose:
          "Fictional temporary access item actually issued at the desk.",
        accommodation_source: { stay_id: stay.id, revision: stay.revision },
      };
      expect((await other.request(`${resources}/loans`, "POST", issue)).status).toBe(403);
      expect((await owner.request(`${resources}/loans`, "POST", {
        ...issue, ...command(), accommodation_source: { stay_id: stay.id, revision: stay.revision - 1 },
      })).status).toBe(422);
      expect((await owner.request(`${resources}/loans`, "POST", {
        ...issue, ...command(), borrower_person_id: f.secondLearner.id,
      })).status).toBe(422);
      let loan = await owner.json<Loan>(`${resources}/loans`, "POST", issue);
      expect(await owner.json(`${resources}/loans`, "POST", issue)).toMatchObject({ id: loan.id, revision: 1 });
      expect((await owner.request(`${resources}/loans`, "POST", { ...issue, ...command(), holding_id: standby.id })).status).toBe(422);
      expect(await owner.json(path)).toMatchObject({
        revision: stay.revision, pending_access_loan: { loan_id: loan.id, item: { label: "Fictional temporary room key" } },
        access_loans: [], access_settled: false, can_issue_access: false,
      });
      stay = await owner.json<Stay>(`${path}/access-loans`, "POST", {
        ...command(stay.revision),
        loan_id: loan.id,
        return_required: true,
      });
      expect(stay).toMatchObject({ pending_access_loan: null, access_loans: [{ loan_id: loan.id, return_required: true }] });
      expect(stay.access_settled).toBe(false);
      await act(owner, "move_out", {
        observed_at: new Date().toISOString(),
        destination_note: "Fictional original room after repair check",
      });
      expect(stay.actual_move_out_at).not.toBeNull();
      expect(await noticesForStay(resident)).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Accommodation move-out recorded" })]));
      expect(stay.access_settled).toBe(false);
      const mistakenDeparture = stay.history.find(
        (receipt) => receipt.action === "moved_out",
      )!;
      await act(owner, "correct_move", {
        movement: "move_out",
        retract: true,
        supersedes_receipt_id: mistakenDeparture.id,
        note: "Fictional desk entry was mistaken; resident has not yet left.",
      });
      expect(stay.actual_move_out_at).toBeNull();
      expect(stay.access_settled).toBe(false);
      await act(owner, "move_out", {
        observed_at: new Date().toISOString(),
        destination_note: "Fictional original room after the actual move",
      });
      expect(
        (
          await owner.request(`${path}/actions`, "POST", {
            ...command(stay.revision),
            action: "close",
          })
        ).status,
      ).toBe(422);
      const part = loan.parts.find((item) => item.kind === "item")!;
      loan = await owner.json<Loan>(
        `${resources}/loans/${loan.id}/returns`,
        "POST",
        {
          ...command(loan.revision),
          observed_at: new Date().toISOString(),
          reason: "Fictional temporary key physically returned to desk",
          parts: [{ part_id: part.id, quantity: 1, condition: "usable" }],
        },
      );
      stay = await resident.json<Stay>(path);
      expect(stay.access_settled).toBe(true);
      await act(owner, "close");
      expect(stay.state).toBe("closed");
      expect(await work(owner, stay.id)).toEqual([]);
      expect(await work(resident, stay.id)).toEqual([]);
      expect(
        (await owner.json<Manifest>("/api/v1/workspace/")).areas,
      ).toContainEqual(expect.objectContaining({ key: "accommodation" }));
      expect(await academicScaffoldingCounts(db, f.schoolId)).toEqual(academicBefore);
      await db
        .updateTable("school_memberships")
        .set({ is_active: false })
        .where("school_id", "=", f.schoolId)
        .where("user_id", "=", f.learner.actor.id)
        .execute();
      expect((await resident.request(path)).status).toBe(403);
    }, 120_000);

    it("assigns a room directly without a resident-decision task, and clears movement work after actual check-in", async () => {
      const f = await createLearningOfferingFixture(db),
        password = `Fictional-Direct-Room-${randomUUID()}!`;
      await db.updateTable("users").set({ password_hash: await hashPassword(password) }).where("id", "in", [f.owner.id, f.learner.actor.id]).execute();
      const owner = app.session(), resident = app.session();
      await owner.login(f.owner.email, password, f.schoolId);
      await resident.login(f.learner.actor.email, password, f.schoolId);
      const identity = await db.transaction().execute((tx) => f.core.resolveAccountEndpoint(tx, {
        school_id: f.schoolId, user_id: f.owner.id, at: new Date().toISOString(),
      }));
      const base = `/api/v1/schools/${f.schoolId}/facilities/accommodation`,
        topology = `/api/v1/schools/${f.schoolId}/institution-setup`;
      const campus = await owner.json<Ref>(`${topology}/campuses/`, "POST", {
        name: "Fictional direct-allocation campus", code: `DIRECT-${randomUUID().slice(0, 8)}`,
        campus_type: "main", is_primary: true, timezone: "UTC",
      });
      const space = await owner.json<Ref>(`${topology}/spaces/`, "POST", {
        campus_id: campus.id, name: "Fictional Room 203", code: "ROOM-203",
        kind: "residential_room", is_bookable: false,
      });
      const type = await owner.json<Ref>(`${base}/room-types`, "POST", {
        ...command(), name: "Fictional single allocation", default_capacity: 1, allocation_mode: "whole_room",
      });
      const room = await owner.json<Ref>(`${base}/rooms`, "POST", {
        ...command(), space_id: space.id, room_type_id: type.id, sleeping_capacity: 1, allocation_mode: "whole_room",
      });
      const allocation = {
        ...command(), arrangement_basis: "coordinator_allocation", resident_person_id: f.learner.id,
        room_id: room.id, coordinator_person_id: identity.person_id, recorder_person_id: identity.person_id,
        starts_at: new Date(Date.now() - 1000).toISOString(), ends_at: new Date(Date.now() + 86_400_000).toISOString(),
        access_mode: "no_tracked_item",
      };
      let stay = await owner.json<Stay>(`${base}/stays`, "POST", allocation);
      expect(stay).toMatchObject({ state: "accepted", arrangement_basis: "coordinator_allocation", revision: 1,
        actual_move_in_at: null, history: [{ action: "allocated", response: null, method: null }],
        allowed_actions: { record_response: false, change_end: true },
      });
      expect(await owner.json(`${base}/stays`, "POST", allocation)).toMatchObject({ id: stay.id, revision: 1 });
      // Allocation needs no resident decision. The resident may still truthfully
      // see that the recorder has not yet recorded the physical check-in.
      const residentBeforeCheckIn = await work(resident, stay.id);
      expect(residentBeforeCheckIn).toMatchObject([{ direction: "waiting" }]);
      expect(residentBeforeCheckIn.filter((item) => item.direction === "needs_me")).toEqual([]);
      const path = `${base}/stays/${stay.id}`;
      expect((await resident.request(`${path}/actions`, "POST", { ...command(1), action: "accept" })).status).toBe(422);
      stay = await owner.json<Stay>(`${path}/actions`, "POST", {
        ...command(1), action: "move_in", observed_at: new Date().toISOString(), method: "in_person",
      });
      expect(stay).toMatchObject({ actual_move_out_at: null, allowed_actions: { move_out: true } });
      expect(stay.actual_move_in_at).not.toBeNull();
      expect(await work(owner, stay.id)).toEqual([]);
      expect(await work(resident, stay.id)).toEqual([]);
      const completed = await owner.json<{ work: { completed: Array<{ id: string; status_label: string }> } }>("/api/v1/workspace/");
      expect(completed.work.completed).toContainEqual(expect.objectContaining({ id: `stay:${stay.id}:move-in-completed`, status_label: "Completed" }));
      const residentCompleted = await resident.json<{ work: { completed: Array<{ id: string }> } }>("/api/v1/workspace/");
      expect(residentCompleted.work.completed.map(item => item.id)).not.toContain(`stay:${stay.id}:move-in-completed`);
      stay = await owner.json<Stay>(`${path}/actions`, "POST", {
        ...command(stay.revision), action: "change_end", ends_at: new Date(Date.now() + 172_800_000).toISOString(),
        note: "Coordinator confirmed a revised planned end",
      });
      expect(stay).toMatchObject({ revision: 3, proposed_ends_at: null });
      expect(stay.history[0]).toMatchObject({ action: "end_changed", response: null });
      expect(await work(owner, stay.id)).toEqual([]);
    }, 45_000);
  },
);
