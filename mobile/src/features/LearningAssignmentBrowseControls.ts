import type { WorkspaceUiFeature } from '../../../packages/contracts/src/workspace-ui';
import { workspaceUiDeclaredOwnerMatchesHref } from '../../../packages/contracts/src/workspace-ui-navigation';
import type { AssignmentClassDetail, AssignmentItem, AssignmentList, AssignmentWork } from '../../../packages/contracts/src/wire/features/learning/assignmentApi';
import { sameCampusHref } from '../lib/back-policy';
import { workspaceUiPress } from '../lib/workspace-ui-controls';

export const assignmentBrowsePageLimit = 10_000;
export type AssignmentBrowseScope = 'class' | 'offering' | 'self' | 'dependent' | 'person';

export function isAssignmentBrowseScope(scope: string): scope is AssignmentBrowseScope {
  return scope === 'class' || scope === 'offering' || scope === 'self' || scope === 'dependent' || scope === 'person';
}

export function publishedAssignmentMatches(item: AssignmentItem, scope: AssignmentBrowseScope, school: string, identity: string): boolean {
  if (item.school_id !== school || item.state !== 'published' || !Number.isSafeInteger(item.revision) || item.revision < 1) return false;
  if (scope === 'offering' || scope === 'person') return item.context_kind === 'learning_offering' &&
    (scope === 'offering' ? item.offering_id === identity : !!item.offering_id) && item.class_section_id === null;
  if (item.context_kind && item.context_kind !== 'class_term' || item.offering_id) return false;
  return scope === 'class' ? item.class_section_id === identity : !!item.class_section_id;
}

export function assignmentBrowseListMatches(list: AssignmentList | undefined, scope: AssignmentBrowseScope, identity: string, page: number): list is AssignmentList {
  if (!list || list.page !== page || !Array.isArray(list.items) || list.items.length > 10 || typeof list.has_more !== 'boolean') return false;
  if (scope === 'class') return list.context === 'class' && list.class_section?.id === identity;
  if (scope === 'offering') return list.context === 'offering' && list.offering?.id === identity;
  if (scope === 'person') return list.context === 'learner' && list.student === null &&
    list.learner?.id === identity && list.learner.person_id === identity && !list.can_create;
  return list.context === 'learner' && list.student?.id === identity && !list.can_create;
}

export function assignmentBrowseDetailMatches(detail: AssignmentClassDetail | AssignmentWork | undefined, scope: AssignmentBrowseScope,
  school: string, identity: string, id: string, page: number): boolean {
  if (!detail?.item || detail.item.id !== id || !publishedAssignmentMatches(detail.item, scope, school, identity)) return false;
  if (scope === 'class' || scope === 'offering') return detail.context === scope && 'progress' in detail && !!detail.progress && detail.progress.page === page &&
    typeof detail.progress.has_more === 'boolean' &&
    [detail.progress.total, detail.progress.submitted, detail.progress.needs_review].every(value => Number.isSafeInteger(value) && value >= 0) &&
    detail.progress.needs_review <= detail.progress.submitted && detail.progress.submitted <= detail.progress.total;
  if (page !== 1 || detail.context !== 'learner' || !('student' in detail) || detail.learner?.id !== identity || detail.can_review) return false;
  if (scope === 'person') return detail.student === null && detail.learner.person_id === identity;
  if (detail.student?.id !== identity) return false;
  return scope === 'self' || detail.draft === null && Array.isArray(detail.files) && detail.files.length === 0 && !detail.can_write;
}

export function assignmentBrowsePageControls(feature: WorkspaceUiFeature, page: number, hasMore: boolean,
  destinationFor: (page: number) => string, observation: 'assignment-list' | 'assignment-detail') {
  if (page <= 1 && !hasMore) return [];
  return ([['previous', -1, page > 1], ['next', 1, hasMore && page < assignmentBrowsePageLimit]] as const).map(([direction, delta, enabled]) => {
    const destination = destinationFor(page + delta);
    return workspaceUiPress({ id: `assignment-${direction}-page`, label: direction === 'previous' ? 'Previous page' : 'Next page',
      enabled: enabled && workspaceUiDeclaredOwnerMatchesHref(feature, destination), acceptsDestination: next => sameCampusHref(next, destination),
      onPress: ({ navigate }) => navigate(destination), verify: next => sameCampusHref(next.href, destination) && next.controls.some(control => control.id === observation) });
  });
}

export function assignmentBrowseBack(destination: string, sourceKey: string, enabled = true) {
  return workspaceUiPress({ id: 'assignment-back', label: 'Back to assignments', sourceKey, enabled,
    acceptsDestination: next => sameCampusHref(next, destination), onPress: ({ navigate }) => navigate(destination),
    verify: next => sameCampusHref(next.href, destination) && next.controls.some(control => control.id === 'assignment-list') });
}
