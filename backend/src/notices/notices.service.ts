import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { currentAccountEndpoints } from "../campus-model-core/human-agent-account-projections.js";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import type { AuthenticatedRequest, AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { SchoolEventService } from "../school/school-event.service.js";
import {
  assistedResponseSchema,
  cancelNoticeSchema,
  createNoticeSchema,
  deliveryAttemptSchema,
  noticePortalSchema,
  noticeReviewOperation,
  noticeWorkspaceScopeSchema,
  publishNoticeSchema,
  respondNoticeSchema,
  updateNoticeSchema,
  type NoticeAudienceInput,
  type NoticePortal,
} from "./notices.schemas.js";

type Db = Kysely<Database> | Transaction<Database>;
type NoticeStatus = "draft" | "published" | "cancelled";
type MembershipRole = "guardian" | "staff" | "admin" | "student" | "person";

interface NoticeRow {
  id: string;
  school_id: string;
  title: string;
  body: string;
  response_mode: "information" | "acknowledgement" | "choice";
  response_options: string[];
  priority: "urgent" | "high" | "normal";
  due_at: Date | null;
  status: NoticeStatus;
  revision: number;
  created_by: string;
  published_by: string | null;
  published_at: Date | null;
  cancelled_by: string | null;
  cancelled_at: Date | null;
  cancellation_reason: string;
  created_at: Date;
  updated_at: Date;
}

interface RecipientRow {
  id: string;
  school_id: string;
  notice_id: string;
  recipient_key: string;
  recipient_role: MembershipRole;
  user_id: string | null;
  guardian_id: string | null;
  student_id: string | null;
  person_id: string | null;
  recipient_name: string;
  contact_phone: string;
  contact_email: string;
  opened_at: Date | null;
  responded_at: Date | null;
  response_value: string | null;
  response_note: string;
  response_channel: "app" | "sms" | "paper" | "phone" | "in_person" | null;
  response_observed_at: Date | null;
  response_recorded_by: string | null;
  last_seen_notice_revision: number;
  revision: number;
  created_at: Date;
  updated_at: Date;
}

interface ActorScope {
  school_id: string;
  role: MembershipRole;
  guardian_id: string | null;
  student_id: string | null;
  person_id?: string | null;
}

interface CommandRow { request_hash: string; result: unknown }
interface NoticeMutationResult { id: string; revision: number; status: NoticeStatus }
interface PublishResult extends NoticeMutationResult { recipient_count: number }
interface ReviewAudience { audience_hash: string; recipient_count: number; app_count: number }
interface ResponseResult { id: string; recipient_id: string; recipient_revision: number; response_value: string | null }
interface DeliveryResult { id: string; recipient_id: string; delivery_attempt_id: string; status: string }

export type NoticeAttentionReason = "unread" | "response_required" | "delivery_failed" | "response_overdue";
export interface NoticeAttentionSummary { total: number; unread: number; action_required: number; exceptions: number }
export interface NoticeAttentionItem {
  id: string;
  source_kind: "notice";
  source_id: string;
  source_revision: number;
  module: "notices";
  state: "new" | "action_required" | "exception";
  attention_reasons: NoticeAttentionReason[];
  priority: "urgent" | "high" | "normal";
  title: string;
  status_label: string;
  subject_label: string | null;
  due_at: string | null;
  created_at: string | null;
  href: string;
}

/** Current addressed response, delivery follow-up, or newly published update.
 * No notice body, contact details or third-party response is needed by the workspace. */
export interface NoticeWorkspaceSource {
  kind: "response" | "follow_up" | "information" | "completed";
  notice_id: string;
  recipient_id: string | null;
  recipient_role: RecipientRow["recipient_role"] | null;
  student_id: string | null;
  student_name: string | null;
  person_id?: string | null;
  title: string;
  response_mode: NoticeRow["response_mode"];
  priority: NoticeRow["priority"];
  notice_revision: number;
  recipient_revision: number | null;
  due_at: Date | string | null;
  published_at: Date | string | null;
  cancelled_at: Date | string | null;
  responded_at: Date | string | null;
  status: NoticeStatus;
  delivery_failures?: number;
  overdue_responses?: number;
}

interface NoticeListRow {
  id: string;
  title: string;
  body: string;
  response_mode: NoticeRow["response_mode"];
  response_options: string[];
  priority: NoticeRow["priority"];
  due_at: Date | string | null;
  status: NoticeStatus;
  revision: number;
  published_at: Date | string | null;
  cancelled_at: Date | string | null;
  cancellation_reason: string;
  created_at: Date | string;
  can_manage?: boolean;
  recipient_id: string | null;
  student_id?: string | null;
  person_id?: string | null;
  student_name?: string | null;
  opened_at: Date | string | null;
  responded_at: Date | string | null;
  response_value: string | null;
  response_channel: RecipientRow["response_channel"];
  recipient_revision: number | null;
  last_seen_notice_revision: number | null;
  delivery_channel?: string | null;
  delivery_status?: string | null;
  recipient_count?: number;
  response_count?: number;
  unopened_count?: number;
  pending_response_count?: number;
  delivery_exception_count?: number;
  attention_reasons?: NoticeAttentionReason[];
}

const legacyListQuerySchema = z.object({
  portal: noticePortalSchema,
  school_id: z.string().uuid().optional(),
  student_id: z.string().uuid().optional(),
  status: z.enum(["draft", "published", "cancelled"]).optional(),
}).strict();

const personalScope = z.object({
  scope: noticeWorkspaceScopeSchema,
  student_id: z.string().uuid().optional(),
  person_id: z.string().uuid().optional(),
});
function validateScope(query: z.infer<typeof personalScope>, context: z.RefinementCtx) {
  const valid = query.scope === "responsibility" ? !query.student_id && !query.person_id
    : query.scope === "dependent" ? Boolean(query.student_id) && !query.person_id
      : Boolean(query.student_id) !== Boolean(query.person_id);
  if (!valid) context.addIssue({ code: "custom", message: "Choose one valid personal or dependent update context." });
}

const workspaceListQuerySchema = personalScope.extend({
  school_id: z.string().uuid().optional(),
  status: z.enum(["draft", "published", "cancelled"]).optional(),
}).strict().superRefine(validateScope);
const listQuerySchema = z.union([legacyListQuerySchema, workspaceListQuerySchema]);
const detailQuerySchema = z.union([
  z.object({ portal: noticePortalSchema, student_id: z.string().uuid().optional() }).strict(),
  personalScope.strict().superRefine(validateScope),
]);

@Injectable()
export class NoticesService {
  constructor(private readonly db: DatabaseService, private readonly events: SchoolEventService) {}

  async references(user: AuthUser, rawQuery: Record<string, string | undefined>) {
    const query = z.union([
      z.object({ portal: z.enum(["teacher", "principal"]), school_id: z.string().uuid().optional() }).strict(),
      z.object({ scope: z.literal("responsibility"), school_id: z.string().uuid().optional() }).strict(),
    ]).parse(rawQuery);
    const scope = "portal" in query
      ? await this.actorScope(this.db, user, query.portal, query.school_id)
      : await this.responsibilityScope(this.db, user, query.school_id);
    return this.authoringReferences(this.db, user, scope);
  }

  private async authoringReferences(db: Db, user: AuthUser, scope: Pick<ActorScope, "school_id" | "role">) {
    const rows = scope.role === "admin" ? (await sql<{ id: string; name: string }>`
      SELECT section.id,academic_class_label(section.cohort_kind,section.grade,section.section) AS name
      FROM class_sections section WHERE section.school_id=${scope.school_id}::uuid
      ORDER BY section.academic_year DESC,section.grade,section.section,section.id
    `.execute(db)).rows : (await sql<{ id: string; name: string }>`
      SELECT section.id,academic_class_label(section.cohort_kind,section.grade,section.section) AS name
      FROM class_sections section WHERE section.school_id=${scope.school_id}::uuid
        AND staff_has_class_permission(section.school_id,${user.id}::uuid,'messages.send',section.id)
      ORDER BY section.academic_year DESC,section.grade,section.section,section.id
    `.execute(db)).rows;
    const offerings = (await sql<{ id: string; name: string }>`
      SELECT offering.id,offering.name FROM learning_offerings offering
      WHERE offering.school_id=${scope.school_id}::uuid AND offering.state='active'
        AND (${scope.role === "admin"} OR notice_staff_can_manage_offering(offering.school_id,${user.id}::uuid,'messages.send',offering.id))
      ORDER BY offering.name,offering.id
    `.execute(db)).rows;
    const audienceKinds: NoticeAudienceInput["kind"][] = scope.role === "admin"
      ? ["class_guardians", "school_guardians", "school_staff", "class_learners", "school_learners"]
      : ["class_guardians", "class_learners"];
    if (offerings.length) {
      if (scope.role === "admin") audienceKinds.push("school_offering_learners");
      audienceKinds.push("offering_learners");
    }
    const availableKinds = offerings.length && !rows.length
      ? audienceKinds.filter(kind => kind === "school_staff" || kind === "school_offering_learners" || kind === "offering_learners")
      : audienceKinds;
    return { school_id: scope.school_id, classes: rows, offerings, audience_kinds: availableKinds };
  }

  async list(user: AuthUser, rawQuery: Record<string, string | undefined>) {
    const query = listQuerySchema.parse(rawQuery);
    const workspaceScope = "scope" in query ? query.scope : null;
    const scope = "portal" in query
      ? await this.actorScope(this.db, user, query.portal, query.school_id, query.student_id)
      : query.scope === "dependent"
        ? await this.actorScope(this.db, user, "parent", query.school_id, query.student_id)
        : query.scope === "self" ? await this.selfScope(this.db, user, query.school_id, query.student_id, query.person_id)
          : await this.responsibilityScope(this.db, user, query.school_id);
    const recipientView = "portal" in query ? query.portal === "parent" : query.scope !== "responsibility";
    const rawRows = recipientView
      ? await this.familyList(user, scope, query.status)
      : await this.staffList(user, scope, query.status);
    const rows = this.withAttention(rawRows);
    return {
      ...(workspaceScope ? { scope: workspaceScope } : { portal: (query as z.infer<typeof legacyListQuerySchema>).portal }),
      school_id: scope.school_id,
      student_id: scope.student_id,
      ...(scope.person_id ? { person_id: scope.person_id } : {}),
      attention: this.attentionSummary(rows),
      results: rows,
    };
  }

  async attentionItems(user: AuthUser, rawQuery: Record<string, string | undefined>): Promise<{
    summary: NoticeAttentionSummary;
    items: NoticeAttentionItem[];
  }> {
    const result = await this.list(user, rawQuery);
    const portal = "portal" in result ? result.portal : null;
    const workspaceScope = "scope" in result ? result.scope : null;
    const items = result.results.flatMap((row): NoticeAttentionItem[] => {
      const reasons = row.attention_reasons ?? [];
      if (!reasons.length) return [];
      const exception = reasons.includes("delivery_failed") || reasons.includes("response_overdue");
      const action = reasons.includes("response_required");
      const statusLabel = reasons.includes("delivery_failed") ? "Delivery follow-up needed"
        : reasons.includes("response_overdue") ? "Response deadline passed"
          : reasons.includes("response_required")
            ? row.response_mode === "acknowledgement" ? "Acknowledgement needed" : "Response needed"
            : row.status === "cancelled" ? "Cancellation not viewed" : "New notice";
      const studentSuffix = (portal === "parent" || workspaceScope === "dependent" || workspaceScope === "self") && result.student_id
        ? `?scope=${workspaceScope === "self" ? "self" : "dependent"}&student_id=${encodeURIComponent(result.student_id)}` : "";
      const personSuffix = workspaceScope === "self" && row.person_id ? `?scope=self&person_id=${encodeURIComponent(row.person_id)}` : "";
      const href = `/areas/messages/updates/${encodeURIComponent(row.id)}${personSuffix || studentSuffix}`;
      return [{
        id: `notice:${row.id}:${row.recipient_id ?? "manager"}`,
        source_kind: "notice",
        source_id: row.id,
        source_revision: row.revision,
        module: "notices",
        state: exception ? "exception" : action ? "action_required" : "new",
        attention_reasons: reasons,
        priority: exception ? "urgent" : row.priority,
        title: row.title,
        status_label: statusLabel,
        subject_label: row.student_name ?? null,
        due_at: this.iso(row.due_at),
        created_at: this.iso(row.published_at ?? row.created_at),
        href,
      }];
    });
    return { summary: result.attention, items };
  }

  /** Independent of communication-management permission: an addressed member
   * can respond to their own receipt. Management follow-up still requires the
   * owning domain's current send authority and an actual responsibility. */
  async workspaceSources(user: AuthUser, schoolId: string, localDate: string, timeZone: string,
    institutionCommunicationResponsibility: boolean): Promise<{ items: NoticeWorkspaceSource[]; direct_updates: boolean; person_update_id?: string }> {
    if (!user.is_active || (user.active_school_id && user.active_school_id !== schoolId)) return { items: [], direct_updates: false };
    const at = executionNow().toISOString();
    const personal=sql<NoticeWorkspaceSource>`
      SELECT CASE WHEN recipient.responded_at IS NOT NULL THEN 'completed'
        WHEN notice.status='published' AND notice.response_mode<>'information' THEN 'response'
        ELSE 'information' END AS kind,
        notice.id AS notice_id,recipient.id AS recipient_id,recipient.recipient_role,
        recipient.student_id,recipient.person_id,NULLIF(concat_ws(' ',student_person.first_name,student_person.last_name),'') AS student_name,
        notice.title,notice.response_mode,notice.priority,notice.revision AS notice_revision,
        recipient.revision AS recipient_revision,notice.due_at,notice.published_at,notice.cancelled_at,recipient.responded_at,notice.status
      FROM school_notice_recipients recipient
      JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
      LEFT JOIN students student ON student.id=recipient.student_id AND student.school_id=recipient.school_id
      LEFT JOIN school_people student_person ON student_person.id=student.person_id AND student_person.school_id=student.school_id
      WHERE recipient.school_id=${schoolId}::uuid
        AND notice.status IN ('published','cancelled')
        AND EXISTS(SELECT 1 FROM users account WHERE account.id=${user.id}::uuid AND account.is_active)
        AND EXISTS(SELECT 1 FROM school_memberships membership
          WHERE membership.school_id=recipient.school_id AND membership.user_id=${user.id}::uuid AND membership.is_active
          AND (CASE WHEN recipient.recipient_role IN ('staff','admin') THEN membership.role IN ('staff','admin')
            WHEN recipient.recipient_role='person' THEN true ELSE membership.role=recipient.recipient_role END))
        AND ((recipient.recipient_role IN ('staff','admin') AND recipient.user_id=${user.id}::uuid)
          OR (recipient.recipient_role='person' AND notice_person_recipient_is_current(recipient.id,${user.id}::uuid))
          OR (recipient.recipient_role='student' AND recipient.user_id=${user.id}::uuid AND student.user_id=${user.id}::uuid)
          OR (recipient.recipient_role='guardian' AND EXISTS(SELECT 1 FROM parents parent
            JOIN guardian_relationships relationship ON relationship.guardian_id=parent.id AND relationship.school_id=recipient.school_id
              AND relationship.student_id=recipient.student_id
            WHERE parent.id=recipient.guardian_id AND parent.user_id=${user.id}::uuid)))
        AND ((notice.status='published' AND notice.response_mode<>'information' AND recipient.responded_at IS NULL
             AND (notice.due_at IS NULL OR notice.due_at>=${at}::timestamptz))
          OR (notice.status='published' AND recipient.responded_at IS NOT NULL
             AND (recipient.responded_at AT TIME ZONE ${timeZone})::date=${localDate}::date)
          OR (recipient.last_seen_notice_revision<notice.revision
            AND ((notice.status='published' AND notice.response_mode='information' AND (notice.published_at AT TIME ZONE ${timeZone})::date=${localDate}::date)
              OR (notice.status='cancelled' AND recipient.responded_at IS NULL AND (notice.cancelled_at AT TIME ZONE ${timeZone})::date=${localDate}::date))))
    `;
    const followUp=sql<NoticeWorkspaceSource>`
      SELECT 'follow_up' AS kind,notice.id AS notice_id,NULL::uuid AS recipient_id,NULL::text AS recipient_role,
        NULL::uuid AS student_id,NULL::uuid AS person_id,NULL::text AS student_name,notice.title,notice.response_mode,notice.priority,
        notice.revision AS notice_revision,NULL::int AS recipient_revision,notice.due_at,notice.published_at,notice.cancelled_at,
        NULL::timestamptz AS responded_at,notice.status,
        count(*) FILTER(WHERE delivery.status='failed')::int AS delivery_failures,
        count(*) FILTER(WHERE notice.response_mode<>'information' AND notice.due_at<${at}::timestamptz AND recipient.responded_at IS NULL)::int AS overdue_responses
      FROM school_notices notice JOIN school_notice_recipients recipient ON recipient.notice_id=notice.id AND recipient.school_id=notice.school_id
      LEFT JOIN LATERAL(SELECT attempt.status FROM school_notice_delivery_attempts attempt
        WHERE attempt.recipient_id=recipient.id ORDER BY attempt.created_at DESC,attempt.id DESC LIMIT 1) delivery ON true
      WHERE notice.school_id=${schoolId}::uuid AND notice.status='published'
        AND (notice.created_by=${user.id}::uuid OR ${institutionCommunicationResponsibility})
        AND notice_actor_is_current_manager(notice.school_id,notice.id,${user.id}::uuid,'messages.send')
      GROUP BY notice.id
      HAVING count(*) FILTER(WHERE delivery.status='failed')>0 OR
        count(*) FILTER(WHERE notice.response_mode<>'information' AND notice.due_at<${at}::timestamptz AND recipient.responded_at IS NULL)>0
    `;
    const direct=sql<{ allowed: boolean }>`SELECT EXISTS(
      SELECT 1 FROM school_notice_recipients recipient JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
      JOIN school_memberships membership ON membership.school_id=recipient.school_id AND membership.user_id=recipient.user_id
        AND membership.is_active AND membership.role IN ('staff','admin')
      JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE recipient.school_id=${schoolId}::uuid AND recipient.user_id=${user.id}::uuid
        AND recipient.recipient_role IN ('staff','admin') AND notice.status IN ('published','cancelled')) AS allowed`;
    const person=sql<{ person_id: string }>`
      SELECT DISTINCT endpoint.person_id FROM (${currentAccountEndpoints(sql`${schoolId}::uuid`, user.id, at)}) endpoint
      WHERE EXISTS (
        SELECT 1 FROM learning_offering_enrollments registration
        JOIN learning_offerings offering ON offering.school_id=registration.school_id AND offering.id=registration.offering_id AND offering.state='active'
        WHERE registration.school_id=endpoint.school_id AND registration.person_id=endpoint.person_id
          AND registration.starts_on<=campus_permission_date(endpoint.school_id,${at}::timestamptz)
          AND (registration.ends_on IS NULL OR registration.ends_on>campus_permission_date(endpoint.school_id,${at}::timestamptz))
      ) OR EXISTS (
        SELECT 1 FROM school_notice_recipients recipient
        JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        WHERE recipient.school_id=endpoint.school_id AND recipient.person_id=endpoint.person_id AND recipient.user_id=endpoint.user_id
          AND recipient.recipient_role='person' AND notice.status IN ('published','cancelled')
      )
      LIMIT 1
    `;
    const projection=(await sql<{personal:NoticeWorkspaceSource[];follow_up:NoticeWorkspaceSource[];direct:boolean;person_id:string|null}>`
      SELECT (SELECT COALESCE(jsonb_agg(item ORDER BY due_at NULLS LAST,published_at,recipient_id),'[]'::jsonb) FROM (${personal}) item) AS personal,
        (SELECT COALESCE(jsonb_agg(item ORDER BY due_at NULLS LAST,notice_id),'[]'::jsonb) FROM (${followUp}) item) AS follow_up,
        (SELECT allowed FROM (${direct}) item) AS direct,(SELECT person_id FROM (${person}) item) AS person_id`.execute(this.db)).rows[0]!;
    return { items: [...projection.personal,...projection.follow_up],
      direct_updates: institutionCommunicationResponsibility || projection.direct || projection.follow_up.length>0,
      ...(projection.person_id ? { person_update_id: projection.person_id } : {}) };
  }

  async detail(user: AuthUser, idValue: string, rawQuery: Record<string, string | undefined>) {
    const id = z.string().uuid().parse(idValue);
    const query = detailQuerySchema.parse(rawQuery);
    const notice = await this.notice(this.db, id);
    const scope = "portal" in query
      ? await this.actorScope(this.db, user, query.portal, notice.school_id, query.student_id)
      : query.scope === "dependent"
        ? await this.actorScope(this.db, user, "parent", notice.school_id, query.student_id)
        : query.scope === "self" ? await this.selfScope(this.db, user, notice.school_id, query.student_id, query.person_id)
          : await this.responsibilityScope(this.db, user, notice.school_id);
    const manager = (scope.role === "staff" || scope.role === "admin") && await this.isCurrentManager(this.db, user, notice, "messages.view");
    if (manager) {
      const [audiences, recipients, audits] = await Promise.all([
        this.audiences(this.db, notice.id),
        this.managerRecipients(this.db, notice.id),
        this.noticeAudits(this.db, notice.id),
      ]);
      return { ...notice, can_manage: true as const, audiences, recipients,
        self_recipient: recipients.find((recipient) => recipient.user_id === user.id && (recipient.recipient_role === "staff" || recipient.recipient_role === "admin")) ?? null,
        audits, metrics: this.metrics(recipients) };
    }
    const recipients = await this.accessibleRecipients(this.db, user, scope, notice.id, false);
    if (!recipients.length) throw new NotFoundException("Notice not found.");
    const recipient = this.selectRecipient(recipients, scope.student_id);
    const deliveries = await this.deliveryHistory(this.db, recipient.id);
    return { ...notice, can_manage: false as const, audiences: [], recipient: { ...recipient, deliveries } };
  }

  /** Current owner source for immutable action review. No recipients or
   * deliveries are created, and the response carries no recipient identities. */
  async review(user: AuthUser, idValue: string, rawQuery: Record<string, string | undefined>) {
    const id = z.uuid().parse(idValue);
    const { operation } = z.strictObject({ operation: noticeReviewOperation }).parse(rawQuery);
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async (db) => {
      const notice = await this.notice(db, id);
      const role = await this.assertManager(db, user, notice);
      const audiences = await this.audiences(db, id);
      const refs = await this.authoringReferences(db, user, { role, school_id: notice.school_id });
      const audience_labels = audiences.map(audience => audience.kind === 'school_staff' ? 'School staff' : audience.kind === 'school_guardians'
        ? 'School guardians' : audience.kind === 'school_learners' ? 'School learners' : audience.kind === 'school_offering_learners' ? 'All course learners' : audience.kind === 'offering_learners'
        ? `${refs.offerings.find(row => row.id === audience.offering_id)?.name ?? 'Selected course'} learners` : `${refs.classes.find(row => row.id === audience.class_section_id)?.name ?? 'Assigned class'} ${audience.kind === 'class_learners' ? 'learners' : 'guardians'}`);
      let publication: ReviewAudience | null = null;
      if (operation === "publish" && notice.status === "draft") {
        this.validateDeadline(notice);
        publication = await this.readCandidateAudience(db, notice, audiences);
      }
      const { school_id, title, body, response_mode, response_options, priority, due_at, status, revision } = notice;
      return { id, school_id, title, body, response_mode, response_options, priority, due_at, status, revision, operation,
        audiences, audience_labels, publication, can_manage: true as const, ...(operation === "edit" ? { edit_references: refs } : {}) };
    });
  }

  async create(request: AuthenticatedRequest, body: unknown) {
    const input = createNoticeSchema.parse(body);
    this.validateDeadline(input);
    const hash = this.hash({ operation: "create", ...input });
    return this.db.transaction().execute(async (db) => {
      const role = await this.manageRole(db, request.authUser, input.school_id);
      await this.authorizeAudiences(db, request.authUser.id, input.school_id, role, input.audiences);
      const prior = await this.priorCommand<NoticeMutationResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      const notice = (await sql<NoticeRow>`
        INSERT INTO school_notices(school_id,title,body,response_mode,response_options,priority,due_at,created_by)
        VALUES(${input.school_id}::uuid,${input.title},${input.body},${input.response_mode},
          ${JSON.stringify(input.response_options)}::jsonb,${input.priority},${input.due_at ? new Date(input.due_at) : null},${request.authUser.id}::uuid)
        RETURNING *
      `.execute(db)).rows[0]!;
      await this.replaceAudiences(db, notice, input.audiences);
      await this.recordAudit(db, request, notice, "draft_created", null, "draft", null, { audience_count: input.audiences.length });
      const result = { id: notice.id, revision: notice.revision, status: notice.status };
      await this.saveCommand(db, notice, request.authUser.id, input.idempotency_key, hash, "create", result);
      return result;
    });
  }

  async update(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = updateNoticeSchema.parse(body);
    this.validateDeadline(input);
    const hash = this.hash({ operation: "update", id, ...input });
    return this.db.transaction().execute(async (db) => {
      const notice = await this.lockNotice(db, id);
      const role = await this.assertManager(db, request.authUser, notice);
      await this.authorizeAudiences(db, request.authUser.id, notice.school_id, role, input.audiences);
      const prior = await this.priorCommand<NoticeMutationResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      if (notice.status !== "draft") throw new ConflictException("Only a draft notice can be edited.");
      this.assertRevision(notice.revision, input.expected_revision);
      const updated = (await sql<NoticeRow>`
        UPDATE school_notices SET title=${input.title},body=${input.body},response_mode=${input.response_mode},
          response_options=${JSON.stringify(input.response_options)}::jsonb,priority=${input.priority},
          due_at=${input.due_at ? new Date(input.due_at) : null},revision=revision+1,updated_at=now()
        WHERE id=${id}::uuid RETURNING *
      `.execute(db)).rows[0]!;
      await this.replaceAudiences(db, updated, input.audiences);
      await this.recordAudit(db, request, updated, "draft_updated", "draft", "draft", null, { audience_count: input.audiences.length });
      const result = { id: updated.id, revision: updated.revision, status: updated.status };
      await this.saveCommand(db, updated, request.authUser.id, input.idempotency_key, hash, "update", result);
      return result;
    });
  }

  async publish(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = publishNoticeSchema.parse(body);
    const hash = this.hash({ operation: "publish", id, ...input });
    return this.db.transaction().execute(async (db) => {
      const notice = await this.lockNotice(db, id);
      const role = await this.assertManager(db, request.authUser, notice);
      const audiences = await this.audiences(db, id);
      await this.authorizeAudiences(db, request.authUser.id, notice.school_id, role, audiences);
      const prior = await this.priorCommand<PublishResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      if (notice.status !== "draft") throw new ConflictException("This notice has already left draft state.");
      this.assertRevision(notice.revision, input.expected_revision);
      this.validateDeadline(notice);
      if (audiences.some(audience => audience.kind === "offering_learners" || audience.kind === "school_offering_learners") && !input.expected_audience_hash) {
        throw new BadRequestException("Review the current course audience before publishing.");
      }
      await this.snapshotRecipients(db, notice, request.authUser.id, audiences, input.expected_audience_hash);
      const count = Number((await sql<{ count: string }>`SELECT count(*)::text AS count FROM school_notice_recipients WHERE notice_id=${id}::uuid`.execute(db)).rows[0]?.count ?? 0);
      if (!count) throw new BadRequestException("The selected audience currently has no recipients.");
      const updated = (await sql<NoticeRow>`UPDATE school_notices SET status='published',published_by=${request.authUser.id}::uuid,
        published_at=now(),revision=revision+1,updated_at=now() WHERE id=${id}::uuid RETURNING *`.execute(db)).rows[0]!;
      await this.createInitialDeliveries(db, updated, request.authUser.id);
      await this.createAppNotifications(db, updated);
      await this.recordAudit(db, request, updated, "published", "draft", "published", null, { recipient_count: count });
      await this.emitNotice(db, updated, "published", request.authUser.id);
      const result = { id: updated.id, revision: updated.revision, status: updated.status, recipient_count: count };
      await this.saveCommand(db, updated, request.authUser.id, input.idempotency_key, hash, "publish", result);
      return result;
    });
  }

  async cancel(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = cancelNoticeSchema.parse(body);
    const hash = this.hash({ operation: "cancel", id, ...input });
    return this.db.transaction().execute(async (db) => {
      const notice = await this.lockNotice(db, id);
      await this.assertManager(db, request.authUser, notice);
      const prior = await this.priorCommand<NoticeMutationResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      if (notice.status !== "published") throw new ConflictException("Only a published notice can be cancelled.");
      this.assertRevision(notice.revision, input.expected_revision);
      const updated = (await sql<NoticeRow>`UPDATE school_notices SET status='cancelled',cancelled_by=${request.authUser.id}::uuid,
        cancelled_at=now(),cancellation_reason=${input.reason},revision=revision+1,updated_at=now()
        WHERE id=${id}::uuid RETURNING *`.execute(db)).rows[0]!;
      await sql`UPDATE school_notice_delivery_attempts SET status='cancelled'
        WHERE notice_id=${id}::uuid AND status='queued'`.execute(db);
      await this.createCancellationNotifications(db, updated);
      await this.recordAudit(db, request, updated, "cancelled", "published", "cancelled", null, { reason: input.reason });
      await this.emitNotice(db, updated, "cancelled", request.authUser.id);
      const result = { id: updated.id, revision: updated.revision, status: updated.status };
      await this.saveCommand(db, updated, request.authUser.id, input.idempotency_key, hash, "cancel", result);
      return result;
    });
  }

  async open(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = z.object({ student_id: z.string().uuid().optional(), person_id: z.string().uuid().optional(), scope: noticeWorkspaceScopeSchema.optional() }).strict().parse(body ?? {});
    return this.db.transaction().execute(async (db) => {
      const notice = await this.notice(db, id);
      const scope = await this.recipientScope(db, request.authUser, notice.school_id, input.student_id, input.scope, input.person_id);
      const recipients = await this.accessibleRecipients(db, request.authUser, scope, id, true);
      if (!recipients.length) throw new NotFoundException("Notice not found.");
      const recipient = this.selectRecipient(recipients, scope.student_id);
      const updated = (await sql<RecipientRow>`UPDATE school_notice_recipients
        SET opened_at=COALESCE(opened_at,now()),last_seen_notice_revision=GREATEST(last_seen_notice_revision,${notice.revision}),
          revision=revision+1,updated_at=now()
        WHERE id=${recipient.id}::uuid
          AND (opened_at IS NULL OR last_seen_notice_revision<${notice.revision})
        RETURNING *`.execute(db)).rows[0];
      await this.markLinkedNotificationsRead(db, request.authUser.id, notice.id, recipient);
      if (updated) {
        await this.recordAudit(db, request, notice, "opened",
          recipient.opened_at ? "previous_revision" : "unopened", "opened", updated.id,
          { notice_revision: notice.revision });
        await this.emitRecipient(db, notice, updated, "opened", String(updated.revision));
      }
      const current = updated ?? recipient;
      return { id: notice.id, recipient_id: current.id, revision: current.revision, opened_at: current.opened_at,
        last_seen_notice_revision: current.last_seen_notice_revision };
    });
  }

  async respond(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = respondNoticeSchema.parse(body);
    const hash = this.hash({ operation: "respond", id, ...input });
    return this.db.transaction().execute(async (db) => {
      const notice = await this.lockNotice(db, id);
      const scope = await this.recipientScope(db, request.authUser, notice.school_id, input.student_id, input.scope, input.person_id);
      const recipients = await this.accessibleRecipients(db, request.authUser, scope, id, true);
      if (!recipients.length) throw new NotFoundException("Notice not found.");
      const recipient = this.selectRecipient(recipients, scope.student_id);
      const prior = await this.priorCommand<ResponseResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      this.assertResponseAllowed(notice, recipient, input.expected_revision);
      const value = this.responseValue(notice, input.response_value);
      const updated = await this.writeResponse(db, notice, recipient, value, input.response_note, "app", executionNow(), request.authUser.id, true);
      await this.markLinkedNotificationsRead(db, request.authUser.id, notice.id, updated);
      await this.recordAudit(db, request, notice, "responded", "pending", value, updated.id, { channel: "app" });
      await this.emitRecipient(db, notice, updated, "responded", String(updated.revision));
      const result = { id: notice.id, recipient_id: updated.id, recipient_revision: updated.revision, response_value: updated.response_value };
      await this.saveCommand(db, notice, request.authUser.id, input.idempotency_key, hash, "respond", result);
      return result;
    });
  }

  async assistedResponse(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = assistedResponseSchema.parse(body);
    const hash = this.hash({ operation: "assisted_response", id, ...input });
    return this.db.transaction().execute(async (db) => {
      const notice = await this.lockNotice(db, id);
      await this.assertAdministrator(db, request.authUser, notice.school_id);
      const prior = await this.priorCommand<ResponseResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      const recipient = await this.lockRecipient(db, notice, input.recipient_id);
      this.assertResponseAllowed(notice, recipient, input.expected_revision);
      const observedAt = new Date(input.observed_at);
      this.validateObservedAt(notice, observedAt);
      const value = this.responseValue(notice, input.response_value);
      const updated = await this.writeResponse(db, notice, recipient, value, input.response_note, input.channel, observedAt, request.authUser.id, false);
      await this.recordAudit(db, request, notice, "assisted_response", "pending", value, updated.id, { channel: input.channel, observed_at: observedAt.toISOString() });
      await this.emitRecipient(db, notice, updated, "responded", String(updated.revision));
      const result = { id: notice.id, recipient_id: updated.id, recipient_revision: updated.revision, response_value: updated.response_value };
      await this.saveCommand(db, notice, request.authUser.id, input.idempotency_key, hash, "assisted_response", result);
      return result;
    });
  }

  async recordDelivery(request: AuthenticatedRequest, idValue: string, body: unknown) {
    const id = z.string().uuid().parse(idValue);
    const input = deliveryAttemptSchema.parse(body);
    const hash = this.hash({ operation: "delivery", id, ...input });
    return this.db.transaction().execute(async (db) => {
      const notice = await this.lockNotice(db, id);
      await this.assertManager(db, request.authUser, notice);
      const prior = await this.priorCommand<DeliveryResult>(db, request.authUser.id, input.idempotency_key, hash);
      if (prior) return prior;
      if (notice.status === "draft") throw new ConflictException("Publish the notice before recording delivery.");
      const recipient = await this.lockRecipient(db, notice, input.recipient_id);
      const attemptedAt = new Date(input.attempted_at);
      this.validateObservedAt(notice, attemptedAt);
      const attempt = (await sql<{ id: string }>`INSERT INTO school_notice_delivery_attempts(
        school_id,notice_id,recipient_id,channel,status,note,provider_reference,attempted_at,recorded_by)
        VALUES(${notice.school_id}::uuid,${notice.id}::uuid,${recipient.id}::uuid,${input.channel},${input.status},
          ${input.note},${input.provider_reference},${attemptedAt},${request.authUser.id}::uuid) RETURNING id`.execute(db)).rows[0]!;
      await this.recordAudit(db, request, notice, "delivery_recorded", null, input.status, recipient.id,
        { channel: input.channel, attempt_id: attempt.id, attempted_at: attemptedAt.toISOString() });
      await this.emitRecipient(db, notice, recipient, "delivery_recorded", attempt.id);
      const result = { id: notice.id, recipient_id: recipient.id, delivery_attempt_id: attempt.id, status: input.status };
      await this.saveCommand(db, notice, request.authUser.id, input.idempotency_key, hash, "delivery", result);
      return result;
    });
  }

  private async familyList(user: AuthUser, scope: ActorScope, status?: NoticeStatus) {
    if (scope.role === "person") {
      return (await sql<NoticeListRow>`
        SELECT notice.id,notice.title,notice.body,notice.response_mode,notice.response_options,notice.priority,
          notice.due_at,notice.status,notice.revision,notice.published_at,notice.cancelled_at,notice.cancellation_reason,
          notice.created_at,recipient.id AS recipient_id,recipient.person_id,recipient.opened_at,recipient.responded_at,
          recipient.response_value,recipient.response_channel,recipient.revision AS recipient_revision,
          recipient.last_seen_notice_revision,latest_delivery.channel AS delivery_channel,latest_delivery.status AS delivery_status
        FROM school_notice_recipients recipient JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
        LEFT JOIN LATERAL (SELECT delivery.channel,delivery.status FROM school_notice_delivery_attempts delivery
          WHERE delivery.recipient_id=recipient.id ORDER BY delivery.created_at DESC,delivery.id DESC LIMIT 1) latest_delivery ON true
        WHERE recipient.school_id=${scope.school_id}::uuid AND recipient.person_id=${scope.person_id}::uuid
          AND recipient.user_id=${user.id}::uuid AND notice_person_recipient_is_current(recipient.id,${user.id}::uuid)
          AND notice.status IN ('published','cancelled') AND (${status ?? null}::text IS NULL OR notice.status=${status ?? null})
        ORDER BY notice.published_at DESC NULLS LAST,notice.created_at DESC,notice.id
      `.execute(this.db)).rows;
    }
    return (await sql<NoticeListRow>`
      SELECT notice.id,notice.title,notice.body,notice.response_mode,notice.response_options,notice.priority,
        notice.due_at,notice.status,notice.revision,notice.published_at,notice.cancelled_at,notice.cancellation_reason,
        notice.created_at,recipient.id AS recipient_id,recipient.student_id,recipient.opened_at,recipient.responded_at,
        recipient.response_value,recipient.response_channel,recipient.revision AS recipient_revision,
        recipient.last_seen_notice_revision,
        concat_ws(' ',student_person.first_name,student_person.last_name) AS student_name,
        latest_delivery.channel AS delivery_channel,latest_delivery.status AS delivery_status
      FROM school_notice_recipients recipient
      JOIN school_notices notice ON notice.id=recipient.notice_id AND notice.school_id=recipient.school_id
      JOIN students student ON student.id=recipient.student_id
      JOIN school_people student_person ON student_person.id=student.person_id
      LEFT JOIN LATERAL (SELECT delivery.channel,delivery.status FROM school_notice_delivery_attempts delivery
        WHERE delivery.recipient_id=recipient.id ORDER BY delivery.created_at DESC,delivery.id DESC LIMIT 1) latest_delivery ON true
      WHERE recipient.student_id=${scope.student_id}::uuid
        AND ${scope.role === "student" ? sql`recipient.recipient_role='student' AND recipient.user_id=${user.id}::uuid` : sql`recipient.recipient_role='guardian' AND recipient.guardian_id=${scope.guardian_id}::uuid`}
        AND notice.school_id=${scope.school_id}::uuid AND (${status ?? null}::text IS NULL OR notice.status=${status ?? null})
      ORDER BY notice.published_at DESC NULLS LAST,notice.created_at DESC,notice.id
    `.execute(this.db)).rows;
  }

  private async staffList(user: AuthUser, scope: ActorScope, status?: NoticeStatus) {
    return (await sql<NoticeListRow>`
      SELECT notice.id,notice.title,notice.body,notice.response_mode,notice.response_options,notice.priority,
        notice.due_at,notice.status,notice.revision,notice.published_at,notice.cancelled_at,notice.cancellation_reason,
        notice.created_at,
        notice_actor_is_current_manager(notice.school_id,notice.id,${user.id}::uuid,'messages.view') AS can_manage,
        recipient.id AS recipient_id,recipient.opened_at,recipient.responded_at,recipient.response_value,
        recipient.response_channel,recipient.revision AS recipient_revision,recipient.last_seen_notice_revision,
        self_delivery.status AS delivery_status,
        count(DISTINCT all_recipient.id)::int AS recipient_count,
        count(DISTINCT all_recipient.id) FILTER (WHERE all_recipient.responded_at IS NOT NULL)::int AS response_count,
        count(DISTINCT all_recipient.id) FILTER (
          WHERE all_recipient.last_seen_notice_revision<notice.revision
        )::int AS unopened_count,
        count(DISTINCT all_recipient.id) FILTER (
          WHERE notice.status='published' AND notice.response_mode<>'information' AND all_recipient.responded_at IS NULL
        )::int AS pending_response_count,
        count(DISTINCT all_recipient.id) FILTER (WHERE all_delivery.status='failed')::int AS delivery_exception_count
      FROM school_notices notice
      LEFT JOIN school_notice_recipients recipient ON recipient.notice_id=notice.id AND recipient.user_id=${user.id}::uuid AND recipient.recipient_role IN ('staff','admin')
      LEFT JOIN LATERAL (SELECT attempt.status FROM school_notice_delivery_attempts attempt
        WHERE attempt.recipient_id=recipient.id ORDER BY attempt.created_at DESC,attempt.id DESC LIMIT 1) self_delivery ON true
      LEFT JOIN school_notice_recipients all_recipient ON all_recipient.notice_id=notice.id
      LEFT JOIN LATERAL (SELECT attempt.status FROM school_notice_delivery_attempts attempt
        WHERE attempt.recipient_id=all_recipient.id ORDER BY attempt.created_at DESC,attempt.id DESC LIMIT 1) all_delivery ON true
      WHERE notice.school_id=${scope.school_id}::uuid
        AND (notice_actor_is_current_manager(notice.school_id,notice.id,${user.id}::uuid,'messages.view')
          OR recipient.id IS NOT NULL)
        AND (${status ?? null}::text IS NULL OR notice.status=${status ?? null})
      GROUP BY notice.id,recipient.id,self_delivery.status
      ORDER BY notice.created_at DESC,notice.id
    `.execute(this.db)).rows;
  }

  private withAttention(rows: NoticeListRow[]): NoticeListRow[] {
    const now = executionNow().getTime();
    return rows.map((row) => {
      const reasons = new Set<NoticeAttentionReason>();
      const dueAt = row.due_at ? new Date(row.due_at).getTime() : null;
      if (row.recipient_id) {
        if ((row.last_seen_notice_revision ?? 0) < row.revision) reasons.add("unread");
        if (row.status === "published" && row.response_mode !== "information" && !row.responded_at) {
          reasons.add(dueAt !== null && dueAt < now ? "response_overdue" : "response_required");
        }
        if (row.delivery_status === "failed") reasons.add("delivery_failed");
      }
      if (row.can_manage) {
        if (Number(row.delivery_exception_count ?? 0) > 0) reasons.add("delivery_failed");
        if (row.status === "published" && row.response_mode !== "information"
          && Number(row.pending_response_count ?? 0) > 0 && dueAt !== null && dueAt < now) {
          reasons.add("response_overdue");
        }
      }
      return {
        ...row,
        recipient_count: Number(row.recipient_count ?? 0),
        response_count: Number(row.response_count ?? 0),
        unopened_count: Number(row.unopened_count ?? 0),
        pending_response_count: Number(row.pending_response_count ?? 0),
        delivery_exception_count: Number(row.delivery_exception_count ?? 0),
        attention_reasons: [...reasons],
      };
    });
  }

  private attentionSummary(rows: NoticeListRow[]): NoticeAttentionSummary {
    const attention = rows.filter((row) => (row.attention_reasons?.length ?? 0) > 0);
    return {
      total: attention.length,
      unread: attention.filter((row) => row.attention_reasons?.includes("unread")).length,
      action_required: attention.filter((row) => row.attention_reasons?.includes("response_required")).length,
      exceptions: attention.filter((row) => row.attention_reasons?.some((reason) => reason === "delivery_failed" || reason === "response_overdue")).length,
    };
  }

  private iso(value: Date | string | null | undefined): string | null {
    if (!value) return null;
    return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
  }

  private async actorScope(db: Db, user: AuthUser, portal: NoticePortal, requestedSchool?: string, requestedStudent?: string): Promise<ActorScope> {
    if (portal === "parent") {
      const rows = (await sql<ActorScope>`
        SELECT student.school_id,'guardian'::text AS role,parent.id AS guardian_id,student.id AS student_id
        FROM parents parent
        JOIN guardian_relationships relationship ON relationship.guardian_id=parent.id
        JOIN students student ON student.id=relationship.student_id AND student.school_id=relationship.school_id
        JOIN school_memberships membership ON membership.user_id=${user.id}::uuid AND membership.school_id=student.school_id
          AND membership.role='guardian' AND membership.is_active
        WHERE parent.user_id=${user.id}::uuid
          AND (${requestedSchool ?? user.active_school_id ?? null}::uuid IS NULL OR student.school_id=${requestedSchool ?? user.active_school_id ?? null}::uuid)
          AND (${requestedStudent ?? null}::uuid IS NULL OR student.id=${requestedStudent ?? null}::uuid)
        ORDER BY relationship.is_primary DESC,student.id LIMIT 1
      `.execute(db)).rows;
      if (!rows[0]) throw new ForbiddenException("No accessible learner was found for this notice view.");
      return rows[0];
    }
    const expected = portal === "principal" ? "admin" : "staff";
    const row = (await sql<ActorScope>`
      SELECT membership.school_id,membership.role,NULL::uuid AS guardian_id,NULL::uuid AS student_id
      FROM school_memberships membership JOIN users actor ON actor.id=membership.user_id AND actor.is_active
      WHERE membership.user_id=${user.id}::uuid AND membership.role=${expected} AND membership.is_active
        AND (${requestedSchool ?? user.active_school_id ?? null}::uuid IS NULL OR membership.school_id=${requestedSchool ?? user.active_school_id ?? null}::uuid)
      ORDER BY membership.created_at LIMIT 1
    `.execute(db)).rows[0];
    if (!row) throw new ForbiddenException(`This account does not have an active ${expected} notice context.`);
    return row;
  }

  private async responsibilityScope(db: Db, user: AuthUser, requestedSchool?: string): Promise<ActorScope> {
    const schoolId = requestedSchool ?? user.active_school_id ?? null;
    if (!schoolId) throw new ForbiddenException("Choose an institution before opening updates.");
    const row = (await sql<ActorScope>`
      SELECT membership.school_id,membership.role,NULL::uuid AS guardian_id,NULL::uuid AS student_id
      FROM school_memberships membership JOIN users actor ON actor.id=membership.user_id AND actor.is_active
      WHERE membership.user_id=${user.id}::uuid AND membership.role IN ('admin','staff') AND membership.is_active
        AND membership.school_id=${schoolId}::uuid
      ORDER BY CASE membership.role WHEN 'admin' THEN 0 ELSE 1 END,membership.created_at LIMIT 1
    `.execute(db)).rows[0];
    if (!row) throw new ForbiddenException("This account has no active communication responsibility in this institution.");
    return row;
  }

  private async learnerScope(db: Db, user: AuthUser, requestedSchool?: string, requestedStudent?: string): Promise<ActorScope> {
    const schoolId = requestedSchool ?? user.active_school_id;
    if (!schoolId || !requestedStudent) throw new ForbiddenException("Choose your learner profile before opening updates.");
    const row = (await sql<ActorScope>`SELECT student.school_id,'student'::text AS role,NULL::uuid AS guardian_id,student.id AS student_id
      FROM students student JOIN users account ON account.id=student.user_id AND account.is_active
      JOIN school_memberships membership ON membership.school_id=student.school_id AND membership.user_id=account.id
        AND membership.role='student' AND membership.is_active
      WHERE student.id=${requestedStudent}::uuid AND student.school_id=${schoolId}::uuid AND student.user_id=${user.id}::uuid`.execute(db)).rows[0];
    if (!row) throw new ForbiddenException("No accessible learner was found for this notice view.");
    return row;
  }

  private async selfScope(db: Db, user: AuthUser, requestedSchool?: string, studentId?: string, personId?: string): Promise<ActorScope> {
    if (!personId) return this.learnerScope(db, user, requestedSchool, studentId);
    const schoolId = requestedSchool ?? user.active_school_id;
    if (!schoolId || studentId || user.active_school_id !== schoolId) throw new ForbiddenException("Choose your own campus update context.");
    const row = (await sql<ActorScope>`
      SELECT person.school_id,'person'::text AS role,NULL::uuid AS guardian_id,NULL::uuid AS student_id,person.id AS person_id
      FROM school_people person WHERE person.school_id=${schoolId}::uuid AND person.id=${personId}::uuid
        AND campus_model_account_person_is_active(person.school_id,${user.id}::uuid,person.id,${executionNow()}::timestamptz)
    `.execute(db)).rows[0];
    if (!row) throw new ForbiddenException("No accessible personal update context was found.");
    return row;
  }

  private async recipientScope(db: Db, user: AuthUser, schoolId: string, studentId?: string, requestedScope?: z.infer<typeof noticeWorkspaceScopeSchema>, personId?: string): Promise<ActorScope> {
    if (personId && (studentId || requestedScope !== "self")) throw new BadRequestException("Choose one valid personal update context.");
    if (requestedScope === "self") return this.selfScope(db, user, schoolId, studentId, personId);
    if (requestedScope === "responsibility") return this.responsibilityScope(db, user, schoolId);
    if (requestedScope === "dependent") {
      if (!studentId) throw new BadRequestException("Choose the learner this response is for.");
      return this.actorScope(db, user, "parent", schoolId, studentId);
    }
    const memberships = await db.selectFrom("school_memberships").select(["school_id", "role"])
      .where("school_id", "=", schoolId).where("user_id", "=", user.id).where("is_active", "=", true).execute();
    const direct = memberships.find((membership) => membership.role === "staff" || membership.role === "admin");
    if (direct) return { school_id: schoolId, role: direct.role as "staff" | "admin", guardian_id: null, student_id: null };
    const guardian = (await sql<ActorScope>`SELECT student.school_id,'guardian'::text AS role,parent.id AS guardian_id,student.id AS student_id
      FROM parents parent JOIN guardian_relationships relationship ON relationship.guardian_id=parent.id
      JOIN students student ON student.id=relationship.student_id AND student.school_id=relationship.school_id
      JOIN school_memberships membership ON membership.user_id=${user.id}::uuid AND membership.school_id=student.school_id
        AND membership.role='guardian' AND membership.is_active
      WHERE parent.user_id=${user.id}::uuid AND student.school_id=${schoolId}::uuid
        AND (${studentId ?? null}::uuid IS NULL OR student.id=${studentId ?? null}::uuid)
      ORDER BY relationship.is_primary DESC,student.id`.execute(db)).rows;
    if (!guardian.length) throw new NotFoundException("Notice not found.");
    if (!studentId && guardian.length > 1) return { ...guardian[0]!, student_id: null };
    return guardian[0]!;
  }

  private async manageRole(db: Db, user: AuthUser, schoolId: string): Promise<"staff" | "admin"> {
    if (user.active_school_id && user.active_school_id !== schoolId) throw new ForbiddenException("Choose the school before creating a notice.");
    const membership = await db.selectFrom("school_memberships").select("role")
      .where("school_id", "=", schoolId).where("user_id", "=", user.id).where("is_active", "=", true)
      .where("role", "in", ["staff", "admin"]).executeTakeFirst();
    if (!membership) throw new ForbiddenException("Only authorized school staff can manage notices.");
    return membership.role as "staff" | "admin";
  }

  private async assertAdministrator(db: Db, user: AuthUser, schoolId: string) {
    const role = await this.manageRole(db, user, schoolId);
    if (role !== "admin") throw new ForbiddenException("A school administrator must record an assisted response.");
  }

  private async isCurrentManager(
    db: Db,
    user: AuthUser,
    notice: NoticeRow,
    action: "messages.view" | "messages.send",
  ): Promise<boolean> {
    return Boolean((await sql<{ allowed: boolean }>`SELECT notice_actor_is_current_manager(
      ${notice.school_id}::uuid,${notice.id}::uuid,${user.id}::uuid,${action}
    ) AS allowed`.execute(db)).rows[0]?.allowed);
  }

  private async assertManager(
    db: Db,
    user: AuthUser,
    notice: NoticeRow,
    action: "messages.view" | "messages.send" = "messages.send",
  ): Promise<"staff" | "admin"> {
    const role = await this.manageRole(db, user, notice.school_id);
    if (!await this.isCurrentManager(db, user, notice, action)) throw new NotFoundException("Notice not found.");
    return role;
  }

  private async authorizeAudiences(db: Db, actorId: string, schoolId: string, role: "staff" | "admin", audiences: NoticeAudienceInput[]) {
    for (const audience of audiences) {
      if (audience.class_section_id) {
        const section = await db.selectFrom("class_sections").select("id")
          .where("id", "=", audience.class_section_id).where("school_id", "=", schoolId).executeTakeFirst();
        if (!section) throw new BadRequestException("Choose a class from this school.");
      }
      if (audience.offering_id) {
        const offering = await db.selectFrom("learning_offerings").select("id")
          .where("id", "=", audience.offering_id).where("school_id", "=", schoolId).where("state", "=", "active").executeTakeFirst();
        if (!offering) throw new BadRequestException("Choose a current course from this institution.");
        if (role === "staff" && !(await sql<{ allowed: boolean }>`SELECT notice_staff_can_manage_offering(${schoolId}::uuid,
          ${actorId}::uuid,'messages.send',${audience.offering_id}::uuid) AS allowed`.execute(db)).rows[0]?.allowed) {
          throw new ForbiddenException("This course is outside your current communication assignment.");
        }
        continue;
      }
      if (role === "staff") {
        if (!audience.kind.startsWith("class_") || !audience.class_section_id) {
          throw new ForbiddenException("Staff notices must stay within an assigned class or course audience.");
        }
        const allowed = (await sql<{ allowed: boolean }>`SELECT staff_has_class_permission(${schoolId}::uuid,${actorId}::uuid,
          'messages.send',${audience.class_section_id}::uuid) AS allowed`.execute(db)).rows[0]?.allowed;
        if (!allowed) throw new ForbiddenException("This class is outside your current communication assignment.");
      }
    }
  }

  private validateDeadline(input: { response_mode: NoticeRow["response_mode"]; due_at?: string | Date | null | undefined }) {
    if (input.response_mode === "information") return;
    const due = input.due_at ? new Date(input.due_at) : null;
    const now = executionNow().getTime();
    if (!due || due.getTime() <= now || due.getTime() > now + 180 * 86400000) {
      throw new BadRequestException("Choose a response deadline within the next 180 days.");
    }
  }

  private async replaceAudiences(db: Db, notice: NoticeRow, audiences: NoticeAudienceInput[]) {
    await sql`DELETE FROM school_notice_audiences WHERE notice_id=${notice.id}::uuid`.execute(db);
    for (const audience of audiences) {
      await sql`INSERT INTO school_notice_audiences(school_id,notice_id,audience_kind,class_section_id,offering_id)
        VALUES(${notice.school_id}::uuid,${notice.id}::uuid,${audience.kind},${audience.class_section_id ?? null}::uuid,${audience.offering_id ?? null}::uuid)`.execute(db);
    }
  }

  private async audiences(db: Db, noticeId: string): Promise<NoticeAudienceInput[]> {
    const rows = (await sql<{ kind: NoticeAudienceInput["kind"]; class_section_id: string | null; offering_id: string | null }>`
      SELECT audience_kind AS kind,class_section_id,offering_id FROM school_notice_audiences WHERE notice_id=${noticeId}::uuid ORDER BY audience_kind,class_section_id,offering_id
    `.execute(db)).rows;
    return rows.map(({ offering_id, ...row }) => offering_id ? { ...row, offering_id } : row);
  }

  private recipientCandidates(noticeId: string) {
    return sql`WITH canonical_accounts AS MATERIALIZED (
      SELECT endpoint.person_id,min(endpoint.user_id::text)::uuid AS user_id
      FROM school_notices notice CROSS JOIN LATERAL (${currentAccountEndpoints(sql`notice.school_id`, null, executionNow())}) endpoint
      WHERE notice.id=${noticeId}::uuid AND EXISTS (
        SELECT 1 FROM school_notice_audiences audience WHERE audience.notice_id=notice.id
          AND audience.audience_kind IN ('school_offering_learners','offering_learners'))
      GROUP BY endpoint.person_id HAVING count(DISTINCT endpoint.user_id)=1
    ) SELECT * FROM (
      SELECT DISTINCT ON (guardian.id,student.id)
        'guardian:'||guardian.id::text||':student:'||student.id::text AS recipient_key,'guardian'::text AS recipient_role,
        CASE WHEN account.id IS NOT NULL AND membership.user_id IS NOT NULL THEN account.id END AS user_id,
        guardian.id AS guardian_id,student.id AS student_id,NULL::uuid AS person_id,concat_ws(' ',person.first_name,person.last_name) AS recipient_name,
        person.contact_phone,person.contact_email
      FROM school_notices notice
      JOIN school_notice_audiences audience ON audience.notice_id=notice.id AND audience.audience_kind IN ('school_guardians','class_guardians')
      JOIN enrollments enrollment ON enrollment.is_active
        AND (audience.audience_kind='school_guardians' OR enrollment.class_section_id=audience.class_section_id)
      JOIN students student ON student.id=enrollment.student_id AND student.school_id=notice.school_id
      JOIN guardian_relationships relationship ON relationship.student_id=student.id AND relationship.school_id=student.school_id
      JOIN parents guardian ON guardian.id=relationship.guardian_id
      JOIN guardian_school_profiles profile ON profile.guardian_id=guardian.id AND profile.school_id=student.school_id
      JOIN school_people person ON person.id=profile.person_id AND person.school_id=student.school_id
      LEFT JOIN users account ON account.id=guardian.user_id AND account.is_active
      LEFT JOIN school_memberships membership ON membership.user_id=account.id AND membership.school_id=student.school_id
        AND membership.role='guardian' AND membership.is_active
      WHERE notice.id=${noticeId}::uuid
      ORDER BY guardian.id,student.id,person.id
    ) guardians UNION ALL SELECT * FROM (
      SELECT DISTINCT ON (membership.user_id) 'user:'||membership.user_id::text,
        membership.role::text,membership.user_id,NULL::uuid,NULL::uuid,NULL::uuid,
        COALESCE(NULLIF(trim(concat_ws(' ',person.first_name,person.last_name)),''),trim(concat_ws(' ',account.first_name,account.last_name))),
        COALESCE(person.contact_phone,''),COALESCE(NULLIF(person.contact_email,''),account.email)
      FROM school_notices notice
      JOIN school_notice_audiences audience ON audience.notice_id=notice.id AND audience.audience_kind='school_staff'
      JOIN school_memberships membership ON membership.school_id=notice.school_id AND membership.role IN ('staff','admin') AND membership.is_active
      JOIN users account ON account.id=membership.user_id AND account.is_active
      LEFT JOIN staff_profiles profile ON profile.user_id=account.id AND profile.school_id=notice.school_id
      LEFT JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
      WHERE notice.id=${noticeId}::uuid
      ORDER BY membership.user_id,(membership.role='admin') DESC,person.id
    ) staff UNION ALL SELECT * FROM (
      SELECT DISTINCT ON (student.id) 'student:'||student.id::text,'student'::text,
        CASE WHEN account.id IS NOT NULL AND membership.user_id IS NOT NULL THEN account.id END,
        NULL::uuid,student.id,NULL::uuid,concat_ws(' ',person.first_name,person.last_name),person.contact_phone,person.contact_email
      FROM school_notices notice
      JOIN school_notice_audiences audience ON audience.notice_id=notice.id AND audience.audience_kind IN ('school_learners','class_learners')
      JOIN enrollments enrollment ON enrollment.is_active
        AND (audience.audience_kind='school_learners' OR enrollment.class_section_id=audience.class_section_id)
      JOIN students student ON student.id=enrollment.student_id AND student.school_id=notice.school_id
      JOIN school_people person ON person.id=student.person_id AND person.school_id=student.school_id
      LEFT JOIN users account ON account.id=student.user_id AND account.is_active
      LEFT JOIN school_memberships membership ON membership.user_id=account.id AND membership.school_id=student.school_id
        AND membership.role='student' AND membership.is_active
      WHERE notice.id=${noticeId}::uuid ORDER BY student.id,person.id
    ) learners UNION ALL SELECT * FROM (
      SELECT DISTINCT ON (person.id) 'person:'||person.id::text,'person'::text,
        account.user_id,NULL::uuid,NULL::uuid,person.id,concat_ws(' ',person.first_name,person.last_name),
        person.contact_phone,person.contact_email
      FROM school_notices notice
      JOIN school_notice_audiences audience ON audience.notice_id=notice.id AND audience.school_id=notice.school_id
        AND audience.audience_kind IN ('school_offering_learners','offering_learners')
      JOIN learning_offerings offering ON offering.school_id=notice.school_id AND offering.state='active'
        AND (audience.audience_kind='school_offering_learners' OR offering.id=audience.offering_id)
      JOIN learning_offering_enrollments registration ON registration.school_id=offering.school_id AND registration.offering_id=offering.id
        AND registration.starts_on<=campus_permission_date(notice.school_id,${executionNow()}::timestamptz)
        AND (registration.ends_on IS NULL OR registration.ends_on>campus_permission_date(notice.school_id,${executionNow()}::timestamptz))
      JOIN school_people person ON person.id=registration.person_id AND person.school_id=registration.school_id AND person.retired_at IS NULL
      LEFT JOIN canonical_accounts account ON account.person_id=person.id
      WHERE notice.id=${noticeId}::uuid
        AND NOT EXISTS (
          SELECT 1 FROM school_notice_audiences legacy
          JOIN enrollments enrollment ON enrollment.is_active
            AND (legacy.audience_kind='school_learners' OR enrollment.class_section_id=legacy.class_section_id)
          JOIN students student ON student.id=enrollment.student_id AND student.school_id=notice.school_id AND student.person_id=person.id
          WHERE legacy.notice_id=notice.id AND legacy.audience_kind IN ('school_learners','class_learners')
        )
      ORDER BY person.id
    ) offering_learners`;
  }

  private candidateAudience(notice: NoticeRow, audiences: NoticeAudienceInput[]) {
    return sql`SELECT encode(digest(jsonb_build_array('notice-publication-v1',${notice.school_id}::uuid,${notice.id}::uuid,
        ${notice.revision}::int,${JSON.stringify(audiences)}::jsonb,
        COALESCE(jsonb_agg(to_jsonb(candidate) ORDER BY candidate.recipient_key),'[]'::jsonb))::text,'sha256'),'hex') AS audience_hash,
      count(*)::int AS recipient_count,count(candidate.user_id)::int AS app_count FROM candidates candidate`;
  }

  private async readCandidateAudience(db: Db, notice: NoticeRow, audiences: NoticeAudienceInput[]) {
    return (await sql<ReviewAudience>`WITH candidates AS MATERIALIZED (${this.recipientCandidates(notice.id)})
      ${this.candidateAudience(notice, audiences)}`.execute(db)).rows[0]!;
  }

  private async snapshotRecipients(db: Db, notice: NoticeRow, actorId: string, audiences: NoticeAudienceInput[], expectedHash?: string) {
    // Verify and insert from the same statement snapshot. An audience update
    // after resolution cannot switch the effect to a second selection.
    const candidates = sql`WITH candidates AS MATERIALIZED (${this.recipientCandidates(notice.id)})`;
    const insert = sql`INSERT INTO school_notice_recipients(school_id,notice_id,recipient_key,recipient_role,user_id,
      guardian_id,student_id,person_id,recipient_name,contact_phone,contact_email)
      SELECT ${notice.school_id}::uuid,${notice.id}::uuid,candidate.* FROM candidates candidate`;
    if (expectedHash) {
      const reviewed = (await sql<ReviewAudience & { inserted_count: number }>`
        ${candidates}, audience AS (${this.candidateAudience(notice, audiences)}), inserted AS (
          ${insert} CROSS JOIN audience WHERE audience.audience_hash=${expectedHash}
          AND NOT EXISTS(SELECT 1 FROM school_notice_recipients WHERE notice_id=${notice.id}::uuid)
          ON CONFLICT(notice_id,recipient_key) DO NOTHING RETURNING id
        ) SELECT audience.*,(SELECT count(*)::int FROM inserted) AS inserted_count FROM audience`.execute(db)).rows[0]!;
      if (reviewed.audience_hash !== expectedHash || reviewed.inserted_count !== reviewed.recipient_count) {
        throw new ConflictException("The exact Update audience changed. Refresh the review before publishing.");
      }
    } else {
      await sql`${candidates} ${insert} ON CONFLICT(notice_id,recipient_key) DO NOTHING`.execute(db);
    }
    await sql`SELECT id FROM users WHERE id=${actorId}::uuid FOR SHARE`.execute(db);
  }

  private async createInitialDeliveries(db: Db, notice: NoticeRow, actorId: string) {
    await sql`INSERT INTO school_notice_delivery_attempts(school_id,notice_id,recipient_id,channel,status,note,attempted_at,recorded_by)
      SELECT school_id,notice_id,id,'app','delivered','',now(),${actorId}::uuid FROM school_notice_recipients
      WHERE notice_id=${notice.id}::uuid AND user_id IS NOT NULL`.execute(db);
    await sql`INSERT INTO school_notice_delivery_attempts(school_id,notice_id,recipient_id,channel,status,note,attempted_at,recorded_by)
      SELECT school_id,notice_id,id,'paper','queued','No active app account',now(),${actorId}::uuid FROM school_notice_recipients
      WHERE notice_id=${notice.id}::uuid AND user_id IS NULL`.execute(db);
  }

  private async createAppNotifications(db: Db, notice: NoticeRow) {
    await sql`INSERT INTO notifications(recipient_id,kind,title,body,link,metadata,dedupe_key,routine_category)
      SELECT recipient.user_id,'general',${notice.title},left(${notice.body},240),
        CASE recipient.recipient_role WHEN 'guardian' THEN '/areas/messages/updates/'||notice.id::text||'?scope=dependent&student_id='||recipient.student_id::text
          WHEN 'student' THEN '/areas/messages/updates/'||notice.id::text||'?scope=self&student_id='||recipient.student_id::text
          WHEN 'person' THEN '/areas/messages/updates/'||notice.id::text||'?scope=self&person_id='||recipient.person_id::text
          ELSE '/areas/messages/updates/'||notice.id::text END,
        jsonb_build_object('notice_id',notice.id,'notice_recipient_id',recipient.id,'notice_revision',notice.revision,
          'response_mode',notice.response_mode,'student_id',recipient.student_id,'person_id',recipient.person_id,'notice_status',notice.status),
        'notice:'||notice.id::text||':recipient:'||recipient.id::text,
        CASE WHEN notice.response_mode='information' AND notice.priority='normal' THEN 'announcement_activity' END
      FROM school_notice_recipients recipient JOIN school_notices notice ON notice.id=recipient.notice_id
      WHERE recipient.notice_id=${notice.id}::uuid AND recipient.user_id IS NOT NULL
      ON CONFLICT(recipient_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`.execute(db);
  }

  private async createCancellationNotifications(db: Db, notice: NoticeRow) {
    await sql`INSERT INTO notifications(recipient_id,kind,title,body,link,metadata,dedupe_key)
      SELECT recipient.user_id,'general','Notice cancelled: '||${notice.title},left(${notice.cancellation_reason},500),
        CASE recipient.recipient_role WHEN 'guardian' THEN '/areas/messages/updates/'||notice.id::text||'?scope=dependent&student_id='||recipient.student_id::text
          WHEN 'student' THEN '/areas/messages/updates/'||notice.id::text||'?scope=self&student_id='||recipient.student_id::text
          WHEN 'person' THEN '/areas/messages/updates/'||notice.id::text||'?scope=self&person_id='||recipient.person_id::text
          ELSE '/areas/messages/updates/'||notice.id::text END,
        jsonb_build_object('notice_id',notice.id,'notice_recipient_id',recipient.id,'notice_revision',notice.revision,
          'response_mode',notice.response_mode,'student_id',recipient.student_id,'person_id',recipient.person_id,'notice_status','cancelled'),
        'notice:'||notice.id::text||':cancelled:'||notice.revision::text||':recipient:'||recipient.id::text
      FROM school_notice_recipients recipient
      JOIN school_notices notice ON notice.id=recipient.notice_id
      JOIN users account ON account.id=recipient.user_id AND account.is_active
      WHERE recipient.notice_id=${notice.id}::uuid AND recipient.user_id IS NOT NULL
      ON CONFLICT(recipient_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`.execute(db);
  }

  private async accessibleRecipients(db: Db, user: AuthUser, scope: ActorScope, noticeId: string, lock: boolean): Promise<RecipientRow[]> {
    const query = scope.role === "person" ? sql<RecipientRow>`
      SELECT recipient.* FROM school_notice_recipients recipient
      WHERE recipient.notice_id=${noticeId}::uuid AND recipient.school_id=${scope.school_id}::uuid
        AND recipient.person_id=${scope.person_id}::uuid AND recipient.user_id=${user.id}::uuid
        AND notice_person_recipient_is_current(recipient.id,${user.id}::uuid)
      ${lock ? sql`FOR UPDATE` : sql``}
    ` : scope.role === "student" ? sql<RecipientRow>`
      SELECT recipient.* FROM school_notice_recipients recipient
      WHERE recipient.notice_id=${noticeId}::uuid AND recipient.school_id=${scope.school_id}::uuid
        AND recipient.recipient_role='student' AND recipient.student_id=${scope.student_id}::uuid AND recipient.user_id=${user.id}::uuid
      ${lock ? sql`FOR UPDATE` : sql``}
    ` : scope.role === "guardian" ? sql<RecipientRow>`
      SELECT recipient.* FROM school_notice_recipients recipient
      WHERE recipient.notice_id=${noticeId}::uuid AND recipient.school_id=${scope.school_id}::uuid
        AND recipient.guardian_id=${scope.guardian_id}::uuid
        AND (${scope.student_id}::uuid IS NULL OR recipient.student_id=${scope.student_id}::uuid)
      ORDER BY recipient.student_id ${lock ? sql`FOR UPDATE` : sql``}
    ` : sql<RecipientRow>`
      SELECT recipient.* FROM school_notice_recipients recipient
      JOIN school_memberships membership ON membership.user_id=${user.id}::uuid AND membership.school_id=recipient.school_id
        AND membership.is_active AND membership.role IN ('staff','admin')
      WHERE recipient.notice_id=${noticeId}::uuid AND recipient.user_id=${user.id}::uuid AND recipient.recipient_role IN ('staff','admin')
      ${lock ? sql`FOR UPDATE OF recipient` : sql``}
    `;
    return (await query.execute(db)).rows;
  }

  private selectRecipient(recipients: RecipientRow[], studentId: string | null): RecipientRow {
    if (recipients.length === 1) return recipients[0]!;
    if (studentId) {
      const recipient = recipients.find((row) => row.student_id === studentId);
      if (recipient) return recipient;
    }
    throw new BadRequestException("Choose the learner this response is for.");
  }

  private assertResponseAllowed(notice: NoticeRow, recipient: RecipientRow, expectedRevision: number) {
    if (notice.status !== "published") throw new ConflictException("This notice is not accepting responses.");
    if (notice.response_mode === "information") throw new BadRequestException("This notice is for information only.");
    if (notice.due_at && notice.due_at.getTime() < executionNow().getTime()) throw new ConflictException("The response deadline has passed.");
    this.assertRevision(recipient.revision, expectedRevision);
    if (recipient.responded_at) throw new ConflictException("A response has already been recorded.");
  }

  private responseValue(notice: NoticeRow, supplied?: string): string {
    if (notice.response_mode === "acknowledgement") return "acknowledged";
    if (!supplied) throw new BadRequestException("Choose a response.");
    const choice = notice.response_options.find((option) => option.toLocaleLowerCase() === supplied.toLocaleLowerCase());
    if (!choice) throw new BadRequestException("Choose one of the available responses.");
    return choice;
  }

  private async writeResponse(db: Db, notice: NoticeRow, recipient: RecipientRow, value: string, note: string,
    channel: "app" | "sms" | "paper" | "phone" | "in_person", observedAt: Date, actorId: string, markOpened: boolean) {
    return (await sql<RecipientRow>`UPDATE school_notice_recipients
      SET opened_at=CASE WHEN ${markOpened}::boolean THEN COALESCE(opened_at,now()) ELSE opened_at END,
      last_seen_notice_revision=CASE WHEN ${markOpened}::boolean
        THEN GREATEST(last_seen_notice_revision,${notice.revision}) ELSE last_seen_notice_revision END,
      responded_at=now(),
      response_value=${value},response_note=${note},response_channel=${channel},response_observed_at=${observedAt},
      response_recorded_by=${actorId}::uuid,revision=revision+1,updated_at=now() WHERE id=${recipient.id}::uuid RETURNING *`.execute(db)).rows[0]!;
  }

  private async markLinkedNotificationsRead(db: Db, userId: string, noticeId: string, recipient: RecipientRow) {
    await sql`UPDATE notifications SET read_at=COALESCE(read_at,now())
      WHERE recipient_id=${userId}::uuid AND read_at IS NULL
        AND metadata->>'notice_id'=${noticeId}
        AND (
          metadata->>'notice_recipient_id'=${recipient.id}
          OR (
            NOT (metadata ? 'notice_recipient_id')
            AND COALESCE(metadata->>'student_id','')=COALESCE(${recipient.student_id}::text,'')
          )
        )`.execute(db);
  }

  private validateObservedAt(notice: NoticeRow, observedAt: Date) {
    const published = notice.published_at?.getTime() ?? Number.POSITIVE_INFINITY;
    if (observedAt.getTime() < published - 5000 || observedAt.getTime() > executionNow().getTime() + 5000) {
      throw new BadRequestException("The recorded time must fall between publication and now.");
    }
  }

  private async managerRecipients(db: Db, noticeId: string) {
    return (await sql`
      SELECT recipient.*,student_person.first_name||CASE WHEN student_person.last_name='' THEN '' ELSE ' '||student_person.last_name END AS student_name,
        COALESCE(delivery.attempts,'[]'::jsonb) AS deliveries
      FROM school_notice_recipients recipient
      LEFT JOIN students student ON student.id=recipient.student_id
      LEFT JOIN school_people student_person ON student_person.id=student.person_id
      LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('id',attempt.id,'channel',attempt.channel,'status',attempt.status,
        'note',attempt.note,'provider_reference',attempt.provider_reference,'attempted_at',attempt.attempted_at,'created_at',attempt.created_at)
        ORDER BY attempt.created_at DESC,attempt.id DESC) AS attempts FROM school_notice_delivery_attempts attempt
        WHERE attempt.recipient_id=recipient.id) delivery ON true
      WHERE recipient.notice_id=${noticeId}::uuid ORDER BY recipient.recipient_name,recipient.student_id,recipient.id
    `.execute(db)).rows as Array<Record<string, unknown> & RecipientRow & { deliveries: Array<{ status: string }> }>;
  }

  private metrics(recipients: Array<Record<string, unknown> & RecipientRow & { deliveries: Array<{ status: string }> }>) {
    return {
      recipients: recipients.length,
      opened: recipients.filter((recipient) => recipient.opened_at).length,
      responded: recipients.filter((recipient) => recipient.responded_at).length,
      delivery_exceptions: recipients.filter((recipient) => recipient.deliveries[0]?.status === "failed").length,
      app_accounts: recipients.filter((recipient) => recipient.user_id).length,
      assisted: recipients.filter((recipient) => recipient.responded_at && recipient.response_channel !== "app").length,
    };
  }

  private async deliveryHistory(db: Db, recipientId: string) {
    return (await sql`SELECT id,channel,status,note,provider_reference,attempted_at,created_at
      FROM school_notice_delivery_attempts WHERE recipient_id=${recipientId}::uuid ORDER BY created_at DESC,id DESC`.execute(db)).rows;
  }

  private async noticeAudits(db: Db, noticeId: string) {
    return (await sql`SELECT audit.id,audit.action,audit.from_status,audit.to_status,audit.metadata,audit.created_at,
      concat_ws(' ',actor.first_name,actor.last_name) AS actor_name,audit.recipient_id
      FROM school_notice_audits audit JOIN users actor ON actor.id=audit.actor_id
      WHERE audit.notice_id=${noticeId}::uuid ORDER BY audit.created_at DESC,audit.id DESC LIMIT 100`.execute(db)).rows;
  }

  private async notice(db: Db, id: string): Promise<NoticeRow> {
    const row = (await sql<NoticeRow>`SELECT * FROM school_notices WHERE id=${id}::uuid`.execute(db)).rows[0];
    if (!row) throw new NotFoundException("Notice not found.");
    return row;
  }

  private async lockNotice(db: Db, id: string): Promise<NoticeRow> {
    const row = (await sql<NoticeRow>`SELECT * FROM school_notices WHERE id=${id}::uuid FOR UPDATE`.execute(db)).rows[0];
    if (!row) throw new NotFoundException("Notice not found.");
    return row;
  }

  private async lockRecipient(db: Db, notice: NoticeRow, recipientId: string): Promise<RecipientRow> {
    const row = (await sql<RecipientRow>`SELECT * FROM school_notice_recipients
      WHERE id=${recipientId}::uuid AND notice_id=${notice.id}::uuid AND school_id=${notice.school_id}::uuid FOR UPDATE`.execute(db)).rows[0];
    if (!row) throw new NotFoundException("Notice recipient not found.");
    return row;
  }

  private assertRevision(actual: number, expected: number) {
    if (actual !== expected) throw new ConflictException("This notice has changed. Refresh before continuing.");
  }

  private hash(input: unknown) {
    return createHash("sha256").update(JSON.stringify(input)).digest("hex");
  }

  private async priorCommand<T>(db: Db, actorId: string, key: string, hash: string): Promise<T | null> {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`notice:${actorId}:${key}`},0))`.execute(db);
    const prior = (await sql<CommandRow>`SELECT request_hash,result FROM school_notice_commands
      WHERE actor_id=${actorId}::uuid AND idempotency_key=${key}::uuid`.execute(db)).rows[0];
    if (prior && prior.request_hash !== hash) throw new ConflictException("This operation ID was already used with different details.");
    return prior ? prior.result as T : null;
  }

  private async saveCommand(db: Db, notice: NoticeRow, actorId: string, key: string, hash: string, operation: string, result: unknown) {
    await sql`INSERT INTO school_notice_commands(school_id,actor_id,idempotency_key,request_hash,operation,notice_id,result)
      VALUES(${notice.school_id}::uuid,${actorId}::uuid,${key}::uuid,${hash},${operation},${notice.id}::uuid,${JSON.stringify(result)}::jsonb)`.execute(db);
  }

  private async recordAudit(db: Db, request: AuthenticatedRequest, notice: NoticeRow, action: string,
    fromStatus: string | null, toStatus: string, recipientId: string | null, metadata: Record<string, unknown>) {
    await sql`INSERT INTO school_notice_audits(school_id,notice_id,recipient_id,actor_id,action,from_status,to_status,metadata)
      VALUES(${notice.school_id}::uuid,${notice.id}::uuid,${recipientId}::uuid,${request.authUser.id}::uuid,
        ${action},${fromStatus},${toStatus},${JSON.stringify(metadata)}::jsonb)`.execute(db);
    await db.insertInto("audit_events").values({
      action: `notice.${action}`, actor_id: request.authUser.id, school_id: notice.school_id,
      target_type: recipientId ? "school_notice_recipient" : "school_notice", target_id: recipientId ?? notice.id,
      request_id: request.requestId, ip_hash: null, metadata: { notice_id: notice.id, ...metadata },
    }).execute();
  }

  private async emitNotice(db: Db, notice: NoticeRow, action: string, actorId: string) {
    const users = (await sql<{ user_id: string }>`SELECT DISTINCT user_id FROM school_notice_recipients
      WHERE notice_id=${notice.id}::uuid AND user_id IS NOT NULL
      UNION SELECT ${notice.created_by}::uuid
      UNION SELECT membership.user_id FROM school_memberships membership
        WHERE membership.school_id=${notice.school_id}::uuid AND membership.role='admin' AND membership.is_active`.execute(db)).rows.map((row) => row.user_id);
    await this.events.enqueueUserEvent(db, {
      schoolId: notice.school_id, eventType: "notice.updated", aggregateType: "school_notice", aggregateId: notice.id,
      audienceUserIds: users, idempotencyKey: `notice:${notice.id}:${action}:${notice.revision}:${actorId}`,
      payload: { notice_id: notice.id, action, notice_revision: notice.revision,
        refresh: ["attention", "notices", "requests", "workspace", "notifications", "parent.home", "teacher.home", "principal.home"] },
    });
  }

  private async emitRecipient(db: Db, notice: NoticeRow, recipient: RecipientRow, action: string, eventKey: string) {
    const users = (await sql<{ user_id: string }>`
      SELECT recipient.user_id FROM school_notice_recipients recipient
        WHERE recipient.id=${recipient.id}::uuid AND recipient.user_id IS NOT NULL
      UNION SELECT ${notice.created_by}::uuid
      UNION SELECT membership.user_id FROM school_memberships membership
        WHERE membership.school_id=${notice.school_id}::uuid AND membership.role='admin' AND membership.is_active
    `.execute(db)).rows.map((row) => row.user_id);
    await this.events.enqueueUserEvent(db, {
      schoolId: notice.school_id, eventType: "notice.updated", aggregateType: "school_notice", aggregateId: notice.id,
      audienceUserIds: users,
      idempotencyKey: `notice:${notice.id}:${action}:recipient:${recipient.id}:${eventKey}`,
      payload: { notice_id: notice.id, recipient_id: recipient.id, action,
        notice_revision: notice.revision, recipient_revision: recipient.revision,
        refresh: ["attention", "notices", "requests", "workspace", "notifications", "parent.home", "teacher.home", "principal.home"] },
    });
  }
}
