import type { InstitutionTerminology } from '../../../institution-first-setup';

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
}

export interface AcademicProgrammeReceipt extends AcademicProgramme {
  request_id: string;
}
