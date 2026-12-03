import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import { accommodationAction, accommodationHref, accommodationList } from '../facilities/accommodation/accommodation.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';

const portals: Portal[] = ['principal', 'teacher', 'parent', 'student'];
const domain = 'accommodation';
const stayDetailName = 'accommodation_stay';
const path = (scope: AgentScope) => `/schools/${scope.schoolId}/facilities/accommodation`;
const target = z.strictObject({ id: z.uuid() });
const { state, search } = accommodationList.shape;
const stayListInput = z.strictObject({ state: state.optional(), search: search.optional(), page: z.number().int().min(1).max(100000).optional() });
const stayState = z.enum(['offered', 'accepted', 'closed', 'cancelled', 'declined']);
const instant = z.iso.datetime();
const label = z.object({ label: z.string() });
const revision = z.number().int().positive();
const staySummary = target.extend({
  revision, state: stayState, arrangement_basis: z.enum(['resident_offer', 'coordinator_allocation']),
  resident: label, room: label, place: label.nullable(),
  planned_starts_at: instant, planned_ends_at: instant, proposed_ends_at: instant.nullable(),
  actual_move_in_at: instant.nullable(), actual_move_out_at: instant.nullable(), overstayed: z.boolean(),
}).strip();
const stayList = z.object({
  view: z.literal('stays'),
  stays: z.array(staySummary).max(10),
  totals: z.object({ active: z.number().int().nonnegative(), offered: z.number().int().nonnegative(),
    occupied: z.number().int().nonnegative(), closed: z.number().int().nonnegative() }),
  pagination: z.object({ page: z.number().int().positive(), page_size: z.literal(10), total: z.number().int().nonnegative() }),
});
const recoveryStay = z.object({ id: z.uuid(), revision, state: stayState, recovery_only: z.literal(true) });
const readableStay = staySummary.extend({
  recovery_only: z.literal(false), coordinator: label, recorder: label,
  instructions: z.string().max(2000), access_settled: z.boolean(), route_unavailable: z.boolean(),
  allowed_actions: z.object({ accept: z.boolean(), decline: z.boolean() }),
});
const stayDetail = z.discriminatedUnion('recovery_only', [recoveryStay, readableStay]);
const response = z.enum(['accept', 'decline']);
const { note } = accommodationAction.shape;
const respondTool = z.strictObject({ record_id: z.uuid(), response, note: note.optional() });
const reviewBody = z.strictObject({
  response, resident: z.string(), room: z.string(), place: z.string().nullable(),
  planned_starts_at: instant, planned_ends_at: instant, instructions: z.string().max(2000),
  expected_revision: revision, note,
});
const reviewInput = target.extend({ body: reviewBody, basis_id: z.uuid() });

function stayListLink(input: z.infer<typeof stayListInput>) {
  const params = new URLSearchParams({ view: 'stays' });
  if (input.state) params.set('state', input.state);
  if (input.search) params.set('search', input.search);
  if (input.page) params.set('page', String(input.page));
  return `/areas/accommodation?${params.toString()}`;
}

export const accommodationOfferCapabilities: readonly Capability[] = [
  {
    name: 'my_accommodation_stays', title: 'Your Accommodation stays and offers',
    domain, portals, kind: 'read', schema: stayListInput, observationSafety: 'verified_read',
    description: 'Find room offers and stays where you are the resident, coordinator or move recorder. Search by room or resident in your own queue. Planned dates and recorded movements are separate.',
    contract: observed('Reads your own Accommodation stay queue and its current status.'),
    request: (input, scope) => ({ method: 'GET', path: `${path(scope)}/workspace`, query: { ...stayListInput.parse(input), view: 'stays' } }),
    screen: stayListLink,
    sourceProjection(raw, input) {
      const list = stayList.parse(raw);
      if (list.pagination.page !== (input.page ?? 1)) throw new ConflictException('Accommodation returned a different page.');
      return list;
    },
  },
  {
    name: stayDetailName, title: 'Exact Accommodation stay',
    domain, portals, kind: 'read', schema: target, observationSafety: 'verified_read',
    description: 'Read the exact authorized stay from your Accommodation queue, including the room, dates, standing instructions, resident-response availability and recorded movements. A planned date or accepted offer is not evidence of a move.',
    contract: observed('Reads an exact accessible Accommodation arrangement and its current dates.'),
    request: (input, scope) => ({ method: 'GET', path: `${path(scope)}/stays/${target.parse(input).id}` }),
    screen: (input: { id: string }) => accommodationHref(input.id),
    sourceProjection(raw, input) {
      const stay = stayDetail.parse(raw);
      if (stay.id !== input.id) throw new ConflictException('Accommodation returned a different stay.');
      if (stay.recovery_only) throw new ForbiddenException('Open Accommodation to review this responsibility handoff.');
      const currentOffer = stay.state === 'offered' && stay.arrangement_basis === 'resident_offer' &&
        Date.parse(stay.planned_ends_at) > executionNow().getTime() && !stay.route_unavailable;
      return { ...stay, allowed_actions: {
        accept: currentOffer && stay.allowed_actions.accept, decline: currentOffer && stay.allowed_actions.decline,
      } };
    },
  },
  {
    name: 'respond_to_accommodation_offer', title: 'Respond to an Accommodation offer',
    domain, portals, kind: 'write', schema: reviewInput, toolSchema: respondTool,
    description: 'Prepare the accept or decline response explicitly requested by the signed-in resident for their exact current room offer. Find the stay first. Include an optional note only if the resident asks to send one. Never record on another resident’s behalf or report a move, extension or key handover with this operation.',
    contract: reviewed('Records the resident’s own response to the exact room and planned dates. Movement and key custody remain separate.', 'Confirm offer response'),
    parseArguments(value) {
      const { record_id: id, response, note } = respondTool.parse(value);
      return { id, response, note };
    },
    recordArguments: input => ({ id: input.id }),
    prepare: {
      read: stayDetailName,
      input: (args: { id: string }) => ({ id: args.id }),
      bind(args: { id: string; response: z.infer<typeof response>; note?: string }, raw) {
        const stay = stayDetail.parse(raw);
        if (stay.id !== args.id) throw new ConflictException('Accommodation returned a different stay.');
        if (stay.recovery_only) throw new ForbiddenException('This stay is available only for authorized responsibility recovery.');
        if (stay.state !== 'offered' || stay.arrangement_basis !== 'resident_offer' ||
            Date.parse(stay.planned_ends_at) <= executionNow().getTime() || stay.route_unavailable) {
          throw new ConflictException('This offer is no longer ready for a resident response. Check its current arrangement.');
        }
        if (!stay.allowed_actions[args.response]) throw new ForbiddenException('Only the signed-in resident can respond to this offer.');
        return { id: stay.id, body: reviewBody.parse({
          response: args.response, resident: stay.resident.label, room: stay.room.label, place: stay.place?.label ?? null,
          planned_starts_at: stay.planned_starts_at, planned_ends_at: stay.planned_ends_at, instructions: stay.instructions,
          expected_revision: stay.revision, note: args.note,
        }) };
      },
    },
    request(input, scope, actionId) {
      const exact = reviewInput.parse(input);
      return {
        method: 'POST', path: `${path(scope)}/stays/${exact.id}/actions`,
        body: accommodationAction.parse({ command_id: actionId, expected_revision: exact.body.expected_revision,
          action: exact.body.response, note: exact.body.note }),
      };
    },
    screen: (input: { id: string }) => accommodationHref(input.id),
  },
];
