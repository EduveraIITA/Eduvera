import { noticeWorkspaceFacts, type NoticeWorkspaceFacts } from "../notices/workspace-notice-projection.js";
import { executionNow } from "./execution-time.runtime.js";
import { sql,type Kysely,type Transaction } from "kysely";
import type { Database } from "../database/types.js";
import { publishedPolicyVersions } from "../governance/published-policy-versions.js";

export interface WorkspaceCommunityProjectionInput {
  localDate:string;
  through:string;
  timeZone:string;
  includeAgenda:boolean;
  includeManagement?: boolean;
}
export interface PolicyWorkspacePending { id:string; revision:number; title:string; published_at:Date|string|null }

export interface WorkspaceCommunityProjection {
  dates:Array<{id:string;title:string;category_label:string;starts_on:string}>;
  calendarDays:Array<{id:string;date:string;label:string;is_instructional:boolean}>;
  acknowledgements:Array<{id:string;revision:number;title:string;acknowledged_at:string|null}>;
  pendingPolicies:PolicyWorkspacePending[];
  noticeFacts:NoticeWorkspaceFacts;
}

/** Compact source records from the three date/publication owners. The shared
 * current actor is already established and fenced by the Workspace repository;
 * the policy audience predicate is the same one used by the policy library. */
export function workspaceCommunityProjection(db:Kysely<Database>|Transaction<Database>,schoolId:string,userId:string,input:WorkspaceCommunityProjectionInput|null,at:Date=executionNow()) {
  if(!input)return sql<WorkspaceCommunityProjection|null>`NULL::jsonb`;
  const policies=publishedPolicyVersions(db,schoolId,userId)
    .select(["version.id","version.revision","version.title","version.published_at","acknowledgement.acknowledged_at","acknowledgement.id as acknowledgement_id"])
    .where("version.requires_acknowledgement","=",true)
    .where(sql<boolean>`(acknowledgement.id IS NULL OR (acknowledgement.acknowledged_at AT TIME ZONE ${input.timeZone})::date=${input.localDate}::date)`);
  const notices=noticeWorkspaceFacts(schoolId,userId,at.toISOString(),input.localDate,input.timeZone,input.includeManagement===true);
  const dates=input.includeAgenda?sql`(SELECT COALESCE(jsonb_agg(item ORDER BY starts_on,id),'[]'::jsonb) FROM (
    SELECT date.id,date.title,date.category_label,date.starts_on FROM campus_dates date WHERE date.school_id=${schoolId}::uuid
      AND date.state='published' AND date.starts_on<=${input.through}::date AND date.ends_on>=${input.localDate}::date
  ) item)`:sql`'[]'::jsonb`;
  const calendar=input.includeAgenda?sql`(SELECT COALESCE(jsonb_agg(item ORDER BY date),'[]'::jsonb) FROM (
    SELECT day.id,day.date,day.label,day.is_instructional FROM school_calendar_days day WHERE day.school_id=${schoolId}::uuid
      AND day.date BETWEEN ${input.localDate}::date AND ${input.through}::date
  ) item)`:sql`'[]'::jsonb`;
  return sql<WorkspaceCommunityProjection>`(SELECT jsonb_build_object(
    'dates',${dates},'calendarDays',${calendar},
    'acknowledgements',COALESCE(jsonb_agg(jsonb_build_object('id',id,'revision',revision,'title',title,'acknowledged_at',acknowledged_at)
      ORDER BY acknowledged_at DESC,id) FILTER(WHERE acknowledged_at IS NOT NULL),'[]'::jsonb),
    'pendingPolicies',COALESCE(jsonb_agg(jsonb_build_object('id',id,'revision',revision,'title',title,'published_at',published_at)
      ORDER BY published_at DESC,id) FILTER(WHERE acknowledgement_id IS NULL),'[]'::jsonb),
    'noticeFacts',(SELECT to_jsonb(notices) FROM (${notices}) notices)
  ) FROM (${policies}) policy)`;
}
