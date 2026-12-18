export interface CoverRecipientReference { person_id: string; user_id: string }
export interface CoverOfferPolicyFields {
  enabled: boolean;
  recipients: CoverRecipientReference[];
  candidate_strategy: 'least_recently_accepted' | 'staff_code_ascending';
  staff_kind: 'teaching' | 'any';
  department_scope: 'same_as_absent' | 'institution';
  response_due_minutes: number;
  expires_after_minutes: number;
  approval_note: string;
}
export interface CoverOfferPolicyApproval extends CoverOfferPolicyFields {
  idempotency_key: string;
  expected_revision: number;
  expected_open_offer_token: string;
}
export interface ApprovedCoverOfferPolicy extends CoverOfferPolicyFields {
  revision: number;
  approved_at: string;
  approved_by_user_id: string;
}
export interface CoverOfferPolicyWorkspace {
  school_id: string;
  policy: ApprovedCoverOfferPolicy | null;
  legacy_route: 'active' | 'invalid' | null;
  eligible_recipients: Array<CoverRecipientReference & { name: string; designation: string; staff_kind: string; department: string }>;
  open_offers: { count: number; token: string };
}
export interface CoverOfferPolicyReceipt {
  school_id: string;
  idempotency_key: string;
  policy: ApprovedCoverOfferPolicy;
  reopened_count: number;
  reviewed_open_offer_token: string;
}
