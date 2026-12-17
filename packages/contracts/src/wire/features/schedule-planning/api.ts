/** Shared declaration-only contracts used by the universal frontend.
 * Keep domain authority and HTTP execution with the owning services. */
import type { SchedulePeriod, SchedulePlaceChoice } from '../../../schedule-period';
import type { PrincipalTimetableResponse } from '../operations/api';

export interface ScheduleVersion { id:string; class_section_id:string; term_id:string; state:'draft'|'published'; starts_on:string; ends_on:string; revision:number; baseline:boolean; periods:SchedulePeriod[]; operating_timezones?: string[]; }

export interface ScheduleScreen extends PrincipalTimetableResponse {
  school_id: string;
  year_preparation?: {
    calendars: Array<{ id: string; name: string }>;
    class_years: Array<{ calendar_id: string | null; academic_year: string }>;
  };
  recurring_staff_without_login?: Array<{ id: string; name: string; retained_only?: boolean }>;
  recurring_places?: SchedulePlaceChoice[];
  versions: ScheduleVersion[];
  campuses?: Array<{ id: string; name: string }>;
  class_campus_date?: string;
  campus_term_windows?: Array<{ campus_id: string; starts_on: string; ends_on: string }>;
  campus_closure_sites?: Array<{ id: string; name: string; timezone: string; revision: number; local_date: string; active: boolean }>;
  campus_closures?: Array<{ id: string; campus_id: string; date: string; label: string; reason: string; revision: number;
    kind: "public_holiday" | "local_holiday" | "emergency_closure" }>;
  classes: Array<PrincipalTimetableResponse['classes'][number] & { campus_id?: string | null }>;
}
