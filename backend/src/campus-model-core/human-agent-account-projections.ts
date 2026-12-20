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
