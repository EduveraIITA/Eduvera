import type { CampusSpace, HostelEligibility } from '../../../packages/contracts/src/institution';

export type HostelEligibilityDraft = { minAge: string; maxAge: string; gender: string; house: string };

export function hostelEligibilityDraft(rule?: HostelEligibility): HostelEligibilityDraft {
  return { minAge: String(rule?.minimum_age ?? ''), maxAge: String(rule?.maximum_age ?? ''),
    gender: rule?.gender_rule ?? '', house: rule?.house_rule ?? '' };
}

const validAge = (value: unknown) => value === null || typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 120;
const validRule = (value: unknown) => typeof value === 'string' && value.length <= 160 && !/[\u0000-\u001f\u007f]/u.test(value);

export function validHostelEligibility(body: Record<string, unknown>) {
  if (body.hostel_eligibility == null) return true;
  if (body.kind !== 'hostel' || typeof body.hostel_eligibility !== 'object') return false;
  const value = body.hostel_eligibility as HostelEligibility;
  return Object.keys(value).length === 4 && validAge(value.minimum_age) && validAge(value.maximum_age) &&
    (value.minimum_age === null || value.maximum_age === null || value.maximum_age >= value.minimum_age) &&
    validRule(value.gender_rule) && validRule(value.house_rule) &&
    (value.minimum_age !== null || value.maximum_age !== null || !!value.gender_rule.trim() || !!value.house_rule.trim());
}

export function confirmsHostelEligibility(row: Pick<CampusSpace, 'attributes'>, body: Record<string, unknown>) {
  if (!('hostel_eligibility' in body)) return true;
  const expected = body.hostel_eligibility as HostelEligibility | null, actual = row.attributes?.hostel_eligibility;
  return expected === null ? !actual : !!actual && Object.keys(expected).every(key =>
    expected[key as keyof HostelEligibility] === actual[key as keyof HostelEligibility]);
}

export function hostelEligibilityBody(supported: boolean | undefined, kind: string, draft: HostelEligibilityDraft, previous?: HostelEligibility) {
  if (!supported) return {};
  if (kind !== 'hostel') return previous ? { hostel_eligibility: null } : {};
  const rule = { minimum_age: draft.minAge ? Number(draft.minAge) : null, maximum_age: draft.maxAge ? Number(draft.maxAge) : null,
    gender_rule: draft.gender.trim(), house_rule: draft.house.trim() };
  const hasRule = rule.minimum_age !== null || rule.maximum_age !== null || !!rule.gender_rule || !!rule.house_rule;
  if (!hasRule) return previous ? { hostel_eligibility: null } : {};
  if ([draft.minAge, draft.maxAge].some(value => value && !/^\d+$/.test(value)) || !validHostelEligibility({ kind, hostel_eligibility: rule })) {
    throw new Error('Enter ages from 0 to 120, with the lower age first, and use one line for each rule.');
  }
  return confirmsHostelEligibility({ attributes: { hostel_eligibility: previous } }, { hostel_eligibility: rule })
    ? {} : { hostel_eligibility: rule };
}
