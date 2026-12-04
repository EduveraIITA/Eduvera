import { z } from 'zod';

const count = z.number().int().nonnegative();

export const principalHomeSummaryContract = 'principal-home-summary.v1';

export const principalHomeSummarySchema = z.strictObject({
  contract: z.literal(principalHomeSummaryContract),
  school_id: z.uuid(),
  date: z.iso.date(),
  attendance: z.strictObject({
    students: count, marked: count, scored: count, attending: z.number().nonnegative(),
    absent: count, late: count, excused: count, attendance_percentage: z.number().min(0).max(100),
    classes_total: count, classes_submitted: count,
  }),
  timetable: z.strictObject({ scheduled_slots: count, unassigned_class_slots: count }),
});

export type PrincipalHomeSummary = z.infer<typeof principalHomeSummarySchema>;
