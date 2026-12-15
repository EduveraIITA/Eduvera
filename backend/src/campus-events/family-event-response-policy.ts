import { sql, type RawBuilder } from "kysely";

export function eventFamilyResponseOpen(status: string, startsAt: Date | string, now: Date) {
  return status === "published" && now.getTime() < new Date(startsAt).getTime();
}

/** The Work projection and owning event detail make the same exact-child authority check. */
export function eventActorConsentAuthority({ userId, eventId, studentId, startsAt }: {
  userId: string; eventId: RawBuilder<unknown>; studentId: RawBuilder<unknown>; startsAt: RawBuilder<unknown>;
}) {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM campus_event_participants candidate
    JOIN guardian_relationships relationship
      ON relationship.student_id = candidate.student_id AND relationship.school_id = candidate.school_id
    JOIN parents parent ON parent.id = relationship.guardian_id AND parent.user_id = ${userId}::uuid
    JOIN campus_event_consent_authorities authority
      ON authority.relationship_id = relationship.id AND authority.school_id = relationship.school_id
    JOIN schools school ON school.id = authority.school_id
    WHERE candidate.event_id = ${eventId}::uuid
      AND (${studentId}::uuid IS NULL OR candidate.student_id = ${studentId}::uuid)
      AND (now() AT TIME ZONE school.timezone)::date BETWEEN authority.valid_from AND COALESCE(authority.valid_until, 'infinity'::date)
      AND (${startsAt}::timestamptz AT TIME ZONE school.timezone)::date
        BETWEEN authority.valid_from AND COALESCE(authority.valid_until, 'infinity'::date)
      AND NOT EXISTS (
        SELECT 1 FROM campus_event_consent_authority_revocations revocation WHERE revocation.authority_id = authority.id
      )
  )`;
}

/** Used on the decision-authority join before projecting a recorded decision. */
export function eventConsentDecisionAuthorityActive(startsAt: RawBuilder<unknown>, timeZone: RawBuilder<unknown>) {
  return sql`(consent.decided_at AT TIME ZONE ${timeZone})::date
    BETWEEN decision_authority.valid_from AND COALESCE(decision_authority.valid_until, 'infinity'::date)
    AND (${startsAt}::timestamptz AT TIME ZONE ${timeZone})::date
      BETWEEN decision_authority.valid_from AND COALESCE(decision_authority.valid_until, 'infinity'::date)
    AND NOT EXISTS (
      SELECT 1 FROM campus_event_consent_authority_revocations decision_revocation
      WHERE decision_revocation.authority_id = decision_authority.id AND decision_revocation.revoked_at <= ${startsAt}::timestamptz
    )`;
}
