import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { enrollmentImpactSchema, intakeSchema, lifecycleSchema } from '../people/people.service.js';
import { groupPeopleSelection, groupReviewSelection, participationGroupSchema, replaceMembersSchema } from '../people/participation-people.service.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';

const staff: Portal[] = ['principal', 'teacher'];
const owner = { domain: 'records', portals: staff, permission: 'sis.manage', permissionScope: 'institution' as const };
const observation = { ...owner, kind: 'read' as const, observationSafety: 'verified_read' as const };
const records = '/areas/people/records';
const learnerScreen = (id: string) => `${records}?student=${id}`;
const target = z.strictObject({ id: z.uuid() });
const peoplePage = z.object({ page: z.number().int().positive(), page_size: z.number().int().positive(), total: z.number().int().nonnegative() });
const pagedTarget = target.extend({ page: z.number().int().min(1).max(100000).default(1) });
const groupKind = z.enum(['participation', 'class', 'organization']);
const groupTarget = pagedTarget.extend({ kind: groupKind });
const groupMember = z.object({ person_id: z.uuid(), label: z.string() });
const groupObservation = peoplePage.extend({ id: z.uuid(), name: z.string(), kind: groupKind.optional(),
  members: z.array(groupMember.extend({ starts_on: z.iso.date().optional(), ends_on: z.iso.date().nullable().optional() })).max(25),
  parent: z.object({ id: z.uuid(), name: z.string(), starts_on: z.iso.date() }).nullable().optional(),
});
const peoplePath = (scope: AgentScope) => `/schools/${scope.schoolId}/people`;
const groupScreen = (id: string, kind: z.infer<typeof groupKind> = 'participation') =>
  `/areas/people/participants?view=groups&group_id=${id}&group_kind=${kind}`;
const groupMemberHistory = groupMember.extend({ starts_on:z.iso.date(), ends_on:z.iso.date().nullable(), revision:z.number().int().positive() });
const groupPeople = z.object({ school_id:z.uuid(), people:z.array(z.object({id:z.uuid(),label:z.string(),revision:z.number().int().positive()})).min(1).max(25),
  group:z.object({ id:z.uuid(),name:z.string(),revision:z.number().int().positive(),effective_on:z.iso.date(),
    members:z.array(z.string()).max(25),membership_fingerprint:z.string().regex(/^[a-f0-9]{64}$/u) }).optional() });
const groupDateFields = { name:participationGroupSchema.shape.name, starts_on:participationGroupSchema.shape.starts_on, ends_on:participationGroupSchema.shape.ends_on };
const groupCreate = groupPeopleSelection.extend(groupDateFields);
const groupReview = z.strictObject({ basis_id:z.uuid(), checked:groupPeople.shape.people, body:z.object({
  ...groupDateFields, people:z.array(z.string()).min(1).max(25),
}) });
const groupCreated = z.object({ id:z.uuid(), name:z.string(), revision:z.literal(1) });
const groupReceiptScope = { school_id:z.uuid(),review_id:z.uuid() };
const replacement = target.extend(groupPeopleSelection.shape).extend({ effective_on:replaceMembersSchema.shape.effective_on });
const replacementReview = target.extend({ basis_id:z.uuid(), expected_revision:replaceMembersSchema.shape.expected_revision,
  checked:groupPeople.shape.people, reviewed_people:replaceMembersSchema.shape.reviewed_people.unwrap(),
  body:z.object({ group:z.string(),effective_on:z.iso.date(),previous_members:z.array(z.string()).max(25),new_members:z.array(z.string()).min(1).max(25) }) });
const replaced = target.extend({ revision:z.number().int().positive() });
const lookup = z.strictObject({ search: z.string().trim().max(80).default(''), cursor: z.uuid().optional() });
const enrollment = z.object({ id: z.uuid(), class_section_id: z.uuid(), term_id: z.uuid(), roll_number: z.number().int().positive(),
  enrolled_on: z.iso.date(), is_active: z.boolean(), inactive_from: z.iso.date().nullable(),
  exit_kind: z.enum(['class_move', 'withdrawn', 'transferred_out', 'term_completed']).nullable(), revision: z.number().int().positive(),
  class_name: z.string(), term_name: z.string() });
