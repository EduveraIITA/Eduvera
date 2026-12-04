import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { diningActionInput, diningHref, diningMode, diningSessionInput } from '../dining/dining.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { Capability, Portal } from './catalogue.js';

const staff: Portal[] = ['principal', 'teacher'];
const target = z.strictObject({ id: z.uuid() });
const revision = z.number().int().positive();
const sourceName = 'dining_session_menu_source';
const menuAction = z.enum(['save', 'publish', 'publish_changes', 'cancel']);
type MenuAction = z.infer<typeof menuAction>;
const menuFields = diningActionInput.pick({ label: true, menu_text: true, starts_at: true, ends_at: true });
const menuChange = z.strictObject({ ...menuFields.shape, note: diningActionInput.shape.note });
const note = menuChange.pick({ note: true });
const menuSnapshot = z.object({ label: z.string(), menu_text: z.string().max(4000),
  starts_at: z.iso.datetime({ offset: true }), ends_at: z.iso.datetime({ offset: true }) });
const source = z.object({ ...target.shape, revision, state: z.string(), menu_mode: diningMode, service: z.object({ id: z.uuid(), label: z.string() }),
  ...menuSnapshot.shape, allowed_actions: z.array(z.string()), weekly_plan_id: z.uuid().nullable(), recovery_only: z.literal(false).optional() });
const staged = target.extend({ basis_id: z.uuid(), expected_revision: revision,
  body: menuChange.extend({ service: z.string(), current: menuSnapshot.extend({ state: z.string() }), scheduled_occurrence: z.boolean() }) });
const result = z.object({ ...target.shape, kind: z.literal('session'), revision });
const draftBasisName = 'dining_session_draft_basis';
const choice = z.object({ id: z.uuid(), label: z.string() });
const choiceInput = target.extend({ search: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).max(100_000).optional() });
const choicePage = z.object({
  people: z.array(choice.extend({ has_app: z.boolean() })).max(25), people_has_more: z.boolean(),
  spaces: z.array(choice).max(25), spaces_has_more: z.boolean(), page: z.number().int().positive(),
});
const draftFields = diningSessionInput.pick({ label: true, menu_text: true, starts_at: true, ends_at: true });
const draftBasisInput = target.extend({
  ...draftFields.pick({ starts_at: true, ends_at: true }).shape,
  operator_person_id: z.uuid().optional(), space_id: z.uuid().nullable().optional(),
});
const draftTool = draftBasisInput.extend(draftFields.pick({ label: true, menu_text: true }).shape);
const draftBasis = target.extend({
  revision, name: z.string(), coordinator: choice, operator: choice, place: choice.nullable(),
  basis_hash: z.string().regex(/^[a-f0-9]{64}$/u),
});
const draftReview = target.extend({
  basis_id: z.uuid(), service_revision: revision, operator_person_id: z.uuid(), space_id: z.uuid().nullable(),
  expected_draft_basis: draftBasis.shape.basis_hash,
  body: draftFields.extend({ service: z.string(), coordinator: z.string(), operator: z.string(), serving_place: z.string() }),
});
const diningServiceHref = (id: string) => `/areas/dining?service_id=${encodeURIComponent(id)}`;

const copy = {
  save: ['save_dining_menu_draft', 'Save changes to a dated Dining draft',
    'Save a change to the menu text, label or hours of an existing dated draft. This does not publish the menu or open service.',
    'Save Dining draft'],
  publish: ['publish_dining_menu', 'Publish a dated Dining menu',
    'Publish the exact saved draft menu and hours for the given Dining session. The app does not start service, book a place or record meals.',
    'Publish dated menu'],
  publish_changes: ['amend_published_dining_menu', 'Change a published Dining menu or its hours',
    'Record a user-specified change to the published menu text, label or hours for one date, with the user’s reason. A recurring menu’s other dates do not change.',
    'Publish changed menu'],
  cancel: ['cancel_dated_dining_menu', 'Cancel one planned Dining date',
    'Cancel an exact draft or published Dining date with the user’s reason. This does not end a recurring plan or record a serving observation.',
    'Cancel this date'],
} satisfies Record<MenuAction, [string, string, string, string]>;

