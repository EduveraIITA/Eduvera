import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { participantNameCorrectionSchema, profileCorrectionSchema } from '../people/participation-people.service.js';
import { observed, reviewed } from './capability-contract.js';
import type { Capability, Portal } from './catalogue.js';

const staff: Portal[] = ['principal', 'teacher'];
const owner = { domain: 'records', portals: staff, permission: 'sis.manage', permissionScope: 'institution' as const };
const observation = { ...owner, kind: 'read' as const, observationSafety: 'verified_read' as const };
const directory = '/areas/people/participants';
const profileLink = (id: string) => `${directory}?person_id=${id}`;
const paging = z.strictObject({ search: z.string().trim().max(80).default(''), page: z.number().int().min(1).max(100000).default(1) });
const page = z.object({ page: z.number().int().positive(), page_size: z.number().int().positive(), total: z.number().int().nonnegative() });
const target = z.strictObject({ id: z.uuid() });
const profileInput = target.extend({ details: z.enum(['basic', 'contact']).default('basic') });
const profile = z.object({ contact_email: z.string(), contact_phone: z.string() });
const personSource = z.object({ id: z.uuid(), label: z.string(), first_name: z.string(), last_name: z.string(), revision: z.number().int().positive(),
  affiliation_sources: z.array(z.object({ affiliation: z.string(), source: z.string() })),
  profile,
  capabilities: z.object({ can_correct_name: z.boolean(), can_edit_profile: z.boolean() }),
});
const nameFields = participantNameCorrectionSchema.omit({ expected_revision: true, idempotency_key: true });
const contactFields = profileCorrectionSchema.pick({ contact_email: true, contact_phone: true, reason: true }).partial({ contact_email: true, contact_phone: true });
const nameTool = target.extend(nameFields.shape);
const contactTool = target.extend(contactFields.shape);
const nameReview = target.extend({ basis_id: z.uuid(), body: nameFields.extend({
  expected_revision: z.number().int().positive(), person: z.string(), current_name: z.string(),
}) });
const contactReview = target.extend({ basis_id: z.uuid(), body: profileCorrectionSchema.omit({ idempotency_key: true }).extend({
  person: z.string(), previous_contact: profile,
}) });
const peopleRead = 'read_campus_person';