const lifecycleData = z.object({ student_id: z.uuid(), person_id: z.uuid(), learner: z.string(), today: z.iso.date(),
  current: enrollment.nullable(), history: z.array(enrollment) });
const receiptId = z.object({ review_id: z.uuid(), school_id: z.uuid(), student_id: z.uuid() });
const intakeReceipt = receiptId.extend({ person_id: z.uuid() });
const lifecycleReceipt = receiptId.extend({ enrollment_id: z.uuid().nullable(), action: z.enum(['move_class', 'withdraw', 'transfer_out']) });
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
const eligibility = z.object({ id: z.uuid(), id_scope: z.uuid() });
const blocked = eligibility.extend({ state: z.literal('blocked'), reason: z.string().min(1).max(500) });
const intakeLabels = z.object({ learner: z.string(), details: z.object({ class_name: z.string(), term_name: z.string(), warnings: z.array(z.string()) }) });
const intakeCheck = z.discriminatedUnion('state', [blocked, eligibility.extend({ state: z.literal('ready'), source_fingerprint: fingerprint }).extend(intakeLabels.shape)]);
const lifecycleCurrent = z.object({ learner: z.string(), class_name: z.string(), term_name: z.string(), roll_number: z.number().int().positive() });
const lifecycleLabels = z.object({ current: lifecycleCurrent, target: z.object({ class_name: z.string(), term_name: z.string() }).nullable(), impact: enrollmentImpactSchema });
const lifecycleCheck = z.discriminatedUnion('state', [blocked, eligibility.extend({ state: z.literal('ready'), source_fingerprint: fingerprint, details: lifecycleLabels })]);
const intakeFields = z.strictObject({
  admission_number: intakeSchema.shape.admission_number, date_of_birth: intakeSchema.shape.date_of_birth,
  class_section_id: intakeSchema.shape.class_section_id, term_id: intakeSchema.shape.term_id,
  roll_number: intakeSchema.shape.roll_number, enrolled_on: intakeSchema.shape.enrolled_on,
});
const addExisting = target.extend(intakeFields.shape).extend({ person_revision: z.number().int().positive() });
const addNew = intakeFields.extend({ first_name: z.string().trim().min(1).max(150), last_name: intakeSchema.shape.last_name });
const intakeDisplay = intakeFields.omit({class_section_id:true,term_id:true});
const reviewedIntake = target.extend({ basis_id: z.uuid(), source_fingerprint: fingerprint, approved: intakeSchema, body: intakeDisplay.extend({
  learner: z.string(), class_name: z.string(), term_name: z.string(), warnings: z.array(z.string()),
}) });
const lifeCommon = target.extend({
  enrollment_id: lifecycleSchema.options[0].shape.expected_enrollment_id, enrollment_revision: lifecycleSchema.options[0].shape.expected_revision,
  effective_on: lifecycleSchema.options[0].shape.effective_on, reason: lifecycleSchema.options[0].shape.reason,
});
const moveClass = lifeCommon.extend({ target_class_section_id: lifecycleSchema.options[0].shape.target_class_section_id,
  target_term_id: lifecycleSchema.options[0].shape.target_term_id, roll_number: lifecycleSchema.options[0].shape.roll_number });
const endEnrollment = lifeCommon.extend({ action: z.enum(['withdraw', 'transfer_out']) });
const reviewedLifecycle = target.extend({ basis_id: z.uuid(), source_fingerprint: fingerprint, approved: lifecycleSchema,
  body: z.object({ learner: z.string(), action: lifecycleReceipt.shape.action, effective_on: z.iso.date(), reason: z.string(),
    current_class: z.string(), current_term: z.string(), current_roll: z.number().int(),
    destination_class: z.string().optional(), destination_term: z.string().optional(), destination_roll: z.number().int().optional(),
    impact: enrollmentImpactSchema,
  }),
});
const intakeSource = target.extend({ input: intakeSchema });
const lifecycleSource = target.extend({ input: lifecycleSchema });

