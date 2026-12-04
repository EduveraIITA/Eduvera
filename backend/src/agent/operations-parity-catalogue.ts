import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { diningHref, diningMode } from '../dining/dining.contracts.js';
import { facilitiesAction, facilitiesHref, facilitiesList } from '../facilities/facilities.contracts.js';
import { accommodationRoom } from '../facilities/accommodation/accommodation.contracts.js';
import { resourceLoanDue, resourceLoanList } from '../resource-loans/resource-loans.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';
import { stableHash } from './stable-hash.js';

const all: Portal[] = ['principal', 'teacher', 'parent', 'student'];
const operators: Portal[] = ['principal', 'teacher'];
const uuid = z.uuid();
const revision = z.number().int().positive();
const count = z.number().int().nonnegative();
const page = z.number().int().min(1).max(100_000);
const timestamp = z.iso.datetime({ offset: true });
const recordIdentity = z.object({ id: uuid });
const target = recordIdentity.strict();
const display = (max: number) => z.string().transform(value => value.replace(/[\p{Cc}]/gu, ' ').trim().slice(0, max));
const label = z.object({ label: display(180) });
const ref = label.extend({ id: uuid });
const pagination = z.object({ page, page_size: z.literal(10), total: count });
const paging = z.object({ page, page_size: z.literal(10), has_more: z.boolean() });
const schoolPath = (scope: AgentScope, path: string) => `/schools/${scope.schoolId}/${path}`;

function href(area: string, values: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') query.set(key, String(value));
  return `/areas/${area}${query.size ? `?${query.toString()}` : ''}`;
}

function assertExact(actual: string, expected: unknown) {
  if (actual !== expected) throw new ConflictException('The owning workspace returned a different record.');
}

function assertPage(actual: number, expected: unknown) {
  if (actual !== (expected ?? 1)) throw new ConflictException('The owning workspace returned a different page.');
}

const sourceFlags = z.object({
  recovery_only: z.boolean().optional(), external_view: z.boolean().optional(), access_transferred: z.boolean().optional(),
});

function assertOrdinaryRead(raw: unknown) {
  const { recovery_only, external_view, access_transferred } = sourceFlags.parse(raw);
  if (recovery_only || external_view || access_transferred) throw new ForbiddenException('This source is unavailable for Assistant detail.');
}

function rowsStillVisible(field: string, saved: unknown, current: unknown) {
  const previous = z.object({ [field]: z.array(recordIdentity) }).safeParse(saved);
  const latest = z.object({ [field]: z.array(recordIdentity) }).safeParse(current);
  if (!previous.success || !latest.success) return false;
  const ids = new Set(latest.data[field]?.map(row => row.id));
  return previous.data[field]?.every(row => ids.has(row.id)) === true;
}

function withReadPolicy<T extends Omit<Capability, 'kind' | 'contract' | 'observationSafety'>>(definition: T): Capability {
  return { ...definition, kind: 'read', observationSafety: 'verified_read', contract: observed(definition.title) };
}

const repairQueueInput = z.strictObject({
  view: facilitiesList.shape.view.optional(), state: facilitiesList.shape.state.optional(),
  search: facilitiesList.shape.search.optional(), page: page.optional(),
});
const repairItem = recordIdentity.extend({
  title: display(160), state: z.string(), revision, urgent: z.boolean(), place: label.nullable(),
  location_note: display(300), handler: label, expected_finish_at: timestamp.nullable(),
  wait_reason: z.string().nullable(), updated_at: timestamp,
  recovery_only: z.boolean().optional(), external_view: z.boolean().optional(),
});
const repairDetail = repairItem.omit({ recovery_only: true, external_view: true }).extend({
  recovery_only: z.literal(false), external_view: z.literal(false), access_transferred: z.literal(false),
  problem: z.string().max(2000), route_unavailable: z.boolean(),
  latest_progress: z.object({
    note: z.string().max(2000), action: z.string(), state: z.string(), actor_label: display(180), recorded_at: timestamp,
  }).nullable(),
  allowed_actions: z.object({ update: z.boolean() }),
});
const repairUpdateFields = z.strictObject({
  status: z.enum(['in_progress', 'waiting']),
  wait_reason: z.enum(['parts', 'contractor', 'approval', 'access', 'other']).nullable().optional(),
  note: z.string().trim().min(3).max(2000), expected_finish_at: timestamp.nullable().optional(),
}).refine(value => (value.status === 'waiting') === Boolean(value.wait_reason),
  'Provide a waiting reason only when the repair is waiting.');
