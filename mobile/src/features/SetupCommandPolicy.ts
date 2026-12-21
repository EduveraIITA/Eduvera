import { boundedInteger, clockTime, categoryRuleBodyValid, workflowRulesValid, workflowNumbers } from './InstitutionRulesPolicy';
import { validTerminologyOverrides } from '../lib/institution-first-setup';
import { sameCalendarDefaultChange, validCalendarDefaultChange } from '../lib/academic-calendar-default';
export type SetupOperation = 'facilitiesMaintenance' | 'diningParticipation' | 'resourceItemPlan' | 'accommodationRoomBlock' | 'accommodationTransfer' | 'transportRoute' | 'feeCounterPayment' | 'feeRefund' | 'feeSeries' | 'assessmentDraftDetails' | 'assessmentCycle' | 'authorityDraft' | 'regulatoryProfile' | 'customPolicy' | 'policyDraft' | 'policySubmit' | 'policyReview' | 'promotion' | 'workflow' | 'category' | 'examPolicy' | 'invigilationPolicy' | 'coverOfferPolicy' | 'organization' | 'campusQrRule' | 'campusEventWindow' | 'campusObservationWindow' | 'campusDailyDeadline' | 'campusTermWindow' | 'academicProgramme';
export interface SetupIntent { version: 1; scope: string; schoolId: string; operation: SetupOperation; resource: string; method: 'POST' | 'PATCH' | 'PUT'; body: Record<string, unknown>; proof?: Record<string, unknown>; accepted?: unknown }
export const setupUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const setupRevision = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && Number(value) >= min;
export const setupPromotionFingerprint = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const setupDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, nested]) => [key, canonical(nested)])) : value;
const same = (left: unknown, right: unknown) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
const arraySame = (left: unknown, right: unknown) => Array.isArray(left) && Array.isArray(right) && left.length === right.length && [...left].sort().join('\0') === [...right].sort().join('\0');
function regulatoryBodyValid(body: Record<string, unknown>) { const text = (key: string, max: number) => typeof body[key] === 'string' && String(body[key]).length <= max; return ['school', 'college', 'coaching', 'hybrid'].includes(String(body.institution_kind)) && /^[A-Z]{2}$/.test(String(body.country_code)) && ['government', 'government_aided', 'private_unaided', 'trust_society', 'corporate', 'other'].includes(String(body.management_kind)) && ['in_person', 'online', 'hybrid'].includes(String(body.delivery_mode)) && ['0_9', '10_49', '50_99', '100_249', '250_plus'].includes(String(body.staff_count_band)) && text('state_code', 12) && text('district', 120) && text('recognition_reference', 180) && text('affiliation_reference', 180) && text('review_note', 1000) && ['residential', 'transport_provided', 'minors_enrolled'].every(key => typeof body[key] === 'boolean') && (body.reviewed_on === null || setupDay(body.reviewed_on)) && Array.isArray(body.education_levels) && body.education_levels.length > 0 && body.education_levels.length <= 12 && body.education_levels.every(value => typeof value === 'string' && /^[a-z][a-z0-9_]{1,39}$/.test(value)) && Array.isArray(body.regulator_codes) && body.regulator_codes.length <= 12 && body.regulator_codes.every(value => typeof value === 'string' && value.length > 0 && value.length <= 48) && Array.isArray(body.capability_packs) && body.capability_packs.length <= 12 && body.capability_packs.every(value => typeof value === 'string' && /^[a-z][a-z0-9_]{2,63}$/.test(value)); }
function organizationGraphValid(nodes: unknown[]) { const rows = nodes as Array<{ id: string; parent_id: string | null }>, byId = new Map(rows.map(row => [row.id, row])); if (byId.size !== rows.length) return false; for (const row of rows) { const visited = new Set([row.id]); let parent = row.parent_id; while (parent) { if (visited.has(parent)) return false; const ancestor = byId.get(parent); if (!ancestor) return false; visited.add(parent); if (visited.size > 12) return false; parent = ancestor.parent_id; } } return true; }
export function setupReplayable(intent: Pick<SetupIntent, 'operation'>) { return ['facilitiesMaintenance', 'diningParticipation', 'resourceItemPlan', 'accommodationRoomBlock', 'accommodationTransfer', 'transportRoute', 'feeCounterPayment', 'feeRefund', 'feeSeries', 'assessmentDraftDetails', 'assessmentCycle', 'customPolicy', 'organization', 'invigilationPolicy', 'coverOfferPolicy', 'campusQrRule', 'campusEventWindow', 'campusObservationWindow', 'campusDailyDeadline', 'campusTermWindow', 'academicProgramme'].includes(intent.operation); }
export function setupCommandPath(intent: Pick<SetupIntent, 'schoolId' | 'operation' | 'resource'>) { const root = `/api/v1/schools/${encodeURIComponent(intent.schoolId)}`, governance = `${root}/governance`, { operation, resource } = intent;
  if (operation === 'assessmentDraftDetails') return `${root}/assessments/${encodeURIComponent(resource)}/actions/revise-draft-details/`;
  if (operation === 'facilitiesMaintenance') return resource==='setup'?`${root}/facilities/maintenance`:`${root}/facilities/repairs/${encodeURIComponent(resource)}/costs`;
  if (operation === 'diningParticipation') return `${root}/dining/participation/${resource}/`.slice(0,-1);
  if (operation === 'resourceItemPlan') return `${root}/resources/items/${encodeURIComponent(resource)}/plans`;
  if (operation === 'accommodationRoomBlock') return `${root}/facilities/accommodation/rooms/${encodeURIComponent(resource)}/blocks`;
  if (operation === 'accommodationTransfer') return `${root}/facilities/accommodation/stays/${encodeURIComponent(resource)}/transfer`;
  if (operation === 'transportRoute') return `/api/v1/departure/schools/${encodeURIComponent(intent.schoolId)}/routes/${encodeURIComponent(resource)}/`;
  if (operation === 'feeCounterPayment') return `${root}/fees/invoices/${encodeURIComponent(resource)}/counter-payment/`;
  if (operation === 'feeRefund') return `${root}/fees/invoices/${encodeURIComponent(resource)}/refunds/`;
  if (operation === 'feeSeries') return `${root}/fees/charge-series/${encodeURIComponent(resource)}/`;
  if (operation === 'assessmentCycle') return `${root}/assessments/cycles/${encodeURIComponent(resource)}/`;
  if (operation === 'authorityDraft') return `${governance}/authority/draft/`;
  if (operation === 'regulatoryProfile') return `${governance}/profile/`;
  if (operation === 'customPolicy') return `${governance}/custom-policies/`;
  if (operation === 'policyDraft') return `${governance}/policies/${encodeURIComponent(resource)}/draft/`;
  if (operation === 'policySubmit' || operation === 'policyReview') return `${governance}/policy-versions/${encodeURIComponent(resource)}/${operation === 'policySubmit' ? 'submit' : 'review'}/`;
  if (operation === 'promotion') return `${root}/rollover/`;
  if (operation === 'workflow') return `/api/v1/operating-rules/${encodeURIComponent(intent.schoolId)}/`;
  if (operation === 'academicProgramme') return `/api/v1/learning/offerings/programmes/${encodeURIComponent(resource)}/`;
  if (operation === 'campusTermWindow') return `${root}/campus-term-windows/${resource.split(':').map(encodeURIComponent).join('/')}`;
  if (operation === 'campusDailyDeadline') return `/api/v1/operating-rules/${encodeURIComponent(intent.schoolId)}/campuses/${encodeURIComponent(resource)}/daily-register-deadline`;
  if (operation === 'campusObservationWindow') return `/api/v1/operating-rules/${encodeURIComponent(intent.schoolId)}/campuses/${encodeURIComponent(resource)}/event-observation`;
  if (operation === 'campusEventWindow') return `/api/v1/operating-rules/${encodeURIComponent(intent.schoolId)}/campuses/${encodeURIComponent(resource)}/event-attendance`;
  if (operation === 'campusQrRule') return `/api/v1/operating-rules/${encodeURIComponent(intent.schoolId)}/campuses/${encodeURIComponent(resource)}/qr-attendance`;
  if (operation === 'category') return `/api/v1/operating-rules/${encodeURIComponent(intent.schoolId)}/categories/${encodeURIComponent(resource)}`;
  if (operation === 'coverOfferPolicy') return `${root}/staff/cover-offer-policy/`;
  if (operation === 'examPolicy' || operation === 'invigilationPolicy') return `${root}/assessments/${operation === 'examPolicy' ? 'exam-policy' : 'invigilation-invitations'}/`;
  return `${root}/organization/`;
}
export function setupCommandRead(intent: SetupIntent) { const root = `/api/v1/schools/${encodeURIComponent(intent.schoolId)}`; if (['authorityDraft', 'regulatoryProfile', 'customPolicy', 'policyDraft', 'policySubmit', 'policyReview'].includes(intent.operation)) return `${root}/governance/workspace/`; if (intent.operation === 'assessmentDraftDetails') return `${root}/assessments/${encodeURIComponent(intent.resource)}/`; if (intent.operation === 'assessmentCycle') return `${root}/assessments/workspace/?academic_context=offering_v1`; if (intent.operation === 'promotion') return `${root}/administration/`; return setupCommandPath(intent); }
export function setupIntentValid(value: unknown, scope: string, schoolId: string): value is SetupIntent { const intent = value as SetupIntent, body = object(intent?.body); if (!intent || intent.version !== 1 || intent.scope !== scope || intent.schoolId !== schoolId || !setupUuid(schoolId) || !body || typeof intent.resource !== 'string') return false;
  switch (intent.operation) {
    case 'assessmentDraftDetails': {
      const details = object(body.draft_details);
      return intent.method === 'POST' && setupUuid(intent.resource) && setupUuid(body.idempotency_key) && setupRevision(body.expected_revision,1) &&
        !!details && typeof details.title === 'string' && details.title.trim().length>=2 && details.title.length<=160 &&
        typeof details.maximum_marks === 'number' && details.maximum_marks>0 && details.maximum_marks<=100000 &&
        (details.grading_policy_id === null || setupUuid(details.grading_policy_id)) && typeof details.instructions === 'string' && details.instructions.length<=2000;
    }
    case 'facilitiesMaintenance':return intent.method==='POST'&&setupUuid(body.id)&&setupUuid(body.command_id)&&setupRevision(body.expected_revision)&&
      (intent.resource==='setup'&&['route','plan','retire_plan','generate'].includes(String(body.action))||setupUuid(intent.resource)&&body.action==='cost'&&typeof body.description==='string'&&boundedInteger(body.quantity,1,100000)&&boundedInteger(body.amount_minor,0,100000000)&&typeof body.currency==='string'&&/^[A-Z]{3}$/.test(body.currency)&&typeof body.reference==='string');
    case 'diningParticipation':{
      const match=intent.resource.match(/^(service|session)\/([0-9a-f-]{36})$/i);
      if(intent.method!=='POST'||!match||!setupUuid(match[2])||!setupUuid(body.id)||!setupUuid(body.command_id)||!setupRevision(body.expected_revision))return false;
      if(match[1]==='session')return body.action==='menu'&&Array.isArray(body.items)&&body.items.length<=50&&body.items.every(item=>{const v=object(item);return !!v&&['name','course','dietary','allergens'].every(key=>typeof v[key]==='string')&&String(v.name).trim().length>0;})||['serve','retract'].includes(String(body.action))&&setupUuid(body.person_id);
      return body.action==='retire_plan'||body.action==='plan'&&typeof body.name==='string'&&body.name.trim().length>1&&(body.group_id===null||setupUuid(body.group_id))&&typeof body.meal_label==='string'&&typeof body.valid_from==='string'&&(body.valid_until===null||typeof body.valid_until==='string')||body.action==='dietary'&&setupUuid(body.person_id)&&typeof body.dietary==='string'&&typeof body.allergens==='string';
    }
    case 'resourceItemPlan':return intent.method==='POST'&&setupUuid(intent.resource)&&setupUuid(body.command_id)&&setupUuid(body.id)&&
      (body.action==='cancel'&&setupRevision(body.expected_revision,1)||body.action==='inspect'&&body.expected_revision===0&&['usable','damaged','held'].includes(String(body.condition))&&typeof body.note==='string'&&body.note.trim().length>=3&&body.note.length<=500||
      body.action==='reserve'&&body.expected_revision===0&&setupUuid(body.borrower_person_id)&&typeof body.starts_at==='string'&&Number.isFinite(Date.parse(body.starts_at))&&typeof body.ends_at==='string'&&Date.parse(body.ends_at)>Date.parse(body.starts_at)&&typeof body.purpose==='string'&&body.purpose.trim().length>=3&&body.purpose.length<=300);
    case 'accommodationRoomBlock':return intent.method==='POST'&&setupUuid(intent.resource)&&setupUuid(body.command_id)&&setupUuid(body.block_id)&&typeof body.reason==='string'&&body.reason.trim().length>=3&&body.reason.length<=500&&
      (body.action==='cancel'&&setupRevision(body.expected_revision,1)||body.action==='block'&&body.expected_revision===0&&typeof body.starts_at==='string'&&Number.isFinite(Date.parse(body.starts_at))&&typeof body.ends_at==='string'&&Number.isFinite(Date.parse(body.ends_at))&&Date.parse(body.ends_at)>Date.parse(body.starts_at));
    case 'accommodationTransfer':return intent.method==='POST'&&setupUuid(intent.resource)&&setupRevision(body.expected_revision,1)&&
      ['move_out_command_id','close_command_id','new_stay_id','move_in_command_id','room_id'].every(key=>setupUuid(body[key]))&&
      (body.place_id===null||setupUuid(body.place_id))&&typeof body.observed_at==='string'&&Number.isFinite(Date.parse(body.observed_at))&&typeof body.ends_at==='string'&&Number.isFinite(Date.parse(body.ends_at))&&
      typeof body.expected_room_timezone==='string'&&body.expected_room_timezone.length>0&&typeof body.note==='string'&&body.note.trim().length>=3&&body.note.length<=300&&
      body.observed===true&&['no_tracked_item','existing_access','tracked_required'].includes(String(body.access_mode))&&
      (body.hostel_eligibility_review===undefined||Array.isArray(body.hostel_eligibility_review)&&body.hostel_eligibility_review.every(value=>{const r=object(value);return !!r&&setupUuid(r.hostel_id)&&setupRevision(r.revision,1);}));
    case 'transportRoute':return intent.method==='PATCH'&&setupUuid(intent.resource)&&setupUuid(body.command_id)&&setupRevision(body.expected_revision,1)&&
      (body.action==='retire'||body.action==='restore'||body.action==='edit'&&typeof body.name==='string'&&body.name.trim().length>=2&&body.name.length<=120&&
      typeof body.code==='string'&&body.code.trim().length>=2&&body.code.length<=32&&['institution_managed','contracted'].includes(String(body.service_kind))&&
      typeof body.vehicle_label==='string'&&body.vehicle_label.length<=80&&typeof body.provider_name==='string'&&body.provider_name.length<=120&&(body.append_stops===undefined||Array.isArray(body.append_stops)&&body.append_stops.length<=100&&body.append_stops.every(value=>{const row=object(value);return !!row&&typeof row.name==='string'&&row.name.trim().length>=2&&row.name.length<=120&&['to_institution','from_institution'].includes(String(row.direction));}))&&(body.stop_changes===undefined||Array.isArray(body.stop_changes)&&body.stop_changes.length<=500&&body.stop_changes.every(value=>{const row=object(value);return !!row&&setupUuid(row.id)&&(row.action==='remove'||row.action==='rename'&&typeof row.name==='string'&&row.name.trim().length>=2&&row.name.length<=120);})));
    case 'feeCounterPayment': return intent.method==='POST'&&setupUuid(intent.resource)&&setupUuid(body.command_id)&&setupUuid(body.payment_id)&&
      boundedInteger(body.amount_paise,1,100000000)&&['cash','bank_transfer','cheque'].includes(String(body.method))&&
      typeof body.reference==='string'&&body.reference.trim().length>=3&&body.reference.length<=120&&body.funds_received===true;
    case 'feeRefund': return intent.method==='POST'&&setupUuid(intent.resource)&&setupUuid(body.command_id)&&setupUuid(body.refund_id)&&
      boundedInteger(body.amount_paise,1,100000000)&&['cash','bank_transfer','cheque'].includes(String(body.method))&&
      typeof body.reference==='string'&&body.reference.trim().length>=3&&body.reference.length<=120&&
      typeof body.reason==='string'&&body.reason.trim().length>=3&&body.reason.length<=500&&body.funds_returned===true;
    case 'feeSeries': {
      const selection=object(body.selection);
      return setupUuid(intent.resource)&&intent.method==='PATCH'&&setupUuid(body.command_id)&&setupRevision(body.expected_revision,0)&&
        (body.action==='pause'||body.action==='resume'||body.action==='save'&&typeof body.name==='string'&&body.name.trim().length>=2&&
          typeof body.reference_prefix==='string'&&body.reference_prefix.length<=50&&typeof body.description==='string'&&Number.isSafeInteger(body.amount_paise)&&Number(body.amount_paise)>0&&
          ['monthly','quarterly','annual'].includes(String(body.cadence))&&setupDay(body.next_due_on)&&(body.ends_on===null||setupDay(body.ends_on))&&!!selection&&
          Array.isArray(selection.person_ids)&&selection.person_ids.every(setupUuid)&&Array.isArray(selection.groups)&&selection.groups.every(item=>{const group=object(item);return !!group&&setupUuid(group.id)&&['participation','class','organization','learning'].includes(String(group.kind));}));
    }
    case 'assessmentCycle': return setupUuid(intent.resource) && intent.method === 'PATCH' && setupUuid(body.command_id) && setupRevision(body.expected_revision,1) &&
      (body.action === 'archive' ? typeof body.reason === 'string' && body.reason.trim().length >= 3 && body.reason.length <= 500 :
        body.action === 'edit' && typeof body.name === 'string' && body.name.trim().length >= 2 && body.name.length <= 120 &&
        typeof body.code === 'string' && body.code.trim().length >= 2 && body.code.length <= 32 &&
        typeof body.result_label === 'string' && body.result_label.trim().length >= 2 && body.result_label.length <= 80 &&
        setupDay(body.starts_on) && setupDay(body.ends_on) && String(body.starts_on) <= String(body.ends_on));
    case 'authorityDraft': return intent.resource === schoolId && intent.method === 'POST' && setupUuid(intent.proof?.actorUserId) && ['legal_operator_name', 'lead_officeholder_name', 'authority_basis_title'].every(key => typeof body[key] === 'string' && String(body[key]).trim().length >= (key === 'authority_basis_title' ? 3 : 2) && String(body[key]).length <= 180) && typeof body.lead_is_current_user === 'boolean' && typeof body.authority_reference === 'string' && body.authority_reference.length <= 240;
    case 'regulatoryProfile': return intent.resource === schoolId && intent.method === 'PATCH' && setupRevision(body.expected_revision, 1) && regulatoryBodyValid(body);
    case 'customPolicy': return intent.method === 'POST' && setupUuid(intent.resource) && body.family_id === intent.resource && typeof body.title === 'string' && body.title.trim().length >= 3 && body.title.length <= 180 && ['standard', 'high'].includes(String(body.risk_level));
    case 'policyDraft': return /^[a-z][a-z0-9_]{2,63}$/.test(intent.resource) && intent.method === 'POST' && setupUuid(intent.proof?.familyId) && (!intent.proof?.versionId || setupUuid(intent.proof.versionId) && setupRevision(body.expected_revision, 1)) && typeof body.title === 'string' && body.title.trim().length >= 3 && body.title.length <= 180 && typeof body.summary === 'string' && body.summary.length <= 600 && typeof body.body_markdown === 'string' && body.body_markdown.length <= 50000 && typeof body.source_note === 'string' && body.source_note.length <= 1000 && typeof body.requires_acknowledgement === 'boolean' && (body.effective_on === null || setupDay(body.effective_on)) && (body.review_due_on === null || setupDay(body.review_due_on)) && (!body.effective_on || !body.review_due_on || String(body.review_due_on) >= String(body.effective_on)) && Array.isArray(body.audience_roles) && body.audience_roles.length > 0 && body.audience_roles.every(role => ['admin', 'staff', 'guardian', 'student', 'member'].includes(String(role)));
    case 'policySubmit': case 'policyReview': return setupUuid(intent.resource) && intent.method === 'POST' && setupRevision(body.expected_revision, 1) && (intent.operation === 'policySubmit' || ['publish', 'reject'].includes(String(body.decision)) && typeof body.note === 'string' && body.note.trim().length >= 5 && typeof body.override_reason === 'string');
    case 'promotion': return intent.resource === schoolId && intent.method === 'POST' && body.confirm === true &&
      (body.review_fingerprint === undefined || setupPromotionFingerprint(body.review_fingerprint) && setupRevision(intent.proof?.previewCount)) &&
      setupUuid(body.source_term_id) && setupUuid(body.target_term_id) && body.source_term_id !== body.target_term_id && Array.isArray(body.mappings) && body.mappings.length > 0 && body.mappings.every(row => { const mapping = object(row); return !!mapping && setupUuid(mapping.from_class_id) && setupUuid(mapping.to_class_id) && mapping.from_class_id !== mapping.to_class_id; });
    case 'workflow': return intent.resource === schoolId && intent.method === 'POST' && setupRevision(body.expected_revision) && workflowRulesValid({ ...body, revision: body.expected_revision });
    case 'academicProgramme': return setupUuid(intent.resource) && intent.method === 'PUT' &&
      setupRevision(body.expected_revision) && setupUuid(body.request_id) && academicProgrammeFieldsValid(body);
    case 'campusTermWindow': return intent.resource.split(':').length === 2 && intent.resource.split(':').every(setupUuid) &&
      intent.method === 'PUT' && setupRevision(body.expected_revision) && setupRevision(body.expected_term_revision, 1) &&
      setupUuid(body.request_id) && (body.override === null || campusTermDatesValid(body.override));
    case 'campusDailyDeadline': return setupUuid(intent.resource) && intent.method === 'PUT' &&
      setupRevision(body.expected_revision) && setupRevision(body.expected_institution_revision) && setupUuid(body.request_id) &&
      [body.expected_campus_time_zone, body.expected_institution_time_zone].every(value => typeof value === 'string' && value.length > 0 && value.length <= 80) &&
      (body.override === null || campusDailyDeadlineValid(body.override));
    case 'campusObservationWindow': return setupUuid(intent.resource) && intent.method === 'PUT' &&
      setupRevision(body.expected_revision) && setupRevision(body.expected_institution_revision) &&
      setupUuid(body.request_id) && (body.override === null || campusObservationWindowValid(body.override));
    case 'campusEventWindow': case 'campusQrRule': return setupUuid(intent.resource) && intent.method === 'PUT' &&
      setupRevision(body.expected_revision) && setupRevision(body.expected_institution_revision) &&
      setupUuid(body.request_id) && (body.override === null || (intent.operation === 'campusQrRule' ? campusQrWindowValid(body.override) : campusEventWindowValid(body.override)));
    case 'category': return ['events', 'departure', 'messages'].includes(intent.resource) && intent.method === 'POST' && setupRevision(body.expected_workflow_revision) && setupRevision(body.expected_domain_revision) && (intent.resource === 'events' ? [['event_entry_hours_before', 168], ['event_staff_hours_after', 720], ['observation_hours_before', 168], ['observation_hours_after', 168]].every(([key, max]) => boundedInteger(body[String(key)], 0, Number(max))) : categoryRuleBodyValid(intent.resource as 'departure' | 'messages', body));
    case 'examPolicy': return intent.resource === schoolId && intent.method === 'POST' && setupRevision(body.expected_revision) && boundedInteger(body.readiness_minutes_before, 0, 10080) && boundedInteger(body.attendance_close_after_minutes, 0, 10080) && boundedInteger(body.minimum_invigilators, 1, 20) && typeof body.require_all_candidate_attendance === 'boolean' && ['manual', 'automatic'].includes(String(body.post_completion_marking_mode));
    case 'coverOfferPolicy': return intent.resource === schoolId && intent.method === 'POST' && setupUuid(intent.proof?.actorUserId) && setupRevision(intent.proof?.openOfferCount) && coverOfferPolicyBodyValid(body);
    case 'invigilationPolicy': return intent.resource === schoolId && intent.method === 'POST' && setupRevision(body.expected_revision) && setupUuid(body.idempotency_key) && typeof body.enabled === 'boolean' && Array.isArray(body.recipient_person_ids) && body.recipient_person_ids.every(setupUuid) && new Set(body.recipient_person_ids).size === body.recipient_person_ids.length && (body.enabled === false || body.recipient_person_ids.length > 0) && boundedInteger(body.response_due_minutes, 1, 10080) && boundedInteger(body.expires_after_minutes, Number(body.response_due_minutes), 43200) && typeof body.approval_note === 'string' && body.approval_note.trim().length >= 5 && body.approval_note.length <= 1000;
    case 'organization': return intent.resource === schoolId && intent.method === 'PUT' && setupRevision(body.expected_revision) && setupUuid(body.request_id) && Array.isArray(body.nodes) && body.nodes.length <= 250 && body.nodes.every(value => { const node = object(value); return !!node && setupUuid(node.id) && (node.parent_id === null || setupUuid(node.parent_id)) && ['leadership', 'department', 'team', 'position'].includes(String(node.kind)) && typeof node.name === 'string' && node.name.trim().length > 0 && node.name.length <= 120 && typeof node.description === 'string' && node.description.length <= 1000 && ['violet', 'blue', 'teal', 'rose', 'slate'].includes(String(node.tone)) && (node.head_staff_id === null || setupUuid(node.head_staff_id)) && Array.isArray(node.member_ids) && node.member_ids.length <= 500 && node.member_ids.every(setupUuid) && new Set(node.member_ids).size === node.member_ids.length; }) && organizationGraphValid(body.nodes);
    default: return false;
  }
}
export function setupReceiptMatches(intent: SetupIntent, value: unknown) { try { return receiptMatches(intent, value); } catch { return false; } }
function receiptMatches(intent: SetupIntent, value: unknown) { const result = object(value); if (!result) return false; const body = intent.body;
  if (intent.operation === 'assessmentDraftDetails') {
    const details = object(body.draft_details);
    return !!details && result.school_id === intent.schoolId && result.id === intent.resource && result.status === 'draft' &&
      result.revision === Number(body.expected_revision)+1 && result.title === details.title &&
      Number(result.maximum_marks) === details.maximum_marks && result.grading_policy_id === details.grading_policy_id && result.instructions === details.instructions;
  }
  if (intent.operation === 'facilitiesMaintenance') return result.school_id===intent.schoolId&&result.id===body.id&&result.command_id===body.command_id&&result.revision===Number(body.expected_revision)+1&&result.action===body.action&&(body.action==='generate'?result.repair_id===body.repair_id:body.action==='cost'?result.repair_id===intent.resource:true);
  if (intent.operation === 'diningParticipation') return result.school_id===intent.schoolId&&result.source_id===intent.resource.split('/')[1]&&result.id===body.id&&result.command_id===body.command_id&&result.revision===Number(body.expected_revision)+1&&result.action===body.action;
  if (intent.operation === 'resourceItemPlan') return result.school_id===intent.schoolId&&result.holding_id===intent.resource&&result.id===body.id&&result.command_id===body.command_id&&result.revision===Number(body.expected_revision)+1&&result.action===body.action;
  if (intent.operation === 'accommodationRoomBlock') return result.school_id===intent.schoolId&&result.room_id===intent.resource&&result.id===body.block_id&&result.command_id===body.command_id&&result.revision===Number(body.expected_revision)+1&&result.active===(body.action==='block');
  if (intent.operation === 'accommodationTransfer') return result.school_id===intent.schoolId&&result.previous_stay_id===intent.resource&&result.id===body.new_stay_id&&result.move_in_command_id===body.move_in_command_id&&result.revision===2;
  if (intent.operation === 'transportRoute') return result.school_id===intent.schoolId&&result.id===intent.resource&&result.command_id===body.command_id&&result.revision===Number(body.expected_revision)+1&&(body.action==='retire'?result.status==='inactive':body.action==='restore'?result.status==='active':['name','code','service_kind','vehicle_label','provider_name'].every(key=>result[key]===body[key])&&(!Array.isArray(body.append_stops)||Array.isArray(result.added_stop_ids)&&result.added_stop_ids.length===body.append_stops.length&&result.added_stop_ids.every(setupUuid)&&new Set(result.added_stop_ids).size===result.added_stop_ids.length));
  if (intent.operation === 'feeCounterPayment') return result.school_id===intent.schoolId&&result.invoice_id===intent.resource&&result.id===body.payment_id&&result.command_id===body.command_id&&result.revision===1&&['amount_paise','method','reference'].every(key=>result[key]===body[key]);
  if (intent.operation === 'feeRefund') return result.school_id===intent.schoolId&&result.invoice_id===intent.resource&&result.id===body.refund_id&&result.command_id===body.command_id&&result.revision===1&&['amount_paise','method','reference'].every(key=>result[key]===body[key]);
  if (intent.operation === 'feeSeries') return result.school_id===intent.schoolId&&result.id===intent.resource&&result.command_id===body.command_id&&
    result.revision===Number(body.expected_revision)+1&&(body.action==='pause'?result.status==='paused':body.action==='resume'?result.status==='active':
      ['name','reference_prefix','description','amount_paise','cadence','next_due_on','ends_on'].every(key=>result[key]===body[key])&&
      JSON.stringify(object(result.selection)?.person_ids)===JSON.stringify(object(body.selection)?.person_ids)&&
      JSON.stringify((object(result.selection)?.groups as Array<Record<string,unknown>>|undefined)?.map(group=>[group.kind,group.id]))===JSON.stringify((object(body.selection)?.groups as Array<Record<string,unknown>>|undefined)?.map(group=>[group.kind,group.id])));
  if (intent.operation === 'assessmentCycle') return result.school_id === intent.schoolId && result.id === intent.resource &&
    result.command_id === body.command_id && result.revision === Number(body.expected_revision) + 1 &&
    (body.action === 'archive' ? result.status === 'archived' : ['name', 'code', 'starts_on', 'ends_on', 'result_label'].every(key => result[key] === body[key]));
  if (intent.operation === 'authorityDraft') { const sources = result.sources as Array<Record<string, unknown>>, offices = result.offices as Array<Record<string, unknown>>; return Array.isArray(sources) && sources.some(source => setupUuid(source.id) && source.code === 'institution_foundation' && source.title === body.authority_basis_title && source.issuer === body.legal_operator_name && source.reference === body.authority_reference && ['recorded', 'self_attested'].includes(String(source.verification_state))) && Array.isArray(offices) && offices.some(office => setupUuid(office.appointment_id) && `${office.first_name ?? ''} ${office.last_name ?? ''}`.trim() === String(body.lead_officeholder_name).split(/\s+/).filter(Boolean).join(' ') && (body.lead_is_current_user ? office.linked_user_id === intent.proof?.actorUserId : office.linked_user_id === null)) && Array.isArray(result.rules); }
  if (intent.operation === 'regulatoryProfile') {
    const kind = body.institution_kind === 'hybrid' ? 'school' : body.institution_kind;
    const regionalPack = body.country_code === 'IN' && kind !== 'coaching' ? `india_${kind}_core` : `${kind}_core`;
    return result.school_id === intent.schoolId && result.revision === Number(body.expected_revision) + 1 &&
      Object.entries(body).every(([key, expected]) => key === 'expected_revision' ||
        (Array.isArray(expected) ? arraySame(result[key], key === 'capability_packs' && !expected.length ? [regionalPack] : expected) : result[key] === expected));
  }
  if (intent.operation === 'customPolicy') return result.school_id === intent.schoolId && result.family_id === intent.resource && result.code === `custom_${intent.resource.replaceAll('-', '')}` && result.title === body.title && result.risk_level === body.risk_level;
  if (intent.operation === 'policyDraft') return result.school_id === intent.schoolId && result.family_id === intent.proof?.familyId && setupUuid(result.id) && (!intent.proof?.versionId || result.id === intent.proof.versionId) && result.status === 'draft' && result.revision === Number(body.expected_revision ?? 0) + 1 && Object.entries(body).every(([key, expected]) => key === 'expected_revision' || (Array.isArray(expected) ? arraySame(result[key], expected) : result[key] === expected));
  if (intent.operation === 'policySubmit' || intent.operation === 'policyReview') return result.school_id === intent.schoolId && result.id === intent.resource && result.revision === Number(body.expected_revision) + 1 && result.status === (intent.operation === 'policySubmit' ? 'in_review' : body.decision === 'publish' ? 'published' : 'draft') && (intent.operation === 'policySubmit' || result.review_note === body.note);
  if (intent.operation === 'promotion') return result.confirmed === true && setupRevision(result.count) &&
    (intent.body.review_fingerprint === undefined || result.review_fingerprint === intent.body.review_fingerprint && result.count === intent.proof?.previewCount);
  if (intent.operation === 'academicProgramme') return result.school_id === intent.schoolId && result.id === intent.resource &&
    result.request_id === body.request_id && result.revision === Number(body.expected_revision) + 1 &&
    ['code', 'name', 'award', 'department_id'].every(key => result[key] === body[key]) &&
    (body.terminology === undefined || same(result.terminology, body.terminology)) &&
    (body.format_locale === undefined || result.format_locale === body.format_locale) &&
    (body.default_calendar_id === undefined || result.default_calendar_id === body.default_calendar_id) &&
    (body.calendar_default_change === undefined || sameCalendarDefaultChange(result.calendar_default_change, body.calendar_default_change));
  if (intent.operation === 'campusTermWindow') {
    const [term, campus] = intent.resource.split(':');
    return result.school_id === intent.schoolId && result.term_id === term && result.campus_id === campus &&
      result.request_id === body.request_id && result.revision === Number(body.expected_revision) + 1 &&
      result.term_revision === body.expected_term_revision && same(result.override, body.override);
  }
  if (intent.operation === 'campusDailyDeadline' && (result.campus_time_zone !== body.expected_campus_time_zone || result.institution_time_zone !== body.expected_institution_time_zone)) return false;
  if (intent.operation === 'campusQrRule' || intent.operation === 'campusEventWindow' || intent.operation === 'campusObservationWindow' || intent.operation === 'campusDailyDeadline') return result.school_id === intent.schoolId && result.campus_id === intent.resource &&
    result.request_id === body.request_id && result.revision === Number(body.expected_revision) + 1 &&
    result.institution_revision === body.expected_institution_revision && same(result.override, body.override);
  if (intent.operation === 'organization') return result.revision === Number(body.expected_revision) + 1 && typeof result.replayed === 'boolean' && same(result.nodes, body.nodes);
  if (intent.operation === 'coverOfferPolicy') {
    const policy = object(result.policy), recipientKey = (value: unknown) => Array.isArray(value) ? value.map(item => `${object(item)?.person_id}:${object(item)?.user_id}`).sort() : [];
    return result.school_id === intent.schoolId && result.idempotency_key === body.idempotency_key && !!policy && policy.revision === Number(body.expected_revision) + 1 &&
      policy.approved_by_user_id === intent.proof?.actorUserId && typeof policy.approved_at === 'string' && Number.isFinite(Date.parse(policy.approved_at)) &&
      result.reopened_count === intent.proof?.openOfferCount && result.reviewed_open_offer_token === body.expected_open_offer_token &&
      Array.isArray(policy.recipients) && same(recipientKey(policy.recipients), recipientKey(body.recipients)) &&
      ['enabled', 'candidate_strategy', 'staff_kind', 'department_scope', 'response_due_minutes', 'expires_after_minutes', 'approval_note'].every(key => policy[key] === body[key]);
  }
  if (intent.operation === 'invigilationPolicy') { const policy = object(result.policy); return result.school_id === intent.schoolId && !!policy && policy.revision === Number(body.expected_revision) + 1 && policy.enabled === body.enabled && arraySame(policy.recipient_person_ids, body.recipient_person_ids) && policy.response_due_minutes === body.response_due_minutes && policy.expires_after_minutes === body.expires_after_minutes && policy.approval_note === body.approval_note; }
  if (intent.operation === 'category') { const workflow = object(result.workflow), domain = object(result.domain); return result.category === intent.resource && workflow?.revision === Number(body.expected_workflow_revision) + 1 && domain?.revision === Number(body.expected_domain_revision) + 1 && Object.entries(body).every(([key, expected]) => key.startsWith('expected_') || same(workflow[key] ?? domain[key], expected)); }
  return result.revision === Number(body.expected_revision) + 1 && Object.entries(body).every(([key, expected]) => key === 'expected_revision' || same(result[key], expected));
}

