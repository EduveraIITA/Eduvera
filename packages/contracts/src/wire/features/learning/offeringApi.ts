import type { AcademicProgrammeOption } from './programmeApi';
import type { AcademicPresentation, InstitutionTerminology } from '../../../institution-first-setup';
import type { AcademicTeachingPeriodReference } from '../../../academic-calendar';

/** Shared declaration-only contracts used by the universal frontend.
 * Keep domain authority and HTTP execution with the owning services. */
export interface OfferingPerson { id: string; name: string; revision: number }

export interface CourseWeeklyContactHours {
  lecture: number;
  tutorial: number;
  practical: number;
}

/** Optional academic binding; a basic learning group requires none of these. */
export interface LearningOfferingAcademicInput {
  contact_hours?: CourseWeeklyContactHours | null;
  term_id: string; subject_id: string; course_code: string; credits: number; programme_key: string | null; programme_id?: string | null;
}
export interface LearningOfferingAcademicContext extends LearningOfferingAcademicInput {
  term_name: string; academic_year: string; starts_on: string; ends_on: string;
  calendar_id?: string | null; calendar_name?: string | null;
  subject_name: string; color: string; icon: string;
  programme_name?: string | null; programme_award?: string | null; department_name?: string | null;
  programme_terminology?: InstitutionTerminology;
  programme_format_locale?: string | null;
}
export interface LearningOfferingAcademicReferences {
  institution_locale?: string | null;
  supports_contact_hours?: true;
  institution_terminology?: InstitutionTerminology;
  programmes?: AcademicProgrammeOption[];
  named_calendars?: Array<{ id: string; name: string }>;
  terms: AcademicTeachingPeriodReference[];
  subjects: Array<{ id: string; name: string; code?: string; color: string; icon: string }>;
}
export interface LearningOfferingAcademicCommand {
  command_id: string; expected_revision: number; academic_context: LearningOfferingAcademicInput;
}
export interface LearningOfferingAcademicReceipt {
  id: string; revision: number; action: 'academic.configure'; academic_context: LearningOfferingAcademicContext; replayed: boolean;
}
export interface LearningOfferingReference {
  id: string; name: string; revision: number; learner_count: number; current_instructor?: { person_id: string; name: string } | null; academic_context: LearningOfferingAcademicContext | null;
}

export interface LearningOfferingSummary {
  id: string; name: string; revision: number; can_manage: boolean; can_publish: boolean; can_review: boolean;
  own_enrollment: { id: string; person_id: string; revision: number } | null;
  current_instructor: { id: string; person_id: string; name: string; revision: number } | null;
  learner_count?: number;
  academic_context?: LearningOfferingAcademicContext | null;
}

export interface LearningOfferingList {
  can_create: boolean; supports_setup_only?: true; actor_person: OfferingPerson | null; timezone: string; today: string;
  items: LearningOfferingSummary[]; page: number; has_more: boolean;
  academic_references?: LearningOfferingAcademicReferences;
}

export interface LearningOfferingDetail extends LearningOfferingSummary {
  academic_presentation?: AcademicPresentation;
  institution_terminology?: InstitutionTerminology;
  starts_on: string; today: string; timezone: string; enrollment_change_mode?: "initial_setup" | "reviewed_change";
  supports_dated_enrollment?: boolean;
  enrollments: Array<{ id: string; person_id: string; name: string; revision: number; starts_on: string; ends_on: string | null }>;
}
