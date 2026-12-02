import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { AuthUser } from '../src/common/request.js';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { executionEnvironmentStorage } from '../src/campus-model-core/execution-time.runtime.js';
import type { DatabaseService } from '../src/database/database.service.js';
import type { LearningAssignmentContextService } from '../src/learning/learning-assignment-context.service.js';
import type { LearningAssignmentModelService } from '../src/learning/learning-assignment-model.service.js';
import { searchAssignmentReadinessContexts, type AssignmentContextReadiness } from '../src/learning/learning-assignment-readiness.js';
import { LearningAssignmentsService } from '../src/learning/learning-assignments.service.js';

const school = randomUUID(), user: AuthUser = {
  id: randomUUID(), role: 'staff', is_active: true, active_school_id: school,
  username: 'fixture-teacher', first_name: 'Fixture', last_name: 'Teacher', email: 'fixture@example.test',
};
function context(kind: AssignmentContextReadiness['kind'], label: string, rights: Partial<AssignmentContextReadiness> = {}): AssignmentContextReadiness {
  return { kind, id: randomUUID(), label, href: '/private/fixture-owner', can_manage: false, ...rights };
}
const algebra = context('offering', 'Algebra 12\u0000', { can_review: true });
const staffClass = context('class', 'Class 9A', { can_manage: true });
const academicPerson = context('person', 'My assignments');
const unauthorized = [
  context('offering', 'Algebra unavailable', { can_manage: true }),
  context('class', 'Class 0'),
  context('class', 'Invalid label identity', { can_manage: true, id: 'not-an-id' }),
];
const contexts = [staffClass, algebra, academicPerson, ...unauthorized];
const all = ['class', 'offering', 'person'] as const;

it('discovers authorized class, review-only offering and self contexts without routing or private work metadata', () => {
  expect(searchAssignmentReadinessContexts(contexts, 'show published assignments', all)).toEqual([
    { context: 'offering', context_id: algebra.id, label: 'Algebra 12' },
    { context: 'class', context_id: staffClass.id, label: 'Class 9A' },
    { context: 'person', context_id: academicPerson.id, label: 'My assignments' },
  ]);
  expect(searchAssignmentReadinessContexts(contexts, '', ['person'])).toEqual([
    { context: 'person', context_id: academicPerson.id, label: 'My assignments' },
  ]);
  expect(searchAssignmentReadinessContexts(contexts, 'my course assignments', ['person'])).toMatchObject([{ context_id: academicPerson.id }]);
  expect(searchAssignmentReadinessContexts(contexts, 'private fixture owner', all)).toEqual([]);
});

it('supports focused on-demand search, bounded deterministic results, and an exact context ID', () => {
  const names = Array.from({ length: 24 }, (_, index) => context('offering', 'Algebra ' + (index + 21), { can_publish: true }));
  const candidates = [staffClass, algebra, ...names, { ...algebra }];
  const matches = searchAssignmentReadinessContexts(candidates, 'please show assignments for Algebra 12', all);
  expect(matches).toHaveLength(12);
  expect(matches[0]).toEqual({ context: 'offering', context_id: algebra.id, label: 'Algebra 12' });
  expect(matches.filter(match => match.context_id === algebra.id)).toHaveLength(1);
  expect(matches.every(match => !('href' in match) && !('can_manage' in match))).toBe(true);
  expect(searchAssignmentReadinessContexts(candidates, names[23]!.id, all)).toMatchObject([{ context_id: names[23]!.id }]);
  expect(searchAssignmentReadinessContexts(candidates, names[23]!.id, ['class'])).toEqual([]);
});

it('reuses fresh Learning readiness and returns no contexts for an inactive actor or a different selected institution', async () => {
  const identityPort = { resolveAccountEndpoint: vi.fn(() => { throw new Error('A mismatched institution must not reach identity.'); }) };
  const model = { identityPort: () => identityPort } as unknown as LearningAssignmentModelService;
  const service = new LearningAssignmentsService({} as DatabaseService, {} as LearningAssignmentContextService, model);
  const { environment } = liveSessionExecutionEnvironment(randomUUID());
  if (!environment) throw new Error('Expected a selected live campus.');
  await expect(executionEnvironmentStorage.run(environment, () => service.discoverAssignmentContexts(user, 'Algebra', all))).resolves.toEqual([]);
  expect(identityPort.resolveAccountEndpoint).not.toHaveBeenCalled();

  const current = {
    contexts, can_setup: true, academic_person_id: academicPerson.id,
    operation: { actor_user_id: user.id, environment_namespace_id: `live:${school}` as const, evaluated_at: '2026-12-03T10:00:00Z',
      action: 'continue', state: 'draft', scope: { kind: 'assignment', id: randomUUID() }, source_revision: 2,
      requires_recheck: true, destination: '/private/fixture-draft' },
  } satisfies Awaited<ReturnType<LearningAssignmentsService['readiness']>>;
  const readiness = vi.spyOn(service, 'readiness').mockResolvedValue(current);
  await expect(service.discoverAssignmentContexts({ ...user, is_active: false }, '', all)).resolves.toEqual([]);
  await expect(service.discoverAssignmentContexts(user, 'Class 9A', [])).resolves.toEqual([]);
  expect(readiness).not.toHaveBeenCalled();
  await expect(service.discoverAssignmentContexts(user, 'Algebra', ['offering'])).resolves.toEqual([
    { context: 'offering', context_id: algebra.id, label: 'Algebra 12' },
  ]);
  expect(readiness).toHaveBeenCalledOnce();
  readiness.mockResolvedValueOnce({ ...current, contexts: [] });
  await expect(service.discoverAssignmentContexts(user, 'Algebra', ['offering'])).resolves.toEqual([]);
});
