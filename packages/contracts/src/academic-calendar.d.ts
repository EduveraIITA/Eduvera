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

/** Reviewed calendar dates for marking or report work. The teaching period
 * remains the independent source of academic identity and roster scope. */
export interface AcademicGradingWindowReference extends AcademicTeachingPeriodReference {
  revision: number;
}

export interface AcademicGradingWindow {
  period_id: string;
  revision: number;
  name: string;
  starts_on: string;
  ends_on: string;
  time_zone: string;
}