const repairUpdateTool = repairUpdateFields.safeExtend({ record_id: uuid });
const repairUpdateReview = target.extend({
  basis_id: uuid,
  body: repairUpdateFields.safeExtend({ expected_revision: revision, repair: z.string(), previous_status: z.string() }),
});
const repairAcceptanceSource = 'facilities_repair_acceptance_source';
const repairAcceptanceReceipt = 'facilities_repair_acceptance_receipt';
const repairAcceptanceTool = target.extend({ note: facilitiesAction.shape.note });
const repairAcceptanceState = repairItem.pick({ id: true, revision: true, title: true, place: true, location_note: true, state: true })
  .extend({ handler: ref, route_unavailable: z.boolean(), allowed_actions: z.object({ accept: z.boolean() }) });
const repairAcceptanceReview = target.extend({
  basis_id: uuid,
  handler_id: uuid,
  body: z.strictObject({
    note: facilitiesAction.shape.note, expected_revision: revision, repair: display(160), current_handler: display(180),
    location: display(300), previous_status: z.literal('reported'),
  }),
});
const acceptedRepair = target.extend({ revision, state: z.literal('accepted') });
const repairActionHistory = z.array(z.object({ revision, action: z.string(), state: z.string(), note: z.string() })).max(10);
const repairAcceptanceResponse = acceptedRepair.extend({
  handler: ref,
  history: repairActionHistory,
}).strip();
const repairAcceptanceDetail = repairAcceptanceState.extend({ history: repairActionHistory });
const repairAcceptanceBasis = repairAcceptanceState.extend({
  accepted_revisions: z.array(z.object({ revision, note_hash: z.string().regex(/^[a-f0-9]{64}$/u) })).max(10),
});
const repairAcceptanceReceiptInput = target.extend({ command_id: uuid });
const repairAcceptanceConfirmation = z.discriminatedUnion('state', [
  z.object({ state: z.literal('accepted'), result: target.extend({ revision, action: z.string() }).strip() }),
  z.object({ state: z.enum(['not_found', 'pending', 'not_accepted']) }),
]);

const loanQueueInput = z.strictObject({
  state: resourceLoanList.shape.state.optional(), search: resourceLoanList.shape.search.optional(), page: page.optional(),
});
const loanItem = recordIdentity.extend({
  title: display(300), asset_tag: display(160), borrower: label, custodian: label,
  state: z.enum(['outstanding', 'overdue', 'returned', 'held']), revision,
  issued_at: timestamp, due_at: timestamp, outstanding_count: count,
});
const loanDetail = loanItem.extend({ can_change_due: z.boolean() });
const dueFields = resourceLoanDue.pick({ due_at: true, reason: true });
const changeDueTool = dueFields.extend({ record_id: uuid });
const changeDueReview = target.extend({
  basis_id: uuid,
  body: dueFields.extend({ expected_revision: revision, item: z.string(), asset_tag: z.string(),
    borrower: z.string(), custodian: z.string(), previous_due_at: timestamp }),
});

const roomQueueInput = z.strictObject({ search: z.string().trim().max(120).optional(), page: page.optional() });
const roomSummary = recordIdentity.extend({
  space: label, room_type: label, sleeping_capacity: z.number().int().positive(), revision,
  allocation_mode: accommodationRoom.shape.allocation_mode, active: z.boolean(),
  location_path: z.array(label).max(34),
});
const roomDetail = roomSummary.extend({
  places: z.array(recordIdentity.extend({ label: display(160), active: z.boolean() })).transform(items => ({
    total: items.length, listed: items.slice(0, 25),
  })),
});

