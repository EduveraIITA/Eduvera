import type { DemoContext as CoachingDemoContext } from '../sales-demo-coaching/shared.js';

export type { DemoApi, DemoBatch, DemoLearner, DemoStaff, DemoRole } from '../sales-demo-coaching/shared.js';

/** A school has the same connected domain identifiers as the coaching fixture;
 * the shared class array is retained as batches for compatibility with seed
 * orchestration, while the records themselves are ordinary school classes. */
export interface DemoContext extends CoachingDemoContext {
  calendarId?: string;
}

export const demoLogins = {
  owner: 'ds@thatcampus.com',
  admin: 'ds_admin@thatcampus.com',
  teacher: 'ds_teacher@thatcampus.com',
  student: 'ds_student@thatcampus.com',
  parent: 'ds_parent@thatcampus.com',
  reception: 'ds_reception@thatcampus.com',
  ops: 'ds_ops@thatcampus.com',
  counsellor: 'ds_counsellor@thatcampus.com',
} as const;

export const schoolTermStart = '2026-04-01';
export const schoolTermEnd = '2027-03-31';
export const schoolAcademicYear = '2026-27';

export const schoolSubjectNames = [
  'English', 'Hindi', 'Mathematics', 'Science', 'Social Science', 'Computer Science', 'Physical Education', 'Art',
] as const;

/** Stable appointments shared by the foundation and timetable. Every section
 * has one appropriate teacher per subject, including staff without app access. */
export function schoolTeacherIndex(subject: string, batchIndex: number): number {
  if (!Number.isInteger(batchIndex) || batchIndex < 0 || batchIndex >= 10) throw new Error('Invalid school class index.');
  switch (subject) {
    case 'English': return batchIndex < 5 ? 2 : 10;
    case 'Hindi': return batchIndex < 5 ? 3 : 11;
    case 'Mathematics': return batchIndex < 2 ? 1 : batchIndex < 6 ? 4 : 12;
    case 'Science': return batchIndex < 2 ? 0 : batchIndex < 6 ? 5 : 13;
    case 'Social Science': return batchIndex < 5 ? 6 : 14;
    case 'Computer Science': return 7;
    case 'Physical Education': return 8;
    case 'Art': return 9;
    default: throw new Error(`Unknown school subject: ${subject}`);
  }
}
