import { Injectable, type BeforeApplicationShutdown, type OnApplicationBootstrap } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { activePersonAccounts } from "../campus-model-core/human-agent-account-projections.js";
import { DatabaseService } from "../database/database.service.js";
import { ExecutionDataPlaneScope } from "../database/execution-data-plane.js";
import type { Database } from "../database/types.js";
import { recordOperationalNotification } from "../school/operational-notification.js";
import { SchoolEventService } from "../school/school-event.service.js";
import { facilitiesHref } from "./facilities.contracts.js";

type Notice = {
  school_id: string;
  repair_id: string;
  routing_revision: number;
  notice_kind: "reminder" | "escalation";
  recipient_user_id: string;
};

function dueNotices(db: DatabaseService | Transaction<Database>, at: Date, schoolId?: string, repairId?: string) {
  return sql<Notice>`
    SELECT repair.school_id, repair.id AS repair_id, routing.revision AS routing_revision,
      stage.kind AS notice_kind, recipient.user_id AS recipient_user_id
    FROM facilities_repairs repair
    JOIN facilities_intake_rules rule ON rule.id=repair.rule_id AND rule.school_id=repair.school_id
    JOIN facilities_repair_receipts routing ON routing.school_id=repair.school_id AND routing.repair_id=repair.id
      AND routing.revision=facilities_urgent_routing_revision(repair.school_id,repair.id)
    CROSS JOIN LATERAL (VALUES
      ('reminder', rule.urgent_acceptance_reminder_minutes, repair.handler_person_id),
      ('escalation', rule.urgent_acceptance_escalation_minutes, repair.coordinator_person_id)
    ) AS stage(kind,minutes,person_id)
    CROSS JOIN LATERAL (
      SELECT account.user_id
      FROM (${activePersonAccounts(sql.ref("repair.school_id"), sql.ref("stage.person_id"), at)}) account
      WHERE NOT campus_membership_is_work_only(repair.school_id,account.user_id)
      ORDER BY account.user_id LIMIT 1
    ) recipient
    WHERE repair.urgent AND repair.state='reported'
      ${schoolId ? sql`AND repair.school_id=${schoolId}::uuid` : sql``}
      ${repairId ? sql`AND repair.id=${repairId}::uuid` : sql``}
      AND NOT EXISTS (SELECT 1 FROM facilities_external_assignments external
        WHERE external.school_id=repair.school_id AND external.id=repair.external_assignment_id AND external.status='granted')
      AND stage.minutes IS NOT NULL AND routing.recorded_at + make_interval(mins => stage.minutes) <= ${at}::timestamptz
      AND (stage.kind='escalation' AND repair.handler_person_id<>repair.coordinator_person_id
        OR stage.kind='reminder' AND facilities_repair_coordination_available(repair.school_id,repair.id))
      AND NOT EXISTS (SELECT 1 FROM facilities_urgent_acceptance_notices notice
        WHERE notice.school_id=repair.school_id AND notice.repair_id=repair.id
          AND notice.routing_revision=routing.revision AND notice.notice_kind=stage.kind)
    ORDER BY routing.recorded_at + make_interval(mins => stage.minutes), repair.school_id, repair.id, stage.kind
    LIMIT ${repairId ? 2 : 60}
  `.execute(db);
}

/** Owns only in-app reminders. Uses the existing worker and Simulation clock. */
@Injectable()
export class FacilitiesUrgentFollowUpService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private unregister?: () => void;

  constructor(private readonly db: DatabaseService, private readonly scope: ExecutionDataPlaneScope, private readonly events: SchoolEventService) {}

  onApplicationBootstrap() {
    this.unregister = this.events.registerDomainWork("urgent_repair_acceptance", () => this.enqueueDue());
  }

  beforeApplicationShutdown() { this.unregister?.(); }

  async enqueueDue() {
    const at = executionNow();
    const selected = this.scope.current();
    const candidates = (await dueNotices(this.db, at, selected?.institution_id)).rows;
    let recorded = 0;
    const visited = new Set<string>();
    for (const candidate of candidates) {
      const key = `${candidate.school_id}:${candidate.repair_id}`;
      if (visited.has(key)) continue;
      visited.add(key);
      recorded += await this.db.transaction().execute(async tx => {
        const repair = await tx.selectFrom("facilities_repairs").select("id")
          .where("school_id", "=", candidate.school_id).where("id", "=", candidate.repair_id)
          .where("urgent", "=", true).where("state", "=", "reported").forUpdate().skipLocked().executeTakeFirst();
        if (!repair) return 0;
        const notices = await dueNotices(tx, at, candidate.school_id, repair.id);
        for (const notice of notices.rows) {
          await tx.insertInto("facilities_urgent_acceptance_notices").values({ ...notice, recorded_at: at }).execute();
          const payload = { repair_id: notice.repair_id, routing_revision: notice.routing_revision, notice_kind: notice.notice_kind,
            refresh: ["attention"] };
          const event = await tx.insertInto("event_outbox").values({
            school_id: notice.school_id, aggregate_id: notice.repair_id, aggregate_type: "facility_urgent_follow_up",
            event_type: "repair_acceptance.follow_up", audience_user_ids: [notice.recipient_user_id], payload,
            idempotency_key: `repair-acceptance:${notice.repair_id}:${notice.routing_revision}:${notice.notice_kind}`,
            created_at: at, notification_user_ids: [], notification_payload: null,
          }).returning("id").executeTakeFirstOrThrow();
          const escalation = notice.notice_kind === "escalation";
          await recordOperationalNotification(tx, event.id, [notice.recipient_user_id], {
            title: escalation ? "Urgent repair needs your follow-up" : "Urgent repair awaiting acceptance",
            body: escalation ? "Open the repair to review the current responsibility." : "Open the repair to review and accept responsibility.",
            link: facilitiesHref(notice.repair_id),
          });
        }
        return notices.rows.length;
      });
    }
    return recorded;
  }
}