function exactSource(input: Record<string, unknown>, result: { id: string; id_scope: string }, scope: AgentScope) {
  if (result.id !== input.id || result.id_scope !== scope.schoolId) throw new ConflictException('The source did not match the selected enrollment scope.');
}

function enrollmentIntake(kind: 'new' | 'existing'): Capability {
  const existing = kind === 'existing';
  return {
    ...owner, kind: 'write', name: existing ? 'enroll_existing_campus_person' : 'enroll_new_campus_learner',
    title: existing ? 'Enroll an existing campus person' : 'Enroll a new campus learner',
    description: existing
      ? 'Prepare exact enrollment for an existing person without a learner record. Open their exact canonical profile with read_campus_person for the person ID and revision. Get available class, term, date and roll choices from enrollment_options. Use the supplied admission number and birth date if given. Do not add a guardian or grant access.'
      : 'Prepare a learner intake that creates a new canonical person. Offer only when the user explicitly wants a new person. Use search_campus_people first to resolve possible existing identities. Obtain available class, term, date and roll choices from enrollment_options and the user’s admission details. Do not add a guardian or grant access.',
    schema: reviewedIntake, toolSchema: existing ? addExisting : addNew,
    contract: existing
      ? reviewed('Enrolls this existing campus person in the exact reviewed class and term without creating an account or changing authority.', 'Enroll existing person')
      : reviewed('Creates a new campus person and learner with the exact reviewed enrollment. It creates no app account or guardian authority.', 'Enroll new learner'),
    parseArguments(value) {
      if (existing) {
        const { id, person_revision, ...fields } = addExisting.parse(value);
        return { id, ...fields, person: { id, expected_revision: person_revision } };
      }
      const fields = addNew.parse(value);
      return { id: fields.class_section_id, ...fields };
    },
    recordArguments: args => ({ id: args.id, class_section_id: args.class_section_id, term_id: args.term_id }),
    prepare: {
      read: 'check_enrollment_intake',
      input(args, scope) {
        const { id, ...body } = args;
        return { id, input: intakeSchema.parse({ ...body, school_id: scope.schoolId }) };
      },
      bind(args, raw, scope) {
        const source = intakeCheck.parse(raw);
        if (source.state !== 'ready') throw new ConflictException(source.reason);
        const { id, ...body } = args;
        const approved = intakeSchema.parse({ ...body, school_id: scope.schoolId });
        const { admission_number,date_of_birth,roll_number,enrolled_on } = approved;
        return { id, approved, source_fingerprint: source.source_fingerprint,
          body: { admission_number,date_of_birth,roll_number,enrolled_on,
            learner: source.learner, ...source.details } };
      },
    },
    request(args, scope, actionId) {
      const exact = reviewedIntake.parse(args);
      if (exact.approved.school_id !== scope.schoolId) throw new ConflictException('The approved enrollment belongs to another campus.');
      return { method: 'POST', path: '/people/enrollment-reviews/apply',
        body: { input: exact.approved, source_fingerprint: exact.source_fingerprint, idempotency_key: z.uuid().parse(actionId) } };
    },
    receiptProjection(raw, args, scope, actionId) {
      const exact = reviewedIntake.parse(args), result = intakeReceipt.parse(raw);
      if (result.review_id !== actionId || result.school_id !== scope.schoolId ||
        (exact.approved.person && result.person_id !== exact.approved.person.id)) {
        throw new ConflictException('The enrollment receipt did not confirm the reviewed person or campus.');
      }
      return { student_id: result.student_id, person_id: result.person_id };
    },
    screen: (_args, _scope, result) => {
      const receipt = z.object({ student_id: z.uuid() }).safeParse(result).data;
      return receipt ? learnerScreen(receipt.student_id) : records;
    },
  };
}