const serviceSummary = recordIdentity.extend({
  name: display(100), revision, active: z.boolean(), place: label.nullable(), menu_mode: diningMode,
  operations_mode: diningMode,
});
const sessionSummary = recordIdentity.extend({
  label: display(100), state: z.string(), revision, starts_at: timestamp, ends_at: timestamp, place: label.nullable(),
});
const diningServiceInput = target.extend({ page: page.optional() });
const planListInput = z.strictObject({ service_id: uuid, page: page.optional() });
const planSummary = recordIdentity.extend({
  label: display(100), revision, version_number: revision, service: ref, starts_on: z.iso.date(),
  ends_on: z.iso.date().nullable(), stop_from: z.iso.date().nullable(), published_at: timestamp.nullable(),
  timezone: z.string().max(100), state: z.enum(['draft', 'published', 'stopped']),
  recovery_only: z.literal(false).optional(),
});
const planDetail = planSummary.extend({ days: z.array(z.object({
  weekday: z.number().int().min(1).max(7), menu_text: z.string().max(4000),
  starts_at: z.string().max(32), ends_at: z.string().max(32), end_day_offset: z.union([z.literal(0), z.literal(1)]),
  place: label.nullable(),
})).max(7) });
const issueSummary = recordIdentity.extend({ title: display(160), state: z.string(), revision, handler: label, created_at: timestamp });
const sessionDetailInput = target.extend({ page: page.optional() });
const sessionDetail = sessionSummary.extend({
  service: label, published_at: timestamp.nullable(), menu_text: z.string().max(4000),
  count_total: count.nullable(), issues: z.array(issueSummary).max(10), issues_pagination: paging,
});
const issueDetail = issueSummary.extend({
  session_id: uuid, detail: z.string().max(2000), session: ref, service: label, route_unavailable: z.boolean(),
});

