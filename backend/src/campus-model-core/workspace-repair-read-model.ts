import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { ExecutionDataPlaneScope } from '../database/execution-data-plane.js';
import type { FacilitiesRepairTable, FacilitiesExternalAssignmentTable } from '../facilities/facilities.types.js';
import { WorkspaceProjectionUnavailable } from './workspace-projection-unavailable.js';
import { currentPersonRecipientRows, type CurrentPersonRecipient } from './human-agent-account-projections.js';
import { executionNamespaceForSchool } from './operational-realm.js';

export type WorkspaceRepairFact = Pick<FacilitiesRepairTable,
  'id' | 'school_id' | 'reporter_person_id' | 'recorder_person_id' | 'coordinator_person_id' | 'handler_person_id' | 'verifier_person_id' |
  'urgent' | 'state' | 'created_at' | 'updated_at'> & {
  revision: number; external_assignment_id: string | null; coordination_receipt: unknown; title: string;
  repair_campus_id: string | null;
  trace_message_open: boolean;
};

type FactRead = WorkspaceRepairFact & { current_revision: number; fact_revision: number | null };

export type WorkspaceRepairExternal = Pick<FacilitiesExternalAssignmentTable,'id'|'person_id'|'status'|'starts_at'|'ends_at'>;
export interface WorkspaceRepairWorkFacts {
  namespace: string|null;
  campus_valid: boolean;
  rows: FactRead[];
  externals: WorkspaceRepairExternal[];
  persons: Array<{id:string;first_name:string;last_name:string}>;
  recipients: CurrentPersonRecipient[];
}
// An explicitly reported place anchors the repair even when its equipment moves.
export function repairCampus(alias: 'facilities_repairs' | 'repair') {
 return sql<string | null>`CASE WHEN ${sql.ref(alias + '.space_id')} IS NOT NULL THEN (
  SELECT place.campus_id FROM campus_spaces place
  WHERE place.school_id=${sql.ref(alias + '.school_id')} AND place.id=${sql.ref(alias + '.space_id')}
 ) ELSE (
  SELECT item.campus_id FROM campus_resource_holdings item
  WHERE item.school_id=${sql.ref(alias + '.school_id')} AND item.id=${sql.ref(alias + '.holding_id')}
 ) END`;
}

export interface WorkspaceRecentVerifiedRepair {repair_id:string;receipt_id:string;verified_at:Date|string;first_name:string;last_name:string}
/** Recent verified receipt evidence is scoped to the current repair participant,
 * not the institution manager. The same projection serves direct and grouped
 * reads; closed repairs never require a private problem description. */
export function workspaceRecentVerifiedRepairs(schoolId:string,personId:string,campusId:string|null,at:Date) {
  return sql<WorkspaceRecentVerifiedRepair>`SELECT repair.id AS repair_id,verified.id AS receipt_id,verified.recorded_at AS verified_at,verifier.first_name,verifier.last_name
      FROM facilities_repairs repair
      JOIN LATERAL (
        SELECT receipt.id,receipt.recorded_at,receipt.actor_person_id
        FROM facilities_repair_receipts receipt
        WHERE receipt.school_id=repair.school_id AND receipt.repair_id=repair.id
          AND receipt.action='verified' AND receipt.state='closed'
        ORDER BY receipt.revision DESC LIMIT 1
      ) verified ON true
      JOIN school_people verifier ON verifier.school_id=repair.school_id AND verifier.id=verified.actor_person_id
      LEFT JOIN facilities_external_assignments external ON external.school_id=repair.school_id AND external.id=repair.external_assignment_id
      WHERE repair.school_id=${schoolId}::uuid AND repair.state='closed'
        AND verified.recorded_at<=${at}::timestamptz AND verified.recorded_at>${at}::timestamptz-interval '7 days'
        AND (${personId}::uuid IN(repair.reporter_person_id,repair.recorder_person_id,repair.verifier_person_id,repair.coordinator_person_id)
          OR repair.handler_person_id=${personId}::uuid AND external.person_id IS DISTINCT FROM repair.handler_person_id)
        ${campusId?sql`AND coalesce(${repairCampus('repair')}=${campusId}::uuid,true)`:sql``}
      ORDER BY verified.recorded_at DESC,repair.id LIMIT 5`;
}

