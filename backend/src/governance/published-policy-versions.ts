import { sql, type Kysely, type Transaction } from "kysely";
import type { Database } from "../database/types.js";

type Db = Kysely<Database> | Transaction<Database>;
type PolicyAudience = "admin" | "staff" | "guardian" | "student" | "member";

/** The library and personal Work projections share the current publication and audience rules. */
export function publishedPolicyVersions(db: Db, schoolId: string, userId: string, audience?: PolicyAudience) {
  return db.selectFrom("institution_policy_versions as version")
    .innerJoin("institution_policy_families as family", "family.id", "version.family_id")
    .leftJoin("institution_policy_acknowledgements as acknowledgement", join => join
      .onRef("acknowledgement.policy_version_id", "=", "version.id").on("acknowledgement.user_id", "=", userId))
    .where("version.school_id", "=", schoolId)
    .where("version.status", "=", "published")
    .where(sql<boolean>`EXISTS (
      SELECT 1 FROM school_memberships membership JOIN users account ON account.id=membership.user_id AND account.is_active
      WHERE membership.school_id=version.school_id AND membership.user_id=${userId}::uuid AND membership.is_active
        AND membership.role=ANY(version.audience_roles)
        AND (membership.role<>'member' OR membership.access_scope='campus')
        ${audience ? sql`AND membership.role=${audience}` : sql``}
    )`);
}
