import { currentPersonRecipients } from "../../campus-model-core/human-agent-account-projections.js";
import { accommodationStayPresence } from "../../campus-model-core/workspace-operational-discovery.js";
import { includeCampusLocation } from '../../common/campus-location-filter.js';
import { placeDisplayCode, campusPlaceCaption, campusPlaceTrail } from '../../common/campus-place-trail.js';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { sql, type Selectable, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthUser } from "../../common/request.js";
import { executionNow } from "../../campus-model-core/execution-time.runtime.js";
import {
  lockCampusSpaceUse,
  assertSpaceCanBecomeResidential,
} from "../../common/campus-space-use.js";
import { DatabaseService } from "../../database/database.service.js";
import type { Database } from "../../database/types.js";
import { ResourceLoansService } from "../../resource-loans/resource-loans.service.js";
import { retainOperatingDestination } from "../../institution-onboarding/operating-resume.js";
import { institutionSchoolPermission } from "../../roles/authorization.js";
import { AccommodationAccess } from "./accommodation.access.js";
import { hostelEligibility } from './hostel-eligibility.js';
import {
  AccommodationModel,
  type AccommodationCoordinationReceipt,
} from "./accommodation.model.js";
import {
  accommodationType,
  accommodationRoom,
  accommodationPlace,
  accommodationOffer,
  accommodationAction,
  accommodationLoan,
  accommodationList,
  accommodationOptions,
  accommodationHref,
  type AccommodationWorkRecord,
} from "./accommodation.contracts.js";
import type {
  AccommodationStayTable,
  AccommodationRoomTable,
  AccommodationRoomTypeTable,
  AccommodationSetupReceiptTable,
  StayAction,
} from "./accommodation.types.js";
type Tx = Transaction<Database>;
type Stay = Selectable<AccommodationStayTable>;
type Room = Selectable<AccommodationRoomTable>;
const spaceCaption = campusPlaceCaption(sql`space.school_id`, sql`space.campus_id`, sql`space.id`, sql`campus.name`, sql`space.code`);
const holdingCaption = sql<string>`concat_ws(' › ',campus.name,
  ${campusPlaceTrail(sql`holding.school_id`, sql`holding.campus_id`, sql`holding.space_id`)},
  concat_ws(' · ',holding.name,holding.asset_tag))`;
type EndpointCache = Map<
  string,
  Promise<{ person_id: string; user_id: string } | null>
