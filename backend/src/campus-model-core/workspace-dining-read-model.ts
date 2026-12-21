import { ConflictException, Injectable } from '@nestjs/common';
import { sql, type Transaction, type Kysely } from 'kysely';
import type { Database } from '../database/types.js';
import { ExecutionDataPlaneScope } from '../database/execution-data-plane.js';
import { includeCampusLocation } from '../common/campus-location-filter.js';
import type { DiningCoordinationReceipt } from '../dining/dining.types.js';
import { WorkspaceProjectionUnavailable } from './workspace-projection-unavailable.js';
import { executionNamespaceForSchool } from './operational-realm.js';

export type WorkspaceDiningKind = 'session' | 'issue';
export interface WorkspaceDiningFact {
  id: string;
  source_kind: WorkspaceDiningKind;
  session_id: string;
  revision: number;
  state: string;
  coordinator_person_id: string;
  primary_person_id: string;
  coordination_receipt: DiningCoordinationReceipt;
  created_at: Date;
  message_open: boolean;
}

const diningSources = (schoolId: string, kind: WorkspaceDiningKind, sourceId?: string) => kind === 'session'
  ? sql`SELECT s.school_id,'session'::text AS source_kind,s.id AS source_id,s.id AS session_id,NULL::uuid AS issue_id,
      s.revision,s.state,s.operations_mode,s.coordinator_person_id,s.operator_person_id AS primary_person_id,
      NULL::uuid AS reporter_person_id,s.coordination_receipt,s.created_at
    FROM dining_sessions s WHERE s.school_id=${schoolId}::uuid ${sourceId ? sql`AND s.id=${sourceId}::uuid` : sql``}`
  : sql`SELECT i.school_id,'issue'::text AS source_kind,i.id AS source_id,i.session_id,i.id AS issue_id,
      i.revision,i.state,NULL::text AS operations_mode,i.coordinator_person_id,i.handler_person_id AS primary_person_id,
      i.reporter_person_id,i.coordination_receipt,i.created_at
    FROM dining_issues i WHERE i.school_id=${schoolId}::uuid ${sourceId ? sql`AND i.id=${sourceId}::uuid` : sql``}`;

@Injectable()
export class WorkspaceDiningReadModel {
  constructor(private readonly executionScope: ExecutionDataPlaneScope) {}

  async applyAcceptedDining(transaction: Transaction<Database>, input: { schoolId: string; kind: WorkspaceDiningKind; sourceId: string; revision: number; eventId: string }) {
    const namespace=executionNamespaceForSchool(input.schoolId,this.executionScope.current());
    const row=(await sql<{source_id:string}>`WITH source AS (${diningSources(input.schoolId,input.kind,input.sourceId)})
      INSERT INTO campus_model_workspace_dining_facts(school_id,realm_id,environment_namespace_id,source_kind,source_id,session_id,issue_id,
        source_revision,source_event_id,state,operations_mode,coordinator_person_id,primary_person_id,reporter_person_id,coordination_receipt,created_at)
      SELECT source.school_id,event.realm_id,event.environment_namespace_id,source.source_kind,source.source_id,source.session_id,source.issue_id,
        source.revision,event.id,source.state,source.operations_mode,source.coordinator_person_id,source.primary_person_id,source.reporter_person_id,source.coordination_receipt,source.created_at
      FROM source JOIN campus_model_events event ON event.school_id=source.school_id AND event.id=${input.eventId}::uuid
        AND event.environment_namespace_id=${namespace} AND event.source_domain='dining' AND event.source_record_id=source.source_id::text
        AND event.source_revision=source.revision AND event.id::text=source.coordination_receipt->>'event_id'
      WHERE source.revision=${input.revision}
      ON CONFLICT(realm_id,environment_namespace_id,source_kind,source_id) DO UPDATE SET
        source_revision=EXCLUDED.source_revision,source_event_id=EXCLUDED.source_event_id,state=EXCLUDED.state,
        operations_mode=EXCLUDED.operations_mode,coordinator_person_id=EXCLUDED.coordinator_person_id,primary_person_id=EXCLUDED.primary_person_id,
        reporter_person_id=EXCLUDED.reporter_person_id,coordination_receipt=EXCLUDED.coordination_receipt
      WHERE campus_model_workspace_dining_facts.source_revision<EXCLUDED.source_revision OR
        (campus_model_workspace_dining_facts.source_revision=EXCLUDED.source_revision
          AND campus_model_workspace_dining_facts.source_event_id IS NOT DISTINCT FROM EXCLUDED.source_event_id)
      RETURNING source_id`.execute(transaction)).rows[0];
    if(!row) throw new ConflictException('The accepted Dining event could not be applied to its exact Work projection.');
  }

