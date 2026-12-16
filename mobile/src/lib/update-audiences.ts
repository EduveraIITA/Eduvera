import type { NoticeAudience } from '../../../packages/contracts/src/wire/features/notices/api';

export const updateAudienceKey = (audience: NoticeAudience) => `${audience.kind}:${audience.class_section_id ?? ''}`;

export function toggleUpdateAudience(current: readonly NoticeAudience[], audience: NoticeAudience): NoticeAudience[] {
  const key = updateAudienceKey(audience);
  if (current.some(item => updateAudienceKey(item) === key)) return current.filter(item => updateAudienceKey(item) !== key);
  return current.length < 10 ? [...current, audience] : [...current];
}

/** Keep selections outside the current authorized page visible and removable. */
export function hiddenUpdateAudiences(current: readonly NoticeAudience[], availableKinds: readonly NoticeAudience['kind'][], visibleClassIds: readonly string[]): NoticeAudience[] {
  return current.filter(audience => audience.kind === 'class_guardians'
    ? !availableKinds.includes('class_guardians') || !visibleClassIds.includes(audience.class_section_id ?? '')
    : !availableKinds.includes(audience.kind));
}
