import type { ResourceItem, ResourceLoan, ResourcesPage, ResourceView } from '../../../packages/contracts/src/wire/features/resources/resourceApi';
import { sameCampusHref } from '../lib/back-policy';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import { useWorkspaceUiSurface, type WorkspaceUiControl } from '../ui/WorkspaceUiProvider';

const resourceUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const resourceUuid = (value: unknown): value is string => typeof value === 'string' && resourceUuidPattern.test(value);
const revision = (value: number) => Number.isSafeInteger(value) && value > 0;
const nonnegative = (value: number) => Number.isSafeInteger(value) && value >= 0;
const loanLabels = { outstanding: 'Out', overdue: 'Overdue', returned: 'Returned', held: 'Held after return' };
export const resourceViewChoices = [{ value: 'loans', label: 'Loans' }, { value: 'items', label: 'Items' }, { value: 'mine', label: 'My borrowing' }] as const;
export const resourceStatusChoices = [{ value: 'all', label: 'All' }, { value: 'outstanding', label: 'Out' }, { value: 'overdue', label: 'Overdue' }, { value: 'returned', label: 'Returned' }, { value: 'questions', label: 'Questions' }] as const;
const managementViews = resourceViewChoices.slice(0, 2);
export const resourceViewChange = (value: string) => ({ view: value === 'loans' ? undefined : value, page: undefined, state: undefined });
export const resourceStatusChange = (value: string) => ({ state: value === 'all' ? undefined : value, page: undefined });
type BrowseState = 'ready' | 'loading' | 'blocked';
type Navigate = (href: string) => boolean | void;
type Changes = Record<string, string | undefined>;
type SummaryControl = 'resource-list' | 'resource-loan-detail' | 'resource-item-detail';

export function validLoanBrowse(loan: ResourceLoan | undefined, id?: string): loan is ResourceLoan {
  return !!loan && resourceUuid(loan.id) && (!id || loan.id === id) && revision(loan.revision) &&
    Object.hasOwn(loanLabels, loan.state) && nonnegative(loan.outstanding_count) && nonnegative(loan.question_count) &&
    typeof loan.due_at === 'string' && Number.isFinite(Date.parse(loan.due_at));
}

export function validItemBrowse(item: ResourceItem | undefined, id?: string): item is ResourceItem {
  return !!item && resourceUuid(item.id) && (!id || item.id === id) && revision(item.revision) &&
    typeof item.available === 'boolean' && ['individual', 'pooled'].includes(item.tracking_mode) &&
    (item.active_loan_id === null || resourceUuid(item.active_loan_id));
}

export function validResourcePage(data: ResourcesPage | undefined, view: ResourceView, state: string, page: number) {
  if (!data || data.view !== view || view !== 'mine' && data.can_manage !== true || !data.pagination ||
      data.pagination.page !== page || data.pagination.page_size !== 10 || !nonnegative(data.pagination.total) ||
      !Array.isArray(data.items) || !Array.isArray(data.loans)) return false;
  const validStatus = (loan: ResourceLoan) => state === 'all' ||
    state === 'outstanding' && loan.outstanding_count > 0 ||
    state === 'overdue' && loan.state === 'overdue' ||
    state === 'returned' && loan.outstanding_count === 0 ||
    state === 'questions' && loan.question_count > 0;
  const rows = view === 'items' ? data.items : data.loans;
  return rows.length <= 10 && new Set(rows.map(row => row?.id)).size === rows.length &&
    (view === 'items' ? data.items.every(item => validItemBrowse(item)) : data.loans.every(loan => validLoanBrowse(loan) && validStatus(loan)));
}

function reached(href: string, controlId: SummaryControl) {
  return (next: { href: string; controls: readonly { id: string }[] }) =>
    sameCampusHref(next.href, href) && next.controls.some(control => control.id === controlId);
}

