import { sql } from "kysely";
import { operationalFeePermissionSources } from "./operational-fee-access.js";

export interface FinanceDiscoveryFacts {
  can_record_charge: boolean;
  has_own_account: boolean;
}

/** Current ledger authority and payer entitlement; no decision mandate is
 * implied by the technical recording permission. */
export function financeWorkspaceDiscoveryFacts(userId:string, schoolId:string, personId:string, at:Date) {
  return sql<FinanceDiscoveryFacts>`(
    SELECT jsonb_build_object(
      'can_record_charge', EXISTS(SELECT 1 FROM school_memberships membership
        JOIN users account ON account.id=membership.user_id AND account.is_active
        WHERE membership.school_id=${schoolId}::uuid AND membership.user_id=${userId}::uuid AND membership.is_active
        AND (membership.role='admin' OR membership.role='staff' AND EXISTS(${operationalFeePermissionSources(userId,schoolId,at)}))),
      'has_own_account', EXISTS(SELECT 1 FROM fee_invoices invoice
        JOIN schools school ON school.id=invoice.school_id
        WHERE invoice.school_id=${schoolId}::uuid AND invoice.person_id=${personId}::uuid
        AND EXISTS(SELECT 1 FROM fee_invoice_self_payer_entitlements entitlement
          WHERE entitlement.school_id=invoice.school_id AND entitlement.invoice_id=invoice.id
            AND entitlement.user_id=${userId}::uuid AND entitlement.person_id=invoice.person_id
            AND (${at}::timestamptz AT TIME ZONE school.timezone)::date BETWEEN entitlement.valid_from AND entitlement.valid_until
            AND NOT EXISTS(SELECT 1 FROM fee_invoice_self_payer_revocations revocation
              WHERE revocation.school_id=entitlement.school_id AND revocation.entitlement_id=entitlement.id)))
    )
  )`;
}
export function financeWorkspaceDiscoveryResult(facts:FinanceDiscoveryFacts, personId:string, label:string) {
  return { can_record_charge:facts.can_record_charge, accounts:facts.has_own_account
    ? [{person_id:personId,label,href:`/areas/fees/account?scope=person&person_id=${personId}`}] : [] };
}
