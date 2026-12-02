import { z } from 'zod';
import type { WorkspaceSetupLink } from '../workspace.contracts.js';
import type { WorkspaceUiControl, WorkspaceUiFeatureDefinition } from '../../../../packages/contracts/src/workspace-ui.js';

const button = (control_id: string, label: string, effect: 'local_edit' | 'navigation'): WorkspaceUiControl => ({
  control_id, label, kind: 'button', action: 'press',
  definition: { effect, input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const select = (control_id: string, label: string, effect: 'local_edit' | 'navigation'): WorkspaceUiControl => ({
  control_id, label, kind: 'select', action: 'set',
  definition: { effect, input: 'workspace-ui.choice.v1', exposure: 'selected_value' },
});
const rows = (control_id: string, label: string, numbered_max: number): WorkspaceUiControl => ({
  control_id, label, kind: 'row', action: 'press', numbered_max,
  definition: { effect: 'navigation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});
const observation = (control_id: string, label: string, kind: 'table' | 'dialog'): WorkspaceUiControl => ({
  control_id, label, kind, action: null,
  definition: { effect: 'observation', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' },
});

export function staffReportReleases(featureId: string, href: string, label: string): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId, label, href,
    description: 'Browse authorized report releases by status or page and open an exact release for inspection.',
    definition: { id: 'report-staff-releases', revision: 1, variant: 'releases', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    owner_route: { version: 1, selectors: [
      { key: 'status', format: 'choice', choices: ['all','draft','reviewed','published','cancelled'] },
      { key: 'view', format: 'choice', choices: ['releases'] }, { key:'release_page', format:'page' }, { key:'batch', format:'uuid' },
    ] },
    navigation: 'managed', context: [], actions: ['open', 'inspect', 'act'],
    controls: [
      select('release-status', 'Release status', 'navigation'),
      button('previous-release-page', 'Previous release page', 'local_edit'),
      button('next-release-page', 'Next release page', 'local_edit'),
      rows('release-row', 'Report release on this page', 8),
      observation('release-list', 'Report releases', 'table'),
      observation('release-detail', 'Report release detail', 'dialog'),
      button('back-to-releases', 'Back to reports', 'navigation'),
      { control_id:'release-review-note', label:'Required review or publication note', kind:'text', action:'set',
        definition:{ effect:'local_edit', input:'workspace-ui.bounded-text.v1', exposure:'local_only' } },
      { control_id:'review-report-release', label:'Review batch', kind:'button', action:'press',
        definition:{ effect:'review_request', capability:'review_report_cards', input:'workspace-ui.no-input.v1', exposure:'safe_summary' } },
    ],
    owning_read: { capability: 'workspace_report_releases', scope: 'assigned' },
  };
}

export function familyReportReleases(featureId: string, href: string, label: string, variant: 'self' | 'dependent'): WorkspaceUiFeatureDefinition {
  return {
    feature_id: featureId, label, href,
    description: 'Browse published progress and term reports for the selected learner. Open an exact published report.',
    definition: { id: 'report-family-progress', revision: 1, variant, coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    owner_route: { version:1, selectors: [
      { key:'report_batch_id', format:'uuid' }, { key:'result_year', format:'period' }, { key:'result_page', format:'page' },
      { key:'result_kind', format:'choice', choices:['all','term'] },
    ] },
    navigation: 'managed', context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }], actions: ['open', 'inspect', 'act'],
    controls: [
      select('result-year', 'Academic year', 'local_edit'),
      select('result-kind', 'Result type', 'local_edit'),
      button('toggle-result-search', 'Search', 'local_edit'),
      { control_id: 'result-search', label: 'Find a result', kind: 'text', action: 'set',
        definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' } },
      button('previous-result-page', 'Previous result page', 'local_edit'),
      button('next-result-page', 'Next result page', 'local_edit'),
      rows('term-report', 'Published term report on this page', 10),
      observation('term-report-list', 'Published term reports', 'table'),
      observation('term-report-detail', 'Published term report detail', 'dialog'),
      button('back-to-results', 'Back to results', 'navigation'),
    ],
    owning_read: { capability: 'workspace_family_report_releases', scope: 'assigned' },
  };
}

export function contributedReportBrowse(featureId: string, surface: WorkspaceSetupLink) {
  if (surface.key === 'remarks' && surface.href === '/areas/reports/remarks' &&
      surface.capabilities?.includes('reports.comment') && surface.scopes?.some(scope => scope.kind === 'class' || scope.kind === 'institution')) {
    return staffReportReleases(featureId, surface.href, surface.label);
  }
  const match = /^progress:(self|dependent):([a-f0-9-]+)$/iu.exec(surface.key);
  if (!match || !z.uuid().safeParse(match[2]).success) return;
  const scope = match[1] === 'self' ? 'self' : 'dependent';
  if (surface.href === `/areas/reports/progress?${new URLSearchParams({ scope, student_id: match[2]! }).toString()}` &&
      surface.scopes?.some(value => value.kind === scope && value.id === match[2])) {
    return familyReportReleases(featureId, surface.href, surface.label, scope);
  }
}

export function workspaceReportReadInput(params: URLSearchParams, family: boolean): Record<string, string> {
  const id = params.get(family ? 'report_batch_id' : 'batch');
  return id ? { id } : {};
}
