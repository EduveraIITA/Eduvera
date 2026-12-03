export const assignmentResponseCodeUnits = 12_000;

export function assignmentResponseValue(value: unknown): value is string {
  return typeof value === 'string' && value.length <= assignmentResponseCodeUnits &&
    !value.includes('\0') && !/\p{Cs}/u.test(value);
}
