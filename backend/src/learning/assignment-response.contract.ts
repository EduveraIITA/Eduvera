import { z } from 'zod';
export const assignmentResponseCodeUnits = 12_000;
export const assignmentResponseText = z.string().max(assignmentResponseCodeUnits)
  .refine(value => value.length <= assignmentResponseCodeUnits && !value.includes('\0') && !/\p{Cs}/u.test(value));
