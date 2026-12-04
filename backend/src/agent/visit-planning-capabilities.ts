import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { visitListInput } from '../gate/visit-arrangements.contracts.js';
import { observed } from './capability-contract.js';
import type { AgentScope, Capability } from './catalogue.js';

const listInput = z.strictObject({
  view: visitListInput.shape.view.optional(),
  page: z.number().int().positive().max(visitListInput.shape.page.unwrap().maxValue ?? Number.MAX_SAFE_INTEGER).optional(),
});
const detailInput = z.strictObject({ id: z.uuid() });
const placeLabel = z.string().transform(value => value.replace(/[\p{Cc}]/gu, ' ').trim().slice(0, 180));
const visitPlan = z.object({
  id: z.uuid(),
  starts_at: z.iso.datetime(),
  ends_at: z.iso.datetime(),
  state: z.enum(['confirmed', 'cancelled']),
  party_size: z.number().int().min(1).max(5000),
  place: z.object({ label: placeLabel, campus_label: placeLabel }),
}).refine(visit => visit.starts_at < visit.ends_at).transform(visit => ({
  id: visit.id,
  planned_starts_at: visit.starts_at,
  planned_ends_at: visit.ends_at,
  plan_status: visit.state,
  planned_party_size: visit.party_size,
  planned_destination: visit.place,
}));
const visitList = z.object({
  can_manage: z.literal(true),
  visits: z.array(visitPlan).max(10),
  pagination: z.object({
    page: z.number().int().positive(),
    page_size: z.literal(10),
    total: z.number().int().nonnegative(),
    total_pages: z.number().int().nonnegative(),
  }),
});
const managedVisitDetail = z.object({ visit: visitPlan, can_edit: z.boolean(), can_cancel: z.boolean() });
const visitApi = (scope: AgentScope) => `/gate/schools/${scope.schoolId}/visit-arrangements/`;
const visitScreen = '/areas/in-out/visits';

function managerScope(scope: AgentScope) {
  if (scope.portal !== 'principal' && (scope.portal !== 'teacher' || !scope.institutionPermissions?.includes('gate.manage'))) {
    throw new ForbiddenException('Campus visit plans require current institution-wide Manage In & Out permission.');
  }
}

function planningRead(definition: Pick<Capability, 'name' | 'title' | 'description' | 'schema' | 'request' | 'screen' | 'sourceProjection'>): Capability {
  return {
    ...definition,
    domain: 'visits',
    portals: ['principal', 'teacher'],
    permission: 'gate.manage',
    permissionScope: 'institution',
    kind: 'read',
    observationSafety: 'verified_read',
    contract: observed(definition.title),
  };
}

export const visitPlanningCapabilities: readonly Capability[] = [
  planningRead({
    name: 'list_campus_visit_plans',
    title: 'Campus visit plans',
    description: 'List saved visit windows, destinations, planned party sizes and plan status in the active campus. Pages contain at most ten. Visit plans describe arrangements before, during or after the planned window. They never establish entry permission, a reservation, or actual attendance. Guest identities and operational evidence are outside this capability.',
    schema: listInput,
    request(input, scope) {
      managerScope(scope);
      // The native search matches guest names, so it is deliberately unavailable here.
      return { method: 'GET', path: visitApi(scope), query: listInput.parse(input) };
    },
    screen(input) {
      const { view, page } = listInput.parse(input);
      const query = new URLSearchParams();
      if (view && view !== 'upcoming') query.set('view', view);
      if (page && page !== 1) query.set('page', String(page));
      return query.size ? `${visitScreen}?${query.toString()}` : visitScreen;
    },
    sourceProjection(raw, input, scope) {
      // The owning route has already checked the active campus and acting account.
      const { visits, pagination } = visitList.parse(raw);
      if (pagination.page !== (input.page ?? 1) || new Set(visits.map(visit => visit.id)).size !== visits.length) {
        throw new ConflictException('The campus visits workspace returned a different or inconsistent page.');
      }
      return { timezone: scope.timezone, visits, pagination };
    },
  }),
  planningRead({
    name: 'read_campus_visit_plan',
    title: 'Exact campus visit plan',
    description: 'Read the saved window, destination, planned party size and plan status for a visit ID from campus visit results. The result describes the plan. For guest details, sharing, or observed movements, the user can open the owning app screen.',
    schema: detailInput,
    request(input, scope) {
      managerScope(scope);
      return { method: 'GET', path: `${visitApi(scope)}${detailInput.parse(input).id}/` };
    },
    screen(input) { return `${visitScreen}?visit=${detailInput.parse(input).id}`; },
    sourceProjection(raw, input, scope) {
      const { visit } = managedVisitDetail.parse(raw);
      if (visit.id !== input.id) throw new ConflictException('The campus visits workspace returned a different visit.');
      return { timezone: scope.timezone, visit };
    },
  }),
];
