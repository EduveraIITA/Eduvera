import type { AccessMode } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';

export const accommodationAccessChoices: readonly { value: AccessMode; label: string }[] = [
  { value: 'no_tracked_item', label: 'No tracked item needed' },
  { value: 'existing_access', label: 'Keep existing access' },
  { value: 'tracked_required', label: 'Temporary item · return required' },
];