function changeEnrollment(kind: 'move' | 'end'): Capability {
  const moving = kind === 'move';
  return {
    ...owner, kind: 'write', name: moving ? 'move_learner_class' : 'end_learner_enrollment',
    title: moving ? 'Move a learner to another class' : 'End a learner’s enrollment',
    description: moving
      ? 'Prepare a same-term class move effective today. Find the learner in People and obtain their current enrollment ID and revision using read_learner_enrollment, and use enrollment_options for the exact destination and roll. Ask for the reason. Review reports affected attendance, assessments, transport and departures.'
      : 'Prepare a withdrawal or transfer out effective today. Find the exact learner and current enrollment with People and read_learner_enrollment. Ask the user which exit applies and for their reason. Review reports downstream impacts. Prior enrollment history and existing identities stay recorded.',
    schema: reviewedLifecycle, toolSchema: moving ? moveClass : endEnrollment,
    contract: moving
      ? reviewed('Moves the learner to the exact reviewed class and preserves the prior enrollment and existing attendance marks.', 'Confirm class move')
      : reviewed('Ends the exact current enrollment while preserving People identity and enrollment history. Related records keep their own decisions.', 'Confirm enrollment end'),
    parseArguments(value) {
      const { id, enrollment_id, enrollment_revision, ...fields } = moving ? moveClass.parse(value) : endEnrollment.parse(value);
      return { id, expected_enrollment_id: enrollment_id, expected_revision: enrollment_revision,
        ...fields, ...(moving ? { action: 'move_class' } : {}) };
    },
    recordArguments: args => ({ id: args.id, enrollment: args.expected_enrollment_id, class: args.target_class_section_id, term: args.target_term_id }),
    prepare: {
      read: 'check_enrollment_lifecycle',
      input(args, scope) {
        const { id, ...body } = args;
        return { id, input: lifecycleSchema.parse({ ...body, school_id: scope.schoolId, student_id: id }) };
      },
      bind(args, raw, scope) {
        const source = lifecycleCheck.parse(raw);
        if (source.state !== 'ready') throw new ConflictException(source.reason);
        const { id, ...body } = args;
        const approved = lifecycleSchema.parse({ ...body, school_id: scope.schoolId, student_id: id });
        const { current, target: destination, impact } = source.details;
        return { id, approved, source_fingerprint: source.source_fingerprint,
          body: { learner: current.learner, action: approved.action, effective_on: approved.effective_on, reason: approved.reason,
            current_class: current.class_name, current_term: current.term_name, current_roll: current.roll_number, impact,
            ...(approved.action === 'move_class' && destination ? { destination_class: destination.class_name,
              destination_term: destination.term_name, destination_roll: approved.roll_number } : {}),
          } };
      },
    },
    request(args, scope, actionId) {
      const exact = reviewedLifecycle.parse(args);
      if (exact.approved.school_id !== scope.schoolId || exact.id !== exact.approved.student_id) throw new ConflictException('The approved enrollment belongs to another learner or campus.');
      return { method: 'POST', path: `/people/students/${exact.id}/enrollment-change-reviews/apply`,
        body: { input: exact.approved, source_fingerprint: exact.source_fingerprint, idempotency_key: z.uuid().parse(actionId) } };
    },
    receiptProjection(raw, args, scope, actionId) {
      const exact = reviewedLifecycle.parse(args), result = lifecycleReceipt.parse(raw);
      if (result.student_id !== exact.id || result.action !== exact.approved.action || result.review_id !== actionId ||
        result.school_id !== scope.schoolId || (moving ? !result.enrollment_id || result.enrollment_id === exact.approved.expected_enrollment_id : result.enrollment_id !== null)) {
        throw new ConflictException('The enrollment receipt did not confirm the reviewed change.');
      }
      return { student_id: result.student_id, enrollment_id: result.enrollment_id, action: result.action };
    },
    screen: args => learnerScreen(target.parse({ id: args.id }).id),
  };
}