function menuEffect(action: MenuAction): Capability {
  const editing = action === 'save' || action === 'publish_changes';
  const fields = editing ? menuChange : note;
  const toolSchema = target.extend(fields.shape);
  const [name, title, description, approval] = copy[action];
  return {
    name, title, description, domain: 'dining', portals: staff, kind: 'write', schema: staged, toolSchema,
    contract: reviewed(description, approval),
    ...(action === 'cancel' || action === 'publish_changes' ? {
      inputForm: { id: `dining.menu.${action === 'cancel' ? 'cancel' : 'amend'}`, revision: 1, title,
        purpose: 'task_details' as const, fields: [{ id: 'note', label: 'Reason', kind: 'long_text' as const, required: true, min_length: 3, max_length: 2000 }] },
    } : {}),
    parseArguments(raw) {
      const { id, ...body } = toolSchema.parse(raw);
      return { id, body };
    },
    recordArguments: input => ({ id: input.id }),
    prepare: {
      read: sourceName,
      input: input => ({ id: input.id }),
      bind(input: { id: string; body: unknown }, raw) {
        const latest = source.parse(raw), change = menuChange.parse(input.body);
        if (latest.id !== input.id || !latest.allowed_actions.includes(action)) {
          throw new ForbiddenException('This menu action belongs to the current Dining coordinator.');
        }
        if ((action === 'publish_changes' || action === 'cancel') && change.note.length < 3) {
          throw new ConflictException('Provide the reason for the change.');
        }
        if (editing && [change.label, change.menu_text, change.starts_at, change.ends_at].every(value => value === undefined)) {
          throw new ConflictException('Provide a menu, label or time change before staging the review.');
        }
        const current = { ...menuSnapshot.parse(latest), state: latest.state };
        const startsAt = change.starts_at ?? latest.starts_at, endsAt = change.ends_at ?? latest.ends_at;
        if (Date.parse(startsAt) >= Date.parse(endsAt)) throw new ConflictException('Choose an end time after the start time.');
        if (latest.menu_mode === 'reference' && change.menu_text || latest.menu_mode === 'native' &&
          (action === 'publish' || action === 'publish_changes') && !(change.menu_text ?? latest.menu_text).trim()) {
          throw new ConflictException('A native publication needs a menu. A reference menu is edited at its source.');
        }
        return { id: latest.id, expected_revision: latest.revision,
          body: { ...change, current, service: latest.service.label, scheduled_occurrence: latest.weekly_plan_id !== null } };
      },
    },
    request(input, scope, actionId) {
      const exact = staged.parse(input);
      const { label, starts_at, ends_at, menu_text, note } = exact.body;
      const body = diningActionInput.parse({ action, command_id: actionId, expected_revision: exact.expected_revision,
        note, ...(editing ? { label, starts_at, ends_at, menu_text } : {}) });
      return { method: 'POST', path: `/schools/${scope.schoolId}/dining/sessions/${exact.id}/actions`, body };
    },
    receiptProjection(raw, input) {
      const receipt = result.parse(raw), exact = staged.parse(input);
      if (receipt.id !== exact.id || receipt.revision !== exact.expected_revision + 1) {
        throw new Error('The Dining receipt does not identify the reviewed menu revision.');
      }
      return { ...receipt, action };
    },
    screen: input => diningHref(input.id),
  };
}

