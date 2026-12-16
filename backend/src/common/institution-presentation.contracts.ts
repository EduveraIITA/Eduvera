import { z } from "zod";

const label = z.string().trim().min(1).max(48).regex(/^[^\x00-\x1F\x7F]+$/).optional();

export const institutionEducationMode = z.enum(["school", "higher_education", "tutoring", "vocational", "other"]);
export const institutionTerminology = z.strictObject({
  learning_group: label, programme: label, subject: label,
  teaching_group: label, academic_period: label, home_room: label,
});