export interface WorkspaceRepairReadInput { schoolId:string;personId:string;manager:boolean;campusId:string|null;at:Date }

/** The exact candidate set bounds enrichment of external grants, labels and
 * current recipient endpoints. Read each source once; preserve current owner
 * authority and detect missing or stale accepted facts. */
export function workspaceRepairWorkFacts(input: WorkspaceRepairReadInput, namespace: string) {
  const candidates = sql<FactRead>`SELECT fact.repair_id AS id,fact.school_id,fact.source_revision AS revision,fact.title,fact.state,fact.urgent,
        fact.reporter_person_id,fact.recorder_person_id,fact.coordinator_person_id,fact.handler_person_id,fact.verifier_person_id,
        fact.external_assignment_id,fact.coordination_receipt,fact.created_at,fact.updated_at,
        ${input.campusId ? sql`CASE WHEN repair.space_id IS NOT NULL THEN place.campus_id ELSE item.campus_id END` : sql`NULL`} AS repair_campus_id,
        COALESCE(trace.message_open,false) AS trace_message_open,
        repair.revision AS current_revision,fact.source_revision AS fact_revision
      FROM facilities_repairs repair
      LEFT JOIN campus_model_workspace_repair_facts fact ON fact.school_id=repair.school_id
        AND fact.environment_namespace_id=${namespace} AND fact.repair_id=repair.id
      ${input.campusId ? sql`LEFT JOIN campus_spaces place ON place.school_id=repair.school_id AND place.id=repair.space_id
        LEFT JOIN campus_resource_holdings item ON item.school_id=repair.school_id AND item.id=repair.holding_id` : sql``}
      LEFT JOIN LATERAL (
        SELECT count(*)=1 AND bool_and(message.state IN ('queued','delivered','acknowledged')
          AND (message.expires_at IS NULL OR message.expires_at>${input.at}::timestamptz)) AS message_open
        FROM campus_model_events event
        JOIN campus_model_reactions reaction ON reaction.school_id=event.school_id AND reaction.trigger_event_id=event.id
          AND reaction.environment_namespace_id=event.environment_namespace_id
        JOIN campus_model_operational_messages message ON message.school_id=reaction.school_id AND message.reaction_id=reaction.id
          AND message.environment_namespace_id=event.environment_namespace_id
        WHERE event.school_id=fact.school_id AND event.environment_namespace_id=fact.environment_namespace_id
          AND event.source_domain='facilities' AND event.source_record_id=fact.repair_id::text
          AND event.event_type=fact.coordination_receipt->>'event_type'
          AND event.source_revision=(fact.coordination_receipt->>'source_revision')::integer
          AND message.id=(fact.coordination_receipt->>'message_id')::uuid
      ) trace ON fact.coordination_receipt->>'message_id' IS NOT NULL
      WHERE repair.school_id=${input.schoolId}::uuid AND repair.state<>'closed'
        AND (facilities_person_can_read(repair.school_id,repair.id,${input.personId}::uuid,${input.at}::timestamptz)
          OR (${input.manager} AND NOT facilities_repair_coordination_available(repair.school_id,repair.id)))
      ORDER BY fact.updated_at,repair.id`;
  const people = sql`ARRAY(SELECT DISTINCT person_id FROM (
    SELECT CASE WHEN state='awaiting_verification' THEN verifier_person_id ELSE handler_person_id END AS person_id FROM candidates
    UNION ALL SELECT coordinator_person_id FROM candidates
    UNION ALL SELECT person_id FROM external_grants
  ) people WHERE person_id IS NOT NULL)`;
  return sql<WorkspaceRepairWorkFacts>`WITH candidates AS MATERIALIZED (${candidates}),
    external_grants AS MATERIALIZED (
      SELECT external_grant.id,external_grant.person_id,external_grant.status,external_grant.starts_at,external_grant.ends_at FROM facilities_external_assignments external_grant
      WHERE external_grant.school_id=${input.schoolId}::uuid AND external_grant.id IN(SELECT external_assignment_id FROM candidates)
    )
    SELECT current_setting('thatcampus.namespace_id',true) AS namespace,
      (${input.campusId}::uuid IS NULL OR EXISTS(SELECT 1 FROM institution_campuses campus
         WHERE campus.school_id=${input.schoolId}::uuid AND campus.id=${input.campusId}::uuid AND campus.status='active')) AS campus_valid,
      COALESCE((SELECT jsonb_agg(candidate ORDER BY updated_at,id) FROM candidates candidate),'[]'::jsonb) AS rows,
      COALESCE((SELECT jsonb_agg(external_grant) FROM external_grants external_grant),'[]'::jsonb) AS externals,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',person.id,'first_name',person.first_name,'last_name',person.last_name))
        FROM school_people person WHERE person.school_id=${input.schoolId}::uuid AND person.id=ANY(${people})),'[]'::jsonb) AS persons,
      COALESCE((SELECT jsonb_agg(recipient) FROM (${currentPersonRecipientRows(input.schoolId,people,input.at)}) recipient),'[]'::jsonb) AS recipients`;
}

