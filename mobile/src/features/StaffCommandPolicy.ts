export type StaffOperation = 'submit' | 'withdraw' | 'cover' | 'assignment' | 'decision' | 'reroute' | 'policy' | 'balance' | 'onboarding' | 'coverageOffer' | 'coveragePolicy' | 'role' | 'assignRole' | 'activateRole' | 'changeRole' | 'endClass' | 'revokeAssignment' | 'routing' | 'authorityDraft' | 'authorityConfirm';
export interface StaffPendingCommand { path: string; method?: 'POST' | 'PATCH'; body: Record<string, unknown>; label: string; operation: StaffOperation; accepted?: Record<string, unknown> }
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const revision = (value: unknown, min = 1): value is number => Number.isSafeInteger(value) && Number(value) >= min;
export function staffCommandReplayable(command: Pick<StaffPendingCommand, 'operation'>) { return ['submit', 'withdraw', 'cover', 'decision', 'reroute', 'routing', 'activateRole', 'authorityDraft', 'authorityConfirm'].includes(command.operation); }
export function staffCommandValid(command: StaffPendingCommand, base: string): boolean {
  if (!command || !command.path?.startsWith(`${base}/`) || !command.body || !command.label || !['POST', 'PATCH'].includes(command.method ?? 'POST')) return false;
  const relative = command.path.slice(base.length), body = command.body;
  const patterns: Record<StaffOperation, RegExp> = { routing: /^\/leave-review-routing\/$/, authorityDraft: /^\/leave-authority\/draft\/$/, authorityConfirm: /^\/leave-authority\/confirm\/$/, submit: /^\/leave-requests\/$/, withdraw: /^\/leave-requests\/[0-9a-f-]{36}\/withdraw\/$/i, cover: /^\/coverage-tasks\/[0-9a-f-]{36}\/response\/$/i, assignment: /^\/responsibilities\/[0-9a-f-]{36}\/response\/$/i, decision: /^\/leave-requests\/[0-9a-f-]{36}\/decision\/$/i, reroute: /^\/leave-requests\/[0-9a-f-]{36}\/reroute\/$/i, policy: /^\/leave-policies\/(?:[0-9a-f-]{36}\/)?$/i, balance: /^\/balance-adjustments\/$/, onboarding: /^\/profiles\/[0-9a-f-]{36}\/onboarding\/$/i, coverageOffer: /^\/coverage-tasks\/[0-9a-f-]{36}\/assign\/$/i, coveragePolicy: /^\/coverage-policy\/$/, role: /^\/access-roles\/(?:[0-9a-f-]{36}\/)?$/i, assignRole: /^\/role-assignments\/$/, activateRole: /^\/profiles\/[0-9a-f-]{36}\/activation-role\/$/i, changeRole: /^\/role-assignments\/change-role\/$/, endClass: /^\/role-assignments\/end-class\/$/, revokeAssignment: /^\/responsibilities\/[0-9a-f-]{36}\/revoke\/$/i };
  if (!patterns[command.operation]?.test(relative)) return false;
  const patch = ['onboarding', 'coveragePolicy'].includes(command.operation) || ['policy', 'role'].includes(command.operation) && relative.split('/').filter(Boolean).length === 2;
  if ((command.method ?? 'POST') !== (patch ? 'PATCH' : 'POST')) return false;
  if (command.operation === 'routing') { const expected = body.expected as { rule?: { id: string; revision: number }; office?: { id: string; revision: number }; appointment?: { id: string; revision: number }; person?: { id: string; revision: number }; sources?: Array<{ id: string; revision: number }> }; return uuid(body.command_id) && body.confirmed === true && !!expected && [expected.rule, expected.office, expected.appointment, expected.person].every(item => item && uuid(item.id) && revision(item.revision)) && Array.isArray(expected.sources) && expected.sources.every(item => uuid(item.id) && revision(item.revision)); }
  if (command.operation === 'authorityDraft' || command.operation === 'authorityConfirm') {
    const expected = body.expected as Record<string, { id: string; revision: number }> | null;
    const validBasis = !!expected && ['rule', 'source', 'office', 'appointment', 'person', 'staff_profile'].every(key => expected[key] && uuid(expected[key].id) && revision(expected[key].revision));
    if (!uuid(body.command_id) || body.confirmed !== true) return false;
    if (command.operation === 'authorityConfirm') return validBasis && typeof body.review_note === 'string' && body.review_note.trim().length >= 8;
    const document = body.document as Record<string, unknown> | undefined;
    return (expected === null || validBasis) && uuid(body.staff_profile_id) && !!document &&
      ['issuer', 'title', 'reference', 'provision'].every(key => typeof document[key] === 'string' && String(document[key]).trim().length >= (key === 'provision' ? 8 : 3)) &&
      typeof document.effective_from === 'string' && (document.effective_until === null || typeof document.effective_until === 'string');
  }
  if (command.operation === 'activateRole') {
    const profileId = relative.split('/')[2];
    const ids = body.completed_check_ids;
    const assignment = body.assignment as Record<string, unknown> | undefined;
    return uuid(profileId) && uuid(body.command_id) && revision(body.expected_revision) &&
      Array.isArray(ids) && ids.length > 0 && ids.length <= 5 && ids.every(uuid) && new Set(ids).size === ids.length &&
      !!assignment && revision(assignment.expected_role_revision) && staffCommandValid({
        operation: 'assignRole', label: command.label, path: `${base}/role-assignments/`,
        body: { ...assignment, staff_profile_id: profileId },
      }, base);
  }
  if (staffCommandReplayable(command)) return uuid(body.command_id) && (command.operation === 'submit' || revision(body.expected_revision));
  if (command.operation === 'balance') return uuid(body.staff_profile_id) && uuid(body.policy_id) && typeof body.days === 'number' && Number.isFinite(body.days) && body.days !== 0 && Math.abs(body.days) <= 366 && typeof body.reason === 'string' && body.reason.trim().length >= 8;
  if (command.operation === 'assignRole') return uuid(body.role_id) && uuid(body.staff_profile_id) && typeof body.starts_on === 'string'
    && (body.expected_role_revision === undefined || revision(body.expected_role_revision))
    && (body.scope_kind === undefined || ['campus', 'building', 'department'].includes(String(body.scope_kind))
      && uuid(body.scope_id) && body.subject_id === null)
    && (body.scope_kind === 'department'
      ? typeof body.department_staff_fingerprint === 'string' && /^[a-f0-9]{64}$/.test(body.department_staff_fingerprint)
      : body.department_staff_fingerprint === undefined);
  if (command.operation === 'policy' || command.operation === 'role') return (!patch || revision(body.expected_revision)) && typeof body.name === 'string' && body.name.trim().length >= 2;
  return revision(body.expected_revision, command.operation === 'coveragePolicy' ? 0 : 1) && (command.operation !== 'onboarding' || (Array.isArray(body.items)
    ? !('item_id' in body) && body.items.length > 0 && body.items.length <= 5
      && new Set(body.items.map(item => item?.item_id)).size === body.items.length
      && body.items.every(item => item && uuid(item.item_id) && typeof item.completed === 'boolean' && typeof item.note === 'string' && item.note.length <= 500)
    : uuid(body.item_id))) && (command.operation !== 'coverageOffer' || uuid(body.replacement_staff_profile_id));
}
export function staffReceiptMatches(command: StaffPendingCommand, value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const result = value as Record<string, unknown>, body = command.body, parts = command.path.split('/').filter(Boolean), kind = command.operation, target = parts.at(-2);
  if (kind === 'routing') return result.confirmed === true && typeof result.replayed === 'boolean';
  if (kind === 'authorityDraft' || kind === 'authorityConfirm') {
    const expected = body.expected as { rule: { id: string; revision: number } } | null;
    return uuid(result.rule_id) && (!expected || result.rule_id === expected.rule.id) &&
      result.revision === (expected?.rule.revision ?? 0) + 1 &&
      result.state === (kind === 'authorityDraft' ? 'draft' : 'confirmed') && typeof result.replayed === 'boolean';
  }
  if (kind === 'changeRole') return result.updated === true;
  if (kind === 'endClass') return result.ended === true;
  if (kind === 'balance') return uuid(result.id) && result.staff_profile_id === body.staff_profile_id && result.policy_id === body.policy_id && Number(result.days) === body.days && result.reason === body.reason;
  if (kind === 'coveragePolicy') return result.school_id === parts[3] && result.revision === Number(body.expected_revision) + 1 && ['enabled', 'deadline_minutes_before', 'fallback_kind', 'fallback_label', 'supervisor_staff_profile_id'].every(key => result[key] === body[key]);
  if (kind === 'role') return uuid(result.id) && ((command.method ?? 'POST') !== 'PATCH' || result.id === parts.at(-1)) && revision(result.revision) && result.revision === Number(body.expected_revision ?? 0) + 1 && result.name === body.name && result.context_kind === body.context_kind && Array.isArray(result.permissions) && Array.isArray(body.permissions) && [...result.permissions].sort().join('|') === [...body.permissions].sort().join('|');
  if (kind === 'activateRole') {
    const checks = body.completed_check_ids, confirmed = result.completed_check_ids, namespace = result.namespace_id;
    const sorted = Array.isArray(checks) ? [...checks].sort() : [];
    return result.command_id === body.command_id && result.staff_profile_id === target && result.school_id === parts[3] &&
      (namespace === `live:${parts[3]}` || typeof namespace === 'string' && /^scenario:[0-9a-f-]{36}:run:[0-9a-f-]{36}$/i.test(namespace)) &&
      result.status === 'active' && result.profile_revision === Number(body.expected_revision) + 1 &&
      Array.isArray(checks) && Array.isArray(confirmed) && confirmed.length === checks.length &&
      [...confirmed].sort().every((id, index) => id === sorted[index]) &&
      staffReceiptMatches({ ...command, operation: 'assignRole',
        body: { ...body.assignment as Record<string, unknown>, staff_profile_id: target } }, result.assignment);
  }
  if (kind === 'assignRole') {
    const scopeMatches = body.scope_kind === 'campus' ? result.campus_id === body.scope_id && result.building_id === null && result.class_section_id === null && !result.department_id
      : body.scope_kind === 'building' ? result.building_id === body.scope_id && result.campus_id === null && result.class_section_id === null && !result.department_id
        : body.scope_kind === 'department' ? result.department_id === body.scope_id && !result.campus_id && !result.building_id &&
          result.class_section_id === null && result.department_staff_fingerprint === body.department_staff_fingerprint
          : result.class_section_id === body.scope_id && !result.campus_id && !result.building_id && !result.department_id;
    return uuid(result.id) && result.staff_profile_id === body.staff_profile_id && result.responsibility_type_id === body.role_id && scopeMatches
      && (body.expected_role_revision === undefined || result.role_revision === body.expected_role_revision)
      && result.subject_id === body.subject_id && result.starts_on === body.starts_on && result.ends_on === body.ends_on && result.status === 'active' && result.revision === 1;
  }
  if (kind === 'policy') return uuid(result.id) && ((command.method ?? 'POST') !== 'PATCH' || result.id === parts.at(-1)) && result.revision === Number(body.expected_revision ?? 0) + 1 && result.name === body.name && Number(result.annual_allowance) === body.annual_allowance && Number(result.carry_forward_limit) === body.carry_forward_limit && (result.requires_document_after_days === null ? body.requires_document_after_days === null : Number(result.requires_document_after_days) === body.requires_document_after_days) && ['is_paid', 'is_statutory', 'is_active'].every(key => result[key] === body[key]);
  if (kind === 'onboarding') return result.id === parts.at(-2) && result.revision === Number(body.expected_revision) + 1 && ['active', 'onboarding', 'inactive'].includes(String(result.status));
  if (kind === 'coverageOffer') return result.id === target && result.revision === Number(body.expected_revision) + 1 && result.status === 'offered' && result.replacement_staff_profile_id === body.replacement_staff_profile_id;
  if (kind === 'revokeAssignment') return result.id === target && result.revision === Number(body.expected_revision) + 1 && result.status === 'revoked';
  const expectedStatus = kind === 'submit' || kind === 'reroute' ? 'submitted' : kind === 'withdraw' ? 'withdrawn' : kind === 'assignment' && body.decision === 'accepted' ? 'active' : body.decision;
  return uuid(result.id) && (kind === 'submit' || result.id === target) && result.status === expectedStatus && revision(result.revision) && result.revision > Number(body.expected_revision ?? 0);
}

export function staffRoleReviewObsolete(command: StaffPendingCommand, status: number, response: unknown) {
  if (status !== 409 || command.operation !== 'assignRole' || !revision(command.body.expected_role_revision)) return false;
  const error = (response as { error?: { code?: string; fields?: Record<string, unknown> } } | null)?.error;
  return error?.code === 'staff.role_assignment_review_stale'
    && error.fields?.role_id === command.body.role_id
    && error.fields?.expected_role_revision === command.body.expected_role_revision;
}


export function staffActivationRolledBack(command: StaffPendingCommand, status: number, response: unknown) {
  if (status !== 422 || command.operation !== 'activateRole') return false;
  const error = (response as { error?: { code?: string; fields?: Record<string, unknown> } } | null)?.error;
  return error?.code === 'staff.activation_role_rolled_back' &&
    error.fields?.command_id === command.body.command_id && error.fields?.staff_profile_id === command.path.split('/').filter(Boolean).at(-2);
}
