import { ForbiddenException } from "@nestjs/common";
import type { Transaction } from "kysely";
import { z } from "zod";
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, assertAssistantRunPolicy, assistantRunPolicy,
  matchesOriginalInteractiveClient, readAssistantPolicyHeader,
} from "../agent/assistant-execution-policy.js";
import { stableHash } from "../agent/gateway.js";
import { UI_CAPABILITY_PROTOCOL_HEADER } from "../agent/workspace-ui-capability-context.js";
import {
  WorkspaceUiJournal, type WorkspaceReportReleaseReviewInput, type WorkspaceReportReleaseReviewOutcome,
} from "../agent/workspace-ui-journal.js";
import { WORKSPACE_UI_BINDING_HEADER } from "../agent/workspace-ui-tools.js";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import type { AuthenticatedRequest } from "../common/request.js";
import type { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";

export const reportBatchActionInput = z.object({
  expected_revision: z.coerce.number().int().positive(),
  note: z.string().trim().min(3, "Add a note for this action.").max(1000),
  idempotency_key: z.uuid().optional(),
});

const reviewBody = z.object({
  request_id: z.uuid(), expected_revision: z.number().int().positive(),
  note: reportBatchActionInput.shape.note,
  workspace_review: z.object({ thread_id: z.uuid(), run_id: z.uuid(), root_id: z.uuid(), call_id: z.uuid() }).strict(),
}).strict();

/** A partial claimed request cannot fall through to a manual release mutation. */
export function hasReportWorkspaceReview(body: unknown): boolean {
  return !!body && typeof body === "object" && (Object.hasOwn(body, "workspace_review") || Object.hasOwn(body, "request_id"));
}

export async function resolveReportWorkspaceReview(db: DatabaseService, request: AuthenticatedRequest, schoolId: string, batchId: string, body: unknown) {
  const intent = reviewBody.parse(body);
  const { authUser, sessionHash } = request;
  const namespaceId = request.executionEnvironmentView?.namespace_id ?? request.executionEnvironment?.namespace_id
    ?? (authUser.active_school_id ? `live:${authUser.active_school_id}` : "live:global");
  const transportBinding = z.uuid().safeParse(request.headers[WORKSPACE_UI_BINDING_HEADER]);
  const policy = readAssistantPolicyHeader(request.headers[ASSISTANT_EXECUTION_POLICY_HEADER]);
  const runtime = executionEnvironmentStorage.getStore();
  if (authUser.active_school_id !== schoolId || namespaceId !== `live:${schoolId}` || !sessionHash || !transportBinding.success || !policy?.grant_id ||
      request.headers[UI_CAPABILITY_PROTOCOL_HEADER] !== "2" || request.internalAgentDelegation || request.hostedCampusSimulator || request.publicDemo ||
      request.executionEnvironmentView?.mode === "simulation" || request.executionEnvironment?.kind === "simulation" ||
      runtime && (runtime.kind === "simulation" || runtime.namespace_id !== namespaceId)) {
    throw new ForbiddenException("The original Live Interactive review is required to review this report release.");
  }

  const { thread_id, run_id, root_id, call_id } = intent.workspace_review;
  const host = request.host ?? request.headers.host ?? request.hostname;
  const origin = host && request.protocol ? `${request.protocol}://${host}` : host;
  const scope = { threadId: thread_id, actorId: authUser.id, institutionId: schoolId, childId: null,
    namespaceId, sessionHash, ...(origin ? { origin } : {}) };
  const original = await assistantRunPolicy(db, run_id);
  if (!matchesOriginalInteractiveClient(original, scope, policy)) {
    throw new ForbiddenException("This release review belongs to a different Assistant session or campus.");
  }

  const exactScope = { thread_id, actor_user_id: authUser.id, school_id: schoolId, student_id: null };
  const input: WorkspaceReportReleaseReviewInput = {
    request_id: intent.request_id, batch_id: z.uuid().parse(batchId), expected_revision: intent.expected_revision, note: intent.note,
  };
  const journal = new WorkspaceUiJournal(db);
  const reference = { rootId: root_id, binding: stableHash([sessionHash, transportBinding.data]) };
  const retained = await journal.workspaceReportReleaseReviewAdmission(reference, run_id, call_id, exactScope, input);
  if (!retained.outcome) await assertAssistantRunPolicy(db, run_id, "workspace_effect", { scope, reference: policy });
  return {
    input,
    outcome: retained.outcome,
    async consume(tx: Transaction<Database>, review: (assertCurrent: () => Promise<unknown>) => Promise<WorkspaceReportReleaseReviewOutcome>) {
      await assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy, lock: true });
      return journal.consumeReportReleaseReview(tx, reference, run_id, call_id, exactScope, input,
        () => review(() => assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy })));
    },
  };
}