export const peopleParityCapabilities: readonly Capability[] = [
  {
    ...observation, name: 'search_campus_people', title: 'Find a person in the campus directory',
    description: 'Search canonical campus people by name, including people without an account, staff profile or student record. If names are shared, use the visible affiliations or ask which person. Use read_campus_person for exact details.',
    schema: paging, contract: observed('Reads campus directory names and affiliations.'),
    request: (args, scope) => ({ method: 'GET', path: `/schools/${scope.schoolId}/people/participants`, query: paging.parse(args) }),
    sourceProjection(raw) {
      const results = page.extend({ results: z.array(z.object({ id: z.uuid(), label: z.string(), affiliations: z.array(z.string()) })).max(25) }).parse(raw);
      return { ...results, results: results.results.map(({ label, ...person }) => ({ ...person, name: label })) };
    },
    screen: () => directory,
  },
  {
    ...observation, name: peopleRead, title: 'Read a campus person profile',
    description: 'Read a canonical campus person by the ID from search_campus_people. Use basic details normally. Use contact only when the user asks for contact information.',
    schema: profileInput, contract: observed('Reads the exact campus person visible under current People authority.'),
    request: (args, scope) => ({ method: 'GET', path: `/schools/${scope.schoolId}/people/participants/${profileInput.parse(args).id}` }),
    sourceProjection(raw, args) {
      const input = profileInput.parse(args), { profile: contact, ...person } = personSource.parse(raw);
      if (person.id !== input.id) throw new ConflictException('The campus person profile did not match the requested record.');
      return { ...person, ...(input.details === 'contact' ? { profile: contact } : {}) };
    },
    modelProjection: ({ capabilities, ...data }) => { void capabilities; return data; },
    screen: args => profileLink(profileInput.parse(args).id),
  },
  {
    ...observation, name: 'search_campus_groups', title: 'Find campus groups',
    description: 'Search visible groups, classes and organization units in People. Returns the current type, parent and member count.',
    schema: paging, contract: observed('Reads the authorized People group catalogue.'),
    request: (args, scope) => ({ method: 'GET', path: `/schools/${scope.schoolId}/people/group-catalogue`, query: paging.parse(args) }),
    sourceProjection: raw => page.extend({ results: z.array(z.object({ id: z.uuid(), name: z.string(), kind: z.enum(['participation', 'class', 'organization']),
      member_count: z.number().int().nonnegative(), parent: z.object({ id: z.uuid(), name: z.string() }).nullable() })).max(25) }).parse(raw),
    screen: () => `${directory}?view=groups`,
  },
  {
    ...owner, name: 'correct_campus_person_name', title: 'Correct a campus person’s name', kind: 'write',
    description: 'Prepare a correction to one canonical campus person’s recorded name. Resolve the exact person from People, then ask for the corrected name and the user’s reason. This does not change their account identity, enrollment or authority.',
    schema: nameReview, toolSchema: nameTool, contract: reviewed('Corrects the stored campus person name without changing account identity or existing captured evidence.', 'Save name correction'),
    parseArguments(value) { const { id, ...body } = nameTool.parse(value); return { id, body }; },
    recordArguments: args => ({ id: args.id }),
    prepare: {
      read: peopleRead,
      input: args => ({ id: args.id, details: 'basic' }),
      bind(args, raw) {
        const person = personSource.omit({ profile: true }).parse(raw), body = nameFields.parse(args.body);
        if (person.id !== args.id || !person.capabilities.can_correct_name) throw new ConflictException('The current People record cannot be corrected.');
        if (person.first_name === body.first_name && person.last_name === body.last_name) throw new ConflictException('The recorded name is already correct.');
        return { id: person.id, body: { ...body, expected_revision: person.revision, person: person.label, current_name: person.label } };
      },
    },
    request(args, scope, actionId) {
      const exact = nameReview.parse(args);
      const { person, current_name, ...body } = exact.body;
      void person; void current_name;
      return { method: 'PATCH', path: `/schools/${scope.schoolId}/people/participants/${exact.id}`,
        body: participantNameCorrectionSchema.parse({ ...body, idempotency_key: actionId }) };
    },
    screen: args => profileLink(args.id),
  },
  {
    ...owner, name: 'correct_campus_person_contact', title: 'Correct campus contact details', kind: 'write',
    description: 'Prepare a correction to the campus contact email or phone for one person selected from People. Pass the changed field and reason. Omit a field to keep it, and provide an empty string only to deliberately clear it. This does not change login or account recovery details.',
    schema: contactReview, toolSchema: contactTool, contract: reviewed('Changes the reviewed contact values on the campus person record only.', 'Save contact correction'),
    parseArguments(value) { const { id, ...body } = contactTool.parse(value); return { id, body }; },
    recordArguments: args => ({ id: args.id }),
    prepare: {
      read: peopleRead,
      input: args => ({ id: args.id, details: 'contact' }),
      bind(args, raw) {
        const person = personSource.parse(raw), body = contactFields.parse(args.body);
        if (person.id !== args.id || !person.capabilities.can_edit_profile) throw new ConflictException('The current People record cannot be corrected.');
        const contact_email = body.contact_email ?? person.profile.contact_email;
        const contact_phone = body.contact_phone ?? person.profile.contact_phone;
        if (contact_email === person.profile.contact_email && contact_phone === person.profile.contact_phone) throw new ConflictException('Supply the contact value that should change.');
        return { id: person.id, body: { contact_email, contact_phone, reason: body.reason, expected_revision: person.revision,
          person: person.label, previous_contact: person.profile } };
      },
    },
    request(args, scope, actionId) {
      const exact = contactReview.parse(args);
      const { person, previous_contact, ...body } = exact.body;
      void person; void previous_contact;
      return { method: 'PATCH', path: `/schools/${scope.schoolId}/people/participants/${exact.id}/profile`,
        body: profileCorrectionSchema.parse({ ...body, idempotency_key: actionId }) };
    },
    screen: args => profileLink(args.id),
  },
];
