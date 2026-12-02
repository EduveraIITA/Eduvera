import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { liveSessionExecutionEnvironment } from '../src/auth/session-execution-environment.js';
import { ResponsibilityProjectionService } from '../src/campus-model-core/responsibility-projection.service.js';
import type { AuthenticatedRequest, AuthUser } from '../src/common/request.js';
import { DatabaseService } from '../src/database/database.service.js';
import { ScopedExecutionClock, SystemWallClock } from '../src/database/execution-clock.runtime.js';
import { ExecutionDataPlaneScope } from '../src/database/execution-data-plane.js';
import { resolveWorkspaceUiFeature, workspaceUiControlSupported, workspaceUiFeatureMatchesAgentContext, workspaceUiFeatureOpenMatchesHref, workspaceUiObservationReadInput, WORKSPACE_UI_ACADEMIC_STAFF_HEADER } from '../src/workspace/workspace-ui-discovery.js';
import { WorkspaceRepository } from '../src/workspace/workspace.repository.js';
import { WorkspaceService } from '../src/workspace/workspace.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const enabled = process.env.TEST_DATABASE_ISOLATED === 'true';
if (enabled) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

it.skipIf(!enabled)('discovers the default assigned Timetable and the exact authorized Diary relationships', async () => {
  const db = new DatabaseService();
  try {
    const { core, guardian, learner, secondLearner, owner, schoolId } = await createClassPracticeFixture(db);
    const executionScope = new ExecutionDataPlaneScope();
    const clock = new ScopedExecutionClock(executionScope, new SystemWallClock());
    const workspace = new WorkspaceService(new WorkspaceRepository(db, new ResponsibilityProjectionService(core, executionScope)), clock);
    const { view, environment } = liveSessionExecutionEnvironment(schoolId);
    const request = (authUser: AuthUser) => ({ authUser, headers: { [WORKSPACE_UI_ACADEMIC_STAFF_HEADER]: '1' }, executionEnvironment: environment, executionEnvironmentView: view } as unknown as AuthenticatedRequest);

    const ownerManifest = await workspace.manifest(owner, environment, view, false, true);
    const ownerSchedule = ownerManifest.areas.find(area => area.key === 'timetable')?.surfaces.find(surface => surface.key === 'schedule');
    expect(ownerSchedule?.href).toBe('/areas/timetable/schedule');
    const ownerCatalog = await workspace.uiFeatures(request(owner));
    expect(ownerManifest.ui_features).toEqual(ownerCatalog);
    expect(resolveWorkspaceUiFeature(ownerCatalog, 'timetable.schedule')).toMatchObject({
      href: ownerSchedule?.href,
      authorization: { source: 'workspace_surface', capability_keys: ownerSchedule?.capabilities, scope_kinds: ['institution'] },
    });

    const compatible = await workspace.uiFeatures({ ...request(owner), headers: {} });
    expect(resolveWorkspaceUiFeature(compatible, 'assessments.manage')).toMatchObject({ navigation: 'manifest', controls: [] });
    const assessment = resolveWorkspaceUiFeature(ownerCatalog, 'assessments.manage')!;
    expect(assessment).toMatchObject({ navigation: 'managed', definition: { variant: 'manage' },
      owning_read: { capability: 'workspace_assessments' } });
    expect(workspaceUiFeatureOpenMatchesHref(assessment, '/areas/assessments/manage')).toBe(true);
    const detailId = randomUUID(), detail = { feature: assessment.feature_id, title: 'Assessment',
      revision: randomUUID(), controls: [], href: `${assessment.href}?assessment=${detailId}&projection_only=1` };
    expect(workspaceUiObservationReadInput(assessment, detail)).toEqual({ id: detailId });
    expect(workspaceUiFeatureOpenMatchesHref(assessment, detail.href)).toBe(false);
    expect(workspaceUiObservationReadInput(assessment, { ...detail, href: detail.href.replace('&projection_only=1', '') })).toBeUndefined();
    expect(workspaceUiObservationReadInput(assessment, { ...detail, href: detail.href.replace('/manage', '/assigned') })).toBeUndefined();

    const guardianManifest = await workspace.manifest(guardian, environment, view, false, true);
    expect(guardianManifest.areas.find(area => area.key === 'timetable')?.surfaces.some(surface => surface.key.startsWith('schedule:dependent:'))).toBe(true);
    const guardianCatalog = await workspace.uiFeatures(request(guardian));
    expect(resolveWorkspaceUiFeature(guardianCatalog, 'timetable.schedule')).toBeUndefined();

    expect(resolveWorkspaceUiFeature(guardianCatalog, 'assessments.manage')).toBeUndefined();
    const result = guardianCatalog.features.find(feature => feature.definition?.id === 'assessment-family-browse')!;
    expect(result).toMatchObject({ navigation: 'managed', definition: { variant: 'dependent' },
      owning_read: { capability: 'workspace_family_assessment_results' } });
    expect(workspaceUiFeatureMatchesAgentContext(result, secondLearner.id)).toBe(false);
    const releaseId = randomUUID(), resultObservation = { feature: result.feature_id, title: 'Published assessment',
      revision: randomUUID(), controls: [], href: `${result.href}&assessment_id=${detailId}&publication_id=${releaseId}` };
    expect(workspaceUiObservationReadInput(result, resultObservation)).toEqual({ id: detailId, publication_id: releaseId });
    for (const href of [
      resultObservation.href.replace(learner.id, secondLearner.id),
      resultObservation.href.replace('scope=dependent', 'scope=self'),
      resultObservation.href.replace(`&publication_id=${releaseId}`, ''),
      `${resultObservation.href}&report_batch_id=${releaseId}`,
    ]) expect(workspaceUiObservationReadInput(result, { ...resultObservation, href })).toBeUndefined();

    const diary = guardianCatalog.features.find(feature => feature.definition?.id === 'diary-relationship')!;
    expect(diary).toMatchObject({ navigation: 'managed', definition: { variant: 'dependent' }, owning_read: { capability: 'workspace_family_diary' } });
    expect(diary.href).toBe(`/areas/messages/diary?scope=dependent&student_id=${learner.id}`);
    expect(workspaceUiFeatureMatchesAgentContext(diary, learner.id)).toBe(true);
    expect(workspaceUiFeatureMatchesAgentContext(diary, secondLearner.id)).toBe(false);
    expect(workspaceUiControlSupported(diary, 'report-completed')).toBe(false);
    expect(workspaceUiControlSupported(diary, 'diary-item-1')).toBe(true);
    expect(workspaceUiControlSupported(diary, 'diary-item-16')).toBe(false);
    const item = randomUUID(), href = `${diary.href}&diary_item=${item}`;
    const observation = { feature: diary.feature_id, href, title: 'Diary', controls: [], revision: randomUUID() };
    expect(workspaceUiFeatureOpenMatchesHref(diary, href)).toBe(false);
    expect(workspaceUiObservationReadInput(diary, observation)).toEqual({ diary_item: item });
    expect(workspaceUiObservationReadInput(diary, { ...observation, href: href.replace(learner.id, secondLearner.id) })).toBeUndefined();

    const learnerCatalog = await workspace.uiFeatures(request(learner.actor));
    expect(learnerCatalog.features.find(feature => feature.definition?.id === 'diary-relationship')).toMatchObject({
      definition: { variant: 'self' }, href: `/areas/messages/diary?scope=self&student_id=${learner.id}`,
    });
  } finally {
    await db.destroy();
  }
});