function hydrateRepairWorkFacts(facts: WorkspaceRepairWorkFacts, namespace: string, simulation: boolean) {
  if (simulation ? facts.namespace!==namespace : Boolean(facts.namespace&&facts.namespace!==namespace))
    throw new ForbiddenException('Current repair recipients require the selected execution data plane.');
  if (!facts.campus_valid) throw new NotFoundException('Choose a current campus in this institution.');
  if (facts.rows.some(row => row.fact_revision !== row.current_revision))
    throw new WorkspaceProjectionUnavailable('Repair work is awaiting its current source projection.');
  return {
    rows: facts.rows.map(row => ({...row,created_at:new Date(row.created_at),updated_at:new Date(row.updated_at)})),
    externals: facts.externals.map(row => ({...row,starts_at:new Date(row.starts_at),ends_at:new Date(row.ends_at)})),
    persons: new Map(facts.persons.map(person => [person.id,person])),
    recipients: new Map(facts.recipients.map(recipient => [recipient.person_id,recipient])),
  };
}

/** Low-cost one-source projection is applied atomically with its accepted event.
 * Owning-domain writes and current visibility checks remain independently canonical. */
@Injectable()
export class WorkspaceRepairReadModel {
  constructor(private readonly executionScope: ExecutionDataPlaneScope) {}