export function useResourceListBrowse({ feature, href, state, browse, view, status, page, total, items, loans, to, change }: {
  feature?: string; href: string; state: BrowseState; browse: boolean; view: ResourceView; status: string; page: number; total: number;
  items: readonly ResourceItem[]; loans: readonly ResourceLoan[]; to(changes: Changes): string;
  change(changes: Changes, navigate: Navigate): boolean;
}) {
  const controls: WorkspaceUiControl[] = [];
  if (feature && state === 'ready') {
    const sourceKey = JSON.stringify([browse, view, status, page, total, view === 'items'
      ? items.map(item => [item.id, item.revision, item.available, item.active_loan_id])
      : loans.map(loan => [loan.id, loan.revision, loan.state, loan.due_at, loan.outstanding_count, loan.question_count])]);
    const select = (id: string, label: string, value: string, choices: readonly { value: string; label: string }[],
      changes: (value: string) => Changes) => workspaceUiInput({
      id, label, kind: 'select', value, choices: [...choices], enabled: browse, sourceKey,
      onChange: (next, { navigate }) => choices.some(choice => choice.value === next) && change(changes(next), navigate),
      verify: (next, value) => typeof value === 'string' && reached(to(changes(value)), 'resource-list')(next),
    });
    const press = (id: string, label: string, changes: Changes, target: SummaryControl, summary?: string) => workspaceUiPress({
      id, label, kind: summary ? 'row' : 'button', summary, enabled: browse, sourceKey,
      onPress: ({ navigate }) => change(changes, navigate), verify: reached(to(changes), target),
    });
    if (view !== 'mine') controls.push(select('resource-view', 'Resources views', view, managementViews, resourceViewChange));
    if (view !== 'items') controls.push(select('resource-status', 'Loan status', status, resourceStatusChoices, resourceStatusChange));
    if (page > 1) controls.push(press('previous-resources-page', 'Previous', { page: String(page - 1) }, 'resource-list'));
    if (page * 10 < total && page < 100_000) controls.push(press('next-resources-page', 'Next', { page: String(page + 1) }, 'resource-list'));
    controls.push(...(view === 'items' ? items.map((item, index) => press('resource-item-row-' + (index + 1), 'Item ' + (index + 1),
      { holding_id: item.id }, 'resource-item-detail', item.available ? 'Available' : 'Unavailable')) :
      loans.map((loan, index) => press('resource-loan-row-' + (index + 1), 'Loan ' + (index + 1),
        { loan_id: loan.id }, 'resource-loan-detail', loanLabels[loan.state]))));
    const count = view === 'items' ? items.length : loans.length;
    controls.push(workspaceUiSummary({ id: 'resource-list', label: 'Resources', kind: 'table',
      summary: `${count} ${view === 'items' ? 'items' : 'loans'} on page ${page}.` }));
  }
  useWorkspaceUiSurface(feature ? { feature, href, title: 'Resources & borrowing', state, controls } : undefined);
}

export function useResourceDetailBrowse({ feature, href, state, kind, loan, item, canNavigate, backHref, activeLoanHref, scope, draftBlocked }: {
  feature?: string; href: string; state: BrowseState; kind: 'loan' | 'item'; loan?: ResourceLoan; item?: ResourceItem;
  canNavigate: boolean; backHref: string; activeLoanHref?: string; scope?: 'manage' | 'self'; draftBlocked?(): boolean;
}) {
  const controls: WorkspaceUiControl[] = [];
  const title = kind === 'loan' ? 'Borrowing record' : 'Item detail';
  if (state === 'ready' && (loan || item) && feature && scope) {
    const sourceKey = JSON.stringify([scope, canNavigate, loan ? [loan.id, loan.revision, loan.state, loan.due_at, loan.outstanding_count, loan.question_count]
      : [item?.id, item?.revision, item?.available, item?.active_loan_id]]);
    controls.push(workspaceUiSummary({ id: kind === 'loan' ? 'resource-loan-detail' : 'resource-item-detail', label: title, kind: 'dialog',
      summary: loan ? `${loanLabels[loan.state]}. ${loan.outstanding_count} outstanding parts. Due ${new Date(loan.due_at).toISOString()}.`
        : item?.available ? 'Available.' : 'Unavailable.' }));
    controls.push(workspaceUiPress({ id: 'back-to-resources', label: 'Back to resources', enabled: canNavigate, sourceKey,
      onPress: ({ navigate }) => !draftBlocked?.() && navigate(backHref), verify: reached(backHref, 'resource-list') }));
    if (activeLoanHref) controls.push(workspaceUiPress({ id: 'resource-item-loan', label: 'View active loan', enabled: canNavigate, sourceKey,
      onPress: ({ navigate }) => navigate(activeLoanHref), verify: reached(activeLoanHref, 'resource-loan-detail') }));
  }
  useWorkspaceUiSurface(feature ? { feature, href, title, state, controls } : undefined);
}
