import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { Transaction } from 'kysely';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANT_EXECUTION_POLICY_HEADER, assertAssistantRunPolicy } from '../src/agent/assistant-execution-policy.js';
import { stableHash } from '../src/agent/gateway.js';
import { UI_CAPABILITY_PROTOCOL_HEADER } from '../src/agent/workspace-ui-capability-context.js';
import { WorkspaceUiJournal } from '../src/agent/workspace-ui-journal.js';
import { WORKSPACE_UI_BINDING_HEADER } from '../src/agent/workspace-ui-tools.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { Database } from '../src/database/types.js';
import { resolveHomeworkWorkspaceAdmission } from '../src/school/homework-workspace-admission.js';
import type { SchoolEventService } from '../src/school/school-event.service.js';
import { SchoolController } from '../src/school/school.controller.js';
import type { SchoolService } from '../src/school/school.service.js';

vi.mock(import('../src/agent/assistant-execution-policy.js'), async importOriginal => ({
  ...await importOriginal(),
  assertAssistantRunPolicy: vi.fn(),
}));

const db = {} as DatabaseService;
const tx = {} as Transaction<Database>;
const policyCheck = vi.mocked(assertAssistantRunPolicy);
afterEach(() => {
  policyCheck.mockReset();
  vi.restoreAllMocks();
});

function fixture(completed: boolean) {
  const actor = randomUUID(), school = randomUUID(), student = randomUUID(), item = randomUUID(), sessionHash = randomUUID();
  const workspace_admission = { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() };
  const command = { command_id: randomUUID() };
  const binding = randomUUID();
  const policy = {
    version: '1', context_id: randomUUID(), revision: 1, client_id: randomUUID(), view_session: randomUUID(),
    generation: 1, grant_id: randomUUID(),
  };
  const request = {
    body: { ...(completed ? { student_id: student } : {}), workspace_admission, command },
    authUser: { id: actor, active_school_id: school },
    sessionHash, host: 'localhost:8080', protocol: 'http',
    headers: {
      [WORKSPACE_UI_BINDING_HEADER]: binding,
      [ASSISTANT_EXECUTION_POLICY_HEADER]: JSON.stringify(policy),
      [UI_CAPABILITY_PROTOCOL_HEADER]: '2',
    },
  } as unknown as AuthenticatedRequest;
  const exact = { thread_id: workspace_admission.thread_id, school_id: school, actor_user_id: actor, student_id: student,
    item_id: item, command_id: command.command_id, completed };
  const journalReference = { rootId: workspace_admission.root_id, binding: stableHash([sessionHash, binding]) };
  const scope = { threadId: workspace_admission.thread_id, actorId: actor, institutionId: school, childId: student,
    namespaceId: `live:${school}`, sessionHash, origin: 'http://localhost:8080' };
  return { request, exact, item, student, command, policy, workspace_admission, journalReference, scope };
}

