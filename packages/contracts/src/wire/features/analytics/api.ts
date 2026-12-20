/** Shared declaration-only contracts used by the universal frontend.
 * Keep domain authority and HTTP execution with the owning services. */
import type { AcademicTeachingPeriodReference } from '../../../academic-calendar';
import type { ApiStudent } from '../school/api';

export type AnalyticsPeriod = "term" | "30" | "90";

export type AnalyticsAudience = "principal" | "teacher" | "parent" | "student" | "campus";

export interface AnalyticsTeachingPeriods {
  school_id: string;
  portal: "principal" | "campus" | "teacher";
  campus_id: string | null;
  campuses: Array<{ id: string; name: string }>;
  teaching_periods: AcademicTeachingPeriodReference[];
  upcoming_teaching_periods?: AcademicTeachingPeriodReference[];
}

export interface AttendanceMetric {
  present: number; late: number; half_day: number; absent: number; excused: number;
  recorded: number; denominator: number; attended: number; percentage: number | null;
}

export interface InstitutionSnapshot {
  as_of: string; enrollment_as_of: string; students: number; configured_classes: number; populated_classes: number;
  average_class_size: number | null; teaching_staff: number; non_teaching_staff: number; students_per_teacher: number | null;
  classes: Array<{ id: string; name: string; students: number }>;
}

export interface RegisterSubmission {
  expected: number; submitted: number; locked: number; outstanding: number; percentage: number | null;
  unscheduled_classes: number;
  classes: Array<{ id: string; name: string; expected: number; submitted: number; locked: number; outstanding: number; percentage: number | null; latest_unsubmitted: string | null }>;
}

export interface AnalyticsOverview {
  school_id?: string;
  timezone?: string;
  campus_id?: string | null;
  campuses?: Array<{ id: string; name: string }>;
  portal: AnalyticsAudience; generated_at: string; student: ApiStudent | null;
  term: { id: string; name: string; starts_on: string; ends_on: string; attendance_threshold: number; calendar_id?: string | null; calendar_name?: string | null };
  range: { period: AnalyticsPeriod; from: string; to: string; capped: boolean };
  scope_label: string;
  selected_class_id?: string | null;
  selected_student?: {id:string;name:string}|null;
  classes: Array<{ id: string; name: string }>;
  institution: InstitutionSnapshot | null;
  registers: RegisterSubmission | null;
  attendance: (AttendanceMetric & {
    trend: Array<AttendanceMetric & { date: string; end: string }>;
    classes: Array<AttendanceMetric & { id: string; name: string }>;
    subjects: Array<{ id: string; name: string; held: number; attended: number; excused: number; counted: number; percentage: number | null }>;
  }) | null;
  assessments: {
    overall: { scored: number; other: number; average: number | null; assessments: number; distribution: number[] };
    subjects: Array<{ id: string; name: string; scored: number; other: number; average: number | null; assessments: number }>;
    classes: Array<{ id: string; name: string; scored: number; other: number; average: number | null; assessments: number }>;
    pipeline: Array<{ status: string; count: number }>;
  } | null;
}
