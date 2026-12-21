import { mutableTransportStop } from "./transport-route.service.js";
import { currentAccountEndpointsForAccounts } from "../campus-model-core/human-agent-account-projections.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { sql, type Kysely, type RawBuilder, type Selectable, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database, DepartureMode, TransportDutySwapRequestTable } from "../database/types.js";
import { SchoolEventService } from "../school/school-event.service.js";
import { assertActiveSchoolStaffMember, hasScopedSchoolPermission, scopedSchoolPermissionPredicate } from "../roles/authorization.js";
import { assertRiderTransition, assertTripTransition } from "./journey-rules.js";
import type { ResidentialOutingPickupReceipt } from "../../../packages/contracts/src/wire/features/departure/residential-outings.js";
import { matchesOutingPickup } from "./residential-outing-movement.js";
import { residentialPickupItem, residentialPickupSources } from "./residential-outing-pickup.js";
import { TransportDutyModelBridgeService } from "./transport-duty-model-bridge.service.js";

const uuid=z.string().uuid();
const date=z.iso.date();
const mode=z.enum(["guardian_pickup","authorized_collector","independent_departure","school_transport","external_transport"]);
const direction=z.enum(["to_institution","from_institution"]);
type Db=DatabaseService|Transaction<Database>;
type TransportDutyCommandType="request"|"respond"|"decide";

function canonicalJson(value:unknown):unknown {
  if(Array.isArray(value)) return value.map(canonicalJson);
  if(value&&typeof value==="object") return Object.fromEntries(Object.entries(value as Record<string,unknown>)
    .sort(([left],[right])=>left.localeCompare(right)).map(([key,nested])=>[key,canonicalJson(nested)]));
  return value;
}

export function transportDutyCommandHash(operation:TransportDutyCommandType,targetSwapId:string|null,input:unknown) {
  return createHash("sha256").update(JSON.stringify(canonicalJson({operation,target_swap_id:targetSwapId,input}))).digest("hex");
}

@Injectable()
export class DepartureCoordinationService {
  constructor(
    private readonly db:DatabaseService,
    private readonly events:SchoolEventService,
    private readonly transportDutyModel:TransportDutyModelBridgeService,
  ) {}

  async discovery(user: AuthUser, schoolId: string) {
    return { can_manage: user.is_active && user.active_school_id === schoolId &&
      await hasScopedSchoolPermission(this.db,user.id,schoolId,"departure.manage","institution",schoolId) };
  }

  /** Minimal, current journey and change-request sources for the personal
   * workspace. Never loads the operational rosters, contacts or location samples. */
  async workspaceMovement(user:AuthUser,schoolId:string,localDate:string,through:string,timeZone:string,campusId?:string) {
    const blank={trips:[],familyTrips:[],plans:[],requests:[],swaps:[],pickups:[],exceptions:[]};
    const environment=executionEnvironmentStorage.getStore();
    if(!user.is_active||user.active_school_id!==schoolId||environment&&environment.institution_id!==schoolId)return blank;
    return this.db.transaction().execute(async tx=>{
      const at=executionNow();
      const scope=(await sql<{day:string;manager:boolean}>`SELECT (${at}::timestamptz AT TIME ZONE campus.timezone)::date::text AS day,
        ${scopedSchoolPermissionPredicate(user.id,schoolId,'departure.manage','institution',sql`campus.id`,at)} AS manager
        FROM schools campus WHERE campus.id=${schoolId}::uuid AND EXISTS(
          SELECT 1 FROM school_memberships member JOIN users account ON account.id=member.user_id AND account.is_active
          WHERE member.school_id=campus.id AND member.user_id=${user.id}::uuid AND member.is_active)`.execute(tx)).rows[0];
      if(!scope)return blank;
      const {manager,day:schoolDate}=scope;
      const related=sql`SELECT student.id,trim(concat_ws(' ',person.first_name,person.last_name)) label,
        CASE WHEN student.user_id=${user.id}::uuid THEN 'self' ELSE 'dependent' END relation
        FROM students student JOIN school_people person ON person.school_id=student.school_id AND person.id=student.person_id
        WHERE student.school_id=${schoolId}::uuid AND (student.user_id=${user.id}::uuid OR EXISTS(
          SELECT 1 FROM guardian_relationships g JOIN parents p ON p.id=g.guardian_id AND p.user_id=${user.id}::uuid
          WHERE g.school_id=student.school_id AND g.student_id=student.id))`;
      // A transport route has no recorded campus. Narrow a learner's own dated
      // plan only where their effective primary class campus is known.
      const learnerPlacements=(student:ReturnType<typeof sql>,day:ReturnType<typeof sql>)=>sql`
        SELECT placement.campus_id FROM enrollments e JOIN class_campus_placements placement ON placement.school_id=${schoolId}::uuid AND placement.class_section_id=e.class_section_id
        WHERE e.student_id=${student} AND e.is_active AND placement.is_primary AND placement.effective_from<=${day} AND (placement.effective_until IS NULL OR placement.effective_until>=${day})`;
      const learnerCampus=(student:ReturnType<typeof sql>,day:ReturnType<typeof sql>)=>campusId?sql`(
        NOT EXISTS(${learnerPlacements(student,day)}) OR ${campusId}::uuid IN(${learnerPlacements(student,day)}))` : sql`true`;
      const familyTripsQuery=sql<{id:string;revision:number;student_id:string;student_label:string;relation:'self'|'dependent';route_name:string;direction:'to_institution'|'from_institution';state:'planned'|'boarding'|'in_progress';service_date:string;starts_at:Date;timezone:string;stop_name:string;stop_time_known:boolean}>`
        SELECT t.id,t.revision,related.id student_id,related.label student_label,related.relation,
          route.name route_name,t.direction,t.state,t.service_date::text,
          (t.service_date+COALESCE(stop.planned_time,t.scheduled_departure_time)) AT TIME ZONE campus.timezone starts_at,campus.timezone,stop.name stop_name,stop.planned_time IS NOT NULL stop_time_known
        FROM related JOIN transport_trip_roster rider ON rider.school_id=${schoolId}::uuid AND rider.student_id=related.id
          JOIN transport_trips t ON t.school_id=rider.school_id AND t.id=rider.trip_id
          JOIN transport_routes route ON route.school_id=t.school_id AND route.id=t.route_id
          JOIN transport_stops stop ON stop.id=rider.stop_id AND stop.school_id=t.school_id JOIN schools campus ON campus.id=t.school_id
          LEFT JOIN departure_policies policy ON policy.school_id=t.school_id
        WHERE t.state IN('planned','boarding','in_progress') AND rider.state IN('expected','boarded','exception')
          AND COALESCE(policy.enabled,true) AND (policy.enabled_modes IS NULL OR 'school_transport'=ANY(policy.enabled_modes))
          AND t.service_date>=${schoolDate}::date AND (((t.service_date+t.scheduled_departure_time) AT TIME ZONE campus.timezone) AT TIME ZONE ${timeZone})::date<=${through}::date
          AND (t.direction='to_institution' OR EXISTS(SELECT 1 FROM departure_plans p WHERE p.school_id=t.school_id AND p.student_id=rider.student_id AND p.trip_id=t.id AND p.is_current AND p.state NOT IN ('completed','cancelled')))
          AND ${learnerCampus(sql`related.id`,sql`t.service_date`)}`;
      const plansQuery=sql<{id:string;revision:number;student_id:string;student_label:string;relation:'self'|'dependent';service_date:string;mode:DepartureMode;state:string}>`
        SELECT p.id,p.revision,related.id student_id,related.label student_label,related.relation,p.service_date::text,p.mode,p.state
        FROM related JOIN departure_plans p ON p.school_id=${schoolId}::uuid AND p.student_id=related.id
          LEFT JOIN departure_policies policy ON policy.school_id=p.school_id
        WHERE p.is_current AND p.state IN('planned','change_pending','ready','exception') AND p.mode<>'school_transport'
          AND COALESCE(policy.enabled,true) AND p.service_date BETWEEN ${localDate}::date AND ${through}::date
          AND ${learnerCampus(sql`related.id`,sql`p.service_date`)}`;
      const requestsQuery=sql<{id:string;revision:number;student_id:string;student_label:string;requested_mode:DepartureMode;service_date:string;created_at:Date;waiting:boolean}>`
        SELECT req.id,req.revision,req.student_id,trim(concat_ws(' ',person.first_name,person.last_name)) student_label,
          req.requested_mode,req.service_date::text,req.created_at,(req.requester_user_id=${user.id}::uuid AND EXISTS(
            SELECT 1 FROM related WHERE related.id=req.student_id AND related.relation='dependent')) waiting
        FROM departure_change_requests req JOIN students student ON student.id=req.student_id AND student.school_id=req.school_id
          JOIN school_people person ON person.school_id=student.school_id AND person.id=student.person_id
        WHERE req.school_id=${schoolId}::uuid AND req.status='submitted' AND ${learnerCampus(sql`req.student_id`,sql`req.service_date`)}
          AND (${manager} OR req.requester_user_id=${user.id}::uuid AND EXISTS(SELECT 1 FROM related WHERE related.id=req.student_id AND related.relation='dependent'))`;
      const exceptionsQuery=sql<{id:string;revision:number;student_id:string;student_label:string;service_date:string;mode:DepartureMode;created_at:Date}>`
        SELECT p.id,p.revision,p.student_id,trim(concat_ws(' ',person.first_name,person.last_name)) student_label,p.service_date::text,p.mode,p.created_at
        FROM departure_plans p JOIN students student ON student.id=p.student_id AND student.school_id=p.school_id
          JOIN school_people person ON person.school_id=student.school_id AND person.id=student.person_id
        WHERE ${manager} AND p.school_id=${schoolId}::uuid AND p.is_current AND p.state='exception' AND p.mode<>'school_transport'
          AND ${learnerCampus(sql`p.student_id`,sql`p.service_date`)}`;
      const candidateTripsQuery=sql<{id:string;revision:number;route_name:string;state:'planned'|'boarding'|'in_progress';service_date:string;starts_at:Date;
        assignment:'pending'|'accepted'|'declined';assigned_collector_user_id:string;owns:boolean;created_at:Date;direction:'to_institution'|'from_institution';controls_available:boolean;timezone:string;overdue:boolean}>`
        SELECT t.id,t.revision,route.name route_name,t.state,t.service_date::text,t.created_at,t.direction,t.collector_assignment_status assignment,t.assigned_collector_user_id,
          (t.service_date+t.scheduled_departure_time) AT TIME ZONE campus.timezone starts_at,campus.timezone,t.service_date<${schoolDate}::date AS overdue,
          COALESCE(t.assigned_collector_user_id=${user.id}::uuid AND ${scopedSchoolPermissionPredicate(user.id,schoolId,'departure.collect','trip',sql`t.id`,at)},false) AS owns,
          t.service_date=${schoolDate}::date AND (t.state IN('boarding','in_progress') OR (
            ${at}>=((t.service_date+t.scheduled_departure_time) AT TIME ZONE campus.timezone)-make_interval(mins=>COALESCE(rules.journey_lead_minutes,30))
            AND COALESCE(policy.enabled,true) AND (policy.enabled_modes IS NULL OR 'school_transport'=ANY(policy.enabled_modes)))) controls_available
        FROM transport_trips t JOIN transport_routes route ON route.id=t.route_id AND route.school_id=t.school_id JOIN schools campus ON campus.id=t.school_id
          LEFT JOIN departure_policies policy ON policy.school_id=t.school_id LEFT JOIN institution_operating_rules rules ON rules.school_id=t.school_id
        WHERE t.school_id=${schoolId}::uuid AND t.state IN('planned','boarding','in_progress')
          AND (t.service_date>=${schoolDate}::date OR ${manager})
          AND (${manager} OR t.assigned_collector_user_id=${user.id}::uuid)
          AND ((((t.service_date+t.scheduled_departure_time) AT TIME ZONE campus.timezone) AT TIME ZONE ${timeZone})::date<=${through}::date
            OR t.assigned_collector_user_id=${user.id}::uuid AND t.collector_assignment_status='pending'
            OR ${manager} AND (t.state IN('boarding','in_progress') OR t.collector_assignment_status='declined'))`;
      const swapsQuery=sql<{id:string;revision:number;status:'submitted'|'accepted';created_at:Date;target_name:string;route_name:string;requester_trip_id:string;target_trip_id:string|null}>`
        SELECT swap.id,swap.revision,swap.status,swap.created_at,trim(concat_ws(' ',target.first_name,target.last_name)) target_name,route.name route_name,
          swap.requester_trip_id,swap.target_trip_id
        FROM transport_duty_swap_requests swap JOIN transport_trips trip ON trip.school_id=swap.school_id AND trip.id=swap.requester_trip_id
          JOIN transport_routes route ON route.school_id=trip.school_id AND route.id=trip.route_id JOIN users target ON target.id=swap.target_user_id
        WHERE swap.school_id=${schoolId}::uuid AND swap.requester_user_id=${user.id}::uuid AND swap.status IN('submitted','accepted')
          AND EXISTS(SELECT 1 FROM school_memberships m WHERE m.school_id=swap.school_id AND m.user_id=${user.id}::uuid AND m.is_active AND m.role IN('staff','admin'))`;
      type SourceRow<T> = T extends RawBuilder<infer Row> ? { [Key in keyof Row]: Row[Key] extends Date ? string : Row[Key] } : never;
      const sources=(await sql<{
        familyTrips:SourceRow<typeof familyTripsQuery>[]; plans:SourceRow<typeof plansQuery>[];
        requests:SourceRow<typeof requestsQuery>[]; exceptions:SourceRow<typeof exceptionsQuery>[];
        candidateTrips:SourceRow<typeof candidateTripsQuery>[]; swaps:SourceRow<typeof swapsQuery>[];
      }>`WITH related AS MATERIALIZED (${related})
        SELECT (SELECT COALESCE(jsonb_agg(item ORDER BY starts_at,id,student_id),'[]'::jsonb) FROM (${familyTripsQuery}) item) AS "familyTrips",
          (SELECT COALESCE(jsonb_agg(item ORDER BY service_date,id),'[]'::jsonb) FROM (${plansQuery}) item) AS plans,
          (SELECT COALESCE(jsonb_agg(item ORDER BY service_date,id),'[]'::jsonb) FROM (${requestsQuery}) item) AS requests,
          (SELECT COALESCE(jsonb_agg(item ORDER BY service_date,id),'[]'::jsonb) FROM (${exceptionsQuery}) item) AS exceptions,
          (SELECT COALESCE(jsonb_agg(item ORDER BY starts_at,id),'[]'::jsonb) FROM (${candidateTripsQuery}) item) AS "candidateTrips",
          (SELECT COALESCE(jsonb_agg(item ORDER BY created_at,id),'[]'::jsonb) FROM (${swapsQuery}) item) AS swaps`.execute(tx)).rows[0]!;
      // PostgreSQL JSON is the batched transport format. Preserve the owner
      // service's typed instants and ordering at its existing boundary.
      const familyTrips=sources.familyTrips.map(row=>({...row,starts_at:new Date(row.starts_at)}));
      const plans=sources.plans;
      const requests=sources.requests.map(row=>({...row,created_at:new Date(row.created_at)}));
      const exceptions=sources.exceptions.map(row=>({...row,created_at:new Date(row.created_at)}));
      const trips=sources.candidateTrips.filter(trip=>trip.owns||manager).map(trip=>({...trip,manager,
        starts_at:new Date(trip.starts_at),created_at:new Date(trip.created_at)}));
      const swaps=sources.swaps.map(row=>({...row,created_at:new Date(row.created_at)}));
      const pendingSwaps=[];
      for(const swap of swaps) {
        const window = (await this.journeyWindow(tx,swap.requester_trip_id)).duty_change_available
          && (!swap.target_trip_id || (await this.journeyWindow(tx,swap.target_trip_id)).duty_change_available);
        pendingSwaps.push({...swap,window});
      }
      const pickups=manager?(await residentialPickupSources(tx,schoolId,undefined,false,{uncapped:true,...(campusId?{campusId}:{})})).map(residentialPickupItem):[];
      return {trips,familyTrips,plans,requests,swaps:pendingSwaps,pickups,exceptions};
    });
  }

  private async membership(user:AuthUser,schoolId:string,admin=false,db:Kysely<Database>=this.db) {
    uuid.parse(schoolId);
    const row=await db.selectFrom("school_memberships").selectAll().where("school_id","=",schoolId).where("user_id","=",user.id).where("is_active","=",true).executeTakeFirst();
    if(!row || (admin && !await hasScopedSchoolPermission(db,user.id,schoolId,"departure.manage","institution",schoolId))) throw new ForbiddenException(admin?"Departure management permission is required.":"This institution is not available to your account.");
    return row;
  }

