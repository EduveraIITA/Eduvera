import type { ResourceItem } from '../../../packages/contracts/src/wire/features/resources/resourceApi';
import { placeCodeLabel } from '../lib/workspace-labels';

export function resourceItemLocation(item: ResourceItem) {
  const caption = item.location_label || item.campus_name;
  return item.location_code ? `${caption} (${placeCodeLabel(item.location_code)})` : caption;
}

const resourceUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const resourceUuid = (value: unknown): value is string => typeof value === 'string' && resourceUuidPattern.test(value);
const revision = (value: number) => Number.isSafeInteger(value) && value > 0;
export const resourceViewChoices = [{ value: 'loans', label: 'Loans' }, { value: 'items', label: 'Items' }, { value: 'mine', label: 'My borrowing' }] as const;
export const resourceStatusChoices = [{ value: 'all', label: 'All' }, { value: 'outstanding', label: 'Out' }, { value: 'overdue', label: 'Overdue' }, { value: 'returned', label: 'Returned' }, { value: 'questions', label: 'Questions' }] as const;
export const resourceViewChange = (value: string) => ({ view: value === 'loans' ? undefined : value, page: undefined, state: undefined });
export const resourceStatusChange = (value: string) => ({ state: value === 'all' ? undefined : value, page: undefined });
export function validItemBrowse(item: ResourceItem | undefined, id?: string): item is ResourceItem {
  return !!item && resourceUuid(item.id) && (!id || item.id === id) && revision(item.revision) &&
    typeof item.available === 'boolean' && ['individual', 'pooled'].includes(item.tracking_mode) &&
    (item.active_loan_id === null || resourceUuid(item.active_loan_id));
}

