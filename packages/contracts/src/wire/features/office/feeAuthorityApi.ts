/** Shared declaration-only contracts used by the universal frontend.
 * Keep domain authority and HTTP execution with the owning services. */
export interface FeeAuthorityExpected {
  mandate_revision: number;
  office_revision: number;
  appointment_revision: number;
  rule_revision: number;
  source_revisions: { id: string; revision: number }[];
}

export interface FeeAuthorityCandidate {
  mandate_id: string;
  title: string;
  office_title: string;
  holder_name: string;
  max_amount_paise: number | null;
  can_confirm: true;
  expected: FeeAuthorityExpected;
  sources: { id: string; revision: number; title: string; reference: string; provision: string;
    verification_state: string; effective_from: string; effective_until: string | null }[];
}

export interface FeeAuthorityWorkspace {
  school_id: string;
  route: { state: "ready" | "missing" | "unavailable"; reason: string | null; rule_id: string | null;
    revision: number; reviewer: { user_id: string; person_id: string; name: string; office_title: string } | null };
  candidates: FeeAuthorityCandidate[];
  other_holders: { name: string; office_title: string }[];
  reasons: string[];
  confirmation?: { state: "not_found" | "pending" | "accepted" | "not_accepted"; adoption_id?: string; rule_id?: string; revision?: number };
}

export interface FeeAuthoritySourceDocument {
  issuer: string;
  title: string;
  reference: string;
  provision: string;
  effective_from: string;
  effective_until: string | null;
  max_amount_inr: number | null;
}
export type FeeAuthoritySourceExpected = Record<'source' | 'office' | 'appointment' | 'mandate', { id: string; revision: number }>;
export interface FeeAuthoritySourceWorkspace {
  school_id: string;
  today: string;
  state: 'not_configured' | 'draft' | 'existing_authority' | 'unavailable';
  can_prepare: boolean;
  can_review: boolean;
  candidates: { user_id: string; person_id: string; name: string }[];
  draft: { expected: FeeAuthoritySourceExpected; holder_user_id: string; holder_person_id: string; holder_name: string; document: FeeAuthoritySourceDocument } | null;
  reason: string | null;
  confirmation?: { handler: 'governance.fee_authority_source'; command_id: string; action: 'draft' | 'review' | null; state: 'not_found' | 'pending' | 'accepted' | 'not_accepted'; result?: { mandate_id: string; revision: number; state: 'draft' | 'verified' } };
}