  async applyAcceptedRepair(transaction: Transaction<Database>, input: { schoolId: string; repairId: string; revision: number; eventId: string }): Promise<void> {
    const namespace = executionNamespaceForSchool(input.schoolId, this.executionScope.current());
    const projected = (await sql<{ repair_id: string }>`
      INSERT INTO campus_model_workspace_repair_facts(school_id,realm_id,environment_namespace_id,repair_id,source_revision,source_event_id,
        title,state,urgent,reporter_person_id,recorder_person_id,coordinator_person_id,handler_person_id,verifier_person_id,external_assignment_id,
        coordination_receipt,created_at,updated_at)
      SELECT repair.school_id,event.realm_id,event.environment_namespace_id,repair.id,repair.revision,event.id,
        left(split_part(replace(repair.problem,E'\\r\\n',E'\\n'),E'\\n',1),160),repair.state,repair.urgent,repair.reporter_person_id,repair.recorder_person_id,
        repair.coordinator_person_id,repair.handler_person_id,repair.verifier_person_id,repair.external_assignment_id,
        repair.coordination_receipt,repair.created_at,repair.updated_at
      FROM facilities_repairs repair
      JOIN campus_model_events event ON event.school_id=repair.school_id AND event.id=${input.eventId}::uuid
        AND event.environment_namespace_id=${namespace} AND event.source_domain='facilities'
        AND event.source_record_id=repair.id::text AND event.source_revision=repair.revision
      WHERE repair.school_id=${input.schoolId}::uuid AND repair.id=${input.repairId}::uuid AND repair.revision=${input.revision}
        AND repair.coordination_receipt->>'event_id'=event.id::text
      ON CONFLICT(realm_id,environment_namespace_id,repair_id) DO UPDATE SET
        source_revision=EXCLUDED.source_revision,source_event_id=EXCLUDED.source_event_id,title=EXCLUDED.title,state=EXCLUDED.state,
        urgent=EXCLUDED.urgent,reporter_person_id=EXCLUDED.reporter_person_id,recorder_person_id=EXCLUDED.recorder_person_id,
        coordinator_person_id=EXCLUDED.coordinator_person_id,handler_person_id=EXCLUDED.handler_person_id,verifier_person_id=EXCLUDED.verifier_person_id,
        external_assignment_id=EXCLUDED.external_assignment_id,coordination_receipt=EXCLUDED.coordination_receipt,updated_at=EXCLUDED.updated_at
      WHERE campus_model_workspace_repair_facts.source_revision<EXCLUDED.source_revision
        OR (campus_model_workspace_repair_facts.source_revision=EXCLUDED.source_revision
          AND campus_model_workspace_repair_facts.source_event_id IS NOT DISTINCT FROM EXCLUDED.source_event_id)
      RETURNING repair_id`.execute(transaction)).rows[0];
    if (!projected) throw new ConflictException('The accepted repair event could not be applied to its exact work projection.');
  }

  /** Restore the current exact accepted source under the owning row lock.
   * A recovery transaction may repair a corrupt fact even when its recorded
   * revision is ahead of the canonical owner. It cannot recreate an event or
   * roll the owner back. Legacy snapshots without accepted lineage require
   * the separately verified migration snapshot. */
  async rebuildAcceptedRepair(transaction: Transaction<Database>, schoolId: string, repairId: string) {
    const namespace = executionNamespaceForSchool(schoolId, this.executionScope.current());
    const source = (await sql<{ revision: number; event_id: string }>`
      SELECT repair.revision,event.id AS event_id
      FROM facilities_repairs repair
      JOIN campus_model_events event ON event.school_id=repair.school_id
        AND event.environment_namespace_id=${namespace} AND event.source_domain='facilities'
        AND event.source_record_id=repair.id::text AND event.source_revision=repair.revision
        AND event.id::text=repair.coordination_receipt->>'event_id'
      WHERE repair.school_id=${schoolId}::uuid AND repair.id=${repairId}::uuid
      FOR UPDATE OF repair`.execute(transaction)).rows[0];
    if (!source) throw new ConflictException('The current accepted repair source is unavailable for recovery.');
    await sql`DELETE FROM campus_model_workspace_repair_facts
      WHERE school_id=${schoolId}::uuid AND environment_namespace_id=${namespace} AND repair_id=${repairId}::uuid`.execute(transaction);
    await this.applyAcceptedRepair(transaction, { schoolId, repairId, revision: source.revision, eventId: source.event_id });
    return { repair_id: repairId, source_revision: source.revision, source_event_id: source.event_id };
  }

  async readCurrentRepairs(transaction: Transaction<Database>, input: WorkspaceRepairReadInput, preloaded?: WorkspaceRepairWorkFacts) {
    const environment = this.executionScope.current();
    const namespace = executionNamespaceForSchool(input.schoolId, environment);
    const facts = preloaded ?? (await workspaceRepairWorkFacts(input,namespace).execute(transaction)).rows[0]!;
    return hydrateRepairWorkFacts(facts,namespace,environment?.kind==='simulation');
  }
}
