import { z } from 'zod';

const age = z.number().int().min(0).max(120).nullable();
const rule = z.string().trim().max(160).refine(value => !Array.from(value).some(character => {
  const code = character.charCodeAt(0);
  return code < 32 || code === 127;
}), 'Use one line of text.');

export const hostelEligibility = z.strictObject({
  minimum_age: age,
  maximum_age: age,
  gender_rule: rule,
  house_rule: rule,
}).refine(value => value.minimum_age === null || value.maximum_age === null || value.minimum_age <= value.maximum_age,
  { path: ['maximum_age'], message: 'Maximum age must be at least the minimum age.' })
  .refine(value => value.minimum_age !== null || value.maximum_age !== null || !!value.gender_rule || !!value.house_rule,
    { message: 'Enter a rule or clear hostel eligibility.' });

export const hostelEligibilityReview = z.array(z.strictObject({
  hostel_id: z.uuid(), revision: z.number().int().positive(),
})).min(1).max(33);
