import { Injectable, type BeforeApplicationShutdown, type OnApplicationBootstrap } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import { DatabaseService } from '../database/database.service.js';
import { ExecutionDataPlaneScope } from '../database/execution-data-plane.js';
import type { Database } from '../database/types.js';
import { recordOperationalNotification } from '../school/operational-notification.js';
import { SchoolEventService } from '../school/school-event.service.js';

type DueReturn = { school_id: string; id: string; student_id: string; revision: number };
type Recipient = { user_id: string; recipient_kind: 'coordinator' | 'guardian' };

function pendingRecipients(outing: string, school: string, revision: number, at: Date) {
  return sql<Recipient>`SELECT recipient.user_id,recipient.recipient_kind
    FROM residential_outing_return_recipients(${school}::uuid,${outing}::uuid,${at}::timestamptz) recipient
    WHERE NOT EXISTS (SELECT FROM residential_outing_return_notices notice
      WHERE notice.school_id=${school}::uuid AND notice.outing_id=${outing}::uuid AND notice.outing_revision=${revision}
        AND notice.recipient_user_id=recipient.user_id AND notice.recipient_kind=recipient.recipient_kind)`;
}

@Injectable()
export class ResidentialOutingReturnNoticesService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private unregister?: () => void;

  constructor(
    private readonly db: DatabaseService,
    private readonly scope: ExecutionDataPlaneScope,
    private readonly events: SchoolEventService,
  ) {}

  onApplicationBootstrap() {
    this.unregister = this.events.registerDomainWork('residential_outing_return', () => this.enqueueDue());
  }

  beforeApplicationShutdown() { this.unregister?.(); }

  async enqueueDue() {
    const at = executionNow(), school = this.scope.current()?.institution_id;
    const due = await sql<DueReturn>`SELECT outing.school_id,outing.id,outing.student_id,outing.revision
      FROM residential_outings outing WHERE outing.state='away' AND outing.return_by<${at}
        ${school ? sql`AND outing.school_id=${school}::uuid` : sql``}
        AND EXISTS (
          SELECT FROM residential_outing_return_recipients(outing.school_id,outing.id,${at}::timestamptz) recipient
          WHERE NOT EXISTS (SELECT FROM residential_outing_return_notices notice
            WHERE notice.school_id=outing.school_id AND notice.outing_id=outing.id AND notice.outing_revision=outing.revision
              AND notice.recipient_user_id=recipient.user_id AND notice.recipient_kind=recipient.recipient_kind)
        )
      ORDER BY outing.return_by,outing.school_id,outing.id LIMIT 60`.execute(this.db);

    let recorded = 0;
    for (const candidate of due.rows) {
      recorded += await this.db.transaction().execute(tx => this.recordCurrent(tx, candidate, at));
    }
    return recorded;
  }

  private async recordCurrent(tx: Transaction<Database>, candidate: DueReturn, at: Date) {
    // Gate return takes the same row lock. A notice and a return cannot both
    // decide from the pre-return state, even if scanner selection was earlier.
    const current = (await sql<DueReturn>`SELECT school_id,id,student_id,revision FROM residential_outings
      WHERE school_id=${candidate.school_id}::uuid AND id=${candidate.id}::uuid AND revision=${candidate.revision}
        AND state='away' AND return_by<${at} FOR UPDATE SKIP LOCKED`.execute(tx)).rows[0];
    if (!current) return 0;
    const { rows } = await pendingRecipients(current.id, current.school_id, current.revision, at).execute(tx);
    for (const recipient of rows) {
      await sql`INSERT INTO residential_outing_return_notices
        (school_id,outing_id,outing_revision,recipient_user_id,recipient_kind,recorded_at)
        VALUES(${current.school_id}::uuid,${current.id}::uuid,${current.revision},${recipient.user_id}::uuid,${recipient.recipient_kind},${at})`.execute(tx);
      const payload = {
        outing_id: current.id, outing_revision: current.revision, recipient_kind: recipient.recipient_kind, refresh: ['attention'],
      };
      const event = await tx.insertInto('event_outbox').values({
        school_id: current.school_id, aggregate_id: current.id, aggregate_type: 'residential_outing_return',
        event_type: 'residential_outing.return_overdue', audience_user_ids: [recipient.user_id], payload,
        idempotency_key: `residential-outing-return:${current.id}:${current.revision}:${recipient.recipient_kind}:${recipient.user_id}`,
        created_at: at, notification_user_ids: [], notification_payload: null,
      }).returning('id').executeTakeFirstOrThrow();
      const guardian = recipient.recipient_kind === 'guardian';
      await recordOperationalNotification(tx, event.id, [recipient.user_id], {
        title: 'Residential outing return overdue',
        body: guardian ? 'The campus has not recorded the return. Review the outing or contact the residential team.' :
          'Review the outing and confirm the current return status.',
        link: guardian
          ? `/areas/departure/plan?scope=dependent&student_id=${current.student_id}&outing=${current.id}`
          : `/areas/accommodation?view=stays&outing=${current.id}`,
      });
    }
    return rows.length;
  }
}
