import type { InstitutionPresentation } from '../../../packages/contracts/src/institution-first-setup';
import { campusPresentationPath, institutionPresentationPath } from './academic-setup-entry';
import { useApi } from './query';

export function useInstitutionCalendarPreferences(schoolId: string | null | undefined, campusId?: string) {
  const path = !schoolId ? null : campusId ? campusPresentationPath(schoolId, campusId) : institutionPresentationPath(schoolId);
  const preferences = useApi<InstitutionPresentation>(path);
  if (preferences.isSuccess && !preferences.isError && preferences.data?.school_id === schoolId
    && preferences.data.schema_version === 1) {
    const { campus_format: campusFormat, locale, calendar_week_start: weekStart } = preferences.data;
    return { locale: campusId ? campusFormat?.campus_id === campusId ? campusFormat.locale : null : locale,
      weekStart: weekStart ?? null };
  }
  return { locale: null, weekStart: null };
}
