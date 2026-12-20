import { BadRequestException } from "@nestjs/common";
import { sql } from "kysely";

const INDIA_PACK_PREFIX = "india_";

function defaultPack(country: string, institutionKind: string) {
  const kind = institutionKind === "hybrid" ? "school" : institutionKind;
  return country === "IN" && kind !== "coaching" ? `${INDIA_PACK_PREFIX}${kind}_core` : `${kind}_core`;
}

export function resolvePolicyPacks(
  profile: { country_code: string; institution_kind: string; capability_packs: string[] },
  input: { country_code: string; institution_kind: string; capability_packs: string[] },
) {
  const oldDefault = defaultPack(profile.country_code, profile.institution_kind);
  const newDefault = defaultPack(input.country_code, input.institution_kind);
  if (input.country_code !== "IN" && input.capability_packs.some(pack =>
    pack.startsWith(INDIA_PACK_PREFIX) && !profile.capability_packs.includes(pack))) {
    throw new BadRequestException({ code: "governance.policy_pack_country_mismatch",
      message: "India policy packs require India as the regulatory country." });
  }
  // Older editors echo the saved pack list. Recalculate an echoed default
  // on a jurisdiction or institution-type change and retain other compatible packs.
  const replacesDefault = oldDefault !== newDefault
    && profile.capability_packs.includes(oldDefault) && input.capability_packs.includes(oldDefault);
  const packs = input.capability_packs.filter(pack =>
    (input.country_code === "IN" || !pack.startsWith(INDIA_PACK_PREFIX)) && !(replacesDefault && pack === oldDefault));
  if (replacesDefault || !packs.length) packs.push(newDefault);
  return [...new Set(packs)];
}

/** Keep neutral profiles and contradicted, unreviewed legacy India defaults out
 * of the active register until an administrator confirms the regulatory country. */
export const regulatoryJurisdictionUnconfirmed = sql<boolean>`
  (profile.institution_kind = 'unspecified'
   OR (profile.country_code = 'IN' AND profile.updated_by IS NULL AND profile.reviewed_on IS NULL
       AND EXISTS (
         SELECT 1 FROM progressive_onboarding_workspaces setup
         WHERE setup.school_id = profile.school_id AND setup.first_setup_status = 'complete'
           AND setup.first_setup_config->>'country_code' ~ '^[A-Z]{2}$'
           AND setup.first_setup_config->>'country_code' <> 'IN'
       )))
`;

/** Use with an institution regulatory profile and policy family of the same school.
 * This checks the institution's template catalogue. Legal applicability requires
 * the institution's own review. */
export const policyFamilyApplicability = sql<boolean>`
  (family.is_active
   AND (family.is_custom OR (NOT ${regulatoryJurisdictionUnconfirmed}
   AND profile.institution_kind = ANY(family.applicable_institution_kinds)
   AND family.capability_pack = ANY(profile.capability_packs)
   AND (NOT starts_with(family.capability_pack, ${INDIA_PACK_PREFIX}) OR profile.country_code = 'IN'))))
`;
