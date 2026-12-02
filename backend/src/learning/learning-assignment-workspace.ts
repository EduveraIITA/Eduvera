import { ForbiddenException } from "@nestjs/common";
import type { Transaction } from "kysely";
import { z } from "zod";
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, assertAssistantRunPolicy, assistantRunPolicy,
  matchesOriginalInteractiveClient, readAssistantPolicyHeader,
} from "../agent/assistant-execution-policy.js";
import { stableHash } from "../agent/gateway.js";
import { UI_ASSIGNMENT_WORK_HEADER, UI_CAPABILITY_PROTOCOL_HEADER } from "../agent/workspace-ui-capability-context.js";
import { WorkspaceUiJournal } from "../agent/workspace-ui-journal.js";
import { WORKSPACE_UI_BINDING_HEADER } from "../agent/workspace-ui-tools.js";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import type { AuthenticatedRequest } from "../common/request.js";
import type { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import {
  assignmentId, assistantAssignmentSubmit, assistantLearnerDraft,
  type AssignmentAssistantOutcome, type AssignmentAssistantScope, type AssignmentAssistantWork,
} from "./learning-assignment.contracts.js";

const stepReference = z.object({ thread_id: z.uuid(), run_id: z.uuid(), root_id: z.uuid(), call_id: z.uuid() }).strict();
const saveBody = assistantLearnerDraft.extend({ workspace_effect: stepReference });
const submitBody = assistantAssignmentSubmit.extend({ workspace_review: stepReference });

export function hasWorkspaceAssignmentWork(body: unknown): boolean {
  return !!body && typeof body === "object" && (Object.hasOwn(body, "workspace_effect") || Object.hasOwn(body, "workspace_review"));
}

export async function resolveWorkspaceAssignmentWork(db: DatabaseService, request: AuthenticatedRequest, id: string, learnerId: string,
  raw: unknown, kind: AssignmentAssistantWork["kind"], contextForLearner: () => Promise<AssignmentAssistantWork["context_kind"]>) {
  const { authUser, sessionHash } = request;
  const school = authUser.active_school_id;
  const namespaceId = request.executionEnvironmentView?.namespace_id ?? request.executionEnvironment?.namespace_id
    ?? (school ? `live:${school}` : "live:global");
  const transport = z.uuid().safeParse(request.headers[WORKSPACE_UI_BINDING_HEADER]);
  const policy = readAssistantPolicyHeader(request.headers[ASSISTANT_EXECUTION_POLICY_HEADER]);
  const runtime = executionEnvironmentStorage.getStore();
  if (!school || namespaceId !== `live:${school}` || !sessionHash || !transport.success || !policy?.grant_id ||
      request.headers[UI_CAPABILITY_PROTOCOL_HEADER] !== "2" || request.headers[UI_ASSIGNMENT_WORK_HEADER] !== "1" ||
      request.internalAgentDelegation || request.hostedCampusSimulator || request.publicDemo ||
      request.executionEnvironmentView?.mode === "simulation" || request.executionEnvironment?.kind === "simulation" ||
      runtime && (runtime.kind === "simulation" || runtime.namespace_id !== namespaceId)) {
    throw new ForbiddenException("This assignment action needs its original Live Interactive session.");
  }

  const assignment_id = assignmentId.parse(id), learner_id = assignmentId.parse(learnerId);
  const parsed = kind === "save_draft" ? (() => {
    const { workspace_effect: step, ...body } = saveBody.parse(raw);
    return { step, kind, body } as const;
  })() : (() => {
    const { workspace_review: step, ...body } = submitBody.parse(raw);
    return { step, kind, body } as const;
  })();
  const { step, ...command } = parsed;
  const { thread_id, run_id, root_id, call_id } = step;
  const original = await assistantRunPolicy(db, run_id);
  const host = request.host ?? request.headers.host ?? request.hostname;
  const origin = host && request.protocol ? `${request.protocol}://${host}` : host;
  const scope = { threadId: thread_id, actorId: authUser.id, institutionId: school, childId: original?.scope.childId ?? null,
    namespaceId, sessionHash, ...(origin ? { origin } : {}) };
  if (!matchesOriginalInteractiveClient(original, scope, policy)) {
    throw new ForbiddenException("This assignment action belongs to a different Assistant session or campus.");
  }

  const context_kind = await contextForLearner();
  if (context_kind === "class_term" && scope.childId !== null && scope.childId !== learner_id) {
    throw new ForbiddenException("This assignment action belongs to a different learner.");
  }
  const exactScope: AssignmentAssistantScope = { thread_id, actor_user_id: authUser.id, school_id: school, student_id: scope.childId };
  const work: AssignmentAssistantWork = { ...command, assignment_id, learner_id, context_kind };
  const journal = new WorkspaceUiJournal(db), reference = { rootId: root_id, binding: stableHash([sessionHash, transport.data]) };
  const retained = await journal.workspaceAssignmentWorkAdmission(reference, run_id, call_id, exactScope, work);
  if (!retained.outcome) await assertAssistantRunPolicy(db, run_id, "workspace_effect", { scope, reference: policy });
  return {
    work, outcome: retained.outcome,
    async consume(tx: Transaction<Database>, effect: (assertCurrent: () => Promise<unknown>) => Promise<AssignmentAssistantOutcome>) {
      await assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy, lock: true });
      return journal.consumeAssignmentWork(tx, reference, run_id, call_id, exactScope, work,
        () => effect(() => assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy })));
    },
  };
}
