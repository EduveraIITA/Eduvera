import { WorkspaceAccommodationReadModel } from "./workspace-accommodation-read-model.js";
import { ConflictException, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { z } from 'zod';
import { DatabaseService } from '../database/database.service.js';
import { ExecutionDataPlaneScope } from '../database/execution-data-plane.js';
import { executionNamespaceForSchool } from './operational-realm.js';
import { WorkspaceDiningReadModel } from './workspace-dining-read-model.js';
import { WorkspaceRepairReadModel } from './workspace-repair-read-model.js';
import { WorkspaceResourceLoanReadModel } from './workspace-resource-loan-read-model.js';

export interface WorkspaceFactRecoveryRow {
  id: string;
  revision: number;
  matches: boolean;
  recoverable: boolean;
}

export type WorkspaceFactSource = 'repairs' | 'resource_returns' | 'dining_sessions' | 'dining_issues' | 'accommodation_stays';

/** Bounded verification and recovery over shared source facts. No public
 * endpoint, cached persona or replacement domain record is introduced. */
@Injectable()
export class WorkspaceFactRecovery {
  constructor(private readonly db: DatabaseService, private readonly scope: ExecutionDataPlaneScope,
    private readonly repairs: WorkspaceRepairReadModel, private readonly loans: WorkspaceResourceLoanReadModel,
    private readonly dining: WorkspaceDiningReadModel,private readonly accommodation: WorkspaceAccommodationReadModel) {}

  async scan(schoolId: string, source: WorkspaceFactSource, afterId: string | null = null, pageSize = 100) {
    z.string().uuid().parse(schoolId);
    if (afterId) z.string().uuid().parse(afterId);
    z.number().int().min(1).max(250).parse(pageSize);
    const namespace = executionNamespaceForSchool(schoolId, this.scope.current());
    if(source==='accommodation_stays')return this.accommodation.scan(this.db,schoolId,afterId,pageSize);
    if (source === 'repairs') {
      return (await sql<WorkspaceFactRecoveryRow>`
        SELECT repair.id,repair.revision,
          COALESCE(fact.repair_id IS NOT NULL AND
            ROW(fact.source_revision,fact.source_event_id,fact.title,fact.state,fact.urgent,fact.reporter_person_id,
              fact.recorder_person_id,fact.coordinator_person_id,fact.handler_person_id,fact.verifier_person_id,
              fact.external_assignment_id,fact.coordination_receipt,fact.created_at,fact.updated_at)
            IS NOT DISTINCT FROM
            ROW(repair.revision,event.id,left(split_part(replace(repair.problem,E'\\r\\n',E'\\n'),E'\\n',1),160),repair.state,repair.urgent,
              repair.reporter_person_id,repair.recorder_person_id,repair.coordinator_person_id,repair.handler_person_id,repair.verifier_person_id,
              repair.external_assignment_id,repair.coordination_receipt,repair.created_at,repair.updated_at),false) AS matches,
          event.id IS NOT NULL AS recoverable
        FROM facilities_repairs repair
        LEFT JOIN campus_model_workspace_repair_facts fact ON fact.school_id=repair.school_id
          AND fact.environment_namespace_id=${namespace} AND fact.repair_id=repair.id
        LEFT JOIN campus_model_events event ON event.school_id=repair.school_id AND event.environment_namespace_id=${namespace}
          AND event.id::text=repair.coordination_receipt->>'event_id' AND event.source_domain='facilities'
          AND event.source_record_id=repair.id::text AND event.source_revision=repair.revision
        WHERE repair.school_id=${schoolId}::uuid AND (${afterId}::uuid IS NULL OR repair.id>${afterId}::uuid)
        ORDER BY repair.id LIMIT ${pageSize}`.execute(this.db)).rows;
    }
    if (source === 'dining_sessions' || source === 'dining_issues')
      return this.dining.scan(this.db, schoolId, source === 'dining_sessions' ? 'session' : 'issue', afterId, pageSize);
    if (source !== 'resource_returns') throw new ConflictException('Choose a known Workspace fact source.');
    return (await sql<WorkspaceFactRecoveryRow>`
      SELECT loan.id,loan.revision,
        COALESCE(fact.loan_id IS NOT NULL AND event.candidates<=1 AND
          ROW(fact.source_revision,fact.source_event_id,fact.title,fact.asset_tag,fact.borrower_person_id,
            fact.custodian_person_id,fact.due_at,fact.due_timezone,fact.created_at,fact.outstanding_count)
          IS NOT DISTINCT FROM ROW(loan.revision,event.id,loan.item_name,loan.asset_tag,loan.borrower_person_id,
            loan.custodian_person_id,loan.due_at,loan.due_timezone,loan.created_at,state.outstanding_count),false) AS matches,
        event.candidates=1 AS recoverable
      FROM resource_loans loan
      JOIN resource_loan_status state ON state.school_id=loan.school_id AND state.id=loan.id
      LEFT JOIN campus_model_workspace_resource_loan_facts fact ON fact.school_id=loan.school_id
        AND fact.environment_namespace_id=${namespace} AND fact.loan_id=loan.id
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS candidates,(array_agg(accepted.id ORDER BY accepted.id))[1] AS id
        FROM campus_model_events accepted JOIN event_outbox source ON source.id=accepted.source_outbox_event_id
          AND source.school_id=loan.school_id AND source.aggregate_id=loan.id AND source.aggregate_type='resource_loan_event'
        WHERE accepted.school_id=loan.school_id AND accepted.environment_namespace_id=${namespace}
          AND accepted.source_domain='resource_loans' AND accepted.source_record_id=loan.id::text AND accepted.source_revision=loan.revision
      ) event ON true
      WHERE loan.school_id=${schoolId}::uuid AND (${afterId}::uuid IS NULL OR loan.id>${afterId}::uuid)
      ORDER BY loan.id LIMIT ${pageSize}`.execute(this.db)).rows;
  }

  async rebuild(schoolId: string, source: WorkspaceFactSource, id: string) {
    if(source==='accommodation_stays')return this.db.transaction().execute(tx=>this.accommodation.rebuild(tx,schoolId,id));
    if (source === 'dining_sessions' || source === 'dining_issues')
      return this.db.transaction().execute(tx => this.dining.rebuild(tx, schoolId, source === 'dining_sessions' ? 'session' : 'issue', id));
    if (source !== 'repairs' && source !== 'resource_returns') throw new ConflictException('Choose a known Workspace fact source.');
    return this.db.transaction().execute(async tx => source === 'repairs'
      ? this.repairs.rebuildAcceptedRepair(tx, schoolId, id)
      : this.loans.rebuildAcceptedLoan(tx, schoolId, id));
  }
}
