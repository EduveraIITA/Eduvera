import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { expect, it } from 'vitest';
import { AuditService } from '../src/common/audit.service.js';
import type { AuthenticatedRequest } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { InstitutionOnboardingController } from '../src/institution-onboarding/institution-onboarding.controller.js';
import { InstitutionOnboardingService } from '../src/institution-onboarding/institution-onboarding.service.js';
import { ProgressiveWorkspaceProvisioner } from '../src/institution-onboarding/progressive-workspace.provisioner.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

it.skipIf(!isolated)('retains one exact campus creation and rejects retired review identifiers', async () => {
  const db = new DatabaseService();
  try {
    const { owner, schoolId, core } = await createClassPracticeFixture(db);
    const provisioner = new ProgressiveWorkspaceProvisioner(core);
    const onboarding = new InstitutionOnboardingService(db, new AuditService(db), provisioner, core);
    const controller = new InstitutionOnboardingController(onboarding);
    const request = { authUser: owner } as AuthenticatedRequest;
    const baseline = await onboarding.workspaceCapacity(owner, request);
    const retired = { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() };
    const stale = { request_id: randomUUID(), name: 'Unsubmitted older review' };
    const stepId = randomUUID();
    await sql`INSERT INTO agent_threads(id,owner_id,school_id,portal)
      VALUES(${retired.thread_id}::uuid,${owner.id}::uuid,${schoolId}::uuid,'principal')`.execute(db);
    await sql`INSERT INTO agent_runs(id,thread_id,client_id,question,status,provider,model)
      VALUES(${retired.run_id}::uuid,${retired.thread_id}::uuid,${randomUUID()}::uuid,'Earlier campus review','confirmation','mock','fixture')`.execute(db);
    await sql`INSERT INTO agent_tool_steps(id,run_id,capability,kind,input,result)
      VALUES(${stepId}::uuid,${retired.run_id}::uuid,'campus_workspace_capacity','read','{}','{}')`.execute(db);
    await sql`INSERT INTO agent_actions(id,run_id,capability,input,basis_step_id)
      VALUES(${stale.request_id}::uuid,${retired.run_id}::uuid,'create_campus_workspace','{}',${stepId}::uuid)`.execute(db);
    await sql`INSERT INTO agent_run_execution_policies(run_id,snapshot)
      VALUES(${retired.run_id}::uuid,'{"policy":{"mode":"interactive"}}')`.execute(db);

    await expect(controller.createWorkspace({ ...request, body: { ...stale, workspace_review: retired } })).rejects.toThrow();
    await expect(controller.createWorkspace({ ...request, body: stale })).rejects.toThrow(/no longer available/i);
    expect(await onboarding.workspaceCapacity(owner, request)).toEqual(baseline);

    const body = { request_id: randomUUID(), name: 'Exact current campus' };
    const create = () => controller.createWorkspace({ ...request, body });
    const [created, retry] = await Promise.all([create(), create()]);
    expect(created).toEqual(retry);
    await expect(controller.createWorkspace({ ...request, body: { ...body, name: 'Changed name' } })).rejects.toThrow(/different name/i);
    await expect(controller.createWorkspace({ ...request, body, executionEnvironmentView: { mode: 'simulation' } } as AuthenticatedRequest))
      .rejects.toThrow(/continues in Live/i);
    const available = await onboarding.workspaceCapacity(owner, request);
    expect(available).toEqual({ ...baseline, count: baseline.count + 1 });
  } finally {
    await db.destroy();
  }
});
