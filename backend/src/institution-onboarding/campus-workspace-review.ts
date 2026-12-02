import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import {
  ASSISTANT_EXECUTION_POLICY_HEADER, assertAssistantRunPolicy, assistantRunPolicy,
  matchesOriginalInteractiveClient, readAssistantPolicyHeader,
} from "../agent/assistant-execution-policy.js";
import { stableHash } from "../agent/gateway.js";
import { UI_CAPABILITY_PROTOCOL_HEADER } from "../agent/workspace-ui-capability-context.js";
import { WorkspaceUiJournal } from "../agent/workspace-ui-journal.js";
import { WORKSPACE_UI_BINDING_HEADER } from "../agent/workspace-ui-tools.js";
import type { AuthenticatedRequest } from "../common/request.js";
import type { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { effectiveSchoolAccess } from "../roles/authorization.js";
import type { SchoolService } from "../school/school.service.js";
import type { WorkspaceCreationReview } from "./progressive-workspace.provisioner.js";

export const createCampusWorkspaceInput = z.object({
  request_id: z.uuid(),
  name: z.string().trim().min(2).max(180),
}).strict();
const workspaceReviewReference = z.object({ thread_id: z.uuid(), run_id: z.uuid(), root_id: z.uuid(), call_id: z.uuid() }).strict();
export const scopedCampusWorkspaceInput = createCampusWorkspaceInput.extend({ workspace_review: workspaceReviewReference });

type CampusWorkspaceCreation = z.infer<typeof createCampusWorkspaceInput>;
export type CampusWorkspaceReviewAdmission = {
  expected: Readonly<CampusWorkspaceCreation>;
  consume(db: Transaction<Database>, request: Readonly<CampusWorkspaceCreation & {
    actor_user_id: string;
    active_school_id: string | null;
  }>, provision: (review: WorkspaceCreationReview) => Promise<string>): Promise<string>;
};

export function hasCampusWorkspaceReview(body: unknown): boolean {
  return !!body && typeof body === "object" && Object.hasOwn(body, "workspace_review");
}

/** Reserve Assistant-issued action IDs for the owning Interactive review path. */
export async function requireOrdinaryCampusRequest(db: Transaction<Database>, actorId: string, requestId: string) {
  const reserved = (await sql`SELECT 1 FROM agent_actions action
    JOIN agent_runs run ON run.id=action.run_id JOIN agent_threads thread ON thread.id=run.thread_id
    JOIN agent_run_execution_policies policy ON policy.run_id=run.id
    WHERE action.id=${requestId}::uuid AND action.capability='create_campus_workspace' AND thread.owner_id=${actorId}::uuid
      AND policy.snapshot->'policy'->>'mode'='interactive'`.execute(db)).rows[0];
  if (reserved) throw new ForbiddenException("Use the current campus review to confirm this Assistant request.");
}

/** An owning request may confirm only the retained current Interactive campus review. */
export async function resolveCampusWorkspaceReview(db: DatabaseService, request: AuthenticatedRequest,
  intent: CampusWorkspaceCreation, claim: z.infer<typeof workspaceReviewReference>, school?: SchoolService):
  Promise<{ schoolId: string } | { admission: CampusWorkspaceReviewAdmission }> {
  const { authUser, sessionHash } = request;
  const schoolId = authUser.active_school_id;
  const namespaceId = request.executionEnvironmentView?.namespace_id ?? request.executionEnvironment?.namespace_id
    ?? (schoolId ? `live:${schoolId}` : "live:global");
  const binding = z.uuid().safeParse(request.headers[WORKSPACE_UI_BINDING_HEADER]);
  const policy = readAssistantPolicyHeader(request.headers[ASSISTANT_EXECUTION_POLICY_HEADER]);
  if (!schoolId || namespaceId !== `live:${schoolId}` || !sessionHash || !binding.success || !policy?.grant_id ||
      request.headers[UI_CAPABILITY_PROTOCOL_HEADER] !== "2" || request.internalAgentDelegation || request.hostedCampusSimulator ||
      request.publicDemo || request.executionEnvironmentView?.mode === "simulation" || request.executionEnvironment?.kind === "simulation") {
    throw new ForbiddenException("The original Live Interactive review is required to create this campus.");
  }

  const { thread_id, run_id, root_id, call_id } = claim;
  const original = await assistantRunPolicy(db, run_id);
  const learner = original?.scope.childId ?? null;
  const host = request.host ?? request.headers.host ?? request.hostname;
  const origin = host && request.protocol ? `${request.protocol}://${host}` : host;
  const scope = { threadId: thread_id, actorId: authUser.id, institutionId: schoolId, childId: learner, namespaceId,
    sessionHash, ...(origin ? { origin } : {}) };
  if (!matchesOriginalInteractiveClient(original, scope, policy)) {
    throw new ForbiddenException("This campus review belongs to a different Assistant session.");
  }
  const exactScope = { thread_id, actor_user_id: authUser.id, school_id: schoolId, student_id: learner };
  const reference = { rootId: root_id, binding: stableHash([sessionHash, binding.data]) };
  const journal = new WorkspaceUiJournal(db);
  const accepted = await journal.workspaceCampusReviewAdmission(reference, run_id, call_id, exactScope, intent);
  if (accepted.schoolId) return { schoolId: accepted.schoolId };

  await assertAssistantRunPolicy(db, run_id, "workspace_effect", { scope, reference: policy });
  return { admission: {
    expected: intent,
    async consume(tx, action, provision) {
      if (action.actor_user_id !== exactScope.actor_user_id || action.active_school_id !== exactScope.school_id) {
        throw new ForbiddenException("The selected account or campus changed after review.");
      }
      await assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy, lock: true });
      return journal.consumeCampusReview(tx, reference, run_id, call_id, exactScope, intent, expectedCapacity => provision({
        expectedCapacity,
        async assertCurrent() {
          const thread = (await sql<{ portal: string; account_role: string }>`SELECT thread.portal,account.role AS account_role
            FROM agent_threads thread JOIN users account ON account.id=thread.owner_id
            WHERE thread.id=${thread_id}::uuid AND NOT thread.archived AND thread.owner_id=${authUser.id}::uuid
              AND thread.school_id=${schoolId}::uuid AND thread.student_id IS NOT DISTINCT FROM ${learner}::uuid`.execute(tx)).rows[0];
          if (!thread) throw new NotFoundException("The campus review conversation is unavailable.");
          const access = await effectiveSchoolAccess(tx, authUser.id, schoolId, "ai.use", true);
          if (access.role === "staff" && !access.sources.some(source => source.permission === "ai.use") ||
              thread.portal === "principal" && access.role !== "admin" ||
              thread.portal === "teacher" && !["admin", "staff"].includes(access.role)) {
            throw new ForbiddenException("Your current campus access no longer permits this Assistant review.");
          }
          if (thread.portal === "parent" || thread.portal === "student") {
            if (thread.account_role !== thread.portal || !learner || !school) throw new ForbiddenException("This review belongs to another learner view.");
            await school.studentForUser(authUser, learner, tx);
          }
          // The capacity lock may have delayed this write past the grant expiry.
          await assertAssistantRunPolicy(tx, run_id, "workspace_effect", { scope, reference: policy });
        },
      }));
    },
  } };
}