describe('scoped homework completion ingress', () => {
  it.each([true, false])('resolves the exact owning request for completed=%s and locks policy before consuming it', async completed => {
    const f = fixture(completed);
    const expected = { completed: !completed, completion_revision: randomUUID() };
    const basis = vi.spyOn(WorkspaceUiJournal.prototype, 'homeworkAdmission').mockResolvedValue(expected);
    const consume = vi.spyOn(WorkspaceUiJournal.prototype, 'consumeHomeworkAdmission').mockResolvedValue();
    const { run_id, call_id } = f.workspace_admission;
    const result = await resolveHomeworkWorkspaceAdmission(db, f.request, f.item, completed, completed ? undefined : f.student);
    expect(result).toMatchObject({ studentId: f.student, command: f.command, admission: { expected } });
    expect(policyCheck).toHaveBeenNthCalledWith(1, db, run_id, 'workspace_effect', { scope: f.scope, reference: f.policy });
    expect(basis).toHaveBeenCalledWith(f.journalReference, run_id, call_id, f.exact);
    expect(consume).not.toHaveBeenCalled();

    const { school_id, actor_user_id, item_id, student_id, command_id } = f.exact;
    const owningRequest = { school_id, actor_user_id, item_id, student_id, command_id, completed };
    await result.admission.consume(tx, owningRequest);
    expect(policyCheck).toHaveBeenNthCalledWith(2, tx, run_id, 'workspace_effect', { scope: f.scope, reference: f.policy, lock: true });
    expect(consume).toHaveBeenCalledExactlyOnceWith(tx, f.journalReference, run_id, call_id, f.exact);
    expect(policyCheck.mock.invocationCallOrder[0]!).toBeLessThan(basis.mock.invocationCallOrder[0]!);
    expect(policyCheck.mock.invocationCallOrder[1]!).toBeLessThan(consume.mock.invocationCallOrder[0]!);
  });

  it('does not consume the admission if the mode is revoked after its preflight read', async () => {
    const f = fixture(true);
    vi.spyOn(WorkspaceUiJournal.prototype, 'homeworkAdmission').mockResolvedValue({ completed: false, completion_revision: null });
    const consume = vi.spyOn(WorkspaceUiJournal.prototype, 'consumeHomeworkAdmission');
    policyCheck.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Assistant mode has changed'));
    const { admission } = await resolveHomeworkWorkspaceAdmission(db, f.request, f.item, true);
    await expect(admission.consume(tx, f.exact)).rejects.toThrow('mode has changed');
    expect(consume).not.toHaveBeenCalled();
  });

  it('rejects invalid markers, unnegotiated clients and non-Live contexts before lookup', async () => {
    const f = fixture(true);
    const lookup = vi.spyOn(WorkspaceUiJournal.prototype, 'homeworkAdmission');
    for (const request of [
      { ...f.request, body: { student_id: f.student, command: f.command, workspace_admission: null } },
      { ...f.request, body: { student_id: f.student, command: f.command, workspace_admission: { ...f.workspace_admission, row: 'arbitrary' } } },
      { ...f.request, headers: { ...f.request.headers, [UI_CAPABILITY_PROTOCOL_HEADER]: '1' } },
      { ...f.request, headers: { ...f.request.headers, [WORKSPACE_UI_BINDING_HEADER]: undefined } },
      { ...f.request, headers: { ...f.request.headers, [ASSISTANT_EXECUTION_POLICY_HEADER]: '{' } },
      { ...f.request, publicDemo: true },
      { ...f.request, hostedCampusSimulator: true },
      { ...f.request, executionEnvironmentView: { namespace_id: 'simulation:other', mode: 'simulation' } },
    ]) {
      await expect(resolveHomeworkWorkspaceAdmission(db, request as AuthenticatedRequest, f.item, true)).rejects.toThrow();
    }
    const reopen = fixture(false);
    await expect(resolveHomeworkWorkspaceAdmission(db, reopen.request, reopen.item, false)).rejects.toThrow();
    expect(policyCheck).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('preserves manual controller dispatch and does not downgrade a malformed Assistant marker', async () => {
    const f = fixture(true);
    const manual = vi.fn();
    const scoped = vi.fn(resolveHomeworkWorkspaceAdmission);
    const school = {
      setHomeworkCompleted: manual,
      setWorkspaceHomeworkCompleted: (request: AuthenticatedRequest, item: string, completed: boolean, student?: string) =>
        scoped(db, request, item, completed, student),
    } as unknown as SchoolService;
    const controller = new SchoolController(school, {} as SchoolEventService);
    const complete = { ...f.request, body: { student_id: f.student, command: f.command } };
    const reopen = { ...f.request, body: { command: f.command } };
    await controller.completeHomework(complete, f.item);
    await controller.reopenHomework(reopen, f.item, f.student);
    expect(manual.mock.calls).toEqual([
      [f.request.authUser, f.item, f.student, true, f.command],
      [f.request.authUser, f.item, f.student, false, f.command],
    ]);
    expect(scoped).not.toHaveBeenCalled();
    const malformed = { ...f.request, body: { ...complete.body, workspace_admission: null } };
    await expect(controller.completeHomework(malformed, f.item)).rejects.toThrow();
    await expect(controller.reopenHomework({ ...reopen, body: { ...reopen.body, workspace_admission: null } }, f.item, f.student)).rejects.toThrow();
    expect(scoped).toHaveBeenCalledTimes(2);
    expect(manual).toHaveBeenCalledTimes(2);
  });
});
