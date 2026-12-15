import type { AccommodationOptions } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import { useApi } from './query';

/** Keep the bounded choices read available when a local room editor is replaced. */
export function useAccommodationOptions(path: string) {
  return useApi<AccommodationOptions>(path, { retainInFlight: true });
}
