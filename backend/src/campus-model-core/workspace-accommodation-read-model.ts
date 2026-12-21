import { ConflictException, Injectable } from "@nestjs/common";
import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "../database/types.js";
import { ExecutionDataPlaneScope } from "../database/execution-data-plane.js";
import { includeCampusLocation } from "../common/campus-location-filter.js";
import type { AccommodationCoordinationReceipt } from "../facilities/accommodation/accommodation.model.js";
import { currentPersonRecipientRows } from "./human-agent-account-projections.js";
import { executionNamespaceForSchool } from "./operational-realm.js";
import { WorkspaceProjectionUnavailable } from "./workspace-projection-unavailable.js";

type Db=Kysely<Database>|Transaction<Database>;
export interface WorkspaceAccommodationInput {
  schoolId:string;userId:string;personId:string;manager:boolean;campusId?:string|undefined;timeZone:string;at:Date;
}
export interface WorkspaceAccommodationFact {
  id:string;current_revision:number;fact_revision:number|null;state:string;participant:boolean;agenda_eligible:boolean;manager:boolean;viewer_is_resident:boolean;viewer_is_coordinator:boolean;
  resident_person_id:string;coordinator_person_id:string;recorder_person_id:string;
  resident_label:string|null;room_label:string|null;place_label:string|null;references_valid:boolean;
  room_timezone:string|null;planned_starts_at:Date|string;planned_ends_at:Date|string;planned_start_date:string;
  proposed_ends_at:Date|string|null;actual_move_in_at:Date|string|null;actual_move_out_at:Date|string|null;
  updated_at:Date|string;move_in_recorded_at:Date|string|null;coordination_receipt:AccommodationCoordinationReceipt;
  orphan:boolean;next_user_id:string|null;next_label:string|null;route_ready:boolean;access_settled:boolean;access_stale:boolean;
}

/** Current source qualification and source-revision fence remain native. Work
 * and agenda both consume the exact accepted source facts. The recipient and
 * custody joins re-evaluate current authority and physical balance, and never
 * expose a private resident label to an unassigned recovery manager. */
