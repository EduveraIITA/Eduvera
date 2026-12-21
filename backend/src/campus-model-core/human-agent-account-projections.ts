import { ForbiddenException } from "@nestjs/common";
import { executionEnvironmentStorage } from "./execution-time.runtime.js";
import { executionNamespaceForSchool } from "./operational-realm.js";
import { sql, type RawBuilder, type Transaction } from "kysely";
import type { Database } from "../database/types.js";

/** A current account endpoint must retain the generated founder relationship. */
export function hasGeneratedFounderEndpoint(school: RawBuilder<unknown>, person: RawBuilder<unknown>, userId: string) {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM campus_model_current_account_endpoints(${school},${userId}::uuid,now()) current_endpoint
    JOIN campus_model_agent_endpoints source ON source.id=current_endpoint.endpoint_id
    WHERE current_endpoint.person_id=${person} AND source.source_domain='institution_onboarding'
      AND source.source_record_id=${school}::text AND source.metadata->>'relationship'='private_workspace_owner'
  )`;
}

/** Refresh the Core labels only for exact people already changed by their owning domain. */
export async function refreshHumanAgentLabels(
  transaction: Transaction<Database>,
  changed: readonly { school_id: string; id: string }[],
  label: string,
) {
  if (!changed.length) return;
  await sql`UPDATE campus_model_agents agent SET label=${label},revision=agent.revision+1,updated_at=now()
    FROM jsonb_to_recordset(${JSON.stringify(changed)}::jsonb) AS changed(school_id uuid,id uuid)
    WHERE agent.school_id=changed.school_id AND agent.person_id=changed.id AND agent.agent_kind='human'
      AND agent.label IS DISTINCT FROM ${label}`.execute(transaction);
}

/** Active account candidates for an exact person at the caller's execution time. */
export function activePersonAccounts(school: RawBuilder<unknown>, person: RawBuilder<unknown>, at: Date) {
  return sql`SELECT endpoint.user_id FROM campus_model_agents agent
    JOIN campus_model_agent_endpoints endpoint ON endpoint.school_id=agent.school_id
      AND endpoint.agent_id=agent.id AND endpoint.endpoint_kind='account'
    WHERE agent.school_id=${school} AND agent.person_id=${person}
      AND campus_model_account_person_is_active(${school},endpoint.user_id,${person},${at}::timestamptz)`;
}

/** Current canonical identity projection, composable inside an owning domain's
 * exact source-review statement. Domain scope and recipient selection remain
 * the responsibility of the caller, and no private identity state is exposed. */
export function currentAccountEndpoints(school: RawBuilder<unknown>, userId: string | null, at: Date | string) {
  return sql`SELECT school_id,person_id,user_id
    FROM campus_model_current_account_endpoints(${school},${userId}::uuid,${at}::timestamptz)`;
}

/** Preferred eligible account endpoints for a bounded set of user IDs. The
 * canonical Core relation already rejects ambiguous person associations; this
 * supplies the same preferred endpoint as the single-account resolver. */
export function currentAccountEndpointsForAccounts(school:RawBuilder<unknown>,accounts:RawBuilder<unknown>,at:Date|string) {
  return sql`SELECT DISTINCT ON(user_id) user_id,person_id,endpoint_id,agent_id,effective_from,effective_until,label
    FROM campus_model_current_account_endpoints_for_accounts(${school}::uuid,${accounts}::uuid[],${at}::timestamptz)
    ORDER BY user_id,effective_from DESC,endpoint_id DESC`;
}

export interface CurrentPersonRecipient { person_id: string; user_id: string; label: string }

/** Set-wise preferred current recipients for an exact candidate person set. */
export function currentPersonRecipientRows(schoolId: string, people: RawBuilder<unknown>, at: Date) {
  return sql<CurrentPersonRecipient>`WITH preferred AS MATERIALIZED (
      SELECT agent.person_id,endpoint.user_id,btrim(concat_ws(' ',person.first_name,person.last_name)) AS label FROM campus_model_agents agent
      JOIN school_people person ON person.school_id=agent.school_id AND person.id=agent.person_id
      JOIN LATERAL (
        SELECT endpoint.user_id FROM campus_model_agent_endpoints endpoint
        WHERE endpoint.school_id=agent.school_id AND endpoint.agent_id=agent.id AND endpoint.endpoint_kind='account'
          AND endpoint.user_id IS NOT NULL AND endpoint.effective_from<=${at}::timestamptz
          AND (endpoint.effective_until IS NULL OR endpoint.effective_until>${at}::timestamptz)
        ORDER BY (endpoint.status='active') DESC,endpoint.effective_from DESC,endpoint.id DESC LIMIT 1
      ) endpoint ON true
      WHERE agent.school_id=${schoolId}::uuid AND agent.agent_kind='human' AND agent.person_id=ANY(${people})
    ), eligible AS MATERIALIZED (
      SELECT account.person_id,account.user_id FROM campus_model_current_account_endpoints_for_accounts(
        ${schoolId}::uuid,ARRAY(SELECT DISTINCT user_id FROM preferred),${at}::timestamptz) account
    ), recipients AS (
      SELECT preferred.person_id,preferred.user_id,preferred.label FROM preferred
      WHERE EXISTS(SELECT 1 FROM eligible account WHERE account.user_id=preferred.user_id AND account.person_id=preferred.person_id)
    ) SELECT person_id,user_id,label FROM recipients`;
}

/** Set-wise read of the same preferred endpoint used by person-agent resolution.
 * A selected endpoint must still resolve to this exact person in the current
 * execution world. This is a read projection; commands retain the identity port's
 * locking and diagnostic resolution. */
export async function currentPersonRecipients(transaction: Transaction<Database>, schoolId: string, people: readonly string[], at: Date) {
  const environment=executionEnvironmentStorage.getStore(), namespace=executionNamespaceForSchool(schoolId,environment);
  const result=new Map<string,{person_id:string;user_id:string;label:string}>();
  const selected=[...new Set(people)];
  for (let start=0;start<selected.length;start+=1000) {
    const batch=selected.slice(start,start+1000);
    const row=(await sql<{namespace:string|null;recipients:CurrentPersonRecipient[]}>`
      SELECT current_setting('thatcampus.namespace_id',true) AS namespace,
        COALESCE((SELECT jsonb_agg(recipients) FROM (${currentPersonRecipientRows(schoolId,sql`${batch}::uuid[]`,at)}) recipients),'[]'::jsonb) AS recipients`.execute(transaction)).rows[0]!;
    if (environment?.kind==='simulation' ? row.namespace!==namespace : Boolean(row.namespace&&row.namespace!==namespace))
      throw new ForbiddenException('Current person recipients require the selected execution data plane.');
    for (const recipient of row.recipients) result.set(recipient.person_id,recipient);
  }
  return result;
}
