import type { InstitutionPresentation } from '../../../packages/contracts/src/institution-first-setup';
import { institutionPresentationPath } from './academic-setup-entry';
import { useApi } from './query';

/** These calendars can span sites, so use the authorized institution presentation. */
export function useInstitutionCalendarLocale(schoolId: string | null | undefined) {
  const preferences = useApi<InstitutionPresentation>(schoolId ? institutionPresentationPath(schoolId) : null);
  if (preferences.isSuccess && !preferences.isError && preferences.data?.school_id === schoolId
    && preferences.data.schema_version === 1) return preferences.data.locale;
  return null;
}
