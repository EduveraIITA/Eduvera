import { sql,type Transaction } from "kysely";
import type { Database } from "../database/types.js";

type CampusRule="qr"|"daily_deadline"|"event_attendance"|"event_observation"|"term_window";

/** Publish the accepted branch revision in the owner's transaction. The
 * source guard binds the immutable receipt and the same replay authorization
 * selects the affected current campus connections. */
export async function publishCampusRuleChange(db:Transaction<Database>,schoolId:string,campusId:string,rule:CampusRule,revision:number,requestId:string,termId?:string) {
  const refresh=rule==='term_window'?['operating-rules','calendar','schedule-planning','workspace']:rule==='qr'||rule==='daily_deadline'?['operating-rules','attendance','attendance-model','workspace']:['operating-rules','campus-events','workspace'];
  const payload={campus_id:campusId,rule,revision,request_id:requestId,...(termId?{term_id:termId}:{}),refresh};
  const audience=(await sql<{user_id:string}>`SELECT DISTINCT member.user_id FROM school_memberships member
    WHERE member.school_id=${schoolId}::uuid AND member.is_active
      AND event_user_is_authorized(${schoolId}::uuid,'campus_rule.updated',${JSON.stringify(payload)}::jsonb,member.user_id)`.execute(db)).rows.map(row=>row.user_id);
  await db.insertInto('event_outbox').values({school_id:schoolId,event_type:'campus_rule.updated',aggregate_type:'institution_campus',aggregate_id:campusId,
    audience_user_ids:audience,payload,idempotency_key:`campus-rule:${rule}:${campusId}:${termId??"branch"}:${revision}`,notification_user_ids:[],notification_payload:null}).execute();
}
