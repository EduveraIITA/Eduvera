import type { InstitutionTerminology } from '../../../institution-first-setup';
import type { AcademicCalendarDefaultChange } from '../../../academic-calendar';
import type { AcademicIntakeWindow } from '../people/participationApi';

export interface AcademicProgramme {
  school_id: string;
  id: string;
  revision: number;
  code: string;
  name: string;
  award: string;
  department_id: string | null;
  terminology?: InstitutionTerminology;
  format_locale?: string | null;
  default_calendar_id?: string | null;
  calendar_default_change?: AcademicCalendarDefaultChange | null;
}

export interface AcademicProgrammeOption {
  id: string;
  code: string;
  name: string;
  award: string;
  department_name: string | null;
  terminology?: InstitutionTerminology;
  format_locale?: string | null;
  default_calendar_id?: string | null;
}

export interface AcademicProgrammeCatalogue {
  school_id: string;
  supports_programme_terminology?: true;
  supports_programme_format_locale?: true;
  programmes: Array<AcademicProgramme & { department_name: string | null }>;
  departments: Array<{ id: string; name: string }>;
  named_calendars?: Array<{ id: string; name: string }>;
  supports_scheduled_calendar_defaults?: true;
  intake_references?: {
    campuses: Array<{ id: string; name: string; default_calendar_id: string | null }>;
    periods: AcademicIntakeWindow[];
  };
}

export interface AcademicProgrammeReceipt extends AcademicProgramme {
  request_id: string;
}
