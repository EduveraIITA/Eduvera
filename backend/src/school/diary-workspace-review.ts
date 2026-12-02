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
  WorkspaceUiJournal, type WorkspaceDiaryAcknowledgementBasis, type WorkspaceDiaryAcknowledgementProof,
} from "../agent/workspace-ui-journal.js";
import { WORKSPACE_UI_BINDING_HEADER } from "../agent/workspace-ui-tools.js";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import type { AuthenticatedRequest } from "../common/request.js";
import type { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";

const reviewBody = z.object({
  request_id: z.uuid(), student_id: z.uuid(),
  workspace_review: z.object({ thread_id: z.uuid(), run_id: z.uuid(), root_id: z.uuid(), call_id: z.uuid() }).strict(),
}).strict();

/** A partial reviewed request must never fall through to an ordinary acknowledgement. */
export function hasDiaryWorkspaceReview(body: unknown): boolean {
  return !!body && typeof body === "object" && (Object.hasOwn(body, "workspace_review") || Object.hasOwn(body, "request_id"));
}

export async function resolveDiaryWorkspaceReview(db: DatabaseService, request: AuthenticatedRequest, itemId: string) {
  const intent = reviewBody.parse(request.body);
  const { authUser, sessionHash } = request;
  const schoolId = authUser.active_school_id;
  const namespaceId = request.executionEnvironmentView?.namespace_id ?? request.executionEnvironment?.namespace_id
    ?? (schoolId ? `live:${schoolId}` : "live:global");
  const binding = z.uuid().safeParse(request.headers[WORKSPACE_UI_BINDING_HEADER]);
  const policy = readAssistantPolicyHeader(request.headers[ASSISTANT_EXECUTION_POLICY_HEADER]);
  if (!schoolId || namespaceId !== `live:${schoolId}` || !sessionHash || !binding.success || !policy?.grant_id ||
      request.headers[UI_CAPABILITY_PROTOCOL_HEADER] !== "2" || request.internalAgentDelegation || request.hostedCampusSimulator || request.publicDemo ||
      request.executionEnvironmentView?.mode === "simulation" || request.executionEnvironment?.kind === "simulation" ||
      executionEnvironmentStorage.getStore()?.kind === "simulation") {
    throw new ForbiddenException("The original Live Interactive review is required to acknowledge this Diary item.");
  }

  const { thread_id, run_id, root_id, call_id } = intent.workspace_review;
  const host = request.host ?? request.headers.host ?? request.hostname;
  const origin = host && request.protocol ? `${request.protocol}://${host}` : host;
  const scope = { threadId: thread_id, actorId: authUser.id, institutionId: schoolId, childId: intent.student_id,
    namespaceId, sessionHash, ...(origin ? { origin } : {}) };
  const original = await assistantRunPolicy(db, run_id);
  if (!matchesOriginalInteractiveClient(original, scope, policy)) {
    throw new ForbiddenException("This acknowledgement review belongs to a different Assistant session or learner.");
  }

  const exactScope = { thread_id, actor_user_id: authUser.id, school_id: schoolId, student_id: intent.student_id };
  const input = { request_id: intent.request_id, item_id: z.uuid().parse(itemId) };
  const journal = new WorkspaceUiJournal(db);
  const reference = { rootId: root_id, binding: stableHash([sessionHash, binding.data]) };
  const retained = await journal.workspaceDiaryAcknowledgementReviewAdmission(reference, run_id, call_id, exactScope, input);
  if (!retained.acknowledgement_id) await assertAssistantRunPolicy(db, run_id, "workspace_effect", { scope, reference: policy });
  return {
    studentId: intent.student_id,
    acknowledgementId: retained.acknowledgement_id,
    async consume(tx: Transaction<Database>, acknowledge: (expected: WorkspaceDiaryAcknowledgementBasis,
      assertCurrent: () => Promise<unknown>) => Promise<WorkspaceDiaryAcknowledgementProof>) {
      await assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy, lock: true });
      return journal.consumeDiaryAcknowledgementReview(tx, reference, run_id, call_id, exactScope, input,
        (expected) => acknowledge(expected, () => assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy })));
    },
  };
}