export const enrollmentParityCapabilities: readonly Capability[] = [
  {
    ...observation, name: 'find_enrolled_learners', title: 'Find learners in People records',
    description: 'Search by learner name or admission number in canonical People records, including people without an app account or a current enrollment. Use the cursor for more matches. Open the exact learner’s enrollment before preparing a placement change.',
    schema: lookup, contract: observed('Reads learner identity and current class labels through the existing People records directory.'),
    request: (args, scope) => ({ method: 'GET', path: '/people/students', query: { ...lookup.parse(args), school_id: scope.schoolId } }),
    sourceProjection: raw => z.object({ results: z.array(z.object({ id: z.uuid(), person_id: z.uuid(), name: z.string(), admission_number: z.string(),
      class_name: z.string().nullable(), term_name: z.string().nullable() })).max(25), next_cursor: z.uuid().nullable() }).parse(raw),
    screen: () => records,
  },
  {
    ...observation, name: 'read_learner_enrollment', title: 'Read a learner’s current and past enrollment',
    description: 'Read the selected learner’s current enrollment, current campus date, class, term, roll and latest past placement changes. Find the exact learner in People records first.',
    schema: target, contract: observed('Reads current and past class enrollment for one exact learner.'),
    request: (args, scope) => ({ method: 'GET', path: `/people/students/${target.parse(args).id}/enrollment-lifecycle`, query: { school_id: scope.schoolId } }),
    sourceProjection(raw, args) {
      const data = lifecycleData.parse(raw);
      if (data.student_id !== args.id) throw new ConflictException('The enrollment source did not match the selected learner.');
      return { ...data, history: data.history.slice(0, 25) };
    },
    screen: args => learnerScreen(target.parse(args).id),
  },
  {
    ...observation, name: 'check_enrollment_intake', title: 'Check exact enrollment details', discoveryHidden: true,
    description: 'Read whether an exact People intake is currently eligible, including affected attendance.',
    schema: intakeSource, contract: observed('Passively validates exact intake options without storing a draft or creating a learner.'),
    request(args, scope) {
      const exact = intakeSource.parse(args);
      if (exact.input.school_id !== scope.schoolId || exact.id !== (exact.input.person?.id ?? exact.input.class_section_id)) throw new ConflictException('Choose the current campus enrollment target.');
      return { method: 'POST', path: '/people/enrollment-reviews/evaluate', body: exact.input };
    },
    sourceProjection(raw, args, scope) {
      const source = intakeCheck.parse(raw);
      exactSource(args, source, scope);
      return source;
    },
    screen: () => records,
  },
  {
    ...observation, name: 'check_enrollment_lifecycle', title: 'Check exact enrollment change impact', discoveryHidden: true,
    description: 'Read current impacts for an exact People enrollment change.',
    schema: lifecycleSource, contract: observed('Passively validates current enrollment impact without staging a People review.'),
    request(args, scope) {
      const exact = lifecycleSource.parse(args);
      if (exact.input.school_id !== scope.schoolId || exact.id !== exact.input.student_id) throw new ConflictException('Choose the current campus learner.');
      return { method: 'POST', path: `/people/students/${exact.id}/enrollment-change-reviews/evaluate`, body: exact.input };
    },
    sourceProjection(raw, args, scope) {
      const source = lifecycleCheck.parse(raw);
      exactSource(args, source, scope);
      return source;
    },
    screen: args => learnerScreen(lifecycleSource.parse(args).id),
  },
  {
    ...observation, name: 'read_campus_group', title: 'Read a campus group and its current members',
    description: 'Read a selected participation group, class or organization group and a page of its current members. Resolve the exact group and kind using search_campus_groups. Class and organization membership retain their existing owner permissions.',
    schema: groupTarget, contract: observed('Reads the current authorized group, associated hierarchy and at most one page of members.'),
    request(args, scope) {
      const { id,kind,page } = groupTarget.parse(args);
      const path = kind === 'participation' ? `/participation-groups/${id}` : `/group-catalogue/${kind}/${id}`;
      return { method: 'GET', path: `${peoplePath(scope)}${path}`, query: { page } };
    },
    sourceProjection(raw, args) {
      const exact = groupTarget.parse(args), result = groupObservation.parse(raw);
      if (result.id !== exact.id || (result.kind ?? 'participation') !== exact.kind) throw new ConflictException('The group source did not match the selected group.');
      return { ...result, kind: exact.kind };
    },
    screen(args) {
      const { id,kind } = groupTarget.parse(args);
      return groupScreen(id,kind);
    },
  },
  {
    ...observation, name: 'read_campus_person_groups', title: 'Read a campus person’s current groups',
    description: 'Read one page of a canonical campus person’s current participation groups, classes and organization groups within current People access. Find the exact person in the People directory first.',
    schema: pagedTarget, contract: observed('Reads date-effective group memberships for one authorized person.'),
    request(args, scope) {
      const { id,page } = pagedTarget.parse(args);
      return { method: 'GET', path: `${peoplePath(scope)}/participants/${id}/groups`, query: { page } };
    },
    sourceProjection: raw => peoplePage.extend({ results:z.array(z.object({id:z.uuid(),kind:groupKind,name:z.string(),
      starts_on:z.iso.date().nullable(),ends_on:z.iso.date().nullable()})).max(25) }).parse(raw),
    screen: args => `/areas/people/participants?person_id=${pagedTarget.parse(args).id}&profile_view=groups`,
  },
  {
    ...observation, name: 'read_participation_group_history', title: 'Read a participation group’s membership history',
    description: 'Read one page of the selected participation group’s historical membership dates. Use search_campus_groups to select a participation group. Class and organization membership histories have separate owners.',
    schema: pagedTarget, contract: observed('Reads authorized membership dates and revisions for one exact participation group.'),
    request(args, scope) {
      const { id,page } = pagedTarget.parse(args);
      return { method: 'GET', path: `${peoplePath(scope)}/participation-groups/${id}/history`, query: { page } };
    },
    sourceProjection: raw => peoplePage.extend({ results:z.array(groupMemberHistory).max(25) }).parse(raw),
    screen: args => groupScreen(pagedTarget.parse(args).id),
  },
  {
    ...observation, name: 'check_people_for_participation_group', title: 'Check selected people for a group', discoveryHidden: true,
    description: 'Read the current names and revisions of exactly the people the user selected and any current group used for review.',
    schema: groupReviewSelection, contract: observed('Checks an exact selection of up to 25 active campus people without changing a group.'),
    request: (args,scope) => ({ method:'POST',path:`${peoplePath(scope)}/participation-groups/people-check`,body:groupReviewSelection.parse(args) }),
    sourceProjection(raw,args,scope) {
      const checked = groupPeople.parse(raw), { person_ids,group } = groupReviewSelection.parse(args);
      const matched = new Set(checked.people.map(person => person.id));
      if (checked.school_id !== scope.schoolId || matched.size !== person_ids.length || !person_ids.every(id => matched.has(id)) ||
        checked.group?.id !== group?.id || checked.group?.effective_on !== group?.effective_on) {
        throw new ConflictException('The current People response did not match the exact group selection.');
      }
      return checked;
    },
    screen: () => '/areas/people/participants?view=groups',
  },
  {
    ...owner, name: 'create_campus_participation_group', kind: 'write', title: 'Create a campus participation group',
    description: 'Prepare a named participation group with the exact identified campus people and dates supplied by the user. Find each person with search_campus_people. This group records participation and grants no role, permission or app access.',
    toolSchema: groupCreate, schema:groupReview, contract: reviewed('Creates the named participation group and only the reviewed dated membership.', 'Create participation group'),
    parseArguments: value => groupCreate.parse(value),
    recordArguments: args => ({ person_ids:args.person_ids }),
    prepare: {
      read:'check_people_for_participation_group',input:args=>({person_ids:args.person_ids}),
      bind(args,raw) {
        const { name,starts_on,ends_on } = groupCreate.parse(args), { people } = groupPeople.parse(raw);
        return { checked:people,body:{name,starts_on,ends_on,people:people.map(person=>person.label)} };
      },
    },
    request(args,scope,actionId) {
      const { body,checked } = groupReview.parse(args);
      const payload = participationGroupSchema.parse({ name:body.name,starts_on:body.starts_on,ends_on:body.ends_on,
        person_ids:checked.map(person=>person.id),expected_people:checked.map(({id,revision})=>({id,revision})),idempotency_key:actionId });
      return { method:'POST',path:`${peoplePath(scope)}/participation-groups`,body:payload };
    },
    receiptProjection(raw,args,scope,actionId) {
      const {school_id,review_id,...result} = groupCreated.extend(groupReceiptScope).parse(raw);
      if (school_id!==scope.schoolId || review_id!==actionId || result.name!==groupReview.parse(args).body.name) {
        throw new ConflictException('The receipt did not confirm the reviewed participation group.');
      }
      return result;
    },
    screen: (_args,_scope,raw) => {
      const result = groupCreated.safeParse(raw).data;
      return result ? groupScreen(result.id) : '/areas/people/participants?view=groups';
    },
  },
  {
    ...owner, name:'replace_campus_group_members', kind:'write', title:'Change a participation group’s dated membership',
    description:'Prepare a complete dated membership update for one existing participation group with at most 25 current and 25 proposed members. Read the exact group before selecting the entire new roster. For an addition or removal, keep every unchanged member. Resolve new members with People. The review shows both rosters and the date. No app access or authority is granted.',
    schema:replacementReview, toolSchema:replacement,
    contract:reviewed('Starts the exact reviewed roster on its specified date and preserves earlier membership history.', 'Save group membership'),
    parseArguments:value=>replacement.parse(value),
    recordArguments: args=>({id:args.id,person_ids:args.person_ids}),
    prepare:{
      read:'check_people_for_participation_group',
      input:args=>({ person_ids:args.person_ids,group:{id:args.id,effective_on:args.effective_on} }),
      bind(args,raw) {
        const {id,effective_on} = replacement.parse(args), {group,people} = groupPeople.parse(raw);
        if (!group || group.id!==id || group.effective_on!==effective_on) throw new ConflictException('Review the current participation group and effective date.');
        return { id, expected_revision:group.revision,checked:people,
          reviewed_people:{previous_fingerprint:group.membership_fingerprint,proposed:people.map(({id,revision})=>({id,revision}))},
          body:{group:group.name,effective_on,previous_members:group.members,new_members:people.map(person=>person.label)},
        };
      },
    },
    request(args,scope,actionId) {
      const exact = replacementReview.parse(args);
      const body = replaceMembersSchema.parse({ person_ids:exact.checked.map(person=>person.id),effective_on:exact.body.effective_on,
        expected_revision:exact.expected_revision,reviewed_people:exact.reviewed_people,idempotency_key:actionId });
      return {method:'PATCH',path:`${peoplePath(scope)}/participation-groups/${exact.id}/members`,body};
    },
    receiptProjection(raw,args,scope,actionId) {
      const {school_id,review_id,...result} = replaced.extend(groupReceiptScope).parse(raw), exact = replacementReview.parse(args);
      if (school_id!==scope.schoolId || review_id!==actionId || result.id!==exact.id || result.revision!==exact.expected_revision+1) {
        throw new ConflictException('The receipt did not confirm the reviewed roster.');
      }
      return result;
    },
    screen:args=>groupScreen(target.parse({id:args.id}).id),
  },
  enrollmentIntake('existing'),
  enrollmentIntake('new'),
  changeEnrollment('move'),
  changeEnrollment('end'),
];