  // Coordinate trip/plan/authority changes in a consistent lock order, including
  // empty (not yet created) plans. No network work is performed under this lock.
  private async lockSchool(tx:Transaction<Database>,schoolId:string) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`departure:${schoolId}`},0))`.execute(tx);
  }

  private async managedWrite(tx:Transaction<Database>,user:AuthUser,schoolId:string) {
    await this.lockSchool(tx,schoolId);
    if(!await hasScopedSchoolPermission(tx,user.id,schoolId,"departure.manage","institution",schoolId)) throw new ForbiddenException("Departure management permission is no longer active.");
  }

  private async operatingTrip(tx:Transaction<Database>,user:AuthUser,tripId:string) {
    uuid.parse(tripId);
    const reference=await tx.selectFrom("transport_trips").select("school_id").where("id","=",tripId).executeTakeFirst();
    if(!reference) throw new NotFoundException("Trip not found.");
    await this.lockSchool(tx,reference.school_id);
    const trip=await tx.selectFrom("transport_trips").selectAll().where("id","=",tripId).forUpdate().executeTakeFirstOrThrow();
    if(trip.assigned_collector_user_id!==user.id || !await hasScopedSchoolPermission(tx,user.id,trip.school_id,"departure.collect","trip",trip.id)) throw new ForbiddenException("Only the currently assigned collector can operate this journey.");
    return trip;
  }

  private async managedTrip(tx:Transaction<Database>,user:AuthUser,schoolId:string,tripId:string) {
    uuid.parse(tripId); await this.managedWrite(tx,user,schoolId);
    const trip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",schoolId).where("id","=",tripId).forUpdate().executeTakeFirst();
    if(!trip) throw new NotFoundException("Journey not found in this institution.");
    return trip;
  }

  private async localDate(db:Db,schoolId:string) {
    return (await sql<{date:string}>`SELECT (now() AT TIME ZONE timezone)::date::text AS date FROM schools WHERE id=${schoolId}::uuid`.execute(db)).rows[0]!.date;
  }

  private async journeyWindow(db:Db,tripId:string) {
    const result=await sql<{controls_open_at:Date;controls_available:boolean;duty_change_available:boolean}>`SELECT
      ((t.service_date+t.scheduled_departure_time) AT TIME ZONE s.timezone)-make_interval(mins => COALESCE(r.journey_lead_minutes,30)) controls_open_at,
      now()>=((t.service_date+t.scheduled_departure_time) AT TIME ZONE s.timezone)-make_interval(mins => COALESCE(r.journey_lead_minutes,30))
        AND (now() AT TIME ZONE s.timezone)::date<=t.service_date controls_available,
      t.state='planned' AND t.roster_frozen_at IS NULL
        AND now()<((t.service_date+t.scheduled_departure_time) AT TIME ZONE s.timezone)-make_interval(mins => COALESCE(r.journey_lead_minutes,30)) duty_change_available
      FROM transport_trips t JOIN schools s ON s.id=t.school_id LEFT JOIN institution_operating_rules r ON r.school_id=s.id WHERE t.id=${tripId}::uuid`.execute(db);
    return result.rows[0]!;
  }

  private async assertDutyChangeWindow(db:Db,tripId:string) {
    if(!(await this.journeyWindow(db,tripId)).duty_change_available) throw new ConflictException("Duty changes are closed by the institution's journey operating window. Contact school operations for urgent cover.");
  }

  private async schoolAudience(db:Db,schoolId:string) {
    return (await db.selectFrom("school_memberships").select("user_id").where("school_id","=",schoolId).where("is_active","=",true).where("role","in",["admin","staff"]).execute()).map(r=>r.user_id);
  }

  private async familyAudience(db:Db,studentId:string) {
    const result=await sql<{user_id:string}>`SELECT DISTINCT user_id FROM (
      SELECT s.user_id FROM students s JOIN users u ON u.id=s.user_id AND u.is_active WHERE s.id=${studentId}::uuid
      UNION SELECT p.user_id FROM guardian_relationships gr JOIN parents p ON p.id=gr.guardian_id
        JOIN users u ON u.id=p.user_id AND u.is_active WHERE gr.student_id=${studentId}::uuid
    ) linked WHERE user_id IS NOT NULL`.execute(db);
    return result.rows.map(r=>r.user_id);
  }

  private async guardianAudience(db:Db,schoolId:string,studentId:string) {
    const result=await sql<{user_id:string}>`SELECT DISTINCT parent.user_id
      FROM guardian_relationships relationship
      JOIN parents parent ON parent.id=relationship.guardian_id
      JOIN users account ON account.id=parent.user_id AND account.is_active AND account.role='parent'
      JOIN school_memberships membership ON membership.school_id=relationship.school_id
        AND membership.user_id=parent.user_id AND membership.role='guardian' AND membership.is_active
      WHERE relationship.school_id=${schoolId}::uuid AND relationship.student_id=${studentId}::uuid
        AND parent.user_id IS NOT NULL`.execute(db);
    return result.rows.map(row=>row.user_id);
  }

  private async requestGuardianAudience(db:Db,request:{
    school_id:string;student_id:string;requester_user_id:string|null;requester_person_id:string|null;
  }) {
    const result=await sql<{user_id:string}>`SELECT DISTINCT parent.user_id
      FROM guardian_relationships relationship
      JOIN parents parent ON parent.id=relationship.guardian_id
      LEFT JOIN guardian_school_profiles profile ON profile.school_id=relationship.school_id
        AND profile.guardian_id=relationship.guardian_id
      JOIN users account ON account.id=parent.user_id AND account.is_active AND account.role='parent'
      JOIN school_memberships membership ON membership.school_id=relationship.school_id
        AND membership.user_id=parent.user_id AND membership.role='guardian' AND membership.is_active
      WHERE relationship.school_id=${request.school_id}::uuid
        AND relationship.student_id=${request.student_id}::uuid
        AND parent.user_id IS NOT NULL
        AND (parent.user_id=${request.requester_user_id}::uuid OR profile.person_id=${request.requester_person_id}::uuid)`
      .execute(db);
    return result.rows.map(row=>row.user_id);
  }

  private async enqueueParentAttention(db:Db,input:{
    schoolId:string;studentId:string;recipientUserIds:string[];
    eventType:"departure.updated"|"transport.updated";
    aggregateType:"departure_request"|"transport_trip"|"departure_plan";
    aggregateId:string;sourceKind:"departure_request_decision"|"transport_trip_cancellation"|
      "transport_rider_exception"|"departure_handover_exception"|"departure_plan_exception";
    sourceId:string;sourceRevision:number;topicKey:string;title:string;body:string;link:string;action:string;
  }) {
    const recipients=[...new Set(input.recipientUserIds)];
    if(!recipients.length)return;
    await this.events.enqueueUserEvent(db,{
      schoolId:input.schoolId,eventType:input.eventType,aggregateType:input.aggregateType,
      aggregateId:input.aggregateId,audienceUserIds:recipients,notificationUserIds:recipients,
      payload:{student_id:input.studentId,revision:input.sourceRevision,action:input.action,
        refresh:["departure","parent.home","notifications","attention"]},
      idempotencyKey:`attention:${input.sourceKind}:${input.sourceId}:${input.studentId}:${input.sourceRevision}`,
      notificationPayload:{kind:"general",title:input.title,body:input.body,parent_link:input.link,
        attention_eligible:true,attention_portal:"parent",attention_module:"departure",
        attention_source_kind:input.sourceKind,attention_source_id:input.sourceId,
        attention_source_revision:input.sourceRevision,attention_topic_key:input.topicKey,
        attention_student_id:input.studentId},
    });
  }

  private async enqueueTransportStaffAttention(db:Db,input:{
    schoolId:string;recipientUserIds:string[];portal:"teacher"|"principal";
    sourceKind:"transport_swap"|"transport_swap_approval"|"transport_swap_response"|"transport_swap_decision";
    sourceId:string;sourceRevision:number;title:string;body:string;link:string;action:string;
  }) {
    const recipients=[...new Set(input.recipientUserIds)];
    if(!recipients.length)return;
    const linkKey=input.portal==="teacher"?"staff_link":"admin_link";
    await this.events.enqueueUserEvent(db,{
      schoolId:input.schoolId,eventType:"transport.updated",aggregateType:"transport_duty_swap",
      aggregateId:input.sourceId,audienceUserIds:recipients,notificationUserIds:recipients,
      payload:{revision:input.sourceRevision,action:input.action,
        refresh:["departure","teacher.home","principal.home","notifications","attention"]},
      idempotencyKey:`attention:${input.sourceKind}:${input.sourceId}:${input.sourceRevision}:${input.portal}`,
      notificationPayload:{kind:"general",title:input.title,body:input.body,[linkKey]:input.link,
        attention_eligible:true,attention_portal:input.portal,
        attention_module:input.portal==="teacher"?"transport":"departure",
        attention_source_kind:input.sourceKind,attention_source_id:input.sourceId,
        attention_source_revision:input.sourceRevision,
        attention_topic_key:`transport-duty-swap:${input.sourceId}`},
    });
  }

  private async emit(db:Db,schoolId:string,type:"departure.updated"|"transport.updated",targetType:string,targetId:string,studentId?:string,extra:Record<string,unknown>={}) {
    const riderIds=targetType==="transport_trip"&&!studentId?(await db.selectFrom("transport_trip_roster").select("student_id").where("trip_id","=",targetId).execute()).map(row=>row.student_id):studentId?[studentId]:[];
    const audience=[...new Set([...(await this.schoolAudience(db,schoolId)),...(await Promise.all(riderIds.map(id=>this.familyAudience(db,id)))).flat()])];
    const candidate=extra.revision??extra.action;
    const action=typeof extra.action==="string"?extra.action:"updated";
    const eventVersion=typeof candidate==="string"||typeof candidate==="number"||typeof candidate==="boolean"?candidate:executionNow().getTime();
    await this.events.enqueueUserEvent(db,{schoolId,eventType:type,aggregateType:targetType,aggregateId:targetId,audienceUserIds:audience,payload:{...extra,refresh:["departure","parent.home","principal.home","teacher.home","attention"]},idempotencyKey:`${type}:${targetType}:${targetId}:${studentId??"trip"}:${action}:${eventVersion}`});
  }

  private async enqueueDutyDomainEvent(
    tx:Transaction<Database>,
    input:{schoolId:string;swapId:string;eventType:string;revision:number;audience:string[];status:string},
  ) {
    const audience=[...new Set(input.audience)].sort();
    const payload={duty_change_id:input.swapId,status:input.status,revision:input.revision,
      refresh:["departure","teacher.home","principal.home","attention"]};
    const idempotencyKey=`transport-duty-domain:${input.swapId}:${input.eventType}:${input.revision}`;
    const inserted=(await sql<{id:string}>`INSERT INTO event_outbox(
        school_id,event_type,aggregate_type,aggregate_id,audience_user_ids,payload,idempotency_key
      ) VALUES(
        ${input.schoolId}::uuid,${input.eventType},'transport_duty_swap',${input.swapId}::uuid,
        ${audience}::uuid[],${JSON.stringify(payload)}::jsonb,${idempotencyKey}
      ) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id`.execute(tx)).rows[0];
    if(inserted)return inserted.id;
    const retained=(await sql<{id:string}>`SELECT id FROM event_outbox
      WHERE school_id=${input.schoolId}::uuid AND idempotency_key=${idempotencyKey}
        AND event_type=${input.eventType} AND aggregate_type='transport_duty_swap'
        AND aggregate_id=${input.swapId}::uuid AND audience_user_ids=${audience}::uuid[]
        AND payload=${JSON.stringify(payload)}::jsonb
        AND notification_user_ids='{}'::uuid[] AND notification_payload IS NULL
      FOR UPDATE`.execute(tx)).rows[0];
    if(!retained)throw new ConflictException("The retained transport duty event belongs to different work.");
    return retained.id;
  }

  private async priorDutyCommand<T>(
    tx:Transaction<Database>,schoolId:string,actorId:string,commandId:string,
    commandType:TransportDutyCommandType,requestHash:string,
  ) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`transport-duty:${schoolId}:${actorId}:${commandId}`},0))`.execute(tx);
    const prior=(await sql<{
      command_type:TransportDutyCommandType;request_hash:string;result:T;target_swap_id:string;
      outbox_event_id:string;correlation_id:string;causation_event_id:string|null;
      authority_receipt:Record<string,unknown>|null;coordination_receipt:Record<string,unknown>;
    }>`SELECT command_type,request_hash,result,target_swap_id,outbox_event_id,correlation_id,
        causation_event_id,authority_receipt,coordination_receipt
      FROM transport_duty_change_commands
      WHERE school_id=${schoolId}::uuid AND actor_id=${actorId}::uuid AND command_id=${commandId}::uuid`.execute(tx)).rows[0];
    if(!prior)return null;
    if(prior.command_type!==commandType||prior.request_hash!==requestHash) {
      throw new ConflictException("This command ID was already used for different transport duty details.");
    }
    return prior;
  }

  private async saveDutyCommand(
    tx:Transaction<Database>,input:{schoolId:string;actorId:string;commandId:string;
      commandType:TransportDutyCommandType;swapId:string;requestHash:string;result:unknown;
      outboxEventId:string;correlationId:string;causationEventId:string|null;
      authorityReceipt:Record<string,unknown>|null;coordinationReceipt:Record<string,unknown>},
  ) {
    await sql`INSERT INTO transport_duty_change_commands(
        school_id,actor_id,command_id,command_type,target_swap_id,request_hash,result,outbox_event_id,
        correlation_id,causation_event_id,authority_receipt,coordination_receipt
      ) VALUES(
        ${input.schoolId}::uuid,${input.actorId}::uuid,${input.commandId}::uuid,${input.commandType},
        ${input.swapId}::uuid,${input.requestHash},${JSON.stringify(input.result)}::jsonb,
        ${input.outboxEventId}::uuid,${input.correlationId}::uuid,${input.causationEventId}::uuid,
        ${input.authorityReceipt?JSON.stringify(input.authorityReceipt):null}::jsonb,
        ${JSON.stringify(input.coordinationReceipt)}::jsonb
      )`.execute(tx);
  }

  private async familyStudent(user:AuthUser,requested?:string,db:Db=this.db,learner=false) {
    if(requested) uuid.parse(requested);
    const schoolId=learner?user.active_school_id:null;
    if(learner&&!schoolId) throw new ForbiddenException("Choose an institution before opening your departure plan.");
    const environment=executionEnvironmentStorage.getStore();
    if(learner&&environment&&environment.institution_id!==schoolId) throw new ForbiddenException("The selected departure environment does not match your institution.");
    const rows=(await sql<{id:string;school_id:string;first_name:string;last_name:string;admission_number:string;avatar_url:string;grade:string|null;section:string|null;school_name:string}>`
      SELECT s.id,s.school_id,person.first_name,person.last_name,s.admission_number,s.avatar_url,
        section.grade,section.section,school.name AS school_name
      FROM students s JOIN school_people person ON person.id=s.person_id
      JOIN schools school ON school.id=s.school_id
      LEFT JOIN LATERAL (SELECT cs.grade,cs.section FROM enrollments e JOIN class_sections cs ON cs.id=e.class_section_id WHERE e.student_id=s.id AND e.is_active ORDER BY e.enrolled_on DESC LIMIT 1) section ON true
      WHERE ${learner?sql`s.school_id=${schoolId}::uuid`:sql`true`}
        AND EXISTS(SELECT 1 FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
        WHERE membership.school_id=s.school_id AND membership.user_id=${user.id}::uuid AND membership.is_active)
        AND (CASE WHEN ${learner} THEN s.user_id=${user.id}::uuid ELSE EXISTS(
          SELECT 1 FROM guardian_relationships gr JOIN parents p ON p.id=gr.guardian_id
          WHERE gr.student_id=s.id AND gr.school_id=s.school_id AND p.user_id=${user.id}::uuid) END)
      ORDER BY person.first_name,person.last_name,s.id
    `.execute(db)).rows;
    const scopedRows=learner?rows.filter(row=>row.school_id===schoolId):rows;
    const selected=requested?scopedRows.find(r=>r.id===requested):scopedRows[0];
    if(!selected) throw new ForbiddenException("The selected learner is not linked to this guardian.");
    return {selected,children:scopedRows};
  }

  async family(user:AuthUser,studentId?:string,serviceDate?:string,learner=false,focusRequestId?:string) {
    if(focusRequestId)uuid.parse(focusRequestId);
    const {selected,children}=await this.familyStudent(user,studentId,this.db,learner);
    const localDate=await this.localDate(this.db,selected.school_id);
    const selectedDate=serviceDate?date.parse(serviceDate):localDate;
    const policy=await this.db.selectFrom("departure_policies").select(["enabled","enabled_modes","change_cutoff"]).where("school_id","=",selected.school_id).executeTakeFirst();
    const result=await sql<any>`SELECT
      (SELECT jsonb_build_object('id',p.id,'service_date',p.service_date,'revision',p.revision,'mode',p.mode,'state',p.state,'authority_id',p.authority_id,'trip_id',p.trip_id,'stop_id',p.stop_id,'external_arrangement',p.external_arrangement)
        FROM departure_plans p WHERE p.school_id=${selected.school_id}::uuid AND p.student_id=${selected.id}::uuid AND p.service_date=${selectedDate}::date AND p.is_current) plan,
      (SELECT jsonb_build_object('id',r.id,'status',r.status,'requested_mode',r.requested_mode,'reason',r.reason,'created_at',r.created_at)
        FROM departure_change_requests r WHERE r.student_id=${selected.id}::uuid AND r.service_date=${selectedDate}::date AND r.status='submitted' LIMIT 1) request,
      (SELECT jsonb_build_object('plan_id',p.id,'plan_revision',p.revision)
        FROM departure_plans p WHERE ${!learner && user.active_school_id===selected.school_id} AND p.school_id=${selected.school_id}::uuid
          AND p.student_id=${selected.id}::uuid AND p.service_date=${selectedDate}::date AND p.is_current
          AND guardian_pickup_pass_current(p.school_id,p.student_id,p.id,p.revision,${user.id}::uuid,${executionNow()}::timestamptz)) pickup_pass
    `.execute(this.db);
    const journeys=(await sql<any>`SELECT t.id,t.state,t.revision,t.service_date,t.direction,t.scheduled_departure_time,t.departed_at,t.completed_at,
      route.name route_name,route.code route_code,route.vehicle_label,route.provider_name,
      rider.state rider_state,rider.revision rider_revision,rider.boarded_at,rider.dropped_at,stop.name stop_name,stop.planned_time,
      point.latitude,point.longitude,point.accuracy_metres,point.observed_at,
      COALESCE(point.observed_at>=now()-make_interval(secs=>COALESCE(policy.location_stale_seconds,90)),false) location_fresh
      FROM transport_trip_roster rider JOIN transport_trips t ON t.id=rider.trip_id JOIN transport_routes route ON route.id=t.route_id
      JOIN transport_stops stop ON stop.id=rider.stop_id LEFT JOIN departure_policies policy ON policy.school_id=t.school_id
      LEFT JOIN LATERAL (SELECT latitude,longitude,accuracy_metres,observed_at FROM transport_location_samples location
        WHERE location.trip_id=t.id AND t.state='in_progress' AND rider.state='boarded'
          AND t.service_date=${localDate}::date AND COALESCE(policy.enabled,true)
          AND (t.direction='to_institution' OR EXISTS(SELECT 1 FROM departure_plans p WHERE p.student_id=rider.student_id AND p.trip_id=t.id AND p.is_current AND p.state NOT IN ('completed','cancelled')))
          AND location.received_at>=now()-make_interval(hours=>COALESCE(policy.location_retention_hours,24))
        ORDER BY observed_at DESC,id DESC LIMIT 1) point ON true
      WHERE rider.student_id=${selected.id}::uuid AND t.school_id=${selected.school_id}::uuid AND t.service_date=${selectedDate}::date
      ORDER BY t.scheduled_departure_time,t.id`.execute(this.db)).rows;
    const requests=learner?[]:await this.db.selectFrom("departure_change_requests").select(["id","service_date","status","requested_mode","reason","decision_note","revision","requester_user_id","created_at"]).where("school_id","=",selected.school_id).where("student_id","=",selected.id).orderBy("created_at","desc").limit(20).execute();
    if(!learner&&focusRequestId&&!requests.some(request=>request.id===focusRequestId)) {
      const exact=await this.db.selectFrom("departure_change_requests").select(["id","service_date","status","requested_mode","reason","decision_note","revision","requester_user_id","created_at"]).where("school_id","=",selected.school_id).where("student_id","=",selected.id).where("id","=",focusRequestId).executeTakeFirst();
      if(exact)requests.unshift(exact);
    }
    const authorities=learner?[]:(await sql<any>`SELECT a.id,a.valid_from,a.valid_until,CASE WHEN a.guardian_relationship_id IS NULL THEN 'collector' ELSE 'guardian' END kind,
      concat_ws(' ',person.first_name,person.last_name) name,right(person.contact_phone,4) phone_last4
      FROM departure_collection_authorities a LEFT JOIN guardian_relationships gr ON gr.id=a.guardian_relationship_id
      LEFT JOIN guardian_school_profiles gp ON gp.school_id=a.school_id AND gp.guardian_id=gr.guardian_id
      JOIN school_people person ON person.id=COALESCE(a.collector_person_id,gp.person_id)
      WHERE a.school_id=${selected.school_id}::uuid AND a.student_id=${selected.id}::uuid AND a.status='active'
        AND ${selectedDate}::date BETWEEN a.valid_from AND COALESCE(a.valid_until,'infinity'::date) ORDER BY person.first_name`.execute(this.db)).rows;
    return {student:{...selected},children,service_date:selectedDate,local_date:localDate,can_request:!learner,plan:result.rows[0]?.plan??null,request:learner?null:result.rows[0]?.request??null,requests,
      trip:journeys.find(journey=>journey.id===result.rows[0]?.plan?.trip_id)??null,journeys,authorities,pickup_pass:result.rows[0]?.pickup_pass??null,
      policy:policy??{enabled:true,enabled_modes:["guardian_pickup","authorized_collector","school_transport","external_transport"],change_cutoff:"13:00"},map:{tile_url:process.env.MAP_TILE_URL||"https://tile.openstreetmap.org/{z}/{x}/{y}.png",attribution:"© OpenStreetMap contributors"}};
  }

  async workspace(user:AuthUser,schoolId:string,focusedPlanId?:string,focusedTripId?:string) {
    await this.membership(user,schoolId,true);
    const planId=focusedPlanId?uuid.parse(focusedPlanId):null;
    const tripId=focusedTripId?uuid.parse(focusedTripId):null;
    // The workspace is read-only. Use one connection for a consistent snapshot
    // instead of acquiring eleven connections concurrently for each screen open.
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async tx => {
      await this.membership(user,schoolId,true,tx);
      const school=await tx.selectFrom("schools").select(["id","name","timezone","institution_kind"]).where("id","=",schoolId).executeTakeFirstOrThrow();
      const [policy,routes,trips,patterns,swaps,requests,students,collectors,authorities,guardianLinks,plans]=await Promise.all([
        tx.selectFrom("departure_policies").selectAll().where("school_id","=",schoolId).executeTakeFirst(),
        sql<any>`SELECT r.*,COALESCE(jsonb_agg(jsonb_build_object('id',s.id,'direction',s.direction,'sequence',s.sequence,'name',s.name,'planned_time',s.planned_time,'latitude',s.latitude,'longitude',s.longitude,'editable',${mutableTransportStop('s')}) ORDER BY s.direction,s.sequence) FILTER(WHERE s.id IS NOT NULL),'[]') stops FROM transport_routes r LEFT JOIN transport_stops s ON s.route_id=r.id WHERE r.school_id=${schoolId}::uuid GROUP BY r.id ORDER BY r.name`.execute(tx),
        sql<any>`SELECT t.*,r.name route_name,r.code route_code,r.vehicle_label,concat(u.first_name,' ',u.last_name) collector_name,
          concat(backup.first_name,' ',backup.last_name) backup_collector_name,pattern.label service_pattern_label,
          count(roster.*)::int roster_count,count(*) FILTER(WHERE roster.state='boarded')::int boarded_count,count(*) FILTER(WHERE roster.state='dropped')::int dropped_count,
          (SELECT row_to_json(l) FROM transport_location_samples l WHERE l.trip_id=t.id ORDER BY l.observed_at DESC,l.id DESC LIMIT 1) latest_location
          FROM transport_trips t JOIN transport_routes r ON r.id=t.route_id JOIN users u ON u.id=t.assigned_collector_user_id
          LEFT JOIN users backup ON backup.id=t.backup_collector_user_id LEFT JOIN transport_service_patterns pattern ON pattern.id=t.service_pattern_id
          LEFT JOIN transport_trip_roster roster ON roster.trip_id=t.id
          WHERE t.school_id=${schoolId}::uuid AND (t.service_date BETWEEN current_date-7 AND current_date+90 OR t.id=${tripId}::uuid)
          GROUP BY t.id,r.id,u.id,backup.id,pattern.id ORDER BY t.service_date,t.scheduled_departure_time,t.created_at`.execute(tx),
        sql<any>`SELECT pattern.*,route.name route_name,route.code route_code,route.vehicle_label,
          concat(primary_user.first_name,' ',primary_user.last_name) primary_collector_name,
          concat(backup_user.first_name,' ',backup_user.last_name) backup_collector_name
          FROM transport_service_patterns pattern JOIN transport_routes route ON route.id=pattern.route_id
          JOIN users primary_user ON primary_user.id=pattern.primary_collector_user_id
          LEFT JOIN users backup_user ON backup_user.id=pattern.backup_collector_user_id
          WHERE pattern.school_id=${schoolId}::uuid ORDER BY pattern.status,pattern.label,pattern.departure_time`.execute(tx),
        sql<any>`SELECT swap.*,request_trip.service_date requester_service_date,request_trip.scheduled_departure_time requester_departure_time,
          request_route.name requester_route_name,target_trip.service_date target_service_date,target_trip.scheduled_departure_time target_departure_time,
          target_route.name target_route_name,concat(requester.first_name,' ',requester.last_name) requester_name,
          concat(target.first_name,' ',target.last_name) target_name
          FROM transport_duty_swap_requests swap
          JOIN transport_trips request_trip ON request_trip.id=swap.requester_trip_id JOIN transport_routes request_route ON request_route.id=request_trip.route_id
          LEFT JOIN transport_trips target_trip ON target_trip.id=swap.target_trip_id LEFT JOIN transport_routes target_route ON target_route.id=target_trip.route_id
          JOIN users requester ON requester.id=swap.requester_user_id JOIN users target ON target.id=swap.target_user_id
          WHERE swap.school_id=${schoolId}::uuid AND swap.status IN ('submitted','accepted') ORDER BY swap.created_at`.execute(tx),
        sql<any>`SELECT req.*,concat(person.first_name,' ',person.last_name) student_name FROM departure_change_requests req JOIN students s ON s.id=req.student_id JOIN school_people person ON person.id=s.person_id WHERE req.school_id=${schoolId}::uuid AND req.status='submitted' ORDER BY req.created_at`.execute(tx),
        sql<any>`SELECT s.id,s.admission_number,concat(p.first_name,' ',p.last_name) name FROM students s JOIN school_people p ON p.id=s.person_id WHERE s.school_id=${schoolId}::uuid ORDER BY p.first_name,p.last_name LIMIT 500`.execute(tx),
        sql<any>`WITH preferred AS (${currentAccountEndpointsForAccounts(sql`${schoolId}`,sql`ARRAY(SELECT DISTINCT user_id FROM school_memberships WHERE school_id=${schoolId}::uuid AND is_active AND role IN ('staff','admin'))`,executionNow())})
          SELECT DISTINCT ON (m.user_id) m.user_id AS id,
          COALESCE(NULLIF(preferred.label,''), NULLIF(btrim(concat_ws(' ',u.first_name,u.last_name)),''), 'Campus staff') AS name,m.role
          FROM school_memberships m JOIN users u ON u.id=m.user_id AND u.is_active LEFT JOIN preferred ON preferred.user_id=m.user_id
          WHERE m.school_id=${schoolId}::uuid AND m.is_active AND m.role IN ('staff','admin')
          ORDER BY m.user_id,(m.role='admin') DESC`.execute(tx),
        sql<any>`SELECT a.*,concat(person.first_name,' ',person.last_name) collector_name FROM departure_collection_authorities a LEFT JOIN guardian_relationships gr ON gr.id=a.guardian_relationship_id LEFT JOIN guardian_school_profiles gp ON gp.school_id=a.school_id AND gp.guardian_id=gr.guardian_id JOIN school_people person ON person.id=COALESCE(a.collector_person_id,gp.person_id) WHERE a.school_id=${schoolId}::uuid AND a.status='active' ORDER BY a.created_at DESC`.execute(tx),
        sql<any>`SELECT gr.id,gr.student_id,person.id person_id,concat(person.first_name,' ',person.last_name) guardian_name,gr.relationship FROM guardian_relationships gr JOIN guardian_school_profiles gp ON gp.school_id=gr.school_id AND gp.guardian_id=gr.guardian_id JOIN school_people person ON person.id=gp.person_id WHERE gr.school_id=${schoolId}::uuid ORDER BY person.first_name,person.last_name`.execute(tx),
        sql<any>`SELECT p.*,concat(person.first_name,' ',person.last_name) student_name,a.collector_name,
          (p.source='residential_outing' OR EXISTS(SELECT FROM residential_outings outing
            WHERE outing.school_id=p.school_id AND outing.pickup_plan_id=p.id AND outing.state IN ('approved','away'))) residential_outing_pickup
          FROM departure_plans p JOIN students s ON s.id=p.student_id JOIN school_people person ON person.id=s.person_id LEFT JOIN LATERAL (SELECT concat(cp.first_name,' ',cp.last_name) collector_name FROM departure_collection_authorities ca LEFT JOIN guardian_relationships gr ON gr.id=ca.guardian_relationship_id LEFT JOIN guardian_school_profiles gp ON gp.school_id=ca.school_id AND gp.guardian_id=gr.guardian_id JOIN school_people cp ON cp.id=COALESCE(ca.collector_person_id,gp.person_id) WHERE ca.id=p.authority_id) a ON true WHERE p.school_id=${schoolId}::uuid AND p.is_current AND (p.service_date BETWEEN current_date AND current_date+7 OR p.id=${planId}::uuid) ORDER BY p.service_date,person.first_name`.execute(tx),
      ]);
      return {school,policy:policy??{school_id:schoolId,enabled:true,enabled_modes:["guardian_pickup","authorized_collector","independent_departure","school_transport","external_transport"],change_cutoff:"13:00",location_retention_hours:24,location_stale_seconds:90,minimum_location_interval_seconds:10,maximum_location_accuracy_metres:250,revision:0},routes:routes.rows,trips:trips.rows,patterns:patterns.rows,swaps:swaps.rows,requests:requests.rows,students:students.rows,collectors:collectors.rows.sort((a,b)=>a.name.localeCompare(b.name)),authorities:authorities.rows,guardian_links:guardianLinks.rows,plans:plans.rows,map:{tile_url:process.env.MAP_TILE_URL||"https://tile.openstreetmap.org/{z}/{x}/{y}.png",attribution:"© OpenStreetMap contributors"}};
    });
  }

  async savePolicy(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({expected_revision:z.number().int().min(0),enabled:z.boolean(),enabled_modes:z.array(mode).min(1),change_cutoff:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),location_retention_hours:z.number().int().min(1).max(168),location_stale_seconds:z.number().int().min(30).max(600)}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const current=await tx.selectFrom("departure_policies").selectAll().where("school_id","=",schoolId).forUpdate().executeTakeFirst();
      if((current?.revision??0)!==input.expected_revision) throw new ConflictException("Departure policy changed. Reload and review it again.");
      const {expected_revision, ...policy}=input;
      void expected_revision;
      const row=current?await tx.updateTable("departure_policies").set({...policy,revision:current.revision+1,updated_by:user.id,updated_at:executionNow()}).where("school_id","=",schoolId).returningAll().executeTakeFirstOrThrow():await tx.insertInto("departure_policies").values({...policy,school_id:schoolId,revision:1,updated_by:user.id}).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,"policy.updated","departure_policy",schoolId,{revision:row.revision}); await this.emit(tx,schoolId,"departure.updated","departure_policy",schoolId,undefined,{revision:row.revision}); return row;
    });
  }

  async createRoute(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({code:z.string().trim().min(2).max(32).transform(v=>v.toUpperCase()),name:z.string().trim().min(2).max(120),service_kind:z.enum(["institution_managed","contracted"]).default("institution_managed"),vehicle_label:z.string().trim().max(80).default(""),provider_name:z.string().trim().max(120).default(""),stops:z.array(z.object({direction,sequence:z.number().int().min(1).max(500),name:z.string().trim().min(2).max(120),planned_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),latitude:z.number().min(-90).max(90).nullable().optional(),longitude:z.number().min(-180).max(180).nullable().optional()})).min(1)}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const route=await tx.insertInto("transport_routes").values({school_id:schoolId,code:input.code,name:input.name,service_kind:input.service_kind,vehicle_label:input.vehicle_label,provider_name:input.provider_name,created_by:user.id,updated_by:user.id}).returningAll().executeTakeFirstOrThrow();
      for(const stop of input.stops) await tx.insertInto("transport_stops").values({school_id:schoolId,route_id:route.id,direction:stop.direction,sequence:stop.sequence,name:stop.name,planned_time:stop.planned_time??null,latitude:stop.latitude==null?null:String(stop.latitude),longitude:stop.longitude==null?null:String(stop.longitude)}).execute();
      await this.audit(tx,schoolId,user.id,"route.created","transport_route",route.id,{stops:input.stops.length}); await this.emit(tx,schoolId,"transport.updated","transport_route",route.id,undefined,{revision:route.revision}); return route;
    });
  }

  async assignStudent(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({student_id:uuid,route_id:uuid,stop_id:uuid,direction,valid_from:date,valid_until:date.nullable().optional()}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      if(input.valid_until&&input.valid_until<input.valid_from) throw new BadRequestException("The end date cannot be before the start date.");
      if(input.valid_from<await this.localDate(tx,schoolId)) throw new BadRequestException("Route assignments must start today or later.");
      const future=await tx.selectFrom("transport_student_assignments").select("id").where("school_id","=",schoolId).where("student_id","=",input.student_id).where("direction","=",input.direction).where("status","=","active").where("valid_from",">",input.valid_from).executeTakeFirst();
      if(future) throw new ConflictException("A later route assignment already exists. Review it before inserting an earlier change.");
      if(!await tx.selectFrom("transport_routes").select("id").where("school_id","=",schoolId).where("id","=",input.route_id).where("status","=","active").executeTakeFirst())throw new BadRequestException("Choose an active route.");
      const stop=await tx.selectFrom("transport_stops").selectAll().where("school_id","=",schoolId).where("id","=",input.stop_id).where("route_id","=",input.route_id).where("direction","=",input.direction).executeTakeFirst(); if(!stop) throw new BadRequestException("The stop does not belong to this route and direction.");
      await tx.updateTable("transport_student_assignments").set({status:"ended",valid_until:sql<string>`greatest(valid_from, ${input.valid_from}::date - 1)`}).where("school_id","=",schoolId).where("student_id","=",input.student_id).where("direction","=",input.direction).where("status","=","active").execute();
      const row=await tx.insertInto("transport_student_assignments").values({school_id:schoolId,...input,valid_until:input.valid_until??null,created_by:user.id}).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,"student.assigned","transport_assignment",row.id,{student_id:input.student_id,route_id:input.route_id}); await this.emit(tx,schoolId,"transport.updated","transport_assignment",row.id,input.student_id,{action:"assigned"}); return row;
    });
  }

  private async assertTripStaff(tx:Transaction<Database>,schoolId:string,userId:string,label="collector") {
    const membership=await tx.selectFrom("school_memberships").select("id").where("school_id","=",schoolId).where("user_id","=",userId).where("is_active","=",true).where("role","in",["staff","admin"]).executeTakeFirst();
    if(!membership) throw new BadRequestException(`Choose an active ${label} from this institution.`);
    await assertActiveSchoolStaffMember(tx,userId,schoolId,"transport_attendant");
  }

  private async assertNoTripDutyConflict(tx:Transaction<Database>,schoolId:string,userId:string,serviceDate:string,departureTime:string,excludeTripIds:string[]=[]){
    let query=tx.selectFrom("transport_trips").select(["id","route_id"]).where("school_id","=",schoolId).where("assigned_collector_user_id","=",userId).where("service_date","=",serviceDate).where("scheduled_departure_time","=",departureTime).where("state","in",["planned","boarding","in_progress"]).where("collector_assignment_status","!=","declined");
    if(excludeTripIds.length) query=query.where("id","not in",excludeTripIds);
    if(await query.executeTakeFirst()) throw new ConflictException("This collector already has another trip at the same date and departure time.");
  }

  private async prepareTripRoster(tx:Transaction<Database>,user:AuthUser,trip:{id:string;school_id:string;route_id:string;direction:"to_institution"|"from_institution";service_date:string;state:string;roster_frozen_at:Date|null}) {
    if(trip.state!=="planned"||trip.roster_frozen_at) throw new ConflictException("Only an unfrozen planned trip roster can be refreshed.");
    const assigned=(await sql<{student_id:string;stop_id:string}>`SELECT student_id,stop_id FROM (
      SELECT DISTINCT ON(student_id) student_id,stop_id,route_id FROM transport_student_assignments
      WHERE school_id=${trip.school_id}::uuid AND direction=${trip.direction}
        AND valid_from<=${trip.service_date}::date AND COALESCE(valid_until,'infinity'::date)>=${trip.service_date}::date
      ORDER BY student_id,valid_from DESC,created_at DESC,id DESC
    ) effective WHERE route_id=${trip.route_id}::uuid`.execute(tx)).rows;
    const existing=await tx.selectFrom("transport_trip_roster").select(["student_id","state","stop_id"]).where("trip_id","=",trip.id).execute();
    if(!assigned.length&&!existing.length) throw new BadRequestException("Assign at least one learner to this route before preparing its roster.");
    const existingIds=new Set(existing.map(item=>item.student_id));
    for(const rider of assigned){
      if(existingIds.has(rider.student_id)) {
        const previous=existing.find(item=>item.student_id===rider.student_id)!;
        if(previous.state==="expected"&&previous.stop_id!==rider.stop_id) {
          await tx.updateTable("transport_trip_roster").set({stop_id:rider.stop_id,revision:sql<number>`revision+1`,updated_at:executionNow()}).where("trip_id","=",trip.id).where("student_id","=",rider.student_id).execute();
          await tx.updateTable("departure_plans").set({stop_id:rider.stop_id,revision:sql<number>`revision+1`,updated_at:executionNow()}).where("trip_id","=",trip.id).where("student_id","=",rider.student_id).where("is_current","=",true).where("state","in",["planned","ready"]).execute();
        }
      }
      else {
        await tx.insertInto("transport_trip_roster").values({school_id:trip.school_id,trip_id:trip.id,student_id:rider.student_id,stop_id:rider.stop_id}).execute();
        if(trip.direction==="from_institution") {
          const approved=await tx.selectFrom("departure_plans").select("id").where("school_id","=",trip.school_id).where("student_id","=",rider.student_id).where("service_date","=",trip.service_date).where("is_current","=",true).executeTakeFirst();
          if(!approved) await this.upsertPlan(tx,user,trip.school_id,{student_id:rider.student_id,service_date:trip.service_date,mode:"school_transport",trip_id:trip.id,stop_id:rider.stop_id,source:"transport_assignment"});
          else await tx.updateTable("transport_trip_roster").set({state:"not_riding",revision:2,recorded_by:user.id,outcome_note:"An approved departure arrangement already exists; school review is required to change it."}).where("trip_id","=",trip.id).where("student_id","=",rider.student_id).execute();
        }
      }
    }
    const assignedIds=new Set(assigned.map(item=>item.student_id));
    const riderExceptions:Array<{student_id:string;revision:number}>=[];
    for(const rider of existing.filter(item=>!assignedIds.has(item.student_id)&&item.state==="expected")) {
      const updated=await tx.updateTable("transport_trip_roster").set({state:"exception",revision:sql<number>`revision+1`,recorded_by:user.id,outcome_note:"Route assignment changed. School review is required before travel.",updated_at:executionNow()}).where("trip_id","=",trip.id).where("student_id","=",rider.student_id).returning(["student_id","revision"]).executeTakeFirstOrThrow();
      riderExceptions.push(updated);
    }
    return {summary:{roster_count:new Set([...existingIds,...assignedIds]).size,added_count:assigned.filter(item=>!existingIds.has(item.student_id)).length,retained_exception_count:riderExceptions.length},riderExceptions};
  }

  async createTrip(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({route_id:uuid,service_date:date,direction,scheduled_departure_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),assigned_collector_user_id:uuid,backup_collector_user_id:uuid.nullable().optional()}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      await this.assertTripStaff(tx,schoolId,input.assigned_collector_user_id);
      if(input.backup_collector_user_id){ if(input.backup_collector_user_id===input.assigned_collector_user_id) throw new BadRequestException("Primary and backup collectors must be different."); await this.assertTripStaff(tx,schoolId,input.backup_collector_user_id,"backup collector"); }
      const route=await tx.selectFrom("transport_routes").select("id").where("school_id","=",schoolId).where("id","=",input.route_id).where("status","=","active").executeTakeFirst(); if(!route) throw new BadRequestException("Choose an active route from this institution.");
      const stopTime=await tx.selectFrom("transport_stops").select(({fn})=>fn.min<string>("planned_time").as("time")).where("route_id","=",input.route_id).where("direction","=",input.direction).executeTakeFirst();
      const scheduled=input.scheduled_departure_time??stopTime?.time?.slice(0,5)??(input.direction==="to_institution"?"07:30":"15:30");
      await this.assertNoTripDutyConflict(tx,schoolId,input.assigned_collector_user_id,input.service_date,scheduled);
      const trip=await tx.insertInto("transport_trips").values({school_id:schoolId,route_id:input.route_id,service_date:input.service_date,direction:input.direction,scheduled_departure_time:scheduled,assigned_collector_user_id:input.assigned_collector_user_id,backup_collector_user_id:input.backup_collector_user_id??null,collector_assignment_status:"pending",assignment_accepted_at:null,assignment_declined_at:null,created_by:user.id}).returningAll().executeTakeFirstOrThrow();
      const {summary:prepared}=await this.prepareTripRoster(tx,user,trip);
      await this.audit(tx,schoolId,user.id,"trip.created","transport_trip",trip.id,{...prepared,assigned_collector_user_id:input.assigned_collector_user_id}); await this.emit(tx,schoolId,"transport.updated","transport_trip",trip.id,undefined,{revision:trip.revision}); return {...trip,...prepared};
    });
  }

  async createServicePattern(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({route_id:uuid,label:z.string().trim().min(2).max(120),direction,weekdays:z.array(z.number().int().min(1).max(7)).min(1).max(7),departure_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),primary_collector_user_id:uuid,backup_collector_user_id:uuid.nullable().optional(),valid_from:date,valid_until:date.nullable().optional()}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      await this.assertTripStaff(tx,schoolId,input.primary_collector_user_id);
      if(input.backup_collector_user_id){ if(input.backup_collector_user_id===input.primary_collector_user_id) throw new BadRequestException("Primary and backup collectors must be different."); await this.assertTripStaff(tx,schoolId,input.backup_collector_user_id,"backup collector"); }
      const route=await tx.selectFrom("transport_routes").select("id").where("school_id","=",schoolId).where("id","=",input.route_id).where("status","=","active").executeTakeFirst(); if(!route) throw new BadRequestException("Choose an active route from this institution.");
      const stop=await tx.selectFrom("transport_stops").select("id").where("school_id","=",schoolId).where("route_id","=",input.route_id).where("direction","=",input.direction).executeTakeFirst(); if(!stop) throw new BadRequestException("Add stops for this route direction before scheduling it.");
      const overlap=await sql<{id:string}>`SELECT id FROM transport_service_patterns WHERE school_id=${schoolId}::uuid AND status='active'
        AND primary_collector_user_id=${input.primary_collector_user_id}::uuid AND departure_time=${input.departure_time}::time
        AND weekdays && ${input.weekdays}::smallint[] AND daterange(valid_from,COALESCE(valid_until,'infinity'::date),'[]') && daterange(${input.valid_from}::date,COALESCE(${input.valid_until??null}::date,'infinity'::date),'[]') LIMIT 1`.execute(tx);
      if(overlap.rows.length) throw new ConflictException("This collector already has an overlapping service schedule at that time.");
      const row=await tx.insertInto("transport_service_patterns").values({school_id:schoolId,route_id:input.route_id,label:input.label,direction:input.direction,weekdays:[...new Set(input.weekdays)].sort(),departure_time:input.departure_time,primary_collector_user_id:input.primary_collector_user_id,backup_collector_user_id:input.backup_collector_user_id??null,valid_from:input.valid_from,valid_until:input.valid_until??null,created_by:user.id,updated_by:user.id}).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,"service_pattern.created","transport_service_pattern",row.id,{weekdays:row.weekdays,route_id:row.route_id});
      await this.emit(tx,schoolId,"transport.updated","transport_service_pattern",row.id,undefined,{revision:row.revision}); return row;
    });
  }

  private serviceDates(from:string,to:string) {
    const start=new Date(`${from}T00:00:00.000Z`); const end=new Date(`${to}T00:00:00.000Z`);
    const days=Math.round((end.getTime()-start.getTime())/86400000);
    if(!Number.isFinite(days)||days<0||days>42) throw new BadRequestException("Prepare between one day and six weeks at a time.");
    return Array.from({length:days+1},(_,index)=>{const current=new Date(start.getTime()+index*86400000);return {date:current.toISOString().slice(0,10),weekday:current.getUTCDay()===0?7:current.getUTCDay()};});
  }

  async generateTrips(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({from_date:date,to_date:date,pattern_id:uuid.optional()}).parse(body); const dates=this.serviceDates(input.from_date,input.to_date);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      let query=tx.selectFrom("transport_service_patterns").selectAll().where("school_id","=",schoolId).where("status","=","active").where("valid_from","<=",input.to_date).where(eb=>eb.or([eb("valid_until","is",null),eb("valid_until",">=",input.from_date)]));
      if(input.pattern_id) query=query.where("id","=",input.pattern_id);
      const patterns=await query.execute(); if(!patterns.length) throw new BadRequestException("No active service pattern covers these dates.");
      const created:Array<{id:string;service_date:string;pattern_id:string;roster_count:number}>=[]; let existingCount=0;
      for(const pattern of patterns){
        for(const day of dates){
          if(!pattern.weekdays.includes(day.weekday)||day.date<pattern.valid_from||(pattern.valid_until&&day.date>pattern.valid_until)) continue;
          const existing=await tx.selectFrom("transport_trips").select("id").where("route_id","=",pattern.route_id).where("service_date","=",day.date).where("direction","=",pattern.direction).where("scheduled_departure_time","=",pattern.departure_time).executeTakeFirst();
          if(existing){existingCount+=1;continue;}
          await this.assertNoTripDutyConflict(tx,schoolId,pattern.primary_collector_user_id,day.date,pattern.departure_time);
          const trip=await tx.insertInto("transport_trips").values({school_id:schoolId,route_id:pattern.route_id,service_date:day.date,direction:pattern.direction,service_pattern_id:pattern.id,scheduled_departure_time:pattern.departure_time,assigned_collector_user_id:pattern.primary_collector_user_id,backup_collector_user_id:pattern.backup_collector_user_id,collector_assignment_status:"pending",assignment_accepted_at:null,assignment_declined_at:null,created_by:user.id}).returningAll().executeTakeFirstOrThrow();
          const {summary:prepared}=await this.prepareTripRoster(tx,user,trip); created.push({id:trip.id,service_date:day.date,pattern_id:pattern.id,roster_count:prepared.roster_count});
          await this.audit(tx,schoolId,user.id,"trip.generated","transport_trip",trip.id,{pattern_id:pattern.id,roster_count:prepared.roster_count});
          await this.emit(tx,schoolId,"transport.updated","transport_trip",trip.id,undefined,{revision:trip.revision,action:"generated"});
        }
      }
      return {created_count:created.length,existing_count:existingCount,trips:created};
    });
  }

  async refreshTripRoster(user:AuthUser,schoolId:string,tripId:string,body:unknown) {
    await this.membership(user,schoolId,true); const input=z.object({expected_revision:z.number().int().positive()}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const trip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",schoolId).where("id","=",tripId).forUpdate().executeTakeFirst(); if(!trip) throw new NotFoundException("Trip not found."); if(trip.revision!==input.expected_revision) throw new ConflictException("Trip changed. Reload before refreshing its roster.");
      const {summary:prepared,riderExceptions}=await this.prepareTripRoster(tx,user,trip); const row=await tx.updateTable("transport_trips").set({revision:trip.revision+1,updated_at:executionNow()}).where("id","=",trip.id).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,"roster.refreshed","transport_trip",trip.id,prepared);
      await this.emit(tx,schoolId,"transport.updated","transport_trip",trip.id,undefined,{revision:row.revision,action:"roster_refreshed"});
      for(const rider of riderExceptions) await this.enqueueParentAttention(tx,{
        schoolId,studentId:rider.student_id,recipientUserIds:await this.guardianAudience(tx,schoolId,rider.student_id),
        eventType:"transport.updated",aggregateType:"transport_trip",aggregateId:trip.id,
        sourceKind:"transport_rider_exception",sourceId:trip.id,sourceRevision:rider.revision,
        topicKey:`transport-rider:${trip.id}:${rider.student_id}`,title:"School journey needs attention",
        body:"The route assignment changed and school staff must review this learner's journey before travel.",
        link:`/areas/departure/plan?scope=dependent&student_id=${rider.student_id}&date=${trip.service_date}&trip_id=${trip.id}&rider_revision=${rider.revision}`,
        action:"roster_assignment_removed",
      });
      return {...row,...prepared};
    });
  }

  async assignTripCollector(user:AuthUser,schoolId:string,tripId:string,body:unknown) {
    await this.membership(user,schoolId,true); const input=z.object({collector_user_id:uuid,backup_collector_user_id:uuid.nullable().optional(),expected_revision:z.number().int().positive(),note:z.string().trim().min(3).max(500)}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const trip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",schoolId).where("id","=",tripId).forUpdate().executeTakeFirst(); if(!trip) throw new NotFoundException("Trip not found."); if(trip.state!=="planned"||trip.roster_frozen_at) throw new ConflictException("Staff can be reassigned only before boarding opens."); if(trip.revision!==input.expected_revision) throw new ConflictException("Trip changed. Reload before assigning staff.");
      await this.assertTripStaff(tx,schoolId,input.collector_user_id); if(input.backup_collector_user_id){if(input.backup_collector_user_id===input.collector_user_id)throw new BadRequestException("Primary and backup collectors must be different.");await this.assertTripStaff(tx,schoolId,input.backup_collector_user_id,"backup collector");}
      await this.assertNoTripDutyConflict(tx,schoolId,input.collector_user_id,trip.service_date,trip.scheduled_departure_time,[trip.id]);
      const row=await tx.updateTable("transport_trips").set({assigned_collector_user_id:input.collector_user_id,backup_collector_user_id:input.backup_collector_user_id??null,collector_assignment_status:"pending",assignment_accepted_at:null,assignment_declined_at:null,assignment_note:input.note,revision:trip.revision+1,updated_at:executionNow()}).where("id","=",trip.id).returningAll().executeTakeFirstOrThrow();
      await tx.updateTable("transport_duty_swap_requests").set({status:"cancelled",revision:sql<number>`revision+1`,updated_at:executionNow()}).where("requester_trip_id","=",trip.id).where("status","in",["submitted","accepted"]).execute();
      await this.audit(tx,schoolId,user.id,"trip.collector_assigned","transport_trip",trip.id,{from:trip.assigned_collector_user_id,to:input.collector_user_id,note:input.note}); await this.emit(tx,schoolId,"transport.updated","transport_trip",trip.id,undefined,{revision:row.revision,action:"collector_assigned"}); return row;
    });
  }

  async requestDutySwap(user:AuthUser,body:unknown) {
    const input=z.object({requester_trip_id:uuid,request_type:z.enum(["cover","exchange"]),target_user_id:uuid,target_trip_id:uuid.nullable().optional(),reason:z.string().trim().min(3).max(500),command_id:uuid}).strict().parse(body);
    const {command_id:commandId,...commandInput}=input;
    const requestHash=transportDutyCommandHash("request",null,commandInput);
    return this.db.transaction().execute(async tx=>{
      const reference=await tx.selectFrom("transport_trips").select("school_id").where("id","=",input.requester_trip_id).executeTakeFirst();
      if(!reference)throw new NotFoundException("Trip not found.");
      await this.lockSchool(tx,reference.school_id);
      await this.assertTripStaff(tx,reference.school_id,user.id);
      const prior=await this.priorDutyCommand<Selectable<TransportDutySwapRequestTable>>(tx,reference.school_id,user.id,commandId,"request",requestHash);
      if(prior)return prior.result;
      const trip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",reference.school_id).where("id","=",input.requester_trip_id).forUpdate().executeTakeFirstOrThrow();
      if(trip.assigned_collector_user_id!==user.id||!await hasScopedSchoolPermission(tx,user.id,trip.school_id,"departure.collect","trip",trip.id)) throw new ForbiddenException("Only the current assignee can request a duty change.");
      if(trip.state!=="planned"||trip.roster_frozen_at) throw new ConflictException("A journey cannot be transferred after boarding opens."); if(trip.collector_assignment_status!=="accepted") throw new ConflictException("Accept this duty before requesting a change."); if(input.target_user_id===user.id) throw new BadRequestException("Choose another staff member."); await this.assertTripStaff(tx,trip.school_id,input.target_user_id,"replacement collector");
      let targetRevision:number|null=null;
      await this.assertDutyChangeWindow(tx,trip.id);
      if(input.request_type==="exchange"){
        if(!input.target_trip_id) throw new BadRequestException("Choose the colleague's trip to exchange."); const target=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",trip.school_id).where("id","=",input.target_trip_id).forUpdate().executeTakeFirst(); if(!target||target.assigned_collector_user_id!==input.target_user_id) throw new BadRequestException("The exchange trip is not assigned to that colleague."); if(target.state!=="planned"||target.roster_frozen_at||target.collector_assignment_status!=="accepted") throw new ConflictException("The colleague's trip is not available for exchange."); targetRevision=target.revision;
        await this.assertDutyChangeWindow(tx,input.target_trip_id);
      }else if(input.target_trip_id) throw new BadRequestException("A cover request does not exchange another trip.");
      const row=await tx.insertInto("transport_duty_swap_requests").values({school_id:trip.school_id,request_type:input.request_type,requester_trip_id:trip.id,target_trip_id:input.request_type==="exchange"?input.target_trip_id??null:null,requester_user_id:user.id,target_user_id:input.target_user_id,requester_trip_revision:trip.revision,target_trip_revision:targetRevision,reason:input.reason}).returningAll().executeTakeFirstOrThrow();
      const sourceOutboxEventId=await this.enqueueDutyDomainEvent(tx,{schoolId:trip.school_id,swapId:row.id,
        eventType:"transport.duty_change.requested",revision:row.revision,
        audience:[row.requester_user_id,row.target_user_id],status:row.status});
      const coordination=await this.transportDutyModel.publishRequested(tx,{
        school_id:trip.school_id,actor_user_id:user.id,change:row,
        requester_trip_revision:trip.revision,source_outbox_event_id:sourceOutboxEventId,
        correlation_id:commandId,occurred_at:executionNow().toISOString(),
      });
      await this.audit(tx,trip.school_id,user.id,"duty_swap.requested","transport_duty_swap",row.id,{request_type:row.request_type,requester_trip_id:trip.id,target_trip_id:row.target_trip_id,command_id:commandId,source_outbox_event_id:sourceOutboxEventId,coordination_event_id:coordination.event_id,behaviour_version_id:coordination.behaviour_version_id,subscription_id:coordination.subscription_id});
      await this.enqueueTransportStaffAttention(tx,{schoolId:trip.school_id,recipientUserIds:[row.target_user_id],portal:"teacher",
        sourceKind:"transport_swap",sourceId:row.id,sourceRevision:row.revision,title:"Duty change needs your response",
        body:row.request_type==="exchange"?"A colleague requested a journey exchange.":"A colleague asked you to cover a journey.",
        link:`/areas/departure/operate?swap=${row.id}&swap_revision=${row.revision}`,action:"requested"});
      await this.emit(tx,trip.school_id,"transport.updated","transport_duty_swap",row.id,undefined,{revision:row.revision,action:"requested"});
      await this.saveDutyCommand(tx,{schoolId:trip.school_id,actorId:user.id,commandId,commandType:"request",swapId:row.id,requestHash,result:row,outboxEventId:sourceOutboxEventId,correlationId:commandId,causationEventId:null,authorityReceipt:null,coordinationReceipt:coordination as unknown as Record<string,unknown>});
      return row;
    });
  }

  async respondDutySwap(user:AuthUser,swapId:string,body:unknown) {
    const input=z.object({decision:z.enum(["accepted","rejected"]),expected_revision:z.number().int().positive(),note:z.string().trim().max(500).default(""),command_id:uuid}).strict().parse(body);
    const {command_id:commandId,...commandInput}=input;
    const requestHash=transportDutyCommandHash("respond",swapId,commandInput);
    return this.db.transaction().execute(async tx=>{
      uuid.parse(swapId);
      const reference=await tx.selectFrom("transport_duty_swap_requests").select("school_id").where("id","=",swapId).where("target_user_id","=",user.id).executeTakeFirst();
      if(!reference) throw new NotFoundException("Duty request not found.");
      await this.lockSchool(tx,reference.school_id); await this.assertTripStaff(tx,reference.school_id,user.id);
      const prior=await this.priorDutyCommand<Selectable<TransportDutySwapRequestTable>>(tx,reference.school_id,user.id,commandId,"respond",requestHash);
      if(prior)return prior.result;
      const swap=await tx.selectFrom("transport_duty_swap_requests").selectAll().where("id","=",swapId).forUpdate().executeTakeFirst(); if(!swap) throw new NotFoundException("Duty request not found."); if(swap.target_user_id!==user.id) throw new ForbiddenException("Only the requested colleague can respond."); if(swap.status!=="submitted"||swap.revision!==input.expected_revision) throw new ConflictException("This duty request has already changed.");
      const requesterTrip=await tx.selectFrom("transport_trips").selectAll()
        .where("school_id","=",swap.school_id).where("id","=",swap.requester_trip_id)
        .forUpdate().executeTakeFirst();
      if(!requesterTrip
        || requesterTrip.state!=="planned"
        || requesterTrip.roster_frozen_at
        || requesterTrip.revision!==swap.requester_trip_revision
        || requesterTrip.assigned_collector_user_id!==swap.requester_user_id
        || requesterTrip.collector_assignment_status!=="accepted"
        || !await hasScopedSchoolPermission(tx,swap.requester_user_id,swap.school_id,"departure.collect","trip",requesterTrip.id)) {
        throw new ConflictException("The original trip or collector authority changed after this offer. Create a new duty request.");
      }
      let targetTrip:typeof requesterTrip|undefined;
      if(swap.request_type==="exchange") {
        targetTrip=await tx.selectFrom("transport_trips").selectAll()
          .where("school_id","=",swap.school_id).where("id","=",swap.target_trip_id!)
          .forUpdate().executeTakeFirst();
        if(!targetTrip
          || targetTrip.state!=="planned"
          || targetTrip.roster_frozen_at
          || targetTrip.revision!==swap.target_trip_revision
          || targetTrip.assigned_collector_user_id!==swap.target_user_id
          || targetTrip.collector_assignment_status!=="accepted"
          || !await hasScopedSchoolPermission(tx,swap.target_user_id,swap.school_id,"departure.collect","trip",targetTrip.id)) {
          throw new ConflictException("The colleague's trip or collector authority changed after this offer. Create a new duty request.");
        }
      }
      await this.assertDutyChangeWindow(tx,swap.requester_trip_id);
      if(swap.target_trip_id) await this.assertDutyChangeWindow(tx,swap.target_trip_id);
      if(input.decision==="accepted") {
        const involvedTripIds=targetTrip?[requesterTrip.id,targetTrip.id]:[requesterTrip.id];
        await this.assertNoTripDutyConflict(tx,swap.school_id,swap.target_user_id,requesterTrip.service_date,requesterTrip.scheduled_departure_time,involvedTripIds);
        if(targetTrip) await this.assertNoTripDutyConflict(tx,swap.school_id,swap.requester_user_id,targetTrip.service_date,targetTrip.scheduled_departure_time,involvedTripIds);
      }
      const offerTrace=await this.transportDutyModel.trace(tx,swap.school_id,swap.id,"transport.duty_change.requested",swap.revision);
      const occurredAt=executionNow();
      const decisionOwner=input.decision==="accepted"
        ? await this.transportDutyModel.resolveDecisionOwner(tx,swap.school_id,occurredAt)
        : null;
      const row=await tx.updateTable("transport_duty_swap_requests").set({status:input.decision,response_note:input.note,target_responded_at:executionNow(),revision:swap.revision+1,updated_at:executionNow()}).where("id","=",swap.id).returningAll().executeTakeFirstOrThrow();
      const sourceOutboxEventId=await this.enqueueDutyDomainEvent(tx,{schoolId:swap.school_id,swapId:row.id,
        eventType:`transport.duty_change.${input.decision}`,revision:row.revision,
        audience:[row.requester_user_id,row.target_user_id,...(decisionOwner?[decisionOwner.user_id]:[])],status:row.status});
      const offerResponse=await this.transportDutyModel.recordTargetResponse(tx,{
        school_id:swap.school_id,actor_user_id:user.id,change:row,message_id:offerTrace.message_id,
        source_revision:swap.revision,decision:input.decision,source_outbox_event_id:sourceOutboxEventId,
        correlation_id:offerTrace.correlation_id,command_id:commandId,occurred_at:occurredAt.toISOString(),
      });
      const decisionRequest=decisionOwner?await this.transportDutyModel.publishAccepted(tx,{
        school_id:swap.school_id,actor_user_id:user.id,change:row,
        source_outbox_event_id:sourceOutboxEventId,correlation_id:offerTrace.correlation_id,
        causation_event_id:offerTrace.event_id,occurred_at:occurredAt.toISOString(),decision_owner:decisionOwner,
      }):null;
      await this.audit(tx,swap.school_id,user.id,`duty_swap.${input.decision}`,"transport_duty_swap",row.id,{request_type:row.request_type,command_id:commandId,source_outbox_event_id:sourceOutboxEventId,offer_message_id:offerResponse.message_id,offer_outcome_id:offerResponse.outcome_id,decision_owner_user_id:decisionOwner?.user_id??null,decision_rule_id:decisionOwner?.rule.id??null,decision_message_id:decisionRequest?.message_ids[0]??null});
      await this.enqueueTransportStaffAttention(tx,{schoolId:swap.school_id,recipientUserIds:[row.requester_user_id],portal:"teacher",
        sourceKind:"transport_swap_response",sourceId:row.id,sourceRevision:row.revision,
        title:`Duty change ${input.decision}`,body:input.note||`Your colleague ${input.decision} the duty change request.`,
        link:`/areas/departure/operate?swap=${row.id}&swap_revision=${row.revision}`,action:input.decision});
      if(decisionOwner) {
        await this.enqueueTransportStaffAttention(tx,{schoolId:swap.school_id,recipientUserIds:[decisionOwner.user_id],portal:"principal",
          sourceKind:"transport_swap_approval",sourceId:row.id,sourceRevision:row.revision,
          title:"Duty change needs approval",body:"Two staff members agreed a transport duty change. Review it before the journey.",
          link:`/areas/departure/manage?section=roster&swap=${row.id}&swap_revision=${row.revision}`,action:"accepted"});
      }
      await this.emit(tx,swap.school_id,"transport.updated","transport_duty_swap",row.id,undefined,{revision:row.revision,action:input.decision});
      await this.saveDutyCommand(tx,{schoolId:swap.school_id,actorId:user.id,commandId,commandType:"respond",swapId:row.id,requestHash,result:row,outboxEventId:sourceOutboxEventId,correlationId:offerTrace.correlation_id,causationEventId:offerTrace.event_id,authorityReceipt:decisionOwner as unknown as Record<string,unknown>|null,coordinationReceipt:{offer_response:offerResponse,decision_request:decisionRequest}});
      return row;
    });
  }

  async decideDutySwap(user:AuthUser,schoolId:string,swapId:string,body:unknown) {
    await this.membership(user,schoolId,true); const input=z.object({decision:z.enum(["approved","declined_by_school"]),expected_revision:z.number().int().positive(),note:z.string().trim().min(3).max(500),command_id:uuid}).strict().parse(body);
    const {command_id:commandId,...commandInput}=input;
    const requestHash=transportDutyCommandHash("decide",swapId,commandInput);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const prior=await this.priorDutyCommand<Selectable<TransportDutySwapRequestTable>>(tx,schoolId,user.id,commandId,"decide",requestHash);
      if(prior)return prior.result;
      const occurredAt=executionNow();
      const decisionAuthority=await this.transportDutyModel.assertDecisionAuthority(tx,schoolId,user.id,occurredAt);
      const swap=await tx.selectFrom("transport_duty_swap_requests").selectAll().where("school_id","=",schoolId).where("id","=",swapId).forUpdate().executeTakeFirst(); if(!swap) throw new NotFoundException("Duty request not found."); if(swap.status!=="accepted"||swap.revision!==input.expected_revision) throw new ConflictException("The colleague must accept the current request before school approval.");
      const decisionTrace=await this.transportDutyModel.trace(tx,schoolId,swap.id,"transport.duty_change.accepted",swap.revision);
      const requesterTrip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",schoolId).where("id","=",swap.requester_trip_id).forUpdate().executeTakeFirstOrThrow(); if(requesterTrip.state!=="planned"||requesterTrip.roster_frozen_at||requesterTrip.revision!==swap.requester_trip_revision) throw new ConflictException("The original trip changed after this request. Create a new duty request.");
      let targetTrip:typeof requesterTrip|undefined;
      if(swap.request_type==="exchange") { targetTrip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",schoolId).where("id","=",swap.target_trip_id!).forUpdate().executeTakeFirstOrThrow(); if(targetTrip.state!=="planned"||targetTrip.roster_frozen_at||targetTrip.revision!==swap.target_trip_revision||targetTrip.assigned_collector_user_id!==swap.target_user_id) throw new ConflictException("The colleague's trip changed after this request. Create a new duty request."); }
      if(input.decision==="approved"){
        await this.assertDutyChangeWindow(tx,requesterTrip.id);
        if(targetTrip) await this.assertDutyChangeWindow(tx,targetTrip.id);
        await this.assertTripStaff(tx,schoolId,swap.target_user_id);
        if(targetTrip) await this.assertTripStaff(tx,schoolId,swap.requester_user_id);
        await this.assertNoTripDutyConflict(tx,schoolId,swap.target_user_id,requesterTrip.service_date,requesterTrip.scheduled_departure_time,targetTrip?[requesterTrip.id,targetTrip.id]:[requesterTrip.id]);
        if(targetTrip) await this.assertNoTripDutyConflict(tx,schoolId,swap.requester_user_id,targetTrip.service_date,targetTrip.scheduled_departure_time,[requesterTrip.id,targetTrip.id]);
        await tx.updateTable("transport_trips").set({assigned_collector_user_id:swap.target_user_id,collector_assignment_status:"accepted",assignment_accepted_at:executionNow(),assignment_declined_at:null,assignment_note:`Approved ${swap.request_type} request ${swap.id}`,revision:requesterTrip.revision+1,updated_at:executionNow()}).where("id","=",requesterTrip.id).execute();
        if(targetTrip) await tx.updateTable("transport_trips").set({assigned_collector_user_id:swap.requester_user_id,collector_assignment_status:"accepted",assignment_accepted_at:executionNow(),assignment_declined_at:null,assignment_note:`Approved exchange request ${swap.id}`,revision:targetTrip.revision+1,updated_at:executionNow()}).where("id","=",targetTrip.id).execute();
      }
      const row=await tx.updateTable("transport_duty_swap_requests").set({status:input.decision,decided_by:user.id,decided_at:executionNow(),decision_note:input.note,revision:swap.revision+1,updated_at:executionNow()}).where("id","=",swap.id).returningAll().executeTakeFirstOrThrow();
      const sourceOutboxEventId=await this.enqueueDutyDomainEvent(tx,{schoolId,swapId:row.id,
        eventType:`transport.duty_change.${input.decision}`,revision:row.revision,
        audience:[row.requester_user_id,row.target_user_id,decisionAuthority.user_id],status:row.status});
      const coordination=await this.transportDutyModel.recordDecisionResponse(tx,{
        school_id:schoolId,actor_user_id:user.id,change:row,message_id:decisionTrace.message_id,
        source_revision:swap.revision,decision:input.decision,source_outbox_event_id:sourceOutboxEventId,
        correlation_id:decisionTrace.correlation_id,command_id:commandId,occurred_at:occurredAt.toISOString(),
        authority:decisionAuthority,
      });
      await this.audit(tx,schoolId,user.id,`duty_swap.${input.decision}`,"transport_duty_swap",row.id,{requester_trip_id:row.requester_trip_id,target_trip_id:row.target_trip_id,command_id:commandId,source_outbox_event_id:sourceOutboxEventId,correlation_id:decisionTrace.correlation_id,causation_event_id:decisionTrace.event_id,message_id:coordination.message_id,message_outcome_id:coordination.outcome_id,decision_rule_id:decisionAuthority.rule.id,decision_appointment_id:decisionAuthority.appointment.id});
      await this.enqueueTransportStaffAttention(tx,{schoolId,recipientUserIds:[row.requester_user_id,row.target_user_id],portal:"teacher",
        sourceKind:"transport_swap_decision",sourceId:row.id,sourceRevision:row.revision,
        title:`Duty change ${input.decision==="approved"?"approved":"declined"}`,body:input.note,
        link:`/areas/departure/operate?swap=${row.id}&swap_revision=${row.revision}`,action:input.decision});
      await this.emit(tx,schoolId,"transport.updated","transport_duty_swap",row.id,undefined,{revision:row.revision,action:input.decision});
      await this.saveDutyCommand(tx,{schoolId,actorId:user.id,commandId,commandType:"decide",swapId:row.id,requestHash,result:row,outboxEventId:sourceOutboxEventId,correlationId:decisionTrace.correlation_id,causationEventId:decisionTrace.event_id,authorityReceipt:decisionAuthority as unknown as Record<string,unknown>,coordinationReceipt:coordination as unknown as Record<string,unknown>});
      return row;
    });
  }

  async createAuthority(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({student_id:uuid,guardian_relationship_id:uuid.nullable().optional(),collector:z.object({first_name:z.string().trim().min(1).max(150),last_name:z.string().trim().max(150).default(""),phone:z.string().trim().min(6).max(32)}).nullable().optional(),valid_from:date,valid_until:date.nullable().optional(),verification_method:z.enum(["school_record","in_person","document","guardian_confirmed"]),verification_note:z.string().trim().min(3).max(500)}).refine(v=>Boolean(v.guardian_relationship_id)!==Boolean(v.collector),"Choose either a linked guardian or another collector.").parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      if(input.valid_until&&input.valid_until<input.valid_from) throw new BadRequestException("The end date cannot precede the start date.");
      let personId:string|null=null;
      if(input.collector) personId=(await tx.insertInto("school_people").values({school_id:schoolId,first_name:input.collector.first_name,last_name:input.collector.last_name,contact_phone:input.collector.phone}).returning("id").executeTakeFirstOrThrow()).id;
      if(input.guardian_relationship_id) { const rel=await tx.selectFrom("guardian_relationships").select("id").where("school_id","=",schoolId).where("student_id","=",input.student_id).where("id","=",input.guardian_relationship_id).executeTakeFirst(); if(!rel) throw new BadRequestException("That guardian is not linked to this learner."); }
      const row=await tx.insertInto("departure_collection_authorities").values({school_id:schoolId,student_id:input.student_id,guardian_relationship_id:input.guardian_relationship_id??null,collector_person_id:personId,valid_from:input.valid_from,valid_until:input.valid_until??null,verification_method:input.verification_method,verification_note:input.verification_note,granted_by:user.id}).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,"authority.granted","departure_authority",row.id,{student_id:row.student_id}); await this.emit(tx,schoolId,"departure.updated","departure_authority",row.id,row.student_id,{revision:row.revision}); return row;
    });
  }

  async revokeAuthority(user:AuthUser,schoolId:string,authorityId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=z.object({expected_revision:z.number().int().positive(),reason:z.string().trim().min(3).max(500)}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const current=await tx.selectFrom("departure_collection_authorities").selectAll().where("school_id","=",schoolId).where("id","=",authorityId).forUpdate().executeTakeFirst();
      if(!current) throw new NotFoundException("Collection authority not found.");
      if(current.status!=="active"||current.revision!==input.expected_revision) throw new ConflictException("Collection authority changed. Reload before revoking it.");
      const row=await tx.updateTable("departure_collection_authorities").set({status:"revoked",revision:current.revision+1,revoked_by:user.id,revoked_at:executionNow(),revocation_reason:input.reason}).where("id","=",authorityId).returningAll().executeTakeFirstOrThrow();
      const affectedPlans=await tx.updateTable("departure_plans").set({state:"exception",revision:sql<number>`revision+1`,updated_at:executionNow()}).where("school_id","=",schoolId).where("authority_id","=",authorityId).where("is_current","=",true).where("service_date",">=",sql<string>`current_date`).where("state","in",["planned","ready","change_pending"]).returning(["id","student_id","service_date","revision"]).execute();
      await this.audit(tx,schoolId,user.id,"authority.revoked","departure_authority",row.id,{student_id:row.student_id,reason:input.reason});
      await this.emit(tx,schoolId,"departure.updated","departure_authority",row.id,row.student_id,{revision:row.revision});
      for(const plan of affectedPlans) await this.enqueueParentAttention(tx,{
        schoolId,studentId:plan.student_id,recipientUserIds:await this.guardianAudience(tx,schoolId,plan.student_id),
        eventType:"departure.updated",aggregateType:"departure_plan",aggregateId:plan.id,
        sourceKind:"departure_plan_exception",sourceId:plan.id,sourceRevision:plan.revision,
        topicKey:`departure-plan:${plan.id}`,title:"Departure plan needs attention",
        body:"An approved collector is no longer authorised. Review the departure arrangement before collection.",
        link:`/areas/departure/plan?scope=dependent&student_id=${plan.student_id}&date=${plan.service_date}&plan_id=${plan.id}&plan_revision=${plan.revision}`,
        action:"collection_authority_revoked",
      });
      return row;
    });
  }

  async createPlan(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true); const input=this.planInput(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId); const row=await this.upsertPlan(tx,user,schoolId,{...input,source:"administrator"}); await this.audit(tx,schoolId,user.id,"plan.created","departure_plan",row.id,{student_id:row.student_id,mode:row.mode}); await this.emit(tx,schoolId,"departure.updated","departure_plan",row.id,row.student_id,{revision:row.revision}); return row; });
  }

  private assertResidentialPickupScope(user: AuthUser, schoolId: string) {
    const environment = executionEnvironmentStorage.getStore();
    if (!user.is_active || user.active_school_id !== schoolId || (environment && environment.institution_id !== schoolId)) {
      throw new ForbiddenException("Choose the institution that owns this pickup.");
    }
  }

  async residentialPickupQueue(user: AuthUser, schoolId: string, outingId?: string) {
    this.assertResidentialPickupScope(user, schoolId);
    if (outingId !== undefined) uuid.parse(outingId);
    await this.membership(user,schoolId,true);
    return (await residentialPickupSources(this.db, schoolId, outingId)).map(residentialPickupItem);
  }

  async prepareResidentialPickup(user: AuthUser, schoolId: string, outingId: string, body: unknown) {
    this.assertResidentialPickupScope(user, schoolId);
    uuid.parse(outingId);
    const input = z.object({
      command_id: uuid, expected_revision: z.number().int().positive(),
      existing_plan: z.object({ id: uuid, revision: z.number().int().positive() }).strict().nullable(),
    }).strict().parse(body);
    const hash = createHash("sha256").update(JSON.stringify(["residential_pickup",outingId,input])).digest("hex");
    await this.membership(user,schoolId,true);
    return this.db.transaction().execute(async tx => {
      await this.managedWrite(tx,user,schoolId);
      const previous = (await sql<ResidentialOutingPickupReceipt & { actor_user_id: string; input_hash: string }>`
        SELECT outing_id id, revision, state, command_id, pickup_plan_id, pickup_plan_revision, actor_user_id, input_hash
        FROM residential_outing_receipts WHERE school_id=${schoolId}::uuid AND command_id=${input.command_id}::uuid
      `.execute(tx)).rows[0];
      if (previous) {
        if (previous.id !== outingId || previous.input_hash !== hash || previous.actor_user_id !== user.id || !previous.pickup_plan_id) {
          throw new ConflictException("This command reference belongs to another action.");
        }
        return {
          id: previous.id, revision: previous.revision, state: previous.state, command_id: previous.command_id,
          pickup_plan_id: previous.pickup_plan_id, pickup_plan_revision: previous.pickup_plan_revision,
        };
      }
      const source = (await residentialPickupSources(tx, schoolId, outingId, true))[0];
      if (!source) throw new ConflictException("This approved outing, pickup window or collection authority is no longer available.");
      if (source.revision !== input.expected_revision) throw new ConflictException("The outing changed. Reload before preparing pickup.");
      const item = residentialPickupItem(source);
      if (item.disposition !== "prepare" && item.disposition !== "link_existing") {
        throw new ConflictException("Review the current dated departure before linking an outing.");
      }
      const current = item.plan;
      if (current?.id !== input.existing_plan?.id || current?.revision !== input.existing_plan?.revision) {
        throw new ConflictException("The dated departure changed. Reload before preparing pickup.");
      }
      const plan = current ?? await this.upsertPlan(tx,user,schoolId,{
        student_id:source.student_id,service_date:source.service_date,mode:"guardian_pickup",
        authority_id:source.authority_id,source:"residential_outing",source_reference_id:source.id,
      });
      const now = executionNow();
      const result: ResidentialOutingPickupReceipt = {
        id:source.id, revision:source.revision+1, state:"approved", command_id:input.command_id,
        pickup_plan_id:plan.id, pickup_plan_revision:plan.revision,
      };
      await sql`UPDATE residential_outings SET pickup_plan_id=${plan.id}::uuid,revision=${result.revision},updated_at=${now}
        WHERE school_id=${schoolId}::uuid AND id=${source.id}::uuid`.execute(tx);
      await sql`INSERT INTO residential_outing_receipts
        (school_id,command_id,outing_id,actor_user_id,input_hash,revision,state,recorded_at,pickup_plan_id,pickup_plan_revision)
        VALUES(${schoolId}::uuid,${input.command_id}::uuid,${source.id}::uuid,${user.id}::uuid,${hash},
          ${result.revision},${result.state},${now},${plan.id}::uuid,${plan.revision})`.execute(tx);
      await this.audit(tx,schoolId,user.id,"plan.residential_pickup_prepared","departure_plan",plan.id,{outing_id:source.id,plan_revision:plan.revision});
      await this.emit(tx,schoolId,"departure.updated","departure_plan",plan.id,source.student_id,{revision:plan.revision,action:"residential_pickup_prepared"});
      return result;
    });
  }

  /** Called by the authorized outing cancellation in the same school-locked transaction. */
  async cancelDerivedResidentialPickup(tx: Transaction<Database>, user: AuthUser, schoolId: string, outingId: string) {
    const plan = await tx.updateTable("departure_plans").set({
      state:"cancelled",revision:sql<number>`revision+1`,updated_at:executionNow(),
    }).where("school_id","=",schoolId).where("source","=","residential_outing").where("source_reference_id","=",outingId)
      .where("is_current","=",true).where("state","in",["planned","ready","change_pending","exception"])
      .returning(["id","student_id","revision"]).executeTakeFirst();
    if (!plan) return;
    await this.audit(tx,schoolId,user.id,"plan.residential_outing_cancelled","departure_plan",plan.id,{outing_id:outingId});
    await this.emit(tx,schoolId,"departure.updated","departure_plan",plan.id,plan.student_id,{revision:plan.revision,action:"cancelled"});
  }

  async requestChange(user:AuthUser,body:unknown) {
    const input=this.planInput(body); const family=await this.familyStudent(user,input.student_id); const schoolId=family.selected.school_id;
    return this.db.transaction().execute(async tx=>{
      await this.lockSchool(tx,schoolId);
      await this.familyStudent(user,input.student_id,tx);
      await this.assertRequestAllowed(schoolId,input.service_date,input.mode,tx);
      await this.assertReceiver(tx,schoolId,input);
      const current=await tx.selectFrom("departure_plans").selectAll().where("school_id","=",schoolId).where("student_id","=",input.student_id).where("service_date","=",input.service_date).where("is_current","=",true).forUpdate().executeTakeFirst();
      await this.assertChangeable(tx,schoolId,input.student_id,input.service_date,current);
      const row=await tx.insertInto("departure_change_requests").values({school_id:schoolId,student_id:input.student_id,service_date:input.service_date,current_plan_id:current?.id??null,requested_mode:input.mode,requested_authority_id:input.authority_id??null,requested_trip_id:input.trip_id??null,requested_stop_id:input.stop_id??null,external_arrangement:input.external_arrangement??"",reason:input.reason,channel:"app",requester_user_id:user.id,requester_person_id:null,recorded_by:user.id}).returningAll().executeTakeFirstOrThrow();
      if(current) await tx.updateTable("departure_plans").set({state:"change_pending",revision:current.revision+1,updated_at:executionNow()}).where("id","=",current.id).execute();
      await this.audit(tx,schoolId,user.id,"request.submitted","departure_request",row.id,{student_id:row.student_id,mode:row.requested_mode}); await this.emit(tx,schoolId,"departure.updated","departure_request",row.id,row.student_id,{revision:row.revision}); return row;
    });
  }

  async recordOfficeRequest(user:AuthUser,schoolId:string,body:unknown) {
    await this.membership(user,schoolId,true);
    const input=this.planInput(body);
    const assisted=z.object({channel:z.enum(["phone","paper","in_person"]),requester_person_id:uuid}).parse(body);
    const requester=await sql<{id:string}>`SELECT person.id FROM guardian_relationships relationship
      JOIN guardian_school_profiles profile ON profile.school_id=relationship.school_id AND profile.guardian_id=relationship.guardian_id
      JOIN school_people person ON person.id=profile.person_id
      WHERE relationship.school_id=${schoolId}::uuid AND relationship.student_id=${input.student_id}::uuid AND person.id=${assisted.requester_person_id}::uuid`.execute(this.db);
    if(!requester.rows[0]) throw new BadRequestException("Choose a guardian linked to this learner as the assisted requester.");
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const current=await tx.selectFrom("departure_plans").selectAll().where("school_id","=",schoolId).where("student_id","=",input.student_id).where("service_date","=",input.service_date).where("is_current","=",true).forUpdate().executeTakeFirst();
      await this.assertChangeable(tx,schoolId,input.student_id,input.service_date,current);
      const row=await tx.insertInto("departure_change_requests").values({school_id:schoolId,student_id:input.student_id,service_date:input.service_date,current_plan_id:current?.id??null,requested_mode:input.mode,requested_authority_id:input.authority_id??null,requested_trip_id:input.trip_id??null,requested_stop_id:input.stop_id??null,external_arrangement:input.external_arrangement??"",reason:input.reason,channel:assisted.channel,requester_user_id:null,requester_person_id:assisted.requester_person_id,recorded_by:user.id}).returningAll().executeTakeFirstOrThrow();
      if(current) await tx.updateTable("departure_plans").set({state:"change_pending",revision:current.revision+1,updated_at:executionNow()}).where("id","=",current.id).execute();
      await this.audit(tx,schoolId,user.id,"request.office_recorded","departure_request",row.id,{student_id:row.student_id,channel:row.channel});
      await this.emit(tx,schoolId,"departure.updated","departure_request",row.id,row.student_id,{revision:row.revision});
      return row;
    });
  }

  async decideRequest(user:AuthUser,schoolId:string,requestId:string,body:unknown) {
    await this.membership(user,schoolId,true); const input=z.object({decision:z.enum(["approved","rejected"]),expected_revision:z.number().int().positive(),note:z.string().trim().max(500).default("")}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const req=await tx.selectFrom("departure_change_requests").selectAll().where("school_id","=",schoolId).where("id","=",requestId).forUpdate().executeTakeFirst(); if(!req) throw new NotFoundException("Departure request not found."); if(req.status!=="submitted"||req.revision!==input.expected_revision) throw new ConflictException("This request was already changed. Reload it.");
      const current=await tx.selectFrom("departure_plans").select(["id","state"]).where("school_id","=",schoolId).where("student_id","=",req.student_id).where("service_date","=",req.service_date).where("is_current","=",true).executeTakeFirst();
      if(input.decision==="approved" && ((current?.id??null)!==req.current_plan_id || (current&&current.state!=="change_pending"))) throw new ConflictException("The approved arrangement changed after this request. Decline it and review a new request.");
      if(input.decision==="approved") await this.upsertPlan(tx,user,schoolId,{student_id:req.student_id,service_date:req.service_date,mode:req.requested_mode,authority_id:req.requested_authority_id,trip_id:req.requested_trip_id,stop_id:req.requested_stop_id,external_arrangement:req.external_arrangement,source:req.channel==="app"?"guardian_request":"office_assisted",source_reference_id:req.id});
      else if(req.current_plan_id) await tx.updateTable("departure_plans").set({state:"planned",revision:sql<number>`revision+1`,updated_at:executionNow()}).where("id","=",req.current_plan_id).where("is_current","=",true).where("state","=","change_pending").execute();
      const row=await tx.updateTable("departure_change_requests").set({status:input.decision,revision:req.revision+1,decided_by:user.id,decided_at:executionNow(),decision_note:input.note,updated_at:executionNow()}).where("id","=",req.id).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,`request.${input.decision}`,"departure_request",row.id,{student_id:row.student_id});
      await this.emit(tx,schoolId,"departure.updated","departure_request",row.id,row.student_id,{revision:row.revision});
      await this.enqueueParentAttention(tx,{
        schoolId,studentId:row.student_id,recipientUserIds:await this.requestGuardianAudience(tx,row),
        eventType:"departure.updated",aggregateType:"departure_request",aggregateId:row.id,
        sourceKind:"departure_request_decision",sourceId:row.id,sourceRevision:row.revision,
        topicKey:`departure-request:${row.id}`,title:`Departure request ${input.decision}`,
        body:`Your departure request for ${row.service_date} was ${input.decision}.`,
        link:`/areas/departure/plan?scope=dependent&student_id=${row.student_id}&date=${row.service_date}&request_id=${row.id}&request_revision=${row.revision}`,
        action:input.decision,
      });
      return row;
    });
  }

  async collectorWorkspace(user:AuthUser,focusedSwapId?:string) {
    if(focusedSwapId)uuid.parse(focusedSwapId);
    const staff=await this.db.selectFrom("school_memberships").innerJoin("users","users.id","school_memberships.user_id").select("school_memberships.school_id").where("school_memberships.user_id","=",user.id).where("school_memberships.is_active","=",true).where("users.is_active","=",true).where("school_memberships.role","in",["staff","admin"]).execute();
    if(!staff.length) throw new ForbiddenException("Active staff membership is required to read transport duties.");
    const trips=(await sql<any>`SELECT t.*,r.name route_name,r.code route_code,r.vehicle_label,r.provider_name,s.name school_name,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',point.id,'direction',point.direction,'sequence',point.sequence,'name',point.name,'planned_time',point.planned_time,'latitude',point.latitude,'longitude',point.longitude) ORDER BY point.sequence) FROM transport_stops point WHERE point.school_id=t.school_id AND point.route_id=t.route_id AND point.direction=t.direction),'[]') stops,
      COALESCE(jsonb_agg(jsonb_build_object('student_id',roster.student_id,'state',roster.state,'revision',roster.revision,'boarded_at',roster.boarded_at,'dropped_at',roster.dropped_at,'outcome_note',roster.outcome_note,'student_name',concat(person.first_name,' ',person.last_name),'admission_number',student.admission_number,'stop_id',stop.id,'stop_name',stop.name,'stop_sequence',stop.sequence,'planned_time',stop.planned_time) ORDER BY stop.sequence,person.first_name) FILTER(WHERE roster.student_id IS NOT NULL),'[]') roster,
      (SELECT row_to_json(l) FROM transport_location_samples l WHERE l.trip_id=t.id ORDER BY l.observed_at DESC,l.id DESC LIMIT 1) latest_location
      FROM transport_trips t JOIN transport_routes r ON r.id=t.route_id JOIN schools s ON s.id=t.school_id
      LEFT JOIN transport_trip_roster roster ON roster.trip_id=t.id LEFT JOIN students student ON student.id=roster.student_id LEFT JOIN school_people person ON person.id=student.person_id LEFT JOIN transport_stops stop ON stop.id=roster.stop_id
      WHERE t.assigned_collector_user_id=${user.id}::uuid AND t.service_date BETWEEN (now() AT TIME ZONE s.timezone)::date-1 AND (now() AT TIME ZONE s.timezone)::date+30 GROUP BY t.id,r.id,s.id ORDER BY t.service_date,t.scheduled_departure_time,t.created_at`.execute(this.db)).rows;
    const colleagues=(await sql<any>`SELECT DISTINCT membership.school_id,membership.user_id id,concat(staff.first_name,' ',staff.last_name) name
      FROM school_memberships mine JOIN school_memberships membership ON membership.school_id=mine.school_id AND membership.is_active AND membership.role IN ('staff','admin')
      JOIN users staff ON staff.id=membership.user_id AND staff.is_active
      WHERE mine.user_id=${user.id}::uuid AND mine.is_active AND mine.role IN ('staff','admin') AND membership.user_id<>${user.id}::uuid ORDER BY name`.execute(this.db)).rows;
    const swapCandidates=(await sql<any>`SELECT trip.id,trip.school_id,trip.service_date,trip.scheduled_departure_time,trip.direction,trip.assigned_collector_user_id,
      route.name route_name,concat(staff.first_name,' ',staff.last_name) collector_name
      FROM transport_trips trip JOIN transport_routes route ON route.id=trip.route_id JOIN users staff ON staff.id=trip.assigned_collector_user_id
      JOIN school_memberships mine ON mine.school_id=trip.school_id AND mine.user_id=${user.id}::uuid AND mine.is_active AND mine.role IN ('staff','admin')
      WHERE trip.assigned_collector_user_id<>${user.id}::uuid AND trip.service_date BETWEEN current_date AND current_date+30
        AND trip.state='planned' AND trip.roster_frozen_at IS NULL AND trip.collector_assignment_status='accepted'
      ORDER BY trip.service_date,trip.scheduled_departure_time,route.name`.execute(this.db)).rows;
    const swaps=(await sql<any>`SELECT swap.*,request_trip.service_date requester_service_date,request_trip.scheduled_departure_time requester_departure_time,
      request_route.name requester_route_name,target_trip.service_date target_service_date,target_trip.scheduled_departure_time target_departure_time,
      target_route.name target_route_name,concat(requester.first_name,' ',requester.last_name) requester_name,concat(target.first_name,' ',target.last_name) target_name
      FROM transport_duty_swap_requests swap JOIN transport_trips request_trip ON request_trip.id=swap.requester_trip_id
      JOIN transport_routes request_route ON request_route.id=request_trip.route_id LEFT JOIN transport_trips target_trip ON target_trip.id=swap.target_trip_id
      LEFT JOIN transport_routes target_route ON target_route.id=target_trip.route_id JOIN users requester ON requester.id=swap.requester_user_id JOIN users target ON target.id=swap.target_user_id
      WHERE (swap.requester_user_id=${user.id}::uuid OR swap.target_user_id=${user.id}::uuid)
        AND swap.school_id=ANY(${staff.map(member=>member.school_id)}::uuid[])
        AND (swap.created_at>=now()-interval '30 days' OR swap.id=${focusedSwapId??null}::uuid)
      ORDER BY swap.created_at DESC`.execute(this.db)).rows;
    const visible=[];
    for(const trip of trips) {
      const member=await this.db.selectFrom("school_memberships").select("id").where("school_id","=",trip.school_id).where("user_id","=",user.id).where("is_active","=",true).where("role","in",["admin","staff"]).executeTakeFirst();
      if(!member) continue;
      if(!["completed","cancelled"].includes(trip.state)&&!await hasScopedSchoolPermission(this.db,user.id,trip.school_id,"departure.collect","trip",trip.id)) continue;
      const policy=await this.db.selectFrom("departure_policies").select(["location_stale_seconds","location_retention_hours"]).where("school_id","=",trip.school_id).executeTakeFirst();
      const location=trip.state==="in_progress"&&trip.latest_location&&executionNow().getTime()-new Date(trip.latest_location.received_at).getTime()<=(policy?.location_retention_hours??24)*3_600_000?trip.latest_location:null;
      visible.push({...trip,...await this.journeyWindow(this.db,trip.id),latest_location:location,location_fresh:Boolean(location&&executionNow().getTime()-new Date(location.observed_at).getTime()<=(policy?.location_stale_seconds??90)*1000),local_date:await this.localDate(this.db,trip.school_id)});
    }
    const availableCandidates=[];
    for(const candidate of swapCandidates) if((await this.journeyWindow(this.db,candidate.id)).duty_change_available) availableCandidates.push(candidate);
    const currentSwaps=[];
    for(const swap of swaps) currentSwaps.push({...swap,self_service_open:(await this.journeyWindow(this.db,swap.requester_trip_id)).duty_change_available&&(!swap.target_trip_id||(await this.journeyWindow(this.db,swap.target_trip_id)).duty_change_available)});
    return {trips:visible,colleagues,swap_candidates:availableCandidates,swaps:currentSwaps,map:{tile_url:process.env.MAP_TILE_URL||"https://tile.openstreetmap.org/{z}/{x}/{y}.png",attribution:"© OpenStreetMap contributors"},tracking:{foreground_only:true,min_interval_seconds:10}};
  }

  async journey(user:AuthUser,schoolId:string,tripId:string) {
    await this.membership(user,schoolId,true); uuid.parse(tripId);
    const trip=await this.db.selectFrom("transport_trips as trip").innerJoin("transport_routes as route","route.id","trip.route_id").innerJoin("users as collector","collector.id","trip.assigned_collector_user_id")
      .selectAll("trip").select(["route.name as route_name","route.code as route_code","route.vehicle_label","route.provider_name","collector.first_name as collector_name"])
      .where("trip.school_id","=",schoolId).where("trip.id","=",tripId).executeTakeFirst();
    if(!trip) throw new NotFoundException("Journey not found in this institution.");
    const roster=(await sql<any>`SELECT rider.*,concat_ws(' ',person.first_name,person.last_name) student_name,student.admission_number,
      stop.name stop_name,stop.sequence stop_sequence,stop.planned_time FROM transport_trip_roster rider
      JOIN students student ON student.id=rider.student_id JOIN school_people person ON person.id=student.person_id JOIN transport_stops stop ON stop.id=rider.stop_id
      WHERE rider.school_id=${schoolId}::uuid AND rider.trip_id=${tripId}::uuid ORDER BY stop.sequence,person.first_name`.execute(this.db)).rows;
    const policy=await this.db.selectFrom("departure_policies").select(["location_retention_hours","location_stale_seconds"]).where("school_id","=",schoolId).executeTakeFirst();
    const location=trip.state==="in_progress"?await this.db.selectFrom("transport_location_samples").select(["latitude","longitude","accuracy_metres","observed_at"]).where("trip_id","=",tripId).where("received_at",">=",sql<Date>`now()-make_interval(hours=>${policy?.location_retention_hours??24})`).orderBy("observed_at","desc").executeTakeFirst():null;
    const history=await this.db.selectFrom("departure_audits").select(["id","action","metadata","created_at"]).where("school_id","=",schoolId).where("target_id","=",tripId).orderBy("id","desc").limit(50).execute();
    return {trip,roster,history,location:location??null,location_fresh:Boolean(location&&executionNow().getTime()-new Date(location.observed_at).getTime()<=(policy?.location_stale_seconds??90)*1000),map:{tile_url:process.env.MAP_TILE_URL||"https://tile.openstreetmap.org/{z}/{x}/{y}.png",attribution:"© OpenStreetMap contributors"}};
  }

  async tripAction(user:AuthUser,tripId:string,action:string,body:unknown,managementSchoolId?:string) {
    const input=z.object({expected_revision:z.number().int().positive(),note:z.string().trim().max(500).default("")}).parse(body);
    if(!["accept","decline","boarding","start","complete","cancel"].includes(action)) throw new BadRequestException("Unsupported trip action.");
    return this.db.transaction().execute(async tx=>{
      const trip=managementSchoolId?await this.managedTrip(tx,user,managementSchoolId,tripId):await this.operatingTrip(tx,user,tripId); if(trip.revision!==input.expected_revision) throw new ConflictException("Trip state changed. Reload the journey.");
      if(managementSchoolId&&(!["complete","cancel"].includes(action)||input.note.length<3)) throw new BadRequestException("School reconciliation requires a closure or cancellation reason.");
      if(action==="accept"||action==="decline"){
        if(trip.state!=="planned"||trip.roster_frozen_at) throw new ConflictException("This duty can no longer be accepted or declined.");
        if(trip.collector_assignment_status!=="pending") throw new ConflictException("This duty response is already recorded.");
        const now=executionNow(); const status=action==="accept"?"accepted":"declined";
        const row=await tx.updateTable("transport_trips").set({collector_assignment_status:status,assignment_accepted_at:action==="accept"?now:null,assignment_declined_at:action==="decline"?now:null,assignment_note:input.note,revision:trip.revision+1,updated_at:now}).where("id","=",trip.id).returningAll().executeTakeFirstOrThrow();
        await this.audit(tx,trip.school_id,user.id,`trip.assignment_${status}`,"transport_trip",trip.id,{note:input.note}); await this.emit(tx,trip.school_id,"transport.updated","transport_trip",trip.id,undefined,{revision:row.revision,action:`assignment_${status}`}); return row;
      }
      if(!managementSchoolId&&trip.service_date!==await this.localDate(tx,trip.school_id)) throw new ForbiddenException("Only the currently assigned collector can operate this journey on its service date. Ask school operations to reconcile an overdue journey.");
      if(!managementSchoolId&&trip.collector_assignment_status!=="accepted") throw new ConflictException("Accept the assigned duty before operating this trip.");
      if(!managementSchoolId&&["boarding","cancel"].includes(action)&&!(await this.journeyWindow(tx,trip.id)).controls_available) throw new ConflictException("Journey controls open at the institution's configured lead time on the service date. Contact school operations for other changes.");
      if(["boarding","start"].includes(action)) {
        if(action==="start"&&trip.service_date!==await this.localDate(tx,trip.school_id)) throw new ConflictException("Departure is available only on this journey's service date.");
        const active=await tx.selectFrom("transport_trips").select("id").where("assigned_collector_user_id","=",user.id).where("id","!=",trip.id).where("state","in",["boarding","in_progress"]).executeTakeFirst();
        if(active) throw new ConflictException("Complete your active journey before opening another.");
        const policy=await tx.selectFrom("departure_policies").select(["enabled","enabled_modes"]).where("school_id","=",trip.school_id).executeTakeFirst();
        if(policy&&(!policy.enabled||!policy.enabled_modes.includes("school_transport"))) throw new ConflictException("School transport is disabled. Contact school operations.");
      }
      const next=action==="boarding"?"boarding":action==="start"?"in_progress":action==="complete"?"completed":"cancelled";
      const riders=await tx.selectFrom("transport_trip_roster").select("state").where("trip_id","=",tripId).execute();
      assertTripTransition(trip,action,riders,input.note);
      let affectedPlans:Array<{id:string;student_id:string;service_date:string;revision:number}>=[];
      if(action==="cancel") {
        affectedPlans=await tx.updateTable("departure_plans").set({state:"exception",revision:sql<number>`revision+1`,updated_at:executionNow()}).where("trip_id","=",tripId).where("is_current","=",true).where("state","not in",["completed","cancelled"]).returning(["id","student_id","service_date","revision"]).execute();
        await tx.deleteFrom("transport_location_samples").where("trip_id","=",tripId).execute();
      }
      const now=executionNow(); const row=await tx.updateTable("transport_trips").set({state:next,revision:trip.revision+1,roster_frozen_at:action==="boarding"||action==="start"?(trip.roster_frozen_at??now):trip.roster_frozen_at,departed_at:action==="start"?now:trip.departed_at,location_started_at:action==="start"?now:trip.location_started_at,completed_at:action==="complete"?now:trip.completed_at,location_ended_at:action==="complete"?now:trip.location_ended_at,cancelled_at:action==="cancel"?now:trip.cancelled_at,cancellation_reason:action==="cancel"?input.note:trip.cancellation_reason,updated_at:now}).where("id","=",tripId).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,trip.school_id,user.id,`trip.${action}`,"transport_trip",trip.id,{from:trip.state,to:next,note:input.note,school_reconciliation:Boolean(managementSchoolId)}); await this.emit(tx,trip.school_id,"transport.updated","transport_trip",trip.id,undefined,{revision:row.revision,action});
      if(action==="cancel") {
        const affectedPlanStudents=new Set(affectedPlans.map(plan=>plan.student_id));
        const students=(await tx.selectFrom("transport_trip_roster").select("student_id").where("trip_id","=",trip.id).execute()).map(item=>item.student_id);
        for(const studentId of [...new Set(students)].filter(id=>!affectedPlanStudents.has(id))) await this.enqueueParentAttention(tx,{
          schoolId:trip.school_id,studentId,recipientUserIds:await this.guardianAudience(tx,trip.school_id,studentId),
          eventType:"transport.updated",aggregateType:"transport_trip",aggregateId:trip.id,
          sourceKind:"transport_trip_cancellation",sourceId:trip.id,sourceRevision:row.revision,
          topicKey:`transport-trip:${trip.id}:${studentId}`,title:"School bus journey cancelled",
          body:`The school bus journey on ${trip.service_date} was cancelled. Review the departure arrangement.`,
          link:`/areas/departure/plan?scope=dependent&student_id=${studentId}&date=${trip.service_date}&trip_id=${trip.id}&trip_revision=${row.revision}`,
          action:"cancelled",
        });
        for(const plan of affectedPlans) await this.enqueueParentAttention(tx,{
          schoolId:trip.school_id,studentId:plan.student_id,recipientUserIds:await this.guardianAudience(tx,trip.school_id,plan.student_id),
          eventType:"departure.updated",aggregateType:"departure_plan",aggregateId:plan.id,
          sourceKind:"departure_plan_exception",sourceId:plan.id,sourceRevision:plan.revision,
          topicKey:`departure-plan:${plan.id}`,title:"Departure plan needs attention",
          body:"The assigned school bus journey was cancelled. Review the departure arrangement before dismissal.",
          link:`/areas/departure/plan?scope=dependent&student_id=${plan.student_id}&date=${plan.service_date}&plan_id=${plan.id}&plan_revision=${plan.revision}`,
          action:"transport_trip_cancelled",
        });
      }
      return row;
    });
  }

  async recordLocation(user:AuthUser,tripId:string,body:unknown) {
    const input=z.object({latitude:z.number().min(-90).max(90),longitude:z.number().min(-180).max(180),accuracy_metres:z.number().positive().max(5000),heading_degrees:z.number().min(0).max(360).nullable().optional(),speed_metres_per_second:z.number().min(0).max(100).nullable().optional(),observed_at:z.string().datetime()}).parse(body);
    return this.db.transaction().execute(async tx=>{
      const trip=await this.operatingTrip(tx,user,tripId); if(trip.state!=="in_progress"||trip.collector_assignment_status!=="accepted") throw new ConflictException("Location is accepted only while this accepted trip is in progress.");
      if(!await hasScopedSchoolPermission(tx,user.id,trip.school_id,"departure.collect","trip",trip.id))throw new ForbiddenException("Your current assignment does not allow sharing this journey location.");
      const policy=await tx.selectFrom("departure_policies").selectAll().where("school_id","=",trip.school_id).executeTakeFirst(); if(policy&&!policy.enabled) throw new ForbiddenException("Journey location sharing is disabled by institution policy."); const observed=new Date(input.observed_at); const skew=Math.abs(executionNow().getTime()-observed.getTime()); if(skew>120000) throw new BadRequestException("Location time is too old or ahead of the server clock."); if(input.accuracy_metres>(policy?.maximum_location_accuracy_metres??250)) throw new BadRequestException("Location accuracy is too low. Move to a clearer area and retry.");
      const last=await tx.selectFrom("transport_location_samples").select("observed_at").where("trip_id","=",trip.id).orderBy("observed_at","desc").executeTakeFirst(); if(last && observed.getTime()-new Date(last.observed_at).getTime()<(policy?.minimum_location_interval_seconds??10)*1000) return {accepted:false,reason:"too_frequent"};
      const row=await tx.insertInto("transport_location_samples").values({school_id:trip.school_id,trip_id:trip.id,recorded_by:user.id,latitude:String(input.latitude),longitude:String(input.longitude),accuracy_metres:String(input.accuracy_metres),heading_degrees:input.heading_degrees==null?null:String(input.heading_degrees),speed_metres_per_second:input.speed_metres_per_second==null?null:String(input.speed_metres_per_second),observed_at:observed}).returningAll().executeTakeFirstOrThrow();
      await tx.deleteFrom("transport_location_samples").where("school_id","=",trip.school_id).where("received_at","<",sql<Date>`now() - make_interval(hours=>${policy?.location_retention_hours??24})`).execute(); return {accepted:true,location:row};
    });
  }

  async recordRider(user:AuthUser,tripId:string,studentId:string,body:unknown,managementSchoolId?:string) {
    const input=z.object({state:z.enum(["boarded","dropped","not_riding","exception"]),expected_revision:z.number().int().positive(),note:z.string().trim().max(500).default("")}).parse(body);
    return this.db.transaction().execute(async tx=>{
      uuid.parse(studentId);
      const trip=managementSchoolId?await this.managedTrip(tx,user,managementSchoolId,tripId):await this.operatingTrip(tx,user,tripId);
      if(!managementSchoolId&&trip.collector_assignment_status!=="accepted") throw new ConflictException("Accept the duty before recording riders.");
      if(!managementSchoolId&&trip.service_date!==await this.localDate(tx,trip.school_id)) throw new ForbiddenException("Only the currently assigned collector can operate this journey on its service date. Ask school operations to reconcile an overdue journey.");
      if(managementSchoolId&&input.state==="boarded") throw new BadRequestException("Boarding must be recorded by the assigned attendant.");
      if(managementSchoolId&&input.note.length<3) throw new BadRequestException("Describe the evidence used for school reconciliation.");
      const rider=await tx.selectFrom("transport_trip_roster").selectAll().where("trip_id","=",tripId).where("student_id","=",studentId).forUpdate().executeTakeFirst(); if(!rider) throw new NotFoundException("Rider not found on this trip."); if(rider.revision!==input.expected_revision) throw new ConflictException("Rider status changed. Reload the roster.");
      assertRiderTransition(trip,rider,input.state,input.note);
      if(input.state==="boarded"&&trip.direction==="from_institution") {
        const approved=await tx.selectFrom("departure_plans").select(["trip_id","state"]).where("student_id","=",studentId).where("service_date","=",trip.service_date).where("is_current","=",true).executeTakeFirst();
        if(!approved||approved.trip_id!==tripId||!["planned","ready","exception"].includes(approved.state)) throw new ConflictException("The learner's current departure plan does not permit boarding this trip. Ask school operations to review it.");
      }
      const now=executionNow(); const row=await tx.updateTable("transport_trip_roster").set({state:input.state,revision:rider.revision+1,boarded_at:input.state==="boarded"?(rider.boarded_at??now):rider.boarded_at,dropped_at:input.state==="dropped"?now:null,recorded_by:user.id,outcome_note:input.note,updated_at:now}).where("trip_id","=",tripId).where("student_id","=",studentId).returningAll().executeTakeFirstOrThrow();
      const plan=await tx.selectFrom("departure_plans").selectAll().where("trip_id","=",tripId).where("student_id","=",studentId).where("is_current","=",true).executeTakeFirst();
      const planState=input.state==="dropped"?"completed":input.state==="boarded"?"ready":"exception";
      if(plan) await tx.updateTable("departure_plans").set({state:planState,revision:plan.revision+1,updated_at:now}).where("id","=",plan.id).execute();
      if(plan&&input.state==="dropped") await tx.insertInto("departure_handovers").values({school_id:trip.school_id,plan_id:plan.id,student_id:studentId,outcome:"transport_dropped",authority_id:null,authority_snapshot:{trip_id:trip.id,rider_revision:row.revision},evidence_method:"transport_roster",note:input.note,occurred_at:now,recorded_by:user.id}).onConflict(conflict=>conflict.column("plan_id").doNothing()).execute();
      await this.audit(tx,trip.school_id,user.id,`rider.${input.state}`,"transport_trip",trip.id,{student_id:studentId,from:rider.state,to:input.state,note:input.note,rider_revision:row.revision,school_reconciliation:Boolean(managementSchoolId)}); await this.emit(tx,trip.school_id,"transport.updated","transport_trip",trip.id,studentId,{revision:row.revision,action:input.state});
      if(input.state==="exception") await this.enqueueParentAttention(tx,{
        schoolId:trip.school_id,studentId,recipientUserIds:await this.guardianAudience(tx,trip.school_id,studentId),
        eventType:"transport.updated",aggregateType:"transport_trip",aggregateId:trip.id,
        sourceKind:"transport_rider_exception",sourceId:trip.id,sourceRevision:row.revision,
        topicKey:`transport-rider:${trip.id}:${studentId}`,title:"School journey needs attention",
        body:"School staff recorded a concern with this journey. Open the journey for the current status.",
        link:`/areas/departure/plan?scope=dependent&student_id=${studentId}&date=${trip.service_date}&trip_id=${trip.id}&rider_revision=${row.revision}`,
        action:"rider_exception",
      });
      return row;
    });
  }

  async recordHandover(user:AuthUser,schoolId:string,planId:string,body:unknown) {
    await this.membership(user,schoolId,true); const input=z.object({expected_revision:z.number().int().positive(),outcome:z.enum(["handed_over","departed_independently","refused","no_show","escalated"]),authority_id:uuid.nullable().optional(),evidence_method:z.enum(["school_record","in_person_verification","phone_verification","staff_observation"]),note:z.string().trim().min(3).max(500),occurred_at:z.string().datetime()}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const plan=await tx.selectFrom("departure_plans").selectAll().where("school_id","=",schoolId).where("id","=",planId).where("is_current","=",true).forUpdate().executeTakeFirst(); if(!plan) throw new NotFoundException("Current departure plan not found."); if(plan.mode==="school_transport") throw new BadRequestException("Use the trip roster for school-transport handover."); if(plan.state!=="ready") throw new ConflictException("Mark the learner ready after completing the departure checks before recording handover.");
      if(plan.revision!==input.expected_revision) throw new ConflictException("The departure plan changed. Reload before recording handover.");
      if(plan.service_date!==await this.localDate(tx,schoolId)) throw new ConflictException("Record handover on the planned service date.");
      if(Math.abs(executionNow().getTime()-new Date(input.occurred_at).getTime())>300_000) throw new BadRequestException("Record a current handover; historical corrections require school review.");
      if(input.authority_id&&input.authority_id!==plan.authority_id) throw new ConflictException("The receiver differs from the approved plan. Update the arrangement first.");
      if(input.outcome==="departed_independently"&&plan.mode!=="independent_departure") throw new BadRequestException("Independent departure is not approved for this learner.");
      let snapshot:unknown={}; const authorityId=plan.authority_id;
      if(["guardian_pickup","authorized_collector"].includes(plan.mode)) { if(!authorityId) throw new BadRequestException("A current collection authority is required."); const authority=await tx.selectFrom("departure_collection_authorities").selectAll().where("school_id","=",schoolId).where("id","=",authorityId).where("student_id","=",plan.student_id).where("status","=","active").where("valid_from","<=",plan.service_date).where(eb=>eb.or([eb("valid_until","is",null),eb("valid_until",">=",plan.service_date)])).executeTakeFirst(); if(!authority) throw new ForbiddenException("Collection authority is no longer current."); snapshot={authority_id:authority.id,revision:authority.revision,verification_method:authority.verification_method}; }
      if(plan.mode==="independent_departure"&&input.outcome==="handed_over") throw new BadRequestException("Independent departure requires its matching factual outcome.");
      const terminal=["handed_over","departed_independently"].includes(input.outcome);
      if(terminal && await matchesOutingPickup(tx,schoolId,plan.student_id,plan.id)) {
        throw new ConflictException("Record the residential outing departure in In & Out so the return can be tracked.");
      }
      const row=await tx.insertInto("departure_handovers").values({school_id:schoolId,plan_id:plan.id,student_id:plan.student_id,outcome:input.outcome,authority_id:authorityId??null,authority_snapshot:snapshot,evidence_method:input.evidence_method,note:input.note,occurred_at:new Date(input.occurred_at),recorded_by:user.id}).returningAll().executeTakeFirstOrThrow();
      const nextRevision=plan.revision+1;
      await tx.updateTable("departure_plans").set({state:terminal?"completed":"exception",revision:nextRevision,updated_at:executionNow()}).where("id","=",plan.id).execute(); await this.audit(tx,schoolId,user.id,`handover.${input.outcome}`,"departure_plan",plan.id,{student_id:plan.student_id}); await this.emit(tx,schoolId,"departure.updated","departure_plan",plan.id,plan.student_id,{revision:nextRevision,action:input.outcome});
      if(!terminal) await this.enqueueParentAttention(tx,{
        schoolId,studentId:plan.student_id,recipientUserIds:await this.guardianAudience(tx,schoolId,plan.student_id),
        eventType:"departure.updated",aggregateType:"departure_plan",aggregateId:plan.id,
        sourceKind:"departure_handover_exception",sourceId:plan.id,sourceRevision:nextRevision,
        topicKey:`departure-plan:${plan.id}`,title:"Departure handover needs attention",
        body:"School staff recorded a handover concern. Open the departure plan for the current status.",
        link:`/areas/departure/plan?scope=dependent&student_id=${plan.student_id}&date=${plan.service_date}&plan_id=${plan.id}&plan_revision=${nextRevision}`,
        action:input.outcome,
      });
      return row;
    });
  }

  async planAction(user:AuthUser,schoolId:string,planId:string,action:string,body:unknown) {
    await this.membership(user,schoolId,true);
    if(!["ready","cancel"].includes(action)) throw new BadRequestException("Unsupported departure-plan action.");
    const input=z.object({expected_revision:z.number().int().positive(),note:z.string().trim().max(500).default("")}).parse(body);
    return this.db.transaction().execute(async tx=>{
      await this.managedWrite(tx,user,schoolId);
      const current=await tx.selectFrom("departure_plans").selectAll().where("school_id","=",schoolId).where("id","=",planId).where("is_current","=",true).forUpdate().executeTakeFirst();
      if(!current) throw new NotFoundException("Current departure plan not found.");
      if(current.revision!==input.expected_revision) throw new ConflictException("Departure plan changed. Reload before continuing.");
      if(current.mode==="school_transport") throw new BadRequestException("Manage this learner through their journey roster or approve a replacement departure arrangement.");
      if(action==="ready"&&current.service_date!==await this.localDate(tx,schoolId)) throw new ConflictException("Departure checks can be completed only on the service date.");
      if(action==="cancel"&&input.note.length<3) throw new BadRequestException("Give a reason for cancelling this departure plan.");
      if(action==="ready"&&current.state!=="planned") throw new ConflictException("Only a planned departure can be marked ready.");
      if(action==="ready" && current.source==="residential_outing" &&
        (!current.source_reference_id ||
          !(await residentialPickupSources(tx,schoolId,current.source_reference_id,true)).some(outing=>outing.pickup_plan_id===current.id))) {
        throw new ConflictException("The linked residential outing is no longer approved for pickup.");
      }
      if(action==="cancel"&&!["planned","change_pending","ready","exception"].includes(current.state)) throw new ConflictException("This departure plan can no longer be cancelled.");
      if(action==="ready"&&["guardian_pickup","authorized_collector"].includes(current.mode)){
        const authority=await tx.selectFrom("departure_collection_authorities").select("id").where("school_id","=",schoolId).where("id","=",current.authority_id??"").where("student_id","=",current.student_id).where("status","=","active").where("valid_from","<=",current.service_date).where(eb=>eb.or([eb("valid_until","is",null),eb("valid_until",">=",current.service_date)])).executeTakeFirst();
        if(!authority) throw new ForbiddenException("Collection authority is no longer current.");
      }
      const state=action==="ready"?"ready":"cancelled";
      const row=await tx.updateTable("departure_plans").set({state,revision:current.revision+1,updated_at:executionNow()}).where("id","=",current.id).returningAll().executeTakeFirstOrThrow();
      await this.audit(tx,schoolId,user.id,`plan.${action}`,"departure_plan",row.id,{student_id:row.student_id,note:input.note});
      await this.emit(tx,schoolId,"departure.updated","departure_plan",row.id,row.student_id,{revision:row.revision,action});
      return row;
    });
  }

  private planInput(body:unknown) {
    return z.object({student_id:uuid,service_date:date,mode,authority_id:uuid.nullable().optional(),trip_id:uuid.nullable().optional(),stop_id:uuid.nullable().optional(),external_arrangement:z.string().trim().max(300).default(""),reason:z.string().trim().min(3).max(500).default("Updated departure arrangement")})
      .refine(input=>["guardian_pickup","authorized_collector"].includes(input.mode)===Boolean(input.authority_id),"Choose an approved receiver for adult pickup only.")
      .refine(input=>input.mode==="school_transport"?Boolean(input.trip_id&&input.stop_id):!input.trip_id&&!input.stop_id,"School transport requires a dated trip and its stop.")
      .refine(input=>input.mode!=="external_transport"||input.external_arrangement.length>=3,"Describe the external arrangement.").parse(body);
  }

  private async assertChangeable(tx:Transaction<Database>,schoolId:string,studentId:string,serviceDate:string,current:{state:string;trip_id:string|null}|undefined) {
    if(serviceDate<await this.localDate(tx,schoolId)) throw new BadRequestException("A past departure cannot be changed.");
    if(current?.state==="completed"||current?.state==="cancelled") throw new ConflictException("This departure is already completed or cancelled. Contact school operations.");
    if(await tx.selectFrom("departure_change_requests").select("id").where("student_id","=",studentId).where("service_date","=",serviceDate).where("status","=","submitted").executeTakeFirst()) throw new ConflictException("A change request is already awaiting review for this date.");
    if(current?.trip_id) {
      const rider=await tx.selectFrom("transport_trip_roster").select(["boarded_at","state"]).where("trip_id","=",current.trip_id).where("student_id","=",studentId).executeTakeFirst();
      if(rider&&(rider.boarded_at||rider.state==="exception")) throw new ConflictException("The learner's journey needs to be resolved before requesting another departure arrangement.");
    }
  }

  async withdrawRequest(user:AuthUser,requestId:string,body:unknown) {
    uuid.parse(requestId);
    const input=z.object({expected_revision:z.number().int().positive()}).parse(body);
    const reference=await this.db.selectFrom("departure_change_requests").select(["school_id","student_id"]).where("id","=",requestId).where("requester_user_id","=",user.id).executeTakeFirst();
    if(!reference) throw new NotFoundException("Your change request was not found.");
    return this.db.transaction().execute(async tx=>{
      await this.lockSchool(tx,reference.school_id); await this.familyStudent(user,reference.student_id,tx);
      const request=await tx.selectFrom("departure_change_requests").selectAll().where("id","=",requestId).forUpdate().executeTakeFirstOrThrow();
      if(request.status!=="submitted"||request.revision!==input.expected_revision) throw new ConflictException("The request changed. Reload before withdrawing it.");
      const row=await tx.updateTable("departure_change_requests").set({status:"withdrawn",revision:request.revision+1,updated_at:executionNow()}).where("id","=",request.id).returningAll().executeTakeFirstOrThrow();
      if(request.current_plan_id) await tx.updateTable("departure_plans").set({state:"planned",revision:sql<number>`revision+1`,updated_at:executionNow()}).where("id","=",request.current_plan_id).where("is_current","=",true).where("state","=","change_pending").execute();
      await this.audit(tx,reference.school_id,user.id,"request.withdrawn","departure_request",request.id,{student_id:reference.student_id});
      await this.emit(tx,reference.school_id,"departure.updated","departure_request",request.id,reference.student_id,{revision:row.revision,action:"withdrawn"});
      return row;
    });
  }

  private async assertRequestAllowed(schoolId:string,serviceDate:string,requestedMode:DepartureMode,db:Db=this.db) {
    const result=await sql<{enabled:boolean;enabled_modes:DepartureMode[];local_date:string;local_time:string;change_cutoff:string}>`SELECT
      COALESCE(policy.enabled,true) enabled,
      COALESCE(policy.enabled_modes,ARRAY['guardian_pickup','authorized_collector','school_transport','external_transport']::text[]) enabled_modes,
      (now() AT TIME ZONE school.timezone)::date::text local_date,
      (now() AT TIME ZONE school.timezone)::time::text local_time,
      COALESCE(policy.change_cutoff,'13:00'::time)::text change_cutoff
      FROM schools school LEFT JOIN departure_policies policy ON policy.school_id=school.id WHERE school.id=${schoolId}::uuid`.execute(db);
    const policy=result.rows[0];
    if(!policy?.enabled || !policy.enabled_modes.includes(requestedMode)) throw new ForbiddenException("This departure arrangement is not enabled by the institution.");
    if(serviceDate<policy.local_date) throw new BadRequestException("A departure change cannot be requested for a past date.");
    if(serviceDate===policy.local_date && policy.local_time.slice(0,8)>=policy.change_cutoff.slice(0,8)) throw new ConflictException(`Today's departure change cutoff was ${policy.change_cutoff.slice(0,5)}.`);
  }

  private async assertReceiver(db:Db,schoolId:string,input:{student_id:string;service_date:string;mode:DepartureMode;authority_id?:string|null|undefined}) {
    if(!["guardian_pickup","authorized_collector"].includes(input.mode)) return;
    if(!input.authority_id) throw new BadRequestException("Choose an approved receiver.");
    const authority=await db.selectFrom("departure_collection_authorities").select(["id","guardian_relationship_id"]).where("school_id","=",schoolId).where("student_id","=",input.student_id).where("id","=",input.authority_id).where("status","=","active").where("valid_from","<=",input.service_date).where(eb=>eb.or([eb("valid_until","is",null),eb("valid_until",">=",input.service_date)])).executeTakeFirst();
    if(!authority||Boolean(authority.guardian_relationship_id)!==(input.mode==="guardian_pickup")) throw new BadRequestException("Choose a current receiver matching this learner, date and pickup arrangement.");
  }

  private async upsertPlan(tx:Transaction<Database>,user:AuthUser,schoolId:string,input:{student_id:string;service_date:string;mode:DepartureMode;authority_id?:string|null|undefined;trip_id?:string|null|undefined;stop_id?:string|null|undefined;external_arrangement?:string|undefined;source:"default"|"guardian_request"|"office_assisted"|"administrator"|"transport_assignment"|"residential_outing";source_reference_id?:string|null|undefined}) {
    await this.lockSchool(tx,schoolId);
    if(input.service_date<await this.localDate(tx,schoolId)) throw new BadRequestException("Past departure plans cannot be replaced.");
    const current=await tx.selectFrom("departure_plans").selectAll().where("school_id","=",schoolId).where("student_id","=",input.student_id).where("service_date","=",input.service_date).where("is_current","=",true).forUpdate().executeTakeFirst();
    if(current?.state==="completed") throw new ConflictException("This departure is already completed. Its history cannot be replaced.");
    if(current && (await sql`SELECT FROM residential_outings WHERE school_id=${schoolId}::uuid AND pickup_plan_id=${current.id}::uuid
      AND state IN ('approved','away')`.execute(tx)).rows.length) {
      throw new ConflictException("Resolve the linked residential outing before replacing this departure plan.");
    }
    const policy=await tx.selectFrom("departure_policies").select(["enabled","enabled_modes"]).where("school_id","=",schoolId).executeTakeFirst();
    if(policy && (!policy.enabled || !policy.enabled_modes.includes(input.mode))) throw new ForbiddenException("This departure arrangement is disabled by institution policy.");
    await this.assertReceiver(tx,schoolId,input);
    if(input.mode==="school_transport") {
      const trip=await tx.selectFrom("transport_trips").selectAll().where("school_id","=",schoolId).where("id","=",input.trip_id??"").executeTakeFirst();
      const rider=await tx.selectFrom("transport_trip_roster").selectAll().where("trip_id","=",input.trip_id??"").where("student_id","=",input.student_id).executeTakeFirst();
      if(!trip||trip.direction!=="from_institution"||trip.service_date!==input.service_date||!["planned","boarding"].includes(trip.state)||!rider||rider.stop_id!==input.stop_id||rider.state!=="expected") throw new BadRequestException("Choose the learner's expected afternoon trip and stop for this date.");
    }
    if(current?.trip_id && current.trip_id!==input.trip_id) {
      const rider=await tx.selectFrom("transport_trip_roster").selectAll().where("trip_id","=",current.trip_id).where("student_id","=",input.student_id).forUpdate().executeTakeFirst();
      if(rider&&(rider.boarded_at||rider.state==="exception")) throw new ConflictException("Resolve this learner's journey before changing their departure arrangement.");
      if(rider?.state==="expected") {
        await tx.updateTable("transport_trip_roster").set({state:"not_riding",revision:rider.revision+1,outcome_note:"Approved departure arrangement changed by school operations",recorded_by:user.id,updated_at:executionNow()}).where("trip_id","=",current.trip_id).where("student_id","=",input.student_id).execute();
        await this.audit(tx,schoolId,user.id,"rider.plan_changed","transport_trip",current.trip_id,{student_id:input.student_id,plan_id:current.id});
        await this.emit(tx,schoolId,"transport.updated","transport_trip",current.trip_id,input.student_id,{revision:rider.revision+1,action:"plan_changed"});
      }
    }
    if(current) await tx.updateTable("departure_plans").set({is_current:false,updated_at:executionNow()}).where("id","=",current.id).execute();
    return tx.insertInto("departure_plans").values({school_id:schoolId,student_id:input.student_id,service_date:input.service_date,revision:(current?.revision??0)+1,mode:input.mode,state:"planned",authority_id:input.authority_id??null,trip_id:input.trip_id??null,stop_id:input.stop_id??null,external_arrangement:input.external_arrangement??"",source:input.source,source_reference_id:input.source_reference_id??null,supersedes_plan_id:current?.id??null,approved_by:user.id,approved_at:executionNow(),created_by:user.id}).returningAll().executeTakeFirstOrThrow();
  }

  private audit(tx:Transaction<Database>,schoolId:string,actorId:string,action:string,targetType:string,targetId:string,metadata:Record<string,unknown>) { return tx.insertInto("departure_audits").values({school_id:schoolId,actor_id:actorId,action,target_type:targetType,target_id:targetId,metadata}).execute(); }
}
