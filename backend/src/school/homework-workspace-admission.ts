import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { ASSISTANT_EXECUTION_POLICY_HEADER, assertAssistantRunPolicy, readAssistantPolicyHeader } from '../agent/assistant-execution-policy.js';
import { stableHash } from '../agent/gateway.js';
import { UI_CAPABILITY_PROTOCOL_HEADER } from '../agent/workspace-ui-capability-context.js';
import { WorkspaceUiJournal, type WorkspaceHomeworkRequest } from '../agent/workspace-ui-journal.js';
import { WORKSPACE_UI_BINDING_HEADER } from '../agent/workspace-ui-tools.js';
import type { AuthenticatedRequest } from '../common/request.js';
import type { DatabaseService } from '../database/database.service.js';
import { practiceId } from './class-practice.contracts.js';
import type { HomeworkWorkspaceAdmission } from './class-practice.service.js';

const scopedBody = z.object({
  command: z.object({ command_id: practiceId }).strict(),
  workspace_admission: z.object({ thread_id: z.uuid(), run_id: z.uuid(), root_id: z.uuid(), call_id: z.uuid() }).strict(),
}).strict();
const completionBody = scopedBody.extend({ student_id: practiceId });

export function hasHomeworkWorkspaceAdmission(body: unknown): boolean {
  return !!body && typeof body === 'object' && Object.hasOwn(body, 'workspace_admission');
}

/** Bound ingress for the existing owning homework endpoints. Retained receipts use the read path. */
export async function resolveHomeworkWorkspaceAdmission(db: DatabaseService, request: AuthenticatedRequest, itemId: string,
  completed: boolean, queryStudentId?: string) {
  const body = completed ? completionBody.parse(request.body) : { ...scopedBody.parse(request.body), student_id: practiceId.parse(queryStudentId) };
  const { authUser, sessionHash } = request;
  const schoolId = authUser.active_school_id;
  const namespaceId = request.executionEnvironmentView?.namespace_id ?? request.executionEnvironment?.namespace_id
    ?? (schoolId ? `live:${schoolId}` : 'live:global');
  const clientBinding = z.uuid().safeParse(request.headers[WORKSPACE_UI_BINDING_HEADER]);
  const policy = readAssistantPolicyHeader(request.headers[ASSISTANT_EXECUTION_POLICY_HEADER]);
  if (!schoolId || namespaceId !== `live:${schoolId}` || !sessionHash || !clientBinding.success || !policy?.grant_id ||
      request.headers[UI_CAPABILITY_PROTOCOL_HEADER] !== '2' || request.internalAgentDelegation || request.hostedCampusSimulator ||
      request.publicDemo || request.executionEnvironmentView?.mode === 'simulation' || request.executionEnvironment?.kind === 'simulation') {
    throw new ForbiddenException('A current Live Interactive workspace admission is required for this homework action.');
  }

  const { thread_id, run_id, root_id, call_id } = body.workspace_admission;
  const host = request.host ?? request.headers.host ?? request.hostname;
  const origin = host && request.protocol ? `${request.protocol}://${host}` : host;
  const scope = { threadId: thread_id, actorId: authUser.id, institutionId: schoolId, childId: body.student_id, namespaceId,
    sessionHash, ...(origin ? { origin } : {}) };
  const reference = { rootId: root_id, binding: stableHash([sessionHash, clientBinding.data]) };
  const exact: WorkspaceHomeworkRequest = {
    thread_id, school_id: schoolId, actor_user_id: authUser.id, student_id: body.student_id,
    item_id: practiceId.parse(itemId), command_id: body.command.command_id, completed,
  };
  const journal = new WorkspaceUiJournal(db);
  await assertAssistantRunPolicy(db, run_id, 'workspace_effect', { scope, reference: policy });
  const expected = await journal.homeworkAdmission(reference, run_id, call_id, exact);
  const admission: HomeworkWorkspaceAdmission = {
    expected,
    async consume(tx, action) {
      await assertAssistantRunPolicy(tx, run_id, 'workspace_effect', { scope, reference: policy, lock: true });
      await journal.consumeHomeworkAdmission(tx, reference, run_id, call_id, { ...action, thread_id });
    },
  };
  return { studentId: body.student_id, command: body.command, admission };
}
