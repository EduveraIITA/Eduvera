import { z } from "zod";

export const institutionCalendarWeekStart = z.literal([0, 1, 2, 3, 4, 5, 6]);

const label = z.string().trim().min(1).max(48).refine(value => !Array.from(value).some(char => { const code = char.charCodeAt(0); return code < 32 || code === 127; })).optional();

export const institutionEducationMode = z.enum(["school", "higher_education", "tutoring", "vocational", "other"]);
export const institutionTerminology = z.strictObject({
  learning_group: label, programme: label, subject: label,
  teaching_group: label, academic_period: label, home_room: label,
});

export const scopedInstitutionTerminology = institutionTerminology.transform(value =>
  Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")));

export function retainedInstitutionTerminology(value: unknown) {
  return scopedInstitutionTerminology.safeParse(value).data ?? {};
}

export function canonicalPresentationLocale(value: string | null | undefined) {
  try { return value ? new Intl.Locale(value).toString() : null; }
  catch { return null; }
}

export const presentationFormatLocale = z.string().trim().min(2).max(80)
  .transform(canonicalPresentationLocale)
  .refine((value): value is string => value !== null, "Choose a valid regional format.");