export function coverOfferPolicyBodyValid(body: Record<string, unknown>) {
  if (!setupRevision(body.expected_revision) || !setupUuid(body.idempotency_key) || !setupPromotionFingerprint(body.expected_open_offer_token) || typeof body.enabled !== 'boolean' ||
    !Array.isArray(body.recipients) || body.recipients.length > 2000 || body.enabled !== (body.recipients.length > 0) ||
    !['least_recently_accepted', 'staff_code_ascending'].includes(String(body.candidate_strategy)) || !['teaching', 'any'].includes(String(body.staff_kind)) ||
    !['same_as_absent', 'institution'].includes(String(body.department_scope)) || !boundedInteger(body.response_due_minutes, 1, 10080) ||
    !boundedInteger(body.expires_after_minutes, Number(body.response_due_minutes), 43200) || typeof body.approval_note !== 'string' || body.approval_note.trim() !== body.approval_note || body.approval_note.length < 5 || body.approval_note.length > 1000) return false;
  const recipients = body.recipients.map(object);
  return recipients.every(item => item && Object.keys(item).length === 2 && setupUuid(item.person_id) && setupUuid(item.user_id)) &&
    new Set(recipients.map(item => item?.person_id)).size === recipients.length && new Set(recipients.map(item => item?.user_id)).size === recipients.length;
}