export function workspaceAccommodationFacts(input:WorkspaceAccommodationInput,namespace:string) {
  const {schoolId,userId,personId,manager,campusId,timeZone,at}=input;
  return sql<WorkspaceAccommodationFact>`WITH candidates AS MATERIALIZED (
    SELECT stay.id,stay.school_id,stay.revision,stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id,
      ${personId}::uuid IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id) AS participant,
      (stay.state='accepted' AND stay.actual_move_out_at IS NULL AND stay.planned_ends_at>${at}::timestamptz
        AND (stay.resident_person_id=${personId}::uuid OR (${manager} AND ${personId}::uuid IN(stay.coordinator_person_id,stay.recorder_person_id)))) AS agenda_eligible
    FROM accommodation_stays stay WHERE stay.school_id=${schoolId}::uuid AND stay.state IN('offered','accepted')
      AND (${personId}::uuid NOT IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id)
        OR ${includeCampusLocation(campusId,sql.ref('stay.school_id'),sql`(SELECT room.space_id FROM accommodation_rooms room WHERE room.school_id=stay.school_id AND room.id=stay.room_id)`)})
      AND (${personId}::uuid IN(stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id)
        OR ${manager} AND (NOT accommodation_person_available(stay.school_id,stay.coordinator_person_id)
          OR NOT accommodation_person_available(stay.school_id,stay.recorder_person_id)))
  ), recipients AS MATERIALIZED (${currentPersonRecipientRows(schoolId,sql`ARRAY(SELECT DISTINCT person_id FROM candidates candidate
    CROSS JOIN LATERAL unnest(ARRAY[candidate.resident_person_id,candidate.coordinator_person_id,candidate.recorder_person_id]) person_id)`,at)})
  SELECT candidate.id,candidate.revision AS current_revision,fact.source_revision AS fact_revision,candidate.participant,candidate.agenda_eligible,${manager}::boolean AS manager,
    ${input.personId}::uuid=fact.resident_person_id AS viewer_is_resident,${input.personId}::uuid=fact.coordinator_person_id AS viewer_is_coordinator,
    fact.state,fact.resident_person_id,fact.coordinator_person_id,fact.recorder_person_id,
    fact.room_timezone,fact.planned_starts_at,fact.planned_ends_at,(fact.planned_starts_at AT TIME ZONE ${timeZone})::date::text AS planned_start_date,
    fact.proposed_ends_at,fact.actual_move_in_at,fact.actual_move_out_at,fact.updated_at,fact.coordination_receipt,
    CASE WHEN candidate.participant THEN concat_ws(' ',resident.first_name,resident.last_name) END AS resident_label,
    CASE WHEN candidate.participant THEN space.name END AS room_label,CASE WHEN candidate.participant THEN place.label END AS place_label,
    (NOT candidate.participant OR (resident.id IS NOT NULL AND space.id IS NOT NULL AND campus.id IS NOT NULL)) AS references_valid,
    (coordinator.user_id IS NULL OR recorder.user_id IS NULL) AS orphan,
    responsibility.next_user_id,responsibility.next_label,
    COALESCE(trace.message_open,false) AND COALESCE(fact.coordination_receipt->>'recipient_user_id'=responsibility.next_user_id::text,false)
      AND COALESCE((fact.coordination_receipt->>'route_unavailable')::boolean=false,false) AS route_ready,
    COALESCE(custody.access_settled,false) AS access_settled,COALESCE(custody.access_stale,false) AS access_stale,
    movement.move_in_recorded_at
  FROM candidates candidate LEFT JOIN campus_model_workspace_accommodation_facts fact ON fact.school_id=candidate.school_id
    AND fact.environment_namespace_id=${namespace} AND fact.stay_id=candidate.id
  LEFT JOIN recipients resident_endpoint ON resident_endpoint.person_id=fact.resident_person_id
  LEFT JOIN recipients coordinator ON coordinator.person_id=fact.coordinator_person_id
  LEFT JOIN recipients recorder ON recorder.person_id=fact.recorder_person_id
  LEFT JOIN school_people resident ON candidate.participant AND resident.school_id=fact.school_id AND resident.id=fact.resident_person_id
  LEFT JOIN accommodation_rooms room ON candidate.participant AND room.school_id=fact.school_id AND room.id=fact.room_id
  LEFT JOIN campus_spaces space ON space.school_id=room.school_id AND space.id=room.space_id
  LEFT JOIN institution_campuses campus ON campus.school_id=space.school_id AND campus.id=space.campus_id
  LEFT JOIN accommodation_places place ON candidate.participant AND place.school_id=fact.school_id AND place.id=fact.place_id
  CROSS JOIN LATERAL (SELECT CASE WHEN fact.state='offered' OR fact.proposed_ends_at IS NOT NULL THEN COALESCE(resident_endpoint.user_id,coordinator.user_id)
    WHEN fact.actual_move_out_at IS NOT NULL THEN coordinator.user_id ELSE recorder.user_id END AS next_user_id,
    CASE WHEN fact.state='offered' OR fact.proposed_ends_at IS NOT NULL THEN COALESCE(resident_endpoint.label,coordinator.label)
      WHEN fact.actual_move_out_at IS NOT NULL THEN coordinator.label ELSE recorder.label END AS next_label) responsibility
  LEFT JOIN LATERAL (
    SELECT count(*)=1 AND bool_and(message.state IN('queued','delivered','acknowledged')
      AND (message.expires_at IS NULL OR message.expires_at>${at}::timestamptz)) AS message_open
    FROM campus_model_events event JOIN campus_model_reactions reaction ON reaction.school_id=event.school_id
      AND reaction.trigger_event_id=event.id AND reaction.environment_namespace_id=event.environment_namespace_id
    JOIN campus_model_operational_messages message ON message.school_id=reaction.school_id AND message.reaction_id=reaction.id
      AND message.environment_namespace_id=event.environment_namespace_id
    WHERE event.school_id=fact.school_id AND event.environment_namespace_id=fact.environment_namespace_id
      AND event.source_domain='accommodation' AND event.source_record_id=fact.stay_id::text
      AND event.event_type=fact.coordination_receipt->>'event_type'
      AND event.source_revision=(fact.coordination_receipt->>'source_revision')::integer
      AND message.id=(fact.coordination_receipt->>'message_id')::uuid
  ) trace ON fact.coordination_receipt->>'message_id' IS NOT NULL
  LEFT JOIN LATERAL (
    SELECT (fact.access_mode<>'tracked_required' OR COALESCE(bool_or(link.return_required),false))
      AND COALESCE(bool_and(NOT link.return_required OR loan_fact.outstanding_count=0),true)
      AND (fact.access_mode<>'tracked_required' OR NOT EXISTS(SELECT 1 FROM resource_loans pending
        WHERE pending.school_id=fact.school_id AND pending.accommodation_stay_id=fact.stay_id
          AND NOT EXISTS(SELECT 1 FROM accommodation_access_loans attached WHERE attached.school_id=pending.school_id
            AND attached.stay_id=fact.stay_id AND attached.loan_id=pending.id))) AS access_settled,
      COALESCE(bool_or(loan.id IS NULL OR loan_fact.source_revision IS DISTINCT FROM loan.revision OR loan_fact.loan_id IS NULL),false) AS access_stale
    FROM accommodation_access_loans link LEFT JOIN resource_loans loan ON loan.school_id=link.school_id AND loan.id=link.loan_id
      AND loan.borrower_person_id=fact.resident_person_id AND (loan.accommodation_stay_id IS NULL OR loan.accommodation_stay_id=fact.stay_id)
    LEFT JOIN campus_model_workspace_resource_loan_facts loan_fact ON loan_fact.school_id=loan.school_id
      AND loan_fact.loan_id=loan.id AND loan_fact.environment_namespace_id=${namespace}
    WHERE link.school_id=fact.school_id AND link.stay_id=fact.stay_id
  ) custody ON candidate.participant AND fact.actual_move_out_at IS NOT NULL
  LEFT JOIN LATERAL (SELECT receipt.recorded_at AS move_in_recorded_at FROM accommodation_receipts receipt
    WHERE receipt.school_id=fact.school_id AND receipt.stay_id=fact.stay_id AND receipt.action='moved_in'
      AND receipt.actor_user_id=${userId}::uuid AND receipt.actual_move_in_at=fact.actual_move_in_at
    ORDER BY receipt.revision DESC LIMIT 1) movement ON candidate.agenda_eligible
  ORDER BY fact.updated_at,candidate.id`;
}

