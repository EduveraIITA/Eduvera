import type { StaffProjectionFeature } from '../../../packages/contracts/src/staff-workspace-ui-navigation';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import { useWorkspaceUiSurface } from '../ui/WorkspaceUiProvider';

export const staffLeaveViews = [{ value: 'pending', label: 'Pending review' }, { value: 'past', label: 'Past requests' }];
export type StaffLeaveView = 'pending' | 'past';

type StaffBrowseArguments = {
  feature?: StaffProjectionFeature;
  href: string;
  state: 'ready' | 'loading' | 'blocked';
  enabled: boolean;
  table: { id: 'assignments' | 'requests'; label: string; count: number; capped?: boolean };
  records: readonly { id: string; revision: number; status: string }[];
  page: number;
  pages: number;
  onPage(value: number): void;
  history?: { view: StaffLeaveView; onChange(view: StaffLeaveView): void };
  assignedAccessCount?: number;
};

/** Bind the rendered view and pager without exposing row identity or private text. */
export function useStaffBrowseControls({ feature, href, state, enabled, table, records, page, pages, onPage, history, assignedAccessCount }: StaffBrowseArguments) {
  const summary = (target: number) => `${table.count} ${table.label.toLowerCase()}. Page ${target} of ${pages}.${table.capped ? ' This view is limited to recent requests.' : ''}`;
  const sourceKey = JSON.stringify(records.map(({ id, revision, status }) => [id, revision, status]));
  const pageControl = (id: string, label: string, target: number) => workspaceUiPress({
    id, label, sourceKey, enabled: enabled && target >= 1 && target <= pages,
    onPress: action => { action.assertCurrent(); onPage(target); return true; },
    verify: next => next.controls.some(control => control.id === table.id && control.value === summary(target)),
  });
  useWorkspaceUiSurface(feature ? {
    feature: feature.feature_id, href, title: feature.label, state,
    controls: state === 'ready' ? [
      ...(history ? [workspaceUiInput({
        id: 'leave-view', label: 'Staff leave review views', kind: 'select', value: history.view, choices: staffLeaveViews,
        enabled, sourceKey,
        onChange: (value, action) => {
          if (value !== 'pending' && value !== 'past') return false;
          action.assertCurrent();
          history.onChange(value);
          return true;
        },
      })] : []),
      ...(pages > 1 ? [
        pageControl('previous-page', 'Previous page', page - 1),
        pageControl('next-page', 'Next page', page + 1),
      ] : []),
      workspaceUiSummary({ id: table.id, kind: 'table', label: table.label, summary: summary(page) }),
      ...(assignedAccessCount ? [workspaceUiSummary({ id: 'assigned-access', kind: 'table', label: 'Assigned access and scope',
        summary: `${assignedAccessCount} assigned access ${assignedAccessCount === 1 ? 'record' : 'records'}.${assignedAccessCount > 30 ? ' The first 30 are shown.' : ''}` })] : []),
    ] : [],
  } : undefined);
}