const [, , openMin, openMax] = workflowNumbers[0];
const [, , closeMin, closeMax] = workflowNumbers[1];

export function campusQrWindowValid(value: unknown) {
  const window = object(value);
  return !!window && Object.keys(window).length === 2 &&
    boundedInteger(window.opens_before_minutes, openMin, openMax) && boundedInteger(window.closes_after_minutes, closeMin, closeMax);
}

export function campusTermDatesValid(value: unknown) {
  const dates = object(value);
  return !!dates && Object.keys(dates).length === 2 && setupDay(dates.starts_on) && setupDay(dates.ends_on) && dates.starts_on <= dates.ends_on;
}

function canonicalProgrammeLocale(value: unknown) {
  if (typeof value !== 'string' || value.length > 80) return false;
  try { return new Intl.Locale(value).toString() === value; }
  catch { return false; }
}

export function academicProgrammeFieldsValid(body: Record<string, unknown>) {
  return typeof body.code === 'string' && body.code === body.code.trim().toUpperCase() && body.code.length >= 2 && body.code.length <= 80 &&
    typeof body.name === 'string' && body.name === body.name.trim() && body.name.length >= 2 && body.name.length <= 120 &&
    typeof body.award === 'string' && body.award === body.award.trim() && body.award.length <= 100 &&
    (body.department_id === null || setupUuid(body.department_id)) &&
    (body.terminology === undefined || validTerminologyOverrides(body.terminology)) &&
    (body.format_locale === undefined || body.format_locale === null || canonicalProgrammeLocale(body.format_locale)) &&
    (body.default_calendar_id === undefined || body.default_calendar_id === null || setupUuid(body.default_calendar_id)) &&
    (body.calendar_default_change === undefined || validCalendarDefaultChange(body.calendar_default_change));
}

export function campusEventWindowValid(value: unknown) {
  const window = object(value);
  return !!window && Object.keys(window).length === 2 &&
    boundedInteger(window.event_entry_hours_before, 0, 168) && boundedInteger(window.event_staff_hours_after, 0, 720);
}

export function campusDailyDeadlineValid(value: unknown) {
  const deadline = object(value);
  return !!deadline && Object.keys(deadline).length === 1 && clockTime(deadline.cutoff);
}

export function campusObservationWindowValid(value: unknown) {
  const window = object(value);
  return !!window && Object.keys(window).length === 2 &&
    boundedInteger(window.observation_hours_before, 0, 168) && boundedInteger(window.observation_hours_after, 0, 168);
}