export const diningParityCapabilities: readonly Capability[] = [
  {
    name: 'find_dining_draft_choices', title: 'Find Dining draft operators and places', domain: 'dining',
    portals: staff, kind: 'read', observationSafety: 'verified_read', schema: choiceInput,
    description: 'Find authorized Dining operator and serving place choices for one service. Search by a given name, surname, or place name, and use the exact IDs from the results.',
    contract: observed('Reads bounded operator and place choices from the Dining service.'),
    request(input, scope) {
      const { id, search, page } = choiceInput.parse(input);
      return { method: 'GET', path: `/schools/${scope.schoolId}/dining/options`, query: { service_id: id, search, page } };
    },
    sourceProjection(raw, input) {
      const selected = choiceInput.parse(input), data = choicePage.parse(raw);
      if (data.page !== (selected.page ?? 1)) throw new ConflictException('The Dining results do not match the requested page.');
      return { service_id: selected.id, page: data.page, operators: data.people.filter(person => person.has_app).map(person => choice.parse(person)),
        serving_places: data.spaces, more_operators: data.people_has_more, more_places: data.spaces_has_more };
    },
    screen: input => diningServiceHref(input.id),
  },
  {
    name: draftBasisName, title: 'Current Dining draft creation source', domain: 'dining', portals: staff, kind: 'read',
    discoveryHidden: true, observationSafety: 'verified_read', schema: draftBasisInput,
    description: 'Resolves current service authority, responsible people, serving place and service revision for one Dining draft.',
    contract: observed('Checks the exact service and choices without creating a Dining draft.'),
    request(input, scope) {
      const { id, space_id, ...query } = draftBasisInput.parse(input);
      return { method: 'GET', path: `/schools/${scope.schoolId}/dining/services/${id}/session-draft-basis`,
        query: { ...query, ...(space_id === null ? { no_place: '1' } : { space_id }) } };
    },
    sourceProjection(raw, input) {
      const latest = draftBasis.parse(raw), selected = draftBasisInput.parse(input);
      if (latest.id !== selected.id || (selected.operator_person_id !== undefined && latest.operator.id !== selected.operator_person_id)
        || (selected.space_id !== undefined && (latest.place?.id ?? null) !== selected.space_id)) {
        throw new ConflictException('The Dining source does not match the selected service, operator and place.');
      }
      return latest;
    },
    screen: input => diningServiceHref(input.id),
  },
  {
    name: 'create_dining_menu_draft', title: 'Create a dated Dining menu draft', domain: 'dining', portals: staff, kind: 'write',
    schema: draftReview, toolSchema: draftTool,
    description: 'Prepare a one-time draft with a label, explicit offset start and end, and the requested campus-owned menu text. Find the service first. Use find_dining_draft_choices for a specific operator or place. Without an explicit choice, use the current service coordinator and usual place. An explicit null place means no serving place. The draft stays unpublished.',
    contract: reviewed('Save one private dated Dining menu draft. This does not publish the menu, open serving or reserve a venue.', 'Save Dining draft'),
    parseArguments: raw => draftTool.parse(raw),
    recordArguments: input => ({ id: input.id, operator_person_id: input.operator_person_id, space_id: input.space_id }),
    prepare: {
      read: draftBasisName,
      input: input => draftBasisInput.strip().parse(input),
      bind(raw, source) {
        const requested = draftTool.parse(raw), current = draftBasis.parse(source);
        return { id: current.id, service_revision: current.revision, operator_person_id: current.operator.id,
          space_id: current.place?.id ?? null, expected_draft_basis: current.basis_hash,
          body: { ...draftFields.strip().parse(requested), service: current.name, coordinator: current.coordinator.label,
            operator: current.operator.label, serving_place: current.place?.label ?? 'No serving place' } };
      },
    },
    request(input, scope, actionId) {
      const exact = draftReview.parse(input);
      return { method: 'POST', path: `/schools/${scope.schoolId}/dining/sessions`, body: diningSessionInput.parse({
        ...draftFields.strip().parse(exact.body), command_id: actionId, expected_revision: 0, service_id: exact.id,
        service_expected_revision: exact.service_revision, operator_person_id: exact.operator_person_id,
        space_id: exact.space_id, expected_draft_basis: exact.expected_draft_basis,
      }) };
    },
    receiptProjection(raw, _input, _scope, actionId) {
      const receipt = result.parse(raw);
      if (receipt.id !== actionId || receipt.revision !== 1) {
        throw new Error('The Dining receipt does not identify the reviewed draft.');
      }
      return { ...receipt, action: 'created', state: 'draft' };
    },
    screen(input, _scope, raw) {
      const receipt = result.safeParse(raw);
      return receipt.success ? diningHref(receipt.data.id) : diningServiceHref(input.id);
    },
  },
  {
    name: sourceName, title: 'Current Dining menu publication source', domain: 'dining', portals: staff, kind: 'read',
    discoveryHidden: true, observationSafety: 'verified_read', schema: target,
    description: 'Checks the exact menu revision and current coordinating access before preparing a menu change.',
    contract: observed('Reads the existing Dining session without changing the menu or service.'),
    request: (input, scope) => ({ method: 'GET', path: `/schools/${scope.schoolId}/dining/sessions/${target.parse(input).id}` }),
    sourceProjection(raw, input) {
      const reviewedSource = source.parse(raw);
      if (reviewedSource.id !== input.id) throw new ConflictException('The reviewed Dining session changed.');
      return reviewedSource;
    },
    screen: input => diningHref(input.id),
  },
  ...menuAction.options.map(menuEffect),
];
