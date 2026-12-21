import { sql } from "kysely";
import { scopedSchoolPermissionPredicate } from "../roles/authorization.js";

export interface VisitSharingDiscovery {
  can_manage:boolean; has_shared:boolean; has_questions:boolean; has_registered:boolean;
}
export function visitSharingDiscovery(userId:string,schoolId:string,personId:string,at:Date) {
  const manager=scopedSchoolPermissionPredicate(userId,schoolId,'gate.manage','institution',sql`${schoolId}::uuid`,at);
  return sql<VisitSharingDiscovery>`(
    WITH permission AS (SELECT ${manager} AS can_manage)
    SELECT jsonb_build_object('can_manage',permission.can_manage,
      'has_shared', EXISTS(SELECT 1 FROM gate_visit_shares share
        WHERE share.school_id=${schoolId}::uuid AND share.organiser_person_id=${personId}::uuid
          AND gate_visit_share_current(share.school_id,share.visit_id,share.organiser_person_id,${at}::timestamptz)),
      'has_registered', EXISTS(SELECT 1 FROM gate_visit_onboarding_registrations registration JOIN gate_visit_onboarding_links link ON link.id=registration.link_id
        WHERE registration.school_id=${schoolId}::uuid AND registration.user_id=${userId}::uuid AND registration.person_id=${personId}::uuid
          AND link.action='issue' AND link.ends_at>${at} AND gate_visit_actor_can_manage(link.school_id,link.actor_user_id)
          AND campus_model_account_person_is_active(link.school_id,link.actor_user_id,link.actor_person_id,${at}::timestamptz)
          AND NOT EXISTS(SELECT 1 FROM gate_visit_onboarding_links later WHERE later.school_id=link.school_id AND later.visit_id=link.visit_id AND later.revision>link.revision)),
      'has_questions', permission.can_manage AND EXISTS(SELECT 1 FROM gate_visit_questions question
        JOIN LATERAL(SELECT * FROM gate_visit_shares candidate WHERE candidate.school_id=question.school_id AND candidate.visit_id=question.visit_id ORDER BY candidate.revision DESC LIMIT 1) share ON share.root_id=question.share_root_id
        WHERE question.school_id=${schoolId}::uuid AND question.state='waiting_for_review'
          AND gate_visit_share_current(share.school_id,share.visit_id,share.organiser_person_id,${at}::timestamptz)
          AND (share.owner_person_id=${personId}::uuid OR NOT gate_visit_share_owner_available(share.school_id,share.id,${at}::timestamptz))))
    FROM permission
  )`;
}