  async readCurrentWork(transaction: Transaction<Database>, input:{schoolId:string;personId:string;manager:boolean;campusId?:string|undefined;at:Date}) {
    const {schoolId,personId,manager,campusId,at}=input;
    const namespace=executionNamespaceForSchool(schoolId,this.executionScope.current());
    // Current owner rows qualify visibility, availability and location. Read only
    // the compact accepted fact for those candidates. The exact trace remains
    // a live check, because a response or revocation can close it independently.
    const rows=(await sql<WorkspaceDiningFact & {current_revision:number;fact_revision:number|null}>`
      WITH candidates AS MATERIALIZED (
        SELECT s.id,s.school_id,'session'::text AS source_kind,s.revision FROM dining_sessions s
        WHERE s.school_id=${schoolId}::uuid AND s.state NOT IN('ended','cancelled')
          AND (s.state='draft' OR s.operations_mode='native')
          AND (${personId}::uuid IN(s.coordinator_person_id,s.operator_person_id) OR ${manager} AND NOT dining_person_available(s.school_id,s.coordinator_person_id))
          AND ${includeCampusLocation(campusId,sql.ref('s.school_id'),sql.ref('s.space_id'))}
        UNION ALL
        SELECT i.id,i.school_id,'issue',i.revision FROM dining_issues i
        WHERE i.school_id=${schoolId}::uuid AND i.state<>'resolved'
          AND (${personId}::uuid IN(i.reporter_person_id,i.handler_person_id,i.coordinator_person_id) OR ${manager} AND NOT dining_person_available(i.school_id,i.coordinator_person_id))
          AND ${includeCampusLocation(campusId,sql.ref('i.school_id'),sql`(SELECT s.space_id FROM dining_sessions s WHERE s.school_id=i.school_id AND s.id=i.session_id)`)}
      )
      SELECT candidate.id,candidate.source_kind,fact.session_id,fact.source_revision AS revision,fact.state,
        fact.coordinator_person_id,fact.primary_person_id,fact.coordination_receipt,fact.created_at,
        COALESCE(trace.message_open,false) AS message_open,candidate.revision AS current_revision,fact.source_revision AS fact_revision
      FROM candidates candidate
      LEFT JOIN campus_model_workspace_dining_facts fact ON fact.school_id=candidate.school_id
        AND fact.environment_namespace_id=${namespace} AND fact.source_kind=candidate.source_kind AND fact.source_id=candidate.id
      LEFT JOIN LATERAL (
        SELECT count(*)=1 AND bool_and(message.state IN('queued','delivered','acknowledged')
          AND (message.expires_at IS NULL OR message.expires_at>${at}::timestamptz)) AS message_open
        FROM campus_model_events event
        JOIN campus_model_reactions reaction ON reaction.school_id=event.school_id AND reaction.trigger_event_id=event.id AND reaction.environment_namespace_id=event.environment_namespace_id
        JOIN campus_model_operational_messages message ON message.school_id=reaction.school_id AND message.reaction_id=reaction.id AND message.environment_namespace_id=event.environment_namespace_id
        WHERE event.school_id=fact.school_id AND event.environment_namespace_id=fact.environment_namespace_id
          AND event.source_domain='dining' AND event.source_record_id=fact.source_id::text
          AND event.event_type=fact.coordination_receipt->>'event_type'
          AND event.source_revision=(fact.coordination_receipt->>'source_revision')::integer
          AND message.id=(fact.coordination_receipt->>'message_id')::uuid
      ) trace ON fact.coordination_receipt->>'message_id' IS NOT NULL
      ORDER BY candidate.source_kind DESC,fact.created_at,candidate.id`.execute(transaction)).rows;
    if(rows.some(row=>row.fact_revision!==row.current_revision))
      throw new WorkspaceProjectionUnavailable('Dining work is awaiting its current source projection.');
    return rows;
  }

