import test from 'node:test';
import assert from 'node:assert/strict';
import { setupCommandPath, setupCommandRead, setupIntentValid, setupReceiptMatches, setupReplayable, type SetupIntent } from '../src/features/SetupCommandPolicy';
import { categoryRuleBodyValid, workflowRulesValid, type InstitutionWorkflowRules } from '../src/features/InstitutionRulesPolicy';
const schoolId = '10000000-0000-4000-8000-000000000001', id = '10000000-0000-4000-8000-000000000002', key = '10000000-0000-4000-8000-000000000003', actor = '10000000-0000-4000-8000-000000000004';
const base = { version: 1 as const, schoolId, scope: 'exactOriginActorCampusWorld' };
const intent = (operation: SetupIntent['operation'], body: Record<string, unknown>, rest: Partial<SetupIntent> = {}): SetupIntent => ({ ...base, operation, resource: schoolId, method: 'POST', body, ...rest });
const rules: InstitutionWorkflowRules = { revision: 3, attendance_submission_cutoff: '14:00', attendance_academic_mode: 'daily_class', attendance_campus_mode: 'entry_exit', attendance_academic_channels: ['staff_roll_call'], attendance_campus_channels: ['staff_entry'], attendance_self_check_in_mode: 'staff_review', attendance_session_open_before_minutes: 10, attendance_session_close_after_minutes: 30, attendance_finalization_mode: 'principal_review', attendance_auto_finalize_minutes: 60, attendance_overdue_reminder_minutes: 10, attendance_overdue_escalation_minutes: 20, event_entry_hours_before: 2, event_staff_hours_after: 24, journey_lead_minutes: 15, message_edit_minutes: 5, message_attachment_mb: 10 };
test('commands bind exact actor/world/campus and owning endpoint, never arbitrary URL', () => {
  const value = intent('policySubmit', { expected_revision: 4 }, { resource: id });
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupIntentValid(value, 'another-world', schoolId), false);
  assert.equal(setupIntentValid(value, base.scope, id), false);
  assert.equal(setupCommandPath(value), `/api/v1/schools/${schoolId}/governance/policy-versions/${id}/submit/`);
  assert.equal(setupCommandRead(value), `/api/v1/schools/${schoolId}/governance/workspace/`);
  assert.equal(setupIntentValid({ ...value, resource: '../profile' }, base.scope, schoolId), false);
});
test('unkeyed governance and rule saves cannot replay an unknown outcome', () => {
  for (const operation of ['authorityDraft', 'regulatoryProfile', 'policyDraft', 'policySubmit', 'policyReview', 'promotion', 'workflow', 'category', 'examPolicy'] as const) assert.equal(setupReplayable({ operation }), false);
  assert.equal(setupReplayable({ operation: 'organization' }), true);
  assert.equal(setupReplayable({ operation: 'invigilationPolicy' }), true);
});
test('policy draft receipt proves family, version, revision and exact content', () => {
  const value = intent('policyDraft', { title: 'Attendance policy', summary: 'Reviewed school policy', body_markdown: 'Exact reviewed content', audience_roles: ['staff', 'guardian'], requires_acknowledgement: true, effective_on: '2026-10-29', review_due_on: null, source_note: 'Institution source', expected_revision: 2 }, { resource: 'attendance_policy', proof: { familyId: id, versionId: key } });
  const result = { ...value.body, school_id: schoolId, family_id: id, id: key, revision: 3, status: 'draft', audience_roles: ['guardian', 'staff'] };
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, result), true);
  for (const changed of [{ school_id: id }, { family_id: key }, { id }, { body_markdown: 'Other text' }, { revision: 4 }, { status: 'published' }]) assert.equal(setupReceiptMatches(value, { ...result, ...changed }), false);
  assert.equal(setupIntentValid({ ...value, body: { ...value.body, review_due_on: '2026-10-28' } }, base.scope, schoolId), false);
});
test('review direct result binds exact version, decision and recorded note', () => {
  const value = intent('policyReview', { expected_revision: 8, decision: 'publish', note: 'Approved exact version', override_reason: '' }, { resource: id });
  const result = { school_id: schoolId, id, revision: 9, status: 'published', review_note: value.body.note };
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, result), true);
  assert.equal(setupReceiptMatches(value, { ...result, status: 'draft' }), false);
  assert.equal(setupReceiptMatches(value, { ...result, review_note: 'Another note' }), false);
});
test('authority draft verifies named officeholder and explicitly linked current user', () => {
  const value = intent('authorityDraft', { legal_operator_name: 'Institution Trust', lead_officeholder_name: 'Asha Rao', lead_is_current_user: true, authority_basis_title: 'Reviewed trust instrument', authority_reference: 'Resolution 12' }, { proof: { actorUserId: actor } });
  const result = { sources: [{ id, code: 'institution_foundation', title: value.body.authority_basis_title, issuer: value.body.legal_operator_name, reference: value.body.authority_reference, verification_state: 'recorded' }], offices: [{ appointment_id: key, first_name: 'Asha', last_name: 'Rao', linked_user_id: actor }], rules: [] };
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, result), true);
  assert.equal(setupReceiptMatches(value, { ...result, offices: [{ ...result.offices[0], linked_user_id: id }] }), false);
  assert.equal(setupReceiptMatches(value, { ...result, offices: [{ ...result.offices[0], first_name: 'Someone' }] }), false);
});
test('organization keyed replay tolerates JSONB object order but rejects changed tree or revision', () => {
  const nodes = [{ id, parent_id: null, kind: 'department', name: 'Sciences', description: '', tone: 'teal', head_staff_id: null, member_ids: [] }], value = intent('organization', { nodes, expected_revision: 2, request_id: key }, { method: 'PUT' });
  const reordered = nodes.map(node => Object.fromEntries(Object.entries(node).reverse()));
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, { nodes: reordered, revision: 3, replayed: true }), true);
  assert.equal(setupReceiptMatches(value, { nodes: [{ ...nodes[0], name: 'Other' }], revision: 3, replayed: true }), false);
  assert.equal(setupReceiptMatches(value, { nodes, revision: 4, replayed: true }), false);
  assert.equal(setupIntentValid({ ...value, method: 'POST' }, base.scope, schoolId), false);
});
test('invigilation recovery binds campus, reason, exact recipients and revision', () => {
  const value = intent('invigilationPolicy', { expected_revision: 0, idempotency_key: key, enabled: true, recipient_person_ids: [id, actor], response_due_minutes: 60, expires_after_minutes: 120, approval_note: 'Reviewed campus arrangement' });
  const result = { school_id: schoolId, policy: { ...value.body, revision: 1, recipient_person_ids: [actor, id] } };
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, result), true);
  assert.equal(setupReceiptMatches(value, { ...result, school_id: id }), false);
  assert.equal(setupReceiptMatches(value, { ...result, policy: { ...result.policy, approval_note: 'Other reason' } }), false);
  assert.equal(setupIntentValid({ ...value, body: { ...value.body, expires_after_minutes: 59 } }, base.scope, schoolId), false);
});
test('cover offer rule recovery proves the reviewed recipients, timing, approval and exact outstanding work', () => {
  const reviewed = { expected_revision: 2, expected_open_offer_token: 'a'.repeat(64), idempotency_key: key, enabled: true,
    recipients: [{ person_id: id, user_id: actor }], candidate_strategy: 'least_recently_accepted', staff_kind: 'teaching', department_scope: 'institution',
    response_due_minutes: 60, expires_after_minutes: 120, approval_note: 'Reviewed cover allocation' };
  const value = intent('coverOfferPolicy', reviewed, { proof: { actorUserId: actor, openOfferCount: 3 } });
  const result = { school_id: schoolId, idempotency_key: key, reopened_count: 3, reviewed_open_offer_token: reviewed.expected_open_offer_token,
    policy: { ...reviewed, revision: 3, approved_by_user_id: actor, approved_at: '2026-12-18T00:00:00.000Z' } };
  assert.equal(setupReplayable(value), true);
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupCommandPath(value), `/api/v1/schools/${schoolId}/staff/cover-offer-policy/`);
  assert.equal(setupReceiptMatches(value, result), true);
  assert.equal(setupReceiptMatches(value, { ...result, idempotency_key: actor }), false);
  assert.equal(setupReceiptMatches(value, { ...result, reopened_count: 2 }), false);
  assert.equal(setupReceiptMatches(value, { ...result, reviewed_open_offer_token: 'b'.repeat(64) }), false);
  assert.equal(setupReceiptMatches(value, { ...result, policy: { ...result.policy, recipients: [{ person_id: id, user_id: key }] } }), false);
  assert.equal(setupReceiptMatches(value, { ...result, policy: { ...result.policy, candidate_strategy: 'staff_code_ascending' } }), false);
  assert.equal(setupIntentValid({ ...value, body: { ...reviewed, expires_after_minutes: 59 } }, base.scope, schoolId), false);
  assert.equal(setupIntentValid({ ...value, body: { ...reviewed, enabled: false } }, base.scope, schoolId), false);
  assert.equal(setupIntentValid({ ...value, body: { ...reviewed, enabled: false, recipients: [] } }, base.scope, schoolId), true);
});
test('attendance save validates reminder order and preserves unrelated workflow values', () => {
  const { revision, ...fields } = rules, value = intent('workflow', { ...fields, expected_revision: revision });
  assert.equal(workflowRulesValid(rules), true);
  assert.equal(workflowRulesValid({ ...rules, attendance_overdue_escalation_minutes: 10 }), false);
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, { ...rules, revision: 4 }), true);
  assert.equal(setupReceiptMatches(value, { ...rules, revision: 4, message_edit_minutes: 0 }), false);
  assert.equal(setupIntentValid({ ...value, body: { expected_revision: revision } }, base.scope, schoolId), false);
});
test('category changes bind both independent policy revisions and original windows', () => {
  const body = { expected_workflow_revision: 3, expected_domain_revision: 2, journey_lead_minutes: 15, enabled: true, enabled_modes: ['guardian_pickup'], change_cutoff: '13:00', location_retention_hours: 24, location_stale_seconds: 90 }, value = intent('category', body, { resource: 'departure' });
  const result = { category: 'departure', workflow: { ...rules, revision: 4 }, domain: { revision: 3, enabled: true, enabled_modes: ['guardian_pickup'], change_cutoff: '13:00', location_retention_hours: 24, location_stale_seconds: 90 } };
  assert.equal(categoryRuleBodyValid('departure', body), true);
  assert.equal(categoryRuleBodyValid('departure', { ...body, enabled_modes: [] }), false);
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, result), true);
  assert.equal(setupReceiptMatches(value, { ...result, domain: { ...result.domain, revision: 4 } }), false);
  assert.equal(setupReceiptMatches(value, { ...result, workflow: { ...result.workflow, journey_lead_minutes: 20 } }), false);
});
test('promotion sends reviewed mapping and accepts only an explicit confirmed count', () => {
  const value = intent('promotion', { source_term_id: id, target_term_id: key, mappings: [{ from_class_id: id, to_class_id: actor }], confirm: true });
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, { count: 20, confirmed: true }), true);
  assert.equal(setupReceiptMatches(value, { count: 20, confirmed: false }), false);
  assert.equal(setupReceiptMatches(value, { count: -1, confirmed: true }), false);
});

