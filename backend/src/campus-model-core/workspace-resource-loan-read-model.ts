import { ConflictException, Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../database/types.js';
import { ExecutionDataPlaneScope } from '../database/execution-data-plane.js';
import { WorkspaceProjectionUnavailable } from './workspace-projection-unavailable.js';
import { executionNamespaceForSchool } from './operational-realm.js';

export interface WorkspaceLoanFact {
  id: string; revision: number; item_name: string; asset_tag: string;
  due_at: Date; due_timezone: string | null; created_at: Date;
  borrower_person_id: string; custodian_person_id: string; borrower_name: string;
  outstanding_count: number;
}

export interface WorkspaceLoanFactRead extends WorkspaceLoanFact { current_revision: number; fact_revision: number|null }
export interface WorkspaceLoanReadInput { schoolId:string;personId:string;manager:boolean;campusId?:string|undefined }

/** Current owner-qualified obligations using the accepted physical balance. */
export function workspaceResourceReturnFacts(input: WorkspaceLoanReadInput, namespace: string) {
  return sql<WorkspaceLoanFactRead>`
      SELECT loan.id,fact.source_revision AS revision,fact.title AS item_name,fact.asset_tag,fact.due_at,fact.due_timezone,fact.created_at,
        fact.borrower_person_id,fact.custodian_person_id,trim(concat_ws(' ',borrower.first_name,borrower.last_name)) AS borrower_name,
        fact.outstanding_count,loan.revision AS current_revision,fact.source_revision AS fact_revision
      FROM resource_loans loan
      LEFT JOIN campus_model_workspace_resource_loan_facts fact ON fact.school_id=loan.school_id
        AND fact.environment_namespace_id=${namespace} AND fact.loan_id=loan.id
      JOIN school_people borrower ON borrower.school_id=loan.school_id AND borrower.id=loan.borrower_person_id
      WHERE loan.school_id=${input.schoolId}::uuid
        AND (loan.borrower_person_id=${input.personId}::uuid OR (${input.manager} AND loan.custodian_person_id=${input.personId}::uuid))
        ${input.campusId ? sql`AND NOT EXISTS(SELECT 1 FROM campus_resource_holdings item WHERE item.school_id=loan.school_id
          AND item.id=loan.holding_id AND item.campus_id<>${input.campusId}::uuid)` : sql``}
        AND (fact.source_revision IS DISTINCT FROM loan.revision OR fact.outstanding_count>0)
      ORDER BY fact.due_at,loan.id`;
}

@Injectable()
export class WorkspaceResourceLoanReadModel {
  constructor(private readonly executionScope: ExecutionDataPlaneScope) {}

  /** Recompute only the changed loan after the owning physical receipt and its
   * accepted event have been retained, before the public refresh is emitted. */
  async applyAcceptedLoan(transaction: Transaction<Database>, input: { schoolId: string; loanId: string; revision: number; outboxId: string }) {
    const namespace = executionNamespaceForSchool(input.schoolId, this.executionScope.current());
    const row = (await sql<{ loan_id: string }>`
      INSERT INTO campus_model_workspace_resource_loan_facts(school_id,realm_id,environment_namespace_id,loan_id,source_revision,source_event_id,
        title,asset_tag,borrower_person_id,custodian_person_id,due_at,due_timezone,created_at,outstanding_count)
      SELECT loan.school_id,event.realm_id,event.environment_namespace_id,loan.id,loan.revision,event.id,
        loan.item_name,loan.asset_tag,loan.borrower_person_id,loan.custodian_person_id,loan.due_at,loan.due_timezone,loan.created_at,state.outstanding_count
      FROM resource_loans loan
      JOIN campus_model_events event ON event.school_id=loan.school_id AND event.source_outbox_event_id=${input.outboxId}::uuid
        AND event.environment_namespace_id=${namespace} AND event.source_domain='resource_loans'
        AND event.source_record_id=loan.id::text AND event.source_revision=loan.revision
      JOIN resource_loan_status state ON state.school_id=loan.school_id AND state.id=loan.id
      WHERE loan.school_id=${input.schoolId}::uuid AND loan.id=${input.loanId}::uuid AND loan.revision=${input.revision}
      ON CONFLICT(realm_id,environment_namespace_id,loan_id) DO UPDATE SET
        source_revision=EXCLUDED.source_revision,source_event_id=EXCLUDED.source_event_id,title=EXCLUDED.title,asset_tag=EXCLUDED.asset_tag,
        borrower_person_id=EXCLUDED.borrower_person_id,custodian_person_id=EXCLUDED.custodian_person_id,
        due_at=EXCLUDED.due_at,due_timezone=EXCLUDED.due_timezone,outstanding_count=EXCLUDED.outstanding_count
      WHERE campus_model_workspace_resource_loan_facts.source_revision<EXCLUDED.source_revision
        OR (campus_model_workspace_resource_loan_facts.source_revision=EXCLUDED.source_revision
          AND campus_model_workspace_resource_loan_facts.source_event_id IS NOT DISTINCT FROM EXCLUDED.source_event_id)
      RETURNING loan_id`.execute(transaction)).rows[0];
    if (!row) throw new ConflictException('The accepted loan event could not be applied to its exact return projection.');
  }

  /** Restore receipt-derived custody using only the current accepted loan
   * source. Holder, borrower and physical receipt state remain untouched. */
  async rebuildAcceptedLoan(transaction: Transaction<Database>, schoolId: string, loanId: string) {
    const namespace = executionNamespaceForSchool(schoolId, this.executionScope.current());
    const source = (await sql<{ revision: number; event_id: string; outbox_id: string }>`
      SELECT loan.revision,event.id AS event_id,event.source_outbox_event_id AS outbox_id
      FROM resource_loans loan
      JOIN campus_model_events event ON event.school_id=loan.school_id
        AND event.environment_namespace_id=${namespace} AND event.source_domain='resource_loans'
        AND event.source_record_id=loan.id::text AND event.source_revision=loan.revision
      JOIN event_outbox outbox ON outbox.school_id=loan.school_id AND outbox.id=event.source_outbox_event_id
        AND outbox.aggregate_id=loan.id AND outbox.aggregate_type='resource_loan_event'
      WHERE loan.school_id=${schoolId}::uuid AND loan.id=${loanId}::uuid
      FOR UPDATE OF loan`.execute(transaction)).rows;
    if (source.length !== 1) throw new ConflictException('The current accepted custody source is unavailable or ambiguous for recovery.');
    const current = source[0]!;
    await sql`DELETE FROM campus_model_workspace_resource_loan_facts
      WHERE school_id=${schoolId}::uuid AND environment_namespace_id=${namespace} AND loan_id=${loanId}::uuid`.execute(transaction);
    await this.applyAcceptedLoan(transaction, { schoolId, loanId, revision: current.revision, outboxId: current.outbox_id });
    return { loan_id: loanId, source_revision: current.revision, source_event_id: current.event_id };
  }

  async readCurrentReturns(transaction: Transaction<Database>, input: WorkspaceLoanReadInput, preloaded?: readonly WorkspaceLoanFactRead[]) {
    const namespace = executionNamespaceForSchool(input.schoolId, this.executionScope.current());
    const rows = preloaded ?? (await workspaceResourceReturnFacts(input,namespace).execute(transaction)).rows;
    if (rows.some(row => row.fact_revision !== row.current_revision))
      throw new WorkspaceProjectionUnavailable('Resource returns are awaiting their current source projection.');
    return rows.map(row=>({...row,due_at:new Date(row.due_at),created_at:new Date(row.created_at)}));
  }
}