export const operationsParityCapabilities: readonly Capability[] = [
  withReadPolicy({
    name: 'find_facilities_repairs', title: 'Find accessible Facilities repairs', domain: 'facilities', portals: all,
    description: 'Search current Facilities reports by problem or location wording. Returns the authorized repair ID, recorded state, handler and estimate where visible. Excludes restricted recovery and external work.',
    schema: repairQueueInput,
    request(input, scope) {
      return { method: 'GET', path: schoolPath(scope, 'facilities/workspace'), query: repairQueueInput.parse(input) };
    },
    screen: input => href('facilities', repairQueueInput.parse(input)),
    historySourceMatches: (saved, current) => rowsStillVisible('repairs', saved, current),
    sourceProjection(raw, input) {
      const parsed = z.object({
        view: z.enum(['mine', 'all']), repairs: z.array(repairItem).max(10), pagination,
      }).parse(raw);
      assertExact(parsed.view, input.view ?? 'mine');
      assertPage(parsed.pagination.page, input.page);
      const available = parsed.repairs.filter(item => !item.external_view && !item.recovery_only);
      return { view: parsed.view, repairs: available, page: parsed.pagination.page,
        has_more: parsed.pagination.page * parsed.pagination.page_size < parsed.pagination.total };
    },
  }),
  withReadPolicy({
    name: 'facilities_repair_progress', title: 'Read exact repair progress', domain: 'facilities', portals: all, schema: target,
    description: 'Check an authorized repair from the Facilities queue. Read its original report, current state, latest recorded explanation, waiting reason, and expected finish. Only the human verifier establishes whether work was verified.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, `facilities/repairs/${target.parse(input).id}`) }; },
    screen: input => facilitiesHref(target.parse(input).id),
    sourceProjection(raw, input) {
      assertOrdinaryRead(raw);
      const repair = repairDetail.parse(raw);
      assertExact(repair.id, input.id);
      return repair;
    },
  }),
  {
    name: 'update_facilities_repair_progress', title: 'Update the recorded progress of a repair', domain: 'facilities',
    portals: all, kind: 'write', schema: repairUpdateReview, toolSchema: repairUpdateTool,
    description: 'Prepare an exact progress update from the current named repair handler. Use only the progress, waiting reason, note and date the signed-in user supplies. Use the repair ID from an authorized read. This cannot accept, verify, complete, or reopen the repair.',
    contract: reviewed('Records the supplied progress and timing on the named repair after review.', 'Confirm repair progress'),
    parseArguments(value) {
      const { record_id: id, ...body } = repairUpdateTool.parse(value);
      return { id, body };
    },
    recordArguments: input => ({ id: input.id }),
    prepare: {
      read: 'facilities_repair_progress',
      input: (input: { id: string }) => ({ id: input.id }),
      bind(input: { id: string; body: z.infer<typeof repairUpdateFields> }, raw) {
        const repair = repairDetail.parse(raw);
        assertExact(repair.id, input.id);
        if (repair.route_unavailable || !repair.allowed_actions.update) {
          throw new ForbiddenException('Only the current repair handler may record progress on work they have accepted.');
        }
        return { id: repair.id, body: { ...input.body, expected_revision: repair.revision,
          repair: repair.title, previous_status: repair.state } };
      },
    },
    request(input, scope, actionId) {
      const { id, body: { status, wait_reason, note, expected_finish_at, expected_revision } } = repairUpdateReview.parse(input);
      return { method: 'POST', path: schoolPath(scope, `facilities/repairs/${id}/actions`),
        body: facilitiesAction.parse({ status, wait_reason, note, expected_finish_at, expected_revision, action: 'update', command_id: actionId }) };
    },
    screen: input => facilitiesHref(input.id),
  },
  withReadPolicy({
    name: repairAcceptanceSource, title: 'Current named repair acceptance source', domain: 'facilities',
    portals: all, schema: target, discoveryHidden: true,
    description: 'Checks the exact repair, named handler and readiness for accepting responsibility.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, `facilities/repairs/${target.parse(input).id}`) }; },
    screen: input => facilitiesHref(target.parse(input).id),
    sourceProjection(raw, input) {
      assertOrdinaryRead(raw);
      const { history, ...repair } = repairAcceptanceDetail.parse(raw);
      assertExact(repair.id, input.id);
      const accepted_revisions = history.filter(item => item.action === 'accepted' && item.state === 'accepted')
        .map(({ revision, note }) => ({ revision, note_hash: stableHash(note) }));
      return { ...repair, accepted_revisions };
    },
  }),
  withReadPolicy({
    name: repairAcceptanceReceipt, title: 'Retained receipt for accepting repair responsibility', domain: 'facilities',
    portals: all, schema: repairAcceptanceReceiptInput, discoveryHidden: true,
    description: 'Checks the exact owning command receipt for the original signed-in handler.',
    request(input, scope) {
      const { id, command_id } = repairAcceptanceReceiptInput.parse(input);
      return { method: 'GET', path: schoolPath(scope, `facilities/repairs/${id}/confirmation`), query: { command_id } };
    },
    screen: input => facilitiesHref(input.id),
    sourceProjection(raw, input) {
      const receipt = repairAcceptanceConfirmation.parse(raw);
      if (receipt.state === 'accepted') assertExact(receipt.result.id, input.id);
      return receipt;
    },
  }),
  {
    name: 'accept_facilities_repair', title: 'Accept responsibility for an assigned repair', domain: 'facilities',
    portals: all, kind: 'write', schema: repairAcceptanceReview, toolSchema: repairAcceptanceTool,
    description: 'Use an authorized Facilities lookup to find the exact reported repair assigned to the signed-in user. Prepare that user’s acceptance of responsibility and include a note only if they supplied one.',
    contract: reviewed('Records your acceptance of responsibility for the assigned repair. Work and verification remain separate.', 'Accept repair responsibility'),
    parseArguments: raw => repairAcceptanceTool.parse(raw),
    recordArguments: input => ({ id: input.id }),
    prepare: {
      read: repairAcceptanceSource,
      input: input => ({ id: input.id }),
      bind(raw, source) {
        const { id, note } = repairAcceptanceTool.parse(raw), repair = repairAcceptanceBasis.parse(source);
        assertExact(repair.id, id);
        if (!repair.allowed_actions.accept) throw new ForbiddenException('The current named handler must accept this reported repair.');
        if (repair.state !== 'reported' || repair.route_unavailable) throw new ConflictException('This repair is no longer ready to accept.');
        return { id, handler_id: repair.handler.id, body: { note, repair: repair.title, expected_revision: repair.revision,
          current_handler: repair.handler.label, location: repair.place?.label ?? repair.location_note, previous_status: repair.state } };
      },
    },
    request(input, scope, actionId) {
      const { id, body: { note, expected_revision } } = repairAcceptanceReview.parse(input);
      return { method: 'POST', path: schoolPath(scope, `facilities/repairs/${id}/actions`),
        body: facilitiesAction.parse({ note, expected_revision, action: 'accept', command_id: actionId }) };
    },
    receiptProjection(raw, input) {
      const exact = repairAcceptanceReview.parse(input), result = repairAcceptanceResponse.parse(raw);
      const receipt = result.history.find(item => item.revision === exact.body.expected_revision + 1);
      if (result.id !== exact.id || result.revision !== exact.body.expected_revision + 1 || result.handler.id !== exact.handler_id
        || receipt?.action !== 'accepted' || receipt.state !== 'accepted' || receipt.note !== exact.body.note) {
        throw new Error('The Facilities response does not prove the reviewed repair acceptance.');
      }
      return { id: result.id, revision: result.revision, action: 'accepted', state: result.state };
    },
    recoverEffect: {
      read: repairAcceptanceReceipt,
      input: (input, actionId) => ({ id: input.id, command_id: actionId }),
      bind(raw, input, currentSource) {
        const exact = repairAcceptanceReview.parse(input), receipt = repairAcceptanceConfirmation.parse(raw);
        if (receipt.state !== 'accepted') return;
        const { id, revision, action } = receipt.result;
        const current = repairAcceptanceBasis.parse(currentSource);
        if (id === exact.id && current.id === exact.id && revision === exact.body.expected_revision + 1 && action === 'accepted'
          && current.accepted_revisions.some(item => item.revision === revision && item.note_hash === stableHash(exact.body.note))) {
          return { id, revision, action, state: 'accepted' };
        }
      },
    },
    screen: input => facilitiesHref(input.id),
  },
  withReadPolicy({
    name: 'find_managed_resource_loans', title: 'Find borrowing records in the Resources operator queue', domain: 'resources',
    portals: operators, permission: 'resources.manage', permissionScope: 'institution', schema: loanQueueInput,
    description: 'Find ongoing, overdue or completed resource loans by item, asset tag or borrower in the authorized Resources operator queue. A listed record does not grant permission to modify it.',
    request(input, scope) {
      return { method: 'GET', path: schoolPath(scope, 'resources/workspace'), query: { ...loanQueueInput.parse(input), view: 'loans' } };
    },
    screen: input => href('resources', { view: 'loans', ...loanQueueInput.parse(input) }),
    sourceProjection(raw, input) {
      const parsed = z.object({ can_manage: z.boolean(), view: z.literal('loans'), loans: z.array(loanItem).max(10), pagination }).parse(raw);
      if (!parsed.can_manage) throw new ForbiddenException('The Resources operator queue is unavailable.');
      assertPage(parsed.pagination.page, input.page);
      return { loans: parsed.loans, pagination: parsed.pagination };
    },
  }),
  withReadPolicy({
    name: 'managed_resource_loan_terms', title: 'Read the exact managed loan and its due date', domain: 'resources',
    portals: operators, permission: 'resources.manage', permissionScope: 'institution', schema: target,
    description: 'Check the borrower, current custodian, outstanding count and due time on an exact Resources operator record. Use the authorized loan ID from the queue.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, `resources/loans/${target.parse(input).id}`), query: { view: 'loans' } }; },
    screen: input => href('resources', { view: 'loans', loan_id: input.id }),
    sourceProjection(raw, input) {
      const loan = loanDetail.parse(raw);
      assertExact(loan.id, input.id);
      return loan;
    },
  }),
  {
    name: 'change_resource_loan_due_date', title: 'Change the due time of an existing resource loan', domain: 'resources',
    portals: operators, permission: 'resources.manage', permissionScope: 'institution', kind: 'write', schema: changeDueReview, toolSchema: changeDueTool,
    description: 'Prepare an exact due date and time change for the current named custodian. Use a known loan ID and a user-provided new due time with an offset and reason. This does not record a return, custody change or physical handover.',
    contract: reviewed('Applies the exact reviewed due-time change to the existing loan.', 'Confirm due time'),
    parseArguments(value) {
      const { record_id: id, ...body } = changeDueTool.parse(value);
      return { id, body };
    },
    recordArguments: input => ({ id: input.id }),
    prepare: {
      read: 'managed_resource_loan_terms',
      input: (input: { id: string }) => ({ id: input.id }),
      bind(input: { id: string; body: z.infer<typeof dueFields> }, raw) {
        const loan = loanDetail.parse(raw);
        assertExact(loan.id, input.id);
        if (!loan.can_change_due) throw new ForbiddenException('Only the current named custodian can change this due time.');
        const due = Date.parse(input.body.due_at);
        if (!loan.outstanding_count || due <= Date.parse(loan.issued_at) || due === Date.parse(loan.due_at)) {
          throw new ConflictException('Choose a different due time after issue for a loan that still has outstanding parts.');
        }
        return { id: loan.id, body: { ...input.body, expected_revision: loan.revision, item: loan.title,
          asset_tag: loan.asset_tag, borrower: loan.borrower.label, custodian: loan.custodian.label, previous_due_at: loan.due_at } };
      },
    },
    request(input, scope, actionId) {
      const { id, body: { due_at, reason, expected_revision } } = changeDueReview.parse(input);
      return { method: 'POST', path: schoolPath(scope, `resources/loans/${id}/due-date`),
        body: resourceLoanDue.parse({ due_at, reason, expected_revision, command_id: actionId }) };
    },
    screen: input => href('resources', { view: 'loans', loan_id: input.id }),
  },
  withReadPolicy({
    name: 'find_accommodation_rooms', title: 'Browse managed residential rooms', domain: 'accommodation',
    portals: operators, permission: 'accommodation.manage', permissionScope: 'institution', schema: roomQueueInput,
    description: 'Find authorized Accommodation rooms by name and inspect recorded sleeping capacity and allocation mode. This is room configuration, not a vacancy or observed occupancy claim.',
    request(input, scope) {
      return { method: 'GET', path: schoolPath(scope, 'facilities/accommodation/workspace'), query: { ...roomQueueInput.parse(input), view: 'rooms' } };
    },
    screen: input => href('accommodation', { view: 'rooms', ...roomQueueInput.parse(input) }),
    sourceProjection(raw, input) {
      const parsed = z.object({ can_manage: z.boolean(), view: z.literal('rooms'), rooms: z.array(roomSummary).max(10), pagination }).parse(raw);
      if (!parsed.can_manage) throw new ForbiddenException('Room configuration belongs to the authorized Accommodation team.');
      assertPage(parsed.pagination.page, input.page);
      return { rooms: parsed.rooms, pagination: parsed.pagination };
    },
  }),
  withReadPolicy({
    name: 'accommodation_room_details', title: 'Read managed room configuration and places', domain: 'accommodation',
    portals: operators, permission: 'accommodation.manage', permissionScope: 'institution', schema: target,
    description: 'Read an exact managed residential room, its recorded capacity, allocation mode and sleeping-place configuration. It does not report residents, occupancy or vacancy.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, `facilities/accommodation/rooms/${target.parse(input).id}`) }; },
    screen: input => href('accommodation', { view: 'rooms', room_id: input.id }),
    sourceProjection(raw, input) {
      const room = roomDetail.parse(raw);
      assertExact(room.id, input.id);
      return room;
    },
  }),
  withReadPolicy({
    name: 'find_dining_services', title: 'Find authorized Dining services', domain: 'dining', portals: all,
    schema: z.strictObject({ search: z.string().trim().max(120).optional(), page: page.optional() }),
    description: 'Find a campus canteen, mess, dining or meal service by name before looking up its sessions or weekly plans. The service settings are not evidence that a meal was served.',
    request(input, scope) {
      return { method: 'GET', path: schoolPath(scope, 'dining/workspace'), query: { ...input, view: 'services' } };
    },
    screen: input => href('dining', { view: 'services', search: input.search, page: input.page }),
    sourceProjection(raw, input) {
      const parsed = z.object({ view: z.literal('services'), services: z.array(serviceSummary).max(10), pagination: paging }).parse(raw);
      assertPage(parsed.pagination.page, input.page);
      return parsed;
    },
  }),
  withReadPolicy({
    name: 'dining_service_sessions', title: 'Browse accessible dated services', domain: 'dining', portals: all, schema: diningServiceInput,
    description: 'Browse the authorized dated service records for one Dining service from the service list. Returns session IDs, states and times. Planned times do not establish that anyone was served.',
    request(input, scope) {
      const { id, page } = diningServiceInput.parse(input);
      return { method: 'GET', path: schoolPath(scope, `dining/services/${id}`), query: { page } };
    },
    screen: input => href('dining', { service_id: input.id, service_page: input.page }),
    historySourceMatches: (saved, current) => rowsStillVisible('sessions', saved, current),
    sourceProjection(raw, input) {
      const parsed = serviceSummary.extend({ sessions: z.array(sessionSummary).max(10), sessions_pagination: paging }).parse(raw);
      assertExact(parsed.id, input.id);
      assertPage(parsed.sessions_pagination.page, input.page);
      return parsed;
    },
  }),
  withReadPolicy({
    name: 'dining_weekly_plans', title: 'Browse authorized Dining weekly plans', domain: 'dining', portals: all,
    schema: planListInput,
    description: 'List weekly menu plans for the exact Dining service. A draft or expected date is not published availability, meal eligibility or an observed serving count.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, 'dining/plans'), query: planListInput.parse(input) }; },
    screen: input => href('dining', { service_id: input.service_id, plan_page: input.page }),
    historySourceMatches: (saved, current) => rowsStillVisible('plans', saved, current),
    sourceProjection(raw, input) {
      const parsed = z.object({ items: z.array(z.union([planSummary,
        recordIdentity.extend({ recovery_only: z.literal(true) })])).max(20), page, total_pages: count }).parse(raw);
      assertPage(parsed.page, input.page);
      const plans = parsed.items.filter(item => !item.recovery_only);
      for (const plan of plans) assertExact(plan.service.id, input.service_id);
      return { plans, page: parsed.page, has_more: parsed.page < parsed.total_pages };
    },
  }),
  withReadPolicy({
    name: 'dining_weekly_plan_details', title: 'Read the exact Dining weekly menu and schedule', domain: 'dining', portals: all,
    schema: target,
    description: 'Inspect the recorded weekdays, nominal times, menu text and date range for an exact authorized weekly Dining plan. Use published menus for dated exceptions.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, `dining/plans/${target.parse(input).id}`) }; },
    screen: input => href('dining', { plan_id: input.id }),
    sourceProjection(raw, input) {
      assertOrdinaryRead(raw);
      const parsed = planDetail.parse(raw);
      assertExact(parsed.id, input.id);
      return parsed;
    },
  }),
  withReadPolicy({
    name: 'dining_dated_service_details', title: 'Read authorized Dining session details and linked issues', domain: 'dining',
    portals: all, schema: sessionDetailInput,
    description: 'Read an exact dated Dining service from its service session list, including the menu, observed count when available, and issues visible to the signed-in participant. A null count stays unknown.',
    request(input, scope) {
      const { id, page } = sessionDetailInput.parse(input);
      return { method: 'GET', path: schoolPath(scope, `dining/sessions/${id}`), query: { page } };
    },
    screen: input => diningHref(input.id),
    historySourceMatches(saved, current) {
      const before = sessionDetail.safeParse(saved), after = sessionDetail.safeParse(current);
      return before.success && after.success &&
        (before.data.count_total === null || after.data.count_total !== null) &&
        rowsStillVisible('issues', saved, current);
    },
    sourceProjection(raw, input) {
      assertOrdinaryRead(raw);
      const parsed = sessionDetail.parse(raw);
      assertExact(parsed.id, input.id);
      assertPage(parsed.issues_pagination.page, input.page);
      return parsed;
    },
  }),
  withReadPolicy({
    name: 'dining_issue_status', title: 'Read a Dining issue shared with the current participant', domain: 'dining', portals: all,
    schema: target,
    description: 'Read a shortage or operational issue identified in the dated service details. The current handler and recorded status come from the owning Dining report. This does not establish food safety or verify resolution.',
    request(input, scope) { return { method: 'GET', path: schoolPath(scope, `dining/issues/${target.parse(input).id}`) }; },
    screen: (_input, _scope, result) => {
      const issue = issueDetail.safeParse(result);
      return issue.success ? diningHref(issue.data.session_id, issue.data.id) : '/areas/dining';
    },
    sourceProjection(raw, input) {
      assertOrdinaryRead(raw);
      const parsed = issueDetail.parse(raw);
      assertExact(parsed.id, input.id);
      assertExact(parsed.session.id, parsed.session_id);
      return parsed;
    },
  }),
];