  async scan(transaction: Kysely<Database> | Transaction<Database>, schoolId:string, kind:WorkspaceDiningKind, afterId:string|null, pageSize:number) {
    const namespace=executionNamespaceForSchool(schoolId,this.executionScope.current());
    return (await sql<{id:string;revision:number;matches:boolean;recoverable:boolean}>`
      WITH source AS (${diningSources(schoolId,kind)})
      SELECT source.source_id AS id,source.revision,
        COALESCE(fact.source_id IS NOT NULL AND ROW(fact.session_id,fact.issue_id,fact.source_revision,fact.source_event_id,fact.state,
          fact.operations_mode,fact.coordinator_person_id,fact.primary_person_id,fact.reporter_person_id,fact.coordination_receipt,fact.created_at)
        IS NOT DISTINCT FROM ROW(source.session_id,source.issue_id,source.revision,event.id,source.state,source.operations_mode,
          source.coordinator_person_id,source.primary_person_id,source.reporter_person_id,source.coordination_receipt,source.created_at),false) AS matches,
        event.id IS NOT NULL AS recoverable
      FROM source
      LEFT JOIN campus_model_workspace_dining_facts fact ON fact.school_id=source.school_id AND fact.environment_namespace_id=${namespace}
        AND fact.source_kind=source.source_kind AND fact.source_id=source.source_id
      LEFT JOIN campus_model_events event ON event.school_id=source.school_id AND event.environment_namespace_id=${namespace}
        AND event.id::text=source.coordination_receipt->>'event_id' AND event.source_domain='dining'
        AND event.source_record_id=source.source_id::text AND event.source_revision=source.revision
      WHERE (${afterId}::uuid IS NULL OR source.source_id>${afterId}::uuid)
      ORDER BY source.source_id LIMIT ${pageSize}`.execute(transaction)).rows;
  }

  async rebuild(transaction: Transaction<Database>, schoolId:string, kind:WorkspaceDiningKind, sourceId:string) {
    const namespace=executionNamespaceForSchool(schoolId,this.executionScope.current());
    const owner=kind==='session'?'dining_sessions':'dining_issues';
    const source=(await sql<{revision:number;event_id:string}>`
      SELECT source.revision,event.id AS event_id FROM ${sql.table(owner)} source
      JOIN campus_model_events event ON event.school_id=source.school_id AND event.environment_namespace_id=${namespace}
        AND event.source_domain='dining' AND event.source_record_id=source.id::text AND event.source_revision=source.revision
        AND event.id::text=source.coordination_receipt->>'event_id'
      WHERE source.school_id=${schoolId}::uuid AND source.id=${sourceId}::uuid FOR UPDATE OF source`.execute(transaction)).rows[0];
    if(!source) throw new ConflictException('The current accepted Dining source is unavailable for recovery.');
    await sql`DELETE FROM campus_model_workspace_dining_facts WHERE school_id=${schoolId}::uuid AND environment_namespace_id=${namespace}
      AND source_kind=${kind} AND source_id=${sourceId}::uuid`.execute(transaction);
    await this.applyAcceptedDining(transaction,{schoolId,kind,sourceId,revision:source.revision,eventId:source.event_id});
    return {source_id:sourceId,source_revision:source.revision,source_event_id:source.event_id};
  }
}