>;
const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();
function fail(message: string): never {
  throw new UnprocessableEntityException(message);
}
const nativeError = (error: unknown): never => {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error.code === "23514" || error.code === "23505")
  )
    throw new UnprocessableEntityException(
      "message" in error
        ? String(error.message)
        : "This arrangement conflicts with current accommodation records.",
    );
  throw error;
};
@Injectable()
export class AccommodationService {
  constructor(
    private readonly db: DatabaseService,
    private readonly access: AccommodationAccess,
    private readonly model: AccommodationModel,
    private readonly loans: ResourceLoansService,
  ) {}
  private async lock(tx: Tx, school: string) {
    await lockCampusSpaceUse(tx, school);
    await sql`SELECT set_config('thatcampus.accommodation_now',${executionNow().toISOString()},true)`.execute(
      tx,
    );
  }
  private async person(tx: Tx, school: string, id: string) {
    const row = (
      await sql<{
        id: string;
        first_name: string;
        last_name: string;
      }>`SELECT id,first_name,last_name FROM school_people WHERE school_id=${school}::uuid AND id=${id}::uuid AND retired_at IS NULL`.execute(
        tx,
      )
    ).rows[0];
    if (!row)
      throw new UnprocessableEntityException(
        "Choose a current person in this campus.",
      );
    return { id: row.id, label: `${row.first_name} ${row.last_name}`.trim() };
  }
  private async endpoint(
    tx: Tx,
    school: string,
    person: string,
    cache?: EndpointCache,
  ) {
    const key = `${school}:${person}`;
    if (cache?.has(key)) return cache.get(key)!;
    const pending = this.resolveEndpoint(tx, school, person);
    cache?.set(key, pending);
    return pending;
  }
  private async resolveEndpoint(tx: Tx, school: string, person: string) {
    const result = await this.access.identities.resolvePersonAgent(tx, {
      school_id: school,
      person_id: person,
      at: executionNow().toISOString(),
    });
    return result.acting
      ? { person_id: result.person_id, user_id: result.user_id }
      : null;
  }
  private participants(stay: Stay) {
    return [
      ...new Set([
        stay.resident_person_id,
        stay.coordinator_person_id,
        stay.recorder_person_id,
      ]),
    ];
  }
  private async stay(tx: Tx, school: string, id: string, lock = false) {
    let query = tx
      .selectFrom("accommodation_stays")
      .selectAll()
      .where("school_id", "=", school)
      .where("id", "=", id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row)
      throw new NotFoundException(
        "This stay is unavailable in the selected campus.",
      );
    return row;
  }
  private async roomIn(tx: Tx, school: string, id: string, lock = false) {
    let query = tx
      .selectFrom("accommodation_rooms")
      .selectAll()
      .where("school_id", "=", school)
      .where("id", "=", id);
    if (lock) query = query.forUpdate();
    const row = await query.executeTakeFirst();
    if (!row)
      throw new NotFoundException("This residential room is unavailable.");
    return row;
  }
  private async unavailable(tx: Tx, stay: Stay, cache?: EndpointCache) {
    return (
      !(await this.endpoint(
        tx,
        stay.school_id,
        stay.coordinator_person_id,
        cache,
      )) ||
      !(await this.endpoint(tx, stay.school_id, stay.recorder_person_id, cache))
    );
  }
  private async readable(tx: Tx, user: AuthUser, stay: Stay) {
    const actor = await this.access.campus(tx, user, stay.school_id),
      manager = await this.access.manages(tx, user, stay.school_id),
      participant = this.participants(stay).includes(actor.person_id),
      recovery = manager && !participant && (await this.unavailable(tx, stay));
    if (!participant && !recovery)
      throw new ForbiddenException(
        "This stay is private to its current resident and responsible people.",
      );
    return { actor, manager, participant, recovery };
  }
  private async audience(tx: Tx, stay: Stay) {
    const audience: string[] = [];
    for (const person of this.participants(stay)) {
      const endpoint = await this.endpoint(tx, stay.school_id, person);
      if (endpoint) audience.push(endpoint.user_id);
    }
    return [...new Set(audience)];
  }
  private async next(tx: Tx, stay: Stay, cache?: EndpointCache) {
    if (!["offered", "accepted"].includes(stay.state)) return null;
    if (stay.state === "offered" || stay.proposed_ends_at)
      return (
        (await this.endpoint(
          tx,
          stay.school_id,
          stay.resident_person_id,
          cache,
        )) ??
        (await this.endpoint(
          tx,
          stay.school_id,
          stay.coordinator_person_id,
          cache,
        ))
      );
    return this.endpoint(
      tx,
      stay.school_id,
      stay.actual_move_out_at
        ? stay.coordinator_person_id
        : stay.recorder_person_id,
      cache,
    );
  }
  private async routeReady(tx: Tx, stay: Stay, cache?: EndpointCache) {
    const receipt =
        stay.coordination_receipt as AccommodationCoordinationReceipt,
      next = await this.next(tx, stay, cache);
    if (
      !next ||
      !receipt.message_id ||
      receipt.route_unavailable ||
      receipt.recipient_user_id !== next.user_id
    )
      return false;
    const trace = await this.model.coordination.findExactTrace(tx, {
      school_id: stay.school_id,
      source_domain: "accommodation",
      source_record_id: stay.id,
      event_type: receipt.event_type,
      source_revision: receipt.source_revision,
      message_id: receipt.message_id,
    });
    return Boolean(trace?.message_open);
  }
  private async capacity(
    tx: Tx,
    stay: Pick<
      Stay,
      | "school_id"
      | "room_id"
      | "id"
      | "resident_person_id"
      | "place_id"
      | "planned_starts_at"
      | "planned_ends_at"
      | "proposed_ends_at"
    >,
    physical = false,
  ) {
    const room = await this.roomIn(tx, stay.school_id, stay.room_id);
    await this.validateRoomTopology(tx, room);
    await sql`SELECT accommodation_assert_capacity(${stay.school_id}::uuid,${stay.room_id}::uuid,${stay.id}::uuid,${stay.resident_person_id}::uuid,${stay.place_id}::uuid,${stay.planned_starts_at}::timestamptz,${stay.proposed_ends_at ?? stay.planned_ends_at}::timestamptz,${physical})`.execute(
      tx,
    );
  }
  private async validateRoomTopology(tx: Tx, room: Room) {
    await this.space(tx, room.school_id, room.space_id);
    const invalid = (
      await sql<{ invalid: boolean }>`WITH RECURSIVE path AS(
      SELECT id,parent_space_id,campus_id,status,kind,ARRAY[id] AS visited FROM campus_spaces WHERE school_id=${room.school_id}::uuid AND id=${room.space_id}::uuid
      UNION ALL SELECT parent.id,parent.parent_space_id,parent.campus_id,parent.status,parent.kind,child.visited||parent.id FROM campus_spaces parent JOIN path child ON parent.id=child.parent_space_id WHERE parent.school_id=${room.school_id}::uuid AND NOT parent.id=ANY(child.visited) AND cardinality(child.visited)<33)
      SELECT bool_or(status<>'active' OR kind='virtual' OR parent_space_id=ANY(visited) OR cardinality(visited)>=33 OR campus_id<>(SELECT campus_id FROM campus_spaces WHERE school_id=${room.school_id}::uuid AND id=${room.space_id}::uuid)) AS invalid FROM path`.execute(
        tx,
      )
    ).rows[0];
    if (invalid?.invalid)
      fail(
        "This room’s campus or containing hostel hierarchy needs review before new arrangements or movement.",
      );
  }
  /** An actual interval is checked against retained physical history, not merely
   * whichever people happen to be inside at the time a late record is saved. */
  private async physicalCapacity(
    tx: Tx,
    stay: Stay,
    starts: Date,
    ends: Date | null,
  ) {
    const room = await this.roomIn(tx, stay.school_id, stay.room_id);
    await this.validateRoomTopology(tx, room);
    const conflict = (
      await sql<{
        person_conflict: boolean;
        place_conflict: boolean;
        peak: number;
      }>`WITH actual AS(
      SELECT resident_person_id,room_id,place_id,actual_move_in_at AS lo,coalesce(actual_move_out_at,'infinity'::timestamptz) AS hi FROM accommodation_stays
      WHERE school_id=${stay.school_id}::uuid AND id<>${stay.id}::uuid AND actual_move_in_at IS NOT NULL AND tstzrange(actual_move_in_at,actual_move_out_at,'[)') && tstzrange(${starts}::timestamptz,${ends}::timestamptz,'[)')),
      boundaries AS(SELECT ${starts}::timestamptz AS at UNION SELECT lo FROM actual WHERE room_id=${stay.room_id}::uuid AND lo>${starts}::timestamptz AND lo<coalesce(${ends}::timestamptz,'infinity'::timestamptz))
      SELECT EXISTS(SELECT 1 FROM actual WHERE resident_person_id=${stay.resident_person_id}::uuid) AS person_conflict,
       EXISTS(SELECT 1 FROM actual WHERE room_id=${stay.room_id}::uuid AND(${room.allocation_mode === "whole_room"} OR ${stay.place_id}::uuid IS NOT NULL AND place_id=${stay.place_id}::uuid)) AS place_conflict,
       coalesce((SELECT max((SELECT count(*) FROM actual WHERE room_id=${stay.room_id}::uuid AND lo<=boundary.at AND hi>boundary.at)) FROM boundaries boundary),0)::int AS peak`.execute(
        tx,
      )
    ).rows[0]!;
    if (
      conflict.person_conflict ||
      conflict.place_conflict ||
      conflict.peak + 1 >
        (room.allocation_mode === "whole_room" ? 1 : room.sleeping_capacity)
    )
      fail(
        "This physical interval would overlap another actual resident. Resolve the discrepancy without rewriting their occupancy.",
      );
  }
  private async space(tx: Tx, school: string, id: string) {
    const row = await tx
      .selectFrom("campus_spaces as space")
      .innerJoin("institution_campuses as campus", (join) =>
        join
          .onRef("campus.id", "=", "space.campus_id")
          .onRef("campus.school_id", "=", "space.school_id"),
      )
      .select(["space.id", "space.name", "space.status", "space.kind"])
      .where("space.school_id", "=", school)
      .where("space.id", "=", id)
      .where("campus.status", "=", "active")
      .executeTakeFirst();
    if (!row || row.status !== "active" || row.kind === "virtual")
      fail("Choose an active physical campus place.");
    return { id: row.id, label: row.name };
  }
  private placePaths(tx: Tx, school: string, spaceIds: string[]) {
    return sql<{
        root_id: string;
        id: string;
        label: string;
      }>`WITH RECURSIVE ancestors AS(
        SELECT id AS root_id,id,name,parent_space_id,campus_id,0 AS depth FROM campus_spaces WHERE school_id=${school}::uuid AND id=ANY(${spaceIds}::uuid[])
        UNION ALL SELECT child.root_id,parent.id,parent.name,parent.parent_space_id,parent.campus_id,child.depth+1 FROM campus_spaces parent JOIN ancestors child ON parent.id=child.parent_space_id AND parent.campus_id=child.campus_id WHERE parent.school_id=${school}::uuid AND child.depth<32)
        SELECT root_id,id,label FROM(SELECT DISTINCT ancestor.root_id,campus.id,campus.name AS label,1000 AS sort FROM institution_campuses campus JOIN ancestors ancestor ON ancestor.campus_id=campus.id WHERE campus.school_id=${school}::uuid
         UNION ALL SELECT root_id,id,name AS label,depth AS sort FROM ancestors) path ORDER BY root_id,sort DESC`.execute(
        tx,
      );
  }
  private async hostelRules(tx: Tx, school: string, spaceId: string) {
    const path = await sql<{ hostel_id: string; label: string; revision: number; rules: unknown }>`
      WITH RECURSIVE path AS (
        SELECT id,parent_space_id,campus_id,name,kind,status,revision,attributes,ARRAY[id] AS visited
        FROM campus_spaces WHERE school_id=${school}::uuid AND id=${spaceId}::uuid
        UNION ALL
        SELECT parent.id,parent.parent_space_id,parent.campus_id,parent.name,parent.kind,parent.status,parent.revision,parent.attributes,path.visited||parent.id
        FROM campus_spaces parent JOIN path ON parent.id=path.parent_space_id AND parent.campus_id=path.campus_id
        WHERE parent.school_id=${school}::uuid AND NOT parent.id=ANY(path.visited) AND cardinality(path.visited)<33
      ) SELECT id AS hostel_id,name AS label,revision,attributes->'hostel_eligibility' AS rules
      FROM path WHERE kind='hostel' AND status='active' AND attributes ? 'hostel_eligibility' ORDER BY id`.execute(tx);
    return path.rows.map(({ rules, ...hostel }) => {
      const result = hostelEligibility.safeParse(rules);
      if (!result.success) throw new ConflictException('The saved hostel eligibility rules need review before assigning this room.');
      return { ...hostel, ...result.data };
    });
  }
  private async roomDto(tx: Tx, room: Room, includeOccupancy = false) {
    return (await this.roomDtos(tx, [room], includeOccupancy))[0]!;
  }
  private async roomDtos(tx: Tx, rooms: Room[], includeOccupancy = false) {
    if (!rooms.length) return [];
    const school = rooms[0]!.school_id,
      roomIds = rooms.map((room) => room.id),
      spaceIds = rooms.map((room) => room.space_id);
    const [spaces, types, places, furnishings, path, occupancy] = await Promise.all([
      tx
        .selectFrom("campus_spaces as space")
        .leftJoin("institution_campuses as campus", join => join
          .onRef("campus.school_id", "=", "space.school_id")
          .onRef("campus.id", "=", "space.campus_id"))
        .select(["space.id", "space.name", "space.code", "campus.timezone"])
        .where("space.school_id", "=", school)
        .where("space.id", "in", spaceIds)
        .execute(),
      tx
        .selectFrom("accommodation_room_types")
        .select(["id", "name"])
        .where("school_id", "=", school)
        .where(
          "id",
          "in",
          rooms.map((room) => room.room_type_id),
        )
        .execute(),
      tx
        .selectFrom("accommodation_places as place")
        .leftJoin("campus_resource_holdings as holding", (join) =>
          join
            .onRef("holding.id", "=", "place.holding_id")
            .onRef("holding.school_id", "=", "place.school_id"),
        )
        .leftJoin("institution_campuses as campus", (join) =>
          join.onRef("campus.id", "=", "holding.campus_id").onRef("campus.school_id", "=", "holding.school_id"),
        )
        .selectAll("place")
        .select(holdingCaption.as("holding_label"))
        .where("place.school_id", "=", school)
        .where("place.room_id", "in", roomIds)
        .orderBy("place.label")
        .execute(),
      sql<{
        id: string;
        name: string;
        space_id: string;
        asset_tag: string | null;
        quantity: number;
        state: string;
      }>`SELECT id,name,space_id,asset_tag,quantity,state FROM(
       SELECT holding.*,row_number() OVER(PARTITION BY space_id ORDER BY name,id) AS ordinal FROM campus_resource_holdings holding WHERE school_id=${school}::uuid AND space_id=ANY(${spaceIds}::uuid[]) AND state<>'retired') holding WHERE ordinal<=51 ORDER BY space_id,name,id`.execute(
        tx,
      ),
      this.placePaths(tx, school, spaceIds),
      includeOccupancy ? tx.selectFrom("accommodation_stays").select("room_id")
        .select(({ fn }) => fn.countAll<number>().as("occupied"))
        .where("school_id", "=", school).where("room_id", "in", roomIds)
        .where("actual_move_in_at", "is not", null).where("actual_move_out_at", "is", null)
        .groupBy("room_id").execute() : [],
    ]);
    const occupiedByRoom = new Map(occupancy.map(row => [row.room_id, Number(row.occupied)]));
    const spaceById = new Map(spaces.map((space) => [space.id, space])),
      typeById = new Map(types.map((type) => [type.id, type]));
    return rooms.map((room) => {
      const space = spaceById.get(room.space_id),
        type = typeById.get(room.room_type_id);
      if (!space || !type)
        throw new ConflictException(
          "The residential room’s canonical references need review.",
        );
      const items = furnishings.rows.filter(
        (item) => item.space_id === room.space_id,
      );
      const locationPath = path.rows.filter(ref => ref.root_id === room.space_id)
        .map(ref => ({ id: ref.id, label: ref.label }));
      const locationLabel = `${locationPath.map(ref => ref.label).join(' › ')} (${placeDisplayCode(space.code)})`;
      return {
        ...room,
        created_at: iso(room.created_at)!,
        updated_at: iso(room.updated_at)!,
        space: { id: space.id, label: space.name },
        timezone: space.timezone,
        room_type: { id: type.id, label: type.name },
        location_path: locationPath,
        location_label: locationLabel,
        ...(includeOccupancy ? { occupied_places: occupiedByRoom.get(room.id) ?? 0 } : {}),
        places: places
          .filter((place) => place.room_id === room.id)
          .map((place) => ({
            id: place.id,
            revision: place.revision,
            label: place.label,
            active: place.active,
            holding: place.holding_id
              ? {
                  id: place.holding_id,
                  label: place.holding_label || "Resource",
                }
              : null,
          })),
        furnishings_has_more: items.length > 50,
        furnishings: items.slice(0, 50).map((item) => ({
          id: item.id,
          label: item.name,
          asset_tag: item.asset_tag,
          quantity: item.quantity,
          state: item.state,
        })),
      };
    });
  }
  private async summary(tx: Tx, stay: Stay) {
    return (await this.summaries(tx, [stay]))[0]!;
  }
  private async summaries(tx: Tx, stays: Stay[]) {
    if (!stays.length) return [];
    const rows = (
      await sql<{
        id: string;
        resident_label: string;
        coordinator_label: string;
        recorder_label: string;
        room_label: string;
        room_location_label: string;
        place_label: string | null;
      }>`SELECT stay.id,concat_ws(' ',resident.first_name,resident.last_name) AS resident_label,concat_ws(' ',coordinator.first_name,coordinator.last_name) AS coordinator_label,concat_ws(' ',recorder.first_name,recorder.last_name) AS recorder_label,space.name AS room_label,${spaceCaption} AS room_location_label,place.label AS place_label
     FROM accommodation_stays stay JOIN accommodation_rooms room ON room.id=stay.room_id AND room.school_id=stay.school_id JOIN campus_spaces space ON space.id=room.space_id AND space.school_id=stay.school_id
     JOIN institution_campuses campus ON campus.id=space.campus_id AND campus.school_id=stay.school_id
     JOIN school_people resident ON resident.id=stay.resident_person_id AND resident.school_id=stay.school_id JOIN school_people coordinator ON coordinator.id=stay.coordinator_person_id AND coordinator.school_id=stay.school_id JOIN school_people recorder ON recorder.id=stay.recorder_person_id AND recorder.school_id=stay.school_id LEFT JOIN accommodation_places place ON place.id=stay.place_id AND place.school_id=stay.school_id
     WHERE stay.school_id=${stays[0]!.school_id}::uuid AND stay.id=ANY(${stays.map((stay) => stay.id)}::uuid[])`.execute(
        tx,
      )
    ).rows;
    const lookup = new Map(rows.map((row) => [row.id, row]));
    return stays.map((stay) => {
      const row = lookup.get(stay.id);
      if (!row)
        throw new ConflictException(
          "This stay’s canonical references need review.",
        );
      return {
        id: stay.id,
        revision: stay.revision,
        state: stay.state,
        arrangement_basis: stay.arrangement_basis,
        resident: { id: stay.resident_person_id, label: row.resident_label },
        coordinator: {
          id: stay.coordinator_person_id,
          label: row.coordinator_label,
        },
        recorder: { id: stay.recorder_person_id, label: row.recorder_label },
        room: { id: stay.room_id, label: row.room_label },
        room_location_label: row.room_location_label,
        place: stay.place_id
          ? { id: stay.place_id, label: row.place_label ?? "Named place" }
          : null,
        room_timezone: stay.room_timezone,
        planned_starts_at: iso(stay.planned_starts_at)!,
        planned_ends_at: iso(stay.planned_ends_at)!,
        proposed_ends_at: iso(stay.proposed_ends_at),
        actual_move_in_at: iso(stay.actual_move_in_at),
        actual_move_out_at: iso(stay.actual_move_out_at),
        overstayed: Boolean(
          stay.actual_move_in_at &&
            !stay.actual_move_out_at &&
            stay.planned_ends_at < executionNow(),
        ),
        updated_at: iso(stay.updated_at)!,
      };
    });
  }
  private async accessSummary(tx: Tx, user: AuthUser, stay: Stay) {
    const links = await tx
        .selectFrom("accommodation_access_loans")
        .selectAll()
        .where("school_id", "=", stay.school_id)
        .where("stay_id", "=", stay.id)
        .orderBy("created_at")
        .execute(),
      result = [];
    for (const link of links)
      result.push({
        id: link.id,
        return_required: link.return_required,
        ...(await this.loans.accommodationCustody(
          tx,
          user,
          stay.school_id,
          stay.id,
          link.loan_id,
        )),
      });
    const unlinked = stay.access_mode === "tracked_required"
      ? await this.loans.unlinkedAccommodationLoan(tx, stay.school_id, stay.id)
      : undefined;
    const pendingAccess = unlinked
      ? await this.loans.accommodationCustody(tx, user, stay.school_id, stay.id, unlinked.id)
      : null;
    return {
      access_loans: result,
      pending_access_loan: pendingAccess,
      access_settled:
        !pendingAccess && (stay.access_mode !== "tracked_required" ||
          result.some((link) => link.return_required)) &&
        result
          .filter((link) => link.return_required)
          .every((link) => link.outstanding === 0),
    };
  }
  private async repairSummary(tx: Tx, user: AuthUser, stay: Stay) {
    if (!stay.repair_id) return null;
    const actor = await this.access.campus(tx, user, stay.school_id),
      repair = await tx
        .selectFrom("facilities_repairs")
        .select([
          "id",
          "state",
          "reporter_person_id",
          "recorder_person_id",
          "coordinator_person_id",
          "handler_person_id",
          "verifier_person_id",
        ])
        .where("school_id", "=", stay.school_id)
        .where("id", "=", stay.repair_id)
        .executeTakeFirstOrThrow();
    return {
      id: repair.id,
      label: "Related repair",
      state: repair.state,
      href: [
        repair.reporter_person_id,
        repair.recorder_person_id,
        repair.coordinator_person_id,
        repair.handler_person_id,
        repair.verifier_person_id,
      ].includes(actor.person_id)
        ? `/areas/facilities?repair_id=${repair.id}`
        : null,
    };
  }
  private async detailIn(tx: Tx, user: AuthUser, stay: Stay, page = 1) {
    const permission = await this.readable(tx, user, stay),
      coordinator = permission.actor.person_id === stay.coordinator_person_id,
      recorder = permission.actor.person_id === stay.recorder_person_id,
      resident = permission.actor.person_id === stay.resident_person_id,
      route = await this.routeReady(tx, stay),
      unavailable = await this.unavailable(tx, stay),
      active = ["offered", "accepted"].includes(stay.state),
      canCoordinate = coordinator || permission.recovery;
    if (permission.recovery)
      return {
        id: stay.id,
        revision: stay.revision,
        state: stay.state,
        recovery_only: true,
        route_unavailable: true,
        coordinator_unavailable: !(await this.endpoint(
          tx,
          stay.school_id,
          stay.coordinator_person_id,
        )),
        recorder_unavailable: !(await this.endpoint(
          tx,
          stay.school_id,
          stay.recorder_person_id,
        )),
        allowed_actions: { reassign: true },
        history: [],
        history_pagination: { page: 1, page_size: 10, total: 0 },
      };
    const access = await this.accessSummary(tx, user, stay),
      history = await tx
        .selectFrom("accommodation_receipts as receipt")
        .innerJoin("school_people as actor", (join) =>
          join
            .onRef("actor.id", "=", "receipt.actor_person_id")
            .onRef("actor.school_id", "=", "receipt.school_id"),
        )
        .selectAll("receipt")
        .select(["actor.first_name", "actor.last_name"])
        .where("receipt.school_id", "=", stay.school_id)
        .where("receipt.stay_id", "=", stay.id)
        .orderBy("receipt.revision", "desc")
        .limit(10)
        .offset((page - 1) * 10)
        .execute();
    const origin = stay.origin_space_id
        ? await tx
            .selectFrom("campus_spaces")
            .select(["id", "name"])
            .where("school_id", "=", stay.school_id)
            .where("id", "=", stay.origin_space_id)
            .executeTakeFirst()
        : null,
      destination = stay.destination_space_id
        ? await tx
            .selectFrom("campus_spaces")
            .select(["id", "name"])
            .where("school_id", "=", stay.school_id)
            .where("id", "=", stay.destination_space_id)
            .executeTakeFirst()
        : null;
    return {
      ...(await this.summary(tx, stay)),
      accepted_at: iso(stay.accepted_at),
      instructions: stay.instructions,
      origin_space: origin ? { id: origin.id, label: origin.name } : null,
      origin_note: stay.origin_note,
      destination_space: destination
        ? { id: destination.id, label: destination.name }
        : null,
      destination_note: stay.destination_note,
      repair: await this.repairSummary(tx, user, stay),
      access_mode: stay.access_mode,
      ...access,
      can_transfer: canCoordinate && coordinator && recorder && stay.state==="accepted" && Boolean(stay.actual_move_in_at) && !stay.actual_move_out_at && route && access.access_settled,
      can_issue_access: (coordinator || recorder) && stay.state === "accepted" && !stay.actual_move_out_at &&
        stay.access_mode === "tracked_required" && !access.pending_access_loan &&
        await this.loans.canIssueForAccommodation(tx, user, stay.school_id),
      route_unavailable: active && !route,
      coordinator_unavailable: !(await this.endpoint(
        tx,
        stay.school_id,
        stay.coordinator_person_id,
      )),
      recorder_unavailable: !(await this.endpoint(
        tx,
        stay.school_id,
        stay.recorder_person_id,
      )),
      recovery_only: false,
      allowed_actions: {
        accept: resident && stay.state === "offered" && route,
        decline: resident && stay.state === "offered" && route,
        record_response:
          stay.arrangement_basis === "resident_offer" &&
          coordinator &&
          active &&
          (stay.state === "offered" || Boolean(stay.proposed_ends_at)),
        move_in:
          recorder &&
          stay.state === "accepted" &&
          !stay.actual_move_in_at &&
          route,
        move_out:
          recorder &&
          stay.state === "accepted" &&
          Boolean(stay.actual_move_in_at) &&
          !stay.actual_move_out_at &&
          route,
        extend:
          stay.arrangement_basis === "resident_offer" &&
          coordinator &&
          stay.state === "accepted" &&
          !stay.actual_move_out_at &&
          !stay.proposed_ends_at,
        change_end:
          stay.arrangement_basis === "coordinator_allocation" &&
          coordinator &&
          stay.state === "accepted" &&
          !stay.actual_move_out_at,
        accept_extension: resident && Boolean(stay.proposed_ends_at) && route,
        decline_extension: resident && Boolean(stay.proposed_ends_at) && route,
        cancel: coordinator && active && !stay.actual_move_in_at,
        correct_move:
          recorder &&
          Boolean(stay.actual_move_in_at) &&
          stay.state !== "closed",
        reassign: canCoordinate && active && (unavailable || coordinator),
        close:
          coordinator &&
          stay.state === "accepted" &&
          Boolean(stay.actual_move_out_at) &&
          access.access_settled,
        link_access: (coordinator || recorder) && active,
      },
      history: history.map((receipt) => ({
        id: receipt.id,
        revision: receipt.revision,
        action: receipt.action,
        arrangement_basis: receipt.arrangement_basis,
        actor_label: `${receipt.first_name} ${receipt.last_name}`.trim(),
        occurred_at: iso(receipt.recorded_at)!,
        recorded_at: iso(receipt.recorded_at)!,
        observed_at: iso(receipt.observed_at),
        note: receipt.note,
        method: receipt.method,
        response: receipt.response,
        response_for: receipt.response_for,
        supersedes_receipt_id: receipt.supersedes_receipt_id,
        movement_kind: receipt.movement_kind,
        movement_retracted: receipt.movement_retracted,
        planned_ends_at: iso(receipt.planned_ends_at),
        proposed_ends_at: iso(receipt.proposed_ends_at),
      })),
      history_pagination: { page, page_size: 10, total: stay.revision },
    };
  }
  detail(user: AuthUser, school: string, id: string, raw: unknown = {}) {
    const query = z
      .object({
        history_page: z.coerce.number().int().min(1).max(100000).default(1),
      })
      .strict()
      .parse(raw);
    return this.db
      .transaction()
      .execute(async (tx) =>
        this.detailIn(
          tx,
          user,
          await this.stay(tx, school, id),
          query.history_page,
        ),
      );
  }
  /** Current recorded residential occupancy is manager-only, with no resident identities. */
  async mapOccupancy(user: AuthUser, school: string, campus: string) {
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async tx => {
      await this.access.manager(tx,user,school);
      const result=await sql<{room_id:string;space_id:string;label:string;capacity:number;occupied:number}>`
        SELECT room.id AS room_id,space.id AS space_id,space.name AS label,room.sleeping_capacity AS capacity,
          count(stay.id)::int AS occupied
        FROM accommodation_rooms room JOIN campus_spaces space ON space.school_id=room.school_id AND space.id=room.space_id
        LEFT JOIN accommodation_stays stay ON stay.school_id=room.school_id AND stay.room_id=room.id
          AND stay.actual_move_in_at IS NOT NULL AND stay.actual_move_out_at IS NULL
        WHERE room.school_id=${school}::uuid AND space.campus_id=${campus}::uuid AND room.active AND space.status='active'
        GROUP BY room.id,space.id,space.name,room.sleeping_capacity
        ORDER BY count(stay.id) DESC,space.name,room.id LIMIT 101`.execute(tx);
      return {items:result.rows.slice(0,100),has_more:result.rows.length>100};
    });
  }
  async room(user: AuthUser, school: string, id: string) {
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async (tx) => {
      await this.access.manager(tx, user, school);
      const base = await this.roomDto(tx, await this.roomIn(tx, school, id), true);
      const maintenance_blocks=await tx.selectFrom("accommodation_room_blocks").selectAll().where("school_id","=",school).where("room_id","=",id).orderBy("starts_at","desc").limit(50).execute();
      const room={...base,maintenance_blocks};
      if (room.allocation_mode !== "shared" || !room.places.length) return room;

      const now = executionNow();
      const { rows } = await sql<{
        place_id: string | null;
        occupied: number;
        reserved: boolean;
        offered: boolean;
        access_unsettled: boolean;
      }>`
        WITH current_stays AS (
          SELECT stay.place_id, stay.state,
            stay.actual_move_in_at IS NOT NULL AND stay.actual_move_out_at IS NULL AS present,
            stay.actual_move_out_at IS NULL AND stay.planned_starts_at <= ${now}
              AND greatest(stay.planned_ends_at, stay.proposed_ends_at) > ${now} AS current_claim,
            stay.actual_move_out_at IS NOT NULL AND stay.access_mode = 'tracked_required' AND (
              NOT EXISTS (
                SELECT 1 FROM accommodation_access_loans link
                WHERE link.school_id = stay.school_id AND link.stay_id = stay.id AND link.return_required
              ) OR EXISTS (
                SELECT 1 FROM accommodation_access_loans link
                JOIN resource_loan_status balance ON balance.school_id = link.school_id AND balance.id = link.loan_id
                WHERE link.school_id = stay.school_id AND link.stay_id = stay.id
                  AND link.return_required AND balance.outstanding_count > 0
              )
            ) AS access_unsettled
          FROM accommodation_stays stay
          WHERE stay.school_id = ${school}::uuid AND stay.room_id = ${id}::uuid
            AND (stay.actual_move_out_at IS NULL OR stay.access_mode = 'tracked_required')
        )
        SELECT place_id, count(*) FILTER (WHERE present)::int AS occupied,
          bool_or(current_claim AND state = 'accepted') AS reserved,
          bool_or(current_claim AND state = 'offered') AS offered,
          bool_or(access_unsettled) AS access_unsettled
        FROM current_stays GROUP BY place_id
      `.execute(tx);
      const byPlace = new Map(rows.map((row) => [row.place_id, row]));
      return {
        ...room,
        occupied_without_named_place: byPlace.get(null)?.occupied ?? 0,
        places: room.places.map((place) => {
          const evidence = byPlace.get(place.id);
          const status = evidence?.occupied ? "occupied"
            : !room.active || !place.active ? "inactive"
            : evidence?.access_unsettled ? "access_unsettled"
            : evidence?.reserved ? "reserved"
            : evidence?.offered ? "offer_pending"
            : "vacant";
          return { ...place, status };
        }),
      };
    });
  }

  async workspace(user: AuthUser, school: string, raw: unknown = {}) {
    const input = accommodationList.parse(raw);
    return this.db.transaction().execute(async (tx) => {
      const actor = await this.access.campus(tx, user, school),
        manager = await this.access.manages(tx, user, school),
        pattern = `%${input.search.replace(/[\\%_]/g, "\\$&")}%`,
        participant = sql`${actor.person_id}::uuid IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id)`;
      const stayState = input.state === "all" ? sql`true` : input.state === "closed"
        ? sql`stay.state IN ('closed','cancelled','declined')` : sql`stay.state IN ('offered','accepted')`;
      const authorizedStays = sql`FROM accommodation_stays stay
        WHERE stay.school_id=${school}::uuid AND ${participant} AND ${stayState}`;
      const filteredStays = input.search ? sql`FROM accommodation_stays stay
        JOIN accommodation_rooms room ON room.id=stay.room_id AND room.school_id=stay.school_id
        JOIN campus_spaces space ON space.id=room.space_id AND space.school_id=stay.school_id
        JOIN institution_campuses campus ON campus.id=space.campus_id AND campus.school_id=stay.school_id
        JOIN school_people resident ON resident.id=stay.resident_person_id AND resident.school_id=stay.school_id
        WHERE stay.school_id=${school}::uuid AND ${participant} AND ${stayState}
          AND (concat_ws(' ',resident.first_name,resident.last_name) ILIKE ${pattern} OR ${spaceCaption} ILIKE ${pattern})` : authorizedStays;
      const offset = (input.page - 1) * 10;
      const rows = (await sql<Stay>`SELECT stay.* ${filteredStays}
        ORDER BY stay.updated_at DESC,stay.id LIMIT 10 OFFSET ${offset}`.execute(tx)).rows;
      const totals = (await sql<{ active:number; offered:number; occupied:number; closed:number; total:number }>`
        SELECT count(*) FILTER(WHERE stay.state IN('offered','accepted'))::int AS active,
          count(*) FILTER(WHERE stay.state='offered')::int AS offered,
          count(*) FILTER(WHERE stay.actual_move_in_at IS NOT NULL AND stay.actual_move_out_at IS NULL)::int AS occupied,
          count(*) FILTER(WHERE stay.state IN('closed','cancelled','declined'))::int AS closed,
          count(*) FILTER(WHERE ${stayState})::int AS total
        FROM accommodation_stays stay WHERE stay.school_id=${school}::uuid AND ${participant}`.execute(tx)).rows[0]!;
      if (input.search) {
        totals.total = (await sql<{total:number}>`SELECT count(*)::int AS total ${filteredStays}`.execute(tx)).rows[0]!.total;
      }

      let roomRows: Room[] = [];
      let roomTotal = 0;
      if (manager && input.view === "rooms") {
        let rooms = tx.selectFrom("accommodation_rooms as room")
          .innerJoin("campus_spaces as space", join => join.onRef("space.id", "=", "room.space_id").onRef("space.school_id", "=", "room.school_id"))
          .innerJoin("institution_campuses as campus", join => join.onRef("campus.id", "=", "space.campus_id").onRef("campus.school_id", "=", "room.school_id"))
          .where("room.school_id", "=", school);
        if (input.state !== "all") rooms = rooms.where("room.active", "=", input.state === "active");
        if (input.search) rooms = rooms.where(spaceCaption, "ilike", pattern);
        roomRows = await rooms.selectAll("room").orderBy("campus.name").orderBy("space.name").orderBy("room.id").limit(10).offset(offset).execute();
        roomTotal = Number((await rooms.select(({ fn }) => fn.countAll<number>().as("count")).executeTakeFirstOrThrow()).count);
      }
      const stays = await this.summaries(tx, rows);
      const rooms = await this.roomDtos(tx, roomRows, manager && input.view === "rooms");
      return {
        view: input.view,
        can_manage: manager,
        can_offer: manager,
        stays,
        rooms,
        room_types: manager
          ? await tx
              .selectFrom("accommodation_room_types")
              .selectAll()
              .where("school_id", "=", school)
              .orderBy("name")
              .limit(25)
              .execute()
          : [],
        totals,
        pagination: {
          page: input.page,
          page_size: 10,
          total: input.view === "rooms" ? Number(roomTotal) : totals.total,
        },
      };
    });
  }
  async options(user: AuthUser, school: string, raw: unknown = {}) {
    const input = accommodationOptions.parse(raw);
    return this.db.transaction().execute(async (tx) => {
      const actor = await this.access.campus(tx, user, school),
        manager = await this.access.manages(tx, user, school);
      let source = false,
        sourceRecorder = false;
      if (input.stay_id) {
        const stay = await this.stay(tx, school, input.stay_id),
          permission = await this.readable(tx, user, stay);
        source =
          permission.actor.person_id === stay.coordinator_person_id ||
          permission.recovery;
        sourceRecorder = permission.actor.person_id === stay.recorder_person_id;
      }
      if (input.repair_id) {
        const repair = await tx
          .selectFrom("facilities_repairs")
          .select([
            "reporter_person_id",
            "recorder_person_id",
            "handler_person_id",
            "coordinator_person_id",
            "verifier_person_id",
          ])
          .where("school_id", "=", school)
          .where("id", "=", input.repair_id)
          .executeTakeFirst();
        if (
          !repair ||
          ![
            repair.reporter_person_id,
            repair.recorder_person_id,
            repair.handler_person_id,
            repair.coordinator_person_id,
            repair.verifier_person_id,
          ].includes(actor.person_id)
        )
          throw new ForbiddenException("Open the exact authorized repair.");
      }
      const canChoose = manager || source,
        pattern = `%${input.search.replace(/[\\%_]/g, "\\$&")}%`,
        offset = (input.page - 1) * 25;
      const at = executionNow();
      const residentFilter = input.people_scope === "resident" ? sql`AND (
        EXISTS (SELECT 1 FROM students student WHERE student.school_id=person.school_id AND student.person_id=person.id)
        OR EXISTS (
          SELECT 1 FROM learning_offering_enrollments enrollment
          JOIN schools school ON school.id=enrollment.school_id
          WHERE enrollment.school_id=person.school_id AND enrollment.person_id=person.id
            AND enrollment.starts_on <= (${at}::timestamptz AT TIME ZONE school.timezone)::date
            AND (enrollment.ends_on IS NULL OR enrollment.ends_on > (${at}::timestamptz AT TIME ZONE school.timezone)::date)
        )
        OR EXISTS (SELECT 1 FROM accommodation_stays stay WHERE stay.school_id=person.school_id
          AND stay.resident_person_id=person.id AND stay.state='accepted'
          AND stay.actual_move_out_at IS NULL
          AND (stay.actual_move_in_at IS NOT NULL OR stay.planned_ends_at > ${at}::timestamptz))
      )` : sql``;
      const peopleSelect = sql`SELECT id,concat_ws(' ',first_name,last_name) AS label FROM school_people person
        WHERE school_id=${school}::uuid AND retired_at IS NULL ${residentFilter}`;
      const peopleRows = canChoose
        ? (await sql<{ id: string; label: string }>`${peopleSelect}
          AND (concat_ws(' ',first_name,last_name) ILIKE ${pattern} OR id=${input.person_id ?? null}::uuid)
          ORDER BY first_name,last_name,id LIMIT 26 OFFSET ${offset}`.execute(tx)).rows
        : [];
      const people = peopleRows.slice(0, 25);
      if (canChoose && input.person_id && !people.some(person => person.id === input.person_id)) {
        if (input.people_scope === "resident") {
          const selected = (await sql<{ id: string; label: string }>`${peopleSelect} AND id=${input.person_id}::uuid`.execute(tx)).rows[0];
          if (selected) people.push(selected);
        } else {
          const person = await this.person(tx, school, input.person_id);
          people.push({ id: person.id, label: person.label });
        }
      }
      const personOptions = [];
      for (const person of people) {
        const hasApp = Boolean(await this.endpoint(tx, school, person.id));
        personOptions.push({
          ...person,
          has_app: hasApp,
        });
      }
      const residential = input.space_scope === "residential_room";
      const roomLocationFilter = residential ? sql`AND space.kind='residential_room' AND NOT EXISTS (
        SELECT 1 FROM accommodation_rooms room WHERE room.school_id=space.school_id AND room.space_id=space.id
      )` : sql``;
      const spaceSelect = sql`SELECT space.id,${spaceCaption} AS label,space.kind,space.campus_id FROM campus_spaces space
        JOIN institution_campuses campus ON campus.id=space.campus_id AND campus.school_id=space.school_id
        WHERE space.school_id=${school}::uuid AND space.status='active' AND campus.status='active'
          AND space.kind<>'virtual' ${roomLocationFilter}`;
      type SpaceChoice = { id: string; label: string; kind: string; campus_id: string };
      const spaceRows = (residential ? manager : canChoose || sourceRecorder)
        ? (await sql<SpaceChoice>`${spaceSelect} AND (${input.search === ''} OR ${spaceCaption} ILIKE ${pattern} OR space.id=${input.space_id ?? null}::uuid)
          ORDER BY campus.name,space.name,space.id LIMIT 26 OFFSET ${offset}`.execute(tx)).rows
        : [];
      const spaces = spaceRows.slice(0, 25);
      const roomTypes = canChoose
        ? (
            await sql<
              Selectable<AccommodationRoomTypeTable>
            >`SELECT * FROM accommodation_room_types WHERE school_id=${school}::uuid AND(name ILIKE ${pattern} OR id=${input.room_type_id ?? null}::uuid) ORDER BY name,id LIMIT 25 OFFSET ${offset}`.execute(
              tx,
            )
          ).rows
        : [];
      if (
        canChoose &&
        input.room_type_id &&
        !roomTypes.some((type) => type.id === input.room_type_id)
      ) {
        const selected = await tx
          .selectFrom("accommodation_room_types")
          .selectAll()
          .where("school_id", "=", school)
          .where("id", "=", input.room_type_id)
          .executeTakeFirst();
        if (!selected)
          throw new NotFoundException(
            "This room type is unavailable in the selected campus.",
          );
        roomTypes.push(selected);
      }
      if ((residential ? manager : canChoose || sourceRecorder) &&
        input.space_id && !spaces.some(space => space.id === input.space_id)) {
        const selected = (await sql<SpaceChoice>`${spaceSelect} AND space.id=${input.space_id}::uuid`.execute(tx)).rows[0];
        if (selected) spaces.push(selected);
        else if (!residential) fail("Choose an active physical campus place.");
      }
      const roomRows = canChoose
        ? (
            await sql<Room>`SELECT room.* FROM accommodation_rooms room
              JOIN campus_spaces space ON space.id=room.space_id AND space.school_id=room.school_id
              JOIN institution_campuses campus ON campus.id=space.campus_id AND campus.school_id=space.school_id
              WHERE room.school_id=${school}::uuid AND (${input.search === ''} OR ${spaceCaption} ILIKE ${pattern} OR room.id=${input.room_id ?? null}::uuid)
              ORDER BY campus.name,space.name,room.id LIMIT 25 OFFSET ${offset}`.execute(
              tx,
            )
          ).rows
        : [];
      if (
        canChoose &&
        input.room_id &&
        !roomRows.some((room) => room.id === input.room_id)
      )
        roomRows.push(await this.roomIn(tx, school, input.room_id));
      if (canChoose && input.place_id) {
        const selected = await tx
          .selectFrom("accommodation_places")
          .select(["id", "room_id"])
          .where("school_id", "=", school)
          .where("id", "=", input.place_id)
          .executeTakeFirst();
        if (!selected)
          throw new NotFoundException("This named place is unavailable.");
        if (!roomRows.some((room) => room.id === selected.room_id))
          roomRows.push(await this.roomIn(tx, school, selected.room_id));
      }
      const rooms = await this.roomDtos(tx, roomRows);
      const selectedRoom = manager && input.room_id ? roomRows.find(room => room.id === input.room_id) : undefined;
      const hostelRules = selectedRoom ? await this.hostelRules(tx, school, selectedRoom.space_id) : [];
      const holdingSelect = sql`SELECT holding.id,${holdingCaption} AS label
        FROM campus_resource_holdings holding
        JOIN campus_resource_types type ON type.id=holding.resource_type_id AND type.school_id=holding.school_id
        LEFT JOIN institution_campuses campus ON campus.id=holding.campus_id AND campus.school_id=holding.school_id
        WHERE holding.school_id=${school}::uuid AND holding.state<>'retired' AND type.tracking_mode='individual'
          AND (${input.room_id ?? null}::uuid IS NULL OR holding.space_id=(
            SELECT space_id FROM accommodation_rooms WHERE school_id=${school}::uuid AND id=${input.room_id ?? null}::uuid
          ))`;
      const holdings = canChoose
        ? (
            await sql<{
              id: string;
              label: string;
            }>`${holdingSelect} AND (${input.search === ''} OR ${holdingCaption} ILIKE ${pattern} OR holding.id=${input.holding_id ?? null}::uuid)
              ORDER BY campus.name,holding.name,holding.id LIMIT 25 OFFSET ${offset}`.execute(
              tx,
            )
          ).rows
        : [];
      if (
        canChoose &&
        input.holding_id &&
        !holdings.some((holding) => holding.id === input.holding_id)
      ) {
        const selected = (
          await sql<{
            id: string;
            label: string;
          }>`${holdingSelect} AND holding.id=${input.holding_id}::uuid`.execute(
            tx,
          )
        ).rows[0];
        if (!selected)
          fail("This current furnishing is unavailable for the selected room.");
        holdings.push(selected);
      }
      const campuses = canChoose
        ? await tx
            .selectFrom("institution_campuses")
            .select(["id", "name as label", "is_primary"])
            .where("school_id", "=", school)
            .where("status", "=", "active")
            .orderBy("name")
            .limit(100)
            .execute()
        : [];
      let canAddPeople = false;
      try {
        await institutionSchoolPermission(tx, user, school, "sis.manage", true);
        canAddPeople = true;
      } catch (error) {
        if (!(error instanceof ForbiddenException)) throw error;
      }
      return {
        actor: { id: actor.person_id, label: actor.label },
        can_manage: manager,
        supports_named_bed_generation: true,
        can_offer: manager,
        can_create_places: manager,
        can_add_people: canAddPeople,
        people: personOptions,
        spaces,
        room_types: roomTypes,
        rooms,
        hostel_eligibility: hostelRules,
        places: rooms.flatMap((room) => room.places),
        holdings,
        campuses,
        people_has_more: peopleRows.length > 25,
        spaces_has_more: spaceRows.length > 25,
        room_types_has_more: roomTypes.length === 25,
        rooms_has_more: roomRows.length >= 25,
        holdings_has_more: holdings.length === 25,
      };
    });
  }
  private setupReceipt(
    tx: Tx,
    user: AuthUser,
    school: string,
    person: string,
    source: string,
    kind: "room_type" | "room" | "place" | "room_block",
    revision: number,
    command: string,
    values: Partial<Selectable<AccommodationSetupReceiptTable>>,
  ) {
    return tx
      .insertInto("accommodation_setup_receipts")
      .values({
        id: randomUUID(),
        school_id: school,
        source_id: source,
        kind,
        revision,
        command_id: command,
        actor_person_id: person,
        actor_user_id: user.id,
        name: values.name ?? "",
        default_capacity: values.default_capacity ?? null,
        allocation_mode: values.allocation_mode ?? null,
        space_id: values.space_id ?? null,
        room_type_id: values.room_type_id ?? null,
        sleeping_capacity: values.sleeping_capacity ?? null,
        room_id: values.room_id ?? null,
        holding_id: values.holding_id ?? null,
        active: values.active ?? true,
        reason: values.reason ?? "",
        recorded_at: values.recorded_at ?? executionNow(),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }
  async saveRoomBlock(user:AuthUser,school:string,roomId:string,raw:unknown) {
    const input=z.discriminatedUnion("action",[
      z.strictObject({action:z.literal("block"),command_id:z.uuid(),block_id:z.uuid(),expected_revision:z.literal(0),starts_at:z.iso.datetime({offset:true}),ends_at:z.iso.datetime({offset:true}),reason:z.string().trim().min(3).max(500)}),
      z.strictObject({action:z.literal("cancel"),command_id:z.uuid(),block_id:z.uuid(),expected_revision:z.number().int().positive(),reason:z.string().trim().min(3).max(500)})
    ]).parse(raw);
    return this.db.transaction().execute(async tx=>{
      const actor=await this.access.manager(tx,user,school);
      await this.lock(tx,school);
      await this.roomIn(tx,school,roomId,true);
      const previous=await tx.selectFrom("accommodation_room_blocks").selectAll().where("school_id","=",school).where("id","=",input.block_id).forUpdate().executeTakeFirst();
      if(previous&&previous.room_id!==roomId)fail("Review the exact room block.");
      const prepared=await this.model.prepare(tx,user,actor,{id:input.block_id,school_id:school,revision:previous?.revision??0},"setup.room_block",{...input,room_id:roomId},"accommodation.manage",{scope:school});
      const result={school_id:school,id:input.block_id,room_id:roomId,command_id:input.command_id,revision:input.expected_revision+1,active:input.action==="block"};
      if(prepared.replay)return result;
      const at=executionNow();
      if(input.action==="block"){
        const starts=new Date(input.starts_at),ends=new Date(input.ends_at);
        if(ends<=starts||ends<=at)fail("Choose a current or future maintenance interval.");
        if((await sql`SELECT 1 FROM accommodation_stays WHERE school_id=${school}::uuid AND room_id=${roomId}::uuid AND state IN('accepted','offered')
          AND actual_move_out_at IS NULL AND tstzrange(planned_starts_at,greatest(planned_ends_at,proposed_ends_at),'[)') && tstzrange(${starts}::timestamptz,${ends}::timestamptz,'[)')
          UNION ALL SELECT 1 FROM accommodation_room_blocks WHERE school_id=${school}::uuid AND room_id=${roomId}::uuid AND active
             AND tstzrange(starts_at,ends_at,'[)') && tstzrange(${starts}::timestamptz,${ends}::timestamptz,'[)') LIMIT 1`.execute(tx)).rows.length)
          fail("The interval overlaps a stay, offer or existing maintenance block.");
        if((await sql`SELECT 1 FROM accommodation_stays WHERE school_id=${school}::uuid AND room_id=${roomId}::uuid AND actual_move_in_at IS NOT NULL AND actual_move_out_at IS NULL AND ${starts}::timestamptz<=${at} LIMIT 1`.execute(tx)).rows.length)
          fail("Record the actual resident's transfer or move-out before blocking the occupied room.");
        await tx.insertInto("accommodation_room_blocks").values({id:input.block_id,school_id:school,room_id:roomId,starts_at:starts,ends_at:ends,reason:input.reason,
          active:true,revision:1,created_at:at,updated_at:at}).execute();
      }else{
        if(!previous?.active)fail("This maintenance block is no longer active.");
        await tx.updateTable("accommodation_room_blocks").set({active:false,revision:result.revision,updated_at:at}).where("school_id","=",school).where("id","=",input.block_id).execute();
      }
      const receipt=await this.setupReceipt(tx,user,school,actor.person_id,input.block_id,"room_block",result.revision,prepared.prepared.command_id,
        {room_id:roomId,active:result.active,reason:input.reason,recorded_at:at});
      await this.model.finishSetup(tx,user,receipt,prepared.prepared);
      return result;
    }).catch(nativeError);
  }

  async saveRoomType(user: AuthUser, school: string, raw: unknown) {
    const input = accommodationType.parse(raw);
    return this.db
      .transaction()
      .execute(async (tx) => {
        const actor = await this.access.manager(tx, user, school);
        await this.lock(tx, school);
        const id = input.id ?? input.command_id,
          previous = await tx
            .selectFrom("accommodation_room_types")
            .selectAll()
            .where("school_id", "=", school)
            .where("id", "=", id)
            .forUpdate()
            .executeTakeFirst(),
          prepared = await this.model.prepare(
            tx,
            user,
            actor,
            { id, school_id: school, revision: previous?.revision ?? 0 },
            "setup.room_type",
            input,
            "accommodation.manage",
            { scope: school },
          );
        if (prepared.replay) return previous!;
        if (
          previous &&
          !input.active &&
          (await tx
            .selectFrom("accommodation_rooms")
            .select("id")
            .where("school_id", "=", school)
            .where("room_type_id", "=", id)
            .where("active", "=", true)
            .executeTakeFirst())
        )
          fail("This type is used by an active residential room.");
        if (previous && input.reason.length < 3)
          fail("Add a short reason for this change.");
        const at = executionNow(),
          values = {
            name: input.name,
            default_capacity: input.default_capacity,
            allocation_mode: input.allocation_mode,
            active: input.active,
            revision: (previous?.revision ?? 0) + 1,
            updated_at: at,
          };
        const saved = previous
          ? await tx
              .updateTable("accommodation_room_types")
              .set(values)
              .where("school_id", "=", school)
              .where("id", "=", id)
              .returningAll()
              .executeTakeFirstOrThrow()
          : await tx
              .insertInto("accommodation_room_types")
              .values({ id, school_id: school, created_at: at, ...values })
              .returningAll()
              .executeTakeFirstOrThrow();
        const receipt = await this.setupReceipt(
          tx,
          user,
          school,
          actor.person_id,
          id,
          "room_type",
          saved.revision,
          prepared.prepared.command_id,
          { ...values, reason: input.reason, recorded_at: at },
        );
        await this.model.finishSetup(tx, user, receipt, prepared.prepared);
        return saved;
      })
      .catch(nativeError);
  }
  async saveRoom(user: AuthUser, school: string, raw: unknown) {
    const input = accommodationRoom.parse(raw);
    return this.db
      .transaction()
      .execute(async (tx) => {
        const actor = await this.access.manager(tx, user, school);
        await this.lock(tx, school);
        const id = input.id ?? input.command_id;
        if (input.generate_named_beds) {
          // Lock both parts of this room command before creating either record.
          // Selected worlds must materialize the child relation before room writes.
          await tx.selectFrom("accommodation_places").select("id")
            .where("school_id", "=", school).where("room_id", "=", id).forUpdate().execute();
        }
        const previous = await tx
            .selectFrom("accommodation_rooms")
            .selectAll()
            .where("school_id", "=", school)
            .where("id", "=", id)
            .forUpdate()
            .executeTakeFirst(),
          prepared = await this.model.prepare(
            tx,
            user,
            actor,
            { id, school_id: school, revision: previous?.revision ?? 0 },
            "setup.room",
            input,
            "accommodation.manage",
            { scope: school },
          );
        if (prepared.replay) return this.roomDto(tx, previous!);
        await this.space(tx, school, input.space_id);
        const type = await tx
          .selectFrom("accommodation_room_types")
          .selectAll()
          .where("school_id", "=", school)
          .where("id", "=", input.room_type_id)
          .where("active", "=", true)
          .executeTakeFirst();
        if (!type) fail("Choose an active room type.");
        if (
          input.active &&
          (!previous?.active || previous.space_id !== input.space_id)
        )
          await assertSpaceCanBecomeResidential(
            tx,
            school,
            input.space_id,
            executionNow().toISOString(),
          );
        if (previous) {
          if (input.reason.length < 3)
            fail("Add a short reason for this room change.");
          const used = await tx
            .selectFrom("accommodation_stays")
            .select("id")
            .where("school_id", "=", school)
            .where("room_id", "=", id)
            .where("state", "in", ["offered", "accepted"])
            .executeTakeFirst();
          if (
            used &&
            (input.space_id !== previous.space_id ||
              input.sleeping_capacity !== previous.sleeping_capacity ||
              input.allocation_mode !== previous.allocation_mode ||
              !input.active)
          )
            fail(
              "Settle current offers and stays before changing capacity, allocation, location or availability.",
            );
          const named = await tx
            .selectFrom("accommodation_places")
            .select(({ fn }) => fn.countAll<number>().as("count"))
            .where("school_id", "=", school)
            .where("room_id", "=", id)
            .where("active", "=", true)
            .executeTakeFirstOrThrow();
          if (input.sleeping_capacity < Number(named.count))
            fail("Capacity cannot be smaller than the active named places.");
        }
        const at = executionNow(),
          values = {
            space_id: input.space_id,
            room_type_id: input.room_type_id,
            sleeping_capacity: input.sleeping_capacity,
            allocation_mode: input.allocation_mode,
            active: input.active,
            revision: (previous?.revision ?? 0) + 1,
            updated_at: at,
          },
          saved = previous
            ? await tx
                .updateTable("accommodation_rooms")
                .set(values)
                .where("school_id", "=", school)
                .where("id", "=", id)
                .returningAll()
                .executeTakeFirstOrThrow()
            : await tx
                .insertInto("accommodation_rooms")
                .values({ id, school_id: school, created_at: at, ...values })
                .returningAll()
                .executeTakeFirstOrThrow();
        const receipt = await this.setupReceipt(
          tx,
          user,
          school,
          actor.person_id,
          id,
          "room",
          saved.revision,
          prepared.prepared.command_id,
          { ...values, reason: input.reason, recorded_at: at },
        );
        await this.model.finishSetup(tx, user, receipt, prepared.prepared);
        if (input.generate_named_beds) {
          for (let index = 0; index < saved.sleeping_capacity; index++) {
            // The enclosing room command owns exact retries. Any failed bed rolls back the room and every child.
            await this.savePlaceIn(tx, user, school, actor, {
              command_id: randomUUID(),
              expected_revision: 0,
              room_id: saved.id,
              label: "Bed " + String.fromCharCode(65 + index),
              holding_id: null,
              active: true,
              reason: "Named during room setup",
            });
          }
        }
        return this.roomDto(tx, saved);
      })
      .catch(nativeError);
  }
  async savePlace(user: AuthUser, school: string, raw: unknown) {
    const input = accommodationPlace.parse(raw);
    return this.db
      .transaction()
      .execute(async (tx) => {
        const actor = await this.access.manager(tx, user, school);
        await this.lock(tx, school);
        return this.savePlaceIn(tx, user, school, actor, input);
      })
      .catch(nativeError);
  }
  private async savePlaceIn(
    tx: Tx, user: AuthUser, school: string,
    actor: Awaited<ReturnType<AccommodationAccess["manager"]>>,
    input: z.infer<typeof accommodationPlace>,
  ) {
    const id = input.id ?? input.command_id,
      previous = await tx
        .selectFrom("accommodation_places")
        .selectAll()
        .where("school_id", "=", school)
        .where("id", "=", id)
        .forUpdate()
        .executeTakeFirst(),
      prepared = await this.model.prepare(
        tx,
        user,
        actor,
        { id, school_id: school, revision: previous?.revision ?? 0 },
        "setup.place",
        input,
        "accommodation.manage",
        { scope: school },
      );
    if (prepared.replay) return previous!;
    const room = await this.roomIn(tx, school, input.room_id, true);
    if (!room.active || room.allocation_mode !== "shared")
      fail("Named places belong to an active shared room.");
    if (previous) {
      if (input.reason.length < 3)
        fail("Add a short reason for this place change.");
      if (previous.room_id !== input.room_id)
        fail("A named place cannot be moved to a different room.");
      if (
        await tx
          .selectFrom("accommodation_stays")
          .select("id")
          .where("school_id", "=", school)
          .where("place_id", "=", id)
          .where("state", "in", ["offered", "accepted"])
          .executeTakeFirst()
      )
        fail("This named place has a current offer or stay.");
    }
    if (input.active) {
      const count = await tx
        .selectFrom("accommodation_places")
        .select(({ fn }) => fn.countAll<number>().as("count"))
        .where("school_id", "=", school)
        .where("room_id", "=", room.id)
        .where("active", "=", true)
        .where("id", "!=", id)
        .executeTakeFirstOrThrow();
      if (Number(count.count) >= room.sleeping_capacity)
        fail(
          "Every sleeping place is already named. Increase unused capacity before adding another.",
        );
    }
    if (input.holding_id) {
      const item = await tx
        .selectFrom("campus_resource_holdings as holding")
        .innerJoin(
          "campus_resource_types as type",
          "type.id",
          "holding.resource_type_id",
        )
        .select(["holding.space_id", "holding.state", "type.tracking_mode"])
        .where("holding.school_id", "=", school)
        .where("holding.id", "=", input.holding_id)
        .executeTakeFirst();
      if (
        !item ||
        item.state === "retired" ||
        item.tracking_mode !== "individual" ||
        item.space_id !== room.space_id
      )
        fail(
          "Choose an individually identified furnishing currently placed in this room.",
        );
    }
    const at = executionNow(),
      values = {
        room_id: room.id,
        label: input.label,
        holding_id: input.holding_id,
        active: input.active,
        revision: (previous?.revision ?? 0) + 1,
        updated_at: at,
      },
      saved = previous
        ? await tx
            .updateTable("accommodation_places")
            .set(values)
            .where("school_id", "=", school)
            .where("id", "=", id)
            .returningAll()
            .executeTakeFirstOrThrow()
        : await tx
            .insertInto("accommodation_places")
            .values({ id, school_id: school, created_at: at, ...values })
            .returningAll()
            .executeTakeFirstOrThrow();
    const receipt = await this.setupReceipt(
      tx,
      user,
      school,
      actor.person_id,
      id,
      "place",
      saved.revision,
      prepared.prepared.command_id,
      {
        name: input.label,
        room_id: room.id,
        holding_id: input.holding_id,
        active: input.active,
        reason: input.reason,
        recorded_at: at,
      },
    );
    await this.model.finishSetup(tx, user, receipt, prepared.prepared);
    return saved;
  }
  private receipt(
    tx: Tx,
    user: AuthUser,
    stay: Stay,
    actor: string,
    command: string,
    action: StayAction,
    input: Partial<z.infer<typeof accommodationAction>> = {},
  ) {
    return tx
      .insertInto("accommodation_receipts")
      .values({
        id: randomUUID(),
        school_id: stay.school_id,
        stay_id: stay.id,
        revision: stay.revision,
        command_id: command,
        action,
        arrangement_basis: stay.arrangement_basis,
        actor_person_id: actor,
        actor_user_id: user.id,
        note: input.note ?? "",
        observed_at: input.retract
          ? executionNow()
          : input.observed_at
            ? new Date(input.observed_at)
            : null,
        method: input.method ?? null,
        response: input.response ?? null,
        response_for: input.response_for ?? null,
        supersedes_receipt_id: input.supersedes_receipt_id ?? null,
        movement_kind:
          action === "moved_in"
            ? "move_in"
            : action === "moved_out"
              ? "move_out"
              : (input.movement ?? null),
        movement_retracted: input.retract ?? false,
        state: stay.state,
        coordinator_person_id: stay.coordinator_person_id,
        recorder_person_id: stay.recorder_person_id,
        planned_starts_at: stay.planned_starts_at,
        planned_ends_at: stay.planned_ends_at,
        proposed_ends_at: stay.proposed_ends_at,
        accepted_at: stay.accepted_at,
        actual_move_in_at: stay.actual_move_in_at,
        actual_move_out_at: stay.actual_move_out_at,
        destination_space_id: stay.destination_space_id,
        destination_note: stay.destination_note,
        recorded_at: stay.updated_at,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
  }
  async offer(user: AuthUser, school: string, raw: unknown) {
    return this.db.transaction().execute(tx=>this.offerIn(tx,user,school,accommodationOffer.parse(raw))).catch(nativeError);
  }
  private async offerIn(tx:Tx,user:AuthUser,school:string,input:z.infer<typeof accommodationOffer>) {
    const allocated=input.arrangement_basis==="coordinator_allocation",action=allocated?"allocated":"offered";
        const actor = await this.access.manager(tx, user, school);
        await this.lock(tx, school);
        const existing = await tx
            .selectFrom("accommodation_stays")
            .selectAll()
            .where("school_id", "=", school)
            .where("id", "=", input.command_id)
            .executeTakeFirst(),
          prepared = await this.model.prepare(
            tx,
            user,
            actor,
            {
              id: input.command_id,
              school_id: school,
              revision: existing?.revision ?? 0,
            },
            action,
            input,
            "accommodation.manage",
            {
              coordinator_person_id: input.coordinator_person_id,
              recorder_person_id: input.recorder_person_id,
              resident_person_id: input.resident_person_id,
              ...(input.hostel_eligibility_review ? { hostel_eligibility_review: input.hostel_eligibility_review } : {}),
            },
          );
        if (prepared.replay) return this.result(tx, user, existing!);
        await this.person(tx, school, input.resident_person_id);
        if (
          !(await this.endpoint(tx, school, input.coordinator_person_id)) ||
          !(await this.endpoint(tx, school, input.recorder_person_id))
        )
          fail("Name a current app-enabled coordinator and physical recorder.");
        const room = await this.roomIn(tx, school, input.room_id, true);
        if (!room.active) fail("Choose an active residential room.");
        if (input.expected_room_timezone) {
          const source = await tx.selectFrom("campus_spaces as space")
            .innerJoin("institution_campuses as campus", join => join
              .onRef("campus.school_id", "=", "space.school_id")
              .onRef("campus.id", "=", "space.campus_id"))
            .select("campus.timezone")
            .where("space.school_id", "=", school)
            .where("space.id", "=", room.space_id)
            .forShare()
            .executeTakeFirst();
          if (source?.timezone !== input.expected_room_timezone)
            fail("The room time zone changed. Review the planned dates and times again.");
        }
        const hostelRules = await this.hostelRules(tx, school, room.space_id);
        const reviewed = input.hostel_eligibility_review ?? [];
        if (reviewed.length !== hostelRules.length || !hostelRules.every(rule => reviewed.some(entry =>
          entry.hostel_id === rule.hostel_id && entry.revision === rule.revision))) {
          fail('Review the current hostel eligibility rules for this resident before saving.');
        }
        if (input.origin_space_id)
          await this.space(tx, school, input.origin_space_id);
        if (input.repair_id) {
          const repair = await tx
            .selectFrom("facilities_repairs")
            .selectAll()
            .where("school_id", "=", school)
            .where("id", "=", input.repair_id)
            .executeTakeFirst();
          if (
            !repair ||
            ![
              repair.reporter_person_id,
              repair.recorder_person_id,
              repair.coordinator_person_id,
              repair.handler_person_id,
              repair.verifier_person_id,
            ].includes(actor.person_id)
          )
            throw new ForbiddenException(
              "Only an exact participant may link this private repair.",
            );
        }
        const starts = new Date(input.starts_at),
          ends = new Date(input.ends_at);
        if (ends <= starts || ends <= executionNow())
          fail(
            "Choose a planned interval ending after its start and after now.",
          );
        const at = executionNow(),
          values: Stay = {
            id: input.command_id,
            school_id: school,
            resident_person_id: input.resident_person_id,
            coordinator_person_id: input.coordinator_person_id,
            recorder_person_id: input.recorder_person_id,
            recorded_by_user_id: user.id,
            room_id: input.room_id,
            place_id: input.place_id,
            repair_id: input.repair_id,
            origin_space_id: input.origin_space_id,
            origin_note: input.origin_note,
            instructions: input.instructions,
            access_mode: input.access_mode,
            arrangement_basis: input.arrangement_basis ?? "resident_offer",
            state: allocated ? "accepted" : "offered",
            room_timezone: input.expected_room_timezone ?? null,
            planned_starts_at: starts,
            planned_ends_at: ends,
            proposed_ends_at: null,
            accepted_at: allocated ? at : null,
            actual_move_in_at: null,
            actual_move_out_at: null,
            destination_space_id: null,
            destination_note: "",
            revision: 1,
            created_at: at,
            updated_at: at,
            coordination_receipt: {},
          };
        await this.capacity(tx, values);
        const stay = await tx
            .insertInto("accommodation_stays")
            .values(values)
            .returningAll()
            .executeTakeFirstOrThrow(),
          receipt = await this.receipt(
            tx,
            user,
            stay,
            actor.person_id,
            prepared.prepared.command_id,
            action,
            hostelRules.length ? { note: 'The arranging user confirmed the resident meets the current hostel eligibility rules.' } : {},
          );
        await this.model.finish(
          tx,
          user,
          stay,
          receipt,
          prepared.prepared,
          "accommodation.manage",
          await this.next(tx, stay),
          await this.audience(tx, stay),
        );
        if (allocated)
          await retainOperatingDestination(
            tx,
            user,
            school,
            "accommodation",
            accommodationHref(stay.id),
            { onlyPending: true, source: "accepted_accommodation_arrangement" },
          );
        return this.result(tx, user, await this.stay(tx, school, stay.id));
  }
  private async result(tx: Tx, user: AuthUser, stay: Stay) {
    const actor = await this.access.campus(tx, user, stay.school_id);
    if (!this.participants(stay).includes(actor.person_id))
      return { id: stay.id, revision: stay.revision, access_transferred: true };
    return this.detailIn(tx, user, stay);
  }
  async act(user: AuthUser, school: string, id: string, raw: unknown) {
    return this.db.transaction().execute(tx=>this.actIn(tx,user,school,id,accommodationAction.parse(raw))).catch(nativeError);
  }
  private async actIn(tx:Tx,user:AuthUser,school:string,id:string,input:z.infer<typeof accommodationAction>) {
        await this.lock(tx, school);
        let stay = await this.stay(tx, school, id, true);
        const permission = await this.readable(tx, user, stay),
          actor = permission.actor,
          coordinator = actor.person_id === stay.coordinator_person_id,
          recorder = actor.person_id === stay.recorder_person_id,
          resident = actor.person_id === stay.resident_person_id,
          active = ["offered", "accepted"].includes(stay.state),
          routeReady = await this.routeReady(tx, stay);
        if (
          ([
            "accept",
            "decline",
            "accept_extension",
            "decline_extension",
          ].includes(input.action) &&
            !resident) ||
          (["move_in", "move_out", "correct_move"].includes(input.action) &&
            !recorder) ||
          (["record_response", "extend", "change_end", "cancel", "close"].includes(
            input.action,
          ) &&
            !coordinator) ||
          (input.action === "reassign" && !coordinator && !permission.recovery)
        )
          throw new ForbiddenException(
            "Only the exact current responsible person can perform this stay action.",
          );
        const actions: Record<
            z.infer<typeof accommodationAction>["action"],
            StayAction
          > = {
            accept: "accepted",
            decline: "declined",
            record_response: "response_recorded",
            move_in: "moved_in",
            move_out: "moved_out",
            extend: "extension_offered",
            change_end: "end_changed",
            accept_extension: "extension_accepted",
            decline_extension: "extension_declined",
            cancel: "cancelled",
            correct_move: "movement_corrected",
            reassign: "reassigned",
            close: "closed",
          },
          action = actions[input.action],
          capability = permission.recovery
            ? "accommodation.manage"
            : coordinator
              ? "accommodation.coordinate"
              : resident
                ? "accommodation.respond"
                : "accommodation.record",
          prepared = await this.model.prepare(
            tx,
            user,
            actor,
            stay,
            action,
            input,
            capability,
            {
              resident_person_id: stay.resident_person_id,
              coordinator_person_id: stay.coordinator_person_id,
              recorder_person_id: stay.recorder_person_id,
            },
          );
        if (prepared.replay) return this.result(tx, user, stay);
        if (!active)
          fail(
            "This arrangement has ended. Its retained record remains available.",
          );
        const previous =
            stay.coordination_receipt as AccommodationCoordinationReceipt,
          patch: Partial<Stay> = {
            revision: stay.revision + 1,
            updated_at: executionNow(),
          },
          observed = input.observed_at ? new Date(input.observed_at) : null;
        let accepted = false;
        if (
          [
            "accept",
            "decline",
            "accept_extension",
            "decline_extension",
            "record_response",
          ].includes(input.action)
        ) {
          if (stay.arrangement_basis !== "resident_offer")
            fail("This room was assigned directly; no resident decision is required.");
          const assisted = input.action === "record_response",
            extension = assisted
              ? input.response_for === "extension"
              : input.action.endsWith("_extension"),
            response = assisted
              ? input.response
              : input.action.startsWith("accept")
                ? "accept"
                : "decline";
          if (assisted) {
            if (resident) fail("Use your own Accept or Decline action.");
            if (
              !observed ||
              !input.method ||
              input.note.length < 3 ||
              !input.response ||
              !input.response_for
            )
              fail(
                "Record how and when this resident gave their actual response.",
              );
            if (observed > executionNow() || observed < stay.created_at)
              fail(
                "The response observation must be between the offer and now.",
              );
          } else if (!routeReady)
            fail(
              "This exact response invitation is unavailable. Ask the coordinator to recover it.",
            );
          if (extension) {
            if (!stay.proposed_ends_at || stay.state !== "accepted")
              fail("There is no pending extension to respond to.");
            if (response === "accept") {
              patch.planned_ends_at = stay.proposed_ends_at;
              accepted = true;
            }
            patch.proposed_ends_at = null;
          } else {
            if (stay.state !== "offered")
              fail("Only the current offer can be accepted or declined.");
            if (stay.planned_ends_at <= executionNow())
              fail(
                "The planned interval has passed. Ask the coordinator for a current offer.",
              );
            patch.state = response === "accept" ? "accepted" : "declined";
            if (response === "accept") {
              patch.accepted_at = executionNow();
              accepted = true;
            }
          }
        } else if (input.action === "move_in") {
          if (
            stay.state !== "accepted" ||
            stay.actual_move_in_at ||
            !routeReady
          )
            fail(
              "Accept the current arrangement before recording its first move-in.",
            );
          if (
            !observed ||
            observed > executionNow() ||
            observed < stay.planned_starts_at ||
            observed >= stay.planned_ends_at
          )
            fail(
              "Record an actual move-in time inside the accepted planned interval, no later than now.",
            );
          await this.capacity(tx, stay, true);
          await this.physicalCapacity(tx, stay, observed, null);
          patch.actual_move_in_at = observed;
        } else if (input.action === "move_out") {
          if (!stay.actual_move_in_at || stay.actual_move_out_at || !routeReady)
            fail("Only a current actual resident can be moved out.");
          if (
            !observed ||
            observed > executionNow() ||
            observed < stay.actual_move_in_at
          )
            fail(
              "Record an actual move-out time after move-in, no later than now.",
            );
          if (input.destination_space_id)
            await this.space(tx, school, input.destination_space_id);
          if (!input.destination_space_id && input.destination_note.length < 3)
            fail(
              "Record the actual destination or a short unlinked description.",
            );
          patch.actual_move_out_at = observed;
          patch.destination_space_id = input.destination_space_id ?? null;
          patch.destination_note = input.destination_note;
          patch.proposed_ends_at = null;
        } else if (input.action === "extend") {
          if (
            stay.arrangement_basis !== "resident_offer" ||
            stay.state !== "accepted" ||
            stay.actual_move_out_at ||
            stay.proposed_ends_at
          )
            fail(
              "Only a current accepted stay without a pending amendment can be extended.",
            );
          if (
            !input.ends_at ||
            new Date(input.ends_at) <= stay.planned_ends_at ||
            new Date(input.ends_at) <= executionNow() ||
            input.note.length < 3
          )
            fail(
              "Choose a later expected end and say why the change is proposed.",
            );
          patch.proposed_ends_at = new Date(input.ends_at);
          await this.capacity(tx, { ...stay, ...patch });
        } else if (input.action === "change_end") {
          const end = input.ends_at ? new Date(input.ends_at) : null;
          if (
            stay.arrangement_basis !== "coordinator_allocation" ||
            stay.state !== "accepted" ||
            stay.actual_move_out_at ||
            stay.proposed_ends_at ||
            !end ||
            end <= executionNow() ||
            end <= stay.planned_starts_at ||
            (stay.actual_move_in_at && end <= stay.actual_move_in_at) ||
            end.getTime() === stay.planned_ends_at.getTime() ||
            input.note.length < 3
          )
            fail("Choose a new future end date and add a short reason for the assignment change.");
          patch.planned_ends_at = end;
          await this.capacity(tx, { ...stay, ...patch });
        } else if (input.action === "cancel") {
          if (stay.actual_move_in_at)
            fail(
              "Record the resident’s actual move-out; cancellation cannot remove occupancy.",
            );
          if (stay.access_mode === "tracked_required") {
            const access = await this.accessSummary(tx, user, stay);
            if (access.pending_access_loan || access.access_loans.some(loan => loan.return_required && loan.outstanding > 0))
              fail("Link any issued temporary item and record its return before withdrawing this stay.");
          }
          if (input.note.length < 3) fail("Add a short withdrawal reason.");
          patch.state = "cancelled";
          patch.proposed_ends_at = null;
        } else if (input.action === "correct_move") {
          if (
            !input.supersedes_receipt_id ||
            !input.movement ||
            (!input.retract && !observed) ||
            input.note.length < 3 ||
            (observed && observed > executionNow())
          )
            fail(
              "Choose the movement evidence, corrected observation time and reason.",
            );
          const receipt = await tx
            .selectFrom("accommodation_receipts")
            .selectAll()
            .where("school_id", "=", school)
            .where("stay_id", "=", id)
            .where("id", "=", input.supersedes_receipt_id)
            .executeTakeFirst();
          if (
            !receipt ||
            !["moved_in", "moved_out", "movement_corrected"].includes(
              receipt.action,
            )
          )
            fail("Choose movement evidence from this same stay.");
          const receiptKind =
            receipt.movement_kind ??
            (receipt.action === "moved_in"
              ? "move_in"
              : receipt.action === "moved_out"
                ? "move_out"
                : null);
          if (receiptKind !== input.movement || receipt.movement_retracted)
            fail(
              "Choose the current evidence for this exact kind of movement.",
            );
          if (
            await tx
              .selectFrom("accommodation_receipts")
              .select("id")
              .where("school_id", "=", school)
              .where("stay_id", "=", id)
              .where("supersedes_receipt_id", "=", receipt.id)
              .executeTakeFirst()
          )
            fail(
              "That movement evidence was already superseded. Review the latest observation.",
            );
          const expected =
            input.movement === "move_in"
              ? stay.actual_move_in_at
              : stay.actual_move_out_at;
          if (
            !expected ||
            !receipt.observed_at ||
            receipt.observed_at.getTime() !== expected.getTime()
          )
            fail(
              "That movement evidence was already superseded. Review the latest observation.",
            );
          if (input.retract) {
            if (input.movement === "move_out") {
              if (!stay.actual_move_in_at)
                fail("There is no actual arrival to restore.");
              await this.capacity(tx, stay, true);
              await this.physicalCapacity(
                tx,
                stay,
                stay.actual_move_in_at,
                null,
              );
              patch.actual_move_out_at = null;
              patch.destination_space_id = null;
              patch.destination_note = "";
            } else {
              if (
                stay.actual_move_out_at ||
                (await tx
                  .selectFrom("accommodation_access_loans")
                  .select("id")
                  .where("school_id", "=", school)
                  .where("stay_id", "=", id)
                  .executeTakeFirst())
              )
                fail(
                  "Settle dependent departure or custody evidence before retracting an arrival.",
                );
              patch.actual_move_in_at = null;
            }
          } else if (input.movement === "move_in") {
            if (!observed) fail("Record the corrected observation time.");
            if (
              observed < stay.planned_starts_at ||
              observed >= stay.planned_ends_at ||
              (stay.actual_move_out_at && observed > stay.actual_move_out_at)
            )
              fail(
                "The corrected move-in must fit the accepted arrangement and actual departure.",
              );
            patch.actual_move_in_at = observed;
          } else {
            if (!observed) fail("Record the corrected observation time.");
            if (!stay.actual_move_in_at || observed < stay.actual_move_in_at)
              fail("The corrected departure cannot precede move-in.");
            patch.actual_move_out_at = observed;
            if (input.destination_space_id)
              await this.space(tx, school, input.destination_space_id);
            if (input.destination_space_id !== undefined)
              patch.destination_space_id = input.destination_space_id;
            if (input.destination_note)
              patch.destination_note = input.destination_note;
          }
          if (!input.retract) {
            const lo = patch.actual_move_in_at ?? stay.actual_move_in_at,
              hi = patch.actual_move_out_at ?? stay.actual_move_out_at;
            if (lo) await this.physicalCapacity(tx, stay, lo, hi);
          }
        } else if (input.action === "reassign") {
          if (
            input.note.length < 3 ||
            (!input.coordinator_person_id && !input.recorder_person_id)
          )
            fail(
              "Choose the responsible person to replace and explain the handover.",
            );
          if (input.coordinator_person_id) {
            if (!(await this.endpoint(tx, school, input.coordinator_person_id)))
              fail("Choose a current app-enabled coordinator.");
            patch.coordinator_person_id = input.coordinator_person_id;
          }
          if (input.recorder_person_id) {
            if (!(await this.endpoint(tx, school, input.recorder_person_id)))
              fail("Choose a current app-enabled physical recorder.");
            patch.recorder_person_id = input.recorder_person_id;
          }
          if (
            (patch.coordinator_person_id ?? stay.coordinator_person_id) ===
              stay.coordinator_person_id &&
            (patch.recorder_person_id ?? stay.recorder_person_id) ===
              stay.recorder_person_id &&
            routeReady &&
            !(await this.unavailable(tx, stay))
          )
            fail(
              "These responsible people and their current handoff are already active.",
            );
        } else if (input.action === "close") {
          if (!stay.actual_move_out_at)
            fail("Record the actual move-out before closing.");
          if (!(await this.accessSummary(tx, user, stay)).access_settled)
            fail(
              "Required temporary access is still unresolved. Link the existing loan and record its return through Resources.",
            );
          patch.state = "closed";
          patch.proposed_ends_at = null;
        }
        stay = await tx
          .updateTable("accommodation_stays")
          .set(patch)
          .where("school_id", "=", school)
          .where("id", "=", id)
          .where("revision", "=", stay.revision)
          .returningAll()
          .executeTakeFirstOrThrow();
        if (accepted) await this.capacity(tx, stay);
        const receipt = await this.receipt(
          tx,
          user,
          stay,
          actor.person_id,
          prepared.prepared.command_id,
          action,
          input,
        );
        await this.model.finish(
          tx,
          user,
          stay,
          receipt,
          prepared.prepared,
          capability,
          await this.next(tx, stay),
          await this.audience(tx, stay),
          previous,
        );
        if (accepted)
          await retainOperatingDestination(
            tx,
            user,
            school,
            "accommodation",
            accommodationHref(id),
            { onlyPending: true, source: "accepted_accommodation_arrangement" },
          );
        return this.result(tx, user, await this.stay(tx, school, id));
  }

  /** A physical room transfer is an atomic close and new allocation/move, using
   * the exact existing stay commands and their individual evidence. */
  async transfer(user:AuthUser,school:string,id:string,raw:unknown) {
    const input=z.strictObject({
      expected_revision:z.number().int().positive(),move_out_command_id:z.uuid(),close_command_id:z.uuid(),new_stay_id:z.uuid(),move_in_command_id:z.uuid(),
      room_id:z.uuid(),place_id:z.uuid().nullable(),observed_at:z.iso.datetime({offset:true}),ends_at:z.iso.datetime({offset:true}),
      expected_room_timezone:z.string().min(1).max(80),note:z.string().trim().min(3).max(300),observed:z.literal(true),
      access_mode:z.enum(["no_tracked_item","existing_access","tracked_required"]),
      hostel_eligibility_review:z.array(z.strictObject({hostel_id:z.uuid(),revision:z.number().int().positive()})).optional()
    }).parse(raw);
    if(new Set([id,input.move_out_command_id,input.close_command_id,input.new_stay_id,input.move_in_command_id]).size!==5)
      fail("Use distinct command identities for this transfer.");
    return this.db.transaction().execute(async tx=>{
      await this.lock(tx,school);
      const actor=await this.access.manager(tx,user,school),old=await this.stay(tx,school,id,true);
      if(actor.person_id!==old.coordinator_person_id||actor.person_id!==old.recorder_person_id)
        throw new ForbiddenException("The coordinator and move recorder must both be the current operator for an atomic transfer.");
      if(old.room_id===input.room_id&&old.place_id===input.place_id)fail("Choose a different room or bed.");
      const destination=await this.roomIn(tx,school,input.room_id,true),
        oldRoom=await this.roomIn(tx,school,old.room_id,true);
      const action=(body:unknown)=>accommodationAction.parse(body);
      await this.actIn(tx,user,school,id,action({command_id:input.move_out_command_id,expected_revision:input.expected_revision,
        action:"move_out",note:input.note,observed_at:input.observed_at,destination_space_id:destination.space_id,destination_note:input.note}));
      await this.actIn(tx,user,school,id,action({command_id:input.close_command_id,expected_revision:input.expected_revision+1,action:"close",note:input.note}));
      await this.offerIn(tx,user,school,accommodationOffer.parse({command_id:input.new_stay_id,expected_revision:0,arrangement_basis:"coordinator_allocation",
        resident_person_id:old.resident_person_id,room_id:input.room_id,place_id:input.place_id,coordinator_person_id:old.coordinator_person_id,recorder_person_id:old.recorder_person_id,
        expected_room_timezone:input.expected_room_timezone,hostel_eligibility_review:input.hostel_eligibility_review,origin_space_id:oldRoom.space_id,origin_note:input.note,
        starts_at:input.observed_at,ends_at:input.ends_at,instructions:old.instructions,access_mode:input.access_mode}));
      await this.actIn(tx,user,school,input.new_stay_id,action({command_id:input.move_in_command_id,expected_revision:1,action:"move_in",note:input.note,observed_at:input.observed_at}));
      return {school_id:school,id:input.new_stay_id,previous_stay_id:id,revision:2,move_in_command_id:input.move_in_command_id};
    }).catch(nativeError);
  }
  async linkAccess(user: AuthUser, school: string, id: string, raw: unknown) {
    const input = accommodationLoan.parse(raw);
    return this.db
      .transaction()
      .execute(async (tx) => {
        await this.lock(tx, school);
        let stay = await this.stay(tx, school, id, true);
        const permission = await this.readable(tx, user, stay);
        if (
          ![stay.coordinator_person_id, stay.recorder_person_id].includes(
            permission.actor.person_id,
          )
        )
          throw new ForbiddenException(
            "Only this stay’s coordinator or recorder may link access custody.",
          );
        const prepared = await this.model.prepare(
          tx,
          user,
          permission.actor,
          stay,
          "access_linked",
          input,
          "accommodation.record",
          {
            resident_person_id: stay.resident_person_id,
            coordinator_person_id: stay.coordinator_person_id,
            recorder_person_id: stay.recorder_person_id,
          },
        );
        if (prepared.replay) return this.detailIn(tx, user, stay);
        const routeWasReady = await this.routeReady(tx, stay);
        if (!["offered", "accepted"].includes(stay.state))
          fail("Link access to a current arrangement.");
        const loan = await this.loans.accommodationCustody(
          tx,
          user,
          school,
          id,
          input.loan_id,
        );
        if (stay.access_mode === "no_tracked_item")
          fail(
            "This arrangement explicitly has no tracked access item. Create a corrected arrangement rather than silently changing its access policy.",
          );
        if (stay.access_mode === "tracked_required" && !input.return_required)
          fail(
            "Temporary access items on this arrangement require a physical return.",
          );
        if (stay.access_mode === "existing_access" && input.return_required)
          fail(
            "Retained existing access is not a temporary return-required item. Use the tracked-access mode on a new arrangement.",
          );
        if (
          input.return_required &&
          (await tx
            .selectFrom("accommodation_access_loans")
            .select("id")
            .where("school_id", "=", school)
            .where("loan_id", "=", loan.loan_id)
            .where("return_required", "=", true)
            .where("stay_id", "!=", id)
            .executeTakeFirst())
        )
          fail(
            "This exact temporary-access loan is already accountable to another stay.",
          );
        if (
          await tx
            .selectFrom("accommodation_access_loans")
            .select("id")
            .where("school_id", "=", school)
            .where("stay_id", "=", id)
            .where("loan_id", "=", loan.loan_id)
            .executeTakeFirst()
        )
          fail("This existing loan is already linked.");
        const previous =
          stay.coordination_receipt as AccommodationCoordinationReceipt;
        stay = await tx
          .updateTable("accommodation_stays")
          .set({ revision: stay.revision + 1, updated_at: executionNow() })
          .where("school_id", "=", school)
          .where("id", "=", id)
          .returningAll()
          .executeTakeFirstOrThrow();
        const receipt = await this.receipt(
          tx,
          user,
          stay,
          permission.actor.person_id,
          prepared.prepared.command_id,
          "access_linked",
          { note: input.note },
        );
        await tx
          .insertInto("accommodation_access_loans")
          .values({
            id: randomUUID(),
            school_id: school,
            stay_id: id,
            loan_id: input.loan_id,
            return_required: input.return_required,
            receipt_revision: stay.revision,
            created_at: stay.updated_at,
          })
          .execute();
        await this.model.finish(
          tx,
          user,
          stay,
          receipt,
          prepared.prepared,
          "accommodation.record",
          routeWasReady ? await this.next(tx, stay) : null,
          await this.audience(tx, stay),
          previous,
        );
        return this.detailIn(tx, user, await this.stay(tx, school, id));
      })
      .catch(nativeError);
  }
  async confirmation(
    user: AuthUser,
    school: string,
    id: string,
    command: string,
  ) {
    return this.db.transaction().execute(async (tx) => {
      const actor = await this.access.campus(tx, user, school),
        receipt = await this.model.retained(tx, user, school, command);
      if (!receipt) return { state: "not_found" as const };
      if (
        receipt.actor_agent_id !== actor.agent_id ||
        receipt.target.domain_id !== id
      )
        throw new ConflictException(
          "This confirmation belongs to another source or actor.",
        );
      if (receipt.state === "pending") return { state: "pending" as const };
      if (receipt.receipt.terminal_state !== "accepted")
        return { state: "not_accepted" as const };
      const stay = await this.stay(tx, school, id);
      return {
        state: "accepted" as const,
        result: {
          id,
          revision: receipt.receipt.resulting_revision,
          access_transferred: !this.participants(stay).includes(
            actor.person_id,
          ),
        },
      };
    });
  }
  async setupConfirmation(user: AuthUser, school: string, command: string) {
    return this.db.transaction().execute(async (tx) => {
      await this.access.manager(tx, user, school);
      const retained = await this.model.retained(tx, user, school, command);
      if (!retained) return { state: "not_found" as const };
      if (retained.state === "pending") return { state: "pending" as const };
      if (retained.receipt.terminal_state !== "accepted")
        return { state: "not_accepted" as const };
      const receipt = await tx
        .selectFrom("accommodation_setup_receipts")
        .select(["source_id", "revision", "kind"])
        .where("school_id", "=", school)
        .where("command_id", "=", retained.receipt.command_id)
        .executeTakeFirst();
      if (!receipt)
        throw new ConflictException(
          "This command is not a room setup operation.",
        );
      return {
        state: "accepted" as const,
        result: {
          id: receipt.source_id,
          revision: receipt.revision,
          kind: receipt.kind,
        },
      };
    });
  }
  async discovery(user: AuthUser, school: string) {
    return this.db
      .transaction()
      .execute(async (tx) => {
        const actor = await this.access.campus(tx, user, school, true),
          manager = await this.access.manages(tx, user, school, true),
          own = (await sql<{has_stays:boolean}>`SELECT ${accommodationStayPresence(school,actor.person_id)} AS has_stays`.execute(tx)).rows[0]!.has_stays;
        return {
          can_manage: manager,
          can_offer: manager,
          has_stays: own,
        };
      })
      .catch((error) => {
        if (error instanceof ForbiddenException)
          return { can_manage: false, can_offer: false, has_stays: false };
        throw error;
      });
  }
  /** Planned move windows for the resident and their current coordinating team.
   * No movement is inferred from the reservation times. */
  async workspaceSchedule(user: AuthUser, school: string, through: string, timeZone: string, campusId?: string) {
    try { return await this.db.transaction().execute(async tx => {
      const actor = await this.access.campus(tx,user,school, true), manager = await this.access.manages(tx,user,school, true), at = executionNow();
      const rows=(await sql<{ id:string;planned_starts_at:Date;planned_ends_at:Date;room_timezone:string|null;
        actual_move_in_at:Date|null;move_in_recorded_at:Date|null;room_label:string;resident_label:string;resident_person_id:string }>`
        SELECT stay.id,stay.planned_starts_at,stay.planned_ends_at,stay.room_timezone,stay.actual_move_in_at,
          space.name room_label,trim(concat_ws(' ',resident.first_name,resident.last_name)) resident_label,stay.resident_person_id,
          (SELECT receipt.recorded_at FROM accommodation_receipts receipt
            WHERE receipt.school_id=stay.school_id AND receipt.stay_id=stay.id AND receipt.action='moved_in'
              AND receipt.actor_user_id=${user.id}::uuid AND receipt.actual_move_in_at=stay.actual_move_in_at
            ORDER BY receipt.revision DESC LIMIT 1) move_in_recorded_at
        FROM accommodation_stays stay JOIN accommodation_rooms room ON room.school_id=stay.school_id AND room.id=stay.room_id
          JOIN campus_spaces space ON space.school_id=room.school_id AND space.id=room.space_id
          JOIN school_people resident ON resident.school_id=stay.school_id AND resident.id=stay.resident_person_id
        WHERE stay.school_id=${school}::uuid AND stay.state='accepted' AND stay.actual_move_out_at IS NULL
          AND (stay.resident_person_id=${actor.person_id}::uuid OR (${manager} AND ${actor.person_id}::uuid IN(stay.coordinator_person_id,stay.recorder_person_id)))
          AND ${includeCampusLocation(campusId,sql.ref('stay.school_id'),sql.ref('room.space_id'))}
          AND (stay.planned_starts_at AT TIME ZONE ${timeZone})::date<=${through}::date
          AND stay.planned_ends_at>${at} ORDER BY stay.planned_starts_at,stay.id`.execute(tx)).rows;
      return rows.map(row=>({id:row.id,planned_starts_at:iso(row.planned_starts_at)!,planned_ends_at:iso(row.planned_ends_at)!,
        room_timezone:row.room_timezone,actual_move_in_at:iso(row.actual_move_in_at),move_in_recorded_at:iso(row.move_in_recorded_at),room_label:row.room_label,
        resident_label:row.resident_person_id===actor.person_id?null:row.resident_label,href:accommodationHref(row.id)}));
    }); } catch (error) { if (error instanceof ForbiddenException) return []; throw error; }
  }
  async work(
    user: AuthUser,
    school: string,
    scope: { campus_id?: string } = {},
  ): Promise<{
    needs_me: AccommodationWorkRecord[];
    waiting: AccommodationWorkRecord[];
  }> {
    return this.db
      .transaction()
      .execute(async (tx) => {
        const actor = await this.access.campus(tx, user, school, true),
          manager = await this.access.manages(tx, user, school, true);
        const rows = (
          await sql<Stay>`SELECT stay.* FROM accommodation_stays stay WHERE stay.school_id=${school}::uuid AND stay.state IN('offered','accepted')
    AND (${actor.person_id}::uuid NOT IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id)
      OR ${includeCampusLocation(scope.campus_id,sql.ref('stay.school_id'),sql`(SELECT room.space_id FROM accommodation_rooms room WHERE room.school_id=stay.school_id AND room.id=stay.room_id)`)})
    AND(${actor.person_id}::uuid IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id)
      OR ${manager} AND(NOT accommodation_person_available(${school}::uuid,stay.coordinator_person_id) OR NOT accommodation_person_available(${school}::uuid,stay.recorder_person_id))) ORDER BY stay.updated_at,stay.id`.execute(
            tx,
          )
        ).rows;
        const at=executionNow(),people=[...new Set(rows.flatMap(stay=>this.participants(stay)))];
        const recipients=await currentPersonRecipients(tx,school,people,at);
        const endpointCache: EndpointCache=new Map(people.map(person=>[`${school}:${person}`,Promise.resolve(recipients.get(person)??null)]));
        const candidates=await Promise.all(rows.map(async stay=>{
          const next=await this.next(tx,stay,endpointCache),orphan=await this.unavailable(tx,stay,endpointCache);
          const receipt=stay.coordination_receipt as AccommodationCoordinationReceipt;
          return {stay,next,orphan,receipt};
        }));
        const references=candidates.flatMap(candidate=>{
          const {stay,next,receipt}=candidate;
          return next&&receipt.message_id&&!receipt.route_unavailable&&receipt.recipient_user_id===next.user_id
            ? [{candidate,query:{school_id:school,source_domain:"accommodation",source_record_id:stay.id,event_type:receipt.event_type,source_revision:receipt.source_revision,message_id:receipt.message_id}}] : [];
        });
        const readyRoutes=new Set<Stay>();
        for(let start=0;start<references.length;start+=1000){
          const batch=references.slice(start,start+1000),traces=await this.model.coordination.findExactTraces(tx,batch.map(reference=>reference.query));
          for(const [index,trace] of traces.entries())if(trace?.message_open===true)readyRoutes.add(batch[index]!.candidate.stay);
        }
        const summaries=new Map((await this.summaries(tx,rows.filter(stay=>this.participants(stay).includes(actor.person_id)))).map(stay=>[stay.id,stay]));
        const needs_me: AccommodationWorkRecord[] = [],
          waiting: AccommodationWorkRecord[] = [];
        for (const {stay,next,orphan,receipt} of candidates) {
          const participant=this.participants(stay).includes(actor.person_id),ready=readyRoutes.has(stay),
            person=next?recipients.get(next.person_id):null,response=stay.state==="offered"||Boolean(stay.proposed_ends_at);
          // A standing handoff permits a voluntary move, but is not itself
          // unfinished work throughout an ordinary stay or before arrival.
          // Recheck this from the selected world's clock on every projection;
          // reading Work never changes the native arrangement or its DT trace.
          // An unrelated manager's actual orphan-recovery item stays visible.
          if (
            !response &&
            (participant || !orphan) &&
            ready &&
            !stay.actual_move_out_at &&
            (stay.actual_move_in_at
              ? stay.planned_ends_at > at
              : stay.planned_starts_at > at)
          )
            continue;
          const summary = summaries.get(stay.id);
          const settled =
            participant && stay.actual_move_out_at
              ? (await this.accessSummary(tx, user, stay)).access_settled
              : false;
          const record: AccommodationWorkRecord = {
            id: `accommodation-stay:${stay.id}`,
            stay_id: stay.id,
            revision: stay.revision,
            title: participant
              ? (summary?.resident.label ?? "Resident")
              : "Accommodation responsibility needs review",
            ...(participant && summary
              ? {
                  detail: [summary.room.label, summary.place?.label]
                    .filter(Boolean)
                    .join(" · "),
                }
              : {}),
            state: ready
              ? "review_needed"
              : next
                ? "route_unavailable"
                : "needs_reassignment",
            href: accommodationHref(stay.id),
            created_at: iso(stay.updated_at)!,
            due_at: null,
            message_id: receipt.message_id ?? null,
            owner: {
              user_id: next?.user_id ?? null,
              label: person?.label ?? "Responsible person unavailable",
            },
            action: !ready
              ? "recover"
              : response
                ? "respond"
                : stay.actual_move_out_at
                  ? settled
                    ? "coordinate"
                    : "return_access"
                  : stay.planned_ends_at <= at
                    ? "review_end"
                    : "move_in",
          };
          if (manager && orphan && !participant) {
            needs_me.push({
              ...record,
              title: "Accommodation responsibility needs review",
              state: "needs_reassignment",
              action: "recover",
              message_id: null,
              owner: { user_id: user.id, label: "Accommodation manager" },
            });
            continue;
          }
          if (
            next?.user_id === user.id ||
            (!ready &&
              (actor.person_id === stay.coordinator_person_id ||
                (manager && orphan)))
          )
            needs_me.push(record);
          else if (participant)
            waiting.push({
              ...record,
              state: ready ? "waiting_for_review" : record.state,
            });
        }
        return { needs_me, waiting };
      })
      .catch((error) => {
        if (error instanceof ForbiddenException)
          return { needs_me: [], waiting: [] };
        throw error;
      });
  }
}