export function assertAccommodationFacts(rows:readonly WorkspaceAccommodationFact[],agenda=false) {
  const relevant=agenda?rows.filter(row=>row.agenda_eligible):rows;
  if(relevant.some(row=>row.fact_revision!==row.current_revision||!row.references_valid||(!agenda&&row.access_stale)))
    throw new WorkspaceProjectionUnavailable("Accommodation is awaiting its current source projection.");
  return relevant;
}

const sourceFields=sql`stay.state,stay.resident_person_id,stay.coordinator_person_id,stay.recorder_person_id,stay.room_id,stay.place_id,
  stay.access_mode,stay.room_timezone,stay.planned_starts_at,stay.planned_ends_at,stay.proposed_ends_at,stay.actual_move_in_at,
  stay.actual_move_out_at,stay.updated_at,stay.coordination_receipt`;
const factFields=sql`fact.state,fact.resident_person_id,fact.coordinator_person_id,fact.recorder_person_id,fact.room_id,fact.place_id,
  fact.access_mode,fact.room_timezone,fact.planned_starts_at,fact.planned_ends_at,fact.proposed_ends_at,fact.actual_move_in_at,
  fact.actual_move_out_at,fact.updated_at,fact.coordination_receipt`;

@Injectable()
export class WorkspaceAccommodationReadModel {
  constructor(private readonly scope:ExecutionDataPlaneScope) {}
  async applyAcceptedStay(tx:Transaction<Database>,input:{schoolId:string;stayId:string;revision:number;eventId:string}) {
    const namespace=executionNamespaceForSchool(input.schoolId,this.scope.current());
    const retained=(await sql<{stay_id:string}>`INSERT INTO campus_model_workspace_accommodation_facts(school_id,realm_id,environment_namespace_id,
      stay_id,source_revision,source_event_id,state,resident_person_id,coordinator_person_id,recorder_person_id,room_id,place_id,access_mode,
      room_timezone,planned_starts_at,planned_ends_at,proposed_ends_at,actual_move_in_at,actual_move_out_at,updated_at,coordination_receipt)
    SELECT stay.school_id,event.realm_id,event.environment_namespace_id,stay.id,stay.revision,event.id,${sourceFields}
    FROM accommodation_stays stay JOIN campus_model_events event ON event.school_id=stay.school_id AND event.id=${input.eventId}::uuid
      AND event.environment_namespace_id=${namespace} AND event.source_domain='accommodation' AND event.source_record_id=stay.id::text
      AND event.source_revision=stay.revision AND event.id::text=stay.coordination_receipt->>'event_id'
    WHERE stay.school_id=${input.schoolId}::uuid AND stay.id=${input.stayId}::uuid AND stay.revision=${input.revision}
    ON CONFLICT(realm_id,environment_namespace_id,stay_id) DO UPDATE SET source_revision=excluded.source_revision,source_event_id=excluded.source_event_id,
      state=excluded.state,resident_person_id=excluded.resident_person_id,coordinator_person_id=excluded.coordinator_person_id,
      recorder_person_id=excluded.recorder_person_id,room_id=excluded.room_id,place_id=excluded.place_id,access_mode=excluded.access_mode,
      room_timezone=excluded.room_timezone,planned_starts_at=excluded.planned_starts_at,planned_ends_at=excluded.planned_ends_at,
      proposed_ends_at=excluded.proposed_ends_at,actual_move_in_at=excluded.actual_move_in_at,actual_move_out_at=excluded.actual_move_out_at,
      updated_at=excluded.updated_at,coordination_receipt=excluded.coordination_receipt
    WHERE campus_model_workspace_accommodation_facts.source_revision<=excluded.source_revision RETURNING stay_id`.execute(tx)).rows[0];
    if(!retained)throw new ConflictException("The accepted Accommodation source could not update its current projection.");
  }
  async readCurrent(tx:Transaction<Database>,input:WorkspaceAccommodationInput) {
    return (await workspaceAccommodationFacts(input,executionNamespaceForSchool(input.schoolId,this.scope.current())).execute(tx)).rows;
  }
  async scan(db:Db,schoolId:string,afterId:string|null,pageSize:number) {
    const namespace=executionNamespaceForSchool(schoolId,this.scope.current());
    return (await sql<{id:string;revision:number;matches:boolean;recoverable:boolean}>`SELECT stay.id,stay.revision,
      COALESCE(fact.stay_id IS NOT NULL AND ROW(fact.source_revision,fact.source_event_id,${factFields})
        IS NOT DISTINCT FROM ROW(stay.revision,event.id,${sourceFields}),false) AS matches,event.id IS NOT NULL AS recoverable
    FROM accommodation_stays stay LEFT JOIN campus_model_workspace_accommodation_facts fact ON fact.school_id=stay.school_id
      AND fact.environment_namespace_id=${namespace} AND fact.stay_id=stay.id
    LEFT JOIN campus_model_events event ON event.school_id=stay.school_id AND event.environment_namespace_id=${namespace}
      AND event.source_domain='accommodation' AND event.source_record_id=stay.id::text AND event.source_revision=stay.revision
      AND event.id::text=stay.coordination_receipt->>'event_id'
    WHERE stay.school_id=${schoolId}::uuid AND (${afterId}::uuid IS NULL OR stay.id>${afterId}::uuid)
    ORDER BY stay.id LIMIT ${pageSize}`.execute(db)).rows;
  }
  async rebuild(tx:Transaction<Database>,schoolId:string,stayId:string) {
    const namespace=executionNamespaceForSchool(schoolId,this.scope.current());
    const source=(await sql<{revision:number;event_id:string}>`SELECT stay.revision,event.id AS event_id FROM accommodation_stays stay
      JOIN campus_model_events event ON event.school_id=stay.school_id AND event.environment_namespace_id=${namespace}
        AND event.source_domain='accommodation' AND event.source_record_id=stay.id::text AND event.source_revision=stay.revision
        AND event.id::text=stay.coordination_receipt->>'event_id'
      WHERE stay.school_id=${schoolId}::uuid AND stay.id=${stayId}::uuid FOR UPDATE OF stay`.execute(tx)).rows[0];
    if(!source)throw new ConflictException("The current accepted Accommodation source is unavailable for recovery.");
    await sql`DELETE FROM campus_model_workspace_accommodation_facts WHERE school_id=${schoolId}::uuid
      AND environment_namespace_id=${namespace} AND stay_id=${stayId}::uuid`.execute(tx);
    await this.applyAcceptedStay(tx,{schoolId,stayId,revision:source.revision,eventId:source.event_id});
    return {source_id:stayId,source_revision:source.revision,source_event_id:source.event_id};
  }
}