test('first regulatory profile accepts only the core pack derived from the reviewed institution type and country', () => {
  const value = intent('regulatoryProfile', {
    expected_revision: 2, institution_kind: 'school', country_code: 'IN', state_code: '', district: '',
    management_kind: 'trust_society', delivery_mode: 'in_person', education_levels: ['primary'], regulator_codes: [],
    capability_packs: [], recognition_reference: '', affiliation_reference: '', minors_enrolled: true, residential: true,
    transport_provided: true, staff_count_band: '0_9', reviewed_on: null, review_note: '',
  }, { method: 'PATCH' });
  const saved = { ...value.body, school_id: schoolId, revision: 3, capability_packs: ['india_school_core'] };
  assert.equal(setupIntentValid(value, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(value, saved), true);
  assert.equal(setupReceiptMatches(value, { ...saved, capability_packs: ['india_college_core'] }), false);
  assert.equal(setupReceiptMatches(value, { ...saved, minors_enrolled: false }), false);
});

test('campus event attendance requests and receipts bind both revisions, values and the campus', () => {
  const override = { event_entry_hours_before: 0, event_staff_hours_after: 720 };
  const command = intent('campusEventWindow', { expected_revision: 0, expected_institution_revision: 9,
    request_id: key, override }, { method: 'PUT', resource: id });
  const receipt = { school_id: schoolId, campus_id: id, request_id: key, revision: 1, institution_revision: 9, override };
  assert.equal(setupCommandPath(command), `/api/v1/operating-rules/${schoolId}/campuses/${id}/event-attendance`);
  assert.equal(setupIntentValid(command, command.scope, schoolId), true);
  assert.equal(setupReplayable(command), true);
  assert.equal(setupReceiptMatches(command, receipt), true);
  assert.equal(setupReceiptMatches(command, { ...receipt, campus_id: actor }), false);
  assert.equal(setupReceiptMatches(command, { ...receipt, override: null }), false);
  assert.equal(setupReceiptMatches(command, { ...receipt, institution_revision: 8 }), false);
  assert.equal(setupIntentValid({ ...command, body: { ...command.body, override: { ...override, event_staff_hours_after: 721 } } },
    command.scope, schoolId), false);
});

test('campus daily register receipts retain both reviewed time zones and the exact clock value', () => {
  const body = { expected_revision: 2, expected_institution_revision: 9, request_id: key,
    expected_institution_time_zone: 'UTC', expected_campus_time_zone: 'Asia/Kolkata', override: { cutoff: '11:30' } };
  const command = intent('campusDailyDeadline', body, { method: 'PUT', resource: id });
  const saved = { school_id: schoolId, campus_id: id, request_id: key, revision: 3, institution_revision: 9,
    institution_time_zone: 'UTC', campus_time_zone: 'Asia/Kolkata', override: body.override };
  assert.equal(setupIntentValid(command, command.scope, schoolId), true);
  assert.equal(setupReplayable(command), true);
  assert.equal(setupReceiptMatches(command, saved), true);
  assert.equal(setupReceiptMatches(command, { ...saved, campus_time_zone: 'UTC' }), false);
  assert.equal(setupReceiptMatches(command, { ...saved, override: null }), false);
  assert.equal(setupIntentValid({ ...command, body: { ...body, override: { cutoff: '24:00' } } }, command.scope, schoolId), false);
});

test('observation policy commands use their own campus endpoint and exact replay receipt', () => {
  const override = { observation_hours_before: 0, observation_hours_after: 168 };
  const action = intent('campusObservationWindow', { expected_revision: 0, expected_institution_revision: 4,
    request_id: key, override }, { method: 'PUT', resource: id });
  const receipt = { school_id: schoolId, campus_id: id, request_id: key, revision: 1, institution_revision: 4, override };
  assert.equal(setupCommandPath(action), `/api/v1/operating-rules/${schoolId}/campuses/${id}/event-observation`);
  assert.equal(setupIntentValid(action, action.scope, schoolId), true);
  assert.equal(setupReplayable(action), true);
  assert.equal(setupReceiptMatches(action, receipt), true);
  assert.equal(setupReceiptMatches(action, { ...receipt, institution_revision: 5 }), false);
  assert.equal(setupReceiptMatches(action, { ...receipt, override: null }), false);
  assert.equal(setupIntentValid({ ...action, body: { ...action.body, override: { ...override, observation_hours_after: 169 } } },
    action.scope, schoolId), false);
});

test('promotion receipts preserve legacy recovery while binding the modern reviewed roster', () => {
  const body = { source_term_id: id, target_term_id: key, mappings: [{ from_class_id: key, to_class_id: actor }], confirm: true };
  const legacy = intent('promotion', body, { proof: { previewCount: 3 } });
  const fingerprint = 'a'.repeat(64);
  const reviewed = intent('promotion', { ...body, review_fingerprint: fingerprint }, { proof: { previewCount: 3 } });
  assert.equal(setupIntentValid(legacy, base.scope, schoolId), true);
  assert.equal(setupReceiptMatches(legacy, { confirmed: true, count: 3 }), true);
  assert.equal(setupIntentValid(reviewed, base.scope, schoolId), true);
  assert.equal(setupIntentValid({ ...reviewed, body: { ...reviewed.body, review_fingerprint: 'invalid' } }, base.scope, schoolId), false);
  assert.equal(setupReceiptMatches(reviewed, { confirmed: true, count: 3, review_fingerprint: fingerprint }), true);
  assert.equal(setupReceiptMatches(reviewed, { confirmed: true, count: 3 }), false);
  assert.equal(setupReceiptMatches(reviewed, { confirmed: true, count: 4, review_fingerprint: fingerprint }), false);
  assert.equal(setupReceiptMatches(reviewed, { confirmed: true, count: 3, review_fingerprint: 'b'.repeat(64) }), false);
  assert.equal(setupReplayable(reviewed), false);
});

test('programme regional format is validated and bound to the exact reviewed save', () => {
  const body = { request_id: key, expected_revision: 2, code: 'COMPUTING', name: 'Computing', award: '', department_id: null };
  const legacy = intent('academicProgramme', body, { resource: id, method: 'PUT' });
  const receipt = { ...body, school_id: schoolId, id, revision: 3 };
  assert.equal(setupReceiptMatches(legacy, receipt), true);
  for (const format_locale of ['en-AU', null]) {
    const exact = { ...legacy, body: { ...body, format_locale } };
    assert.equal(setupIntentValid(exact, base.scope, schoolId), true);
    assert.equal(setupReceiptMatches(exact, receipt), false);
    assert.equal(setupReceiptMatches(exact, { ...receipt, format_locale }), true);
  }
  assert.equal(setupIntentValid({ ...legacy, body: { ...body, format_locale: 'invalid_locale' } }, base.scope, schoolId), false);
});
