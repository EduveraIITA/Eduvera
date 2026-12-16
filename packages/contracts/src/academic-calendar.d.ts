/** Omitted calendar fields identify a reference from an older server. */
export type AcademicPeriodKind = "teaching" | "intake" | "grading";

export interface AcademicCalendarDefaultChange {
  effective_on: string;
  calendar_id: string | null;
}

export interface AcademicCalendarScope {
  academic_year: string;
  calendar_id?: string | null;
}

export interface AcademicCalendarLabel extends AcademicCalendarScope {
  name: string;
  calendar_name?: string | null;
}

export interface AcademicTeachingPeriodReference extends AcademicCalendarLabel {
  id: string;
  starts_on: string;
  ends_on: string;
}

export interface AcademicClassReference extends AcademicCalendarScope {
  id: string;
  name: string;
}
