import { sql } from "kysely";

/** Use with an institution regulatory profile and policy family of the same school.
 * Residential and transport facts remain in the profile for the human review of
 * each template. This checks the seeded register, not legal applicability. */
export const policyFamilyApplicability = sql<boolean>`
  (profile.institution_kind = ANY(family.applicable_institution_kinds)
   AND CASE WHEN family.capability_pack = 'india_school_core'
     THEN profile.country_code = 'IN'
     ELSE family.capability_pack = ANY(profile.capability_packs)
   END)
`;
