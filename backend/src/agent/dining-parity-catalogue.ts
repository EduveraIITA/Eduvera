import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { diningActionInput, diningHref, diningMode } from '../dining/dining.contracts.js';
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
