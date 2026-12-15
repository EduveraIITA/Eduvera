import { Injectable, type BeforeApplicationShutdown, type OnApplicationBootstrap } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import { DatabaseService } from '../database/database.service.js';
import { ExecutionDataPlaneScope } from '../database/execution-data-plane.js';
import type { Database } from '../database/types.js';
import { recordOperationalNotification } from '../school/operational-notification.js';
import { SchoolEventService } from '../school/school-event.service.js';
import { resourceLoanHref } from './resource-loans.contracts.js';

type Candidate = {school_id:string;id:string;due_revision:number};

@Injectable()
export class ResourceLoanDueNoticesService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private unregister?: () => void;

  constructor(private readonly db:DatabaseService,private readonly scope:ExecutionDataPlaneScope,private readonly events:SchoolEventService) {}

  onApplicationBootstrap() {
    this.unregister=this.events.registerDomainWork('resource_loan_due_notices',()=>this.enqueueDue());
  }

  beforeApplicationShutdown() { this.unregister?.(); }

  async enqueueDue() {
    const at=executionNow(), school=this.scope.current()?.institution_id;
    const candidates=(await sql<Candidate>`SELECT loan.school_id,loan.id,deadline.revision AS due_revision
      FROM resource_loans loan
      CROSS JOIN LATERAL (SELECT resource_loan_due_basis(loan.school_id,loan.id,${at}) AS revision OFFSET 0) deadline
      WHERE loan.due_at<${at} AND deadline.revision IS NOT NULL ${school?sql`AND loan.school_id=${school}::uuid`:sql``}
        AND EXISTS(SELECT FROM resource_loan_due_recipients(loan.school_id,loan.id,${at}) recipient
          WHERE NOT EXISTS(SELECT FROM resource_loan_due_notices notice WHERE notice.school_id=loan.school_id
            AND notice.loan_id=loan.id AND notice.due_revision=deadline.revision AND notice.recipient_user_id=recipient.user_id))
      ORDER BY loan.due_at,loan.school_id,loan.id LIMIT 60`.execute(this.db)).rows;
    let recorded=0;
    for(const candidate of candidates) recorded+=await this.db.transaction().execute(tx=>this.recordCurrent(tx,candidate,at));
    return recorded;
  }

  private async recordCurrent(tx:Transaction<Database>,candidate:Candidate,at:Date) {
    // Returns, corrections and revised due dates all serialize on this loan.
    const loan=await tx.selectFrom('resource_loans').select('id').where('school_id','=',candidate.school_id)
      .where('id','=',candidate.id).forUpdate().skipLocked().executeTakeFirst();
    if(!loan) return 0;
    const {rows:recipients}=await sql<{user_id:string}>`SELECT recipient.user_id
      FROM resource_loan_due_recipients(${candidate.school_id}::uuid,${loan.id}::uuid,${at}) recipient
      WHERE resource_loan_due_basis(${candidate.school_id}::uuid,${loan.id}::uuid,${at})=${candidate.due_revision}
      AND NOT EXISTS(SELECT FROM resource_loan_due_notices notice WHERE notice.school_id=${candidate.school_id}::uuid
        AND notice.loan_id=${loan.id}::uuid AND notice.due_revision=${candidate.due_revision} AND notice.recipient_user_id=recipient.user_id)
    `.execute(tx);
    for(const recipient of recipients) {
      const id=randomUUID();
      await sql`INSERT INTO resource_loan_due_notices(id,school_id,loan_id,due_revision,recipient_user_id,recorded_at)
        VALUES(${id}::uuid,${candidate.school_id}::uuid,${loan.id}::uuid,${candidate.due_revision},${recipient.user_id}::uuid,${at})`.execute(tx);
      const event=await tx.insertInto('event_outbox').values({school_id:candidate.school_id,aggregate_id:loan.id,
        aggregate_type:'resource_loan_due',event_type:'resource_loan_due.overdue',audience_user_ids:[recipient.user_id],
        payload:{notice_id:id,loan_id:loan.id,due_revision:candidate.due_revision,refresh:['attention']},
        idempotency_key:`resource-loan-due:${loan.id}:${candidate.due_revision}:${recipient.user_id}`,
        created_at:at,notification_user_ids:[],notification_payload:null,
      }).returning('id').executeTakeFirstOrThrow();
      await recordOperationalNotification(tx,event.id,[recipient.user_id],{
        title:'Equipment return overdue',body:'An equipment loan has an outstanding return. Open Resources to see the current loan.',
        link:resourceLoanHref(loan.id),
      });
    }
    return recipients.length;
  }
}
