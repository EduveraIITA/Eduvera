import type { WorkspaceUiControl, WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

const press = (control_id: string, label: string, effect: 'local_edit' | 'navigation'): WorkspaceUiControl => ({
  control_id, label, kind: 'button', action: 'press',
  definition: { effect, input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const choice = (control_id: string, label: string): WorkspaceUiControl => ({
  control_id, label, kind: 'select', action: 'set',
  definition: { effect: 'local_edit', input: 'workspace-ui.choice.v1', exposure: 'selected_value' },
});
const search = (control_id: string, label: string): WorkspaceUiControl => ({
  control_id, label, kind: 'text', action: 'set',
  definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' },
});
const rows = (control_id: string, label: string): WorkspaceUiControl => ({
  control_id, label, kind: 'row', action: 'press', numbered_max: 10,
  definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const observation = (control_id: string, label: string, kind: 'table' | 'dialog'): WorkspaceUiControl => ({
  control_id, label, kind, action: null,
  definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});

export function assessmentStaffBrowse(featureId: string, href: string, label: string, variant: 'manage' | 'assigned'): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId, label, href,
    description: 'Browse authorized assessments by status, search and page. Open and inspect an exact assessment without changing the result register.',
    definition: { id: 'assessment-staff-browse', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    navigation: 'managed', context: [], actions: ['open', 'inspect', 'act'],
    controls: [
      choice('assessment-status', 'Filter assessments'),
      press('toggle-assessment-search', 'Assessment search', 'local_edit'),
      search('assessment-search', 'Find an assessment'),
      press('previous-assessment-page', 'Previous assessment page', 'local_edit'),
      press('next-assessment-page', 'Next assessment page', 'local_edit'),
      rows('assessment-row', 'Assessment on this page'),
      observation('assessment-list', 'Assessments', 'table'),
      observation('assessment-detail', 'Assessment detail', 'dialog'),
      press('back-to-assessments', 'Back to assessments', 'navigation'),
    ],
    owning_read: { capability: 'workspace_assessments', scope: 'assigned' },
  };
}

export function assessmentFamilyBrowse(featureId: string, href: string, label: string, variant: 'self' | 'dependent'): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId, label, href,
    description: 'Browse published assessment results for the selected learner. Filter the visible list and open an exact assessment publication.',
    definition: { id: 'assessment-family-browse', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    navigation: 'managed', context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }], actions: ['open', 'inspect', 'act'],
    controls: [
      choice('result-year', 'Academic year'),
      choice('result-kind', 'Result type'),
      press('toggle-result-search', 'Result search', 'local_edit'),
      search('result-search', 'Find a result'),
      press('previous-result-page', 'Previous result page', 'local_edit'),
      press('next-result-page', 'Next result page', 'local_edit'),
      rows('published-assessment', 'Published assessment on this page'),
      observation('result-list', 'Published assessments', 'table'),
      observation('published-assessment-detail', 'Published assessment detail', 'dialog'),
      press('back-to-results', 'Back to results', 'navigation'),
    ],
    owning_read: { capability: 'workspace_family_assessment_results', scope: 'assigned' },
  };
}
